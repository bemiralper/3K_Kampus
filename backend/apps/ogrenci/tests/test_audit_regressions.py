"""MOD 2 Öğrenciler denetimi regresyon testleri (apps.ogrenci)."""
import json
from datetime import date
from io import BytesIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext
from PIL import Image

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.odeme_takip.domain.enums import SozlesmeDurum
from apps.odeme_takip.domain.models import Sozlesme
from apps.ogrenci.application.not_service import list_merged_notes
from apps.ogrenci.application.services import OgrenciService
from apps.ogrenci.application.veli_telefon import normalize_telefonlar
from apps.ogrenci.backup_resources import RESOURCES
from apps.ogrenci.domain.models import Ogrenci, OgrenciAdres, OgrenciKayit, OgrenciVeli
from apps.personel.domain.models import Personel
from apps.roller.models import Role, UserRole
from apps.roller.seed import ensure_default_roles
from apps.sube.domain.models import Sube
from shared.export.csv_export_service import CsvExportService
from shared.export.style_manager import ExportColumn

User = get_user_model()


class OgrenciAuditRegressionTests(TestCase):
    def setUp(self):
        ensure_default_roles()
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='AUD')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='AUD-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.yil2 = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='İpek', soyad='Işık', aktif_mi=True,
        )
        self.kayit = OgrenciKayit.objects.create(
            ogrenci=self.ogrenci, kurum=self.kurum, sube=self.sube,
            egitim_yili=self.yil, sinif=None, aktif_mi=True,
        )
        self.admin = User.objects.create_superuser(username='aud_admin', password='x')
        self.client = Client()
        self.client.force_login(self.admin)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }

    def test_ogrenci_kayit_str_handles_null_sinif(self):
        text = str(self.kayit)
        self.assertIn('İpek Işık', text)
        self.assertIn(self.yil.yil_str, text)

    def test_adres_post_and_put_empty_posta_kodu_do_not_crash(self):
        res = self.client.post(
            f'/ogrenciler/api/{self.ogrenci.id}/adresler/',
            data=json.dumps({'adres_turu': 'ev', 'adres': 'Cumhuriyet Cad. 1', 'il': 'Erzurum', 'ilce': 'Yakutiye', 'posta_kodu': ''}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content)
        adres_id = res.json()['adres']['id']
        res_put = self.client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/adresler/{adres_id}/',
            data=json.dumps({'posta_kodu': ''}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res_put.status_code, 200, res_put.content)
        row = OgrenciAdres.objects.get(pk=adres_id)
        self.assertEqual(row.posta_kodu, '')

    def test_parse_list_params_invalid_ints_do_not_500(self):
        res = self.client.get(
            '/ogrenciler/api/list/?page=abc&page_size=xyz&paket_id=oops',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)

    def test_non_dict_json_body_returns_400(self):
        for method, url in (
            ('put', f'/ogrenciler/api/{self.ogrenci.id}/'),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/veliler/'),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/adresler/'),
        ):
            with self.subTest(url=url):
                res = getattr(self.client, method)(
                    url, data='["bad"]', content_type='application/json', **self.headers,
                )
                self.assertEqual(res.status_code, 400, res.content)

    def test_veli_post_atomic_on_conflict_and_put_bool_and_get_readonly(self):
        existing_v = OgrenciVeli.objects.create(
            ogrenci=self.ogrenci, veli_turu='anne', ad='Ayşe', soyad='Işık',
            telefon='05321112233', varsayilan=True, telefonlar=[],
        )
        # GET must not write telefonlar to DB
        with CaptureQueriesContext(connection) as ctx:
            res_get = self.client.get(f'/ogrenciler/api/{self.ogrenci.id}/veliler/', **self.headers)
        self.assertEqual(res_get.status_code, 200)
        self.assertIn('kisi_id', res_get.json()['veliler'][0])
        writes = [q['sql'] for q in ctx if 'UPDATE "ogrenci_veli"' in q['sql']]
        self.assertEqual(writes, [], f'GET mutated ogrenci_veli: {writes}')

        # POST KimlikConflictError must roll back clearing varsayilan=True on existing_v
        from apps.kimlik.exceptions import KimlikConflictError
        with patch(
            'apps.kimlik.application.kisi_service.KisiService.link_veli',
            side_effect=KimlikConflictError('Çakışma', code='phone_conflict'),
        ):
            res_conflict = self.client.post(
                f'/ogrenciler/api/{self.ogrenci.id}/veliler/',
                data=json.dumps({
                    'ad': 'Mehmet', 'soyad': 'Işık', 'veli_turu': 'baba',
                    'telefon': '05329998877', 'varsayilan': True,
                }),
                content_type='application/json',
                **self.headers,
            )
        self.assertEqual(res_conflict.status_code, 409)
        existing_v.refresh_from_db()
        self.assertTrue(existing_v.varsayilan)

        # PUT varsayilan: "false" must become False, not truthy True
        res_put = self.client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/veliler/{existing_v.id}/',
            data=json.dumps({'varsayilan': 'false'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res_put.status_code, 200, res_put.content)
        existing_v.refresh_from_db()
        self.assertFalse(existing_v.varsayilan)

    def test_meta_wa_reviewer_cannot_manage_student_photo(self):
        reviewer = User.objects.create_user(username='aud_wa_rev', password='x', is_staff=True)
        UserRole.objects.create(
            user=reviewer,
            role=Role.objects.get(code='meta_wa_reviewer'),
            kurum=self.kurum,
            must_change_password=False,
        )
        c = Client()
        c.force_login(reviewer)
        buf = BytesIO()
        Image.new('RGB', (16, 16), color=(0, 97, 166)).save(buf, format='JPEG')
        img = SimpleUploadedFile('test.jpg', buf.getvalue(), content_type='image/jpeg')
        res = c.post(f'/ogrenciler/api/{self.ogrenci.id}/profil-foto/', {'foto': img}, **self.headers)
        self.assertEqual(res.status_code, 403, res.content)

    def test_backup_resources_include_notes_and_audit(self):
        db_spec = next(r for r in RESOURCES if r.code == 'ogrenci.kayitlar')
        models_list = db_spec.config['models']
        self.assertIn('ogrenci.OgrenciNot', models_list)
        self.assertIn('ogrenci.OgrenciNotAuditLog', models_list)

    def test_csv_export_neutralizes_formula_injection(self):
        col = ExportColumn(key='ad', label='Ad', type='text')
        for payload in ('=CMD|calc!A0', '+1+1', '-2+3', '@SUM(A1)'):
            out = CsvExportService._csv_cell(payload, col, decimal_comma=True)
            self.assertTrue(out.startswith("'"), f'Formula not escaped: {payload} -> {out}')

    def test_whitespace_name_and_non_string_telefon_handled(self):
        errors = OgrenciService()._validate({'kurum_id': self.kurum.id, 'sube_id': self.sube.id, 'ad': '   ', 'soyad': 'Test'})
        self.assertIn('ad', errors or {})
        phones = normalize_telefonlar([{'numara': 5321112233, 'etiket': 'Cep'}])
        self.assertEqual(len(phones), 1)
        self.assertEqual(phones[0]['numara'], '5321112233')

    def test_contract_notes_turkish_folding(self):
        Sozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, ogrenci=self.ogrenci, egitim_yili=self.yil,
            sozlesme_no='AUD-NOT-1', paket_adi='Test',
            baslangic_tarihi=date.today(), bitis_tarihi=date.today(),
            brut_tutar=100, net_tutar=100, taksit_sayisi=1, durum=SozlesmeDurum.AKTIF,
            notlar_json=[{'id': 'n1', 'tip': 'genel', 'text': 'İletişim için Işık velisi arandı', 'created_at': '2026-01-01T10:00:00+03:00'}],
        )
        found = list_merged_notes(self.ogrenci, q='İLETİŞİM')
        self.assertEqual(len(found), 1)
        found2 = list_merged_notes(self.ogrenci, q='ışık')
        self.assertEqual(len(found2), 1)

    def test_akademik_api_no_n_plus_one(self):
        for idx, yil in enumerate((self.yil, self.yil2)):
            if yil != self.yil:
                OgrenciKayit.objects.create(
                    ogrenci=self.ogrenci, kurum=self.kurum, sube=self.sube,
                    egitim_yili=yil, aktif_mi=True,
                )
            Sozlesme.objects.create(
                kurum=self.kurum, sube=self.sube, ogrenci=self.ogrenci, egitim_yili=yil,
                sozlesme_no=f'AUD-AK-{idx}', paket_adi='P',
                baslangic_tarihi=date.today(), bitis_tarihi=date.today(),
                brut_tutar=100, net_tutar=100, taksit_sayisi=1, durum=SozlesmeDurum.AKTIF,
            )
        with CaptureQueriesContext(connection) as ctx2:
            r2 = self.client.get(f'/ogrenciler/api/{self.ogrenci.id}/akademik/', **self.headers)
        self.assertEqual(r2.status_code, 200)

        yil3 = EgitimYili.objects.create(baslangic_yil=2027, bitis_yil=2028, aktif_mi=True)
        OgrenciKayit.objects.create(
            ogrenci=self.ogrenci, kurum=self.kurum, sube=self.sube,
            egitim_yili=yil3, aktif_mi=True,
        )
        Sozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, ogrenci=self.ogrenci, egitim_yili=yil3,
            sozlesme_no='AUD-AK-2', paket_adi='P',
            baslangic_tarihi=date.today(), bitis_tarihi=date.today(),
            brut_tutar=100, net_tutar=100, taksit_sayisi=1, durum=SozlesmeDurum.AKTIF,
        )
        with CaptureQueriesContext(connection) as ctx3:
            r3 = self.client.get(f'/ogrenciler/api/{self.ogrenci.id}/akademik/', **self.headers)
        self.assertEqual(r3.status_code, 200)
        self.assertLessEqual(
            len(ctx3), len(ctx2),
            f'N+1 in akademik API: 2 kayit={len(ctx2)} SQL, 3 kayit={len(ctx3)} SQL',
        )

    def test_unique_varsayilan_veli_db_constraint_and_legacy_mapping(self):
        from django.db import IntegrityError, transaction
        from apps.ogrenci.application.veli_contact import ensure_legacy_veli_record

        OgrenciVeli.objects.create(
            ogrenci=self.ogrenci, veli_turu='anne', ad='A', soyad='B',
            telefon='05321112233', varsayilan=True,
        )
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                OgrenciVeli.objects.create(
                    ogrenci=self.ogrenci, veli_turu='baba', ad='C', soyad='D',
                    telefon='05321112244', varsayilan=True,
                )

        o2 = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Legacy', soyad='Test',
            veli_ad_soyad='Ahmet Amca', veli_telefon='05331112233',
            veli_yakinlik='amca', aktif_mi=True,
        )
        o2.veli_yakinlik = 'amca'
        v = ensure_legacy_veli_record(o2)
        self.assertIsNotNone(v)
        self.assertEqual(v.veli_turu, 'dayi_amca')

    def test_non_finans_user_cannot_see_contract_metadata_or_price(self):
        from apps.egitim_paketleri.models import EkHizmet
        from apps.ogrenci.domain.models import OgrenciEkHizmet
        from apps.roller.models import Permission, RolePermission

        eh = EkHizmet.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.yil,
            ad='Koçluk Audit', kod='KOC-AUD', hizmet_turu='kocluk',
            brut_fiyat=1500, kdv_orani=0,
        )
        OgrenciEkHizmet.objects.create(
            ogrenci=self.ogrenci, ek_hizmet=eh, egitim_yili=self.yil,
            fiyat=1500, aktif_mi=True,
        )
        Sozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, ogrenci=self.ogrenci, egitim_yili=self.yil,
            sozlesme_no='AUD-FIN-HIDE', paket_adi='P',
            baslangic_tarihi=date.today(), bitis_tarihi=date.today(),
            brut_tutar=1500, net_tutar=1500, taksit_sayisi=1, durum=SozlesmeDurum.AKTIF,
        )

        reader = User.objects.create_user(username='aud_ogr_only', password='x')
        role = Role.objects.create(code='aud_ogr_only_r', name='Only Ogr')
        perm, _ = Permission.objects.get_or_create(
            code='ogrenci.read',
            defaults={'name': 'ogrenci.read', 'module': 'ogrenci', 'permission_type': 'read'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.create(user=reader, role=role, kurum=self.kurum, must_change_password=False)
        Personel.objects.create(
            user=reader, kurum=self.kurum, sube=self.sube, ad='Read', soyad='Only', aktif_mi=True,
        )

        c = Client()
        c.force_login(reader)
        detail = c.get(f'/ogrenciler/api/{self.ogrenci.id}/', **self.headers)
        self.assertEqual(detail.status_code, 200)
        self.assertNotIn('fiyat', detail.json()['ek_hizmetler'][0])
        for k in detail.json().get('egitim_kalemleri', []):
            self.assertIsNone(k['sozlesme_id'])
            self.assertEqual(k['sozlesme_no'], '')

        ak = c.get(f'/ogrenciler/api/{self.ogrenci.id}/akademik/', **self.headers)
        self.assertEqual(ak.status_code, 200)
        for row in ak.json()['kayitlar']:
            for k in row.get('kalemler', []):
                self.assertIsNone(k['sozlesme_id'])
                self.assertEqual(k['sozlesme_no'], '')
                self.assertEqual(k['durum'], '')

    def test_ogrenci_export_requires_export_or_manage_permission(self):
        from apps.roller.models import Permission, RolePermission

        def make_user(username, role_obj):
            u = User.objects.create_user(username=username, password='x')
            UserRole.objects.create(user=u, role=role_obj, kurum=self.kurum, must_change_password=False)
            Personel.objects.create(
                user=u, kurum=self.kurum, sube=self.sube, ad='Exp', soyad=username, aktif_mi=True,
            )
            c = Client()
            c.force_login(u)
            return c

        # Seed edilmiş düşük yetkili roller dışa aktaramaz (403)
        for role_code in ('sekreter', 'koc', 'ogretmen', 'egitim_yoneticisi', 'okuyucu'):
            with self.subTest(denied_role=role_code):
                c = make_user(f'exp_deny_{role_code}', Role.objects.get(code=role_code))
                res = c.get('/ogrenciler/api/export/?format=csv', **self.headers)
                self.assertEqual(res.status_code, 403, res.content)

        # Seed edilmiş yetkili roller dışa aktarabilir (200)
        for role_code in ('kurum_yoneticisi', 'sube_yoneticisi', 'muhasebe'):
            with self.subTest(allowed_role=role_code):
                c = make_user(f'exp_ok_{role_code}', Role.objects.get(code=role_code))
                res = c.get('/ogrenciler/api/export/?format=csv', **self.headers)
                self.assertEqual(res.status_code, 200, res.content)

        # Özel rolde sadece ogrenci.export izni varsa da dışa aktarabilir (200)
        custom_role = Role.objects.create(code='aud_export_only_r', name='Only Export')
        exp_perm = Permission.objects.get(code='ogrenci.export')
        RolePermission.objects.get_or_create(role=custom_role, permission=exp_perm)
        c_custom = make_user('exp_custom', custom_role)
        res_custom = c_custom.get('/ogrenciler/api/export/?format=csv', **self.headers)
        self.assertEqual(res_custom.status_code, 200, res_custom.content)
