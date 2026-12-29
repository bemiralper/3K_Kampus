from datetime import date, time, timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academic.tests import test_audit_regressions as fixtures
from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirHaftalikSlot,
    BirebirHakedis,
    BirebirOgrenciProgrami,
    HakedisDurumu,
    OturumDurumu,
)
from apps.ozel_ders.services.program_service import list_programs


class OzelDersWorkflowUpgradesTests(TestCase):
    setUp = fixtures.AcademicAuditRegressionTests.setUp
    contract = fixtures.AcademicAuditRegressionTests.contract

    def test_bulk_oturum_attendance_and_teacher_schedule_api(self):
        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        past = timezone.localdate() - timedelta(days=1)
        prog = BirebirOgrenciProgrami.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=self.ogrenci,
            baslangic_tarihi=past - timedelta(days=7),
        )
        BirebirHaftalikSlot.objects.create(
            program=prog,
            gun=past.isoweekday(),
            baslangic=time(16, 0),
            bitis=time(17, 0),
            ders=self.ders,
            ogretmen=self.teacher,
            hedef_dakika=300,
        )
        o1 = BirebirDersOturumu.objects.create(
            program=prog,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=self.ogrenci,
            ders=self.ders,
            ogretmen=self.teacher,
            session_date=past,
            start_time=time(16, 0),
            end_time=time(17, 0),
            durum=OturumDurumu.PLANLANDI,
        )
        o2 = BirebirDersOturumu.objects.create(
            program=prog,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=self.ogrenci,
            ders=self.ders,
            ogretmen=self.teacher,
            session_date=past,
            start_time=time(17, 30),
            end_time=time(18, 30),
            durum=OturumDurumu.PLANLANDI,
        )

        # Bulk mark both sessions ISLENDI
        res = client.post(
            '/api/ozel-ders/oturumlar/toplu-durum/',
            {'ids': [o1.pk, o2.pk], 'durum': 'ISLENDI'},
            format='json',
            **headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['data']['updated_count'], 2)
        o1.refresh_from_db()
        o2.refresh_from_db()
        self.assertEqual(o1.durum, OturumDurumu.ISLENDI)
        self.assertEqual(o2.durum, OturumDurumu.ISLENDI)

        # Program list exposes aggregate package progress
        rows = list_programs(kurum_id=self.kurum.pk, sube_id=self.sube.pk, egitim_yili_id=self.year.pk)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['islenen_ders'], 2)
        self.assertEqual(rows[0]['islenen_dakika'], 120)
        self.assertEqual(rows[0]['hedef_dakika_toplam'], 300)

        # Teacher day occupancy endpoint returns the slot by weekday and sessions by date
        sched_day = client.get(
            f'/api/ozel-ders/ogretmen-gunluk/?ogretmen_id={self.teacher.pk}&gun={past.isoweekday()}',
            **headers,
        )
        self.assertEqual(sched_day.status_code, 200)
        self.assertTrue(any(b['start_time'] == '16:00' and b['kind'] == 'ozel' for b in sched_day.json()['data']))

        sched_date = client.get(
            f'/api/ozel-ders/ogretmen-gunluk/?ogretmen_id={self.teacher.pk}&date={past.isoformat()}',
            **headers,
        )
        self.assertEqual(sched_date.status_code, 200)
        self.assertEqual(len([b for b in sched_date.json()['data'] if b['kind'] == 'ozel']), 2)

    def test_bulk_hakedis_recalculate_api_resolves_and_summarizes_gaps(self):
        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        day = date(2025, 9, 15)
        o_ok = BirebirDersOturumu.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=self.ogrenci,
            ders=self.ders,
            ogretmen=self.teacher,
            session_date=day,
            start_time=time(18, 0),
            end_time=time(19, 0),
            durum=OturumDurumu.ISLENDI,
        )
        BirebirHakedis.objects.create(
            oturum=o_ok,
            ogretmen=self.teacher,
            ders=self.ders,
            tarih=day,
            sure_dk=60,
            durum=HakedisDurumu.INCELEME,
            aciklama='Eski eksik',
        )

        # Before contract exists -> stays INCELEME and returns gap summary grouped by teacher
        r0 = client.post(
            '/api/ozel-ders/hakedis/toplu-hesapla/',
            {'yil': 2025, 'ay': 9},
            format='json',
            **headers,
        )
        self.assertEqual(r0.status_code, 200)
        self.assertEqual(r0.json()['data']['still_review_count'], 1)
        self.assertEqual(r0.json()['data']['gap_summary'][0]['ogretmen_id'], self.teacher.pk)

        # Add contract -> recalculates into TASLAK
        self.contract()
        r1 = client.post(
            '/api/ozel-ders/hakedis/toplu-hesapla/',
            {'yil': 2025, 'ay': 9},
            format='json',
            **headers,
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.json()['data']['resolved_count'], 1)
        self.assertEqual(r1.json()['data']['still_review_count'], 0)
        self.assertEqual(r1.json()['data']['gap_summary'], [])
