"""
Ölçme & Değerlendirme modülü uçtan uca denetiminde bulunan hataların testleri.

Kapsam:
  - Cevap anahtarı toplu içe aktarma artık üzerine yazmıyor (kazanım kaybı yok)
  - Yazma uçları `olcme.write` izni olmadan 403 dönüyor
  - `AnswerKey.primary_for` B kitapçığını asla ana anahtar seçmiyor
  - Eşleştirme şablonları kurum bazında izole
  - Sınav kopyalama bandı/oturum yapısını taşıyor
  - Yayın tarihi sırası doğrulanıyor
  - Bozuk oturum tarihi create isteğini düşürmüyor
"""
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    AnswerKey, AnswerKeyItem, Exam, ExamSection, ExamSession, ExamSessionModel,
    MappingTemplate, StudentAnswer, StudentSectionScore,
)
from apps.coaching.olcme_degerlendirme.services.exam_roster import create_exam_sessions
from apps.coaching.tests.olcme_helpers import grant_olcme_write
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube

User = get_user_model()

EXAMS_URL = '/api/coaching/olcme-degerlendirme/exams/'
TEMPLATES_URL = '/api/coaching/olcme-degerlendirme/exams/mapping-templates/'


class OlcmeModulFixture(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Denetim Kurum', kod='DEN')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='DEN-M')
        self.egitim_yili = EgitimYili.objects.create(
            baslangic_yil=2025, bitis_yil=2026, aktif_mi=True,
        )
        self.user = User.objects.create_user(username='denetim', password='test')
        grant_olcme_write(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)

        self.exam = Exam.objects.create(
            name='Denetim Denemesi', exam_type='DENEME',
            kurum=self.kurum, sube=self.sube, egitim_yili=self.egitim_yili,
        )
        self.section = ExamSection.objects.create(
            exam=self.exam, name='Türkçe', order=0,
            question_start=1, question_end=10,
        )

    @property
    def headers(self):
        return {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.egitim_yili.id),
        }


