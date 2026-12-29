"""Madde analizi düzeltmeleri — düşük örneklem, iptal soru ve %100 yuvarlama."""
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    AnswerKey, AnswerKeyItem, Exam, ExamSection, ExamSession, StudentAnswer,
)
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sube.domain.models import Sube

User = get_user_model()


def _row(given, correct, result=None):
    if result is None:
        result = 'empty' if not given else ('correct' if given == correct else 'wrong')
    return {'given': given, 'correct': correct, 'result': result}


class OlcmeAnalysisQuestionsTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Soru Analiz Kurum', kod='SANK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='SANK-A')
        self.user = User.objects.create_user(username='olcmesoru', password='test')
        from apps.coaching.tests.olcme_helpers import grant_olcme_write
        grant_olcme_write(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }
        self.exam = Exam.objects.create(
            name='Soru Analiz Test', exam_type='DENEME',
            status=Exam.Status.RESULTS_UPLOADED,
            kurum=self.kurum, sube=self.sube,
        )
        self.sec = ExamSection.objects.create(
            exam=self.exam, name='Türkçe', order=1, question_start=1, question_end=3,
        )
        self.session = ExamSession.objects.create(
            exam=self.exam, status=ExamSession.Status.COMPLETED, original_filename='q.dat',
        )
        self.ak = AnswerKey.objects.create(exam=self.exam, booklet='A', is_primary=True)
        AnswerKeyItem.objects.create(answer_key=self.ak, section=self.sec, question_number=1, correct_answer='A')
        AnswerKeyItem.objects.create(answer_key=self.ak, section=self.sec, question_number=2, correct_answer='B', is_cancelled=True)
        AnswerKeyItem.objects.create(answer_key=self.ak, section=self.sec, question_number=3, correct_answer='C')
        self.url = f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/analysis/questions/'

    def _ans(self, idx, comp, net):
        st = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad=f'O{idx}', soyad='T')
        return StudentAnswer.objects.create(
            session=self.session, student=st, raw_student_id=str(idx),
            raw_student_name=f'O{idx}', booklet='A', comparison=comp, total_net=Decimal(net),
        )

    def test_low_sample_returns_null_discrimination(self):
        self._ans(1, {'1': _row('A', 'A'), '2': _row('D', 'B', 'cancelled'), '3': _row('', 'C')}, '1.00')
        res = self.client.get(self.url, **self.headers)
        self.assertEqual(res.status_code, 200)
        by_q = {q['question_number']: q for q in res.json()['questions']}
        self.assertIsNone(by_q[1]['discrimination'])
        self.assertIsNone(by_q[1]['top_group_pct'])
        self.assertIsNone(by_q[1]['bottom_group_pct'])
        # İptal soruda çeldirici işaretlenmez
        self.assertIsNone(by_q[2]['top_distractor'])
        self.assertEqual(by_q[2]['top_distractor_pct'], 0.0)

    def test_pct_triplet_sums_to_100_and_group_pcts_present(self):
        # 6 öğrenci → %100.0 yuvarlama kontrolü + discrimination hesaplanır
        specs = [
            ('A', 'C', '10.00'),
            ('A', 'C', '9.00'),
            ('A', 'C', '8.00'),
            ('A', 'C', '7.00'),
            ('B', '', '2.00'),
            ('D', 'E', '1.00'),
        ]
        for i, (g1, g3, net) in enumerate(specs, 1):
            self._ans(i, {'1': _row(g1, 'A'), '2': _row('D', 'B', 'cancelled'), '3': _row(g3, 'C')}, net)
        res = self.client.get(self.url, **self.headers)
        self.assertEqual(res.status_code, 200)
        by_q = {q['question_number']: q for q in res.json()['questions']}
        for qno in (1, 3):
            q = by_q[qno]
            self.assertAlmostEqual(q['correct_pct'] + q['wrong_pct'] + q['empty_pct'], 100.0, places=1)
            self.assertIsNotNone(q['discrimination'])
            self.assertIsNotNone(q['top_group_pct'])
            self.assertIsNotNone(q['bottom_group_pct'])
        self.assertIsNone(by_q[2]['top_distractor'])
        self.assertIsNone(by_q[2]['discrimination'])
