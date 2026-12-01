"""Geçmiş bordro ve avansların seçilen kasa/banka hesabına bağlanması."""
from datetime import date
from decimal import Decimal

from django.test import TestCase

from apps.finans.application.selectors.bakiye_hareketi_selector import BakiyeHareketiSelector
from apps.finans.constants.gider_types import GiderDurum
from apps.finans.domain.financial_account import MaliHesap
from apps.finans.domain.gider_kategorisi import GiderKategorisi
from apps.finans.domain.payment_method import OdemeYontemi
from apps.personel.application.payroll_finance_service import (
    apply_historical_payroll_reconciliation,
    preview_historical_payroll_reconciliation,
)
from apps.personel.domain.models import Personel
from apps.personel.domain.sozlesme_models import (
    AvansKaydi,
    AylikHakedis,
    HakedisDurumu,
    PersonelSozlesme,
)
from apps.personel.tests import test_sube_isolation as fixtures


class HistoricalPayrollReconciliationTest(TestCase):
    def setUp(self):
        fixtures.PersonelSubeIsolationAPITest.setUp(self)
        self.personel_2 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='İkinci', soyad='Öğretmen',
        )
        GiderKategorisi.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Genel Gider', aktif_mi=True,
        )
        self.pos = MaliHesap.objects.create(
            sube=self.sube_a, ad='Vakıf POS', tip='pos', aktif_mi=True,
        )
        self.yontem_pos = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.pos, ad='POS Cihazı', tip='pos', aktif_mi=True,
        )
        self.kasa = MaliHesap.objects.create(
            sube=self.sube_a, ad='Nakit Kasa', tip='kasa', aktif_mi=True,
        )
        self.banka = MaliHesap.objects.create(
            sube=self.sube_a, ad='Ana Banka', tip='banka', aktif_mi=True,
        )
        self.yontem_havale = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.banka,
            ad='Havale / EFT', tip='havale_eft', aktif_mi=True,
        )
        self.yontem_nakit = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.kasa,
            ad='Nakit', tip='nakit', aktif_mi=True,
        )

    def _bakiye(self, hesap_id: int) -> Decimal:
        return BakiyeHareketiSelector().get_son_bakiye(hesap_id)

    def _contract(self, personel=None, sube=None, **kwargs):
        data = dict(
            kurum=self.kurum,
            sube=sube or self.sube_a,
            personel=personel or self.personel_home_a,
            egitim_yili=self.yil,
            durum='AKTIF',
            baslangic_tarihi=date(2025, 9, 1),
            bitis_tarihi=date(2026, 8, 31),
        )
        data.update(kwargs)
        return PersonelSozlesme.objects.create(**data)

    def _hakedis(self, sozlesme=None, yil=2025, ay=9, sabit_maas=Decimal('45000.00'),
                 avans=Decimal('0.00'), kesintiler=Decimal('0.00'),
                 durum=HakedisDurumu.ONAYLANDI):
        h = AylikHakedis(
            sozlesme=sozlesme or self._contract(),
            yil=yil,
            ay=ay,
            sabit_maas=sabit_maas,
            avans=avans,
            kesintiler=kesintiler,
            durum=durum,
        )
        h.hesapla()
        h.save()
        return h

    def test_paid_payroll_and_advance_post_to_selected_bank_and_stay_paid(self):
        contract = self._contract()
        paid = self._hakedis(
            sozlesme=contract,
            sabit_maas=Decimal('80000.00'),
            avans=Decimal('5000.00'),
            durum=HakedisDurumu.ODENDI,
        )
        paid.odeme_tarihi = date(2026, 10, 1)
        paid.save(update_fields=['odeme_tarihi'])
        pending = self._hakedis(
            sozlesme=self._contract(personel=self.personel_2),
            yil=2025,
            ay=10,
            sabit_maas=Decimal('90000.00'),
            durum=HakedisDurumu.ONAYLANDI,
        )
        advance = AvansKaydi.objects.create(
            sozlesme=contract,
            tarih=date(2026, 9, 15),
            tutar=Decimal('5000.00'),
            mahsup_yil=2025,
            mahsup_ay=9,
            aciklama='Eski avans',
        )

        preview = preview_historical_payroll_reconciliation(
            self.kurum.pk, self.sube_a.pk, self.banka.pk,
        )
        self.assertEqual(preview['mali_hesap_id'], self.banka.pk)
        self.assertEqual(preview['bordro_toplam'], Decimal('75000.00'))
        self.assertEqual(preview['avans_toplam'], Decimal('5000.00'))
        self.assertEqual(preview['toplam'], Decimal('80000.00'))
        self.assertNotIn(pending.pk, [row['id'] for row in preview['bordrolar']])

        result = apply_historical_payroll_reconciliation(
            self.kurum.pk, self.sube_a.pk, self.banka.pk,
        )
        self.assertEqual(result['bordro_adet'], 1)
        self.assertEqual(result['avans_adet'], 1)
        self.assertEqual(result['bakiye'], Decimal('-80000.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('0.00'))
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-80000.00'))

        paid.refresh_from_db()
        advance.refresh_from_db()
        self.assertEqual(paid.durum, HakedisDurumu.ODENDI)
        self.assertEqual(paid.odeme_tarihi, date(2026, 10, 1))
        self.assertEqual(paid.finans_gider.net_tutar, Decimal('75000.00'))
        self.assertEqual(paid.finans_gider.durum, GiderDurum.ODENDI)
        self.assertEqual(advance.finans_gider.net_tutar, Decimal('5000.00'))

        again = apply_historical_payroll_reconciliation(
            self.kurum.pk, self.sube_a.pk, self.banka.pk,
        )
        self.assertEqual(again['bordro_adet'], 0)
        self.assertEqual(again['avans_adet'], 0)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-80000.00'))

    def test_other_branch_and_non_outflow_account_are_excluded(self):
        foreign = self._hakedis(
            sozlesme=self._contract(sube=self.sube_b),
            durum=HakedisDurumu.ODENDI,
        )
        foreign.odeme_tarihi = date(2026, 10, 1)
        foreign.save(update_fields=['odeme_tarihi'])
        preview = preview_historical_payroll_reconciliation(
            self.kurum.pk, self.sube_a.pk, self.banka.pk,
        )
        self.assertEqual(preview['bordro_adet'], 0)

        with self.assertRaises(ValueError):
            preview_historical_payroll_reconciliation(self.kurum.pk, self.sube_a.pk)
        with self.assertRaises(ValueError):
            preview_historical_payroll_reconciliation(self.kurum.pk, self.sube_a.pk, self.pos.pk)
