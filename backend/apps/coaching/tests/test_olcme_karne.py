"""Ölçme karnesi PDF ve WhatsApp önizleme."""
import io
from datetime import date, time
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    Exam, ExamSection, ExamSession, ExamSessionModel, ExamParticipant,
    StudentAnswer, StudentSectionScore,
)
from apps.coaching.tests.olcme_helpers import grant_olcme_write
from apps.communication.application.notification_events import get_event
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit, OgrenciVeli
from apps.sube.domain.models import Sube

User = get_user_model()


class OlcmeKarnePdfNotifyTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Karne Kurum', kod='KARN')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='KARN-A')
        self.egitim_yili = EgitimYili.objects.create(
            baslangic_yil=2025, bitis_yil=2026, aktif_mi=True,
        )
        self.user = User.objects.create_user(username='karneuser', password='test')
        grant_olcme_write(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)

        self.exam = Exam.objects.create(
            name='DK TYT 2',
            exam_type='YKS_TYT',
            status=Exam.Status.RESULTS_UPLOADED,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.egitim_yili,
        )
        self.section = ExamSection.objects.create(
            exam=self.exam, name='Türkçe', order=1, question_start=1, question_end=40,
        )
        self.exam_oturum = ExamSessionModel.objects.create(
            exam=self.exam,
            name='1. Oturum',
            order=0,
            session_date=date(2026, 3, 14),
            start_time=time(10, 0),
        )
        self.exam_oturum.sections.add(self.section)
        self.session = ExamSession.objects.create(
            exam=self.exam, status=ExamSession.Status.COMPLETED, original_filename='test.dat',
        )
        self.ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Hamza', soyad='Küçükyıldız',
            telefon='05321112233',
        )
        OgrenciKayit.objects.create(
            ogrenci=self.ogrenci,
            egitim_yili=self.egitim_yili,
            kurum=self.kurum,
            sube=self.sube,
            sinif=None,
            aktif_mi=True,
        )
        self.veli = OgrenciVeli.objects.create(
            ogrenci=self.ogrenci,
            veli_turu='anne',
            ad='Ayşe',
            soyad='Küçükyıldız',
            telefon='05324445566',
            sms_bildirimleri=['duyuru'],
        )
        answer = StudentAnswer.objects.create(
            session=self.session,
            student=self.ogrenci,
            raw_student_id='1001',
            raw_student_name='Hamza Küçükyıldız',
            total_correct=20,
            total_wrong=8,
            total_empty=12,
            total_net=Decimal('18.00'),
        )
        StudentSectionScore.objects.create(
            student_answer=answer, section=self.section,
            correct=20, wrong=8, empty=12, net=Decimal('18.00'),
        )
        self.answer = answer
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }
        self.base = f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/analysis'

    def test_sinav_karne_event_has_document_and_both_recipients(self):
        event = get_event('sinav.karne')
        self.assertIsNotNone(event)
        self.assertTrue(event.has_document)
        self.assertIn('VELI', event.recipients)
        self.assertIn('OGRENCI', event.recipients)
        for name in ('sinav_ad', 'sinav_adi', 'sinav_tarihi', 'tarih', 'puan', 'net'):
            self.assertIn(name, event.all_variables())

    def test_single_karne_pdf_is_original_pdf(self):
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/karne-pdf/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res['Content-Type'], 'application/pdf')
        self.assertTrue(res.content.startswith(b'%PDF'))
        self.assertGreater(len(res.content), 500)
        self.assertIn('attachment', res['Content-Disposition'])

    def test_bulk_karneler_pdf(self):
        res = self.client.get(
            f'{self.base}/students/karneler-pdf/',
            {'answer_ids': str(self.answer.id)},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.content.startswith(b'%PDF'))

    def test_notify_preview_lists_veli_and_student(self):
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/notify-preview/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        types = {r['recipient_type'] for r in data['recipients']}
        self.assertIn('veli', types)
        self.assertIn('ogrenci', types)
        veli = next(r for r in data['recipients'] if r['recipient_type'] == 'veli')
        self.assertEqual(veli['veli_id'], self.veli.id)
        self.assertFalse(veli['skip_reason'])

    @patch('apps.coaching.application.olcme_karne_notify.dispatch_event')
    def test_notify_send_dispatches_pdf(self, mock_dispatch):
        class FakeResult:
            success = True
            errors = []
            message_status = 'QUEUED'

        mock_dispatch.return_value = FakeResult()
        res = self.client.post(
            f'{self.base}/students/{self.answer.id}/notify/',
            {'veli_ids': [self.veli.id], 'include_student': True},
            format='json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body['success'])
        self.assertEqual(body['data']['sent'], 2)
        self.assertEqual(mock_dispatch.call_count, 2)
        first_kwargs = mock_dispatch.call_args_list[0].kwargs
        self.assertEqual(mock_dispatch.call_args_list[0].args[1], 'sinav.karne')
        self.assertTrue(first_kwargs['attachment'].filename.endswith('.pdf'))
        self.assertTrue(first_kwargs['attachment'].file_bytes.startswith(b'%PDF'))

    def test_bulk_notify_preview_lists_students(self):
        res = self.client.get(
            f'{self.base}/students/notify-bulk-preview/',
            {'answer_ids': str(self.answer.id)},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        self.assertEqual(data['sendable'], 1)
        self.assertEqual(data['students'][0]['veli_count'], 1)
        self.assertTrue(data['students'][0]['has_student'])
        self.assertEqual(data['veli_total'], 1)
        self.assertEqual(data['ogrenci_total'], 1)
        self.assertEqual(data['kisi_total'], 2)

    def test_bulk_notify_accepts_more_than_eighty_students(self):
        from apps.coaching.olcme_degerlendirme.views.karne_views import (
            MAX_BULK_KARNELER,
            _parse_answer_ids,
        )

        ids, err = _parse_answer_ids(list(range(1, 122)))
        self.assertIsNone(err)
        self.assertEqual(len(ids), 121)
        capped, err = _parse_answer_ids(list(range(1, 90)), limit=MAX_BULK_KARNELER)
        self.assertIsNone(capped)
        self.assertEqual(err.status_code, 400)

    @patch('apps.coaching.application.olcme_karne_notify.dispatch_event')
    def test_bulk_notify_send(self, mock_dispatch):
        class FakeResult:
            success = True
            errors = []
            message_status = 'QUEUED'
            message_id = '11111111-1111-1111-1111-111111111111'

        mock_dispatch.return_value = FakeResult()
        start = self.client.post(
            f'{self.base}/students/notify-bulk-start/',
            {'answer_ids': [self.answer.id], 'expected_recipients': 2},
            format='json',
            **self.headers,
        )
        self.assertEqual(start.status_code, 200)
        campaign_id = start.json()['data']['campaign_id']
        self.assertTrue(campaign_id)

        res = self.client.post(
            f'{self.base}/students/notify-bulk/',
            {
                'answer_ids': [self.answer.id],
                'include_veli': True,
                'include_student': True,
                'campaign_id': campaign_id,
                'expected_recipients': 2,
            },
            format='json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body['success'])
        self.assertEqual(body['data']['sent'], 2)
        self.assertEqual(body['data']['campaign_id'], campaign_id)
        self.assertEqual(
            body['data']['message_ids'],
            ['11111111-1111-1111-1111-111111111111'] * 2,
        )
        self.assertGreaterEqual(mock_dispatch.call_count, 2)

    def test_student_detail_includes_profil_foto(self):
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/detail/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertIn('profil_foto', data)
        self.assertIsNone(data['profil_foto'])
        self.assertEqual(data['session_date'], '2026-03-14')
        self.assertEqual(data['session_start_time'], '10:00')
        self.assertEqual(data['session_name'], '1. Oturum')
        self.assertEqual(data['kurum_ici_sira'], 1)

        from apps.coaching.application.olcme_karne_notify import _context
        from apps.communication.application.variable_resolver import resolve_variables

        ctx = _context(data)
        self.assertEqual(ctx['sinav_tarihi'], '14.03.2026')
        self.assertEqual(ctx['tarih'], '14.03.2026')
        self.assertEqual(ctx['sinav_adi'], 'DK TYT 2')
        self.assertEqual(ctx['baslama_saati'], '10:00')
        body = resolve_variables(
            'Değerli öğrencimiz, *{{sinav_tarihi}}* tarihinde yapılan *"{{sinav_ad}}"* '
            'sınav sonuç belgen ektedir.',
            ctx,
        )
        self.assertNotIn('{{sinav_tarihi}}', body)
        self.assertIn('14.03.2026', body)

    def test_student_detail_net_history_stops_at_current_exam(self):
        self.exam.exam_date = date(2026, 3, 14)
        self.exam.save(update_fields=['exam_date'])
        for name, day, net in (('Önceki TYT', date(2026, 2, 1), '15.00'), ('Sonraki TYT', date(2026, 4, 1), '30.00')):
            other = Exam.objects.create(
                name=name, exam_type='YKS_TYT', status=Exam.Status.RESULTS_UPLOADED,
                kurum=self.kurum, sube=self.sube, egitim_yili=self.egitim_yili, exam_date=day,
            )
            ExamSection.objects.create(exam=other, name='Türkçe', order=1, question_start=1, question_end=40)
            session = ExamSession.objects.create(
                exam=other, status=ExamSession.Status.COMPLETED, original_filename='x.dat',
            )
            StudentAnswer.objects.create(
                session=session, student=self.ogrenci, raw_student_id='1001',
                raw_student_name='Hamza Küçükyıldız', total_net=Decimal(net),
            )

        res = self.client.get(f'{self.base}/students/{self.answer.id}/detail/', **self.headers)
        self.assertEqual(res.status_code, 200)
        history = res.json()['net_history']
        self.assertEqual([h['exam_name'] for h in history], ['Önceki TYT', 'DK TYT 2'])
        self.assertEqual([h['toplam_net'] for h in history], [15.0, 18.0])
        self.assertTrue(history[-1]['is_current'])

        insights = res.json()['karne_insights']
        self.assertTrue(insights['comment'][0].startswith('Hamza'))
        self.assertIn('3,00 net arttı', ' '.join(insights['comment']))
        self.assertEqual(insights['hidden_section_ids'], [])
        self.assertIn('items', insights['focus'])

    def test_karne_uses_matching_session_datetime(self):
        other = ExamSection.objects.create(
            exam=self.exam, name='Matematik', order=2, question_start=41, question_end=80,
        )
        later = ExamSessionModel.objects.create(
            exam=self.exam,
            name='2. Oturum',
            order=1,
            session_date=date(2026, 3, 15),
            start_time=time(14, 30),
        )
        later.sections.add(other)
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/detail/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['session_date'], '2026-03-14')
        self.assertEqual(data['session_start_time'], '10:00')

    def test_karne_uses_student_own_session_date(self):
        later = ExamSessionModel.objects.create(
            exam=self.exam,
            name='Hafta sonu',
            order=1,
            session_date=date(2026, 3, 21),
            start_time=time(11, 30),
            end_time=time(13, 0),
        )
        later.sections.add(self.section)
        ExamParticipant.objects.create(
            exam=self.exam,
            student=self.ogrenci,
            exam_session=later,
        )
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/detail/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['session_date'], '2026-03-21')
        self.assertEqual(data['session_start_time'], '11:30')
        self.assertEqual(data['session_name'], 'Hafta sonu')

    def test_karne_pdf_with_student_photo(self):
        from PIL import Image

        buf = io.BytesIO()
        Image.new('RGB', (80, 100), (2, 98, 167)).save(buf, format='PNG')
        self.ogrenci.profil_foto.save(
            'karne-foto.png',
            SimpleUploadedFile('karne-foto.png', buf.getvalue(), content_type='image/png'),
            save=True,
        )
        res = self.client.get(
            f'{self.base}/students/{self.answer.id}/karne-pdf/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.content.startswith(b'%PDF'))
        self.assertGreater(len(res.content), 1500)
        detail = self.client.get(
            f'{self.base}/students/{self.answer.id}/detail/',
            **self.headers,
        ).json()
        self.assertTrue(detail['profil_foto'])
        self.assertIn('ogrenci/profil', detail['profil_foto'])


class KarneTopicBlockUsesOutcomeTextTest(TestCase):
    """Karnedeki satır adı kazanım metni olmalı, kod veya konu başlığı değil."""

    def test_linked_outcome_uses_curriculum_text(self):
        from apps.coaching.olcme_degerlendirme.models.answer_key import AnswerKey, AnswerKeyItem
        from apps.coaching.olcme_degerlendirme.models.curriculum import Outcome, Subject, Topic
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _build_topic_blocks

        exam = Exam.objects.create(name='Karne Excel', exam_type='YKS_TYT')
        section = ExamSection.objects.create(
            exam=exam, name='Matematik', order=1, question_start=61, question_end=62,
        )
        subject = Subject.objects.create(code='MAT', name='Matematik')
        topic = Topic.objects.create(
            subject=subject, name='SHG21 · SAYILAR', order=1,
        )
        outcome = Outcome.objects.create(
            topic=topic, code='21.1.2', text='Temel Kavramlar ve Sayı Kümeleri',
        )
        ak = AnswerKey.objects.create(exam=exam, booklet='')
        AnswerKeyItem.objects.create(
            answer_key=ak, section=section, question_number=61,
            correct_answer='A', outcome=outcome,
            imported_outcome_text='21.1.2',
        )
        AnswerKeyItem.objects.create(
            answer_key=ak, section=section, question_number=62,
            correct_answer='B', outcome=outcome,
            imported_outcome_text='21.1.2.',
        )

        blocks = _build_topic_blocks(exam, {
            '61': {'result': 'correct'},
            '62': {'result': 'wrong'},
        }, '')
        rows = [row for block in blocks for table in block['tables'] for row in table['rows']]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['name'], 'Temel Kavramlar ve Sayı Kümeleri')
        self.assertEqual(rows[0]['soru'], 2)
        self.assertEqual(rows[0]['dogru'], 1)
        self.assertEqual(rows[0]['yanlis'], 1)
        self.assertNotIn('21.1.2', rows[0]['name'])
        self.assertNotIn('SHG21 · SAYILAR', rows[0]['name'])

    def test_unmatched_code_resolves_to_curriculum_text(self):
        from apps.coaching.olcme_degerlendirme.models.answer_key import AnswerKey, AnswerKeyItem
        from apps.coaching.olcme_degerlendirme.models.curriculum import Outcome, Subject, Topic
        from apps.coaching.olcme_degerlendirme.models.exam import ExamSection
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _build_topic_blocks

        exam = Exam.objects.create(name='Karne B Kitapçık', exam_type='YKS_TYT')
        parent = ExamSection.objects.create(
            exam=exam, name='Sosyal Bilimler', order=1,
            question_start=41, question_end=60, is_sub_section=False,
        )
        subject = Subject.objects.create(code='COG', name='Coğrafya')
        cografya = ExamSection.objects.create(
            exam=exam, name='Coğrafya', order=1,
            question_start=46, question_end=50, is_sub_section=True,
            parent_section=parent, subject=subject,
        )
        topic = Topic.objects.create(subject=subject, name='9. sınıf · HARİTA', order=1)
        Outcome.objects.create(
            topic=topic, code='9.1.1.4', text='Harita bilgilerini kullanır.',
        )
        ak = AnswerKey.objects.create(exam=exam, booklet='A', is_primary=True)
        item = AnswerKeyItem.objects.create(
            answer_key=ak, section=cografya, question_number=46,
            correct_answer='D', b_question_number=7,
            imported_outcome_text='9.1.1.4',
        )
        self.assertEqual(item.booklet_b_global(), 47)

        AnswerKey.objects.create(exam=exam, booklet='B', is_primary=False)
        blocks = _build_topic_blocks(exam, {
            '47': {'result': 'correct'},
            '46': {'result': 'wrong'},
        }, 'B')
        rows = [row for block in blocks for table in block['tables'] for row in table['rows']]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['name'], 'Harita bilgilerini kullanır.')
        self.assertEqual(rows[0]['dogru'], 1)
        self.assertEqual(rows[0]['yanlis'], 0)

    def test_heading_code_uses_topic_title_not_child_outcome(self):
        from apps.coaching.olcme_degerlendirme.models.answer_key import AnswerKey, AnswerKeyItem
        from apps.coaching.olcme_degerlendirme.models.curriculum import Outcome, Subject, Topic
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _build_topic_blocks

        exam = Exam.objects.create(name='Karne Başlık', exam_type='YKS_TYT')
        subject = Subject.objects.create(code='MAT2', name='Matematik')
        section = ExamSection.objects.create(
            exam=exam, name='Matematik', order=1, question_start=1, question_end=2,
            subject=subject,
        )
        topic = Topic.objects.create(
            subject=subject, code='21.10', name='SHG21 · FONKSİYONLAR', order=1,
        )
        Outcome.objects.create(topic=topic, code='21.10.2', text='Fonksiyon grafiği')
        ak = AnswerKey.objects.create(exam=exam, booklet='')
        AnswerKeyItem.objects.create(
            answer_key=ak, section=section, question_number=1,
            correct_answer='A', imported_outcome_text='21.10',
        )

        blocks = _build_topic_blocks(exam, {'1': {'result': 'correct'}}, '')
        rows = [row for block in blocks for table in block['tables'] for row in table['rows']]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['name'], 'FONKSİYONLAR')
        self.assertNotIn('21.10.2', rows[0]['name'])
        self.assertNotIn('Fonksiyon grafiği', rows[0]['name'])

    def test_heading_code_stays_on_section_subject(self):
        """21.10 Türkçe'de AD SOYLU; DKAB'daki İslam düşüncesi karneye sızmamalı."""
        from apps.coaching.olcme_degerlendirme.models.answer_key import AnswerKey, AnswerKeyItem
        from apps.coaching.olcme_degerlendirme.models.curriculum import Subject, Topic
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _build_topic_blocks

        exam = Exam.objects.create(name='Karne Ders Sızıntısı', exam_type='YKS_TYT')
        turkce = Subject.objects.create(code='TURKCE', name='Türkçe')
        dkab = Subject.objects.create(code='DKAB', name='Din Kültürü ve Ahlak Bilgisi')
        Topic.objects.create(
            subject=turkce, code='21.10', name='SHG21 · AD SOYLU SÖZCÜKLER', order=1,
        )
        Topic.objects.create(
            subject=dkab, code='21.10',
            name='SHG21 · İSLAM DÜŞÜNCESİNDE İTİKADİ, SİYASİ VE FIKHİ YORUMLAR',
            order=2,
        )
        section = ExamSection.objects.create(
            exam=exam, name='Türkçe', order=1, question_start=1, question_end=2,
            subject=turkce,
        )
        ak = AnswerKey.objects.create(exam=exam, booklet='')
        AnswerKeyItem.objects.create(
            answer_key=ak, section=section, question_number=1,
            correct_answer='A', imported_outcome_text='21.10',
        )
        AnswerKeyItem.objects.create(
            answer_key=ak, section=section, question_number=2,
            correct_answer='B', imported_outcome_text='21.10',
        )

        blocks = _build_topic_blocks(exam, {
            '1': {'result': 'correct'},
            '2': {'result': 'wrong'},
        }, '')
        rows = [row for block in blocks for table in block['tables'] for row in table['rows']]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['name'], 'AD SOYLU SÖZCÜKLER')
        self.assertEqual(rows[0]['soru'], 2)
        self.assertNotIn('İSLAM', rows[0]['name'])
        self.assertNotIn('İTİKADİ', rows[0]['name'])


