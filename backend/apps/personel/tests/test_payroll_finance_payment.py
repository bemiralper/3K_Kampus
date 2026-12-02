"""Model A bordro ve avans finans entegrasyonu kapsamlı senaryo testleri."""
from datetime import date, timedelta
from decimal import Decimal
import uuid

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings

from apps.finans.application.gider_odeme_service import GiderOdemeService
from apps.finans.application.gider_service import GiderService
from apps.finans.application.selectors.bakiye_hareketi_selector import BakiyeHareketiSelector
from apps.finans.constants.gider_types import GiderDurum, OdemeDurum
from apps.finans.domain.bakiye_hareketi import BakiyeHareketi
from apps.finans.domain.cari_hesap import CariHesap
from apps.finans.domain.donem_bakiye import DonemBakiye
from apps.finans.domain.finans_islem_log import FinansIslemLog
from apps.finans.domain.financial_account import MaliHesap
from apps.finans.domain.gider_kaydi import GiderKaydi
from apps.finans.domain.gider_kategorisi import GiderKategorisi
from apps.finans.domain.gider_odeme import GiderOdeme
from apps.finans.domain.payment_method import OdemeYontemi
from apps.personel.application.payroll_finance_service import PERSONEL_MAAS_CARI_KODU
from apps.personel.domain.models import Personel
from apps.personel.domain.sozlesme_models import (
    AvansKaydi,
    AylikHakedis,
    HakedisDurumu,
    PersonelSozlesme,
)
from apps.personel.tests import test_sube_isolation as fixtures
from apps.roller.models import Permission, Role, RolePermission, UserRole