class AnswerKeyBulkImportTest(OlcmeModulFixture):
    """`bulk_import` eskiden tüm satırları silip yeniden yazıyordu."""

    def _bulk(self, items):
        return self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {'booklet': 'A', 'items': items},
            format='json', **self.headers,
        )

    def test_explicit_b_answers_are_stored_separately(self):
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [
                    {'question_number': n, 'correct_answer': 'A'}
                    for n in range(1, 11)
                ],
                'b_items': [
                    {'question_number': n, 'correct_answer': 'B'}
                    for n in range(1, 11)
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        b_key = AnswerKey.objects.get(exam=self.exam, booklet='B')
        self.assertFalse(b_key.is_primary)
        self.assertEqual(
            list(b_key.items.order_by('question_number').values_list('correct_answer', flat=True)),
            ['B'] * 10,
        )
        again = self._bulk([{'question_number': 1, 'correct_answer': 'C'}])
        self.assertEqual(again.status_code, 200, again.content[:400])
        self.assertTrue(AnswerKey.objects.filter(exam=self.exam, booklet='B').exists())

    def test_c_and_d_answers_are_stored_as_their_own_keys(self):
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [{'question_number': n, 'correct_answer': 'A'} for n in range(1, 11)],
                'c_items': [{'question_number': n, 'correct_answer': 'C'} for n in range(1, 11)],
                'd_items': [{'question_number': n, 'correct_answer': 'D'} for n in range(1, 11)],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        for letter in ('C', 'D'):
            key = AnswerKey.objects.get(exam=self.exam, booklet=letter)
            self.assertFalse(key.is_primary)
            self.assertEqual(
                list(key.items.order_by('question_number').values_list('correct_answer', flat=True)),
                [letter] * 10,
            )

    def test_c_and_d_can_be_cleared_without_resetting_all_keys(self):
        first = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [{'question_number': n, 'correct_answer': 'A'} for n in range(1, 11)],
                'c_items': [{'question_number': n, 'correct_answer': 'C'} for n in range(1, 11)],
                'd_items': [{'question_number': n, 'correct_answer': 'D'} for n in range(1, 11)],
            },
            format='json', **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content[:400])
        clear_c = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [{'question_number': n, 'correct_answer': 'A'} for n in range(1, 11)],
                'c_items': [],
            },
            format='json', **self.headers,
        )
        self.assertEqual(clear_c.status_code, 200, clear_c.content[:400])
        self.assertFalse(AnswerKey.objects.filter(exam=self.exam, booklet='C').exists())
        self.assertTrue(AnswerKey.objects.filter(exam=self.exam, booklet='D').exists())

    def test_editing_a_does_not_rewrite_existing_b_answers(self):
        first = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [
                    {'question_number': n, 'correct_answer': 'E', 'b_question_number': n}
                    for n in range(1, 11)
                ],
                'b_items': [
                    {'question_number': n, 'correct_answer': 'C'}
                    for n in range(1, 11)
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content[:400])
        again = self._bulk([
            {
                'question_number': n,
                'correct_answer': 'B' if n == 1 else 'E',
                'b_question_number': n,
            }
            for n in range(1, 11)
        ])
        self.assertEqual(again.status_code, 200, again.content[:400])
        b_key = AnswerKey.objects.get(exam=self.exam, booklet='B')
        self.assertEqual(
            list(b_key.items.order_by('question_number').values_list('correct_answer', flat=True)),
            ['C'] * 10,
        )

        primary = AnswerKey.primary_for(self.exam)
        item = primary.items.get(question_number=1)
        res = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/{primary.id}/update-item/',
            {'item_id': item.id, 'correct_answer': 'A'},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:300])
        self.assertEqual(
            list(b_key.items.order_by('question_number').values_list('correct_answer', flat=True)),
            ['C'] * 10,
        )

    def test_b_key_derives_question_match_inside_parent_test(self):
        parent = ExamSection.objects.create(
            exam=self.exam, name='Temel Matematik', order=1,
            question_start=11, question_end=14,
        )
        ExamSection.objects.create(
            exam=self.exam, name='Matematik', order=2,
            question_start=11, question_end=12,
            is_sub_section=True, parent_section=parent,
        )
        ExamSection.objects.create(
            exam=self.exam, name='Geometri', order=3,
            question_start=13, question_end=14,
            is_sub_section=True, parent_section=parent,
        )
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [
                    {'question_number': 11, 'correct_answer': 'A'},
                    {'question_number': 12, 'correct_answer': 'A'},
                    {'question_number': 13, 'correct_answer': 'B'},
                    {'question_number': 14, 'correct_answer': 'B'},
                ],
                'b_items': [
                    {'question_number': 11, 'correct_answer': 'B'},
                    {'question_number': 12, 'correct_answer': 'A'},
                    {'question_number': 13, 'correct_answer': 'A'},
                    {'question_number': 14, 'correct_answer': 'B'},
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        primary = AnswerKey.primary_for(self.exam)
        b_key = AnswerKey.objects.get(exam=self.exam, booklet='B')
        b_letters = {
            item.question_number: item.correct_answer
            for item in b_key.items.all()
        }
        matched = list(
            primary.items.filter(question_number__gte=11).order_by('question_number')
        )
        self.assertEqual(len(matched), 4)
        self.assertTrue(all(item.b_question_number for item in matched))
        for item in matched:
            b_no = item.booklet_b_global()
            self.assertEqual(b_letters[b_no], item.correct_answer)
        # Aynı harf aynı numaradaysa yerinde kalır; kayanlar çapraz bağlanır.
        by_q = {item.question_number: item.booklet_b_global() for item in matched}
        self.assertEqual(by_q[14], 14)
        self.assertEqual({by_q[11], by_q[12]}, {12, 13})

    def test_explicit_b_question_number_is_kept(self):
        res = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [
                    {'question_number': n, 'correct_answer': 'A', 'b_question_number': 11 - n}
                    for n in range(1, 11)
                ],
                'b_items': [
                    {'question_number': n, 'correct_answer': 'B'}
                    for n in range(1, 11)
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content[:400])
        primary = AnswerKey.primary_for(self.exam)
        stored = dict(primary.items.values_list('question_number', 'b_question_number'))
        self.assertEqual(stored[1], 10)
        self.assertEqual(stored[10], 1)

    def test_rebuild_b_from_mapping_overwrites_existing_b_answers(self):
        first = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [
                    {'question_number': 1, 'correct_answer': 'A', 'b_question_number': 3},
                    {'question_number': 2, 'correct_answer': 'B', 'b_question_number': 1},
                    {'question_number': 3, 'correct_answer': 'C', 'b_question_number': 2},
                ],
                'b_items': [
                    {'question_number': 1, 'correct_answer': 'E'},
                    {'question_number': 2, 'correct_answer': 'E'},
                    {'question_number': 3, 'correct_answer': 'E'},
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content[:400])

        rebuilt = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'rebuild_b_from_mapping': True,
                'items': [
                    {'question_number': 1, 'correct_answer': 'A', 'b_question_number': 3},
                    {'question_number': 2, 'correct_answer': 'B', 'b_question_number': 1},
                    {'question_number': 3, 'correct_answer': 'C', 'b_question_number': 2},
                ],
            },
            format='json', **self.headers,
        )
        self.assertEqual(rebuilt.status_code, 200, rebuilt.content[:400])
        b_key = AnswerKey.objects.get(exam=self.exam, booklet='B')
        self.assertEqual(
            dict(b_key.items.values_list('question_number', 'correct_answer')),
            {1: 'B', 2: 'C', 3: 'A'},
        )

    def test_empty_b_items_deletes_b_key_and_destroy_syncs_status(self):
        first = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [{'question_number': 1, 'correct_answer': 'A'}],
                'b_items': [{'question_number': 1, 'correct_answer': 'B'}],
            },
            format='json', **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content[:400])
        self.exam.refresh_from_db()
        self.assertEqual(self.exam.status, 'ANSWER_KEY_READY')
        self.assertTrue(AnswerKey.objects.filter(exam=self.exam, booklet='B').exists())

        cleared_b = self.client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {
                'booklet': 'A',
                'items': [{'question_number': 1, 'correct_answer': 'A'}],
                'b_items': [],
            },
            format='json', **self.headers,
        )
        self.assertEqual(cleared_b.status_code, 200, cleared_b.content[:400])
        self.assertFalse(AnswerKey.objects.filter(exam=self.exam, booklet='B').exists())

        a_key = AnswerKey.objects.get(exam=self.exam, booklet='A')
        deleted = self.client.delete(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/{a_key.id}/',
            **self.headers,
        )
        self.assertEqual(deleted.status_code, 204, deleted.content[:400])
        self.exam.refresh_from_db()
        self.assertEqual(self.exam.status, 'DRAFT')

    def test_b_booklet_scores_with_b_key_not_the_position_map(self):
        from apps.coaching.olcme_degerlendirme.views.result_views import _score_answers

        correct_a = {
            n: {'answer': 'A', 'is_cancelled': False, 'section_id': self.section.id}
            for n in range(1, 11)
        }
        correct_b = {
            n: {'answer': 'B', 'is_cancelled': False, 'section_id': self.section.id}
            for n in range(1, 11)
        }
        identity = {n: n for n in range(1, 11)}
        _, comparison, _, totals = _score_answers(
            'B' * 10, 12, 'B',
            correct_a, identity, correct_b,
            [self.section], 4, [],
        )
        self.assertEqual(totals[0], 10)
        self.assertEqual(comparison['1']['correct'], 'B')
        self.assertEqual(comparison['1']['result'], 'correct')

    def test_partial_save_keeps_outcome_only_rows(self):
        first = self._bulk([
            {'question_number': 1, 'correct_answer': 'A'},
            {'question_number': 2, 'correct_answer': '', 'imported_outcome_text': '10.1.1.2 Kazanım'},
        ])
        self.assertEqual(first.status_code, 200, first.content[:400])

        key = AnswerKey.primary_for(self.exam)
        self.assertIsNotNone(key)
        self.assertEqual(key.items.count(), 2)

        # 2. soru bu sefer gönderilmiyor: kazanım taşıdığı için silinmemeli.
        second = self._bulk([{'question_number': 1, 'correct_answer': 'B'}])
        self.assertEqual(second.status_code, 200, second.content[:400])

        key.refresh_from_db()
        kept = key.items.get(question_number=2)
        self.assertEqual(kept.imported_outcome_text, '10.1.1.2 Kazanım')
        self.assertEqual(key.items.get(question_number=1).correct_answer, 'B')

    def test_empty_rows_are_pruned(self):
        self._bulk([
            {'question_number': 1, 'correct_answer': 'A'},
            {'question_number': 2, 'correct_answer': 'C'},
        ])
        self._bulk([{'question_number': 1, 'correct_answer': 'A'}])

        key = AnswerKey.primary_for(self.exam)
        self.assertEqual(
            list(key.items.values_list('question_number', flat=True)), [1],
        )

    def test_cancelling_a_question_rescores_uploaded_answers(self):
        """İptal kaydı, yüklenmiş DAT netini kendiliğinden yenilemeli."""
        first = self._bulk([
            {'question_number': q, 'correct_answer': 'A'}
            for q in range(1, 11)
        ])
        self.assertEqual(first.status_code, 200, first.content[:400])

        session = ExamSession.objects.create(exam=self.exam, status='COMPLETED')
        # 2. soru yanlış; diğerleri doğru. İptal sonrası doğru 10 olmalı.
        answers = {str(q): 'A' for q in range(1, 11)}
        answers['2'] = 'C'
        sa = StudentAnswer.objects.create(
            session=session, raw_student_id='1', booklet='A',
            answers=answers, total_correct=9, total_wrong=1, total_net=9,
        )
        StudentSectionScore.objects.create(
            student_answer=sa, section=self.section,
            correct=9, wrong=1, empty=0, net=9,
        )

        second = self._bulk([
            {
                'question_number': 2,
                'correct_answer': 'INVALID',
                'is_cancelled': True,
            },
            *[
                {'question_number': q, 'correct_answer': 'A'}
                for q in range(1, 11) if q != 2
            ],
        ])
        self.assertEqual(second.status_code, 200, second.content[:400])
        self.assertEqual(second.json()['rescored'], 1)

        sa.refresh_from_db()
        score = sa.section_scores.get(section=self.section)
        self.assertEqual(score.correct, 10)
        self.assertEqual(score.wrong, 0)
        self.assertEqual(sa.total_correct, 10)
        self.assertEqual(sa.comparison['2']['result'], 'cancelled')


