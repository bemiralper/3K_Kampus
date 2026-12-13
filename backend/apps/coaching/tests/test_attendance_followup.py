"""Yoklama sonrası koç bildirimi, eşik ve Risk Merkezi."""
from datetime import date, time, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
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
    CoachingEvent,
)
from apps.coaching.services.attendance_followup import (
    analysis_payload,
    followup_payload_for_students,
    followup_roster_student_ids,
    process_library_attendance_followup,
    process_period_attendance_followup,
    student_history_payload,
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
from apps.ogrenci.domain.models import OgrenciEgitimPaketi
from apps.ogrenci.domain.models import Ogrenci
from apps.personel.domain.models import Personel
from apps.roller.models import Role, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.takvim.domain.models import AppNotification
from apps.term.domain.models import Term

User = get_user_model()


class AttendanceFollowupServiceTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Yoklama Kurum', kod='YOK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='YOK-M')
        self.year = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            name='Güz',
            code='YOK-G',
            start_date=date(2025, 9, 1),
            end_date=date(2026, 1, 31),
            is_active=True,
        )
        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='9', kod='Y9', aktif_mi=True,
        )
        self.sinif = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ad='9-A',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        self.coach_user = User.objects.create_user(username='koc.yoklama@test.local', password='test')
        coach_personel = Personel.objects.create(
            user=self.coach_user,
            kurum=self.kurum,
            sube=self.sube,
            ad='Mehmet',
            soyad='Koç',
            tc_kimlik_no='55555555551',
            aktif_mi=True,
        )
        self.coach = CoachProfile.objects.create(
            teacher=coach_personel, is_coach=True, is_active=True,
        )
        self.student = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Demir', aktif_mi=True,
        )
        self.other = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Can', soyad='Yılmaz', aktif_mi=True,
        )
        CoachStudentAssignment.objects.create(
            coach=self.coach,
            student=self.student,
            start_date=date(2025, 9, 1),
            is_primary=True,
        )
        self.day = date(2025, 9, 15)

    def _session(self, day, period=ClassPeriodCode.MORNING):
        return ClassPeriodAttendanceSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            session_date=day,
            period=period,
        )

    def _mark(self, session, student, status):
        return ClassPeriodAttendanceRecord.objects.create(
            session=session,
            student=student,
            status=status,
        )

    def test_daily_notify_without_risk_on_first_absence(self):
        session = self._session(self.day)
        self._mark(session, self.student, StudentAttendanceStatus.ABSENT)
        self._mark(session, self.other, StudentAttendanceStatus.PRESENT)

        result = process_period_attendance_followup(session.id)
        self.assertTrue(result['ok'])

        notes = AppNotification.objects.filter(user_id=self.coach_user.id)
        self.assertEqual(notes.count(), 1)
        n = notes.first()
        self.assertIn('Ayşe', n.mesaj)
        self.assertEqual(n.url, f'/coach/gorevler?tab=yoklama&date={self.day.isoformat()}')
        self.assertEqual(
            CoachingEvent.objects.filter(student=self.student, event_source='auto_attendance').count(),
            0,
        )

    def test_same_session_does_not_duplicate_notification(self):
        session = self._session(self.day)
        self._mark(session, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(session.id)
        process_period_attendance_followup(session.id)
        self.assertEqual(AppNotification.objects.filter(user_id=self.coach_user.id).count(), 1)

    def test_morning_and_afternoon_count_as_one_day(self):
        morning = self._session(self.day, ClassPeriodCode.MORNING)
        afternoon = self._session(self.day, ClassPeriodCode.AFTERNOON)
        self._mark(morning, self.student, StudentAttendanceStatus.ABSENT)
        self._mark(afternoon, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(morning.id)
        process_period_attendance_followup(afternoon.id)
        self.assertEqual(
            CoachingEvent.objects.filter(student=self.student, event_source='auto_attendance').count(),
            0,
        )

    def test_present_in_one_period_is_not_absent_day(self):
        morning = self._session(self.day, ClassPeriodCode.MORNING)
        afternoon = self._session(self.day, ClassPeriodCode.AFTERNOON)
        self._mark(morning, self.student, StudentAttendanceStatus.ABSENT)
        self._mark(afternoon, self.student, StudentAttendanceStatus.PRESENT)
        process_period_attendance_followup(morning.id)
        self.assertEqual(
            CoachingEvent.objects.filter(student=self.student, event_source='auto_attendance').count(),
            0,
        )

    def test_consecutive_two_days_creates_alarm_risk(self):
        first = self._session(self.day)
        second = self._session(self.day + timedelta(days=1))
        self._mark(first, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(first.id)
        self._mark(second, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(second.id)

        events = CoachingEvent.objects.filter(
            student=self.student, event_type='RISK', event_source='auto_attendance',
        )
        self.assertEqual(events.count(), 1)
        event = events.first()
        self.assertEqual(event.status, 'pending')
        self.assertIn('Alarm', event.title)
        meta = event.metadata['attendance']
        self.assertEqual(meta['severity'], 'alarm')
        self.assertEqual(meta['consecutive_absent'], 2)
        self.assertEqual(meta['absent_days'], 2)
        self.assertEqual(meta['recommended_action'], 'Öğrenciyle görüş')

    def test_second_save_updates_open_risk_instead_of_creating_another(self):
        first = self._session(self.day)
        second = self._session(self.day + timedelta(days=1))
        third = self._session(self.day + timedelta(days=2))
        self._mark(first, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(first.id)
        self._mark(second, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(second.id)
        self._mark(third, self.student, StudentAttendanceStatus.ABSENT)
        process_period_attendance_followup(third.id)
        self.assertEqual(
            CoachingEvent.objects.filter(student=self.student, event_source='auto_attendance').count(),
            1,
        )
        event = CoachingEvent.objects.get(student=self.student, event_source='auto_attendance')
        self.assertEqual(event.metadata['attendance']['absent_days'], 3)

    def test_attention_threshold_without_consecutive(self):
        AttendanceThresholdSetting.objects.create(
            kurum=self.kurum,
            consecutive_absent_alarm=10,
            absence_attention=3,
            absence_alarm=5,
        )
        days = [self.day, self.day + timedelta(days=2), self.day + timedelta(days=4)]
        for day in days:
            session = self._session(day)
            self._mark(session, self.student, StudentAttendanceStatus.ABSENT)
            # Ara gün gelmiş sayılsın — ardışık olmasın
            present_day = day + timedelta(days=1)
            present = self._session(present_day)
            self._mark(present, self.student, StudentAttendanceStatus.PRESENT)
            process_period_attendance_followup(session.id)

        event = CoachingEvent.objects.get(student=self.student, event_source='auto_attendance')
        self.assertIn('Dikkat', event.title)
        self.assertEqual(event.metadata['attendance']['severity'], 'attention')
        self.assertEqual(event.metadata['attendance']['absent_days'], 3)

    def _place(self, student, classroom, term=None):
        return StudentClassPlacement.objects.create(
            academic_year=self.year,
            term=term or self.term,
            student=student,
            classroom=classroom,
            is_active=True,
        )

    def _payload(self, day=None):
        return followup_payload_for_students(
            [self.student, self.other],
            on_date=day or self.day,
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
        )

    def test_inactive_class_is_hidden_from_filters(self):
        self.sinif.term = self.term
        self.sinif.save(update_fields=['term'])
        deleted = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            term=self.term,
            ad='9-Silinmiş',
            sinif_seviyesi=self.seviye,
            aktif_mi=False,
        )
        self._place(self.student, deleted)
        self._place(self.other, self.sinif)
        payload = self._payload()
        class_names = [item['name'] for item in payload['filters']['classes']]
        self.assertIn('9-A', class_names)
        self.assertNotIn('9-Silinmiş', class_names)
        by_id = {row['student_id']: row for row in payload['students']}
        self.assertEqual(by_id[self.student.id]['sinif_name'], '')
        self.assertEqual(by_id[self.other.id]['sinif_name'], '9-A')

    def test_old_term_absence_is_ignored(self):
        old_term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            name='Bahar',
            code='YOK-B',
            start_date=date(2025, 2, 1),
            end_date=date(2025, 6, 30),
            is_active=False,
        )
        old_session = ClassPeriodAttendanceSession.objects.create(
            egitim_yili=self.year,
            term=old_term,
            sinif=self.sinif,
            session_date=date(2025, 3, 10),
            period=ClassPeriodCode.MORNING,
        )
        self._mark(old_session, self.student, StudentAttendanceStatus.ABSENT)
        payload = self._payload()
        row = next(item for item in payload['students'] if item['student_id'] == self.student.id)
        self.assertEqual(row['absent_days'], 0)
        self.assertFalse(row['today_absent'])

    def test_library_absence_in_active_term_is_counted(self):
        library = Library.objects.create(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            ad='Sessiz Salon',
            kod='YOK-LIB',
            kapasite=20,
        )
        session = AttendanceSession.objects.create(
            library=library,
            tarih=self.day,
            acan_id=1,
        )
        AttendanceRecord.objects.create(
            attendance_session=session,
            ogrenci_id=self.student.id,
            durum=AttendanceStatus.ABSENT,
            kaydeden_id=1,
        )
        payload = self._payload()
        row = next(item for item in payload['students'] if item['student_id'] == self.student.id)
        self.assertTrue(row['today_absent'])
        self.assertEqual(row['absent_days'], 1)
        self.assertEqual(payload['day_counts']['absent'], 1)

        result = process_library_attendance_followup(session.id)
        self.assertTrue(result['ok'])
        self.assertEqual(AppNotification.objects.filter(user_id=self.coach_user.id).count(), 1)

    def test_history_marks_class_and_library_slots(self):
        self._mark(self._session(self.day), self.student, StudentAttendanceStatus.LATE)
        library = Library.objects.create(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            ad='Akşam Salon',
            kod='YOK-EVE',
            kapasite=20,
        )
        evening = AttendanceSession.objects.create(
            library=library,
            tarih=self.day,
            periyot_kodu=SessionCode.EVENING,
            acan_id=1,
        )
        AttendanceRecord.objects.create(
            attendance_session=evening,
            ogrenci_id=self.student.id,
            durum=AttendanceStatus.ABSENT,
            kaydeden_id=1,
        )
        morning = AttendanceSession.objects.create(
            library=library,
            tarih=self.day,
            periyot_kodu=SessionCode.MORNING,
            acan_id=1,
        )
        AttendanceRecord.objects.create(
            attendance_session=morning,
            ogrenci_id=self.student.id,
            durum=AttendanceStatus.LATE,
            cikis_saati=time(10, 5),
            kaydeden_id=1,
        )
        history = student_history_payload(
            self.student,
            on_date=self.day,
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
        )
        day = next(row for row in history['days'] if row['date'] == self.day.isoformat())
        marks = {(item['source'], item['period'], item['status'], item['period_label']) for item in day['marks']}
        self.assertIn(('class', '', 'late', ''), marks)
        self.assertIn(('library', 'evening', 'absent', 'Akşam'), marks)
        self.assertTrue(day['exit'])
        self.assertEqual(
            [(mark['period'], mark['exit_time']) for mark in day['marks'] if 'exit_time' in mark],
            [('morning', '10:05')],
        )

    def test_partial_day_is_reported_without_changing_absent_days(self):
        morning = self._session(self.day, ClassPeriodCode.MORNING)
        afternoon = self._session(self.day, ClassPeriodCode.AFTERNOON)
        self._mark(morning, self.student, StudentAttendanceStatus.ABSENT)
        late = self._mark(afternoon, self.student, StudentAttendanceStatus.LATE)
        late.late_time = time(13, 42)
        late.save(update_fields=['late_time'])

        payload = self._payload()
        row = next(item for item in payload['students'] if item['student_id'] == self.student.id)
        self.assertEqual(row['absent_days'], 0)
        self.assertEqual(row['partial_absent_days'], 1)
        self.assertTrue(row['today_partial'])
        self.assertEqual(row['last_late_time'], '13:42')
        self.assertEqual(row['recent_days'], [{'date': self.day.isoformat(), 'state': 'partial'}])
        self.assertEqual(
            [(p['period'], p['status'], p['entry_time'], p['place']) for p in row['today_periods']],
            [('morning', 'absent', '', '9-A'), ('afternoon', 'late', '13:42', '9-A')],
        )
        self.assertEqual(payload['day_counts']['partial'], 1)
        self.assertEqual(payload['day_counts']['absent'], 0)
        self.assertEqual(payload['range_counts']['partial_students'], 1)
        self.assertEqual(payload['last_school_date'], self.day.isoformat())

    def test_history_lists_every_period_with_times(self):
        self._mark(self._session(self.day), self.student, StudentAttendanceStatus.PRESENT)
        library = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='Etüt', kod='YOK-ET', kapasite=20,
        )
        evening = AttendanceSession.objects.create(
            library=library, tarih=self.day, periyot_kodu=SessionCode.EVENING, acan_id=1,
        )
        AttendanceRecord.objects.create(
            attendance_session=evening,
            ogrenci_id=self.student.id,
            durum=AttendanceStatus.LATE,
            giris_saati=time(18, 20),
            cikis_saati=time(20, 5),
            kaydeden_id=1,
        )
        history = student_history_payload(
            self.student,
            on_date=self.day,
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
        )
        day = next(row for row in history['days'] if row['date'] == self.day.isoformat())
        self.assertEqual(day['state'], 'late')
        self.assertFalse(day['partial'])
        self.assertEqual(
            [(p['source'], p['period_label'], p['status'], p['entry_time'], p['exit_time'], p['place'])
             for p in day['periods']],
            [
                ('class', 'Sabah', 'present', '', '', '9-A'),
                ('library', 'Akşam', 'late', '18:20', '20:05', 'Etüt'),
            ],
        )
        self.assertEqual(history['last_late_time'], '18:20')

    def test_library_absence_outside_active_term_is_ignored(self):
        library = Library.objects.create(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            ad='Eski Salon',
            kod='YOK-OLD',
            kapasite=20,
        )
        session = AttendanceSession.objects.create(
            library=library,
            tarih=date(2025, 3, 10),
            acan_id=1,
        )
        AttendanceRecord.objects.create(
            attendance_session=session,
            ogrenci_id=self.student.id,
            durum=AttendanceStatus.ABSENT,
            kaydeden_id=1,
        )
        payload = self._payload()
        row = next(item for item in payload['students'] if item['student_id'] == self.student.id)
        self.assertEqual(row['absent_days'], 0)
        self.assertFalse(row['today_absent'])

    def _roster_ids(self):
        return followup_roster_student_ids(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            on_date=self.day,
            egitim_yili_id=self.year.id,
        )

    def test_roster_includes_assigned_students_regardless_of_registration_or_package(self):
        self.sinif.term = self.term
        self.sinif.save(update_fields=['term'])
        self._place(self.student, self.sinif)

        boxed = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Box', soyad='Öğrenci', aktif_mi=True,
        )
        library = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='Salon Box', kod='BOX1', kapasite=10,
        )
        seat = Seat.objects.create(library=library, masa_no='B-1')
        SeatAssignment.objects.create(
            library=library,
            seat=seat,
            ogrenci_id=boxed.id,
            baslangic_tarihi=self.day,
            durum=AssignmentStatus.ACTIVE,
        )

        ozel = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Özel', soyad='Ders', aktif_mi=True,
        )
        OgrenciEgitimPaketi.objects.create(
            ogrenci=ozel, paket_turu='ozel_ders', paket_id=1, paket_adi='Birebir', aktif_mi=True,
        )
        boxed_ozel = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Özel Box', soyad='Ders', aktif_mi=True,
        )
        OgrenciEgitimPaketi.objects.create(
            ogrenci=boxed_ozel, paket_turu='ozel_ders', paket_id=2, paket_adi='Birebir', aktif_mi=True,
        )
        ozel_seat = Seat.objects.create(library=library, masa_no='B-2')
        SeatAssignment.objects.create(
            library=library,
            seat=ozel_seat,
            ogrenci_id=boxed_ozel.id,
            baslangic_tarihi=self.day,
            durum=AssignmentStatus.ACTIVE,
        )

        deneme = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Deneme', soyad='Kulüp',
            aktif_mi=True, kayit_turu='deneme_kulubu',
        )
        self._place(deneme, self.sinif)

        ids = self._roster_ids()
        self.assertIn(self.student.id, ids)
        self.assertIn(boxed.id, ids)
        self.assertNotIn(ozel.id, ids)
        self.assertIn(boxed_ozel.id, ids)
        self.assertIn(deneme.id, ids)
        self.assertNotIn(self.other.id, ids)

    def test_library_student_carries_salon_and_seat(self):
        boxed = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Kütüphane', soyad='Öğrencisi', aktif_mi=True,
        )
        library = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='Salon A', kod='SA1', kapasite=10,
        )
        seat = Seat.objects.create(library=library, masa_no='12')
        SeatAssignment.objects.create(
            library=library, seat=seat, ogrenci_id=boxed.id,
            baslangic_tarihi=self.day, durum=AssignmentStatus.ACTIVE,
        )
        kwargs = {
            'on_date': self.day, 'kurum_id': self.kurum.id, 'sube_id': self.sube.id,
            'egitim_yili_id': self.year.id, 'start_date': self.day, 'end_date': self.day,
        }

        payload = followup_payload_for_students([boxed, self.student], **kwargs)
        rows = {row['student_id']: row for row in payload['students']}
        self.assertEqual(rows[boxed.id]['library_id'], str(library.id))
        self.assertEqual(rows[boxed.id]['library_name'], 'Salon A')
        self.assertEqual(rows[boxed.id]['library_seat'], '12')
        self.assertIsNone(rows[self.student.id]['library_id'])
        self.assertEqual(payload['filters']['libraries'], [{'id': str(library.id), 'name': 'Salon A'}])

        analysis = analysis_payload([boxed, self.student], **kwargs)
        self.assertEqual([g['name'] for g in analysis['by_library']], ['Salon A'])
        self.assertEqual(analysis['by_library'][0]['students'], 1)

        history = student_history_payload(boxed, **kwargs)
        self.assertEqual(history['library_name'], 'Salon A')


class AttendanceFollowupApiTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='API Yoklama', kod='APY')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='APY-M')
        self.year = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            name='Güz',
            code='APY-G',
            start_date=date(2025, 9, 1),
            end_date=date(2026, 1, 31),
            is_active=True,
        )
        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='10', kod='A10', aktif_mi=True,
        )
        self.sinif = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ad='10-A',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        role, _ = Role.objects.get_or_create(
            code='admin', defaults={'name': 'Admin', 'silindi_mi': False},
        )
        self.admin = User.objects.create_user(username='admin.yoklama@test.local', password='test')
        UserRole.objects.create(user=self.admin, role=role)
        Personel.objects.create(
            user=self.admin,
            kurum=self.kurum,
            sube=self.sube,
            ad='Admin',
            soyad='Yönetici',
            tc_kimlik_no='55555555552',
            aktif_mi=True,
        )
        self.coach_user = User.objects.create_user(username='koc.api@test.local', password='test')
        coach_personel = Personel.objects.create(
            user=self.coach_user,
            kurum=self.kurum,
            sube=self.sube,
            ad='Koç',
            soyad='Api',
            tc_kimlik_no='55555555553',
            aktif_mi=True,
        )
        self.coach = CoachProfile.objects.create(
            teacher=coach_personel, is_coach=True, is_active=True,
        )
        self.student = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Elif', soyad='Kara', aktif_mi=True,
        )
        StudentClassPlacement.objects.create(
            academic_year=self.year,
            term=self.term,
            student=self.student,
            classroom=self.sinif,
            is_active=True,
        )
        CoachStudentAssignment.objects.create(
            coach=self.coach,
            student=self.student,
            start_date=date(2025, 9, 1),
            is_primary=True,
        )
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }
        self.day = date(2025, 9, 16)
        session = ClassPeriodAttendanceSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            session_date=self.day,
            period=ClassPeriodCode.MORNING,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=session,
            student=self.student,
            status=StudentAttendanceStatus.LATE,
        )

    def test_coach_followup_lists_totals(self):
        self.client.force_authenticate(user=self.coach_user)
        res = self.client.get(
            f'/api/coaching/attendance-followup/?date={self.day.isoformat()}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        data = res.json()['data']
        self.assertEqual(data['day_counts']['total_students'], 1)
        self.assertEqual(data['day_counts']['late'], 1)
        row = data['students'][0]
        self.assertEqual(row['student_name'], 'Elif Kara')
        self.assertEqual(row['late_days'], 1)
        self.assertTrue(row['today_late'])
        self.assertEqual(row['coach_name'], 'Koç Api')

    def test_admin_can_list_all_and_open_student_history(self):
        self.client.force_authenticate(user=self.admin)
        listed = self.client.get(
            f'/api/coaching/attendance-followup/?date={self.day.isoformat()}',
            **self.headers,
        )
        self.assertEqual(listed.status_code, 200, listed.content)
        self.assertEqual(listed.json()['data']['day_counts']['total_students'], 1)

        history = self.client.get(
            f'/api/coaching/attendance-followup/students/{self.student.id}/?date={self.day.isoformat()}',
            **self.headers,
        )
        self.assertEqual(history.status_code, 200, history.content)
        body = history.json()['data']
        self.assertEqual(body['student_name'], 'Elif Kara')
        self.assertEqual(body['late_days'], 1)
        late_day = next(row for row in body['days'] if row['late'])
        self.assertTrue(any(
            mark['source'] == 'class' and mark['status'] == 'late'
            for mark in late_day.get('marks') or []
        ))

        analysis = self.client.get(
            f'/api/coaching/attendance-followup/analysis/?date={self.day.isoformat()}',
            **self.headers,
        )
        self.assertEqual(analysis.status_code, 200, analysis.content)
        kpis = analysis.json()['data']['kpis']
        self.assertEqual(kpis['total_students'], 1)
        self.assertEqual(kpis['today_late'], 1)

    def test_admin_range_summarizes_absences_and_history(self):
        absent_day = self.day - timedelta(days=2)
        session = ClassPeriodAttendanceSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            session_date=absent_day,
            period=ClassPeriodCode.MORNING,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=session,
            student=self.student,
            status=StudentAttendanceStatus.ABSENT,
        )

        self.client.force_authenticate(user=self.admin)
        listed = self.client.get(
            (
                f'/api/coaching/attendance-followup/?date={self.day.isoformat()}'
                f'&start_date={absent_day.isoformat()}&end_date={self.day.isoformat()}'
            ),
            **self.headers,
        )
        self.assertEqual(listed.status_code, 200, listed.content)
        data = listed.json()['data']
        self.assertEqual(data['start_date'], absent_day.isoformat())
        self.assertEqual(data['end_date'], self.day.isoformat())
        self.assertEqual(data['range_counts']['absent_students'], 1)
        self.assertEqual(data['range_counts']['late_students'], 1)
        row = data['students'][0]
        self.assertEqual(row['absent_days'], 1)
        self.assertEqual(row['late_days'], 1)
        self.assertEqual(row['last_absent_date'], absent_day.isoformat())

        history = self.client.get(
            (
                f'/api/coaching/attendance-followup/students/{self.student.id}/'
                f'?date={self.day.isoformat()}&start_date={absent_day.isoformat()}'
                f'&end_date={self.day.isoformat()}'
            ),
            **self.headers,
        )
        self.assertEqual(history.status_code, 200, history.content)
        days = history.json()['data']['days']
        self.assertTrue(any(row['date'] == absent_day.isoformat() and row['absent'] for row in days))

        today = self.client.get(
            f'/api/coaching/attendance-followup/?date={self.day.isoformat()}&range=today',
            **self.headers,
        )
        self.assertEqual(today.status_code, 200, today.content)
        today_data = today.json()['data']
        self.assertEqual(today_data['start_date'], self.day.isoformat())
        self.assertEqual(today_data['end_date'], self.day.isoformat())
        self.assertEqual(today_data['range_counts']['absent_students'], 0)
        self.assertEqual(today_data['range_counts']['late_students'], 1)

    def test_admin_can_update_thresholds(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.put(
            '/api/coaching/attendance-thresholds/',
            {
                'absence_attention': 2,
                'absence_alarm': 4,
                'late_attention': 2,
                'late_alarm': 4,
                'consecutive_absent_alarm': 3,
                'recommended_action_attention': 'Ara not bırak',
                'recommended_action_alarm': 'Öğrenciyle görüş',
            },
            format='json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        setting = AttendanceThresholdSetting.objects.get(kurum=self.kurum)
        self.assertEqual(setting.absence_alarm, 4)
        self.assertEqual(setting.consecutive_absent_alarm, 3)
        self.assertEqual(setting.recommended_action_attention, 'Ara not bırak')

    def test_student_calendar_pdf_marks_absent_and_late(self):
        absent_day = self.day - timedelta(days=2)
        session = ClassPeriodAttendanceSession.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            session_date=absent_day,
            period=ClassPeriodCode.MORNING,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=session,
            student=self.student,
            status=StudentAttendanceStatus.ABSENT,
        )
        self.client.force_authenticate(user=self.admin)
        pdf = b'%PDF-1.4\n' + b'0' * 3000
        with patch(
            'apps.communication.application.html_to_pdf.render_html_to_pdf',
            return_value=pdf,
        ) as render:
            res = self.client.get(
                (
                    f'/api/coaching/attendance-followup/students/{self.student.id}/'
                    f'?date={self.day.isoformat()}&start_date=2025-09-01&end_date=2025-09-30&export=pdf'
                ),
                **self.headers,
            )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res['Content-Type'], 'application/pdf')
        self.assertIn('attachment', res['Content-Disposition'])
        self.assertTrue(res.content.startswith(b'%PDF'))
        html = render.call_args.args[0]
        self.assertIn('Eylül 2025', html)
        self.assertNotIn('Ekim 2025', html)
        self.assertIn('Gelmedi', html)
        self.assertIn('Geç', html)
        self.assertIn('>14<', html)
        self.assertIn('>16<', html)

    def test_student_calendar_pdf_rejects_long_range(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.get(
            (
                f'/api/coaching/attendance-followup/students/{self.student.id}/'
                '?date=2026-10-16&start_date=2020-01-01&end_date=2026-10-16&export=pdf'
            ),
            **self.headers,
        )
        self.assertEqual(res.status_code, 400, res.content)
        self.assertIn('18 ay', res.json()['error'])

    def test_calendar_notify_preview_and_send(self):
        from apps.ogrenci.domain.models import OgrenciVeli

        self.student.telefon = '905551112233'
        self.student.save(update_fields=['telefon'])
        veli = OgrenciVeli.objects.create(
            ogrenci=self.student,
            ad='Ayşe',
            soyad='Kara',
            telefon='905559998877',
            veli_turu='anne',
        )
        self.client.force_authenticate(user=self.admin)
        preview = self.client.get(
            (
                f'/api/coaching/attendance-followup/students/{self.student.id}/notify-preview/'
                '?start_date=2025-09-01&end_date=2025-09-30'
            ),
            **self.headers,
        )
        self.assertEqual(preview.status_code, 200, preview.content)
        data = preview.json()['data']
        self.assertEqual(data['baslangic_tarihi'], '1 Eylül 2025')
        self.assertEqual(data['bitis_tarihi'], '30 Eylül 2025')
        self.assertEqual(data['gec_geldigi_gun_sayisi'], 1)
        self.assertEqual(data['gelmedigi_gun_sayisi'], 0)
        bodies = {row['recipient_type']: row['body'] for row in data['recipients']}
        self.assertIn('Geç geldiği gün sayısı: 1 gün', bodies['veli'])
        self.assertIn('Gelmediği gün sayısı: 0 gün', bodies['veli'])
        self.assertIn('PDF raporunu', bodies['veli'])
        self.assertIn('Geç geldiğin gün sayısı: 1 gün', bodies['ogrenci'])
        self.assertIn('PDF raporunu', bodies['ogrenci'])

        class Result:
            success = True
            errors: list[str] = []
            message_status = 'QUEUED'

        with patch(
            'apps.coaching.services.attendance_calendar_notify.render_attendance_calendar_pdf',
            return_value=b'%PDF-1.4\n',
        ), patch(
            'apps.coaching.services.attendance_calendar_notify.dispatch_event',
            return_value=Result(),
        ) as dispatch, patch(
            'apps.communication.application.bulk_dispatch.pool_active',
            return_value=True,
        ):
            sent = self.client.post(
                f'/api/coaching/attendance-followup/students/{self.student.id}/notify-send/',
                {
                    'start_date': '2025-09-01',
                    'end_date': '2025-09-30',
                    'veli_ids': [veli.id],
                    'include_student': True,
                },
                format='json',
                **self.headers,
            )
        self.assertEqual(sent.status_code, 200, sent.content)
        self.assertEqual(sent.json()['data']['sent'], 2)
        self.assertEqual(dispatch.call_count, 2)
        contexts = [call.kwargs['context'] for call in dispatch.call_args_list]
        self.assertTrue(all(ctx['gec_geldigi_gun_sayisi'] == '1' for ctx in contexts))
        attachments = [call.kwargs['attachment'] for call in dispatch.call_args_list]
        self.assertTrue(all(item.file_bytes.startswith(b'%PDF') for item in attachments))
        self.assertTrue(all(item.filename.endswith('.pdf') for item in attachments))

    def test_bulk_parent_report_previews_and_sends_flagged_students(self):
        from apps.ogrenci.domain.models import OgrenciVeli

        veli = OgrenciVeli.objects.create(
            ogrenci=self.student, ad='Ayşe', soyad='Kara', telefon='905559998877', veli_turu='anne',
        )
        self.client.force_authenticate(user=self.admin)
        url = '/api/coaching/attendance-followup/parent-report/'
        body = {'start_date': '2025-09-01', 'end_date': '2025-09-30', 'student_ids': [self.student.id, 987654]}

        preview = self.client.post(url, {**body, 'dry_run': True}, format='json', **self.headers)
        self.assertEqual(preview.status_code, 200, preview.content)
        data = preview.json()['data']
        self.assertEqual(data['out_of_scope'], 1)
        self.assertEqual([row['student_id'] for row in data['students']], [self.student.id])
        self.assertEqual(data['students'][0]['late'], 1)
        self.assertEqual(data['students'][0]['recipients'], 1)

        class Result:
            success = True
            errors: list[str] = []
            message_status = 'QUEUED'

        with patch(
            'apps.coaching.services.attendance_calendar_notify.render_attendance_calendar_pdf',
            return_value=b'%PDF-1.4\n',
        ), patch(
            'apps.coaching.services.attendance_calendar_notify.dispatch_event',
            return_value=Result(),
        ) as dispatch, patch(
            'apps.communication.application.bulk_dispatch.pool_active',
            return_value=True,
        ):
            sent = self.client.post(url, body, format='json', **self.headers)
        self.assertEqual(sent.status_code, 200, sent.content)
        self.assertEqual(sent.json()['data']['queued'], 1)
        self.assertEqual(dispatch.call_count, 1)
        self.assertEqual(dispatch.call_args.kwargs['recipient'].veli_id, veli.id)
        self.assertEqual(dispatch.call_args.kwargs['sent_by_user_id'], self.admin.id)

        too_many = self.client.post(url, {**body, 'student_ids': list(range(1, 12))}, format='json', **self.headers)
        self.assertEqual(too_many.status_code, 400)
        future = self.client.post(url, {**body, 'end_date': '2999-01-01'}, format='json', **self.headers)
        self.assertEqual(future.status_code, 400)
        reversed_range = self.client.post(
            url, {**body, 'start_date': '2025-09-30', 'end_date': '2025-09-01'}, format='json', **self.headers,
        )
        self.assertEqual(reversed_range.status_code, 400)


class AttendanceCalendarPdfHtmlTest(SimpleTestCase):
    def test_months_write_absent_late_and_exit_on_the_day(self):
        from apps.coaching.services.attendance_calendar_pdf import build_attendance_calendar_html

        html = build_attendance_calendar_html(
            {
                'student_name': 'Zeynep Ecrin Polat',
                'sinif_name': '11/LOCA 1',
                'coach_name': 'Nilay Ovat',
                'days': [
                    {
                        'date': '2026-09-27',
                        'absent': True,
                        'late': False,
                        'marks': [{
                            'source': 'library',
                            'period_label': 'Öğle',
                            'status': 'absent',
                        }],
                    },
                    {
                        'date': '2026-10-02',
                        'absent': False,
                        'late': True,
                        'exit': True,
                        'marks': [
                            {'source': 'class', 'status': 'late'},
                            {'source': 'library', 'period_label': 'Sabah', 'exit_time': '10:05'},
                        ],
                    },
                    {
                        'date': '2026-10-03',
                        'exit': True,
                        'marks': [{
                            'source': 'library', 'period_label': 'Akşam', 'exit_time': '19:45',
                        }],
                    },
                ],
            },
            date(2026, 9, 20),
            date(2026, 10, 16),
        )
        self.assertIn('Eylül 2026', html)
        self.assertIn('Ekim 2026', html)
        self.assertNotIn('Ağustos 2026', html)
        self.assertIn('Gelmedi', html)
        self.assertIn('Kütüphane · Öğle', html)
        self.assertIn('Geç', html)
        self.assertIn('Sınıf', html)
        self.assertIn('class="day is-absent"', html)
        self.assertIn('class="day is-late"', html)
        self.assertIn('Çıkış 10:05 · Kütüphane · Sabah', html)
        self.assertIn('class="day is-exit"', html)
        self.assertIn('Çıkış 19:45 · Kütüphane · Akşam', html)
        self.assertIn('class="day muted"', html)
