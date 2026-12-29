"""Sınav listesi: tarih, varsayılan sıra, filtrelenmiş PDF."""
from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.coaching.olcme_degerlendirme.models import Exam, ExamSessionModel
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube

User = get_user_model()
EXAMS_URL = '/api/coaching/olcme-degerlendirme/exams/'


class OlcmeExamListAPITest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='Liste Kurum', kod='LST')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='LST-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.user = User.objects.create_user(username='listeci', password='test')
        from apps.coaching.tests.olcme_helpers import grant_olcme_read
        grant_olcme_read(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }

    def _exam(self, name, *, exam_date=None, created_offset=0, exam_type='DENEME'):
        exam = Exam.objects.create(
            name=name,
            exam_type=exam_type,
            exam_date=exam_date,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.yil,
        )
        if created_offset:
            Exam.objects.filter(pk=exam.pk).update(
                created_at=timezone.now() + timedelta(minutes=created_offset),
            )
            exam.refresh_from_db()
        return exam

    def test_list_includes_exam_date(self):
        self._exam('Tarihli', exam_date=date(2026, 3, 15))
        res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        row = next(r for r in res.json() if r['name'] == 'Tarihli')
        self.assertEqual(row['exam_date'], '2026-03-15')

    def test_list_exam_date_falls_back_to_session(self):
        exam = self._exam('Oturumlu')
        ExamSessionModel.objects.create(
            exam=exam, name='1. Oturum', session_date=date(2026, 5, 8),
        )
        res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        row = next(r for r in res.json() if r['name'] == 'Oturumlu')
        self.assertEqual(row['exam_date'], '2026-05-08')

    def test_list_default_newest_created_first(self):
        self._exam('Eski', created_offset=-10)
        self._exam('Yeni', created_offset=10)
        res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        names = [r['name'] for r in res.json()]
        self.assertLess(names.index('Yeni'), names.index('Eski'))

    def test_list_pdf_returns_pdf(self):
        self._exam('PDF Sınav', exam_date=date(2026, 4, 1))
        res = self.client.get(f'{EXAMS_URL}list-pdf/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content[:200])
        self.assertTrue(res.content.startswith(b'%PDF'))
        self.assertIn('application/pdf', res['Content-Type'])

    def test_list_pdf_respects_search_filter(self):
        self._exam('TYT Deneme A')
        self._exam('AYT Deneme B')
        res = self.client.get(f'{EXAMS_URL}list-pdf/', {'search': 'TYT'}, **self.headers)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.content.startswith(b'%PDF'))
        self.assertGreater(len(res.content), 200)

    def test_list_filters_by_egitim_yili(self):
        other_yil = EgitimYili.objects.create(baslangic_yil=2024, bitis_yil=2025, aktif_mi=False)
        self._exam('Bu Yıl Sınav')
        Exam.objects.create(
            name='Geçen Yıl Sınav',
            exam_type='DENEME',
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=other_yil,
        )
        res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        names = [r['name'] for r in res.json()]
        self.assertIn('Bu Yıl Sınav', names)
        self.assertNotIn('Geçen Yıl Sınav', names)

    def test_summary_ignores_status_filter_and_respects_year(self):
        other_yil = EgitimYili.objects.create(baslangic_yil=2024, bitis_yil=2025, aktif_mi=False)
        e1 = self._exam('Taslak 1')
        e1.status = 'DRAFT'
        e1.save(update_fields=['status'])
        e2 = self._exam('Tamam 1')
        e2.status = 'COMPLETED'
        e2.save(update_fields=['status'])
        Exam.objects.create(
            name='Eski Yıl Tamam',
            exam_type='DENEME',
            status='COMPLETED',
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=other_yil,
        )
        res = self.client.get(f'{EXAMS_URL}summary/', {'status': 'DRAFT'}, **self.headers)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['total'], 2)
        self.assertEqual(data['status_counts']['DRAFT'], 1)
        self.assertEqual(data['status_counts']['COMPLETED'], 1)
        self.assertEqual(data['unmatched_count'], 0)

    def test_list_opt_in_pagination(self):
        self._exam('Sınav 1', created_offset=1)
        self._exam('Sınav 2', created_offset=2)
        self._exam('Sınav 3', created_offset=3)
        res = self.client.get(EXAMS_URL, {'page': 1, 'page_size': 2}, **self.headers)
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data['count'], 3)
        self.assertEqual(data['page'], 1)
        self.assertEqual(data['page_size'], 2)
        self.assertEqual(data['total_pages'], 2)
        self.assertEqual(len(data['results']), 2)
        # Eski array sözleşmesi korunmalı
        plain = self.client.get(EXAMS_URL, **self.headers)
        self.assertIsInstance(plain.json(), list)
        self.assertEqual(len(plain.json()), 3)

    def test_rematch_all_requires_write_permission(self):
        res = self.client.post(f'{EXAMS_URL}rematch-all/', **self.headers)
        self.assertEqual(res.status_code, 403)
        admin_user = User.objects.create_superuser(username='olcmeadmin', email='a@b.c', password='test')
        self.client.force_authenticate(user=admin_user)
        ok_res = self.client.post(f'{EXAMS_URL}rematch-all/', **self.headers)
        self.assertEqual(ok_res.status_code, 200)
        self.assertTrue(ok_res.json()['success'])

    def test_list_sinif_display_uses_prefetch_without_n_plus_one(self):
        from apps.sinif.domain.models import Sinif
        siniflar = [
            Sinif.objects.create(kurum=self.kurum, sube=self.sube, egitim_yili=self.yil, ad=f'12-{i}', kod=f'12-{i}')
            for i in range(6)
        ]
        for idx in range(5):
            ex = self._exam(f'N1 Sınav {idx}')
            ex.siniflar.set(siniflar)
        # Warm-up
        self.client.get(EXAMS_URL, **self.headers)
        # 1 session + 1 olcme.read RBAC + 6 context check (kurum/personel gorevlendirme) + 1 exam query + 1 siniflar prefetch + 1 audiences prefetch + 3 session savepoint = 14
        # (sınav sayısından bağımsız — N+1 yok)
        with self.assertNumQueries(14):
            res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        row = next(r for r in res.json() if r['name'] == 'N1 Sınav 0')
        self.assertIn('+1', row['sinif_display'])

    def test_audience_display_and_linked_ayt_id(self):
        from apps.egitim_tanimlari.models import SinifSeviyesi
        from apps.coaching.olcme_degerlendirme.models import ExamAudience
        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='12. Sınıf', kod='12')
        tyt = self._exam('Bağlı TYT', exam_type='YKS_TYT')
        ayt = self._exam('Bağlı AYT', exam_type='YKS_AYT')
        ayt.linked_tyt_exam = tyt
        ayt.save(update_fields=['linked_tyt_exam'])
        ExamAudience.objects.create(exam=tyt, sinif_seviyesi=seviye)
        res = self.client.get(EXAMS_URL, **self.headers)
        self.assertEqual(res.status_code, 200)
        tyt_row = next(r for r in res.json() if r['id'] == tyt.id)
        self.assertEqual(tyt_row['audience_display'], '12. Sınıf')
        self.assertEqual(tyt_row['linked_ayt_exam'], ayt.id)

    def test_has_unmatched_filter_and_status_sync(self):
        from apps.coaching.olcme_degerlendirme.models import ExamSession, StudentAnswer
        from apps.coaching.olcme_degerlendirme.services.status_sync import sync_exam_completion_status
        exam = self._exam('Eşleşme Test')
        sess = ExamSession.objects.create(exam=exam, status='COMPLETED')
        StudentAnswer.objects.create(session=sess, raw_student_name='Anonim')
        sync_exam_completion_status(exam)
        exam.refresh_from_db()
        self.assertEqual(exam.status, 'COMPLETED')

        res = self.client.get(EXAMS_URL, {'has_unmatched': '1'}, **self.headers)
        self.assertEqual(res.status_code, 200)
        names = [r['name'] for r in res.json()]
        self.assertEqual(names, ['Eşleşme Test'])

        summary = self.client.get(f'{EXAMS_URL}summary/', **self.headers).json()
        self.assertEqual(summary['unmatched_count'], 1)
        self.assertEqual(summary['unmatched_exam_count'], 1)