class AnswerKeyWritePermissionTest(OlcmeModulFixture):
    def test_bulk_import_requires_olcme_write(self):
        reader = User.objects.create_user(username='okur', password='test')
        client = APIClient()
        client.force_authenticate(user=reader)
        res = client.post(
            f'{EXAMS_URL}{self.exam.id}/answer-keys/bulk-import/',
            {'booklet': 'A', 'items': [{'question_number': 1, 'correct_answer': 'A'}]},
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 403, res.content[:300])


class PrimaryAnswerKeySelectionTest(OlcmeModulFixture):
    """B kitapçığı ana anahtar seçilirse net hesabı tamamen kayıyordu."""

    def test_b_booklet_is_never_primary_when_a_exists(self):
        a_key = AnswerKey.objects.create(exam=self.exam, booklet='A', is_primary=True)
        AnswerKey.objects.create(exam=self.exam, booklet='B', is_primary=False)
        self.assertEqual(AnswerKey.primary_for(self.exam), a_key)

    def test_b_booklet_not_chosen_even_with_more_items(self):
        a_key = AnswerKey.objects.create(exam=self.exam, booklet='A', is_primary=True)
        b_key = AnswerKey.objects.create(exam=self.exam, booklet='B')
        AnswerKeyItem.objects.create(
            answer_key=a_key, section=self.section,
            question_number=1, correct_answer='A',
        )
        for q in range(1, 6):
            AnswerKeyItem.objects.create(
                answer_key=b_key, section=self.section,
                question_number=q, correct_answer='B',
            )
        self.assertEqual(AnswerKey.primary_for(self.exam), a_key)

    def test_falls_back_to_b_when_only_b_exists(self):
        b_key = AnswerKey.objects.create(exam=self.exam, booklet='B')
        self.assertEqual(AnswerKey.primary_for(self.exam), b_key)