class AlanNetInclusionTest(SimpleTestCase):
    def test_sayisal_sosyal_puana_dahil_degil(self):
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _mark_alan_inclusion

        rows = [
            {'section_id': 1, 'section_name': 'Matematik', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt'},
            {'section_id': 2, 'section_name': 'Fizik', 'is_sub_section': True, 'parent_id': 8, 'source': 'ayt'},
            {'section_id': 8, 'section_name': 'Fen Bilimleri', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt'},
            {'section_id': 3, 'section_name': 'Tarih-1', 'is_sub_section': True, 'parent_id': 9, 'source': 'ayt'},
            {'section_id': 9, 'section_name': 'Sosyal Bilimler-1', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt'},
            {'section_id': 4, 'section_name': 'Türkçe', 'is_sub_section': False, 'parent_id': None, 'source': 'tyt'},
        ]
        _mark_alan_inclusion(rows, 'YKS_AYT', 'SAYISAL')
        included = {row['section_name']: row['alana_dahil'] for row in rows}
        self.assertTrue(included['Matematik'])
        self.assertTrue(included['Fizik'])
        self.assertTrue(included['Fen Bilimleri'])
        self.assertFalse(included['Tarih-1'])
        self.assertFalse(included['Sosyal Bilimler-1'])
        self.assertTrue(included['Türkçe'])

    def test_sayisal_alan_soru_sayisi_seksen(self):
        from apps.coaching.olcme_degerlendirme.views.analysis_views import (
            _mark_alan_inclusion,
            student_alan_question_count,
        )

        rows = [
            {'section_id': 1, 'section_name': 'TDE-Sosyal Bilimler-1', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt', 'question_count': 40},
            {'section_id': 2, 'section_name': 'Türk Dili ve Edebiyatı', 'is_sub_section': True, 'parent_id': 1, 'source': 'ayt', 'question_count': 24},
            {'section_id': 3, 'section_name': 'Tarih-1', 'is_sub_section': True, 'parent_id': 1, 'source': 'ayt', 'question_count': 10},
            {'section_id': 4, 'section_name': 'Coğrafya-1', 'is_sub_section': True, 'parent_id': 1, 'source': 'ayt', 'question_count': 6},
            {'section_id': 5, 'section_name': 'Matematik', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt', 'question_count': 40},
            {'section_id': 6, 'section_name': 'Matematik', 'is_sub_section': True, 'parent_id': 5, 'source': 'ayt', 'question_count': 30},
            {'section_id': 7, 'section_name': 'Geometri', 'is_sub_section': True, 'parent_id': 5, 'source': 'ayt', 'question_count': 10},
            {'section_id': 8, 'section_name': 'Fen Bilimleri', 'is_sub_section': False, 'parent_id': None, 'source': 'ayt', 'question_count': 40},
            {'section_id': 9, 'section_name': 'Fizik', 'is_sub_section': True, 'parent_id': 8, 'source': 'ayt', 'question_count': 14},
            {'section_id': 10, 'section_name': 'Kimya', 'is_sub_section': True, 'parent_id': 8, 'source': 'ayt', 'question_count': 13},
            {'section_id': 11, 'section_name': 'Biyoloji', 'is_sub_section': True, 'parent_id': 8, 'source': 'ayt', 'question_count': 13},
            {'section_id': 12, 'section_name': 'Türkçe', 'is_sub_section': False, 'parent_id': None, 'source': 'tyt', 'question_count': 40},
        ]
        _mark_alan_inclusion(rows, 'YKS_AYT', 'SAYISAL')
        self.assertEqual(student_alan_question_count(rows), 80)

    def test_karne_pdf_say_netini_ayirir(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        pdf = render_karne_pdf({
            'exam_name': 'AYT Deneme',
            'exam_type': 'YKS_AYT',
            'student_name': 'Sayısal Öğrenci',
            'sube_ad': 'Merkez',
            'kurum_ad': '3K',
            'toplam_net': 80,
            'alan_net': 55,
            'net_etiket': 'SAY NET',
            'puan': 410,
            'puan_turleri': {
                'SAY': {'puan': 410, 'ayt_net': 55, 'kurum_ici_sira': 3, 'sinif_ici_sira': 1, 'tahmini_siralama': 12000},
                'EA': {'puan': 380, 'ayt_net': 40, 'kurum_ici_sira': 8, 'sinif_ici_sira': 2, 'tahmini_siralama': 20000},
                'SOZ': {'puan': 300, 'ayt_net': 25, 'kurum_ici_sira': 15, 'sinif_ici_sira': 4, 'tahmini_siralama': 40000},
            },
            'section_details': [
                {
                    'section_id': 1, 'section_name': 'Tarih-1', 'is_sub_section': True,
                    'parent_id': 9, 'source': 'ayt', 'alana_dahil': False,
                    'question_count': 10, 'correct': 8, 'wrong': 2, 'empty': 0, 'net': 7.5,
                    'verimlilik': 75, 'sinif_avg_net': 4, 'kurum_avg_net': 3,
                    'diff_sinif': 3.5, 'diff_kurum': 4.5,
                },
            ],
            'answer_grids': [],
            'topic_blocks': [],
        })
        self.assertTrue(pdf.startswith(b'%PDF'))
        self.assertGreater(len(pdf), 1500)


class KarnePdfLongTopicTableTest(TestCase):
    def test_long_imported_topic_table_fits_across_pages(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        rows = [
            {
                'name': f'{i}. kazanım metni & <uzun>',
                'soru': 1, 'dogru': 1, 'yanlis': 0, 'bos': 0, 'basari': 100,
            }
            for i in range(1, 81)
        ]
        pdf = render_karne_pdf({
            'exam_name': 'DK TYT',
            'student_name': 'Test Öğrenci',
            'sube_ad': 'Merkez',
            'kurum_ad': '3K',
            'toplam_net': 40,
            'topic_blocks': [
                {'heading': 'Türkçe', 'tables': [{'title': 'Türkçe', 'rows': rows}]},
                {'heading': 'Matematik', 'tables': [{'title': 'Matematik', 'rows': rows[:20]}]},
            ],
            'section_details': [],
            'answer_grids': [],
        })
        self.assertTrue(pdf.startswith(b'%PDF'))
        self.assertGreater(len(pdf), 1500)


class KarnePdfHeaderOverlapTest(TestCase):
    def test_long_exam_name_stays_below_logo(self):
        from reportlab.pdfgen import canvas as pdf_canvas

        from apps.coaching.application.olcme_karne_pdf import (
            _hero_brand_layout,
            _register_fonts,
            render_karne_pdf,
        )

        _, font_bold = _register_fonts()
        c = pdf_canvas.Canvas(io.BytesIO())
        layout = _hero_brand_layout(
            c, '3K KAMPÜS BRANŞLAR KARMASI TG AYT 2', font_bold,
        )
        self.assertGreaterEqual(layout['logo_y'], layout['exam_top'] + 5)
        self.assertLessEqual(len(layout['exam_lines']), 2)
        self.assertTrue(all(layout['exam_lines']))

        pdf = render_karne_pdf({
            'exam_name': '3K KAMPÜS BRANŞLAR KARMASI TG AYT 2',
            'student_name': 'Arda Yayla',
            'sube_ad': 'Merkez',
            'kurum_ad': '3K Kampüs',
            'toplam_net': 71.25,
            'topic_blocks': [],
            'section_details': [],
            'answer_grids': [],
        })
        self.assertTrue(pdf.startswith(b'%PDF'))


class KarnePdfAnswerGridTest(TestCase):
    def test_grid_headers_use_local_ders_sirasi(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        questions = [
            {
                'q': 100 + i, 'n': i, 'given': 'A', 'correct': 'B', 'result': 'wrong',
            }
            for i in range(1, 21)
        ]
        pdf = render_karne_pdf({
            'exam_name': 'TYT',
            'student_name': 'Test Öğrenci',
            'sube_ad': 'Merkez',
            'kurum_ad': '3K',
            'toplam_net': 10,
            'topic_blocks': [],
            'section_details': [],
            'answer_grids': [{
                'section_id': 1,
                'section_name': 'Fen Bilimleri',
                'questions': questions,
            }],
        })
        self.assertTrue(pdf.startswith(b'%PDF'))
        try:
            from pypdf import PdfReader
        except ImportError:
            from PyPDF2 import PdfReader
        text = ''.join(
            (page.extract_text() or '') for page in PdfReader(io.BytesIO(pdf)).pages
        )
        self.assertIn('Fen Bilimleri', text)
        self.assertNotIn('101', text)
        self.assertNotIn('120', text)


def _pdf_text(pdf: bytes) -> str:
    try:
        from pypdf import PdfReader
    except ImportError:
        from PyPDF2 import PdfReader
    return ''.join((page.extract_text() or '') for page in PdfReader(io.BytesIO(pdf)).pages)


class KarneOptionalSectionAndClassColumnsTest(SimpleTestCase):
    """Çözülmeyen seçmeli Felsefe karneye girmez; sınıfı olmayanda sınıf sütunları çıkar."""

    def _sections(self):
        return [
            {'section_id': 1, 'section_name': 'Sosyal Bilimler', 'is_sub_section': False,
             'question_count': 20, 'correct': 14, 'wrong': 6, 'empty': 0, 'net': 12.5,
             'kurum_avg_net': 10.41, 'diff_kurum': 2.1, 'verimlilik': 62},
            {'section_id': 2, 'section_name': 'Din Kültürü', 'is_sub_section': True, 'parent_id': 1,
             'question_count': 5, 'correct': 5, 'wrong': 0, 'empty': 0, 'net': 5,
             'kurum_avg_net': 3.63, 'diff_kurum': 1.4, 'verimlilik': 100},
            {'section_id': 3, 'section_name': 'Felsefe (Seçmeli)', 'is_sub_section': True, 'parent_id': 1,
             'question_count': 5, 'correct': 0, 'wrong': 0, 'empty': 5, 'net': 0,
             'kurum_avg_net': 0, 'diff_kurum': 0, 'verimlilik': 0},
        ]

    def test_unattempted_optional_not_counted_in_question_total(self):
        from apps.coaching.olcme_degerlendirme.views.analysis_views import (
            is_unattempted_optional_section,
            student_alan_question_count,
        )

        rows = self._sections()
        self.assertTrue(is_unattempted_optional_section(rows[2]))
        self.assertFalse(is_unattempted_optional_section({**rows[2], 'correct': 1}))
        self.assertEqual(student_alan_question_count(rows), 5)

    @override_settings(OLCME_KARNE_HTML=False)
    def test_pdf_hides_unattempted_optional_and_class_columns(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        pdf = render_karne_pdf({
            'exam_name': 'TYT',
            'student_name': 'Test Öğrenci',
            'toplam_net': 12.5,
            'has_class': False,
            'topic_blocks': [],
            'section_details': self._sections(),
            'answer_grids': [{
                'section_id': 3,
                'section_name': 'Felsefe (Seçmeli)',
                'questions': [{'n': i, 'given': '', 'correct': 'A', 'result': 'empty'} for i in range(1, 6)],
            }],
        })
        text = _pdf_text(pdf)
        self.assertIn('Din Kültürü', text)
        self.assertNotIn('Seçmeli', text)
        self.assertNotIn('Sınıf Ort.', text)
        self.assertNotIn('Sınıf Sırası', text)
        self.assertIn('Kurum Farkı', text)


class StrongWeakUsesSuccessRateTest(SimpleTestCase):
    def test_short_test_with_full_score_beats_long_test_with_more_net(self):
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _pick_strong_weak_areas

        def sec(sid, name, net, count):
            return {'section_id': sid, 'section_name': name, 'net': net, 'question_count': count,
                    'correct': count, 'wrong': 0, 'is_sub_section': False}

        strong, weak = _pick_strong_weak_areas([
            sec(1, 'Türkçe', 33.75, 40),
            sec(2, 'Matematik', 18.75, 30),
            sec(3, 'Din Kültürü', 5, 5),
            sec(4, 'Kimya', 5.75, 7),
            sec(5, 'Coğrafya', 2.5, 5),
            sec(6, 'Felsefe', 1.25, 5),
        ], 'YKS_TYT', 'SAYISAL')
        self.assertEqual([r['section_name'] for r in strong], ['Din Kültürü', 'Türkçe'])
        self.assertEqual([r['section_name'] for r in weak], ['Felsefe', 'Coğrafya'])

    def test_rounded_nets_with_same_shown_rate_are_all_strong(self):
        from apps.coaching.olcme_degerlendirme.views.analysis_views import _pick_strong_weak_areas

        def sec(sid, name, net, count):
            return {'section_id': sid, 'section_name': name, 'net': net, 'question_count': count,
                    'correct': count, 'wrong': 0, 'is_sub_section': False}

        strong, weak = _pick_strong_weak_areas([
            sec(1, 'Türkçe', 10.67, 20),
            sec(2, 'İnkılap Tarihi', 4.67, 10),
            sec(3, 'Din Kültürü', 8.67, 10),
            sec(4, 'Yabancı Dil', 8.67, 10),
            sec(5, 'Matematik', 3.0, 20),
            sec(6, 'Fen Bilimleri', 17.33, 20),
        ], 'LGS', None)
        self.assertEqual(
            [r['section_name'] for r in strong], ['Fen Bilimleri', 'Din Kültürü', 'Yabancı Dil'],
        )
        self.assertEqual([r['section_name'] for r in weak], ['Matematik', 'İnkılap Tarihi'])


class KarneSummaryVisualsTest(SimpleTestCase):
    """Özet grafikleri, değerlendirme, gelişim ve tekrar edilecek sorular."""

    def _payload(self, **extra):
        sections = []
        for sid, name, count, correct, wrong, net, kurum in (
            (1, 'Türkçe', 10, 8, 1, 7.75, 5.0),
            (2, 'Matematik', 10, 5, 2, 4.5, 4.0),
            (3, 'Fen Bilimleri', 10, 3, 3, 2.25, 3.0),
        ):
            sections.append({
                'section_id': sid, 'section_name': name, 'is_sub_section': False,
                'question_count': count, 'correct': correct, 'wrong': wrong,
                'empty': count - correct - wrong, 'net': net, 'kurum_avg_net': kurum,
                'diff_kurum': round(net - kurum, 2), 'verimlilik': net / count * 100,
            })
        data = {
            'exam_name': 'Deneme 3',
            'exam_type': 'YKS_TYT',
            'student_name': 'Ali Veli',
            'toplam_net': 14.5,
            'kurum_avg_net': 12.0,
            'total_correct': 16,
            'total_wrong': 6,
            'total_questions': 30,
            'kurum_ici_sira': 4,
            'toplam_ogrenci': 50,
            'has_class': False,
            'section_details': sections,
            'strong_areas': [{'name': 'Türkçe', 'net': 7.75, 'basari': 78, 'diff_kurum': 2.75}],
            'weak_areas': [{'name': 'Fen Bilimleri', 'net': 2.25, 'basari': 22, 'diff_kurum': -0.75}],
            'net_history': [
                {'exam_id': 1, 'exam_name': 'Deneme 1', 'exam_date': '2026-01-10', 'toplam_net': 10.0, 'is_current': False},
                {'exam_id': 2, 'exam_name': 'Deneme 2', 'exam_date': '2026-02-10', 'toplam_net': 12.0, 'is_current': False},
                {'exam_id': 3, 'exam_name': 'Deneme 3', 'exam_date': '2026-03-10', 'toplam_net': 14.5, 'is_current': True},
            ],
            'difficulty': {'bands': [
                {'key': 'kolay', 'soru': 10, 'dogru': 8, 'yanlis': 1, 'bos': 1},
                {'key': 'orta', 'soru': 10, 'dogru': 5, 'yanlis': 3, 'bos': 2},
                {'key': 'zor', 'soru': 8, 'dogru': 3, 'yanlis': 2, 'bos': 3},
            ]},
            'answer_grids': [{
                'section_id': 3, 'section_name': 'Fen Bilimleri',
                'questions': [
                    {'n': 1, 'given': 'A', 'correct': 'A', 'result': 'correct'},
                    {'n': 2, 'given': 'B', 'correct': 'C', 'result': 'wrong'},
                    {'n': 3, 'given': '', 'correct': 'D', 'result': 'empty'},
                    {'n': 4, 'given': 'A', 'correct': 'B', 'result': 'wrong'},
                    {'n': 5, 'given': 'C', 'correct': 'D', 'result': 'wrong'},
                ],
            }],
            'topic_blocks': [],
        }
        data.update(extra)
        return data

    def test_ranges_compacts_consecutive_numbers(self):
        from apps.coaching.application.olcme_karne_pdf import _ranges

        self.assertEqual(_ranges([7, 1, 2, 3, 9, 10]), '1–3, 7, 9–10')

    def test_comment_mentions_trend_priority_and_easy_misses(self):
        from apps.coaching.application.olcme_karne_pdf import _comment_lines

        text = ' '.join(_comment_lines(self._payload()))
        self.assertIn('kurumda 50 öğrenci arasında 4. sırada', text)
        self.assertIn('2,50 net arttı', text)
        self.assertIn('en yüksek', text)
        self.assertIn('Fen Bilimleri (%22)', text)
        self.assertIn('2 kolay soruyu', text)

    def test_comment_names_the_section_furthest_above_kurum(self):
        from apps.coaching.application.olcme_karne_pdf import _comment_lines

        # Türkçe güçlü derslerde de geçiyor; en büyük fark onda olduğu için cümle onu anmalı.
        payload = self._payload()
        payload['section_details'][0].update(diff_kurum=3.25)
        payload['section_details'][1].update(net=6.75, diff_kurum=2.75)
        text = ' '.join(_comment_lines(payload))
        self.assertIn('Kurum ortalamasını en çok geçtiği ders Türkçe: 3,25 net önde.', text)
        self.assertNotIn('Matematik: 2,75', text)

    @override_settings(OLCME_KARNE_HTML=False)
    def test_pdf_has_new_summary_blocks(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        text = _pdf_text(render_karne_pdf(self._payload()))
        for expected in (
            'BOŞ', 'Cevap Dağılımı', 'Derslere Göre Başarı', 'Değerlendirme',
            'Net Gelişimi', 'Tekrar Çözülecek Sorular', 'Yanlış: 2, 4–5', 'Boş: 3',
            '2 soru iptal edildiği',
        ):
            self.assertIn(expected, text)

    def test_single_exam_has_no_trend_chart(self):
        from apps.coaching.application.olcme_karne_pdf import render_karne_pdf

        payload = self._payload(net_history=self._payload()['net_history'][-1:])
        text = _pdf_text(render_karne_pdf(payload))
        self.assertNotIn('Net Gelişimi', text)
        self.assertIn('Değerlendirme', text)

    def test_topic_blocks_drive_focus_list(self):
        from apps.coaching.application.olcme_karne_pdf import _focus_items

        title, _note, items = _focus_items(self._payload(topic_blocks=[{
            'heading': 'Fen', 'tables': [{'title': 'Fizik', 'rows': [
                {'name': 'Kuvvet', 'soru': 2, 'dogru': 2, 'yanlis': 0, 'bos': 0, 'basari': 100},
                {'name': 'Enerji', 'soru': 2, 'dogru': 0, 'yanlis': 2, 'bos': 0, 'basari': 0},
            ]}],
        }]))
        self.assertEqual(title, 'Çalışılacak Konular')
        self.assertEqual([name for name, _ in items], ['Enerji'])
