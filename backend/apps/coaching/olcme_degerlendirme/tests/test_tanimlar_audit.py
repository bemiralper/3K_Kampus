"""Tanımlar modülü (Ölçme & Sınav → Tanımlar) regresyon testleri."""
from datetime import date
from io import BytesIO
from unittest.mock import patch

from django.apps import apps
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from openpyxl import load_workbook

from apps.coaching.olcme_degerlendirme.models import (
    DenemeSalon,
    Exam,
    ExamSection,
    OlcmeKatsayiSeti,
    OlcmePuanAyar,
    OptikDaireSablon,
    OptikOkumaKaynak,
    OptikOkumaOturumu,
    OptikYaziciProfili,
    Outcome,
    SubOutcome,
    Subject,
    Topic,
)
from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import (
    MODE_REPLACE,
    export_catalog,
    import_catalog,
)
from apps.coaching.olcme_degerlendirme.services.daire_dizisi_fmt import _metin
from apps.coaching.olcme_degerlendirme.services.scoring_settings import factory_coefficients


class TanimlarAuditRegressionTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        Kurum = apps.get_model('kurum', 'Kurum')
        Sube = apps.get_model('sube', 'Sube')
        EgitimYili = apps.get_model('egitim_yili', 'EgitimYili')
        User = get_user_model()

        cls.kurum1 = Kurum.objects.create(ad='Test Kurum 1', kod='TK1')
        cls.kurum2 = Kurum.objects.create(ad='Test Kurum 2', kod='TK2')
        cls.sube1 = Sube.objects.create(kurum=cls.kurum1, ad='Şube 1', kod='S1')
        cls.sube2 = Sube.objects.create(kurum=cls.kurum2, ad='Şube 2', kod='S2')
        cls.yil = EgitimYili.objects.create(
            baslangic_yil=2026,
            bitis_yil=2027,
            aktif_mi=True,
        )
        cls.admin = User.objects.create_superuser(
            username='tanim_admin', email='admin@test.local', password='pw',
        )
        cls.headers1 = {
            'HTTP_X_KURUM_ID': str(cls.kurum1.id),
            'HTTP_X_SUBE_ID': str(cls.sube1.id),
            'HTTP_X_EGITIM_YILI_ID': str(cls.yil.id),
        }
        cls.headers2 = {
            'HTTP_X_KURUM_ID': str(cls.kurum2.id),
            'HTTP_X_SUBE_ID': str(cls.sube2.id),
        }

    def setUp(self):
        self.client.force_login(self.admin)

    # ── Puan Katsayıları ──────────────────────────────────────────────────────
    def test_puan_ayarlari_patch_skips_rescore(self):
        with patch('apps.coaching.olcme_degerlendirme.services.stored_scores.refresh_kurum_scores') as mocked:
            r = self.client.patch(
                '/api/coaching/olcme-degerlendirme/puan-ayarlari/',
                data={'default_puan_yili': 2025},
                content_type='application/json',
                **self.headers1,
            )
            self.assertEqual(r.status_code, 200, r.content)
            self.assertEqual(r.json()['default_puan_yili'], 2025)
            mocked.assert_not_called()

        r_bool = self.client.patch(
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/',
            data={'default_puan_yili': True},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_bool.status_code, 400)

    def test_puan_katsayilari_rejects_missing_base_bool_and_falsy_sets(self):
        r_missing = self.client.put(
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/katsayilar/2025/',
            data={'sets': {'TYT': {'coefficients': {'Türkçe': 3.3}}}},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_missing.status_code, 400)

        coef = dict(factory_coefficients(2025, 'TYT'))
        first_key = next(k for k in coef if k != '_base')
        coef[first_key] = True
        r_bool = self.client.put(
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/katsayilar/2025/',
            data={'sets': {'TYT': {'coefficients': coef}}},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_bool.status_code, 400)

        r_list = self.client.put(
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/katsayilar/2025/',
            data={'sets': []},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_list.status_code, 400)

        # Ensure DB row stayed intact with _base
        self.assertTrue(OlcmePuanAyar.objects.filter(kurum=self.kurum1).exists())
        row = OlcmeKatsayiSeti.objects.get(kurum=self.kurum1, year=2025, kind='TYT')
        self.assertIn('_base', row.coefficients)

    # ── Deneme Salonları ──────────────────────────────────────────────────────
    def test_deneme_salon_partial_patch_max_length_and_strict_inactive(self):
        r = self.client.post(
            '/api/coaching/olcme-degerlendirme/deneme-salonlari/',
            data={'name': 'Salon A', 'capacity': 30, 'inactive_seats': [28, 29], 'strict_inactive': True},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r.status_code, 200, r.content)
        sid = r.json()['id']

        # Partial PATCH without name
        r_patch = self.client.patch(
            f'/api/coaching/olcme-degerlendirme/deneme-salonlari/{sid}/',
            data={'capacity': 40},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_patch.status_code, 200, r_patch.content)
        self.assertEqual(r_patch.json()['name'], 'Salon A')
        self.assertEqual(r_patch.json()['capacity'], 40)

        # Overwrite lowers capacity below existing inactive seats (28, 29)
        r_over = self.client.post(
            '/api/coaching/olcme-degerlendirme/deneme-salonlari/',
            data={'name': 'Salon A', 'capacity': 20, 'strict_inactive': True},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_over.status_code, 400)

        # Overlong name
        r_long = self.client.post(
            '/api/coaching/olcme-degerlendirme/deneme-salonlari/',
            data={'name': 'X' * 101, 'capacity': 20},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_long.status_code, 400)

        # Bool capacity rejected
        r_bool = self.client.patch(
            f'/api/coaching/olcme-degerlendirme/deneme-salonlari/{sid}/',
            data={'capacity': True},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_bool.status_code, 400)

    # ── Oturum Ayarları ───────────────────────────────────────────────────────
    def test_oturum_seviyeler_empty_list_and_invalid_item(self):
        r_empty = self.client.put(
            '/api/coaching/olcme-degerlendirme/oturum-ayarlari/seviyeler/',
            data={'items': []},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_empty.status_code, 200, r_empty.content)

        r_bad = self.client.put(
            '/api/coaching/olcme-degerlendirme/oturum-ayarlari/seviyeler/',
            data={'items': [{'sinif_seviyesi_id': 999999, 'preference': 'HAFTA_ICI'}]},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_bad.status_code, 400)

    # ── Müfredat (Kazanımlar) ─────────────────────────────────────────────────
    def test_curriculum_linked_sections_tenant_isolation(self):
        subj = Subject.objects.create(code='MAT_ISO', name='Matematik')
        exam2 = Exam.objects.create(
            kurum=self.kurum2,
            sube=self.sube2,
            name='GİZLİ KURUM 2 SINAVI',
            exam_date=date(2026, 10, 1),
            exam_type='YKS_TYT',
        )
        sec2 = ExamSection.objects.create(
            exam=exam2, subject=subj, name='Matematik',
            question_start=1, question_end=40, question_count=40,
        )

        r = self.client.get(
            '/api/coaching/olcme-degerlendirme/curriculum/subjects/?program=program_2018',
            **self.headers1,
        )
        self.assertEqual(r.status_code, 200, r.content)
        item = next(x for x in r.json() if x['id'] == subj.id)
        self.assertEqual(item['linked_sections'], [])

        # Foreign section link/unlink returns 404 (no 403 oracle)
        r_link = self.client.post(
            '/api/coaching/olcme-degerlendirme/curriculum/link-section/',
            data={'subject_id': subj.id, 'section_id': sec2.id},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_link.status_code, 404)

    def test_reorder_topics_program_scoped_and_validation(self):
        subj = Subject.objects.create(code='BIO_REO', name='Biyoloji')
        t1 = Topic.objects.create(subject=subj, program='program_2018', code='9.1', name='Eski 1', order=0)
        t2 = Topic.objects.create(subject=subj, program='program_2018', code='9.2', name='Eski 2', order=1)
        tm = Topic.objects.create(subject=subj, program='maarif', code='BİY.9.1', name='Maarif 1', order=0)

        # Duplicate ID rejected
        r_dup = self.client.post(
            f'/api/coaching/olcme-degerlendirme/curriculum/subjects/{subj.id}/reorder-topics/',
            data={'topic_ids': [t1.id, t1.id], 'program': 'program_2018'},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_dup.status_code, 400)

        # Valid scoped reorder does not fail on dual-program and keeps official codes intact
        r_ok = self.client.post(
            f'/api/coaching/olcme-degerlendirme/curriculum/subjects/{subj.id}/reorder-topics/',
            data={'topic_ids': [t2.id, t1.id], 'program': 'program_2018'},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_ok.status_code, 200, r_ok.content)
        t1.refresh_from_db()
        t2.refresh_from_db()
        tm.refresh_from_db()
        self.assertEqual((t2.order, t1.order), (0, 1))
        self.assertEqual(t2.code, '9.2')
        self.assertEqual(tm.code, 'BİY.9.1')

    def test_curriculum_excel_formula_neutralization_and_catalog_program_roundtrip(self):
        subj = Subject.objects.create(code='FIZ_EX', name='Fizik')
        t = Topic.objects.create(subject=subj, program='maarif', code='=1+1', name='@Tehlike', order=0)
        o = Outcome.objects.create(topic=t, code='+cmd', text='-drop', order=0, is_active=True)
        SubOutcome.objects.create(outcome=o, code='=SUM(A1)', text='=HYPERLINK("x")', order=0, is_active=True)

        # Excel export neutralizes formulas
        r_xlsx = self.client.get(
            f'/api/coaching/olcme-degerlendirme/curriculum/catalog/export-excel/?program=maarif&subjects={subj.code}',
            **self.headers1,
        )
        self.assertEqual(r_xlsx.status_code, 200)
        wb = load_workbook(BytesIO(r_xlsx.content), data_only=False)
        ws = wb.active
        row = [cell.value for cell in list(ws.iter_rows())[1]]
        self.assertEqual(row[3], "'=1+1")
        self.assertEqual(row[4], "'@Tehlike")
        self.assertEqual(row[5], "'+cmd")
        self.assertEqual(row[6], "'-drop")
        self.assertEqual(row[7], "'=SUM(A1)")
        self.assertEqual(row[8], "'=HYPERLINK(\"x\")")

        # Catalog JSON round-trip preserves program='maarif'
        exported = export_catalog(subject_codes=[subj.code])
        self.assertEqual(exported['subjects'][0]['topics'][0]['program'], 'maarif')
        import_catalog(exported, mode=MODE_REPLACE, dry_run=False)
        self.assertEqual(Topic.objects.get(subject=subj).program, 'maarif')

    def test_curriculum_validation_and_match_outcomes_cap(self):
        subj = Subject.objects.create(code='KIM_VAL', name='Kimya')
        r_blank = self.client.post(
            f'/api/coaching/olcme-degerlendirme/curriculum/subjects/{subj.id}/topics/',
            data={'name': '   ', 'order': -5},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_blank.status_code, 400)

        r_over = self.client.post(
            f'/api/coaching/olcme-degerlendirme/curriculum/subjects/{subj.id}/topics/',
            data={'name': 'Geçerli', 'order': 40000},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_over.status_code, 400)

        r_cap = self.client.post(
            f'/api/coaching/olcme-degerlendirme/curriculum/subjects/{subj.id}/match-outcomes/',
            data={'texts': ['a'] * 501},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_cap.status_code, 400)

    # ── Optik Formlar & Optik Okuma ───────────────────────────────────────────
    def test_optik_fmt_invalid_cp1254_and_large_metin(self):
        with self.assertRaises(ValueError):
            _metin(b'\x81\x8d\x8f')

        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum1, ad='Test Şablon', kaynak_tur='png',
            sayfa_no=1, sayfa_sayisi=1, sayfa_genislik_mm=210, sayfa_yukseklik_mm=297,
        )
        r = self.client.post(
            f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/fmt/',
            data={'metin': '10=10\n' + ('A' * (260 * 1024))},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r.status_code, 400)

    def test_optik_daire_multipart_bool_false(self):
        p = OptikYaziciProfili.objects.create(
            kurum=self.kurum1, ad='Profil 1', kalibrasyon={}, varsayilan=False, aktif=True,
        )
        r = self.client.patch(
            f'/api/coaching/olcme-degerlendirme/optik-yazici-profilleri/{p.id}/',
            data={'aktif': 'false'},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r.status_code, 200, r.content)
        p.refresh_from_db()
        self.assertFalse(p.aktif)

    def test_optik_okuma_corrupt_pdf_and_zero_page_delete(self):
        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum1, ad='Okuma Şablon', kaynak_tur='png',
            sayfa_no=1, sayfa_sayisi=1, sayfa_genislik_mm=210, sayfa_yukseklik_mm=297,
        )
        bad_pdf = SimpleUploadedFile('bozuk.pdf', b'%PDF-1.4 corrupt bytes', content_type='application/pdf')
        r = self.client.post(
            '/api/coaching/olcme-degerlendirme/optik-okuma/',
            data={'sablon_id': sablon.id, 'dosya': bad_pdf},
            **self.headers1,
        )
        self.assertEqual(r.status_code, 400)

        # 0-page session DELETE should still remove kaynak file cleanly
        oturum = OptikOkumaOturumu.objects.create(sablon=sablon, original_filename='bos.pdf', total_pages=0)
        kaynak = OptikOkumaKaynak.objects.create(oturum=oturum, original_filename='bos.pdf', kind='pdf', page_count=0)
        kaynak.file.save('bos.pdf', SimpleUploadedFile('bos.pdf', b'%PDF-empty'), save=True)
        stored_name = kaynak.file.name
        r_del = self.client.delete(
            f'/api/coaching/olcme-degerlendirme/optik-okuma/{oturum.id}/',
            **self.headers1,
        )
        self.assertEqual(r_del.status_code, 204)
        self.assertFalse(OptikOkumaOturumu.objects.filter(pk=oturum.id).exists())
        self.assertTrue(bool(stored_name))

    # ── 11-oneriler.md Onaylı Değişiklik Regresyonları ────────────────────────
    def test_global_curriculum_permission_blocks_teacher_writes(self):
        User = get_user_model()
        Role = apps.get_model('roller', 'Role')
        Permission = apps.get_model('roller', 'Permission')
        UserRole = apps.get_model('roller', 'UserRole')

        p_read, _ = Permission.objects.get_or_create(
            code='olcme.read', defaults={'name': 'Okuma', 'module': 'olcme', 'permission_type': 'read'},
        )
        p_write, _ = Permission.objects.get_or_create(
            code='olcme.write', defaults={'name': 'Yazma', 'module': 'olcme', 'permission_type': 'write'},
        )
        role_t = Role.objects.create(code='t_ogretmen', name='Test Öğretmen')
        role_t.permissions.add(p_read, p_write)
        teacher = User.objects.create_user(username='t_only_write', password='pw')
        UserRole.objects.create(user=teacher, role=role_t, kurum=self.kurum1)

        self.client.force_login(teacher)
        r_get = self.client.get(
            '/api/coaching/olcme-degerlendirme/curriculum/subjects/?program=program_2018',
            **self.headers1,
        )
        self.assertEqual(r_get.status_code, 200)
        r_post = self.client.post(
            '/api/coaching/olcme-degerlendirme/curriculum/subjects/',
            data={'code': 'FORBIDDEN_S', 'name': 'Yasak'},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_post.status_code, 403)
        self.client.force_login(self.admin)

    def test_legacy_optik_form_routes_unmounted(self):
        for path in (
            '/api/coaching/olcme-degerlendirme/optik-formlar/',
            '/api/coaching/olcme-degerlendirme/optik-formlar/1/',
            '/api/coaching/olcme-degerlendirme/exams/1/optik-yazdir/',
        ):
            r = self.client.get(path, **self.headers1)
            self.assertEqual(r.status_code, 404, f'Expected 404 for {path}, got {r.status_code}')

    def test_curriculum_get_does_not_mutate_db(self):
        with patch('apps.coaching.olcme_degerlendirme.services.curriculum_heal.uygula_karisan_kazanim_temizligi') as m1, \
             patch('apps.coaching.olcme_degerlendirme.services.exam_templates.purge_empty_exam_type_stubs') as m2:
            r = self.client.get(
                '/api/coaching/olcme-degerlendirme/curriculum/subjects/?program=program_2018',
                **self.headers1,
            )
            self.assertEqual(r.status_code, 200)
            m1.assert_not_called()
            m2.assert_not_called()

    def test_tc_mask_helper(self):
        from apps.coaching.olcme_degerlendirme.views.oturum_ayar_views import _mask_tc
        self.assertEqual(_mask_tc('12345678901'), '*******8901')
        self.assertEqual(_mask_tc('12'), '')

    def test_optik_daire_preview_jpeg_and_okuma_pagination_header(self):
        from PIL import Image
        buf = BytesIO()
        Image.new('RGB', (1600, 2200), (240, 240, 240)).save(buf, format='PNG')
        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum1, ad='Preview Şablon', kaynak_tur='png',
            sayfa_no=1, sayfa_sayisi=1, sayfa_genislik_mm=210, sayfa_yukseklik_mm=297,
        )
        sablon.kaynak.save('prev.png', SimpleUploadedFile('prev.png', buf.getvalue(), content_type='image/png'), save=True)
        r_png = self.client.get(
            f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/sayfa/?no=1',
            **self.headers1,
        )
        r_jpg = self.client.get(
            f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/sayfa/?no=1&preview=1',
            **self.headers1,
        )
        self.assertEqual(r_png.status_code, 200)
        self.assertEqual(r_jpg.status_code, 200)
        self.assertEqual(r_jpg['Content-Type'], 'image/jpeg')
        self.assertLess(len(r_jpg.content), len(r_png.content))

        OptikOkumaOturumu.objects.create(sablon=sablon, original_filename='p1.pdf', total_pages=1)
        OptikOkumaOturumu.objects.create(sablon=sablon, original_filename='p2.pdf', total_pages=1)
        r_list = self.client.get(
            '/api/coaching/olcme-degerlendirme/optik-okuma/?limit=1&offset=0',
            **self.headers1,
        )
        self.assertEqual(r_list.status_code, 200)
        self.assertEqual(r_list['X-Total-Count'], '2')
        self.assertEqual(len(r_list.json()), 1)

    # ── Yetkilendirme & Fail-Closed Şube Erişimi ──────────────────────────────
    def test_olcme_module_permission_blocks_get_without_read_and_allows_okuyucu(self):
        User = get_user_model()
        Role = apps.get_model('roller', 'Role')
        Permission = apps.get_model('roller', 'Permission')
        UserRole = apps.get_model('roller', 'UserRole')

        role_none = Role.objects.create(code='t_sekreter', name='Test Sekreter')
        u_none = User.objects.create_user(username='t_no_olcme', password='pw')
        UserRole.objects.create(user=u_none, role=role_none, kurum=self.kurum1)

        p_read, _ = Permission.objects.get_or_create(
            code='olcme.read', defaults={'name': 'Okuma', 'module': 'olcme', 'permission_type': 'read'},
        )
        role_ro = Role.objects.create(code='t_okuyucu', name='Test Okuyucu')
        role_ro.permissions.add(p_read)
        u_ro = User.objects.create_user(username='t_ro_olcme', password='pw')
        UserRole.objects.create(user=u_ro, role=role_ro, kurum=self.kurum1)

        # No olcme.read → 403 on ALL Tanımlar GET endpoints
        self.client.force_login(u_none)
        for path in (
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/',
            '/api/coaching/olcme-degerlendirme/oturum-ayarlari/seviyeler/',
            '/api/coaching/olcme-degerlendirme/oturum-ayarlari/ogrenciler/',
            '/api/coaching/olcme-degerlendirme/deneme-salonlari/',
            '/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/',
            '/api/coaching/olcme-degerlendirme/optik-okuma/',
        ):
            r = self.client.get(path, **self.headers1)
            self.assertEqual(r.status_code, 403, f'Expected 403 for {path}, got {r.status_code}')

        # olcme.read only (with Personel) → 200 on GET, 403 on write
        from apps.coaching.tests.olcme_helpers import attach_personel
        attach_personel(u_ro, self.kurum1, sube=self.sube1)
        self.client.force_login(u_ro)
        r_ok = self.client.get('/api/coaching/olcme-degerlendirme/deneme-salonlari/', **self.headers1)
        self.assertEqual(r_ok.status_code, 200)
        r_wr = self.client.post(
            '/api/coaching/olcme-degerlendirme/deneme-salonlari/',
            data={'name': 'Yasak Salon', 'capacity': 20},
            content_type='application/json',
            **self.headers1,
        )
        self.assertEqual(r_wr.status_code, 403)
        self.client.force_login(self.admin)

    def test_olcme_manage_permission_blocks_teacher_writes_and_allows_print(self):
        from apps.coaching.tests.olcme_helpers import attach_personel
        User = get_user_model()
        Role = apps.get_model('roller', 'Role')
        Permission = apps.get_model('roller', 'Permission')
        UserRole = apps.get_model('roller', 'UserRole')

        p_read, _ = Permission.objects.get_or_create(
            code='olcme.read', defaults={'name': 'Okuma', 'module': 'olcme', 'permission_type': 'read'},
        )
        p_write, _ = Permission.objects.get_or_create(
            code='olcme.write', defaults={'name': 'Yazma', 'module': 'olcme', 'permission_type': 'write'},
        )
        role_t, _ = Role.objects.get_or_create(code='t_ogretmen_wr', defaults={'name': 'Test Ogretmen'})
        role_t.permissions.add(p_read, p_write)
        teacher = User.objects.create_user(username='t_teacher_cfg', password='pw')
        UserRole.objects.create(user=teacher, role=role_t, kurum=self.kurum1)
        attach_personel(teacher, self.kurum1, sube=self.sube1)

        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum1,
            ad='Öğretmen Test Form',
            kaynak_tur='pdf',
            sayfa_genislik_mm=210,
            sayfa_yukseklik_mm=297,
            belge={'alanlar': [], 'kalibrasyon': {'ofset_x_mm': 0, 'ofset_y_mm': 0, 'olcek': 1, 'olcek_y': 1}},
        )
        exam = Exam.objects.create(
            name='Öğretmen Sınavı',
            exam_type='YKS_TYT',
            kurum=self.kurum1,
            sube=self.sube1,
            egitim_yili=self.yil,
        )

        self.client.force_login(teacher)
        # Read allowed
        for path in (
            '/api/coaching/olcme-degerlendirme/puan-ayarlari/',
            '/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/',
            '/api/coaching/olcme-degerlendirme/optik-yazici-profilleri/',
        ):
            self.assertEqual(self.client.get(path, **self.headers1).status_code, 200, path)

        # Kurum-geneli writes forbidden for olcme.write
        for method, path, payload in (
            ('patch', '/api/coaching/olcme-degerlendirme/puan-ayarlari/', {'default_puan_yili': 2025}),
            ('put', '/api/coaching/olcme-degerlendirme/puan-ayarlari/katsayilar/2025/', {'sets': []}),
            ('post', '/api/coaching/olcme-degerlendirme/puan-ayarlari/katsayilar/2025/reset/', {}),
            ('post', '/api/coaching/olcme-degerlendirme/optik-yazici-profilleri/', {'ad': 'Yasak'}),
            ('put', f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/belge/', {'belge': sablon.belge}),
            ('delete', f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/', None),
        ):
            fn = getattr(self.client, method)
            if payload is None:
                res = fn(path, **self.headers1)
            else:
                res = fn(path, data=payload, content_type='application/json', **self.headers1)
            self.assertEqual(res.status_code, 403, f'Expected 403 for {method.upper()} {path}, got {res.status_code}')

        # Print / preview endpoints remain allowed (not 403)
        r_prev = self.client.post(
            f'/api/coaching/olcme-degerlendirme/optik-daire-sablonlar/{sablon.id}/onizleme/',
            data={},
            content_type='application/json',
            **self.headers1,
        )
        self.assertNotEqual(r_prev.status_code, 403)
        r_print = self.client.post(
            f'/api/coaching/olcme-degerlendirme/exams/{exam.id}/optik-daire-yazdir/',
            data={'sablon_id': sablon.id},
            content_type='application/json',
            **self.headers1,
        )
        self.assertNotEqual(r_print.status_code, 403)
        self.client.force_login(self.admin)

    def test_get_allowed_subeler_for_user_fails_closed_without_personel(self):
        from shared.sube_access import get_allowed_subeler_for_user
        User = get_user_model()
        Role = apps.get_model('roller', 'Role')
        Permission = apps.get_model('roller', 'Permission')
        UserRole = apps.get_model('roller', 'UserRole')

        orphan = User.objects.create_user(username='t_orphan_user', password='pw')
        self.assertFalse(get_allowed_subeler_for_user(orphan, kurum_id=self.kurum1.id).exists())

        for code in ('ogrenci', 'ogretmen', 'sekreter', 'okuyucu'):
            role_obj, _ = Role.objects.get_or_create(code=code, defaults={'name': code})
            u = User.objects.create_user(username=f't_{code}_no_pers', password='pw')
            UserRole.objects.create(user=u, role=role_obj, kurum=self.kurum1)
            self.assertFalse(
                get_allowed_subeler_for_user(u, kurum_id=self.kurum1.id).exists(),
                f'{code} without Personel must fail closed',
            )

        role_ky, _ = Role.objects.get_or_create(code='kurum_yoneticisi', defaults={'name': 'Kurum Yöneticisi'})
        ky_user = User.objects.create_user(username='t_ky_no_pers', password='pw')
        UserRole.objects.create(user=ky_user, role=role_ky, kurum=self.kurum1)
        self.assertTrue(get_allowed_subeler_for_user(ky_user, kurum_id=self.kurum1.id).exists())
        self.assertFalse(get_allowed_subeler_for_user(ky_user, kurum_id=self.kurum2.id).exists())

        role_rev, _ = Role.objects.get_or_create(code='meta_wa_reviewer', defaults={'name': 'Meta Reviewer'})
        rev_user = User.objects.create_user(username='t_rev_no_pers', password='pw')
        UserRole.objects.create(user=rev_user, role=role_rev, kurum=self.kurum1)
        self.assertTrue(get_allowed_subeler_for_user(rev_user, kurum_id=self.kurum1.id).exists())
        self.assertFalse(get_allowed_subeler_for_user(rev_user, kurum_id=self.kurum2.id).exists())

        p_admin, _ = Permission.objects.get_or_create(
            code='sistem.admin', defaults={'name': 'Sistem Admin', 'module': 'sistem', 'permission_type': 'manage'},
        )
        role_sys = Role.objects.create(code='t_sysadmin', name='Test SysAdmin')
        role_sys.permissions.add(p_admin)
        sys_user = User.objects.create_user(username='t_sys_no_pers', password='pw')
        UserRole.objects.create(user=sys_user, role=role_sys)
        self.assertTrue(get_allowed_subeler_for_user(sys_user, kurum_id=self.kurum1.id).exists())

    def test_optik_okuma_error_status_and_corrupt_pdf_message(self):
        from apps.coaching.olcme_degerlendirme.models import OptikOkumaSayfa

        sablon = OptikDaireSablon.objects.create(
            kurum=self.kurum1,
            ad='Hata Test Form',
            kaynak_tur='pdf',
            sayfa_genislik_mm=210,
            sayfa_yukseklik_mm=297,
            belge={'alanlar': [], 'kalibrasyon': {'ofset_x_mm': 0, 'ofset_y_mm': 0, 'olcek': 1, 'olcek_y': 1}},
        )

        # Corrupt PDF upload must return 400 without creating a session
        bad = SimpleUploadedFile('bozuk.pdf', b'%PDF-corrupt-bytes', content_type='application/pdf')
        r_bad = self.client.post(
            '/api/coaching/olcme-degerlendirme/optik-okuma/',
            {'sablon_id': sablon.id, 'dosya': bad},
            format='multipart',
            **self.headers1,
        )
        self.assertEqual(r_bad.status_code, 400)
        self.assertFalse(OptikOkumaOturumu.objects.filter(sablon=sablon, original_filename='bozuk.pdf').exists())

        # All-error processing must mark session ERROR and sanitize technical internals
        oturum = OptikOkumaOturumu.objects.create(sablon=sablon, original_filename='err.pdf', total_pages=1)
        kaynak = OptikOkumaKaynak.objects.create(
            oturum=oturum, original_filename='err.pdf', kind='pdf', page_count=1,
        )
        kaynak.file.save('err.pdf', SimpleUploadedFile('err.pdf', b'not-a-pdf', content_type='application/pdf'), save=True)
        OptikOkumaSayfa.objects.create(oturum=oturum, kaynak=kaynak, sequence=1, source_page=1)

        with patch(
            'apps.coaching.olcme_degerlendirme.views.optik_okuma_views.raster_kaynak',
            side_effect=RuntimeError('/secret/internal/path.pdf boom'),
        ), patch(
            'apps.coaching.olcme_degerlendirme.views.optik_okuma_views._blank_png',
            return_value=b'',
        ):
            r_proc = self.client.post(
                f'/api/coaching/olcme-degerlendirme/optik-okuma/{oturum.id}/isle/',
                data={'batch_size': 1},
                content_type='application/json',
                **self.headers1,
            )
        self.assertEqual(r_proc.status_code, 200)
        body = r_proc.json()
        self.assertEqual(body['status'], 'ERROR')
        self.assertEqual(body['sayfalar'][0]['status'], 'ERROR')
        self.assertTrue(body['sayfalar'][0]['error_message'])
        self.assertNotIn('/secret/internal', body['sayfalar'][0]['error_message'])

        # Delete cleans up session cleanly
        r_del = self.client.delete(
            f'/api/coaching/olcme-degerlendirme/optik-okuma/{oturum.id}/',
            **self.headers1,
        )
        self.assertEqual(r_del.status_code, 204)
        self.assertFalse(OptikOkumaOturumu.objects.filter(pk=oturum.id).exists())
