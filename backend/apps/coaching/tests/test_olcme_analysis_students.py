"""Öğrenci bazlı analiz endpoint'i — booklet, prev_net_diff, karne_wa_status."""
from datetime import date
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    Exam, ExamSection, ExamSession, StudentAnswer,
)
from apps.communication.domain.models import Conversation, Message, MessageDirection
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sube.domain.models import Sube

User = get_user_model()


class OlcmeAnalysisStudentsTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Öğrenci Analiz Kurum', kod='OANK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='OANK-A')
        self.user = User.objects.create_user(username='olcmestudenttest', password='test')
        from apps.coaching.tests.olcme_helpers import grant_olcme_write
        grant_olcme_write(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }

        self.prev_exam = Exam.objects.create(
            name='Önceki Deneme',
            exam_type='DENEME',
            status=Exam.Status.RESULTS_UPLOADED,
            exam_date=date(2026, 11, 1),
            kurum=self.kurum,
            sube=self.sube,
        )
        self.prev_session = ExamSession.objects.create(
            exam=self.prev_exam, status=ExamSession.Status.COMPLETED, original_filename='prev.dat',
        )

        self.exam = Exam.objects.create(
            name='Güncel Deneme',
            exam_type='DENEME',
            status=Exam.Status.RESULTS_UPLOADED,
            exam_date=date(2026, 12, 1),
            kurum=self.kurum,
            sube=self.sube,
        )
        ExamSection.objects.create(
            exam=self.exam, name='Türkçe', order=1, question_start=1, question_end=10,
        )
        self.session = ExamSession.objects.create(
            exam=self.exam, status=ExamSession.Status.COMPLETED, original_filename='cur.dat',
        )

        self.s1 = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Yılmaz')
        self.s2 = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad='Mehmet', soyad='Kaya')

        StudentAnswer.objects.create(
            session=self.prev_session, student=self.s1, raw_student_id='1',
            raw_student_name='Ayşe Yılmaz', booklet='A', total_net=Decimal('50.00'),
        )
        self.a1 = StudentAnswer.objects.create(
            session=self.session, student=self.s1, raw_student_id='1',
            raw_student_name='Ayşe Yılmaz', booklet='b', total_net=Decimal('56.25'),
            total_correct=60, total_wrong=15, total_empty=0,
        )
        self.a2 = StudentAnswer.objects.create(
            session=self.session, student=self.s2, raw_student_id='2',
            raw_student_name='Mehmet Kaya', booklet='A', total_net=Decimal('42.00'),
            total_correct=45, total_wrong=12, total_empty=0,
        )

    def test_students_returns_booklet_prev_net_diff_and_wa_status(self):
        c1 = Conversation.objects.create(kurum=self.kurum, sube=self.sube, contact_phone='905551112233')
        c2 = Conversation.objects.create(kurum=self.kurum, sube=self.sube, contact_phone='905551112244')
        c3 = Conversation.objects.create(kurum=self.kurum, sube=self.sube, contact_phone='905559998877')

        # s1 (a1) için iki mesaj: biri DELIVERED, biri READ → üst durum READ, total=2
        Message.objects.create(
            conversation=c1,
            direction=MessageDirection.OUTBOUND,
            source_module='sinav',
            source_ref_id=f'karne:{self.exam.id}:{self.a1.id}:veli:11',
            status='DELIVERED',
            body='Karne',
        )
        Message.objects.create(
            conversation=c2,
            direction=MessageDirection.OUTBOUND,
            source_module='sinav',
            source_ref_id=f'karne:{self.exam.id}:{self.a1.id}:ogrenci:12',
            status='READ',
            body='Karne',
        )
        # s2 (a2) için FAILED mesaj
        Message.objects.create(
            conversation=c3,
            direction=MessageDirection.OUTBOUND,
            source_module='sinav',
            source_ref_id=f'karne:{self.exam.id}:{self.a2.id}:veli:13',
            status='FAILED',
            failed_reason='Numara geçersiz',
            body='Karne',
        )

        url = f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/analysis/students/'
        res = self.client.get(url, **self.headers)
        self.assertEqual(res.status_code, 200)

        by_id = {row['answer_id']: row for row in res.json()['students']}
        r1 = by_id[self.a1.id]
        r2 = by_id[self.a2.id]

        self.assertEqual(r1['booklet'], 'B')
        self.assertEqual(r1['prev_net_diff'], 6.25)
        self.assertEqual(r1['prev_exam_name'], 'Önceki Deneme')
        self.assertIsNotNone(r1['karne_wa_status'])
        self.assertEqual(r1['karne_wa_status']['status'], 'READ')
        self.assertEqual(r1['karne_wa_status']['total'], 2)
        self.assertEqual(r1['karne_wa_status']['read'], 1)
        self.assertEqual(r1['karne_wa_status']['delivered'], 1)

        self.assertEqual(r2['booklet'], 'A')
        self.assertIsNone(r2['prev_net_diff'])
        self.assertIsNone(r2['prev_exam_name'])
        self.assertIsNotNone(r2['karne_wa_status'])
        self.assertEqual(r2['karne_wa_status']['status'], 'FAILED')
        self.assertEqual(r2['karne_wa_status']['failed_reason'], 'Numara geçersiz')
