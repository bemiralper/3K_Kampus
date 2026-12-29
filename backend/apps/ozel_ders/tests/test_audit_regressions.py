"""Özel Dersler MOD 2 denetim regresyon testleri (OZL-B01..OZL-B05)."""
from __future__ import annotations

from datetime import date, time
import json

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext

from apps.academic.domain.lesson_session import LessonSession
from apps.academic.tests import test_audit_regressions as fixtures
from apps.egitim_paketleri.models import OzelDers
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.ozel_ders.domain.models import BirebirHaftalikSlot, BirebirOgrenciProgrami, ProgramDurumu
from apps.ozel_ders.services.oturum_service import teacher_day_schedule
from apps.ozel_ders.services.program_service import list_programs
from apps.ozel_ders.services.student_lesson_summary import calculate_student_private_lesson_summary
from apps.personel.domain.models import Personel
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube


class OzelDersAuditRegressions(TestCase):
    setUp = fixtures.AcademicAuditRegressionTests.setUp

    def _headers(self):
        return {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.year.pk),
        }

    def test_teacher_day_schedule_scopes_kurum_and_sube(self):
        """OZL-B01: teacher_day_schedule başka şube/kurumdaki LessonSession kayıtlarını sızdırmaz."""
        other_sube = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='SUBEB')
        seviye_b = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=other_sube, ad='10', kod='10B', aktif_mi=True,
        )
        sinif_b = Sinif.objects.create(
            kurum=self.kurum,
            sube=other_sube,
            egitim_yili=self.year,
            ad='10-B',
            sinif_seviyesi=seviye_b,
            aktif_mi=True,
        )
        LessonSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            timeslot=self.slot,
            sinif=self.sinif,
            ders=self.ders,
            ogretmen=self.teacher,
            session_date=self.monday,
            start_time=time(8, 0),
            end_time=time(8, 40),
            status='PLANNED',
        )
        LessonSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            timeslot=self.slot,
            sinif=sinif_b,
            ders=self.ders,
            ogretmen=self.teacher,
            session_date=self.monday,
            start_time=time(11, 0),
            end_time=time(11, 40),
            status='PLANNED',
        )

        rows = teacher_day_schedule(
            ogretmen_id=self.teacher.pk,
            session_date=self.monday.isoformat(),
            kurum_id=self.kurum.pk,
            sube_id=self.sube.pk,
        )
        sinif_items = [r for r in rows if r.get('kind') == 'sinif']
        self.assertEqual(len(sinif_items), 1)
        self.assertIn('9-A', sinif_items[0]['title'])
        self.assertEqual(sinif_items[0]['start_time'], '08:00')

    def test_ogretmen_gunluk_doluluk_validates_params_and_cross_tenant_teacher(self):
        """OZL-B01 & OZL-B05: geçersiz parametrelerde 400, başka kuruma ait öğretmende 403 döner."""
        other_kurum = Kurum.objects.create(ad='Başka Kurum', kod='BSK1')
        other_sube = Sube.objects.create(kurum=other_kurum, ad='Başka Şube', kod='BSKS1')
        foreign_teacher = Personel.objects.create(
            kurum=other_kurum, sube=other_sube, ad='Yabancı', soyad='Hoca', aktif_mi=True,
        )

        res_bad_id = self.client.get(
            '/api/ozel-ders/ogretmen-gunluk/',
            {'ogretmen_id': 'abc'},
            **self._headers(),
        )
        self.assertEqual(res_bad_id.status_code, 400)

        res_bad_gun = self.client.get(
            '/api/ozel-ders/ogretmen-gunluk/',
            {'ogretmen_id': str(self.teacher.pk), 'gun': '9'},
            **self._headers(),
        )
        self.assertEqual(res_bad_gun.status_code, 400)

        res_bad_date = self.client.get(
            '/api/ozel-ders/ogretmen-gunluk/',
            {'ogretmen_id': str(self.teacher.pk), 'date': 'not-a-date'},
            **self._headers(),
        )
        self.assertEqual(res_bad_date.status_code, 400)

        res_foreign = self.client.get(
            '/api/ozel-ders/ogretmen-gunluk/',
            {'ogretmen_id': str(foreign_teacher.pk), 'gun': '1'},
            **self._headers(),
        )
        self.assertEqual(res_foreign.status_code, 403)

    def test_bulk_hakedis_recalculate_rejects_invalid_and_cross_tenant_teacher(self):
        """OZL-B01 & OZL-B05: hakedis/toplu-hesapla geçersiz tipte 400, farklı kurumda 403 döner."""
        other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='DGR1')
        other_sube = Sube.objects.create(kurum=other_kurum, ad='Diğer Şube', kod='DGRS1')
        foreign_teacher = Personel.objects.create(
            kurum=other_kurum, sube=other_sube, ad='Başka', soyad='Hoca', aktif_mi=True,
        )

        res_bad = self.client.post(
            '/api/ozel-ders/hakedis/toplu-hesapla/',
            data=json.dumps({'yil': 2025, 'ay': 9, 'ogretmen_id': 'bad'}),
            content_type='application/json',
            **self._headers(),
        )
        self.assertEqual(res_bad.status_code, 400)

        res_foreign = self.client.post(
            '/api/ozel-ders/hakedis/toplu-hesapla/',
            data=json.dumps({'yil': 2025, 'ay': 9, 'ogretmen_id': foreign_teacher.pk}),
            content_type='application/json',
            **self._headers(),
        )
        self.assertEqual(res_foreign.status_code, 403)

    def test_ogrenci_ozet_donem_rejects_single_boundary_date(self):
        """OZL-B05: yalnızca start_date veya end_date gönderilince 400 döner."""
        res = self.client.get(
            f'/api/ozel-ders/ogrenci/{self.ogrenci.pk}/ozet-donem/',
            {'start_date': '2026-09-01'},
            **self._headers(),
        )
        self.assertEqual(res.status_code, 400)

    def test_list_programs_and_ozet_donem_avoid_n_plus_one(self):
        """OZL-B02 & OZL-B03: list_programs ve ozet-donem sorgu sayısı kayıt/gün sayısıyla ölçeklenmez."""
        fizik = Ders.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Fizik', kod='FIZ-N1', kisa_ad='Fiz',
        )
        paket = OzelDers.objects.create(
            ad='YKS Paket',
            kod='YKS-N1',
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            brut_fiyat=5000,
        )
        paket.dersler.add(self.ders, fizik)

        for idx in range(8):
            st = Ogrenci.objects.create(
                kurum=self.kurum, sube=self.sube, ad=f'Öğrenci{idx}', soyad='Deneme', aktif_mi=True,
            )
            prog = BirebirOgrenciProgrami.objects.create(
                kurum=self.kurum,
                sube=self.sube,
                egitim_yili=self.year,
                ogrenci=st,
                ozel_ders_paket=paket,
                baslangic_tarihi=date(2025, 9, 1),
                bitis_tarihi=date(2026, 6, 15),
                durum=ProgramDurumu.AKTIF,
            )
            BirebirHaftalikSlot.objects.create(
                program=prog,
                gun=1,
                baslangic=time(14, 0),
                bitis=time(15, 0),
                sure_dk=60,
                ders=self.ders,
                ogretmen=self.teacher,
                aktif=True,
            )

        with CaptureQueriesContext(connection) as ctx_list:
            listed = list_programs(
                kurum_id=self.kurum.pk, sube_id=self.sube.pk, egitim_yili_id=self.year.pk,
            )
        self.assertGreaterEqual(len(listed), 8)
        self.assertLessEqual(len(ctx_list), 12)
        sample = next((row for row in listed if row['slot_count'] > 0), None)
        self.assertIsNotNone(sample)
        self.assertTrue(sample['slot_ozeti'])
        self.assertEqual(sample['slot_ozeti'][0]['baslangic'], '14:00')
        self.assertTrue(sample['ogretmenler'])
        self.assertIn('ogrenci_sinif_ad', sample)

        with CaptureQueriesContext(connection) as ctx_summary:
            summary = calculate_student_private_lesson_summary(
                ogrenci_id=st.pk,
                kurum_id=self.kurum.pk,
                sube_id=self.sube.pk,
                start_date=date(2025, 9, 1),
                end_date=date(2026, 1, 15),  # 137 gün
            )
        self.assertIn('ozet', summary)
        self.assertLessEqual(len(ctx_summary), 16)
