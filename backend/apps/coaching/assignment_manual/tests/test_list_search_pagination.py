from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.coaching.assignment_manual.models import ManualAssignment
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sube.domain.models import Sube

User = get_user_model()

ASSIGNMENTS_URL = '/api/coaching/manual-assignments/assignments/'
STATS_URL = '/api/coaching/manual-assignments/assignments/stats/'


class AssignmentListSearchPaginationTest(TestCase):
    """Ödev Kontrol listesi — arama (`q`), sayfalama ve `stats` özeti."""

    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Liste Kurum', kod='LST')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='MRK')
        self.coach = User.objects.create_superuser(
            username='coach_list',
            email='coach_list@test.com',
            password='testpass123',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.coach)
        self.client.defaults['HTTP_X_KURUM_ID'] = str(self.kurum.id)
        self.client.defaults['HTTP_X_SUBE_ID'] = str(self.sube.id)

        self.ayse = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Yılmaz', aktif_mi=True,
        )
        self.mehmet = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mehmet', soyad='Demir', aktif_mi=True,
        )
        due = timezone.now() + timezone.timedelta(days=3)
        for i in range(3):
            ManualAssignment.objects.create(
                coach=self.coach, student=self.ayse, title=f'Ayşe Ödev {i}',
                due_date=due, status=ManualAssignment.Status.ASSIGNED, is_active=True,
            )
        ManualAssignment.objects.create(
            coach=self.coach, student=self.mehmet, title='Mehmet Ödevi',
            due_date=due, status=ManualAssignment.Status.COMPLETED, is_active=True,
        )
        ManualAssignment.objects.create(
            coach=self.coach, student=self.mehmet, title='Taslak Ödev',
            due_date=due, status=ManualAssignment.Status.DRAFT, is_active=True,
        )

    def test_list_without_pagination_params_returns_plain_array(self):
        """page/page_size verilmezse geriye dönük uyumluluk için tam liste döner."""
        response = self.client.get(ASSIGNMENTS_URL)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        self.assertEqual(len(response.data['data']), 5)
        self.assertNotIn('count', response.data)

    def test_search_filters_by_student_name(self):
        response = self.client.get(ASSIGNMENTS_URL, {'q': 'Ayşe'})
        self.assertEqual(response.status_code, 200)
        data = response.data['data']
        self.assertEqual(len(data), 3)
        self.assertTrue(all(a['student_name'] == 'Ayşe Yılmaz' for a in data))

    def test_search_filters_by_title(self):
        response = self.client.get(ASSIGNMENTS_URL, {'q': 'Taslak'})
        data = response.data['data']
        self.assertEqual(len(data), 1)
        self.assertEqual(data[0]['title'], 'Taslak Ödev')

    def test_pagination_returns_wrapped_page(self):
        response = self.client.get(ASSIGNMENTS_URL, {'page': 1, 'page_size': 2})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        self.assertEqual(len(response.data['data']), 2)
        self.assertEqual(response.data['count'], 5)
        self.assertIsNotNone(response.data['next'])

        response2 = self.client.get(ASSIGNMENTS_URL, {'page': 3, 'page_size': 2})
        self.assertEqual(len(response2.data['data']), 1)
        self.assertIsNone(response2.data['next'])

    def test_stats_ignores_status_filter_and_returns_totals(self):
        response = self.client.get(STATS_URL, {'status': 'DRAFT'})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        stats = response.data['data']
        self.assertEqual(stats['total'], 5)
        self.assertEqual(stats['draft'], 1)
        self.assertEqual(stats['assigned'], 3)
        self.assertEqual(stats['completed'], 1)

    def test_due_today_filters_list_and_appears_in_stats(self):
        """due_today=1: yalnızca kontrol günü bugün + açık durumlar; stats.due_today tutarlı."""
        _now = timezone.localtime()
        _end = _now.replace(hour=23, minute=55, second=0, microsecond=0)
        due_today = min(_now + timezone.timedelta(hours=2), _end)
        if due_today <= _now:
            due_today = min(_now + timezone.timedelta(seconds=30), _end)

        ManualAssignment.objects.create(
            coach=self.coach,
            student=self.ayse,
            title='Bugün Kontrol',
            due_date=due_today,
            status=ManualAssignment.Status.ASSIGNED,
            is_active=True,
        )
        ManualAssignment.objects.create(
            coach=self.coach,
            student=self.ayse,
            title='Bugün Tamamlanmış',
            due_date=due_today,
            status=ManualAssignment.Status.COMPLETED,
            is_active=True,
        )

        list_res = self.client.get(ASSIGNMENTS_URL, {'due_today': '1'})
        self.assertEqual(list_res.status_code, 200)
        titles = {a['title'] for a in list_res.data['data']}
        self.assertIn('Bugün Kontrol', titles)
        self.assertNotIn('Bugün Tamamlanmış', titles)
        self.assertNotIn('Ayşe Ödev 0', titles)

        stats_res = self.client.get(STATS_URL)
        self.assertEqual(stats_res.status_code, 200)
        self.assertEqual(stats_res.data['data']['due_today'], 1)

    def test_ordering_is_applied_before_pagination(self):
        response = self.client.get(ASSIGNMENTS_URL, {'page': 1, 'page_size': 2, 'sort': 'student', 'direction': 'asc'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual([row['student'] for row in response.json()['data']], [self.ayse.pk, self.ayse.pk])
        response = self.client.get(ASSIGNMENTS_URL, {'page': 1, 'page_size': 2, 'sort': 'student', 'direction': 'desc'})
        self.assertEqual([row['student'] for row in response.json()['data']], [self.mehmet.pk, self.mehmet.pk])

    def test_sort_ties_have_stable_id_order(self):
        rows = self.client.get(ASSIGNMENTS_URL, {'sort': 'progress', 'direction': 'asc'}).json()['data']
        expected = list(ManualAssignment.objects.order_by('completion_percent', 'id').values_list('id', flat=True))
        self.assertEqual([row['id'] for row in rows], expected)

    def test_search_filters_by_student_full_name_and_multi_token(self):
        full_name_res = self.client.get(ASSIGNMENTS_URL, {'q': 'Ayşe Yılmaz'})
        self.assertEqual(full_name_res.status_code, 200)
        self.assertEqual(len(full_name_res.data['data']), 3)
        self.assertTrue(all(a['student_name'] == 'Ayşe Yılmaz' for a in full_name_res.data['data']))

        combo_res = self.client.get(ASSIGNMENTS_URL, {'q': 'Ayşe 2'})
        self.assertEqual(combo_res.status_code, 200)
        self.assertEqual(len(combo_res.data['data']), 1)
        self.assertEqual(combo_res.data['data'][0]['title'], 'Ayşe Ödev 2')

    def test_due_range_tomorrow_and_next_7_days_and_stats(self):
        now = timezone.localtime()
        tomorrow_dt = (now + timezone.timedelta(days=1)).replace(hour=18, minute=0, second=0, microsecond=0)
        in_10_days_dt = (now + timezone.timedelta(days=10)).replace(hour=18, minute=0, second=0, microsecond=0)

        ManualAssignment.objects.create(
            coach=self.coach,
            student=self.ayse,
            title='Yarın Kontrol',
            due_date=tomorrow_dt,
            status=ManualAssignment.Status.ASSIGNED,
            is_active=True,
        )
        ManualAssignment.objects.create(
            coach=self.coach,
            student=self.ayse,
            title='On Gün Sonra',
            due_date=in_10_days_dt,
            status=ManualAssignment.Status.ASSIGNED,
            is_active=True,
        )

        tomorrow_res = self.client.get(ASSIGNMENTS_URL, {'due_range': 'tomorrow'})
        self.assertEqual(tomorrow_res.status_code, 200)
        self.assertEqual({a['title'] for a in tomorrow_res.data['data']}, {'Yarın Kontrol'})

        week_res = self.client.get(ASSIGNMENTS_URL, {'due_range': 'next_7_days'})
        self.assertEqual(week_res.status_code, 200)
        week_titles = {a['title'] for a in week_res.data['data']}
        self.assertIn('Yarın Kontrol', week_titles)
        self.assertIn('Ayşe Ödev 0', week_titles)
        self.assertNotIn('On Gün Sonra', week_titles)
        self.assertNotIn('Mehmet Ödevi', week_titles)  # COMPLETED hariç
        self.assertNotIn('Taslak Ödev', week_titles)   # DRAFT hariç

        stats_res = self.client.get(STATS_URL)
        self.assertEqual(stats_res.status_code, 200)
        self.assertEqual(stats_res.data['data']['due_tomorrow'], 1)
        self.assertEqual(stats_res.data['data']['due_next_7_days'], 4)

    def test_student_prepared_count_returned_in_list(self):
        from apps.coaching.assignment_manual.models import AssignmentLesson, AssignmentTask
        from apps.student_portal.models import StudentPortalAccount

        student_user = User.objects.create_user(username='ogr_ayse_prep', password='x')
        assignment = ManualAssignment.objects.filter(student=self.ayse).first()
        lesson = AssignmentLesson.objects.create(assignment=assignment, order=0)
        t1 = AssignmentTask.objects.create(
            lesson_block=lesson, task_type=AssignmentTask.TaskType.SOLVE_TEST, title='T1', order=0,
        )
        t2 = AssignmentTask.objects.create(
            lesson_block=lesson, task_type=AssignmentTask.TaskType.SOLVE_TEST, title='T2', order=1,
        )
        StudentPortalAccount.objects.create(
            user=student_user,
            ogrenci=self.ayse,
            kurum=self.kurum,
            is_enabled=True,
            preferences={'prepared_task_ids': [t1.id]},
        )

        res = self.client.get(ASSIGNMENTS_URL, {'q': 'Ayşe Yılmaz'})
        self.assertEqual(res.status_code, 200)
        row = next(r for r in res.data['data'] if r['id'] == assignment.id)
        self.assertEqual(row['lesson_count'], 1)
        self.assertEqual(row['task_count'], 2)
        self.assertEqual(row['student_prepared_count'], 1)
        self.assertNotEqual(t1.id, t2.id)
