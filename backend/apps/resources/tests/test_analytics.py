from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.resources.application.analytics_pdf import (
    build_analytics_html,
    normalize_report_type,
)
from apps.resources.models import BookType, ResourceBook, ResourcePublisher
from apps.sube.domain.models import Sube
from apps.student_resources.models import StudentResourceAssignment

User = get_user_model()

ANALYTICS_URL = '/api/resources/analytics/'


class ResourceAnalyticsAccessTest(TestCase):
    """Analitik uçları sadece admin/koç görebilmeli — diğer authenticated kullanıcılar değil."""

    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Analitik Kurum', kod='ANL', aktif_mi=True)
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Şube', kod='AS', aktif_mi=True)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }
        self.admin = User.objects.create_user(
            username='analytics_admin', email='aadmin@test.com', password='x', is_staff=True,
        )
        self.plain_user = User.objects.create_user(
            username='analytics_plain', email='aplain@test.com', password='x', is_staff=False,
        )
        self.client = APIClient()

    def test_plain_authenticated_user_cannot_view_summary(self):
        self.client.force_authenticate(user=self.plain_user)
        res = self.client.get(f'{ANALYTICS_URL}summary/', **self.headers)
        self.assertEqual(res.status_code, 403)

    def test_plain_authenticated_user_cannot_download_pdf(self):
        self.client.force_authenticate(user=self.plain_user)
        res = self.client.post(
            f'{ANALYTICS_URL}report-pdf/', {'report_type': 'genel'}, format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 403)

    def test_plain_authenticated_user_cannot_view_publisher_match_suggestions(self):
        self.client.force_authenticate(user=self.plain_user)
        res = self.client.get('/api/resources/publisher-match/suggestions/', **self.headers)
        self.assertEqual(res.status_code, 403)

    def test_admin_can_view_summary(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.get(f'{ANALYTICS_URL}summary/', **self.headers)
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data['success'])

    def test_anonymous_cannot_view_summary(self):
        res = self.client.get(f'{ANALYTICS_URL}summary/', **self.headers)
        self.assertIn(res.status_code, (401, 403))


