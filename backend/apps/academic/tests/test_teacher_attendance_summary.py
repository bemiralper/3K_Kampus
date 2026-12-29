from datetime import date, time, timedelta
from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.academic.domain.lesson_session import (
    LessonSession,
    SessionKind,
    SessionStatus,
    TeacherAttendanceStatus,
)
from apps.academic.services.lesson_session_service import (
    set_teacher_attendance,
    teacher_attendance_summary,
)
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class TeacherAttendanceSummaryTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Test Kurum', kod='TK1')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='MRK')
        self.ey = EgitimYili.objects.create(
            baslangic_yil=2026,
            bitis_yil=2027,
            aktif_mi=True,
        )
        today = timezone.localdate()
        self.term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            name='2026-2027',
            code='2627',
            start_date=today - timedelta(days=30),
            end_date=today + timedelta(days=30),
            is_active=True,
        )
        self.t1 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ali', soyad='Öğretmen', aktif_mi=True,
        )
        self.t2 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Yedek', aktif_mi=True,
        )
        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='11', kod='11', aktif_mi=True,
        )
        self.sinif = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            ad='11/A',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        self.ders = Ders.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Matematik', kod='MAT', aktif_mi=True,
        )
        self.tpl = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='T1',
        )
        self.slot = TimeSlot.objects.create(
            schedule_template=self.tpl,
            name='1. Ders',
            start_time=time(9, 0),
            end_time=time(9, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        self.user = User.objects.create_superuser(
            username='admin_att', email='att@example.com', password='pw',
        )

    def _mk_session(self, day: date, start_h: int, teacher: Personel, kind=SessionKind.REGULAR):
        return LessonSession.objects.create(
            term=self.term,
            egitim_yili=self.ey,
            sinif=self.sinif if kind != SessionKind.PRIVATE else None,
            ders=self.ders,
            ogretmen=teacher,
            timeslot=self.slot,
            session_date=day,
            start_time=time(start_h, 0),
            end_time=time(start_h, 40),
            duration_minutes=40,
            session_kind=kind,
            status=SessionStatus.SCHEDULED,
            teacher_attendance=TeacherAttendanceStatus.PENDING,
            payable=True,
        )

    def test_absent_note_and_net_taught_hours_with_substitute(self):
        today = timezone.localdate()
        d1 = today - timedelta(days=2)
        d2 = today - timedelta(days=1)

        s1 = self._mk_session(d1, 9, self.t1)
        s2 = self._mk_session(d1, 10, self.t1)
        s3 = self._mk_session(d2, 9, self.t1)
        self._mk_session(d2, 11, self.t2)
        # PRIVATE sessions must be excluded from regular teacher attendance summary
        self._mk_session(d2, 14, self.t1, kind=SessionKind.PRIVATE)

        set_teacher_attendance(
            session_id=s2.pk,
            status=TeacherAttendanceStatus.ABSENT,
            notes='Hastalık izni',
            user=self.user,
        )
        set_teacher_attendance(
            session_id=s3.pk,
            status=TeacherAttendanceStatus.SUBSTITUTE,
            substitute_ogretmen_id=self.t2.pk,
            notes='Raporlu',
            user=self.user,
        )
        s2.refresh_from_db()
        self.assertEqual(s2.notes, 'Hastalık izni')
        self.assertEqual(s2.status, SessionStatus.NO_SHOW)
        self.assertFalse(s2.payable)

        res = teacher_attendance_summary(
            term_id=self.term.pk,
            date_from=d1,
            date_to=today,
            sube_id=self.sube.pk,
        )
        by_id = {row['teacher_id']: row for row in res['teachers']}
        r1 = by_id[self.t1.pk]
        r2 = by_id[self.t2.pk]

        self.assertEqual(r1['planned_count'], 3)
        self.assertEqual(r1['absent_count'], 1)
        self.assertEqual(r1['absent_minutes'], 40)
        self.assertEqual(r1['substitute_out_count'], 1)
        self.assertEqual(r1['net_taught_count'], 1)
        self.assertEqual(r1['net_taught_minutes'], 40)
        self.assertEqual(len(r1['absent_sessions']), 2)
        self.assertEqual(r1['absent_sessions'][0]['notes'], 'Hastalık izni')

        self.assertEqual(r2['planned_count'], 1)
        self.assertEqual(r2['substitute_given_count'], 1)
        self.assertEqual(r2['net_taught_count'], 2)
        self.assertEqual(r2['net_taught_minutes'], 80)

        # Future session beyond today is excluded from summary counts
        self._mk_session(today + timedelta(days=5), 9, self.t1)
        res2 = teacher_attendance_summary(
            term_id=self.term.pk,
            date_from=d1,
            date_to=today + timedelta(days=10),
            sube_id=self.sube.pk,
        )
        self.assertEqual(res2['totals']['planned_count'], 4)
        self.assertEqual(s1.status, SessionStatus.SCHEDULED)

        # Reversing absent -> present restores SCHEDULED and payable
        set_teacher_attendance(
            session_id=s2.pk,
            status=TeacherAttendanceStatus.PRESENT,
            notes='',
            user=self.user,
        )
        s2.refresh_from_db()
        self.assertEqual(s2.status, SessionStatus.SCHEDULED)
        self.assertTrue(s2.payable)
        self.assertEqual(s2.notes, '')

    def test_summary_endpoint_returns_200_and_validates_dates(self):
        today = timezone.localdate()
        client = APIClient()
        client.force_login(self.user)
        headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube.pk),
        }
        bad = client.get(
            f'/api/academic/teacher-attendance/summary/?term_id={self.term.pk}'
            f'&date_from={today.isoformat()}&date_to={(today - timedelta(days=1)).isoformat()}',
            **headers,
        )
        self.assertEqual(bad.status_code, 400)

        ok = client.get(
            f'/api/academic/teacher-attendance/summary/?term_id={self.term.pk}'
            f'&date_from={(today - timedelta(days=7)).isoformat()}&date_to={today.isoformat()}',
            **headers,
        )
        self.assertEqual(ok.status_code, 200)
        self.assertIn('teachers', ok.data)
        self.assertIn('totals', ok.data)

    def test_holiday_makeup_and_extra_formula(self):
        from apps.takvim.application.integration_service import KaynakModul
        from apps.takvim.domain.models import Event, EventType

        today = timezone.localdate()
        d_hol = today - timedelta(days=3)
        d_work = today - timedelta(days=1)

        et = EventType.objects.create(kurum_id=self.kurum.pk, ad='Resmi Tatil')
        Event.objects.create(
            kurum_id=self.kurum.pk,
            event_type=et,
            baslik='Test Resmi Tatil',
            baslangic=timezone.make_aware(timezone.datetime(d_hol.year, d_hol.month, d_hol.day, 0, 0)),
            bitis=timezone.make_aware(timezone.datetime(d_hol.year, d_hol.month, d_hol.day, 23, 59)),
            kaynak_modul=KaynakModul.RESMI_TATIL,
            kaynak_id=f'TR-{d_hol.year}-TEST',
            is_deleted=False,
        )

        # Normal lesson on holiday (unmarked) -> counted as holiday, NOT planned/absent/net
        self._mk_session(d_hol, 9, self.t1, kind=SessionKind.REGULAR)
        # Normal lesson on workday -> planned +1, marked absent
        s_abs = self._mk_session(d_work, 9, self.t1, kind=SessionKind.REGULAR)
        set_teacher_attendance(session_id=s_abs.pk, status=TeacherAttendanceStatus.ABSENT, notes='İzinli')
        # Makeup replacing s_abs -> +1 makeup, +1 net (old absent remains)
        self._mk_session(d_work, 11, self.t1, kind=SessionKind.MAKEUP)
        # Extra lesson -> +1 extra, +1 net
        self._mk_session(d_work, 13, self.t1, kind=SessionKind.EXTRA)

        res = teacher_attendance_summary(
            term_id=self.term.pk,
            date_from=d_hol,
            date_to=today,
            sube_id=self.sube.pk,
        )
        r1 = res['teachers'][0]
        self.assertEqual(r1['holiday_count'], 1)
        self.assertEqual(r1['planned_count'], 1)
        self.assertEqual(r1['absent_count'], 1)
        self.assertEqual(r1['makeup_count'], 1)
        self.assertEqual(r1['extra_count'], 1)
        # (1 planned - 1 absent) + 1 makeup + 1 extra = 2
        self.assertEqual(r1['net_taught_count'], 2)
        self.assertEqual(res['holiday_dates'].get(d_hol.isoformat()), 'Test Resmi Tatil')

    def test_makeup_candidates_and_batch_extra_create(self):
        today = timezone.localdate()
        d_abs = today - timedelta(days=2)
        slot2 = TimeSlot.objects.create(
            schedule_template=self.tpl, name='2. Ders', start_time=time(9, 50), end_time=time(10, 30), order=2, slot_type=SlotType.LESSON, is_active=True,
        )
        slot3 = TimeSlot.objects.create(
            schedule_template=self.tpl, name='3. Ders', start_time=time(10, 40), end_time=time(11, 20), order=3, slot_type=SlotType.LESSON, is_active=True,
        )
        s_abs = self._mk_session(d_abs, 9, self.t1)
        set_teacher_attendance(session_id=s_abs.pk, status=TeacherAttendanceStatus.ABSENT, notes='Raporlu')

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        cand_res = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(cand_res.status_code, 200)
        self.assertEqual(len(cand_res.data['candidates']), 1)
        self.assertEqual(cand_res.data['candidates'][0]['id'], s_abs.pk)

        # Create 3 consecutive EXTRA lessons atomically
        batch_res = client.post(
            '/api/academic/lesson-sessions/create-batch/',
            {
                'term_id': self.term.pk,
                'session_kind': 'EXTRA',
                'session_date': today.isoformat(),
                'timeslot_ids': [self.slot.pk, slot2.pk, slot3.pk],
                'sinif_id': self.sinif.pk,
                'ders_id': self.ders.pk,
                'ogretmen_id': self.t2.pk,
                'notes': 'Deneme kampı',
            },
            format='json',
            **headers,
        )
        self.assertEqual(batch_res.status_code, 201)
        self.assertEqual(batch_res.data['count'], 3)
        self.assertEqual(
            LessonSession.objects.filter(term=self.term, session_kind=SessionKind.EXTRA, session_date=today).count(),
            3,
        )

        # Create makeup linked to s_abs -> s_abs disappears from candidates
        mk_res = client.post(
            '/api/academic/lesson-sessions/create-batch/',
            {
                'term_id': self.term.pk,
                'session_kind': 'MAKEUP',
                'session_date': (today + timedelta(days=1)).isoformat(),
                'timeslot_ids': [self.slot.pk],
                'sinif_id': self.sinif.pk,
                'ders_id': self.ders.pk,
                'ogretmen_id': self.t1.pk,
                'replaces_session_id': s_abs.pk,
            },
            format='json',
            **headers,
        )
        self.assertEqual(mk_res.status_code, 201)
        cand_after = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(cand_after.data['count'], 0)

    def test_custom_time_entries_and_makeup_filters(self):
        today = timezone.localdate()
        d1 = today - timedelta(days=3)
        d2 = today - timedelta(days=1)
        s1 = self._mk_session(d1, 9, self.t1)
        s2 = self._mk_session(d2, 10, self.t2)
        set_teacher_attendance(session_id=s1.pk, status=TeacherAttendanceStatus.ABSENT, notes='İzinli')
        set_teacher_attendance(session_id=s2.pk, status=TeacherAttendanceStatus.ABSENT, notes='Hasta')

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        # Meta exposes detected default lesson & break durations
        TimeSlot.objects.create(
            schedule_template=self.tpl, name='2. Ders', start_time=time(9, 50), end_time=time(10, 30), order=2, slot_type=SlotType.LESSON, is_active=True,
        )
        meta_res = client.get('/api/academic/lesson-operations/meta/', **headers)
        self.assertEqual(meta_res.status_code, 200)
        self.assertEqual(meta_res.data['default_lesson_minutes'], 40)
        self.assertEqual(meta_res.data['default_break_minutes'], 10)

        # Makeup candidate search + limit + reason metadata
        cand_res = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}&limit=1',
            **headers,
        )
        self.assertEqual(cand_res.status_code, 200)
        self.assertEqual(cand_res.data['total_count'], 2)
        self.assertEqual(cand_res.data['absent_count'], 2)
        self.assertEqual(cand_res.data['count'], 1)
        self.assertTrue(cand_res.data['has_more'])

        search_res = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}&q=izinli',
            **headers,
        )
        self.assertEqual(search_res.data['total_count'], 1)
        self.assertEqual(search_res.data['candidates'][0]['id'], s1.pk)

        # Create multi-day custom-time MAKEUP entries without timeslot_id
        batch_res = client.post(
            '/api/academic/lesson-sessions/create-batch/',
            {
                'term_id': self.term.pk,
                'session_kind': 'MAKEUP',
                'sinif_id': self.sinif.pk,
                'ders_id': self.ders.pk,
                'ogretmen_id': self.t1.pk,
                'replaces_session_id': s1.pk,
                'entries': [
                    {'session_date': today.isoformat(), 'start_time': '16:15', 'end_time': '16:55'},
                    {'session_date': (today + timedelta(days=1)).isoformat(), 'start_time': '17:05', 'end_time': '17:50'},
                ],
                'notes': 'Özel saat telafisi',
            },
            format='json',
            **headers,
        )
        self.assertEqual(batch_res.status_code, 201)
        self.assertEqual(batch_res.data['count'], 2)
        sessions = batch_res.data['sessions']
        self.assertEqual(sessions[0]['start_time'], '16:15')
        self.assertEqual(sessions[0]['end_time'], '16:55')
        self.assertEqual(sessions[0]['duration_minutes'], 40)
        self.assertEqual(sessions[1]['start_time'], '17:05')
        self.assertEqual(sessions[1]['end_time'], '17:50')
        self.assertEqual(sessions[1]['duration_minutes'], 45)

    def test_makeup_dismiss_and_restore(self):
        today = timezone.localdate()
        d1 = today - timedelta(days=2)
        s1 = self._mk_session(d1, 9, self.t1)
        set_teacher_attendance(session_id=s1.pk, status=TeacherAttendanceStatus.ABSENT, notes='Rapor')

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        # Initially in pending queue
        r0 = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(r0.data['total_count'], 1)
        self.assertEqual(r0.data['dismissed_count'], 0)

        # Dismiss -> disappears from pending queue, appears in only_dismissed=1
        d_res = client.post(
            f'/api/academic/lesson-sessions/{s1.pk}/makeup-dismiss/',
            {'dismissed': True},
            format='json',
            **headers,
        )
        self.assertEqual(d_res.status_code, 200)
        self.assertTrue(d_res.data['makeup_dismissed'])

        r1 = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(r1.data['total_count'], 0)
        self.assertEqual(r1.data['dismissed_count'], 1)

        r_dis = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}&only_dismissed=1',
            **headers,
        )
        self.assertEqual(r_dis.data['total_count'], 1)
        self.assertEqual(r_dis.data['candidates'][0]['id'], s1.pk)

        # Restore -> back in pending queue
        u_res = client.post(
            f'/api/academic/lesson-sessions/{s1.pk}/makeup-dismiss/',
            {'dismissed': False},
            format='json',
            **headers,
        )
        self.assertEqual(u_res.status_code, 200)
        self.assertFalse(u_res.data['makeup_dismissed'])
        r2 = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(r2.data['total_count'], 1)
        self.assertEqual(r2.data['dismissed_count'], 0)

    def test_multi_select_makeup_linking_and_status_tracking(self):
        today = timezone.localdate()
        d1 = today - timedelta(days=2)
        s1 = self._mk_session(d1, 9, self.t1)
        s2 = self._mk_session(d1, 10, self.t1)
        set_teacher_attendance(session_id=s1.pk, status=TeacherAttendanceStatus.ABSENT, notes='Mazeret')
        set_teacher_attendance(session_id=s2.pk, status=TeacherAttendanceStatus.ABSENT, notes='Mazeret')

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        # Plan 2 makeup sessions linked 1-to-1 to s1 and s2 in a single batch call
        mk_date = today
        res = client.post(
            '/api/academic/lesson-sessions/create-batch/',
            {
                'term_id': self.term.pk,
                'session_kind': 'MAKEUP',
                'sinif_id': self.sinif.pk,
                'ders_id': self.ders.pk,
                'ogretmen_id': self.t1.pk,
                'replaces_session_ids': [s1.pk, s2.pk],
                'entries': [
                    {'session_date': mk_date.isoformat(), 'start_time': '16:00', 'end_time': '16:40'},
                    {'session_date': mk_date.isoformat(), 'start_time': '16:50', 'end_time': '17:30'},
                ],
                'notes': '2 ders toplu telafi',
            },
            format='json',
            **headers,
        )
        self.assertEqual(res.status_code, 201)
        created = res.data['sessions']
        self.assertEqual(created[0]['replaces_session_id'], s1.pk)
        self.assertEqual(created[1]['replaces_session_id'], s2.pk)
        self.assertEqual(created[0]['replaces_info']['session_date'], d1.isoformat())

        # Both missed sessions are removed from pending candidates
        cand = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(cand.data['total_count'], 0)

        # Original day listing shows makeup_info.status = 'planned' for both rows
        day_list = client.get(
            f'/api/academic/lesson-sessions/?term_id={self.term.pk}&date={d1.isoformat()}',
            **headers,
        )
        self.assertEqual(day_list.status_code, 200)
        by_id = {row['id']: row for row in day_list.data['sessions']}
        self.assertEqual(by_id[s1.pk]['makeup_info']['status'], 'planned')
        self.assertEqual(by_id[s1.pk]['makeup_info']['sessions'][0]['start_time'], '16:00')
        self.assertEqual(by_id[s2.pk]['makeup_info']['status'], 'planned')
        self.assertEqual(by_id[s2.pk]['makeup_info']['sessions'][0]['start_time'], '16:50')

        # Mark first makeup session as PRESENT -> s1 becomes 'done', s2 remains 'planned'
        set_teacher_attendance(session_id=created[0]['id'], status=TeacherAttendanceStatus.PRESENT)
        day_after = client.get(
            f'/api/academic/lesson-sessions/?term_id={self.term.pk}&date={d1.isoformat()}',
            **headers,
        )
        by_id2 = {row['id']: row for row in day_after.data['sessions']}
        self.assertEqual(by_id2[s1.pk]['makeup_info']['status'], 'done')
        self.assertEqual(by_id2[s2.pk]['makeup_info']['status'], 'planned')

    def test_substitute_is_makeup_candidate_and_cancel_restores_queue(self):
        today = timezone.localdate()
        d1 = today - timedelta(days=1)
        s_sub = self._mk_session(d1, 11, self.t1)
        set_teacher_attendance(
            session_id=s_sub.pk,
            status=TeacherAttendanceStatus.SUBSTITUTE,
            substitute_ogretmen_id=self.t2.pk,
            notes='Görevli',
        )

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        # Substitute session shows up in makeup candidates
        c0 = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(c0.status_code, 200)
        self.assertEqual(c0.data['substitute_count'], 1)
        self.assertEqual(c0.data['candidates'][0]['id'], s_sub.pk)
        self.assertEqual(c0.data['candidates'][0]['reason_code'], 'substitute')

        # Create a makeup for s_sub -> queue empty, s_sub becomes POSTPONED
        mk_res = client.post(
            '/api/academic/lesson-sessions/create-batch/',
            {
                'term_id': self.term.pk,
                'session_kind': 'MAKEUP',
                'sinif_id': self.sinif.pk,
                'ders_id': self.ders.pk,
                'ogretmen_id': self.t1.pk,
                'replaces_session_ids': [s_sub.pk],
                'entries': [
                    {'session_date': today.isoformat(), 'start_time': '18:00', 'end_time': '18:40'},
                ],
            },
            format='json',
            **headers,
        )
        self.assertEqual(mk_res.status_code, 201)
        mk_id = mk_res.data['sessions'][0]['id']
        s_sub.refresh_from_db()
        self.assertEqual(s_sub.status, SessionStatus.POSTPONED)

        # Cancel the makeup -> s_sub returns to SCHEDULED & re-enters makeup candidates
        cancel_res = client.post(
            f'/api/academic/lesson-sessions/{mk_id}/cancel/',
            {'cancel_reason': 'Program değişikliği'},
            format='json',
            **headers,
        )
        self.assertEqual(cancel_res.status_code, 200)
        self.assertEqual(cancel_res.data['status'], SessionStatus.CANCELLED)
        s_sub.refresh_from_db()
        self.assertEqual(s_sub.status, SessionStatus.SCHEDULED)

        c1 = client.get(
            f'/api/academic/lesson-sessions/makeup-candidates/?term_id={self.term.pk}&sinif_id={self.sinif.pk}',
            **headers,
        )
        self.assertEqual(c1.data['substitute_count'], 1)
        self.assertEqual(c1.data['candidates'][0]['id'], s_sub.pk)

    def test_bulk_teacher_attendance_day_confirm_and_absent(self):
        today = timezone.localdate()
        s1 = self._mk_session(today, 9, self.t1)
        s2 = self._mk_session(today, 10, self.t1)
        s3 = self._mk_session(today, 11, self.t2)

        client = APIClient()
        client.force_login(self.user)
        headers = {'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk)}

        # Mark t1's whole day ABSENT in one call
        r_abs = client.post(
            '/api/academic/lesson-sessions/bulk-teacher-attendance/',
            {
                'session_ids': [s1.pk, s2.pk],
                'status': 'ABSENT',
                'notes': 'Hastalık',
            },
            format='json',
            **headers,
        )
        self.assertEqual(r_abs.status_code, 200)
        self.assertEqual(r_abs.data['updated_count'], 2)
        s1.refresh_from_db()
        s2.refresh_from_db()
        self.assertEqual(s1.teacher_attendance, TeacherAttendanceStatus.ABSENT)
        self.assertEqual(s2.teacher_attendance, TeacherAttendanceStatus.ABSENT)
        self.assertEqual(s1.notes, 'Hastalık')
        self.assertEqual(s2.notes, 'Hastalık')

        # Confirm remaining session s3 as PRESENT in one call
        r_pres = client.post(
            '/api/academic/lesson-sessions/bulk-teacher-attendance/',
            {
                'session_ids': [s3.pk],
                'status': 'PRESENT',
            },
            format='json',
            **headers,
        )
        self.assertEqual(r_pres.status_code, 200)
        self.assertEqual(r_pres.data['updated_count'], 1)
        s3.refresh_from_db()
        self.assertEqual(s3.teacher_attendance, TeacherAttendanceStatus.PRESENT)
