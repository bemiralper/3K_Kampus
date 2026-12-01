import json
from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from apps.coaching.assignment_manual.models import (
    AssignmentLesson,
    AssignmentTask,
    ManualAssignment,
)
from apps.coaching.study_program.models import ProgramBlock, ProgramDay, WeeklyProgram
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
from apps.student_portal.auth import create_portal_account_for_student
from apps.student_portal.models import (
    StudentFocusSession,
    StudentMissionCompletion,
    StudentXpTransaction,
)
from apps.sube.domain.models import Sube

User = get_user_model()


@override_settings(STUDENT_GAMIFICATION_V2_ENABLED=True)
class StudentFocusSessionTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Odak Kurumu', kod='ODAK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='A Şubesi', kod='ODA')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='B Şubesi', kod='ODB')
        self.year = EgitimYili.objects.create(
            baslangic_yil=2026, bitis_yil=2027, aktif_mi=True,
        )
        self.student_a, self.user_a = self._make_student(
            self.sube_a, 'Ada', 'Bir', '11111111111', 'A-1',
        )
        self.student_b, self.user_b = self._make_student(
            self.sube_b, 'Bora', 'İki', '22222222222', 'B-1',
        )
        self.block_a = self._make_block(self.student_a)
        self.block_b = self._make_block(self.student_b)
        self.task_a = self._make_task(self.student_a)
        self.task_b = self._make_task(self.student_b)

    def _make_student(self, sube, ad, soyad, tc, okul_no):
        student = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=sube,
            ad=ad,
            soyad=soyad,
            tc_kimlik_no=tc,
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=student,
            egitim_yili=self.year,
            kurum=self.kurum,
            sube=sube,
            okul_no=okul_no,
            aktif_mi=True,
        )
        create_portal_account_for_student(student)
        user = student.portal_account.user
        role = user.user_role
        role.must_change_password = False
        role.save(update_fields=['must_change_password'])
        return student, user

    def _make_block(self, student):
        today = timezone.localdate()
        program = WeeklyProgram.objects.create(
            student=student,
            week_start=today,
            week_end=today + timedelta(days=6),
        )
        day = ProgramDay.objects.create(
            program=program,
            day_date=today,
            weekday=today.weekday(),
        )
        return ProgramBlock.objects.create(
            day=day,
            title='Odak bloğu',
            block_type='SORU_COZUMU',
            estimated_duration_minutes=25,
        )

    def _make_task(self, student):
        assignment = ManualAssignment.objects.create(
            student=student,
            title='Odak ödevi',
            due_date=timezone.now() + timedelta(days=1),
        )
        lesson = AssignmentLesson.objects.create(assignment=assignment, topic_name='Konu')
        return AssignmentTask.objects.create(
            lesson_block=lesson,
            task_type=AssignmentTask.TaskType.REVIEW_TOPIC,
            title='Tekrar',
            estimated_duration_minutes=25,
        )

    def _client(self, user=None):
        client = Client()
        client.force_login(user or self.user_a)
        return client

    def _start(self, client, **overrides):
        body = {
            'context_type': 'study_block',
            'context_id': self.block_a.id,
            'mode': 'focus',
            'target_minutes': 25,
            **overrides,
        }
        return client.post(
            '/api/student/focus-sessions/start/',
            data=json.dumps(body),
            content_type='application/json',
        )

    @override_settings(STUDENT_GAMIFICATION_V2_ENABLED=False)
    def test_feature_flag_disables_all_v2_endpoints(self):
        client = self._client()
        self.assertEqual(self._start(client).status_code, 404)
        self.assertEqual(client.get('/api/student/missions/today/').status_code, 404)

    def test_owned_study_block_and_homework_task_are_accepted(self):
        client = self._client()
        block_response = self._start(client)
        self.assertEqual(block_response.status_code, 201)
        session_id = block_response.json()['data']['session_id']
        client.post(f'/api/student/focus-sessions/{session_id}/cancel/', data='{}',
                    content_type='application/json')

        homework_response = self._start(
            client,
            context_type='homework_task',
            context_id=self.task_a.id,
        )
        self.assertEqual(homework_response.status_code, 201)

    def test_foreign_context_and_invalid_context_are_rejected(self):
        client = self._client()
        self.assertEqual(
            self._start(client, context_id=self.block_b.id).status_code,
            404,
        )
        self.assertEqual(
            self._start(
                client,
                context_type='homework_task',
                context_id=self.task_b.id,
            ).status_code,
            404,
        )
        invalid = self._start(client, context_type='exam', context_id=1)
        self.assertEqual(invalid.status_code, 400)

    def test_verified_minutes_use_server_elapsed_time_and_clamp(self):
        client = self._client()
        response = self._start(client, target_minutes=5)
        session_id = response.json()['data']['session_id']
        session = StudentFocusSession.objects.get(pk=session_id)
        StudentFocusSession.objects.filter(pk=session.pk).update(
            started_at=timezone.now() - timedelta(minutes=30),
        )

        finished = client.post(
            f'/api/student/focus-sessions/{session_id}/finish/',
            data=json.dumps({'client_elapsed_minutes': 999}),
            content_type='application/json',
        )
        self.assertEqual(finished.status_code, 200)
        self.assertEqual(finished.json()['data']['session']['verified_minutes'], 7)

    def test_repeated_finish_is_idempotent_and_daily_mission_awards_once(self):
        client = self._client()
        response = self._start(client)
        session_id = response.json()['data']['session_id']
        StudentFocusSession.objects.filter(pk=session_id).update(
            started_at=timezone.now() - timedelta(minutes=30),
        )
        url = f'/api/student/focus-sessions/{session_id}/finish/'

        first = client.post(url, data='{}', content_type='application/json')
        second = client.post(url, data='{}', content_type='application/json')
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()['data']['xp_awarded_now'], 25)
        self.assertFalse(first.json()['data']['session']['idempotent'])
        self.assertTrue(second.json()['data']['session']['idempotent'])
        self.assertEqual(second.json()['data']['xp_awarded_now'], 0)
        self.assertEqual(StudentMissionCompletion.objects.count(), 1)
        self.assertEqual(StudentXpTransaction.objects.count(), 1)

        mission = client.get('/api/student/missions/today/').json()['data']
        self.assertTrue(mission['completed'])
        self.assertTrue(mission['xp_ledger_only'])

    def test_cancel_is_idempotent_and_never_verifies_time(self):
        client = self._client()
        session_id = self._start(client).json()['data']['session_id']
        url = f'/api/student/focus-sessions/{session_id}/cancel/'
        first = client.post(url, data='{}', content_type='application/json')
        second = client.post(url, data='{}', content_type='application/json')
        self.assertEqual(first.status_code, 200)
        self.assertEqual(first.json()['data']['verified_minutes'], 0)
        self.assertTrue(second.json()['data']['idempotent'])
        self.assertEqual(StudentMissionCompletion.objects.count(), 0)

    def test_other_student_and_branch_cannot_finish_session(self):
        session_id = self._start(self._client()).json()['data']['session_id']
        response = self._client(self.user_b).post(
            f'/api/student/focus-sessions/{session_id}/finish/',
            data='{}',
            content_type='application/json',
        )
        self.assertEqual(response.status_code, 404)
        session = StudentFocusSession.objects.get(pk=session_id)
        self.assertEqual(session.status, StudentFocusSession.Status.ACTIVE)
