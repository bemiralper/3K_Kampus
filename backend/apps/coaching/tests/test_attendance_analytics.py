"""Devamsızlık Analiz & Takip Merkezi API ve servis testleri."""
from datetime import date, time, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.academic.domain.class_period_attendance import (
    ClassPeriodAttendanceRecord,
    ClassPeriodAttendanceSession,
    ClassPeriodCode,
)
from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
from apps.academic.domain.student_class_placement import StudentClassPlacement
from apps.coaching.models import (
    AttendanceThresholdSetting,
    CoachProfile,
    CoachStudentAssignment,
)
from apps.communication.domain.models import (
    Conversation,
    Message,
    MessageDirection,
    MessageStatus,
)
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.kutuphane.domain.models import (
    AssignmentStatus,
    AttendanceRecord,
    AttendanceSession,
    AttendanceStatus,
    Library,
    Seat,
    SeatAssignment,
    SessionCode,
)
from apps.ogrenci.domain.models import Ogrenci
from apps.personel.domain.models import Personel
from apps.roller.models import Role, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class AttendanceAnalyticsApiTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Analiz Kurum', kod='ANK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='ANK-M')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='ANK-B')
        self.year = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.year,
            name='Güz',
            code='ANK-G',
            start_date=date(2025, 9, 1),
            end_date=date(2026, 6, 30),
            is_active=True,
        )
        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='12', kod='A12', aktif_mi=True,
        )
        self.sinif_1 = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year,
            ad='12-A', sinif_seviyesi=self.seviye, term=self.term, aktif_mi=True,
        )
        self.sinif_2 = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year,
            ad='12-B', sinif_seviyesi=self.seviye, term=self.term, aktif_mi=True,
        )
        AttendanceThresholdSetting.objects.create(
            kurum=self.kurum,
            absence_attention=1,
            absence_alarm=2,
            late_attention=2,
            late_alarm=4,
            consecutive_absent_alarm=2,
        )

        self.admin = User.objects.create_superuser(
            username='admin.analiz@test.local', email='a@t.local', password='test',
        )
        coach_user = User.objects.create_user(username='koc.analiz@test.local', password='test')
        personel = Personel.objects.create(
            user=coach_user, kurum=self.kurum, sube=self.sube_a,
            ad='Ayşe', soyad='Koç', tc_kimlik_no='44444444441', aktif_mi=True,
        )
        self.coach = CoachProfile.objects.create(teacher=personel, is_active=True)

        self.s1 = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Ali', soyad='Yılmaz',
            tc_kimlik_no='33333333331', aktif_mi=True,
        )
        self.s2 = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Zeynep', soyad='Kaya',
            tc_kimlik_no='33333333332', aktif_mi=True,
        )
        self.s_other_sube = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_b, ad='Diğer', soyad='Şube',
            tc_kimlik_no='33333333333', aktif_mi=True,
        )

        StudentClassPlacement.objects.create(
            student=self.s1, classroom=self.sinif_1, academic_year=self.year,
            term=self.term, is_active=True,
        )
        StudentClassPlacement.objects.create(
            student=self.s2, classroom=self.sinif_2, academic_year=self.year,
            term=self.term, is_active=True,
        )
        CoachStudentAssignment.objects.create(
            student=self.s1, coach=self.coach, is_primary=True, start_date=date(2025, 9, 1),
        )

        # Kütüphane kaydı (yalnız s1)
        self.library = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube_a.id,
            ad='Salon 1', kod='SLN-1', kapasite=20, aktif_mi=True,
        )
        self.seat = Seat.objects.create(
            library=self.library, masa_no='M-01', aktif_mi=True,
        )
        SeatAssignment.objects.create(
            library=self.library, seat=self.seat, ogrenci_id=self.s1.id,
            durum=AssignmentStatus.ACTIVE, baslangic_tarihi=date(2025, 9, 1),
        )

        # Mevcut dönem: 2025-11-10 .. 2025-11-19 (10 gün)
        # Önceki dönem: 2025-10-31 .. 2025-11-09 (10 gün)
        self.end_day = date(2025, 11, 19)
        self.start_day = date(2025, 11, 10)
        self.prev_day = date(2025, 11, 5)

        # Önceki dönemde s1 sınıfta PRESENT
        sess_prev = ClassPeriodAttendanceSession.objects.create(
            sinif=self.sinif_1, term=self.term, egitim_yili=self.year,
            session_date=self.prev_day, period=ClassPeriodCode.MORNING, is_active=True,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=sess_prev, student=self.s1, status=StudentAttendanceStatus.PRESENT,
        )

        # Mevcut dönemde s1: 2 gün üst üste ABSENT (sınıf) + 1 gün PRESENT (kütüphane)
        for d in (date(2025, 11, 18), date(2025, 11, 19)):
            cs = ClassPeriodAttendanceSession.objects.create(
                sinif=self.sinif_1, term=self.term, egitim_yili=self.year,
                session_date=d, period=ClassPeriodCode.MORNING, is_active=True,
            )
            ClassPeriodAttendanceRecord.objects.create(
                session=cs, student=self.s1, status=StudentAttendanceStatus.ABSENT,
            )
        ls = AttendanceSession.objects.create(
            library=self.library, tarih=date(2025, 11, 17), periyot_kodu=SessionCode.AFTERNOON,
            acan_id=self.admin.id,
        )
        AttendanceRecord.objects.create(
            attendance_session=ls, ogrenci_id=self.s1.id, durum=AttendanceStatus.PRESENT,
            kaydeden_id=self.admin.id,
        )

        # Mevcut dönemde s2: 1 gün LATE (sınıf 2)
        cs2 = ClassPeriodAttendanceSession.objects.create(
            sinif=self.sinif_2, term=self.term, egitim_yili=self.year,
            session_date=date(2025, 11, 19), period=ClassPeriodCode.MORNING, is_active=True,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=cs2, student=self.s2, status=StudentAttendanceStatus.LATE,
            late_time=time(9, 15),
        )

        # s1 için okunmuş WhatsApp devamsızlık bildirimi
        conv = Conversation.objects.create(
            kurum=self.kurum, ogrenci=self.s1, contact_phone='905551112233',
        )
        Message.objects.create(
            conversation=conv,
            direction=MessageDirection.OUTBOUND,
            source_module='devamsizlik',
            source_ref_id=f'takvim:{self.s1.id}:2025-11-10:2025-11-19',
            status=MessageStatus.READ,
            body='Bilgilendirme',
        )

        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
        }

    def _get(self, **params):
        qs = {
            'range': 'custom',
            'start_date': self.start_day.isoformat(),
            'end_date': self.end_day.isoformat(),
            **params,
        }
        return self.client.get('/api/coaching/attendance-followup/analytics/', qs, **self.headers)

    def test_combined_kpis_delta_and_notification_status(self):
        res = self._get()
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        kpis = data['kpis']

        # Sadece sube_a öğrencileri (s_other_sube hariç)
        self.assertEqual(kpis['total_students'], 2)
        self.assertEqual(kpis['total_absent_days'], 2)
        self.assertEqual(kpis['prev_absent_days'], 0)
        self.assertEqual(kpis['absent_days_delta'], 2)
        self.assertEqual(kpis['alarm_count'], 1)
        self.assertEqual(kpis['consecutive_alarm_count'], 1)

        # Kayıt bazlı oran: 4 kayıt (1 present lib + 1 late class + 2 absent class) = 2/4 = %50.0
        self.assertEqual(kpis['attendance_rate'], 50.0)
        # Önceki dönem: 1/1 = %100.0 -> delta -50.0
        self.assertEqual(kpis['prev_attendance_rate'], 100.0)
        self.assertEqual(kpis['attendance_rate_delta'], -50.0)

        # s1 bildirimi okundu olarak eşleşmeli; takip bekleyen 0 olmalı
        s1_row = next(r for r in data['students'] if r['student_id'] == self.s1.id)
        self.assertEqual(s1_row['consecutive_absent'], 2)
        self.assertEqual(s1_row['last_notification']['status'], 'READ')
        self.assertEqual(s1_row['last_notification']['status_label'], 'Okundu')
        self.assertFalse(s1_row['needs_followup'])
        self.assertEqual(kpis['followup_pending_count'], 0)
        self.assertEqual(len(s1_row['last_14_days']), 14)
        self.assertEqual(s1_row['class_only_gap_days'], 0)

    def test_source_class_library_and_coach_filters(self):
        # class filter
        r_cls = self._get(source='class').json()['data']
        self.assertEqual(r_cls['status_totals']['total'], 3)
        self.assertEqual(r_cls['status_totals']['absent'], 2)
        self.assertEqual(r_cls['status_totals']['late'], 1)

        # library filter
        r_lib = self._get(source='library').json()['data']
        self.assertEqual(r_lib['status_totals']['total'], 1)
        self.assertEqual(r_lib['status_totals']['present'], 1)
        self.assertEqual(r_lib['kpis']['attendance_rate'], 100.0)

        # class_id filter
        r_c1 = self._get(class_id=self.sinif_1.id).json()['data']
        self.assertEqual([s['student_id'] for s in r_c1['students']], [self.s1.id])
        # filter_options tam listeyi korumalı
        self.assertEqual(len(r_c1['filter_options']['classes']), 2)

        # library_id filter
        r_l1 = self._get(library_id=str(self.library.id)).json()['data']
        self.assertEqual([s['student_id'] for s in r_l1['students']], [self.s1.id])

        # coach_id filter
        r_co = self._get(coach_id=self.coach.id).json()['data']
        self.assertEqual([s['student_id'] for s in r_co['students']], [self.s1.id])

    def test_heatmap_and_breakdown_populated(self):
        data = self._get().json()['data']
        self.assertEqual(len(data['heatmap']), 21)
        afternoon_mon = next(
            c for c in data['heatmap'] if c['weekday'] == 0 and c['period'] == 'afternoon'
        )
        self.assertEqual(afternoon_mon['total'], 1)
        self.assertEqual(afternoon_mon['absent'], 0)
        self.assertEqual(len(data['breakdown']['by_class']), 2)
        self.assertEqual(len(data['breakdown']['by_library']), 1)

    def test_requires_authentication(self):
        anon = APIClient()
        res = anon.get('/api/coaching/attendance-followup/analytics/')
        self.assertIn(res.status_code, (401, 403))

    def test_term_preset_uses_active_term_range(self):
        res = self.client.get(
            '/api/coaching/attendance-followup/analytics/',
            {'range': 'term', 'date': '2025-11-19'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        self.assertEqual(data['start_date'], self.term.start_date.isoformat())
        self.assertEqual(data['end_date'], '2025-11-19')
        self.assertEqual(data['active_term']['id'], self.term.id)
        self.assertEqual(data['active_term']['name'], self.term.name)
        self.assertEqual(data['active_term']['end_date'], self.term.end_date.isoformat())