class ResourceAnalyticsDataTest(TestCase):
    """Filtre ve veri doğruluğu: PDF body filtreleri + usage-trend aktif filtre."""

    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Analitik Veri Kurum', kod='ANLD', aktif_mi=True)
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Şube', kod='ADS', aktif_mi=True)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
        }
        self.sinif = SinifSeviyesi.objects.create(
            ad='9. Sınıf', kod='S9', sira=9, kurum=self.kurum, sube=self.sube,
        )
        self.ders = Ders.objects.create(ad='Matematik', kod='MAT', kurum=self.kurum, sube=self.sube)
        self.book_type = BookType.objects.create(kod='SB_ANL', ad='Soru Bankası')
        self.publisher_a = ResourcePublisher.objects.create(kurum=self.kurum, ad='Yayınevi A')
        self.publisher_b = ResourcePublisher.objects.create(kurum=self.kurum, ad='Yayınevi B')
        self.book_a = ResourceBook.objects.create(
            ad='Kitap A', kod='KA', kurum=self.kurum, sube=self.sube, book_type=self.book_type,
            ders=self.ders, sinif_seviyesi=self.sinif, publisher=self.publisher_a, aktif_mi=True,
        )
        self.book_b = ResourceBook.objects.create(
            ad='Kitap B', kod='KB', kurum=self.kurum, sube=self.sube, book_type=self.book_type,
            ders=self.ders, sinif_seviyesi=self.sinif, publisher=self.publisher_b, aktif_mi=True,
        )
        self.student = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ali', soyad='Veli', aktif_mi=True,
        )
        StudentResourceAssignment.objects.create(
            student=self.student, resource_book=self.book_a, lesson=self.ders,
            is_active=True, assigned_at=timezone.now(),
        )
        StudentResourceAssignment.objects.create(
            student=self.student, resource_book=self.book_b, lesson=self.ders,
            is_active=False, assigned_at=timezone.now(),
        )
        self.admin = User.objects.create_user(
            username='analytics_data_admin', email='adata@test.com', password='x', is_staff=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_summary_filters_by_publisher_via_query_params(self):
        res = self.client.get(
            f'{ANALYTICS_URL}summary/', {'publisher': str(self.publisher_a.id)}, **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['data']['total_books'], 1)

    @patch(
        'apps.resources.application.analytics_pdf.render_html_to_pdf',
        side_effect=lambda html_doc, **_kwargs: html_doc.encode('utf-8'),
    )
    def test_pdf_report_respects_publisher_filter_from_body(self, _render_pdf):
        """PDF export ekrandaki filtreyi (POST body) uygulamalı — query_params boş olsa da."""
        res_all = self.client.post(
            f'{ANALYTICS_URL}report-pdf/', {'report_type': 'genel'}, format='json', **self.headers,
        )
        self.assertEqual(res_all.status_code, 200)

        res_filtered = self.client.post(
            f'{ANALYTICS_URL}report-pdf/',
            {'report_type': 'genel', 'publisher': str(self.publisher_a.id)},
            format='json',
            **self.headers,
        )
        self.assertEqual(res_filtered.status_code, 200)
        self.assertNotIn('Yayınevi: Yayınevi A', res_all.content.decode('utf-8'))
        self.assertIn('Yayınevi: Yayınevi A', res_filtered.content.decode('utf-8'))

    def test_usage_trend_excludes_inactive_assignments(self):
        res = self.client.get(f'{ANALYTICS_URL}usage-trend/', **self.headers)
        self.assertEqual(res.status_code, 200)
        total = sum(row['assignments'] for row in res.data['data'])
        # Sadece book_a'nın aktif ataması sayılmalı (book_b pasif).
        self.assertEqual(total, 1)

    def _create_used_books(self, count: int):
        books = []
        for i in range(count):
            book = ResourceBook.objects.create(
                ad=f'Ek Kitap {i:02d}',
                kod=f'EK{i:02d}',
                kurum=self.kurum,
                sube=self.sube,
                book_type=self.book_type,
                ders=self.ders,
                sinif_seviyesi=self.sinif,
                publisher=self.publisher_a,
                aktif_mi=True,
            )
            StudentResourceAssignment.objects.create(
                student=self.student,
                resource_book=book,
                lesson=self.ders,
                is_active=True,
                assigned_at=timezone.now(),
            )
            books.append(book)
        return books

    def test_top_books_default_limit_is_20(self):
        self._create_used_books(22)
        res = self.client.get(f'{ANALYTICS_URL}top-books/', **self.headers)
        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(res.data['data']), 20)

    def test_top_books_used_only_returns_all_used_without_limit(self):
        self._create_used_books(22)
        res = self.client.get(
            f'{ANALYTICS_URL}top-books/',
            {'used_only': 'true', 'limit': 'all', 'metric': 'students'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        rows = res.data['data']
        # book_a + 22 ek kitap; book_b pasif atama olduğu için used_only dışında kalır
        self.assertEqual(len(rows), 23)
        self.assertTrue(all(r['student_count'] > 0 for r in rows))
        self.assertNotIn('Kitap B', [r['ad'] for r in rows])

    def _analytics_request(self, data):
        class _Req:
            pass

        req = _Req()
        req.query_params = data
        req.GET = data
        req.data = data
        req.session = {}
        req.headers = {
            'X-Kurum-ID': str(self.kurum.id),
            'X-Sube-ID': str(self.sube.id),
        }
        req.active_kurum_id = self.kurum.id
        req.active_sube_id = self.sube.id
        return req

    def test_normalize_report_type_aliases_and_tabs(self):
        self.assertEqual(normalize_report_type('genel'), 'ozet')
        self.assertEqual(normalize_report_type('top'), 'kullanim')
        self.assertEqual(normalize_report_type('eksik'), 'icerik')
        self.assertEqual(normalize_report_type('koc'), 'koc')
        self.assertEqual(normalize_report_type('unknown'), 'ozet')

    def test_each_tab_html_is_dedicated(self):
        heading = {
            'ozet': 'Aksiyon Gerekenler',
            'kullanim': 'Kullanılan Kitaplar',
            'yayinevi': 'Yayınevi Kullanımı',
            'ders': 'Ders Bazlı Analiz',
            'icerik': 'İçeriği Eksik',
            'koc': 'Koç Bazlı Kullanım',
            'atil': 'Atıl Kaynaklar',
            'degisim': 'Havuz büyüme',
        }
        foreign = {
            'ozet': 'Kullanılan Kitaplar',
            'kullanim': 'Koç Bazlı Kullanım',
            'yayinevi': 'Atıl Kaynaklar',
            'ders': 'Havuz büyüme',
            'icerik': 'Koç Bazlı Kullanım',
            'koc': 'Kullanılan Kitaplar',
            'atil': 'Yayınevi Kullanımı',
            'degisim': 'İçeriği Eksik',
        }
        for report_type, must_have in heading.items():
            html_doc = build_analytics_html(self._analytics_request({}), report_type)
            self.assertIn(must_have, html_doc, report_type)
            self.assertNotIn(foreign[report_type], html_doc, report_type)

    def test_kullanim_pdf_respects_icerik_filter(self):
        self.book_a.icerik_tamamlandi_mi = False
        self.book_a.save(update_fields=['icerik_tamamlandi_mi'])
        complete = ResourceBook.objects.create(
            ad='Kitap Tamam', kod='KT', kurum=self.kurum, sube=self.sube,
            book_type=self.book_type, ders=self.ders, sinif_seviyesi=self.sinif,
            publisher=self.publisher_a, aktif_mi=True, icerik_tamamlandi_mi=True,
        )
        StudentResourceAssignment.objects.create(
            student=self.student, resource_book=complete, lesson=self.ders,
            is_active=True, assigned_at=timezone.now(),
        )

        eksik_html = build_analytics_html(
            self._analytics_request({'icerik': 'eksik'}),
            'kullanim',
        )
        self.assertIn('İçerik: Eksik', eksik_html)
        self.assertIn('Kitap A', eksik_html)
        self.assertNotIn('Kitap Tamam', eksik_html)

        tamam_html = build_analytics_html(
            self._analytics_request({'icerik': 'tamam'}),
            'kullanim',
        )
        self.assertIn('İçerik: Tamam', tamam_html)
        self.assertIn('Kitap Tamam', tamam_html)
        self.assertNotIn('Kitap A', tamam_html)

    def test_book_students_blocks_cross_tenant_idor(self):
        """Farklı kurum/şube kitabına ait öğrenci listesi döndürülmemeli."""
        other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='DGR', aktif_mi=True)
        other_sube = Sube.objects.create(kurum=other_kurum, ad='Diğer Şube', kod='DGS', aktif_mi=True)
        other_sinif = SinifSeviyesi.objects.create(
            ad='10. Sınıf', kod='S10', sira=10, kurum=other_kurum, sube=other_sube,
        )
        other_ders = Ders.objects.create(ad='Fizik', kod='FIZ', kurum=other_kurum, sube=other_sube)
        other_book = ResourceBook.objects.create(
            ad='Gizli Kitap', kod='GK1', kurum=other_kurum, sube=other_sube,
            book_type=self.book_type, ders=other_ders, sinif_seviyesi=other_sinif, aktif_mi=True,
        )
        other_student = Ogrenci.objects.create(
            kurum=other_kurum, sube=other_sube, ad='Gizli', soyad='Ogrenci', aktif_mi=True,
        )
        StudentResourceAssignment.objects.create(
            student=other_student, resource_book=other_book, lesson=other_ders,
            is_active=True, assigned_at=timezone.now(),
        )

        res = self.client.get(
            f'{ANALYTICS_URL}book-students/',
            {'book_id': str(other_book.id)},
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['data'], [])

    def test_invalid_query_params_return_400_or_empty_without_500(self):
        self.assertEqual(
            self.client.get(f'{ANALYTICS_URL}book-students/', {'book_id': 'abc'}, **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get(f'{ANALYTICS_URL}idle/', {'days': 'abc'}, **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get(f'{ANALYTICS_URL}usage-trend/', {'months': 'abc'}, **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get(f'{ANALYTICS_URL}hot-incomplete/', {'min_students': 'abc'}, **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get(f'{ANALYTICS_URL}pool-growth/', {'months': 'abc'}, **self.headers).status_code,
            400,
        )
        bad_filter = self.client.get(
            f'{ANALYTICS_URL}summary/', {'ders': 'abc', 'date_from': '2026-99-99'}, **self.headers,
        )
        self.assertEqual(bad_filter.status_code, 200)
        self.assertEqual(bad_filter.data['data']['total_books'], 0)

    def test_pool_growth_includes_removed_only_month(self):
        now = timezone.now()
        last_month = (now.replace(day=1) - timezone.timedelta(days=5))
        removed_only_book = ResourceBook.objects.create(
            ad='Kaldırılan Kitap', kod='KK', kurum=self.kurum, sube=self.sube,
            book_type=self.book_type, ders=self.ders, sinif_seviyesi=self.sinif, aktif_mi=True,
        )
        old_assign = StudentResourceAssignment.objects.create(
            student=self.student, resource_book=removed_only_book, lesson=self.ders,
            is_active=False, deleted_at=last_month,
        )
        StudentResourceAssignment.objects.filter(pk=old_assign.pk).update(
            assigned_at=now - timezone.timedelta(days=400),
        )
        res = self.client.get(f'{ANALYTICS_URL}pool-growth/', {'months': '6'}, **self.headers)
        self.assertEqual(res.status_code, 200)
        ym = last_month.strftime('%Y-%m')
        hit = next((r for r in res.data['data'] if r['month'] == ym), None)
        self.assertIsNotNone(hit)
        self.assertEqual(hit['added'], 0)
        self.assertEqual(hit['removed'], 1)
        self.assertEqual(hit['net'], -1)

    @patch(
        'apps.resources.application.analytics_pdf.render_html_to_pdf',
        side_effect=RuntimeError('SECRET_INTERNAL_PATH=/etc/secret'),
    )
    def test_report_pdf_does_not_leak_internal_exception(self, _mock_pdf):
        res = self.client.post(
            f'{ANALYTICS_URL}report-pdf/', {'report_type': 'ozet'}, format='json', **self.headers,
        )
        self.assertEqual(res.status_code, 500)
        self.assertNotIn('SECRET_INTERNAL_PATH', res.data['error'])
        self.assertIn('PDF oluşturulamadı', res.data['error'])

    def test_publisher_match_invalid_min_confidence_returns_400(self):
        res = self.client.get(
            '/api/resources/publisher-match/suggestions/',
            {'min_confidence': 'not-a-float'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_analytics_bundle_and_xlsx_export(self):
        r_bundle = self.client.get(f'{ANALYTICS_URL}bundle/', **self.headers)
        self.assertEqual(r_bundle.status_code, 200)
        bdata = r_bundle.data['data']
        self.assertIn('summary', bdata)
        self.assertIn('action_items', bdata)
        self.assertIn('priority', bdata)
        self.assertIn('usage_rate', bdata)

        r_xlsx = self.client.post(
            f'{ANALYTICS_URL}report-xlsx/',
            {'report_type': 'ozet'},
            format='json',
            **self.headers,
        )
        self.assertEqual(r_xlsx.status_code, 200)
        self.assertTrue(r_xlsx.content.startswith(b'PK'))
        self.assertIn('spreadsheetml', r_xlsx['Content-Type'])

        r_inc = self.client.get(f'{ANALYTICS_URL}incomplete/', **self.headers)
        self.assertEqual(r_inc.status_code, 200)
        self.assertTrue(all('unit_count' in row for row in r_inc.data['data']))

    def test_by_creator_tracks_books_units_and_legacy_unknown(self):
        from apps.resources.models import ResourceUnit

        r_book = self.client.post(
            '/api/resources/books/',
            {
                'ad': 'Yeni Kitap',
                'kod': 'YK-CR-1',
                'book_type': self.book_type.id,
                'ders': self.ders.id,
                'sinif_seviyesi': self.sinif.id,
            },
            format='json',
            **self.headers,
        )
        self.assertEqual(r_book.status_code, 201, r_book.data)
        new_book_id = r_book.data['data']['id']
        self.assertEqual(ResourceBook.objects.get(pk=new_book_id).created_by_id, self.admin.id)
        r_book_get = self.client.get(f'/api/resources/books/{new_book_id}/', **self.headers)
        self.assertEqual(r_book_get.status_code, 200)
        self.assertEqual(r_book_get.data['data']['created_by_id'], self.admin.id)

        r_unit = self.client.post(
            '/api/resources/units/',
            {'book': new_book_id, 'ad': 'Ünite 1', 'kod': 'U1'},
            format='json',
            **self.headers,
        )
        self.assertEqual(r_unit.status_code, 201, r_unit.data)
        self.assertEqual(ResourceUnit.objects.get(pk=r_unit.data['data']['id']).created_by_id, self.admin.id)

        res = self.client.get(f'{ANALYTICS_URL}by-creator/', **self.headers)
        self.assertEqual(res.status_code, 200)
        payload = res.data['data']
        self.assertEqual(payload['summary']['tracked_books'], 1)
        self.assertEqual(payload['summary']['legacy_unknown_books'], 2)
        self.assertEqual(payload['summary']['tracked_units'], 1)

        me = next(c for c in payload['creators'] if c['user_id'] == self.admin.id)
        self.assertEqual(me['book_count'], 1)
        self.assertEqual(me['unit_count'], 1)

        unknown = next(c for c in payload['creators'] if c['is_unknown'])
        self.assertEqual(unknown['book_count'], 2)

        r_xlsx = self.client.post(
            f'{ANALYTICS_URL}report-xlsx/',
            {'report_type': 'ekleyenler'},
            format='json',
            **self.headers,
        )
        self.assertEqual(r_xlsx.status_code, 200)
        self.assertTrue(r_xlsx.content.startswith(b'PK'))

        html_doc = build_analytics_html(self._analytics_request({}), 'ekleyenler')
        self.assertIn('Ekleyenler Raporu', html_doc)
        self.assertIn('Yeni Kitap', html_doc)
        self.assertIn('Bilinmiyor (eski kayıt)', html_doc)
