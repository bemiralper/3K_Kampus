"""Sınav Listesi ve Sınav Detay denetim regresyon testleri (OLC-01..09, OLC-16)."""
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import (
    AnswerKey,
    AnswerKeyItem,
    Exam,
    ExamParticipant,
    ExamSection,
    ExamSession,
    MappingTemplate,
    StudentAnswer,
    StudentStoredScore,
)
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit, OgrenciVeli
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.roller.models import Permission as RolePerm
from apps.roller.models import Role, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()


class SinavListeDetayAuditTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.kurum1 = Kurum.objects.create(ad='Olcme K1', kod='OK1')
        cls.kurum2 = Kurum.objects.create(ad='Olcme K2', kod='OK2')
        cls.sube1 = Sube.objects.create(kurum=cls.kurum1, ad='Merkez', kod='OM1', aktif_mi=True)
        cls.sube2 = Sube.objects.create(kurum=cls.kurum2, ad='Şube 2', kod='OM2', aktif_mi=True)
        cls.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)

        cls.su = User.objects.create_superuser(username='olc_su', email='su@test.local', password='pw')
        cls.u_read = User.objects.create_user(username='olc_read', password='pw', is_staff=True)
        cls.u_write_k2 = User.objects.create_user(username='olc_wk2', password='pw', is_staff=True)

        p_read, _ = RolePerm.objects.get_or_create(code='olcme.read', defaults={'name': 'R', 'module': 'olcme', 'is_active': True})
        p_write, _ = RolePerm.objects.get_or_create(code='olcme.write', defaults={'name': 'W', 'module': 'olcme', 'is_active': True})
        r_read = Role.objects.create(code='olc_audit_read', name='Read', is_active=True)
        r_write = Role.objects.create(code='olc_audit_write', name='Write', is_active=True)
        RolePermission.objects.create(role=r_read, permission=p_read)
        RolePermission.objects.create(role=r_write, permission=p_read)
        RolePermission.objects.create(role=r_write, permission=p_write)

        UserRole.objects.create(user=cls.u_read, role=r_read, kurum=cls.kurum1, must_change_password=False)
        UserRole.objects.create(user=cls.u_write_k2, role=r_write, kurum=cls.kurum2, must_change_password=False)
        p1 = Personel.objects.create(kurum=cls.kurum1, sube=cls.sube1, user=cls.u_read, ad='R', soyad='U', aktif_mi=True)
        PersonelGorevlendirme.objects.create(personel=p1, egitim_yili=cls.ey, kurum=cls.kurum1, gorev_sube=cls.sube1, rol=r_read, aktif_mi=True)
        p2 = Personel.objects.create(kurum=cls.kurum2, sube=cls.sube2, user=cls.u_write_k2, ad='W', soyad='K2', aktif_mi=True)
        PersonelGorevlendirme.objects.create(personel=p2, egitim_yili=cls.ey, kurum=cls.kurum2, gorev_sube=cls.sube2, rol=r_write, aktif_mi=True)

        cls.exam = Exam.objects.create(
            name='İzmir Deneme Sınavı Iğdır',
            exam_type='YKS_TYT',
            status='DRAFT',
            kurum=cls.kurum1,
            sube=cls.sube1,
            egitim_yili=cls.ey,
        )
        cls.sec = ExamSection.objects.create(exam=cls.exam, name='Türkçe', order=0, question_start=1, question_end=10)
        cls.ak = AnswerKey.objects.create(exam=cls.exam, booklet='A', is_primary=True)
        for q in range(1, 11):
            AnswerKeyItem.objects.create(answer_key=cls.ak, section=cls.sec, question_number=q, correct_answer='A')

        cls.h1 = {'HTTP_X_KURUM_ID': str(cls.kurum1.id), 'HTTP_X_SUBE_ID': str(cls.sube1.id), 'HTTP_X_EGITIM_YILI_ID': str(cls.ey.id)}
        cls.h2 = {'HTTP_X_KURUM_ID': str(cls.kurum2.id), 'HTTP_X_SUBE_ID': str(cls.sube2.id), 'HTTP_X_EGITIM_YILI_ID': str(cls.ey.id)}

    def _client(self, user):
        c = APIClient()
        c.force_authenticate(user=user)
        return c

    def test_cross_tenant_cannot_delete_global_mapping_template_olc01(self):
        global_tpl = MappingTemplate.objects.create(name='Global Tpl', exam_type='YKS_TYT', kurum=None, mappings=[])
        res = self._client(self.u_write_k2).delete(
            f'/api/coaching/olcme-degerlendirme/exams/mapping-templates/{global_tpl.id}/',
            **self.h2,
        )
        self.assertEqual(res.status_code, 404)
        self.assertTrue(MappingTemplate.objects.filter(pk=global_tpl.id).exists())

    def test_locked_exam_blocks_mutations_and_delete_olc02(self):
        c = self._client(self.su)
        self.exam.is_locked = True
        self.exam.save(update_fields=['is_locked'])
        try:
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/update_status/', {'status': 'COMPLETED'}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/add_section/', {'name': 'Mat', 'question_start': 11, 'question_end': 20}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/update_section/', {'section_id': self.sec.id, 'name': 'X'}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/remove_section/', {'section_id': self.sec.id}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/apply_template/', {}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/set_optional_philosophy/', {'include': True}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.patch(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/', {'include_optional_philosophy': False}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.patch(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/answer-keys/{self.ak.id}/update-item/', {'item_id': self.ak.items.first().id, 'correct_answer': 'E'}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/answer-keys/bulk-import/', {'booklet': 'A', 'items': [{'question_number': 1, 'correct_answer': 'B'}]}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.delete(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/', **self.h1).status_code, 400)
        finally:
            self.exam.is_locked = False
            self.exam.save(update_fields=['is_locked'])

    def test_copy_atomic_and_rejects_blank_name_olc03(self):
        c = self._client(self.su)
        res_blank = c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/copy/', {'name': '   '}, format='json', **self.h1)
        self.assertEqual(res_blank.status_code, 400)

        before = Exam.objects.filter(kurum=self.kurum1).count()
        with patch('apps.coaching.olcme_degerlendirme.views.exam_views.ExamViewSet._fill_session_roster', side_effect=RuntimeError('boom')):
            with self.assertRaises(RuntimeError):
                c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/copy/', {'name': 'Atomik'}, format='json', **self.h1)
        self.assertEqual(Exam.objects.filter(kurum=self.kurum1).count(), before)

    def test_rematch_uses_raw_tc_kimlik_and_updates_scores_olc06(self):
        st = Ogrenci.objects.create(ad='Veli', soyad='Demir', kurum=self.kurum1, sube=self.sube1, tc_kimlik_no='99887766554')
        OgrenciKayit.objects.create(ogrenci=st, kurum=self.kurum1, sube=self.sube1, egitim_yili=self.ey, okul_no='777', aktif_mi=True)
        ses = ExamSession.objects.create(exam=self.exam, original_filename='r.dat', status='COMPLETED', total_rows=1, unmatched_count=1)
        sa = StudentAnswer.objects.create(
            session=ses, student=None, raw_student_id='1', raw_tc_kimlik='99887766554',
            raw_student_name='YANLIŞ AD', booklet='A', total_correct=5, total_net=5, is_processed=True,
        )
        res = self._client(self.su).post('/api/coaching/olcme-degerlendirme/exams/rematch-all/', {}, format='json', **self.h1)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['newly_matched'], 1)
        sa.refresh_from_db()
        self.assertEqual(sa.student_id, st.id)
        self.assertTrue(StudentStoredScore.objects.filter(student_answer=sa).exists())

    def test_multiword_search_and_session_time_order_olc08_olc09(self):
        c = self._client(self.su)
        r_search = c.get('/api/coaching/olcme-degerlendirme/exams/?search=Deneme Iğdır', **self.h1)
        self.assertEqual(r_search.status_code, 200)
        rows = r_search.json() if isinstance(r_search.json(), list) else r_search.json()['results']
        self.assertEqual(len(rows), 1)

        r_sess = c.post(
            f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/add_session/',
            {'name': 'Hatalı Oturum', 'start_time': '12:00', 'end_time': '10:00'},
            format='json', **self.h1,
        )
        self.assertEqual(r_sess.status_code, 400)

    def test_read_role_cannot_mutate_or_send_olc04(self):
        c = self._client(self.u_read)
        self.assertEqual(c.get('/api/coaching/olcme-degerlendirme/exams/', **self.h1).status_code, 200)
        self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/lock/', {}, format='json', **self.h1).status_code, 403)
        self.assertEqual(c.post('/api/coaching/olcme-degerlendirme/exams/rematch-all/', {}, format='json', **self.h1).status_code, 403)

    def test_hatirlatma_send_preloads_participants_and_velis_olc16(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        participants = []
        for idx in range(5):
            st = Ogrenci.objects.create(ad=f'Ada{idx}', soyad='Test', kurum=self.kurum1, sube=self.sube1, tc_kimlik_no=f'1112223334{idx}')
            OgrenciVeli.objects.create(ogrenci=st, veli_turu='anne', ad=f'Ana{idx}', soyad='Test', telefon=f'0500111223{idx}', varsayilan=True)
            participants.append(ExamParticipant.objects.create(exam=self.exam, student=st, source='manual'))
        c = self._client(self.su)
        with patch('apps.communication.application.notification_dispatcher.dispatch_event', return_value=type('R', (), {'ok': True, 'error': ''})()):
            with CaptureQueriesContext(connection) as q_ctx:
                res = c.post(
                    f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/hatirlatma/send/',
                    {'event_key': 'sinav.hatirlatma', 'participant_ids': [p.id for p in participants], 'include_student': True},
                    format='json', **self.h1,
                )
        self.assertIn(res.status_code, (200, 400))
        # Ensure we don't fire per-participant ExamParticipant.get + OgrenciVeli.first N+1 queries
        part_selects = [q['sql'] for q in q_ctx if 'olcme_degerlendirme_examparticipant' in q['sql'] and 'WHERE' in q['sql'] and 'IN (' not in q['sql']]
        self.assertLessEqual(len(part_selects), 2)

    def test_turkish_accent_folding_search_onr02(self):
        c = self._client(self.su)
        for q in ('igdir', 'ıgdır', 'İZMİR', 'izmir', 'Deneme İğdır'):
            res = c.get(f'/api/coaching/olcme-degerlendirme/exams/?search={q}', **self.h1)
            self.assertEqual(res.status_code, 200)
            rows = res.json() if isinstance(res.json(), list) else res.json()['results']
            self.assertEqual(len(rows), 1, f'Search failed for query: {q}')

    def test_locked_exam_blocks_participant_and_result_mutations_onr03(self):
        st = Ogrenci.objects.create(ad='Kilit', soyad='Test', kurum=self.kurum1, sube=self.sube1, tc_kimlik_no='44455566677')
        OgrenciKayit.objects.create(ogrenci=st, kurum=self.kurum1, sube=self.sube1, egitim_yili=self.ey, okul_no='888', aktif_mi=True)
        part = ExamParticipant.objects.create(exam=self.exam, student=st, source='manual')
        ses = ExamSession.objects.create(exam=self.exam, original_filename='k.dat', status='COMPLETED', total_rows=1)
        sa = StudentAnswer.objects.create(
            session=ses, student=None, raw_student_id='888', raw_tc_kimlik='44455566677',
            booklet='A', total_correct=1, total_net=1, is_processed=True,
        )
        self.exam.is_locked = True
        self.exam.save(update_fields=['is_locked'])
        c = self._client(self.su)
        try:
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/participants/add/', {'student_id': st.id}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/participants/bulk-attendance/', {'attendance': 'present', 'participant_ids': [part.id]}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.delete(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/participants/{part.id}/', **self.h1).status_code, 400)
            self.assertEqual(c.put(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/rooms/', {'rooms': []}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/seating/', {'mode': 'shuffle'}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/upload/', {}, **self.h1).status_code, 400)
            self.assertEqual(c.post(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/rematch/', {}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.patch(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/students/{sa.id}/match/', {'student_id': st.id}, format='json', **self.h1).status_code, 400)
            self.assertEqual(c.delete(f'/api/coaching/olcme-degerlendirme/exams/{self.exam.id}/results/sessions/{ses.id}/', **self.h1).status_code, 400)
        finally:
            self.exam.is_locked = False
            self.exam.save(update_fields=['is_locked'])
