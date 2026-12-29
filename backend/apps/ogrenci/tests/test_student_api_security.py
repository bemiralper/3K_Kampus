"""Öğrenci API kimlik doğrulama, RBAC, kiracı izolasyonu ve CSRF güvenlik testleri."""
from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.roller.seed import ensure_default_roles
from apps.sube.domain.models import Sube

User = get_user_model()


class StudentApiSecurityTests(TestCase):
    def setUp(self):
        ensure_default_roles()
        self.kurum = Kurum.objects.create(ad='Sec Kurum', kod='SECK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='SECK-M')
        self.other_kurum = Kurum.objects.create(ad='Other Kurum', kod='OTHK')
        self.other_sube = Sube.objects.create(kurum=self.other_kurum, ad='Other', kod='OTHK-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.ogrenci = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Test',
            soyad='Ogrenci',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.ogrenci,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.yil,
            aktif_mi=True,
        )
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }
        self.anon = Client()

    def _create_user_with_perms(self, username: str, perm_codes: list[str], *, kurum=None):
        user = User.objects.create_user(username=username, password='x', is_staff=True)
        role = Role.objects.create(code=f'role_{username}', name=f'Role {username}')
        for code in perm_codes:
            perm, _ = Permission.objects.get_or_create(
                code=code,
                defaults={
                    'name': code,
                    'module': code.split('.')[0],
                    'permission_type': code.split('.')[1] if '.' in code else 'read',
                },
            )
            RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.create(
            user=user,
            role=role,
            kurum=kurum or self.kurum,
            must_change_password=False,
        )
        from apps.personel.domain.models import Personel
        target_kurum = kurum or self.kurum
        target_sube = self.other_sube if target_kurum == self.other_kurum else self.sube
        Personel.objects.create(
            user=user,
            kurum=target_kurum,
            sube=target_sube,
            ad='Test',
            soyad=username,
            aktif_mi=True,
        )
        return user

    def test_anonymous_rejected_on_all_student_list_and_option_endpoints(self):
        endpoints = [
            '/ogrenciler/api/list/',
            '/ogrenciler/api/search/?q=te',
            '/ogrenciler/api/export/',
            '/ogrenciler/api/filter-options/',
            f'/ogrenciler/api/{self.ogrenci.id}/akademik/',
            '/ogrenciler/api/kayit-turleri/',
            '/ogrenciler/api/cinsiyet-secenekleri/',
            f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/',
        ]
        for url in endpoints:
            with self.subTest(url=url):
                res = self.anon.get(url, **self.headers)
                self.assertIn(res.status_code, (401, 403), f'{url} -> {res.status_code}')

    def test_ogrenci_only_user_cannot_access_finans_ozet(self):
        user = self._create_user_with_perms('ogr_only', ['ogrenci.read'])
        client = Client()
        client.force_login(user)
        res = client.get(f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/', **self.headers)
        self.assertEqual(res.status_code, 403)

    def test_finans_user_can_access_finans_ozet(self):
        user = self._create_user_with_perms('ogr_fin', ['ogrenci.read', 'finans.read'])
        client = Client()
        client.force_login(user)
        res = client.get(f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content)

    def test_authorized_user_can_list_and_get_filter_options(self):
        user = self._create_user_with_perms('ogr_reader', ['ogrenci.read'])
        client = Client()
        client.force_login(user)
        list_res = client.get('/ogrenciler/api/list/', **self.headers)
        self.assertEqual(list_res.status_code, 200, list_res.content)
        self.assertTrue(list_res.json().get('success'))
        opt_res = client.get('/ogrenciler/api/filter-options/', **self.headers)
        self.assertEqual(opt_res.status_code, 200, opt_res.content)

    def test_cross_tenant_header_spoofing_blocked(self):
        user = self._create_user_with_perms('other_tenant', ['ogrenci.read'], kurum=self.other_kurum)
        client = Client()
        client.force_login(user)
        res = client.get('/ogrenciler/api/list/', **self.headers)
        self.assertEqual(res.status_code, 403)
        res_fin = client.get(f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/', **self.headers)
        self.assertEqual(res_fin.status_code, 403)

    def test_delete_enforces_csrf(self):
        user = self._create_user_with_perms('ogr_del', ['ogrenci.read', 'ogrenci.write'])
        client = Client(enforce_csrf_checks=True)
        client.force_login(user)
        res = client.delete(f'/ogrenciler/api/{self.ogrenci.id}/delete/', **self.headers)
        self.assertEqual(res.status_code, 403)
        self.ogrenci.refresh_from_db()
        self.assertTrue(self.ogrenci.aktif_mi)

    def test_detail_mutations_enforce_csrf(self):
        user = self._create_user_with_perms(
            'ogr_mut',
            ['ogrenci.read', 'ogrenci.write', 'ogrenci.notes'],
        )
        client = Client(enforce_csrf_checks=True)
        client.force_login(user)
        cases = [
            ('put', f'/ogrenciler/api/{self.ogrenci.id}/', {'ad': 'Hack'}),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/veliler/', {'ad': 'A', 'soyad': 'B'}),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/adresler/', {'baslik': 'Ev', 'adres': 'X'}),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/notlar/', {'icerik': 'Test'}),
            ('post', f'/ogrenciler/api/{self.ogrenci.id}/portal-account/', {'action': 'create', 'username': 'hack'}),
        ]
        for method, url, payload in cases:
            with self.subTest(method=method, url=url):
                res = getattr(client, method)(
                    url,
                    data=payload,
                    content_type='application/json',
                    **self.headers,
                )
                self.assertEqual(res.status_code, 403, f'{method} {url} -> {res.status_code}')

    def test_search_requires_ogrenci_read_permission(self):
        no_perm = self._create_user_with_perms('no_ogr_perm', ['finans.read'])
        client = Client()
        client.force_login(no_perm)
        res = client.get('/ogrenciler/api/search/?q=te', **self.headers)
        self.assertEqual(res.status_code, 403)

    def test_profil_foto_rejects_spoofed_image(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        user = self._create_user_with_perms('ogr_photo', ['ogrenci.read', 'ogrenci.write'])
        client = Client()
        client.force_login(user)
        fake = SimpleUploadedFile('evil.jpg', b'not a real image at all', content_type='image/jpeg')
        res = client.post(
            f'/ogrenciler/api/{self.ogrenci.id}/profil-foto/',
            {'foto': fake},
            **self.headers,
        )
        self.assertEqual(res.status_code, 400, res.content)
        self.ogrenci.refresh_from_db()
        self.assertFalse(bool(self.ogrenci.profil_foto))

    def test_finans_ozet_avoids_n_plus_one_and_returns_dagitim(self):
        from datetime import date, timedelta
        from django.db import connection
        from django.test.utils import CaptureQueriesContext
        from apps.odeme_takip.domain.models import Sozlesme, Taksit, Tahsilat, TahsilatDagitim
        from apps.odeme_takip.domain.enums import SozlesmeDurum, TaksitDurum, TahsilatDurum, TahsilatTuru

        user = self._create_user_with_perms('ogr_fin_n1', ['ogrenci.read', 'finans.read'])
        created_contracts = []
        for idx in range(3):
            s = Sozlesme.objects.create(
                kurum=self.kurum,
                sube=self.sube,
                ogrenci=self.ogrenci,
                egitim_yili=self.yil,
                sozlesme_no=f'TEST-N1-{idx}',
                paket_adi=f'Paket {idx}',
                baslangic_tarihi=date.today() - timedelta(days=30),
                bitis_tarihi=date.today() + timedelta(days=180),
                brut_tutar=3000,
                net_tutar=3000,
                taksit_sayisi=2,
                durum=SozlesmeDurum.AKTIF,
            )
            t1 = Taksit.objects.create(
                sozlesme=s,
                taksit_no=1,
                vade_tarihi=date.today() - timedelta(days=5),
                tutar=1500,
                odenen_tutar=500,
                kalan_tutar=1000,
                durum=TaksitDurum.KISMI_ODENDI,
            )
            Taksit.objects.create(
                sozlesme=s,
                taksit_no=2,
                vade_tarihi=date.today() + timedelta(days=25),
                tutar=1500,
                odenen_tutar=0,
                kalan_tutar=1500,
                durum=TaksitDurum.BEKLEMEDE,
            )
            th = Tahsilat.objects.create(
                sozlesme=s,
                tutar=500,
                tahsilat_tarihi=date.today(),
                durum=TahsilatDurum.AKTIF,
                tahsilat_turu=TahsilatTuru.NORMAL,
            )
            TahsilatDagitim.objects.create(tahsilat=th, taksit=t1, tutar=500)
            created_contracts.append(s)

        client = Client()
        client.force_login(user)
        with CaptureQueriesContext(connection) as ctx_three:
            res = client.get(f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(body['ozet']['toplam_sozlesme'], 3)
        self.assertEqual(body['ozet']['vadesi_gecen_sayisi'], 3)
        self.assertEqual(body['ozet']['vadesi_gecen_toplam'], 3000.0)
        self.assertEqual(body['ozet']['toplam_odenen'], 1500.0)
        self.assertEqual(body['ozet']['toplam_kalan'], 7500.0)
        first_dagitim = body['sozlesmeler'][0]['tahsilatlar'][0]['dagitim']
        self.assertEqual(first_dagitim, [{'taksit_no': 1, 'tutar': 500.0}])

        # Add 2 more contracts and verify query count stays O(1) constant (no N+1)
        for idx in range(3, 5):
            s = Sozlesme.objects.create(
                kurum=self.kurum,
                sube=self.sube,
                ogrenci=self.ogrenci,
                egitim_yili=self.yil,
                sozlesme_no=f'TEST-N1-{idx}',
                paket_adi=f'Paket {idx}',
                baslangic_tarihi=date.today() - timedelta(days=30),
                bitis_tarihi=date.today() + timedelta(days=180),
                brut_tutar=3000,
                net_tutar=3000,
                taksit_sayisi=2,
                durum=SozlesmeDurum.AKTIF,
            )
            t1 = Taksit.objects.create(
                sozlesme=s,
                taksit_no=1,
                vade_tarihi=date.today() - timedelta(days=5),
                tutar=1500,
                odenen_tutar=500,
                kalan_tutar=1000,
                durum=TaksitDurum.KISMI_ODENDI,
            )
            th = Tahsilat.objects.create(
                sozlesme=s,
                tutar=500,
                tahsilat_tarihi=date.today(),
                durum=TahsilatDurum.AKTIF,
                tahsilat_turu=TahsilatTuru.NORMAL,
            )
            TahsilatDagitim.objects.create(tahsilat=th, taksit=t1, tutar=500)

        with CaptureQueriesContext(connection) as ctx_five:
            res2 = client.get(f'/ogrenciler/api/{self.ogrenci.id}/finans-ozet/', **self.headers)
        self.assertEqual(res2.status_code, 200, res2.content)
        self.assertEqual(res2.json()['ozet']['toplam_sozlesme'], 5)
        self.assertLessEqual(
            len(ctx_five),
            len(ctx_three),
            f'N+1 detected: 3 contracts={len(ctx_three)} SQL, 5 contracts={len(ctx_five)} SQL',
        )

    def test_drawer_validation_and_phone_dedupe(self):
        import json
        from apps.ogrenci.domain.models import OgrenciVeli

        user = self._create_user_with_perms('ogr_val', ['ogrenci.read', 'ogrenci.write'])
        client = Client()
        client.force_login(user)

        # Student PUT: reject bad email and short phone
        r_email = client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/',
            data=json.dumps({'ad': 'Test', 'soyad': 'Ogrenci', 'email': 'not-an-email'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_email.status_code, 400, r_email.content)
        self.assertIn('email', r_email.json().get('errors', {}))

        r_phone = client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/',
            data=json.dumps({'ad': 'Test', 'soyad': 'Ogrenci', 'telefon': '123'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_phone.status_code, 400, r_phone.content)
        self.assertIn('telefon', r_phone.json().get('errors', {}))

        # Veli POST: reject bad TC, email, veli_turu, and phone
        bad_cases = [
            {'ad': 'A', 'soyad': 'B', 'veli_turu': 'anne', 'tc_kimlik_no': '999'},
            {'ad': 'A', 'soyad': 'B', 'veli_turu': 'anne', 'email': 'bad@'},
            {'ad': 'A', 'soyad': 'B', 'veli_turu': 'uzayli'},
            {'ad': 'A', 'soyad': 'B', 'veli_turu': 'anne', 'telefon': '123'},
        ]
        for payload in bad_cases:
            with self.subTest(payload=payload):
                res = client.post(
                    f'/ogrenciler/api/{self.ogrenci.id}/veliler/',
                    data=json.dumps(payload),
                    content_type='application/json',
                    **self.headers,
                )
                self.assertEqual(res.status_code, 400, res.content)

        # Veli POST: deduplicates (551), 0551, and +90 551 into ONE phone entry
        res_ok = client.post(
            f'/ogrenciler/api/{self.ogrenci.id}/veliler/',
            data=json.dumps({
                'ad': 'Ali',
                'soyad': 'Veli',
                'veli_turu': 'baba',
                'telefonlar': [
                    {'numara': '(551) 111 22 33', 'etiket': 'Cep', 'whatsapp_varsayilan': True},
                    {'numara': '05511112233', 'etiket': 'Ev', 'whatsapp_varsayilan': False},
                    {'numara': '+90 551 111 22 33', 'etiket': 'Is', 'whatsapp_varsayilan': False},
                ],
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res_ok.status_code, 201, res_ok.content)
        phones = res_ok.json()['veli']['telefonlar']
        self.assertEqual(len(phones), 1, phones)

        # Veli PUT: reject invalid TC / email / veli_turu
        veli = OgrenciVeli.objects.get(pk=res_ok.json()['veli']['id'])
        r_bad_put = client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/veliler/{veli.id}/',
            data=json.dumps({'tc_kimlik_no': '999'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_bad_put.status_code, 400, r_bad_put.content)
        r_bad_type = client.put(
            f'/ogrenciler/api/{self.ogrenci.id}/veliler/{veli.id}/',
            data=json.dumps({'veli_turu': 'uzayli'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(r_bad_type.status_code, 400, r_bad_type.content)
        veli.refresh_from_db()
        self.assertEqual(veli.veli_turu, 'baba')