class PayrollFinanceModelATest(TestCase):
    def setUp(self):
        fixtures.PersonelSubeIsolationAPITest.setUp(self)
        fixtures._assign_personel_manage(self.user, self.kurum)
        self.role = UserRole.objects.get(user=self.user).role
        self.perm_finans_write, _ = Permission.objects.get_or_create(
            code='finans.write',
            defaults=dict(name='Finance write', module='finans', permission_type='write'),
        )
        self.perm_finans_manage, _ = Permission.objects.get_or_create(
            code='finans.manage',
            defaults=dict(name='Finance manage', module='finans', permission_type='manage'),
        )
        RolePermission.objects.get_or_create(role=self.role, permission=self.perm_finans_write)

        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube_a.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.pk),
        }
        self.client.raise_request_exception = False

        self.kategori = GiderKategorisi.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Personel Maaşları', aktif_mi=True,
        )
        self.kategori_b = GiderKategorisi.objects.create(
            kurum=self.kurum, sube=self.sube_b, ad='Şube B Maaş', aktif_mi=True,
        )
        self.kasa = MaliHesap.objects.create(
            sube=self.sube_a, ad='Nakit Kasa', tip='kasa', aktif_mi=True,
        )
        self.banka = MaliHesap.objects.create(
            sube=self.sube_a, ad='Ana Banka', tip='banka', aktif_mi=True,
        )
        self.kasa_b = MaliHesap.objects.create(
            sube=self.sube_b, ad='Şube B Kasa', tip='kasa', aktif_mi=True,
        )
        self.yontem_nakit = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.kasa, ad='Nakit', tip='nakit', aktif_mi=True,
        )
        self.yontem_havale = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.banka, ad='Havale/EFT', tip='havale_eft', aktif_mi=True,
        )
        self.yontem_b = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.kasa_b, ad='Şube B Nakit', tip='nakit', aktif_mi=True,
        )

        self.personel_2 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='İkinci', soyad='Öğretmen',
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

    # ── 1. Tek & Çoklu Mali Hesap Bordro Ödemesi ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_future_payment_date_is_rejected(self):
        h = self._hakedis()
        response = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': (date.today() + timedelta(days=1)).isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.kasa.pk,
                    'odeme_yontemi_id': self.yontem_nakit.pk,
                    'tutar': str(h.net_hakedis),
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn('gelecekte olamaz', response.json()['error'])

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_bank_account_requires_havale_eft_method(self):
        wrong_method = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.banka, ad='Yanlış Nakit',
            tip='nakit', aktif_mi=True,
        )
        h = self._hakedis()
        response = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': date.today().isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.banka.pk,
                    'odeme_yontemi_id': wrong_method.pk,
                    'tutar': str(h.net_hakedis),
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn('Havale / EFT', response.json()['error'])

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_pos_account_payment_is_accepted(self):
        pos = MaliHesap.objects.create(
            sube=self.sube_a, ad='Vakıfbank POS', tip='pos', aktif_mi=True,
        )
        yontem = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=pos, ad='POS', tip='pos', aktif_mi=True,
        )
        h = self._hakedis(sabit_maas=Decimal('12000.00'))
        response = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': date.today().isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': pos.pk,
                    'odeme_yontemi_id': yontem.pk,
                    'tutar': '12000.00',
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(response.status_code, 200, response.content.decode())
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ODENDI)
        self.assertEqual(self._bakiye(pos.pk), Decimal('-12000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_split_multi_account_payroll_payment_deducts_both_accounts(self):
        h = self._hakedis(sabit_maas=Decimal('50000.00'), kesintiler=Decimal('5000.00'))
        self.assertEqual(h.net_hakedis, Decimal('45000.00'))

        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '30000.00'},
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '15000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200, resp.content.decode())
        body = resp.json()['data']
        self.assertEqual(body['durum'], 'ODENDI')
        self.assertIsNotNone(body['finans_gider_id'])
        hesaplar = {satir['hesap_ad']: satir for satir in body['odeme_hesaplari']}
        self.assertEqual(Decimal(str(hesaplar['Ana Banka']['tutar'])), Decimal('30000.00'))
        self.assertEqual(hesaplar['Ana Banka']['hesap_turu_ad'], 'Banka Hesabı')
        self.assertEqual(Decimal(str(hesaplar['Nakit Kasa']['tutar'])), Decimal('15000.00'))
        self.assertEqual(hesaplar['Nakit Kasa']['hesap_turu_ad'], 'Nakit Kasa')

        h.refresh_from_db()
        gider = h.finans_gider
        self.assertEqual(gider.net_tutar, Decimal('45000.00'))
        self.assertEqual(gider.kdv_orani, 0)
        self.assertEqual(gider.kdv_tutar, Decimal('0.00'))
        self.assertEqual(gider.durum, GiderDurum.ODENDI)
        self.assertEqual(gider.odenen_toplam, Decimal('45000.00'))
        self.assertEqual(gider.odemeler.filter(durum=OdemeDurum.TAMAMLANDI).count(), 2)

        # Banka -30.000, Kasa -15.000
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-30000.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-15000.00'))

        # Personel Maaşları gider carisi otomatik oluşmuş ve net bakiye 0 dengede
        cari = CariHesap.objects.get(sube=self.sube_a, hesap_kodu=PERSONEL_MAAS_CARI_KODU)
        self.assertEqual(cari.bakiye, Decimal('0.00'))

        # Audit loglar oluşmuş (1 gider + 2 ödeme)
        self.assertEqual(FinansIslemLog.objects.filter(kurum=self.kurum).count(), 3)

        # Çift ödeme engeli
        retry = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '45000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(retry.status_code, 400)
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-15000.00'))

    # ── 2. İkinci Satır Hatasında Tam Rollback & Validasyonlar ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_second_line_error_rolls_back_everything(self):
        h = self._hakedis(sabit_maas=Decimal('20000.00'))

        # Toplam uyumsuz
        r_sum = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '10000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_sum.status_code, 400)

        # 1. satır geçerli, 2. satır farklı şube hesabı -> tam rollback
        r_branch = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '12000.00'},
                    {'mali_hesap_id': self.kasa_b.pk, 'odeme_yontemi_id': self.yontem_b.pk, 'tutar': '8000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_branch.status_code, 400)

        # 2. satır hesap-yöntem uyuşmazlığı
        r_mismatch = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '12000.00'},
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '8000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_mismatch.status_code, 400)

        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertIsNone(h.finans_gider_id)
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(BakiyeHareketi.objects.count(), 0)

    # ── 3. Toplu Ödeme: Kişi Bazlı items[] + Hepsi-Ya-Da-Hiçbiri Atomiklik ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_bulk_payment_atomic_rollback_and_success(self):
        from apps.finans.application.tanimlar.masraf_turu_seed import ensure_masraf_turleri
        from apps.finans.domain.finansman_tanimlari import MasrafTuru
        from apps.finans.domain.islem_masrafi import IslemMasrafi

        ensure_masraf_turleri(self.kurum.pk)
        eft_turu = MasrafTuru.objects.get(kurum=self.kurum, kesinti_turu='eft_masrafi')
        h1 = self._hakedis(sozlesme=self._contract(self.personel_home_a), sabit_maas=Decimal('25000.00'))
        h2 = self._hakedis(sozlesme=self._contract(self.personel_2), sabit_maas=Decimal('18000.00'))

        # 2. kişi yanlış tutarla gelirse 1. kişi de geri alınmalı
        r_fail = self.client.post(
            '/personel/api/sozlesmeler/hakedis/toplu-odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'items': [
                    {
                        'hakedis_id': h1.pk,
                        'odemeler': [
                            {
                                'mali_hesap_id': self.banka.pk,
                                'odeme_yontemi_id': self.yontem_havale.pk,
                                'tutar': '25000.00',
                                'masraflar': [{
                                    'masraf_turu_id': eft_turu.pk,
                                    'kesinti_tutar': '10.00',
                                }],
                            },
                        ],
                    },
                    {
                        'hakedis_id': h2.pk,
                        'odemeler': [
                            {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '10000.00'},
                        ],
                    },
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_fail.status_code, 400)
        h1.refresh_from_db()
        h2.refresh_from_db()
        self.assertEqual(h1.durum, HakedisDurumu.ONAYLANDI)
        self.assertEqual(h2.durum, HakedisDurumu.ONAYLANDI)
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(IslemMasrafi.objects.count(), 0)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('0.00'))

        # Doğru toplu ödeme (h1 bölünmüş, h2 tek hesap)
        r_ok = self.client.post(
            '/personel/api/sozlesmeler/hakedis/toplu-odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'items': [
                    {
                        'hakedis_id': h1.pk,
                        'odemeler': [
                            {
                                'mali_hesap_id': self.banka.pk,
                                'odeme_yontemi_id': self.yontem_havale.pk,
                                'tutar': '20000.00',
                                'masraflar': [{
                                    'masraf_turu_id': eft_turu.pk,
                                    'kesinti_tutar': '10.00',
                                }],
                            },
                            {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '5000.00'},
                        ],
                    },
                    {
                        'hakedis_id': h2.pk,
                        'odemeler': [
                            {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '18000.00'},
                        ],
                    },
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_ok.status_code, 200, r_ok.content.decode())
        self.assertEqual(r_ok.json()['data']['odenen'], 2)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-20010.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-23000.00'))
        self.assertEqual(IslemMasrafi.objects.filter(kesinti_tutar=Decimal('10.00')).count(), 1)
        self.assertEqual(CariHesap.objects.filter(sube=self.sube_a, hesap_kodu=PERSONEL_MAAS_CARI_KODU).count(), 1)

    # ── 4. Net <= 0 Bordro, Yetki ve Finanssız İstisna ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_zero_net_payroll_closes_without_finance_entry(self):
        h = self._hakedis(sabit_maas=Decimal('10000.00'), avans=Decimal('10000.00'))
        self.assertEqual(h.net_hakedis, Decimal('0.00'))

        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={'odeme_tarihi': '2025-09-30'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200, resp.content.decode())
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ODENDI)
        self.assertIsNone(h.finans_gider_id)
        self.assertEqual(GiderKaydi.objects.count(), 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_permissions_and_skip_finans_exception(self):
        h = self._hakedis(sabit_maas=Decimal('15000.00'))

        # finans.write tek başına skip_finans yapamaz (403)
        r_skip_denied = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'skip_finans': True,
                'skip_finans_nedeni': 'Eski dönem mutabakatı',
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_skip_denied.status_code, 403)

        # finans.write kaldırıldığında normal ödeme de 403
        RolePermission.objects.filter(role=self.role, permission=self.perm_finans_write).delete()
        r_no_write = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '15000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_no_write.status_code, 403)

        # finans.manage verildiğinde gerekçeli skip_finans çalışır ve audit yazar
        RolePermission.objects.get_or_create(role=self.role, permission=self.perm_finans_manage)
        r_skip_ok = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'skip_finans': True,
                'skip_finans_nedeni': 'Açılış dönemi dış ödeme',
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_skip_ok.status_code, 200, r_skip_ok.content.decode())
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ODENDI)
        self.assertIsNone(h.finans_gider_id)
        self.assertTrue(
            FinansIslemLog.objects.filter(kayit_tip='AylikHakedis', kayit_id=h.pk).exists()
        )

    # ── 5. İptal Koruması + Personel Üzerinden İptal + Yeniden Ödeme ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_payment_cancel_reverses_balances_and_blocks_direct_finance_cancel(self):
        h = self._hakedis(sabit_maas=Decimal('30000.00'))
        r_pay = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '20000.00'},
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '10000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_pay.status_code, 200)
        h.refresh_from_db()
        gider_id = h.finans_gider_id
        first_odeme = GiderOdeme.objects.filter(gider_kaydi_id=gider_id).first()

        # Finans servislerinden doğrudan iptal engellenmeli
        _, direct_od_err = GiderOdemeService().odeme_iptal(first_odeme.pk)
        self.assertIsNotNone(direct_od_err)
        _, direct_g_err = GiderService().iptal_et(gider_id, force=True)
        self.assertIsNotNone(direct_g_err)

        # Personel ucundan iptal -> kasa/banka iade + gider iptal + bordro ONAYLANDI
        r_cancel = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odeme-iptal/',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_cancel.status_code, 200, r_cancel.content.decode())
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertIsNone(h.odeme_tarihi)
        self.assertIsNone(h.finans_gider_id)

        old_gider = GiderKaydi.objects.get(pk=gider_id)
        self.assertEqual(old_gider.durum, GiderDurum.IPTAL)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('0.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('0.00'))

        # Yeniden ödenebilir ve yeni GiderKaydi bağlanır
        r_repay = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-10-01',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '30000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_repay.status_code, 200)
        h.refresh_from_db()
        self.assertNotEqual(h.finans_gider_id, gider_id)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-30000.00'))

    # ── 6. Taksitli Avans + Bordro Mahsup + Avans Grup İptali ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_installment_advance_disbursement_net_payroll_and_group_cancel(self):
        soz = self._contract(self.personel_home_a)
        h_eylul = self._hakedis(
            sozlesme=soz, yil=2025, ay=9,
            sabit_maas=Decimal('40000.00'),
            durum=HakedisDurumu.HESAPLANDI,
        )

        # 12.000 TL avans, 3 taksit (Eylül/Ekim/Kasım), 8.000 Banka + 4.000 Kasa
        r_avans = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data={
                'avans_grup_id': str(uuid.uuid4()),
                'sozlesme_id': soz.pk,
                'tarih': '2025-09-10',
                'tutar': '12000.00',
                'aciklama': 'Eylül avans',
                'mahsup_yil': 2025,
                'mahsup_ay': 9,
                'taksit_sayisi': 3,
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '8000.00'},
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '4000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_avans.status_code, 201, r_avans.content.decode())
        kayitlar = r_avans.json()['data']['kayitlar']
        self.assertEqual(len(kayitlar), 3)
        gider_ids = {k['finans_gider_id'] for k in kayitlar}
        self.assertEqual(len(gider_ids), 1)
        avans_gider_id = next(iter(gider_ids))
        self.assertIsNotNone(avans_gider_id)

        # Kasa/Banka avans günü tek seferde 12.000 düşer
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-8000.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-4000.00'))

        # Eylül bordrosunda avans 4.000 yansımış -> net 36.000
        h_eylul.refresh_from_db()
        self.assertEqual(h_eylul.avans, Decimal('4000.00'))
        self.assertEqual(h_eylul.net_hakedis, Decimal('36000.00'))

        # Finans bağlantılı avans doğrudan silinemez veya tutarı değiştirilemez
        first_avans_id = kayitlar[0]['id']
        self.assertEqual(
            self.client.delete(f'/personel/api/sozlesmeler/avans/{first_avans_id}/', **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.put(
                f'/personel/api/sozlesmeler/avans/{first_avans_id}/',
                data={'tutar': '5000.00'},
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )

        # Avans grup iptali (henüz tüm aylar açık): 3 taksit de silinir, kasa/banka iade edilir
        r_iptal = self.client.post(
            f'/personel/api/sozlesmeler/avans/{first_avans_id}/iptal/',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_iptal.status_code, 200, r_iptal.content.decode())
        self.assertEqual(r_iptal.json()['data']['silinen_adet'], 3)
        self.assertEqual(AvansKaydi.objects.filter(sozlesme=soz).count(), 0)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('0.00'))
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('0.00'))
        h_eylul.refresh_from_db()
        self.assertEqual(h_eylul.avans, Decimal('0.00'))
        self.assertEqual(h_eylul.net_hakedis, Decimal('40000.00'))

        # Tekrar avans ver, Eylül bordrosunu onayla & öde -> kasadan toplam 12.000 + 36.000 = 48.000 çıkar (çift düşüm yok)
        r_avans2 = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data={
                'avans_grup_id': str(uuid.uuid4()),
                'sozlesme_id': soz.pk,
                'tarih': '2025-09-12',
                'tutar': '12000.00',
                'mahsup_yil': 2025,
                'mahsup_ay': 9,
                'taksit_sayisi': 3,
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.kasa.pk, 'odeme_yontemi_id': self.yontem_nakit.pk, 'tutar': '12000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_avans2.status_code, 201)
        avans2_id = r_avans2.json()['data']['kayitlar'][0]['id']

        self.assertEqual(
            self.client.post(f'/personel/api/sozlesmeler/hakedis/{h_eylul.pk}/onayla/', **self.headers).status_code,
            200,
        )
        # Onaylanmış aya bağlı avans iptal edilemez
        self.assertEqual(
            self.client.post(f'/personel/api/sozlesmeler/avans/{avans2_id}/iptal/', **self.headers).status_code,
            400,
        )

        r_pay_eylul = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h_eylul.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '36000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_pay_eylul.status_code, 200, r_pay_eylul.content.decode())
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-12000.00'))
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-36000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_advance_idempotency_key_prevents_duplicate_cash_exit(self):
        soz = self._contract(self.personel_home_a)
        grup_id = str(uuid.uuid4())
        payload = {
            'avans_grup_id': grup_id,
            'sozlesme_id': soz.pk,
            'tarih': '2025-09-10',
            'tutar': '12000.00',
            'mahsup_yil': 2025,
            'mahsup_ay': 9,
            'taksit_sayisi': 3,
            'gider_kategorisi_id': self.kategori.pk,
            'odemeler': [
                {
                    'mali_hesap_id': self.kasa.pk,
                    'odeme_yontemi_id': self.yontem_nakit.pk,
                    'tutar': '12000.00',
                },
            ],
        }
        first = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data=payload,
            content_type='application/json',
            **self.headers,
        )
        second = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data=payload,
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(first.status_code, 201, first.content.decode())
        self.assertEqual(second.status_code, 201, second.content.decode())
        self.assertEqual(
            [row['id'] for row in first.json()['data']['kayitlar']],
            [row['id'] for row in second.json()['data']['kayitlar']],
        )
        self.assertEqual(AvansKaydi.objects.filter(grup_id=grup_id).count(), 3)
        self.assertEqual(GiderKaydi.objects.count(), 1)
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-12000.00'))

        conflicting = dict(payload, tutar='13000.00')
        conflict_response = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data=conflicting,
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(conflict_response.status_code, 400)
        self.assertEqual(self._bakiye(self.kasa.pk), Decimal('-12000.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_skip_finans_installment_advance_cancels_whole_group(self):
        RolePermission.objects.get_or_create(role=self.role, permission=self.perm_finans_manage)
        soz = self._contract(self.personel_home_a)
        grup_id = str(uuid.uuid4())
        response = self.client.post(
            '/personel/api/sozlesmeler/avans/',
            data={
                'avans_grup_id': grup_id,
                'sozlesme_id': soz.pk,
                'tarih': '2025-09-10',
                'tutar': '9000.00',
                'mahsup_yil': 2025,
                'mahsup_ay': 9,
                'taksit_sayisi': 3,
                'skip_finans': True,
                'skip_finans_nedeni': 'Harici hesapta önceden ödendi',
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(response.status_code, 201, response.content.decode())
        rows = response.json()['data']['kayitlar']
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(row['finans_gider_id'] is None for row in rows))
        self.assertEqual({row['grup_id'] for row in rows}, {grup_id})

        cancel = self.client.post(
            f'/personel/api/sozlesmeler/avans/{rows[1]["id"]}/iptal/',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(cancel.status_code, 200, cancel.content.decode())
        self.assertEqual(cancel.json()['data']['silinen_adet'], 3)
        self.assertFalse(AvansKaydi.objects.filter(grup_id=grup_id).exists())

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_personel_linked_gider_cannot_be_updated_from_finance_service(self):
        h = self._hakedis(sabit_maas=Decimal('10000.00'))
        paid = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.kasa.pk,
                    'odeme_yontemi_id': self.yontem_nakit.pk,
                    'tutar': '10000.00',
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(paid.status_code, 200, paid.content.decode())
        h.refresh_from_db()
        _, update_error = GiderService().update(
            h.finans_gider_id,
            {'brut_tutar': Decimal('12000.00')},
        )
        self.assertIsNotNone(update_error)
        h.finans_gider.refresh_from_db()
        self.assertEqual(h.finans_gider.net_tutar, Decimal('10000.00'))

    # ── 7. Eski Export Engeli, Flag Kapalı Mod, Ödeme Seçenekleri, Kapalı Dönem ──

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_legacy_export_blocked_when_model_a_enabled(self):
        self._hakedis(durum=HakedisDurumu.ODENDI)
        resp = self.client.post(
            '/personel/api/sozlesmeler/finans/gider-kaydet/',
            data={'yil': 2025, 'ay': 9, 'gider_kategorisi_id': self.kategori.pk},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(GiderKaydi.objects.count(), 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=False)
    def test_feature_flag_off_preserves_legacy_behavior(self):
        h = self._hakedis(sabit_maas=Decimal('15000.00'))
        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={'odeme_tarihi': '2025-09-30'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200)
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ODENDI)
        self.assertIsNone(h.finans_gider_id)
        self.assertEqual(GiderKaydi.objects.count(), 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=False)
    def test_feature_flag_off_rejects_model_a_payloads(self):
        h = self._hakedis(sabit_maas=Decimal('15000.00'))
        single = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.kasa.pk,
                    'odeme_yontemi_id': self.yontem_nakit.pk,
                    'tutar': '15000.00',
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(single.status_code, 400)

        bulk = self.client.post(
            '/personel/api/sozlesmeler/hakedis/toplu-odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'items': [{'hakedis_id': h.pk}],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(bulk.status_code, 400)
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertEqual(GiderKaydi.objects.count(), 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_odeme_secenekleri_scoped_to_active_branch(self):
        pos = MaliHesap.objects.create(
            sube=self.sube_a, ad='Şube POS', tip='pos', aktif_mi=True,
        )
        pos_yontem = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=pos, ad='POS', tip='pos', aktif_mi=True,
        )
        bank_pos = OdemeYontemi.objects.create(
            kurum=self.kurum, mali_hesap=self.banka, ad='Banka POS', tip='pos', aktif_mi=True,
        )
        resp = self.client.get(
            '/personel/api/sozlesmeler/finans/odeme-secenekleri/',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()['data']
        self.assertTrue(data['model_a_enabled'])
        self.assertTrue(data['finans_write'])
        self.assertFalse(data['finans_manage'])
        self.assertEqual({k['id'] for k in data['gider_kategorileri']}, {self.kategori.pk})
        self.assertEqual({h['id'] for h in data['mali_hesaplar']}, {self.kasa.pk, self.banka.pk, pos.pk})
        self.assertEqual({y['id'] for y in data['odeme_yontemleri']}, {self.yontem_nakit.pk, self.yontem_havale.pk, pos_yontem.pk})
        self.assertNotIn(bank_pos.pk, {y['id'] for y in data['odeme_yontemleri']})
        self.assertTrue(all('bakiye' in h for h in data['mali_hesaplar']))
        self.assertTrue(len(data.get('masraf_turleri', [])) > 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_bank_payment_with_eft_and_extra_fees_deducts_and_reverses_cleanly(self):
        from apps.finans.application.tanimlar.masraf_turu_seed import ensure_masraf_turleri
        from apps.finans.domain.finansman_tanimlari import MasrafTuru
        from apps.finans.domain.islem_masrafi import IslemMasrafi, IslemMasrafiDurum

        ensure_masraf_turleri(self.kurum.pk)
        eft_turu = MasrafTuru.objects.filter(kurum=self.kurum, kesinti_turu='eft_masrafi').first()
        diger_turu = MasrafTuru.objects.filter(kurum=self.kurum, kesinti_turu='diger_banka_masraflari').first()
        self.assertIsNotNone(eft_turu)
        self.assertIsNotNone(diger_turu)

        h = self._hakedis(sabit_maas=Decimal('40000.00'))
        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': date.today().isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.banka.pk,
                    'odeme_yontemi_id': self.yontem_havale.pk,
                    'tutar': '40000.00',
                    'masraflar': [
                        {
                            'masraf_turu_id': eft_turu.pk,
                            'kesinti_tutar': '15.50',
                            'kesinti_aciklama': 'EFT ücreti',
                        },
                        {
                            'masraf_turu_id': diger_turu.pk,
                            'kesinti_tutar': '9.50',
                            'kesinti_aciklama': 'Ekstra işlem masrafı',
                        },
                    ],
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200, resp.content.decode())
        body = resp.json()['data']
        self.assertEqual(Decimal(str(body['net_hakedis'])), Decimal('40000.00'))
        self.assertEqual(body['odeme_hesaplari'][0]['islem_masrafi_toplam'], 25.0)
        # Banka bakiyesi 40.000 maaş + 15.50 + 9.50 = 40.025 düşmeli
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('-40025.00'))
        self.assertEqual(IslemMasrafi.objects.filter(durum=IslemMasrafiDurum.AKTIF).count(), 2)

        # Ödeme iptalinde maaş + tüm işlem masrafları geri alınmalı
        cancel_resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odeme-iptal/',
            data={},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(cancel_resp.status_code, 200, cancel_resp.content.decode())
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('0.00'))
        self.assertEqual(IslemMasrafi.objects.filter(durum=IslemMasrafiDurum.AKTIF).count(), 0)

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_cash_payment_rejects_bank_fee(self):
        h = self._hakedis(sabit_maas=Decimal('10000.00'))
        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': date.today().isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.kasa.pk,
                    'odeme_yontemi_id': self.yontem_nakit.pk,
                    'tutar': '10000.00',
                    'masraflar': [{
                        'kesinti_turu': 'eft_masrafi',
                        'kesinti_tutar': '12.00',
                    }],
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIn('masrafı girilemez', resp.json()['error'])

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_fee_type_from_another_institution_is_rejected(self):
        from apps.finans.domain.finansman_tanimlari import MasrafTuru
        from apps.kurum.domain.models import Kurum

        other_kurum = Kurum.objects.create(ad='Başka Kurum', kod='BASKA-KURUM')
        foreign_fee = MasrafTuru.objects.create(
            kurum=other_kurum,
            ad='Yabancı EFT Masrafı',
            kesinti_turu='eft_masrafi',
            aktif_mi=True,
        )
        h = self._hakedis(sabit_maas=Decimal('10000.00'))
        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': date.today().isoformat(),
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [{
                    'mali_hesap_id': self.banka.pk,
                    'odeme_yontemi_id': self.yontem_havale.pk,
                    'tutar': '10000.00',
                    'masraflar': [{
                        'masraf_turu_id': foreign_fee.pk,
                        'kesinti_tutar': '12.00',
                    }],
                }],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        self.assertIn('seçili kuruma ait', resp.json()['error'])
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertEqual(self._bakiye(self.banka.pk), Decimal('0.00'))

    @override_settings(PERSONEL_BORDRO_FINANS_MODELA_ENABLED=True)
    def test_closed_financial_period_rolls_back_payroll_payment(self):
        DonemBakiye.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            mali_hesap=self.banka,
            egitim_yili=self.yil,
            durum='kapandi',
        )
        h = self._hakedis(sabit_maas=Decimal('22000.00'))
        resp = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{h.pk}/odendi/',
            data={
                'odeme_tarihi': '2025-09-30',
                'gider_kategorisi_id': self.kategori.pk,
                'odemeler': [
                    {'mali_hesap_id': self.banka.pk, 'odeme_yontemi_id': self.yontem_havale.pk, 'tutar': '22000.00'},
                ],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 400)
        h.refresh_from_db()
        self.assertEqual(h.durum, HakedisDurumu.ONAYLANDI)
        self.assertIsNone(h.finans_gider_id)
        self.assertEqual(GiderKaydi.objects.count(), 0)
        self.assertEqual(BakiyeHareketi.objects.count(), 0)
