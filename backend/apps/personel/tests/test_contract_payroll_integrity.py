from datetime import date
from decimal import Decimal

from django.test import TestCase

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.application.sozlesme_service import (
    AvansService,
    HakedisService,
    SozlesmeService,
)
from apps.personel.domain.models import Personel
from apps.personel.domain.sozlesme_models import (
    AylikHakedis,
    HakedisDurumu,
    MaasPlaniSatiri,
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository
from apps.sube.domain.models import Sube


class ContractPayrollIntegrityTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Bütünlük', kod='BUT')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='MRK')
        self.ey = EgitimYili.objects.create(
            baslangic_yil=2026,
            bitis_yil=2027,
            aktif_mi=True,
        )
        self.personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Test',
            soyad='Personel',
            aktif_mi=True,
        )
        self.contract = PersonelSozlesme.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            personel=self.personel,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI,
            durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2027, 8, 31),
            net_maas=Decimal('40000'),
        )
        MaasPlaniSatiri.objects.create(
            sozlesme=self.contract,
            sira_no=1,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2026, 9, 30),
            calisilan_gun=30,
            maas=Decimal('40000'),
        )
        MaasPlaniSatiri.objects.create(
            sozlesme=self.contract,
            sira_no=2,
            baslangic_tarihi=date(2026, 10, 1),
            bitis_tarihi=date(2026, 10, 31),
            calisilan_gun=31,
            maas=Decimal('45000'),
        )

    def test_prepare_month_rejects_inactive_personel(self):
        self.personel.aktif_mi = False
        self.personel.save(update_fields=['aktif_mi'])
        with self.assertRaisesMessage(ValueError, 'Personel pasif'):
            HakedisRepository().prepare_month(self.contract, 2026, 9)

    def test_contract_create_cannot_bypass_lifecycle(self):
        with self.assertRaisesMessage(ValueError, 'yalnız Taslak'):
            SozlesmeService().create({
                'kurum_id': self.kurum.pk,
                'sube_id': self.sube.pk,
                'egitim_yili_id': self.ey.pk,
                'personel_id': self.personel.pk,
                'durum': SozlesmeDurumu.AKTIF,
                'baslangic_tarihi': date(2026, 9, 1),
                'bitis_tarihi': date(2027, 8, 31),
            })

    def test_termination_requires_reason_and_valid_non_future_date(self):
        result, error = SozlesmeService().durum_degistir(
            self.contract.pk, SozlesmeDurumu.FESHEDILDI,
            fesih_sebebi='', fesih_tarihi=date(2026, 12, 1),
        )
        self.assertIsNone(result)
        self.assertIn('sebebi zorunludur', error)

        # "Bugün" sabitlenir; test takvim ilerledikçe kırılmasın.
        from unittest import mock
        with mock.patch(
            'apps.personel.application.sozlesme_service.timezone.localdate',
            return_value=date(2026, 12, 15),
        ):
            result, error = SozlesmeService().durum_degistir(
                self.contract.pk, SozlesmeDurumu.FESHEDILDI,
                fesih_sebebi='Test', fesih_tarihi=date(2027, 1, 1),
            )
        self.assertIsNone(result)
        self.assertIn('gelecekte olamaz', error)

    def test_negative_net_payroll_cannot_be_approved(self):
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        row.kesintiler = Decimal('50000')
        row.hesapla()
        row.save()
        approved, error = HakedisService().onayla(row.pk)
        self.assertIsNone(approved)
        self.assertIn('negatif olamaz', error)

    def test_single_create_uses_contract_salary_and_ignores_derived_overrides(self):
        row = HakedisService().create({
            'sozlesme_id': self.contract.pk,
            'yil': 2026,
            'ay': 9,
            'sabit_maas': Decimal('1'),
            'avans': Decimal('999'),
            'prim': Decimal('500'),
        })
        self.assertEqual(row.sabit_maas, Decimal('40000'))
        self.assertEqual(row.avans, Decimal('0'))
        self.assertEqual(row.prim, Decimal('500'))
        self.assertEqual(row.net_hakedis, Decimal('40500'))

    def test_contract_end_change_removes_only_safe_outside_draft(self):
        october, _ = HakedisRepository().prepare_month(self.contract, 2026, 10)
        updated = SozlesmeService().update(self.contract.pk, {
            'bitis_tarihi': date(2026, 9, 30),
            'maas_plani': [{
                'sira_no': 1,
                'baslangic_tarihi': '2026-09-01',
                'bitis_tarihi': '2026-09-30',
                'calisilan_gun': 30,
                'maas': Decimal('40000'),
                'aciklama': '',
            }],
        })
        self.assertEqual(updated.bitis_tarihi, date(2026, 9, 30))
        self.assertFalse(AylikHakedis.objects.filter(pk=october.pk).exists())

    def test_contract_change_rolls_back_when_outside_draft_has_manual_value(self):
        october, _ = HakedisRepository().prepare_month(self.contract, 2026, 10)
        october.prim = Decimal('100')
        october.hesapla()
        october.save()
        with self.assertRaisesMessage(ValueError, 'otomatik temizlenemez'):
            SozlesmeService().update(self.contract.pk, {
                'bitis_tarihi': date(2026, 9, 30),
                'maas_plani': [{
                    'sira_no': 1,
                    'baslangic_tarihi': '2026-09-01',
                    'bitis_tarihi': '2026-09-30',
                    'calisilan_gun': 30,
                    'maas': Decimal('40000'),
                    'aciklama': '',
                }],
            })
        self.contract.refresh_from_db()
        self.assertEqual(self.contract.bitis_tarihi, date(2027, 8, 31))
        self.assertTrue(AylikHakedis.objects.filter(pk=october.pk).exists())

    def test_locked_past_plan_cannot_change_but_future_row_can(self):
        september, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        september.durum = HakedisDurumu.ONAYLANDI
        september.save(update_fields=['durum'])
        with self.assertRaisesMessage(ValueError, 'maaş planı kilitlidir'):
            SozlesmeService().update(self.contract.pk, {
                'maas_plani': [
                    {
                        'sira_no': 1, 'baslangic_tarihi': '2026-09-01',
                        'bitis_tarihi': '2026-09-30', 'calisilan_gun': 30,
                        'maas': Decimal('41000'), 'aciklama': '',
                    },
                    {
                        'sira_no': 2, 'baslangic_tarihi': '2026-10-01',
                        'bitis_tarihi': '2026-10-31', 'calisilan_gun': 31,
                        'maas': Decimal('45000'), 'aciklama': '',
                    },
                ],
            })

        updated = SozlesmeService().update(self.contract.pk, {
            'maas_plani': [
                {
                    'sira_no': 1, 'baslangic_tarihi': '2026-09-01',
                    'bitis_tarihi': '2026-09-30', 'calisilan_gun': 30,
                    'maas': Decimal('40000'), 'aciklama': '',
                },
                {
                    'sira_no': 2, 'baslangic_tarihi': '2026-10-01',
                    'bitis_tarihi': '2026-10-31', 'calisilan_gun': 31,
                    'maas': Decimal('47000'), 'aciklama': '',
                },
            ],
        })
        self.assertEqual(updated.maas_plani.get(sira_no=2).maas, Decimal('47000'))

    def test_iban_save_ignores_nominal_salary_echo_on_locked_contract(self):
        september, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        september.durum = HakedisDurumu.ONAYLANDI
        september.save(update_fields=['durum'])
        plan = [
            {
                'sira_no': 1, 'baslangic_tarihi': '2026-09-01',
                'bitis_tarihi': '2026-09-30', 'calisilan_gun': 30,
                'maas': Decimal('40000'), 'aciklama': '',
            },
            {
                'sira_no': 2, 'baslangic_tarihi': '2026-10-01',
                'bitis_tarihi': '2026-10-31', 'calisilan_gun': 31,
                'maas': Decimal('45000'), 'aciklama': '',
            },
        ]
        updated = SozlesmeService().update(self.contract.pk, {
            'brut_maas': Decimal('45000'),
            'net_maas': Decimal('45000'),
            'maas_plani': plan,
            'personel_iban_payload': {
                'iban': 'TR330006100519786457841326',
                'iban_ad': 'Test',
                'iban_soyad': 'Personel',
            },
        })
        self.contract.refresh_from_db()
        self.personel.refresh_from_db()
        self.assertEqual(updated.brut_maas, Decimal('0'))
        self.assertEqual(self.contract.net_maas, Decimal('40000'))
        self.assertEqual(self.personel.iban, 'TR330006100519786457841326')

    def test_payroll_row_includes_personel_iban(self):
        from apps.personel.interfaces.sozlesme_views import _serialize_hakedis

        self.personel.iban = 'TR330006100519786457841326'
        self.personel.iban_ad = 'Test'
        self.personel.iban_soyad = 'Personel'
        self.personel.save(update_fields=['iban', 'iban_ad', 'iban_soyad'])
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        payload = _serialize_hakedis(row)
        self.assertEqual(payload['personel_iban'], 'TR33 0006 1005 1978 6457 8413 26')
        self.assertEqual(payload['personel_iban_sahibi'], 'Test Personel')

    def test_locked_contract_still_rejects_real_salary_change(self):
        september, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        september.durum = HakedisDurumu.ONAYLANDI
        september.save(update_fields=['durum'])
        with self.assertRaisesMessage(ValueError, 'brüt maaş'):
            SozlesmeService().update(self.contract.pk, {
                'brut_maas': Decimal('50000'),
                'maas_plani': [
                    {
                        'sira_no': 1, 'baslangic_tarihi': '2026-09-01',
                        'bitis_tarihi': '2026-09-30', 'calisilan_gun': 30,
                        'maas': Decimal('40000'), 'aciklama': '',
                    },
                    {
                        'sira_no': 2, 'baslangic_tarihi': '2026-10-01',
                        'bitis_tarihi': '2026-10-31', 'calisilan_gun': 31,
                        'maas': Decimal('45000'), 'aciklama': '',
                    },
                ],
            })

    def test_onaylandi_payroll_cannot_be_deleted(self):
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        row.durum = HakedisDurumu.ONAYLANDI
        row.save(update_fields=['durum'])
        ok, error = HakedisService().delete(row.pk)
        self.assertFalse(ok)
        self.assertIn('Yalnızca "Hesaplandı"', error)

    def test_onay_geri_al_returns_payroll_to_calculated(self):
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        approved, error = HakedisService().onayla(row.pk)
        self.assertIsNone(error)
        self.assertEqual(approved.durum, HakedisDurumu.ONAYLANDI)

        restored, error = HakedisService().onay_geri_al(approved.pk)
        self.assertIsNone(error)
        self.assertEqual(restored.durum, HakedisDurumu.HESAPLANDI)
        updated, error = HakedisService().update(restored.pk, {'notlar': 'Düzeltildi'})
        self.assertIsNone(error)
        self.assertEqual(updated.notlar, 'Düzeltildi')

    def test_paid_payroll_cannot_lose_approval_directly(self):
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        HakedisService().onayla(row.pk)
        paid, error = HakedisService().odendi_isaretle(row.pk, date(2026, 10, 5))
        self.assertIsNone(error)
        restored, error = HakedisService().onay_geri_al(paid.pk)
        self.assertIsNone(restored)
        self.assertIn('Önce ödemeyi iptal edin', error)
        paid.refresh_from_db()
        self.assertEqual(paid.durum, HakedisDurumu.ODENDI)
        self.assertEqual(paid.odeme_tarihi, date(2026, 10, 5))

    def test_calculated_payroll_cannot_be_unapproved(self):
        row, _ = HakedisRepository().prepare_month(self.contract, 2026, 9)
        restored, error = HakedisService().onay_geri_al(row.pk)
        self.assertIsNone(restored)
        self.assertIn('Onaylandı', error)

    def test_advance_installment_outside_contract_is_rejected(self):
        self.contract.bitis_tarihi = date(2026, 9, 30)
        self.contract.save(update_fields=['bitis_tarihi'])
        with self.assertRaisesMessage(ValueError, 'Sözleşme bu ay'):
            AvansService().create_plan({
                'sozlesme_id': self.contract.pk,
                'tarih': date(2026, 9, 1),
                'tutar': Decimal('1000'),
                'mahsup_yil': 2026,
                'mahsup_ay': 10,
            })
