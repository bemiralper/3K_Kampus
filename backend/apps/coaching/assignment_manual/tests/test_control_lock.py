from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.coaching.assignment_manual.lock_utils import (
    CONTROL_LOCK_MESSAGE,
    can_override_assignment_control_lock,
    is_assignment_control_locked,
)
from apps.coaching.assignment_manual.models import (
    AssignmentLesson,
    AssignmentTask,
    ManualAssignment,
)
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sube.domain.models import Sube

User = get_user_model()

ASSIGNMENTS_URL = '/api/coaching/manual-assignments/assignments/'


class AssignmentControlLockTest(TestCase):
    def setUp(self):
        kurum = Kurum.objects.create(ad='K', kod='K')
        sube = Sube.objects.create(kurum=kurum, ad='S', kod='S')
        self.student = Ogrenci.objects.create(
            kurum=kurum, sube=sube, ad='Ali', soyad='Veli', aktif_mi=True,
        )
        self.coach = User.objects.create_user(
            username='coach', email='coach@test.com', password='testpass123',
        )
        self.admin = User.objects.create_superuser(
            username='admin', email='admin@test.com', password='testpass123',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.coach)
        self.client.credentials(HTTP_X_KURUM_ID=str(kurum.id), HTTP_X_SUBE_ID=str(sube.id))

        self.assignment = ManualAssignment.objects.create(
            coach=self.coach,
            student=self.student,
            title='Kilit Test',
            status=ManualAssignment.Status.ASSIGNED,
            due_date=timezone.now() - timezone.timedelta(days=2),
            completion_percent=100,
        )
        self.lesson = AssignmentLesson.objects.create(assignment=self.assignment, order=0)
        self.task = AssignmentTask.objects.create(
            lesson_block=self.lesson,
            task_type=AssignmentTask.TaskType.SOLVE_TEST,
            title='Görev',
            order=0,
            completion_status='DONE',
            task_completion_percent=100,
            evaluated_at=timezone.now(),
        )

    def test_locked_after_control_day_passed(self):
        self.assertTrue(is_assignment_control_locked(self.assignment))

    def test_not_locked_on_control_day(self):
        self.assignment.due_date = timezone.now()
        self.assignment.save(update_fields=['due_date', 'updated_at'])
        self.assertFalse(is_assignment_control_locked(self.assignment))

    def test_locked_even_without_evaluation_when_due_passed(self):
        self.task.completion_status = 'PENDING'
        self.task.evaluated_at = None
        self.task.save()
        self.assertTrue(is_assignment_control_locked(self.assignment))

    def test_draft_not_locked_even_if_past_due(self):
        self.assignment.status = ManualAssignment.Status.DRAFT
        self.assignment.save(update_fields=['status', 'updated_at'])
        self.assertFalse(is_assignment_control_locked(self.assignment))

    def test_destroy_blocked_when_locked(self):
        response = self.client.delete(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/',
            {'deletion_reason': 'Test amaçlı silme denemesi kilitli.'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.assertIn(CONTROL_LOCK_MESSAGE, response.json()['error'])

    def test_reset_all_tasks_blocked_when_locked(self):
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/reset_all_tasks/',
        )
        self.assertEqual(response.status_code, 403)

    def test_update_task_status_blocked_when_locked(self):
        response = self.client.post(
            f'/api/coaching/manual-assignments/tasks/{self.task.id}/update_task_status/',
            {'completion_status': 'PARTIAL', 'task_completion_percent': 50},
            format='json',
        )
        self.assertEqual(response.status_code, 403)

    def test_detail_includes_is_control_locked(self):
        response = self.client.get(f'{ASSIGNMENTS_URL}{self.assignment.id}/')
        self.assertEqual(response.status_code, 200)
        payload = response.json().get('data', response.json())
        self.assertTrue(payload['is_control_locked'])
        self.assertFalse(payload['can_override_control_lock'])

    def test_postpone_accepts_iso_z_datetime(self):
        self.assignment.due_date = timezone.now() + timedelta(days=1)
        self.assignment.postpone_count = 0
        self.assignment.max_postpone = 3
        self.assignment.save(update_fields=['due_date', 'postpone_count', 'max_postpone', 'updated_at'])
        self.task.completion_status = 'PENDING'
        self.task.evaluated_at = None
        self.task.save()

        new_due = (timezone.now() + timedelta(days=5)).strftime('%Y-%m-%dT23:59:00Z')
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/postpone/',
            {'new_due_date': new_due, 'reason': 'Sınav haftası'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.postpone_count, 1)
        self.assertGreater(self.assignment.due_date, timezone.now())

    def test_coach_cannot_reactivate(self):
        new_due = (timezone.now() + timedelta(days=7)).isoformat()
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/reactivate/',
            {'new_due_date': new_due, 'reason': 'Koç denemesi'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)

    def test_admin_can_edit_locked_assignment(self):
        self.assertTrue(can_override_assignment_control_lock(self.admin))
        self.client.force_authenticate(user=self.admin)
        response = self.client.post(
            f'/api/coaching/manual-assignments/tasks/{self.task.id}/update_task_status/',
            {'completion_status': 'PARTIAL', 'task_completion_percent': 50},
            format='json',
        )
        self.assertEqual(response.status_code, 200)
        self.task.refresh_from_db()
        self.assertEqual(self.task.completion_status, 'PARTIAL')

    def test_admin_reactivate_reopens_assignment(self):
        self.assignment.status = ManualAssignment.Status.COMPLETED
        self.assignment.completed_date = timezone.now() - timedelta(days=1)
        self.assignment.non_submission_reason = 'NOT_BROUGHT'
        self.assignment.save()

        self.client.force_authenticate(user=self.admin)
        new_due = timezone.now() + timedelta(days=7)
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/reactivate/',
            {'new_due_date': new_due.isoformat(), 'reason': 'Sonraki hafta eklenecek'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.content)
        payload = response.json()['data']
        self.assertFalse(payload['is_control_locked'])
        self.assertTrue(payload['can_override_control_lock'])

        self.assignment.refresh_from_db()
        self.assertEqual(self.assignment.postpone_count, 0)
        self.assertEqual(self.assignment.status, ManualAssignment.Status.IN_PROGRESS)
        self.assertIsNone(self.assignment.completed_date)
        self.assertEqual(self.assignment.non_submission_reason, '')
        self.assertEqual(
            timezone.localtime(self.assignment.due_date).date(),
            timezone.localtime(new_due).date(),
        )

        self.client.force_authenticate(user=self.coach)
        coach_update = self.client.post(
            f'/api/coaching/manual-assignments/tasks/{self.task.id}/update_task_status/',
            {'completion_status': 'PARTIAL', 'task_completion_percent': 40},
            format='json',
        )
        self.assertEqual(coach_update.status_code, 200)

    def test_coach_cannot_open_for_coach(self):
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/open_for_coach/',
            {},
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.assignment.refresh_from_db()
        self.assertFalse(self.assignment.control_opened_for_coach)

    def test_coach_cannot_set_control_date_until_opened(self):
        new_due = (timezone.now() + timedelta(days=5)).isoformat()
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/set_control_date/',
            {'new_due_date': new_due, 'reason': 'Koç denemesi'},
            format='json',
        )
        self.assertEqual(response.status_code, 403)

    def test_admin_open_then_coach_sets_control_date(self):
        self.client.force_authenticate(user=self.admin)
        open_res = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/open_for_coach/',
            {},
            format='json',
        )
        self.assertEqual(open_res.status_code, 200, open_res.content)
        payload = open_res.json()['data']
        self.assertTrue(payload['control_opened_for_coach'])
        self.assertTrue(payload['is_control_locked'])
        self.assertTrue(payload['can_set_control_date'])
        self.assertFalse(payload['can_open_for_coach'])

        self.assignment.refresh_from_db()
        self.assertTrue(self.assignment.control_opened_for_coach)
        self.assertEqual(self.assignment.control_opened_by_id, self.admin.id)

        self.client.force_authenticate(user=self.coach)
        still_locked = self.client.post(
            f'/api/coaching/manual-assignments/tasks/{self.task.id}/update_task_status/',
            {'completion_status': 'PARTIAL', 'task_completion_percent': 50},
            format='json',
        )
        self.assertEqual(still_locked.status_code, 403)

        new_due = timezone.now() + timedelta(days=4)
        set_res = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/set_control_date/',
            {'new_due_date': new_due.isoformat(), 'reason': 'Öğrenci getirecek'},
            format='json',
        )
        self.assertEqual(set_res.status_code, 200, set_res.content)
        set_payload = set_res.json()['data']
        self.assertFalse(set_payload['is_control_locked'])
        self.assertFalse(set_payload['control_opened_for_coach'])
        self.assertFalse(set_payload['can_set_control_date'])

        self.assignment.refresh_from_db()
        self.assertFalse(self.assignment.control_opened_for_coach)
        self.assertEqual(self.assignment.postpone_count, 0)
        self.assertEqual(
            timezone.localtime(self.assignment.due_date).date(),
            timezone.localtime(new_due).date(),
        )

        coach_update = self.client.post(
            f'/api/coaching/manual-assignments/tasks/{self.task.id}/update_task_status/',
            {'completion_status': 'PARTIAL', 'task_completion_percent': 40},
            format='json',
        )
        self.assertEqual(coach_update.status_code, 200)

    def test_open_for_coach_rejects_when_due_not_passed(self):
        self.assignment.due_date = timezone.now() + timedelta(days=2)
        self.assignment.save(update_fields=['due_date', 'updated_at'])
        self.client.force_authenticate(user=self.admin)
        response = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/open_for_coach/',
            {},
            format='json',
        )
        self.assertEqual(response.status_code, 400)

    def test_list_filter_opened_for_coach(self):
        self.assignment.control_opened_for_coach = True
        self.assignment.save(update_fields=['control_opened_for_coach', 'updated_at'])
        self.client.force_authenticate(user=self.admin)
        response = self.client.get(f'{ASSIGNMENTS_URL}?opened_for_coach=1')
        self.assertEqual(response.status_code, 200)
        rows = response.json()['data']
        self.assertEqual(len(rows), 1)
        self.assertTrue(rows[0]['control_opened_for_coach'])

        stats = self.client.get(f'{ASSIGNMENTS_URL}stats/')
        self.assertEqual(stats.status_code, 200)
        self.assertEqual(stats.json()['data']['opened_for_coach'], 1)

    def test_coach_request_unlock_and_admin_open_clears_request(self):
        self.client.force_authenticate(user=self.coach)
        res = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/request_unlock/',
            {'reason': 'Öğrenci raporluydu'},
            format='json',
        )
        self.assertEqual(res.status_code, 200, res.content)
        data = res.json()['data']
        self.assertIsNotNone(data['unlock_requested_at'])
        self.assertEqual(data['unlock_request_reason'], 'Öğrenci raporluydu')
        self.assertFalse(data['can_request_unlock'])

        # Admin stats & filter see unlock request
        self.client.force_authenticate(user=self.admin)
        stats = self.client.get(f'{ASSIGNMENTS_URL}stats/')
        self.assertEqual(stats.status_code, 200)
        self.assertEqual(stats.json()['data']['unlock_requested'], 1)

        filtered = self.client.get(f'{ASSIGNMENTS_URL}?unlock_requested=1')
        self.assertEqual(filtered.status_code, 200)
        self.assertEqual(len(filtered.json()['data']), 1)

        # Opening for coach clears the request
        open_res = self.client.post(
            f'{ASSIGNMENTS_URL}{self.assignment.id}/open_for_coach/',
            {},
            format='json',
        )
        self.assertEqual(open_res.status_code, 200, open_res.content)
        self.assertIsNone(open_res.json()['data']['unlock_requested_at'])
        self.assertEqual(open_res.json()['data']['unlock_request_reason'], '')

    def test_grace_days_setting_and_lock_behavior(self):
        # Default is 0 → due 2 days ago is locked
        self.assertTrue(is_assignment_control_locked(self.assignment))

        # Coach cannot change lock settings
        self.client.force_authenticate(user=self.coach)
        denied = self.client.patch(
            f'{ASSIGNMENTS_URL}lock_settings/',
            {'grace_days': 3},
            format='json',
        )
        self.assertEqual(denied.status_code, 403)

        # Admin sets grace_days = 2 → due 2 days ago is now within grace period
        self.client.force_authenticate(user=self.admin)
        updated = self.client.patch(
            f'{ASSIGNMENTS_URL}lock_settings/',
            {'grace_days': 2},
            format='json',
        )
        self.assertEqual(updated.status_code, 200, updated.content)
        self.assertEqual(updated.json()['data']['grace_days'], 2)
        self.assertFalse(is_assignment_control_locked(self.assignment))

    def test_bulk_open_and_bulk_set_control_date(self):
        second = ManualAssignment.objects.create(
            coach=self.coach,
            student=self.student,
            title='Kilit Test 2',
            status=ManualAssignment.Status.ASSIGNED,
            due_date=timezone.now() - timedelta(days=3),
            unlock_requested_at=timezone.now(),
            unlock_requested_by=self.coach,
            unlock_request_reason='Unutuldu',
        )

        # Coach is forbidden
        self.client.force_authenticate(user=self.coach)
        self.assertEqual(
            self.client.post(
                f'{ASSIGNMENTS_URL}bulk_open_for_coach/',
                {'ids': [self.assignment.id, second.id]},
                format='json',
            ).status_code,
            403,
        )

        # Admin bulk opens
        self.client.force_authenticate(user=self.admin)
        open_res = self.client.post(
            f'{ASSIGNMENTS_URL}bulk_open_for_coach/',
            {'ids': [self.assignment.id, second.id]},
            format='json',
        )
        self.assertEqual(open_res.status_code, 200, open_res.content)
        self.assertEqual(open_res.json()['data']['updated_count'], 2)
        second.refresh_from_db()
        self.assertTrue(second.control_opened_for_coach)
        self.assertIsNone(second.unlock_requested_at)

        # Admin bulk sets new control date
        new_due = (timezone.now() + timedelta(days=4)).strftime('%Y-%m-%dT23:59:00')
        date_res = self.client.post(
            f'{ASSIGNMENTS_URL}bulk_set_control_date/',
            {'ids': [self.assignment.id, second.id], 'new_due_date': new_due, 'reason': 'Toplu tarih'},
            format='json',
        )
        self.assertEqual(date_res.status_code, 200, date_res.content)
        self.assertEqual(date_res.json()['data']['updated_count'], 2)
        self.assignment.refresh_from_db()
        second.refresh_from_db()
        self.assertFalse(self.assignment.control_opened_for_coach)
        self.assertFalse(second.control_opened_for_coach)
        self.assertFalse(is_assignment_control_locked(self.assignment))
        self.assertFalse(is_assignment_control_locked(second))
