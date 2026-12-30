"""Yönetici profil özeti, avatar ve hayalet kullanıcı (impersonation) testleri."""
from io import BytesIO
import json

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase
from PIL import Image

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sistem_yonetimi.domain.models import SystemAuditLog
from apps.sube.domain.models import Sube

User = get_user_model()


def _make_png(name: str = 'avatar.png') -> SimpleUploadedFile:
    buf = BytesIO()
    img = Image.new('RGB', (32, 32), color=(2, 98, 167))
    img.save(buf, format='PNG')
    buf.seek(0)
    return SimpleUploadedFile(name, buf.read(), content_type='image/png')


class ProfileAndImpersonationTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Test Kurum', kod='TST')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='TST-M')
        self.yil, _ = EgitimYili.objects.get_or_create(
            baslangic_yil=2025,
            bitis_yil=2026,
            defaults={'aktif_mi': True},
        )

        self.superadmin = User.objects.create_superuser(
            'superadmin', 'super@test.com', 'Pass1234!', first_name='Taner', last_name='Alper',
        )

        self.admin_role, _ = Role.objects.get_or_create(
            code='kurum_yoneticisi',
            defaults={'name': 'Kurum Yöneticisi', 'level': 10, 'is_system_role': True},
        )
        sistem_perm, _ = Permission.objects.get_or_create(
            code='sistem.admin',
            defaults={'name': 'Sistem Yönetici', 'module': 'sistem', 'permission_type': 'manage'},
        )
        RolePermission.objects.get_or_create(role=self.admin_role, permission=sistem_perm)

        self.sys_admin = User.objects.create_user(
            'sysadmin', 'sys@test.com', 'Pass1234!', first_name='Sistem', last_name='Yöneticisi',
        )
        self.sys_admin_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Sistem',
            soyad='Yöneticisi',
            user=self.sys_admin,
            aktif_mi=True,
        )
        UserRole.objects.create(user=self.sys_admin, role=self.admin_role, kurum=self.kurum)

        self.koc_role, _ = Role.objects.get_or_create(
            code='koc',
            defaults={'name': 'Koç', 'level': 100, 'is_system_role': True},
        )
        self.coach_user = User.objects.create_user(
            'koc.ali', 'ali@test.com', 'Pass1234!', first_name='Ali', last_name='Kaya',
        )
        self.coach_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ali',
            soyad='Kaya',
            email='ali@test.com',
            user=self.coach_user,
            aktif_mi=True,
        )
        UserRole.objects.create(user=self.coach_user, role=self.koc_role, kurum=self.kurum)
        PersonelGorevlendirme.objects.create(
            kurum=self.kurum,
            personel=self.coach_personel,
            egitim_yili=self.yil,
            gorev_sube=self.sube,
            rol=self.koc_role,
            aktif_mi=True,
        )

    def test_superadmin_avatar_and_phone_without_personel(self):
        self.client.force_login(self.superadmin)
        upload = self.client.post('/auth/api/me/avatar/', {'fotograf': _make_png()})
        self.assertEqual(upload.status_code, 200)
        self.assertTrue(upload.json()['user']['personel_fotograf'])

        patch = self.client.patch(
            '/auth/api/me/',
            data=json.dumps({
                'username': 'superadmin',
                'first_name': 'Taner',
                'last_name': 'Alper',
                'email': 'super@test.com',
                'telefon': '02121112233',
                'cep_telefon': '05321112233',
            }),
            content_type='application/json',
        )
        self.assertEqual(patch.status_code, 200)
        self.assertEqual(patch.json()['user']['personel_telefon'], '05321112233')

        delete = self.client.delete('/auth/api/me/avatar/')
        self.assertEqual(delete.status_code, 200)
        self.assertIsNone(delete.json()['user']['personel_fotograf'])

    def test_profile_summary_returns_real_scope_and_logs(self):
        SystemAuditLog.objects.create(
            user=self.superadmin,
            module='auth',
            action='LOGIN',
            description='Test giriş',
            ip_address='127.0.0.1',
            user_agent='Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)',
        )
        self.client.force_login(self.superadmin)
        res = self.client.get('/auth/api/profile-summary/')
        self.assertEqual(res.status_code, 200)
        summary = res.json()['summary']
        self.assertTrue(summary['permissions_summary']['is_full_admin'])
        self.assertGreaterEqual(len(summary['accessible_scope']['kurumlar']), 1)
        self.assertGreaterEqual(len(summary['accessible_scope']['subeler']), 1)
        self.assertIn('idle_timeout_minutes', summary['security_stats'])
        self.assertTrue(any(log['ip_adresi'] == '127.0.0.1' for log in summary['activity_logs']))

    def test_superadmin_can_impersonate_coach_and_return(self):
        self.client.force_login(self.superadmin)

        cands = self.client.get('/auth/api/impersonate/candidates/')
        self.assertEqual(cands.status_code, 200)
        ids = [item['personel_id'] for item in cands.json()['candidates']]
        self.assertIn(self.coach_personel.id, ids)

        start = self.client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'personel_id': self.coach_personel.id}),
            content_type='application/json',
        )
        self.assertEqual(start.status_code, 200)
        body = start.json()
        self.assertEqual(body['redirect_path'], '/coach/dashboard')
        self.assertEqual(body['user']['username'], 'koc.ali')
        self.assertTrue(body['user']['impersonation']['active'])
        self.assertEqual(body['user']['impersonation']['original_username'], 'superadmin')
        self.assertFalse(body['user']['can_impersonate'])

        me = self.client.get('/auth/api/me/').json()['user']
        self.assertEqual(me['username'], 'koc.ali')
        self.assertTrue(me['impersonation']['active'])

        stop = self.client.post('/auth/api/impersonate/stop/')
        self.assertEqual(stop.status_code, 200)
        stop_body = stop.json()
        self.assertEqual(stop_body['user']['username'], 'superadmin')
        self.assertIsNone(stop_body['user']['impersonation'])
        self.assertTrue(stop_body['user']['can_impersonate'])

        self.assertTrue(
            SystemAuditLog.objects.filter(action='IMPERSONATE_START', user=self.superadmin).exists()
        )
        self.assertTrue(
            SystemAuditLog.objects.filter(action='IMPERSONATE_STOP', user=self.superadmin).exists()
        )

    def test_sistem_admin_can_impersonate_staff_but_not_superuser(self):
        self.client.force_login(self.sys_admin)

        ok = self.client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'personel_id': self.coach_personel.id}),
            content_type='application/json',
        )
        self.assertEqual(ok.status_code, 200)
        self.client.post('/auth/api/impersonate/stop/')

        # Süper admin için personel kaydı olsa bile sistem.admin hesabı girememeli
        super_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Taner',
            soyad='Alper',
            user=self.superadmin,
            aktif_mi=True,
        )
        blocked = self.client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'personel_id': super_personel.id}),
            content_type='application/json',
        )
        self.assertEqual(blocked.status_code, 403)

    def test_regular_coach_cannot_impersonate_or_switch_to_admin(self):
        self.client.force_login(self.coach_user)
        cands = self.client.get('/auth/api/impersonate/candidates/')
        self.assertEqual(cands.status_code, 403)

        start = self.client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'personel_id': self.sys_admin_personel.id}),
            content_type='application/json',
        )
        self.assertEqual(start.status_code, 403)

        portal = self.client.post(
            '/auth/api/portal/',
            data=json.dumps({'portal': 'admin'}),
            content_type='application/json',
        )
        self.assertEqual(portal.status_code, 403)

    def test_sistem_admin_can_switch_between_admin_coach_and_muhasebe(self):
        self.client.force_login(self.sys_admin)
        for code in ('coach', 'muhasebe', 'admin'):
            res = self.client.post(
                '/auth/api/portal/',
                data=json.dumps({'portal': code}),
                content_type='application/json',
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()['user']['active_portal'], code)

    def test_impersonation_roundtrip_with_csrf_and_must_change_password(self):
        ur = UserRole.objects.get(user=self.coach_user)
        ur.must_change_password = True
        ur.save(update_fields=['must_change_password'])

        csrf_client = Client(enforce_csrf_checks=True)
        csrf_client.force_login(self.superadmin)
        me_res = csrf_client.get('/auth/api/me/')
        csrf_token = me_res.cookies['lms_csrftoken'].value

        start = csrf_client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'personel_id': self.coach_personel.id}),
            content_type='application/json',
            HTTP_X_CSRFTOKEN=csrf_token,
        )
        self.assertEqual(start.status_code, 200)
        self.assertTrue(start.json()['user']['impersonation']['active'])
        self.assertTrue(start.json()['user']['must_change_password'])

        # Tarayıcı gibi yeni döndürülen CSRF çerezini kullanarak geri dön
        new_token = start.cookies['lms_csrftoken'].value if 'lms_csrftoken' in start.cookies else csrf_token
        stop = csrf_client.post(
            '/auth/api/impersonate/stop/',
            HTTP_X_CSRFTOKEN=new_token,
        )
        self.assertEqual(stop.status_code, 200)
        self.assertEqual(stop.json()['user']['username'], 'superadmin')
        self.assertIsNone(stop.json()['user']['impersonation'])
        # Hedef personelin must_change_password bayrağı değişmemiş olmalı
        ur.refresh_from_db()
        self.assertTrue(ur.must_change_password)

    def test_superadmin_can_impersonate_student_and_return_without_password_gate(self):
        from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
        from apps.student_portal.auth import ensure_student_role
        from apps.student_portal.models import StudentPortalAccount

        student_role = ensure_student_role()
        student_user = User.objects.create_user('ogr.101', 'ogr101@test.com', 'Pass1234!')
        UserRole.objects.create(
            user=student_user, role=student_role, kurum=self.kurum, must_change_password=True,
        )
        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Zeynep', soyad='Demir', aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=ogrenci,
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.yil,
            okul_no='101',
            aktif_mi=True,
        )
        account = StudentPortalAccount.objects.create(
            kurum=self.kurum, ogrenci=ogrenci, user=student_user, is_enabled=True,
        )

        self.client.force_login(self.superadmin)
        cands = self.client.get('/auth/api/impersonate/candidates/?type=student&q=Zeynep')
        self.assertEqual(cands.status_code, 200)
        self.assertEqual(cands.json()['target_type'], 'student')
        ids = [item['ogrenci_id'] for item in cands.json()['candidates']]
        self.assertIn(ogrenci.id, ids)

        start = self.client.post(
            '/auth/api/impersonate/start/',
            data=json.dumps({'ogrenci_id': ogrenci.id}),
            content_type='application/json',
        )
        self.assertEqual(start.status_code, 200)
        body = start.json()
        self.assertEqual(body['redirect_path'], '/ogrenci')
        self.assertTrue(body['user']['impersonation']['active'])
        self.assertEqual(body['user']['impersonation']['target_type'], 'student')
        self.assertEqual(body['user']['impersonation']['target_ogrenci_id'], ogrenci.id)

        # Hayalet modda ilk şifre kapısı ve last_seen_at atlanmalı
        from django.test import RequestFactory
        from apps.student_portal.auth import resolve_student_scope

        rf = RequestFactory()
        req = rf.get('/api/student/bootstrap/')
        req.user = student_user
        req.session = self.client.session
        scope = resolve_student_scope(req)
        self.assertFalse(scope['must_change_password'])
        account.refresh_from_db()
        self.assertIsNone(account.last_seen_at)

        stop = self.client.post('/auth/api/impersonate/stop/')
        self.assertEqual(stop.status_code, 200)
        self.assertEqual(stop.json()['user']['username'], 'superadmin')
        self.assertIsNone(stop.json()['user']['impersonation'])
        self.assertTrue(
            SystemAuditLog.objects.filter(
                action='IMPERSONATE_START', user=self.superadmin,
            ).filter(metadata__target_type='student').exists()
        )
