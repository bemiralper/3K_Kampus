"""Eğitim Kaynakları MOD 2 denetim regresyon testleri."""
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.kurum.domain.models import Kurum
from apps.resources.models import (
    BookType,
    ResourceBook,
    ResourceContent,
    ResourceTopic,
    ResourceUnit,
)
from apps.sube.domain.models import Sube

User = get_user_model()


class ResourcesAuditRegressionsTest(TestCase):
    def setUp(self):
        self.kurum_a = Kurum.objects.create(ad='Kurum A', kod='AUDA', aktif_mi=True)
        self.kurum_b = Kurum.objects.create(ad='Kurum B', kod='AUDB', aktif_mi=True)
        self.sube_a = Sube.objects.create(kurum=self.kurum_a, ad='Şube A', kod='SA', aktif_mi=True)
        self.sube_b = Sube.objects.create(kurum=self.kurum_b, ad='Şube B', kod='SB', aktif_mi=True)

        self.ders_a = Ders.objects.create(ad='Mat A', kod='MATA', kurum=self.kurum_a, sube=self.sube_a)
        self.ders_b = Ders.objects.create(ad='Mat B', kod='MATB', kurum=self.kurum_b, sube=self.sube_b)
        self.sinif_a = SinifSeviyesi.objects.create(
            ad='10. Sınıf', kod='S10A', sira=10, kurum=self.kurum_a, sube=self.sube_a,
        )
        self.sinif_b = SinifSeviyesi.objects.create(
            ad='10. Sınıf', kod='S10B', sira=10, kurum=self.kurum_b, sube=self.sube_b,
        )
        self.bt = BookType.objects.create(kod='SB_AUD', ad='Soru Bankası')

        self.book_a = ResourceBook.objects.create(
            ad='Kitap A', kod='KA1', kurum=self.kurum_a, sube=self.sube_a,
            book_type=self.bt, ders=self.ders_a, sinif_seviyesi=self.sinif_a,
            zorluk_min=2, zorluk_max=6, aktif_mi=True,
        )
        self.book_b = ResourceBook.objects.create(
            ad='Kitap B', kod='KB1', kurum=self.kurum_b, sube=self.sube_b,
            book_type=self.bt, ders=self.ders_b, sinif_seviyesi=self.sinif_b,
            aktif_mi=True,
        )

        self.unit_a = ResourceUnit.objects.create(book=self.book_a, ad='Ünite A', kod='UA1', sira=1)
        self.unit_b = ResourceUnit.objects.create(book=self.book_b, ad='Ünite B', kod='UB1', sira=1)
        self.topic_a = ResourceTopic.objects.create(unit=self.unit_a, ad='Konu A', kod='TA1', sira=1)
        self.topic_b = ResourceTopic.objects.create(unit=self.unit_b, ad='Konu B', kod='TB1', sira=1)
        self.content_a = ResourceContent.objects.create(
            topic=self.topic_a, ad='Test A', content_type='TEST_SET', question_count=10, sira=1,
        )
        self.content_b = ResourceContent.objects.create(
            topic=self.topic_b, ad='Test B', content_type='TEST_SET', question_count=10, sira=1,
        )

        self.admin = User.objects.create_user(
            username='audit_admin', email='audit_admin@test.com', password='x', is_staff=True,
        )
        self.plain_user = User.objects.create_user(
            username='audit_student', email='audit_student@test.com', password='x', is_staff=False,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)
        self.headers_a = {
            'HTTP_X_KURUM_ID': str(self.kurum_a.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
        }

    def test_reorder_blocks_cross_tenant_ids(self):
        for url, payload in (
            ('/api/resources/units/reorder/', {'ordered_ids': [self.unit_b.id, self.unit_a.id]}),
            ('/api/resources/topics/reorder/', {'ordered_ids': [self.topic_b.id, self.topic_a.id]}),
            ('/api/resources/contents/reorder/', {'ordered_ids': [self.content_b.id, self.content_a.id]}),
        ):
            res = self.client.post(url, payload, format='json', **self.headers_a)
            self.assertEqual(res.status_code, 400, f'{url} should reject cross-tenant ids')

        self.unit_b.refresh_from_db()
        self.topic_b.refresh_from_db()
        self.content_b.refresh_from_db()
        self.assertEqual(self.unit_b.sira, 1)
        self.assertEqual(self.topic_b.sira, 1)
        self.assertEqual(self.content_b.sira, 1)

    def test_reorder_rejects_invalid_ids(self):
        res = self.client.post(
            '/api/resources/units/reorder/',
            {'ordered_ids': ['not-an-int']},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(res.status_code, 400)

    def test_write_serializers_block_cross_tenant_parent_fk(self):
        r1 = self.client.post(
            '/api/resources/units/',
            {'book': self.book_b.id, 'ad': 'Enjekte Ünite'},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r1.status_code, 400)
        self.assertFalse(ResourceUnit.objects.filter(book=self.book_b, ad='Enjekte Ünite').exists())

        r2 = self.client.post(
            '/api/resources/topics/',
            {'unit': self.unit_b.id, 'ad': 'Enjekte Konu'},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r2.status_code, 400)

        r3 = self.client.post(
            '/api/resources/contents/',
            {'topic': self.topic_b.id, 'ad': 'Enjekte İçerik', 'content_type': 'CUSTOM'},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r3.status_code, 400)

    def test_book_patch_validates_zorluk_against_instance(self):
        res = self.client.patch(
            f'/api/resources/books/{self.book_a.id}/',
            {'zorluk_min': 9},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(res.status_code, 400)
        self.book_a.refresh_from_db()
        self.assertEqual(self.book_a.zorluk_min, 2)

    def test_invalid_numeric_params_do_not_500(self):
        for params in (
            {'yayin_yili': 'abc'},
            {'ders': 'abc'},
            {'sinif_seviyesi': 'abc'},
            {'book_type': 'abc'},
            {'publisher': 'abc'},
        ):
            res = self.client.get('/api/resources/books/', params, **self.headers_a)
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.data['data'], [])

        res_kod = self.client.get(
            '/api/resources/books/suggest-kod/',
            {'book_type': self.bt.id, 'ders': self.ders_a.id, 'exclude_id': 'bad'},
            **self.headers_a,
        )
        self.assertEqual(res_kod.status_code, 400)

        res_arch = self.client.post(
            '/api/resources/books/bulk-archive/',
            {'book_ids': ['bad']},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(res_arch.status_code, 400)

        res_exp = self.client.get(
            '/api/resources/books/export/',
            {'ids': '1,bad'},
            **self.headers_a,
        )
        self.assertEqual(res_exp.status_code, 400)

    def test_duplicate_book_twice_generates_unique_kod_and_rejects_conflict(self):
        r1 = self.client.post(
            f'/api/resources/books/{self.book_a.id}/duplicate/',
            {},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r1.status_code, 201, r1.data)

        r2 = self.client.post(
            f'/api/resources/books/{self.book_a.id}/duplicate/',
            {},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r2.status_code, 201, r2.data)
        self.assertNotEqual(r1.data['data']['kod'], r2.data['data']['kod'])

        r_conflict = self.client.post(
            f'/api/resources/books/{self.book_a.id}/duplicate/',
            {'kod': self.book_a.kod},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(r_conflict.status_code, 400)

    def test_export_and_import_template_forbidden_for_non_manager(self):
        self.client.force_authenticate(user=self.plain_user)
        r_exp = self.client.get('/api/resources/books/export/', **self.headers_a)
        self.assertEqual(r_exp.status_code, 403)
        r_tpl = self.client.get('/api/resources/books/import-template/', **self.headers_a)
        self.assertEqual(r_tpl.status_code, 403)

    def test_export_zero_counts_does_not_trigger_n_plus_one(self):
        from apps.resources.application.export import build_export_rows

        for i in range(5):
            ResourceBook.objects.create(
                ad=f'Boş Kitap {i}', kod=f'EMPTY_{i}', kurum=self.kurum_a, sube=self.sube_a,
                book_type=self.bt, ders=self.ders_a, sinif_seviyesi=self.sinif_a, aktif_mi=True,
            )
        books = list(
            ResourceBook.objects.filter(kurum=self.kurum_a, kod__startswith='EMPTY_')
            .select_related('book_type', 'ders', 'sinif_seviyesi', 'publisher')
            .prefetch_related('sinif_seviyeleri')
        )
        for b in books:
            b.db_unit_count = 0
            b.db_topic_count = 0
            b.db_content_count = 0

        with self.assertNumQueries(0):
            rows = build_export_rows(books, ['ad', 'unit_count', 'topic_count', 'content_count'])
        self.assertEqual(len(rows), 5)
        self.assertTrue(all(r['unit_count'] == '0' for r in rows))

    def test_bulk_archive_sets_updated_by(self):
        res = self.client.post(
            '/api/resources/books/bulk-archive/',
            {'book_ids': [self.book_a.id]},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(res.status_code, 200)
        self.book_a.refresh_from_db()
        self.assertFalse(self.book_a.aktif_mi)
        self.assertEqual(self.book_a.updated_by_id, self.admin.id)

    def test_student_or_plain_user_denied_read_on_all_resource_endpoints(self):
        self.client.force_authenticate(user=self.plain_user)
        for url in (
            '/api/resources/books/',
            '/api/resources/units/',
            '/api/resources/topics/',
            '/api/resources/contents/',
            '/api/resources/book-types/',
            '/api/resources/publishers/',
        ):
            res = self.client.get(url, **self.headers_a)
            self.assertEqual(res.status_code, 403, f'{url} should be 403 for non-manager user')

    def test_book_types_read_for_coach_write_admin_only(self):
        from apps.coaching.models import CoachProfile
        from apps.personel.domain.models import Personel

        coach_user = User.objects.create_user(
            username='audit_coach', email='audit_coach@test.com', password='x', is_staff=False,
        )
        personel = Personel.objects.create(
            user=coach_user,
            ad='Koç',
            soyad='Denetim',
            tc_kimlik_no='99999999991',
            kurum=self.kurum_a,
            sube=self.sube_a,
            aktif_mi=True,
        )
        CoachProfile.objects.create(
            teacher=personel,
            capacity=20,
            is_active=True,
            is_coach=True,
        )

        # Koç okuyabilir ama yazamaz
        self.client.force_authenticate(user=coach_user)
        self.assertEqual(self.client.get('/api/resources/book-types/', **self.headers_a).status_code, 200)
        self.assertEqual(
            self.client.post(
                '/api/resources/book-types/',
                {'kod': 'COACH_TRY', 'ad': 'Koç Deneme'},
                format='json',
                **self.headers_a,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.patch(
                f'/api/resources/book-types/{self.bt.id}/',
                {'ad': 'Değişti'},
                format='json',
                **self.headers_a,
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.delete(
                f'/api/resources/book-types/{self.bt.id}/',
                **self.headers_a,
            ).status_code,
            403,
        )

        # Admin oluşturup güncelleyip silebilir
        self.client.force_authenticate(user=self.admin)
        created = self.client.post(
            '/api/resources/book-types/',
            {'kod': 'ADM_ONLY', 'ad': 'Admin Türü'},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(created.status_code, 201, created.data)
        bt_id = created.data['data']['id']
        updated = self.client.patch(
            f'/api/resources/book-types/{bt_id}/',
            {'ad': 'Admin Türü 2'},
            format='json',
            **self.headers_a,
        )
        self.assertEqual(updated.status_code, 200)
        deleted = self.client.delete(f'/api/resources/book-types/{bt_id}/', **self.headers_a)
        self.assertEqual(deleted.status_code, 200)
