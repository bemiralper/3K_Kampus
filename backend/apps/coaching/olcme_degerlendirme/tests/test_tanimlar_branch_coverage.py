"""Tanımlar ek dal kapsama testleri (curriculum CRUD/bulk/match/catalog + optik_okuma akışları)."""
from io import BytesIO
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from openpyxl import Workbook
from PIL import Image

from apps.coaching.olcme_degerlendirme.models import (
    Exam,
    ExamSection,
    OptikDaireSablon,
    OptikOkumaKaynak,
    OptikOkumaOturumu,
    OptikOkumaSayfa,
    Outcome,
    SubOutcome,
    Subject,
    Topic,
)


def _tiny_png_bytes() -> bytes:
    buf = BytesIO()
    Image.new('RGB', (40, 40), (255, 255, 255)).save(buf, format='PNG')
    return buf.getvalue()


def _minimal_xlsx_bytes() -> bytes:
    wb = Workbook()
    ws = wb.active
    ws.title = 'Katalog'
    ws.append(['Hatalı'])
    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


class TanimlarBranchCoverageTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        Kurum = apps.get_model('kurum', 'Kurum')
        Sube = apps.get_model('sube', 'Sube')
        EgitimYili = apps.get_model('egitim_yili', 'EgitimYili')
        User = get_user_model()

        cls.kurum = Kurum.objects.create(ad='Cov Kurum', kod='COVK')
        cls.sube = Sube.objects.create(kurum=cls.kurum, ad='Merkez', kod='COVS')
        cls.yil = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        cls.admin = User.objects.create_superuser(username='cov_admin', email='cov@t.local', password='pw')
        cls.headers = {
            'HTTP_X_KURUM_ID': str(cls.kurum.id),
            'HTTP_X_SUBE_ID': str(cls.sube.id),
            'HTTP_X_EGITIM_YILI_ID': str(cls.yil.id),
        }

    def setUp(self):
        self.client.force_login(self.admin)

    def test_curriculum_full_crud_reorder_link_and_validation_branches(self):
        base = '/api/coaching/olcme-degerlendirme/curriculum'

        # Create subject + validation errors
        r_bad = self.client.post(f'{base}/subjects/', data={'code': ''}, content_type='application/json', **self.headers)
        self.assertEqual(r_bad.status_code, 400)
        r_s = self.client.post(
            f'{base}/subjects/',
            data={'code': 'COVMAT', 'name': 'Matematik', 'display_name': 'Matematik', 'exam_type_filter': 'ALL'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_s.status_code, 201)
        sid = r_s.json()['id']

        # Update & GET subject
        self.assertEqual(self.client.get(f'{base}/subjects/{sid}/?program=program_2018', **self.headers).status_code, 200)
        self.assertEqual(
            self.client.put(
                f'{base}/subjects/{sid}/',
                data={'code': 'COVMAT', 'name': 'Matematik 2', 'display_name': 'Matematik'},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # Topic CRUD + bad order + list
        r_t_bad = self.client.post(
            f'{base}/subjects/{sid}/topics/',
            data={'name': 'Ters', 'order': -1},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_t_bad.status_code, 400)
        r_t1 = self.client.post(
            f'{base}/subjects/{sid}/topics/',
            data={'name': 'Sayılar', 'program': 'program_2018'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_t1.status_code, 201)
        t1 = r_t1.json()['id']
        r_t2 = self.client.post(
            f'{base}/subjects/{sid}/topics/',
            data={'name': 'Cebir', 'program': 'program_2018'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_t2.status_code, 201)
        t2 = r_t2.json()['id']
        self.assertEqual(len(self.client.get(f'{base}/subjects/{sid}/topics/?program=program_2018', **self.headers).json()), 2)
        self.assertEqual(self.client.get(f'{base}/subjects/{sid}/topics/{t1}/', **self.headers).status_code, 200)
        self.assertEqual(
            self.client.put(
                f'{base}/subjects/{sid}/topics/{t1}/',
                data={'name': 'Sayılar Güncel', 'code': 'M.9.1', 'order': 1},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # Reorder with renumber=True + duplicate error
        self.assertEqual(
            self.client.post(
                f'{base}/subjects/{sid}/reorder-topics/',
                data={'topic_ids': [t1, t1], 'program': 'program_2018'},
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                f'{base}/subjects/{sid}/reorder-topics/',
                data={'topic_ids': [t2, t1], 'program': 'program_2018', 'renumber': True},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # Outcome CRUD + list + validation
        r_o = self.client.post(
            f'{base}/subjects/{sid}/topics/{t1}/outcomes/',
            data={'text': 'Doğal sayılarla dört işlem yapar.'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_o.status_code, 201)
        oid = r_o.json()['id']
        self.assertEqual(len(self.client.get(f'{base}/subjects/{sid}/topics/{t1}/outcomes/', **self.headers).json()), 1)
        self.assertEqual(self.client.get(f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/', **self.headers).status_code, 200)
        self.assertEqual(
            self.client.put(
                f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/',
                data={'text': 'Doğal sayılarla toplama yapar.', 'is_active': True},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # SubOutcome CRUD
        r_sub = self.client.post(
            f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/sub-outcomes/',
            data={'text': 'Zihinden toplama yapar.'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_sub.status_code, 201)
        sub_id = r_sub.json()['id']
        self.assertEqual(
            self.client.put(
                f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/sub-outcomes/{sub_id}/',
                data={'text': 'Zihinden işlem yapar.'},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # Link / unlink section + bad id
        exam = Exam.objects.create(
            name='Cov Sınav', exam_type='YKS_TYT', kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
        )
        sec = ExamSection.objects.create(exam=exam, name='Matematik', order=1, question_start=1, question_end=10)
        self.assertEqual(
            self.client.post(
                f'{base}/link-section/',
                data={'subject_id': 'bad', 'section_id': sec.id},
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                f'{base}/link-section/',
                data={'subject_id': sid, 'section_id': sec.id},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f'{base}/unlink-section/',
                data={'section_id': sec.id},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        # Match outcomes (empty + hit + cap > 500)
        self.assertEqual(
            self.client.post(
                f'{base}/subjects/{sid}/match-outcomes/',
                data={'texts': ['', 'Doğal sayılarla toplama'], 'program': 'program_2018'},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f'{base}/subjects/{sid}/match-outcomes/',
                data={'texts': ['x'] * 501},
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )

        # Bulk JSON import & bulk text import
        r_bulk = self.client.post(
            f'{base}/bulk-import/',
            data={
                'subject_id': sid,
                'topics': [{'code': '9.3', 'name': 'Kümeler', 'outcomes': [{'code': '9.3.1', 'text': 'Küme işlemi'}]}],
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_bulk.status_code, 200)
        r_txt = self.client.post(
            f'{base}/bulk-text-import/',
            data={'subject_id': sid, 'text': '9.4. MANTIK\n9.4.1. Önermeleri analiz eder.\n9.4.1.1 Doğruluk tablosu'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_txt.status_code, 200)

        # Catalog export & excel & bad import
        self.assertEqual(self.client.get(f'{base}/catalog/export/', **self.headers).status_code, 200)
        self.assertEqual(self.client.get(f'{base}/catalog/export-excel/?program=program_2018', **self.headers).status_code, 200)
        r_imp_bad = self.client.post(
            f'{base}/catalog/import/',
            {'file': SimpleUploadedFile('not_xlsx.txt', b'abc', content_type='text/plain')},
            format='multipart',
            **self.headers,
        )
        self.assertEqual(r_imp_bad.status_code, 400)
        r_imp_json = self.client.post(
            f'{base}/catalog/import/',
            {'file': SimpleUploadedFile('bad.json', b'{bad', content_type='application/json')},
            format='multipart',
            **self.headers,
        )
        self.assertEqual(r_imp_json.status_code, 400)
        r_imp_xlsx = self.client.post(
            f'{base}/catalog/import/',
            {'file': SimpleUploadedFile('empty.xlsx', _minimal_xlsx_bytes(), content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')},
            format='multipart',
            **self.headers,
        )
        self.assertIn(r_imp_xlsx.status_code, (200, 400))

        # Deletes
        self.assertEqual(
            self.client.delete(f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/sub-outcomes/{sub_id}/', **self.headers).status_code,
            204,
        )
        self.assertEqual(
            self.client.delete(f'{base}/subjects/{sid}/topics/{t1}/outcomes/{oid}/', **self.headers).status_code,
            204,
        )
        self.assertEqual(
            self.client.delete(f'{base}/subjects/{sid}/topics/{t1}/', **self.headers).status_code,
            204,
        )
        self.assertEqual(self.client.delete(f'{base}/subjects/{sid}/', **self.headers).status_code, 204)

    def test_optik_okuma_upload_detail_incele_dogrula_gorsel_and_errors(self):
        base = '/api/coaching/olcme-degerlendirme/optik-okuma'
        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum,
            ad='Dal Test Form',
            kaynak_tur='png',
            sayfa_genislik_mm=210,
            sayfa_yukseklik_mm=297,
            belge={
                'alanlar': [
                    {
                        'id': 'tc1', 'ad': 'T.C.', 'tur': 'tc_kimlik', 'veri_kaynagi': 'tc',
                        'aktif': True, 'x_mm': 10, 'y_mm': 20, 'satir': 11, 'sutun': 10,
                        'cap_mm': 3.5, 'aralik_x_mm': 4.5, 'aralik_y_mm': 4.5,
                    },
                ],
                'kalibrasyon': {'ofset_x_mm': 0, 'ofset_y_mm': 0, 'olcek': 1, 'olcek_y': 1},
            },
        )

        # Missing file / bad template
        self.assertEqual(self.client.post(f'{base}/', {'sablon_id': sablon.id}, format='multipart', **self.headers).status_code, 400)
        self.assertEqual(self.client.get(f'{base}/99999/', **self.headers).status_code, 404)

        # Valid PNG upload
        png_bytes = _tiny_png_bytes()
        r_up = self.client.post(
            f'{base}/',
            {'sablon_id': sablon.id, 'dosya': SimpleUploadedFile('sayfa.png', png_bytes, content_type='image/png')},
            format='multipart',
            **self.headers,
        )
        self.assertEqual(r_up.status_code, 201)
        oid = r_up.json()['id']
        pid = r_up.json()['sayfalar'][0]['id']

        # Detail & pagination bounds
        self.assertEqual(self.client.get(f'{base}/{oid}/', **self.headers).status_code, 200)
        r_list = self.client.get(f'{base}/?limit=999&offset=-5', **self.headers)
        self.assertEqual(r_list.status_code, 200)
        self.assertEqual(r_list['X-Total-Count'], '1')

        # Process page (mocking sayfa_oku so test focuses on view branches)
        with patch(
            'apps.coaching.olcme_degerlendirme.views.optik_okuma_views.sayfa_oku',
            return_value={
                'confidence': 0.95,
                'warnings': [],
                'critical_warnings': [],
                'registration': {'method': 'none', 'confidence': 1.0, 'dropout': False},
                'decoded': {
                    'alanlar': {
                        'tc1': {
                            'id': 'tc1',
                            'ad': 'T.C.',
                            'tur': 'tc_kimlik',
                            'veri_kaynagi': 'tc',
                            'value': '10000000146',
                            'confidence': 0.95,
                            'states': [{'index': i, 'value': ch, 'state': 'marked'} for i, ch in enumerate('10000000146')],
                        },
                    },
                    'tc': '10000000146',
                    'cevaplar': {},
                    'tc_gecerli': True,
                },
                'overlay': [],
                'preview_png': png_bytes,
            },
        ), patch(
            'apps.coaching.olcme_degerlendirme.views.optik_okuma_views._blank_png',
            return_value=b'',
        ):
            r_proc = self.client.post(
                f'{base}/{oid}/isle/',
                data={'batch_size': 1},
                content_type='application/json',
                **self.headers,
            )
        self.assertEqual(r_proc.status_code, 200)
        self.assertEqual(r_proc.json()['processed_pages'], 1)

        # Page detail, gorsel (200 + Cache-Control), incele PATCH, dogrula POST
        self.assertEqual(self.client.get(f'{base}/sayfalar/{pid}/', **self.headers).status_code, 200)
        self.assertEqual(self.client.get(f'{base}/sayfalar/99999/', **self.headers).status_code, 404)
        r_img = self.client.get(f'{base}/sayfalar/{pid}/gorsel/', **self.headers)
        self.assertEqual(r_img.status_code, 200)
        self.assertIn('private', r_img['Cache-Control'])

        r_inc = self.client.patch(
            f'{base}/sayfalar/{pid}/incele/',
            data={'secimler': {'tc1': {'0': '1'}}},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_inc.status_code, 200)
        r_bad_inc = self.client.patch(
            f'{base}/sayfalar/{pid}/incele/',
            data={'secimler': 'not-a-dict'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_bad_inc.status_code, 400)

        r_ver = self.client.post(
            f'{base}/sayfalar/{pid}/dogrula/',
            data={'beklenen': {'tc': '10000000146'}},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_ver.status_code, 200)
        self.assertTrue(r_ver.json()['uyumlu'])
        r_ver_diff = self.client.post(
            f'{base}/sayfalar/{pid}/dogrula/',
            data={'beklenen': {'tc': '99999999999'}},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_ver_diff.status_code, 200)
        self.assertFalse(r_ver_diff.json()['uyumlu'])
        self.assertTrue(r_ver_diff.json()['farklar'])
        r_ver_bad = self.client.post(
            f'{base}/sayfalar/{pid}/dogrula/',
            data={'beklenen': 'not-a-dict'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_ver_bad.status_code, 400)

        # Missing image file → 404 (not 500)
        page_obj = OptikOkumaSayfa.objects.get(pk=pid)
        page_obj.image.storage.delete(page_obj.image.name)
        r_miss = self.client.get(f'{base}/sayfalar/{pid}/gorsel/', **self.headers)
        self.assertEqual(r_miss.status_code, 404)

        # 0-page session DELETE removes source file cleanly
        empty_oturum = OptikOkumaOturumu.objects.create(sablon=sablon, original_filename='zero.png', total_pages=0)
        zero_kaynak = OptikOkumaKaynak.objects.create(
            oturum=empty_oturum, original_filename='zero.png', kind='png', page_count=0,
        )
        zero_kaynak.file.save('zero.png', ContentFile(png_bytes), save=True)
        fname = zero_kaynak.file.name
        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(f'{base}/{empty_oturum.id}/', **self.headers).status_code, 204)
        self.assertFalse(zero_kaynak.file.storage.exists(fname))

        with self.captureOnCommitCallbacks(execute=True):
            self.assertEqual(self.client.delete(f'{base}/{oid}/', **self.headers).status_code, 204)

    def test_optik_okuma_rejects_oversized_stream_without_buffering_full_file(self):
        base = '/api/coaching/olcme-degerlendirme/optik-okuma'
        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum,
            ad='Akış Limit Form',
            kaynak_tur='png',
            sayfa_genislik_mm=210,
            sayfa_yukseklik_mm=297,
            belge={'alanlar': []},
        )
        before_count = OptikOkumaOturumu.objects.count()
        big_png = _tiny_png_bytes() + (b'\x00' * 2048)
        upload = SimpleUploadedFile('buyuk.png', big_png, content_type='image/png')
        with patch('apps.coaching.olcme_degerlendirme.views.optik_okuma_views.MAX_FILE_BYTES', 512):
            resp = self.client.post(
                f'{base}/',
                {'sablon_id': sablon.id, 'dosya': upload},
                format='multipart',
                **self.headers,
            )
        self.assertEqual(resp.status_code, 400)
        self.assertIn('250 MB', resp.json()['error'])
        self.assertEqual(OptikOkumaOturumu.objects.count(), before_count)

        # Spoofed upload.size smaller than actual chunk stream still blocked cleanly
        spoofed = SimpleUploadedFile('sahte.png', big_png, content_type='image/png')
        spoofed.size = 10
        with patch('apps.coaching.olcme_degerlendirme.views.optik_okuma_views.MAX_FILE_BYTES', 512):
            resp2 = self.client.post(
                f'{base}/',
                {'sablon_id': sablon.id, 'dosya': spoofed},
                format='multipart',
                **self.headers,
            )
        self.assertEqual(resp2.status_code, 400)
        self.assertIn('250 MB', resp2.json()['error'])
        self.assertEqual(OptikOkumaOturumu.objects.count(), before_count)
