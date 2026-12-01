"""Sözleşme bütünlük, koçluk koruma, indirim ve durum makinesi regresyon testleri."""
import io
import json
import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from apps.coaching.models import CoachProfile, CoachStudentAssignment
from apps.coaching.services.coach_student_visibility import reconcile_coaching_entitlement
from apps.coaching.services.eligibility import get_kocluk_ogrenci_ids
from apps.egitim_paketleri.application.services import EkHizmetService
from apps.egitim_paketleri.models import EkHizmet, GrupDersi, PremiumPaket
from decimal import Decimal
from apps.egitim_yili.domain.models import EgitimYili
from apps.finans.constants.payment_types import OdemeYontemiTipi
from apps.finans.domain.financial_account import MaliHesap
from apps.finans.domain.payment_method import OdemeYontemi
from apps.kurum.domain.models import Kurum
from apps.odeme_takip.application.services.fesih_service import FesihService
from apps.odeme_takip.application.services.indirim_service import IndirimService
from apps.odeme_takip.application.services.sozlesme_erisim_sync import sync_sozlesme_erisim
from apps.odeme_takip.application.services.sozlesme_service import SozlesmeService
from apps.odeme_takip.application.services.tahsilat_service import TahsilatService
from apps.odeme_takip.application.services.taksit_service import TaksitService
from apps.odeme_takip.domain.enums import (
    KalemTuru,
    FesihNedeni,
    OdemeTuru,
    OnayDurum,
    SozlesmeDurum,
    TahsilatDurum,
    TahsilatTuru,
    TaksitDurum,
)
from apps.odeme_takip.domain.models import (
    IndirimTuru,
    Sozlesme,
    SozlesmeIndirimi,
    SozlesmeKalemi,
    TahsilatDagitim,
    Taksit,
)
from apps.ogrenci.domain.models import Ogrenci, OgrenciEgitimPaketi, OgrenciEkHizmet
from apps.personel.domain.models import Personel
from apps.sube.domain.models import Sube

User = get_user_model()


