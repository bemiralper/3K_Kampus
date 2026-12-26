"""Ölçme & Değerlendirme — N+1 performans, dry-run kazanım ve yetki regresyon testleri."""
import json
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext

from apps.coaching.olcme_degerlendirme.models import (
    AnswerKey,
    AnswerKeyItem,
    Exam,
    ExamSection,
    Outcome,
    Subject,
    Topic,
)
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube


class OlcmeAnswerKeyAndPerfTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.admin = User.objects.create_superuser(
            username='olcme_admin_test',
            email='olcme_admin_test@example.com',
            password='pw',
        )
        self.kurum = Kurum.objects.create(ad='Test Kurum', kod='OLCME_T')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Test Şube', kod='TS1')
        self.subject = Subject.objects.create(code='TR_T', name='Türkçe Test', order=1)
        self.topic = Topic.objects.create(subject=self.subject, code='T1', name='Anlam', order=1)
        self.outcome = Outcome.objects.create(topic=self.topic, code='T.1.1', text='Sözcükte anlam', order=1)
        self.exam = Exam.objects.create(
            name='Test Deneme',
            exam_type='YKS_TYT',
            status='ANSWER_KEY_READY',
            kurum=self.kurum,
            sube=self.sube,
            booklet_type='A',
        )
        self.section = ExamSection.objects.create(
            exam=self.exam,
            name='Türkçe',
            order=1,
            question_start=1,
            question_end=20,
            subject=self.subject,
        )
        self.ak = AnswerKey.objects.create(exam=self.exam, booklet='A', is_primary=True)
        AnswerKeyItem.objects.bulk_create([
            AnswerKeyItem(
                answer_key=self.ak,
                section=self.section,
                question_number=q,
                correct_answer='A',
                imported_outcome_text='' if q > 2 else 'T.1.1',
            )
            for q in range(1, 21)
        ])

    def test_anonymous_requests_are_blocked(self):
        client = Client()
        r1 = client.get(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/answer-keys/')
        r2 = client.get('/api/coaching/olcme-degerlendirme/puan-ayarlari/')
        self.assertIn(r1.status_code, (401, 403))
        self.assertIn(r2.status_code, (401, 403))

    def test_answer_keys_list_has_no_topic_n_plus_one(self):
        client = Client()
        client.force_login(self.admin)
        with (
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context.get_secili_kurum_id', return_value=self.kurum.id),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._resolve_mandatory', return_value=(self.sube.id, None)),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._assert_record', return_value=None),
            CaptureQueriesContext(connection) as ctx,
        ):
            resp = client.get(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/answer-keys/')
        self.assertEqual(resp.status_code, 200)
        topic_exists_queries = [
            q['sql'] for q in ctx.captured_queries
            if 'olcme_degerlendirme_topic' in q['sql'] and 'LIMIT 1' in q['sql']
        ]
        # 20 soru için en fazla 1 konu kontrol sorgusu (eskiden her satırda tekrarlanıyordu!)
        self.assertLessEqual(len(topic_exists_queries), 2)

    def test_puan_ayarlari_uses_bulk_queries(self):
        client = Client()
        client.force_login(self.admin)
        with (
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context.get_secili_kurum_id', return_value=self.kurum.id),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._resolve_mandatory', return_value=(self.sube.id, None)),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._assert_record', return_value=None),
        ):
            # İlk çağrı seed eder
            r_seed = client.get('/api/coaching/olcme-degerlendirme/puan-ayarlari/')
            self.assertEqual(r_seed.status_code, 200)
            with CaptureQueriesContext(connection) as ctx:
                r_second = client.get('/api/coaching/olcme-degerlendirme/puan-ayarlari/')
            self.assertEqual(r_second.status_code, 200)
            coef_queries = [
                q['sql'] for q in ctx.captured_queries
                if 'olcme_degerlendirme_olcmekatsayiseti' in q['sql']
            ]
            # Eskiden 21 ayrı sorgu vardı; artık en fazla 2 toplu sorgu!
            self.assertLessEqual(len(coef_queries), 2)

    def test_bulk_assign_outcomes_dry_run_does_not_mutate_db(self):
        client = Client()
        client.force_login(self.admin)
        with (
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context.get_secili_kurum_id', return_value=self.kurum.id),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._resolve_mandatory', return_value=(self.sube.id, None)),
            patch('apps.coaching.olcme_degerlendirme.interfaces.sube_context._assert_record', return_value=None),
        ):
            r = client.post(
                f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/answer-keys/{self.ak.id}/bulk-assign-outcomes/',
                data=json.dumps({'texts': ['T.1.1', 'YENI.KAZANIM.99'], 'create_if_missing': True, 'dry_run': True}),
                content_type='application/json',
            )
        self.assertEqual(r.status_code, 200)
        data = json.loads(r.content)
        self.assertTrue(data['dry_run'])
        # Hiçbir satır DB'ye yazılmamış olmalı
        self.assertEqual(AnswerKeyItem.objects.filter(answer_key=self.ak, outcome__isnull=False).count(), 0)
        self.assertFalse(Outcome.objects.filter(topic=self.topic, code='YENI.KAZANIM.99').exists())