class MappingTemplateIsolationTest(OlcmeModulFixture):
    """Şablonlar `ders_<id>` taşıdığı için başka kuruma sızmamalı."""

    def test_other_kurum_template_not_listed_or_deletable(self):
        other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='DGR')
        foreign = MappingTemplate.objects.create(
            kurum=other_kurum, name='Yabancı Şablon', exam_type='DENEME',
        )
        mine = MappingTemplate.objects.create(
            kurum=self.kurum, name='Benim Şablonum', exam_type='DENEME',
        )

        listed = self.client.get(f'{TEMPLATES_URL}?exam_type=DENEME', **self.headers)
        self.assertEqual(listed.status_code, 200)
        ids = {row['id'] for row in listed.json()}
        self.assertIn(mine.id, ids)
        self.assertNotIn(foreign.id, ids)

        res = self.client.delete(f'{TEMPLATES_URL}{foreign.id}/', **self.headers)
        self.assertEqual(res.status_code, 404)
        self.assertTrue(MappingTemplate.objects.filter(pk=foreign.id).exists())

    def test_created_template_is_stamped_with_kurum(self):
        res = self.client.post(
            f'{TEMPLATES_URL}create/',
            {
                'name': 'TYT Optik', 'exam_type': 'YKS_TYT',
                'mappings': [{'field': 'ad_soyad', 'start': 0, 'end': 30, 'label': 'Ad'}],
                'first_line_is_header': False, 'student_id_field': 'ogrenci_no',
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content[:400])
        tpl = MappingTemplate.objects.get(name='TYT Optik')
        self.assertEqual(tpl.kurum_id, self.kurum.id)


class ExamCopyTest(OlcmeModulFixture):
    def test_copy_carries_band_and_session_structure(self):
        self.exam.curriculum_band = 'LGS'
        self.exam.include_optional_philosophy = False
        self.exam.save(update_fields=['curriculum_band', 'include_optional_philosophy'])
        ExamSessionModel.objects.create(
            exam=self.exam, name='1. Oturum', order=0, duration_minutes=135,
            schedule_preference='HAFTA_SONU',
        )

        res = self.client.post(f'{EXAMS_URL}{self.exam.id}/copy/', **self.headers)
        self.assertIn(res.status_code, (200, 201), res.content[:400])

        copy = Exam.objects.get(pk=res.json()['id'])
        self.assertEqual(copy.curriculum_band, 'LGS')
        self.assertFalse(copy.include_optional_philosophy)

        sess = copy.exam_sessions.get()
        self.assertEqual(sess.name, '1. Oturum')
        self.assertEqual(sess.duration_minutes, 135)
        self.assertEqual(sess.schedule_preference, 'HAFTA_SONU')
        # Tarihler bilerek kopyalanmaz — yeni sınav yeni takvimde yapılır.
        self.assertIsNone(sess.session_date)


class PublishDateOrderTest(OlcmeModulFixture):
    def test_answer_key_publish_cannot_precede_result_publish(self):
        res = self.client.patch(
            f'{EXAMS_URL}{self.exam.id}/',
            {
                'result_publish_date': '2026-05-10T10:00:00Z',
                'answer_key_publish_date': '2026-05-09T10:00:00Z',
            },
            format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 400, res.content[:400])
        self.assertIn('answer_key_publish_date', res.json())


class SessionDateParsingTest(OlcmeModulFixture):
    """Sihirbazdan gelen bozuk tarih tüm create isteğini düşürüyordu."""

    def test_invalid_date_is_dropped_instead_of_raising(self):
        sessions = create_exam_sessions(self.exam, [
            {'name': '1. Oturum', 'session_date': 'gecersiz', 'start_time': '10:00'},
            {'name': '2. Oturum', 'session_date': '2026-05-10', 'start_time': '24:99'},
        ])
        self.assertEqual(len(sessions), 2)
        first, second = sessions
        self.assertIsNone(first.session_date)
        self.assertIsNotNone(first.start_time)
        self.assertIsNotNone(second.session_date)
        self.assertIsNone(second.start_time)