class SozlesmeButunlukRegresyonTests(TestCase):
    def setUp(self):
        self.today = timezone.localdate()
        self.kurum = Kurum.objects.create(ad='Regresyon Kurum', kod='REG')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='REG')
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Enes', soyad='Yıldız', aktif_mi=True,
        )
        self.kocluk = EkHizmet.objects.create(
            ad='Koçluk Hizmeti', kod='KOC-REG', hizmet_turu='kocluk',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, brut_fiyat=300000,
        )
        self.kutuphane = EkHizmet.objects.create(
            ad='Kütüphane', kod='KUT-REG', hizmet_turu='kutuphane',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, brut_fiyat=200000,
        )
        self.grup = GrupDersi.objects.create(
            ad='YKS Sayısal', kod='YKS-SAY', kurum=self.kurum, sube=self.sube,
            egitim_yili=self.ey, brut_fiyat=1000000,
        )
        self.grup.dahil_ek_hizmetler.add(self.kocluk)

        self.personel = Personel.objects.create(
            kurum=self.kurum, sube=self.sube,
            ad='Ayşe', soyad='Koç', tc_kimlik_no='12345678901',
        )
        self.coach = CoachProfile.objects.create(
            teacher=self.personel, capacity=10, is_active=True, is_coach=True,
        )
        self.mali_hesap = MaliHesap.objects.create(sube=self.sube, ad='Merkez Kasa')
        self.odeme_yontemi = OdemeYontemi.objects.create(
            mali_hesap=self.mali_hesap,
            kurum=self.kurum,
            ad='Nakit',
            tip=OdemeYontemiTipi.NAKIT,
            komisyon_orani=Decimal('0'),
        )

    def _create_active_grup_contract_with_coach(self):
        sozlesme, err = SozlesmeService().create({
            'ogrenci_id': self.ogrenci.id,
            'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id,
            'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'grup_dersi',
            'paket_id': self.grup.id,
            'paket_adi': self.grup.ad,
            'brut_tutar': 1000000,
            'net_tutar': 1000000,
            'odeme_turu': OdemeTuru.TAKSITLI,
            'odeme_yontemi_id': self.odeme_yontemi.id,
            'taksit_sayisi': 2,
            'ilk_odeme_tarihi': self.today + timedelta(days=30),
        })
        self.assertIsNone(err)
        SozlesmeService().change_status(sozlesme.id, SozlesmeDurum.AKTIF)
        assignment = CoachStudentAssignment.objects.create(
            coach=self.coach,
            student=self.ogrenci,
            start_date=self.today,
            is_primary=True,
        )
        return Sozlesme.objects.get(pk=sozlesme.id), assignment

    # ── 1. Enes Yıldız senaryosu: grup dersi + dahil koçluk + sözleşme düzenleme ──
    def test_grup_dersi_duzenlemede_kocluk_ve_koc_atamasi_korunur(self):
        sozlesme, assignment = self._create_active_grup_contract_with_coach()
        self.assertIn(self.ogrenci.id, get_kocluk_ogrenci_ids(kurum_id=self.kurum.id))

        # Sözleşme düzenle (ör. kütüphane ekle veya not güncelle) — koç ataması düşmemeli
        updated, err = SozlesmeService().update(sozlesme.id, {
            'paket_turu': 'grup_dersi',
            'paket_id': self.grup.id,
            'paket_adi': self.grup.ad,
            'brut_tutar': 1000000,
            'net_tutar': 1000000,
            'kalemler': [
                {
                    'kalem_turu': 'ek_hizmet',
                    'kalem_id': self.kutuphane.id,
                    'kalem_adi': self.kutuphane.ad,
                    'brut_tutar': 200000,
                    'net_tutar': 200000,
                },
            ],
            'expected_versiyon': sozlesme.versiyon,
        })
        self.assertIsNone(err)
        self.assertIsNotNone(updated)
        assignment.refresh_from_db()
        self.assertIsNone(assignment.end_date)
        self.assertIn(self.ogrenci.id, get_kocluk_ogrenci_ids(kurum_id=self.kurum.id))

    # ── 2. Sonradan kalem ekleme mevcut koç atamasını korur ──
    def test_kalem_ekle_mevcut_koc_atamasini_korur(self):
        sozlesme, assignment = self._create_active_grup_contract_with_coach()
        kalem, err = SozlesmeService().kalem_ekle(sozlesme.id, {
            'kalem_turu': KalemTuru.EK_HIZMET,
            'kalem_id': self.kutuphane.id,
            'kalem_adi': self.kutuphane.ad,
            'brut_tutar': 200000,
            'net_tutar': 200000,
        })
        self.assertIsNone(err)
        self.assertIsNotNone(kalem)
        assignment.refresh_from_db()
        self.assertIsNone(assignment.end_date)

    # ── 3. Koçluk kalemi çıkarılınca koçluk hakkı ve koç ataması kapanır ──
    def test_kocluk_kalemi_cikarilinca_koc_atamasi_kapanir(self):
        sozlesme, err = SozlesmeService().create({
            'ogrenci_id': self.ogrenci.id,
            'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id,
            'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'ek_hizmet',
            'paket_adi': 'Ek Hizmetler',
            'odeme_yontemi_id': self.odeme_yontemi.id,
            'brut_tutar': 0,
            'net_tutar': 0,
            'kalemler': [
                {
                    'kalem_turu': 'ek_hizmet',
                    'kalem_id': self.kocluk.id,
                    'kalem_adi': self.kocluk.ad,
                    'brut_tutar': 300000,
                    'net_tutar': 300000,
                },
                {
                    'kalem_turu': 'ek_hizmet',
                    'kalem_id': self.kutuphane.id,
                    'kalem_adi': self.kutuphane.ad,
                    'brut_tutar': 200000,
                    'net_tutar': 200000,
                },
            ],
        })
        self.assertIsNone(err)
        SozlesmeService().change_status(sozlesme.id, SozlesmeDurum.AKTIF)
        assignment = CoachStudentAssignment.objects.create(
            coach=self.coach, student=self.ogrenci, start_date=self.today, is_primary=True,
        )
        kocluk_kalem = SozlesmeKalemi.objects.get(sozlesme=sozlesme, kalem_id=self.kocluk.id)
        ok, err = SozlesmeService().kalem_cikar(kocluk_kalem.id)
        self.assertTrue(ok)
        self.assertIsNone(err)
        assignment.refresh_from_db()
        self.assertIsNotNone(assignment.end_date)
        self.assertEqual(assignment.end_reason, CoachStudentAssignment.EndReason.GECERLI_SOZLESME_YOK)
        self.assertNotIn(self.ogrenci.id, get_kocluk_ogrenci_ids(kurum_id=self.kurum.id))

    # ── 4. Katalogda EkHizmet pasife alınınca koçluk hakkı ve koç ataması kapanır ──
    def test_ek_hizmet_pasife_alininca_koc_atamasi_kapanir(self):
        sozlesme, assignment = self._create_active_grup_contract_with_coach()
        self.assertTrue(
            OgrenciEkHizmet.objects.filter(ogrenci=self.ogrenci, ek_hizmet=self.kocluk, aktif_mi=True).exists()
        )
        updated_hizmet, err = EkHizmetService().update(self.kocluk.id, {
            'ad': self.kocluk.ad,
            'kod': self.kocluk.kod,
            'hizmet_turu': self.kocluk.hizmet_turu,
            'kurum_id': self.kurum.id,
            'sube_id': self.sube.id,
            'egitim_yili_id': self.ey.id,
            'brut_fiyat': self.kocluk.brut_fiyat,
            'aktif_mi': False,
        })
        self.assertIsNone(err)
        self.assertFalse(updated_hizmet.aktif_mi)
        self.assertFalse(
            OgrenciEkHizmet.objects.filter(ogrenci=self.ogrenci, ek_hizmet=self.kocluk, aktif_mi=True).exists()
        )
        assignment.refresh_from_db()
        self.assertIsNotNone(assignment.end_date)

    # ── 5. Bireysel koçluk iptalinde koç ataması kapanır (sözleşme gerekmeden) ──
    def test_bireysel_kocluk_iptal_edildiginde_koc_atamasi_kapanir(self):
        satis = OgrenciEkHizmet.objects.create(
            ogrenci=self.ogrenci,
            ek_hizmet=self.kocluk,
            kaynak_paket_turu='bireysel',
            aktif_mi=True,
        )
        assignment = CoachStudentAssignment.objects.create(
            coach=self.coach, student=self.ogrenci, start_date=self.today, is_primary=True,
        )
        self.assertIn(self.ogrenci.id, get_kocluk_ogrenci_ids(kurum_id=self.kurum.id))
        satis.aktif_mi = False
        satis.save(update_fields=['aktif_mi'])
        reconcile_coaching_entitlement(
            self.ogrenci.id,
            had_coaching_access=True,
            require_contract=False,
        )
        assignment.refresh_from_db()
        self.assertIsNotNone(assignment.end_date)

    # ── 6. Onaylı SozlesmeIndirimi update'te korunur ve aktif sözleşmede taksit dengelenir ──
    def test_onayli_indirim_korunur_ve_aktif_sozlesmede_taksit_dengelenir(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        indirim_turu = IndirimTuru.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Kardeş İndirimi', kod='KARDES',
            max_oran=25, onay_gerektiren_oran=20,
        )
        indirim, err = IndirimService().add_discount(sozlesme.id, {
            'indirim_turu_id': indirim_turu.id,
            'oran': 0,
            'tutar': 100000,  # %10 <= max_oran(25), <= onay_gerektiren_oran(20) -> otomatik onay
        })
        self.assertIsNone(err)
        self.assertEqual(indirim.onay_durumu, OnayDurum.ONAYLANDI)
        sozlesme.refresh_from_db()
        self.assertEqual(sozlesme.net_tutar, 900000)
        kalan_toplam = sum(
            t.kalan_tutar for t in Taksit.objects.filter(sozlesme=sozlesme).exclude(durum=TaksitDurum.IPTAL)
        )
        self.assertEqual(kalan_toplam, 900000)

        # Tutar bazlı indirim max_oran aşarsa reddedilmeli
        _, err_over = IndirimService().add_discount(sozlesme.id, {
            'indirim_turu_id': indirim_turu.id,
            'oran': 0,
            'tutar': 400000,  # %40 > max_oran(25)
        })
        self.assertIsNotNone(err_over)

        # Sözleşme update'inde onaylı SozlesmeIndirimi silinmeden net_tutar içinde korunmalı
        updated, err = SozlesmeService().update(sozlesme.id, {
            'paket_turu': 'grup_dersi',
            'paket_id': self.grup.id,
            'paket_adi': self.grup.ad,
            'brut_tutar': 1000000,
            'net_tutar': 1000000,
            'kalemler': [],
        })
        self.assertIsNone(err)
        self.assertEqual(updated.toplam_indirim_tutari, 100000)
        self.assertEqual(updated.net_tutar, 900000)

    # ── 7. Optimistic locking (VERSION_CONFLICT) ──
    def test_versiyon_cakismasi_reddedilir(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        updated, err = SozlesmeService().update(sozlesme.id, {
            'notlar': 'Eski sürüm',
            'expected_versiyon': sozlesme.versiyon + 99,
        })
        self.assertIsNone(updated)
        self.assertIsInstance(err, dict)
        self.assertEqual(err.get('code'), 'VERSION_CONFLICT')

    # ── 8. Tenant izolasyonu ──
    def test_farkli_kurum_ogrencisiyle_sozlesme_reddedilir(self):
        diger_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='DGR')
        diger_sube = Sube.objects.create(kurum=diger_kurum, ad='Diğer Şube', kod='DGR')
        sozlesme, err = SozlesmeService().create({
            'ogrenci_id': self.ogrenci.id,
            'egitim_yili_id': self.ey.id,
            'kurum_id': diger_kurum.id,
            'sube_id': diger_sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'ek_hizmet',
            'paket_adi': 'Ek',
            'brut_tutar': 100000,
            'net_tutar': 100000,
        })
        self.assertIsNone(sozlesme)
        self.assertIsNotNone(err)

    # ── 9. Durum makinesi (FESHEDILMIS engeli, IPTAL/Fesih kısmi taksit, yuzde koruması) ──
    def test_durum_makinesi_ve_kismi_taksit_korumasi(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()

        # change_status ile doğrudan FESHEDILMIS reddedilmeli
        res, err = SozlesmeService().change_status(sozlesme.id, SozlesmeDurum.FESHEDILMIS)
        self.assertIsNone(res)
        self.assertEqual(err.get('code'), 'FESIH_SERVISI_GEREKLI')

        # İlk taksite kısmi ödeme simüle et
        t1 = Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no').first()
        t1.odenen_tutar = 200000
        t1.kalan_tutar = t1.tutar - 200000
        t1.durum = TaksitDurum.KISMI_ODENDI
        t1.save(update_fields=['odenen_tutar', 'kalan_tutar', 'durum'])

        # Ödemeli taksit varken yontem='yuzde' reddedilmeli
        _, err_pct = TaksitService().smart_recreate(
            sozlesme, yontem='yuzde', yuzde_listesi=[50, 50],
        )
        self.assertIsNotNone(err_pct)

        # IPTAL edildiğinde kısmi taksitin kalanı 0'lanır, ödenen tutarı korunur; açık taksit iptal edilir
        cancelled, err = SozlesmeService().change_status(sozlesme.id, SozlesmeDurum.IPTAL, aciklama='Test iptal')
        self.assertIsNone(err)
        self.assertEqual(cancelled.durum, SozlesmeDurum.IPTAL)
        t1.refresh_from_db()
        self.assertEqual(t1.odenen_tutar, 200000)
        self.assertEqual(t1.kalan_tutar, 0)
        self.assertEqual(t1.durum, TaksitDurum.ODENDI)
        t2 = Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no').last()
        self.assertEqual(t2.durum, TaksitDurum.IPTAL)

    def test_fesih_revert_edilemez(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        fesih, err = FesihService().fesih_uygula(
            sozlesme.id,
            self.today + timedelta(days=10),
            FesihNedeni.DIGER,
        )
        self.assertIsNone(err)
        self.assertIsNotNone(fesih)
        reverted, rev_err = SozlesmeService().revert_last_status(sozlesme.id)
        self.assertIsNone(reverted)
        self.assertIsNotNone(rev_err)

    # ── 10. audit_kocluk_erisim komutu ──
    def test_audit_kocluk_erisim_dry_run_ve_apply_journal(self):
        # 1) Hakkı var ama ataması GECERLI_SOZLESME_YOK ile düşmüş öğrenci
        sozlesme, assignment = self._create_active_grup_contract_with_coach()
        assignment.end_date = self.today
        assignment.end_reason = CoachStudentAssignment.EndReason.GECERLI_SOZLESME_YOK
        assignment.save(update_fields=['end_date', 'end_reason'])

        # 2) Sözleşmesi var, koçluk hakkı yok ama açık koç ataması kalmış öğrenci
        ogr2 = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Veli', soyad='Kaya', aktif_mi=True,
        )
        sz2, err = SozlesmeService().create({
            'ogrenci_id': ogr2.id,
            'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id,
            'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'ek_hizmet',
            'paket_adi': 'Ek',
            'odeme_yontemi_id': self.odeme_yontemi.id,
            'brut_tutar': 0,
            'net_tutar': 0,
            'kalemler': [{
                'kalem_turu': 'ek_hizmet',
                'kalem_id': self.kutuphane.id,
                'kalem_adi': self.kutuphane.ad,
                'brut_tutar': 200000,
                'net_tutar': 200000,
            }],
        })
        self.assertIsNone(err)
        SozlesmeService().change_status(sz2.id, SozlesmeDurum.AKTIF)
        stale_assignment = CoachStudentAssignment.objects.create(
            coach=self.coach, student=ogr2, start_date=self.today, is_primary=True,
        )

        # Dry-run
        out = io.StringIO()
        call_command(
            'audit_kocluk_erisim', kurum_id=self.kurum.id, dry_run=True, stdout=out,
        )
        report = json.loads(out.getvalue())
        self.assertTrue(report['salt_okunur'])
        self.assertEqual(report['ozet']['hakki_var_atamasi_dusmus_sayisi'], 1)
        self.assertEqual(report['ozet']['hakki_yok_atamasi_acik_sayisi'], 1)
        self.assertEqual(report['hakki_var_atamasi_dusmus'][0]['ogrenci_id'], self.ogrenci.id)
        self.assertEqual(report['hakki_yok_atamasi_acik'][0]['ogrenci_id'], ogr2.id)

        # Apply + journal
        with tempfile.TemporaryDirectory() as tmpdir:
            journal_file = Path(tmpdir) / 'kocluk_journal.json'
            out_apply = io.StringIO()
            call_command(
                'audit_kocluk_erisim',
                kurum_id=self.kurum.id,
                close_stale_assignments=True,
                apply=True,
                journal=str(journal_file),
                stdout=out_apply,
            )
            applied = json.loads(out_apply.getvalue())
            self.assertFalse(applied['salt_okunur'])
            self.assertEqual(applied['ozet']['kapatilan_atama_sayisi'], 1)
            self.assertTrue(journal_file.exists())
            journal_data = json.loads(journal_file.read_text(encoding='utf-8'))
            self.assertEqual(len(journal_data['degisiklikler']), 1)

        stale_assignment.refresh_from_db()
        self.assertIsNotNone(stale_assignment.end_date)
        # Hakkı var ama düşmüş olan öğrenciye otomatik dokunulmamış olmalı
        assignment.refresh_from_db()
        self.assertIsNotNone(assignment.end_date)

    def test_yasal_alanlar_boolean_ve_enum_olarak_kaydedilir(self):
        payload = {
            'ogrenci_id': self.ogrenci.id, 'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id, 'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'grup_dersi', 'paket_id': self.grup.id,
            'paket_adi': self.grup.ad, 'brut_tutar': 1000000,
            'net_tutar': 1000000, 'egitim_turu': 'yks',
            'muacceliyet_durumu': True, 'cayma_suresi': 14,
        }
        sozlesme, err = SozlesmeService().create(payload)
        self.assertIsNone(err)
        self.assertEqual(sozlesme.egitim_turu, 'yks')
        self.assertIs(sozlesme.muacceliyet_durumu, True)
        self.assertEqual(sozlesme.cayma_suresi, 14)

        invalid, invalid_err = SozlesmeService().create({
            **payload, 'egitim_turu': 'online', 'muacceliyet_durumu': 'evet',
        })
        self.assertIsNone(invalid)
        self.assertIsNotNone(invalid_err)

    def test_audit_journal_yazilamazsa_atama_kapanmaz(self):
        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Journal', soyad='Rollback',
            aktif_mi=True,
        )
        sozlesme, err = SozlesmeService().create({
            'ogrenci_id': ogrenci.id, 'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id, 'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'ek_hizmet', 'paket_adi': 'Koçluksuz',
            'brut_tutar': 0, 'net_tutar': 0,
            'kalemler': [{
                'kalem_turu': 'ek_hizmet', 'kalem_id': self.kutuphane.id,
                'kalem_adi': self.kutuphane.ad,
                'brut_tutar': 200000, 'net_tutar': 200000,
            }],
        })
        self.assertIsNone(err)
        SozlesmeService().change_status(sozlesme.id, SozlesmeDurum.AKTIF)
        assignment = CoachStudentAssignment.objects.create(
            coach=self.coach, student=ogrenci, start_date=self.today,
            is_primary=True,
        )
        with tempfile.TemporaryDirectory() as tmpdir:
            with patch(
                'apps.coaching.management.commands.audit_kocluk_erisim._write_journal',
                side_effect=OSError('disk full'),
            ):
                with self.assertRaises(OSError):
                    call_command(
                        'audit_kocluk_erisim',
                        kurum_id=self.kurum.id,
                        close_stale_assignments=True,
                        apply=True,
                        journal=str(Path(tmpdir) / 'journal.json'),
                    )
        assignment.refresh_from_db()
        self.assertIsNone(assignment.end_date)

    def test_ayni_kalemlerle_metadata_guncellemesi_taksitleri_degistirmez(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        fields = (
            'id', 'taksit_no', 'vade_tarihi', 'tutar',
            'odenen_tutar', 'kalan_tutar', 'durum',
        )
        once = list(Taksit.objects.filter(sozlesme=sozlesme).values_list(*fields))
        kalemler = [{
            'kalem_turu': k.kalem_turu, 'kalem_id': k.kalem_id,
            'kalem_adi': k.kalem_adi, 'brut_tutar': k.brut_tutar,
            'kdv_orani': k.kdv_orani, 'indirim_tutari': k.indirim_tutari,
            'net_tutar': k.net_tutar,
        } for k in sozlesme.kalemler.all()]
        updated, err = SozlesmeService().update(sozlesme.id, {
            'notlar': 'Yalnız metadata',
            'paket_turu': sozlesme.paket_turu, 'paket_id': sozlesme.paket_id,
            'paket_adi': sozlesme.paket_adi, 'brut_tutar': sozlesme.brut_tutar,
            'kalemler': kalemler, 'expected_versiyon': sozlesme.versiyon,
        })
        self.assertIsNone(err)
        self.assertEqual(updated.versiyon, sozlesme.versiyon + 1)
        self.assertEqual(
            list(Taksit.objects.filter(sozlesme=sozlesme).values_list(*fields)),
            once,
        )

    def test_taslak_guncellemesi_versiyon_artirir_ve_eski_surumu_reddeder(self):
        sozlesme, err = SozlesmeService().create({
            'ogrenci_id': self.ogrenci.id, 'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id, 'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'grup_dersi', 'paket_id': self.grup.id,
            'paket_adi': self.grup.ad, 'brut_tutar': 1000000,
            'net_tutar': 1000000,
        })
        self.assertIsNone(err)
        eski = sozlesme.versiyon
        updated, err = SozlesmeService().update(sozlesme.id, {
            'notlar': 'Birinci kayıt', 'expected_versiyon': eski,
        })
        self.assertIsNone(err)
        self.assertEqual(updated.versiyon, eski + 1)
        stale, stale_err = SozlesmeService().update(sozlesme.id, {
            'notlar': 'Eski sekme', 'expected_versiyon': eski,
        })
        self.assertIsNone(stale)
        self.assertEqual(stale_err.get('code'), 'VERSION_CONFLICT')

    def test_mevcut_pasif_katalog_kalemi_metadata_kaydini_engellemez(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        self.grup.aktif_mi = False
        self.grup.save(update_fields=['aktif_mi'])
        updated, err = SozlesmeService().update(sozlesme.id, {
            'paket_turu': sozlesme.paket_turu,
            'paket_id': sozlesme.paket_id,
            'paket_adi': sozlesme.paket_adi,
            'brut_tutar': sozlesme.brut_tutar,
            'kalemler': [{
                'kalem_turu': 'paket', 'kalem_id': self.grup.id,
                'kalem_adi': self.grup.ad, 'brut_tutar': sozlesme.brut_tutar,
                'net_tutar': sozlesme.net_tutar,
            }],
            'notlar': 'Tarihsel pasif paket korunur',
            'expected_versiyon': sozlesme.versiyon,
        })
        self.assertIsNone(err)
        self.assertIsNotNone(updated)

    def test_katalog_ve_finans_baglantilari_tenant_disina_cikamaz(self):
        diger_kurum = Kurum.objects.create(ad='Tenant 2', kod='TEN2')
        diger_sube = Sube.objects.create(kurum=diger_kurum, ad='Şube 2', kod='TEN2')
        diger_grup = GrupDersi.objects.create(
            ad='Yabancı Paket', kod='YBN', kurum=diger_kurum,
            sube=diger_sube, egitim_yili=self.ey, brut_fiyat=1000,
        )
        diger_hesap = MaliHesap.objects.create(sube=diger_sube, ad='Yabancı Kasa')
        diger_yontem = OdemeYontemi.objects.create(
            mali_hesap=diger_hesap, kurum=diger_kurum, ad='Yabancı Nakit',
            tip=OdemeYontemiTipi.NAKIT, komisyon_orani=Decimal('0'),
        )
        base = {
            'ogrenci_id': self.ogrenci.id, 'egitim_yili_id': self.ey.id,
            'kurum_id': self.kurum.id, 'sube_id': self.sube.id,
            'baslangic_tarihi': self.today,
            'bitis_tarihi': self.today + timedelta(days=300),
            'paket_turu': 'grup_dersi', 'paket_adi': 'Paket',
            'brut_tutar': 1000, 'net_tutar': 1000,
        }
        _, root_err = SozlesmeService().create({**base, 'paket_id': diger_grup.id})
        self.assertIsNotNone(root_err)
        _, child_err = SozlesmeService().create({
            **base, 'paket_id': self.grup.id,
            'kalemler': [{
                'kalem_turu': 'grup_dersi', 'kalem_id': diger_grup.id,
                'kalem_adi': diger_grup.ad, 'brut_tutar': 1000, 'net_tutar': 1000,
            }],
        })
        self.assertIsNotNone(child_err)
        _, finance_err = SozlesmeService().create({
            **base, 'paket_id': self.grup.id,
            'odeme_yontemi_id': diger_yontem.id,
            'mali_hesap_id': diger_hesap.id,
        })
        self.assertIsNotNone(finance_err)

    def test_iptal_edilen_sozlesme_otomatik_geri_alinamaz(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        _, err = SozlesmeService().change_status(
            sozlesme.id, SozlesmeDurum.IPTAL, aciklama='İptal testi',
        )
        self.assertIsNone(err)
        yonetici = User.objects.create_superuser(
            username='revert-admin', password='test-pass',
        )
        reverted, revert_err = SozlesmeService().revert_last_status(
            sozlesme.id, user=yonetici,
        )
        self.assertIsNone(reverted)
        self.assertEqual(revert_err.get('code'), 'IPTAL_GERI_ALINAMAZ')

    def test_yeni_paket_eklemek_eski_paket_snapshotini_yenilemez(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        sozlesme.refresh_from_db()
        eski_key = f'grup_dersi:{self.grup.id}'
        eski_spec = dict(sozlesme.erisim_kapsam_anlik[eski_key])
        sonradan = EkHizmet.objects.create(
            ad='Sonradan Dahil', kod='SONRA', hizmet_turu='kutuphane',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, brut_fiyat=1,
        )
        self.grup.dahil_ek_hizmetler.add(sonradan)
        ikinci = PremiumPaket.objects.create(
            ad='İkinci Paket', kod='IKINCI', kurum=self.kurum,
            sube=self.sube, egitim_yili=self.ey, brut_fiyat=1000,
        )
        _, err = SozlesmeService().kalem_ekle(sozlesme.id, {
            'kalem_turu': 'premium', 'kalem_id': ikinci.id,
            'kalem_adi': ikinci.ad, 'brut_tutar': 1000, 'net_tutar': 1000,
        })
        self.assertIsNone(err)
        sozlesme.refresh_from_db()
        self.assertEqual(sozlesme.erisim_kapsam_anlik[eski_key], eski_spec)
        self.assertNotIn(sonradan.id, sozlesme.erisim_kapsam_anlik[eski_key]['ek'])

    def test_emanet_mahsup_onceki_dagitimlari_korur(self):
        sozlesme, _ = self._create_active_grup_contract_with_coach()
        emanet, err = TahsilatService().create({
            'sozlesme_id': sozlesme.id,
            'odeme_yontemi_id': self.odeme_yontemi.id,
            'mali_hesap_id': self.mali_hesap.id,
            'tutar': 1200000, 'tahsilat_tarihi': self.today,
        })
        self.assertIsNone(err)
        self.assertEqual(emanet.tahsilat_turu, TahsilatTuru.EMANET)
        yeni_taksit = Taksit.objects.create(
            sozlesme=sozlesme, taksit_no=3,
            vade_tarihi=self.today + timedelta(days=90),
            tutar=300000, kalan_tutar=300000,
        )
        mahsup, mahsup_err = TahsilatService().apply_advance(
            sozlesme.id, emanet.id, yeni_taksit.id,
        )
        self.assertIsNone(mahsup_err)
        self.assertEqual(mahsup.tutar, 200000)
        emanet.refresh_from_db()
        self.assertEqual(emanet.durum, TahsilatDurum.AKTIF)
        self.assertTrue(TahsilatDagitim.objects.filter(
            tahsilat=mahsup, taksit=yeni_taksit, tutar=200000,
        ).exists())
        self.assertEqual(
            list(Taksit.objects.filter(sozlesme=sozlesme).order_by('taksit_no')
                 .values_list('kalan_tutar', flat=True)),
            [0, 0, 100000],
        )
