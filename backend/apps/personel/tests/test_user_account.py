"""Personel kullanıcı hesabı çözümleme testleri."""
from django.contrib.auth import get_user_model
from django.db import connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext

from apps.kimlik.domain.models import Kisi
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel
from apps.personel.application.services import PersonelService
from apps.personel.domain.user_account import (
    personel_user_account_meta,
    personel_user_login_allowed,
    resolve_personel_user,
    resolve_personel_users_batch,
)
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()


class PersonelUserAccountTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad="Test Kurum", kod="TST")
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad="Sube A", kod="A")
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad="Sube B", kod="B")
        self.kisi = Kisi.objects.create(
            kurum=self.kurum,
            ad="Ali",
            soyad="Veli",
            tc_kimlik_no="12345678901",
            telefon="5321112233",
        )
        self.user = User.objects.create_user(
            username="12345678901",
            password="12345678901",
            first_name="Ali",
            last_name="Veli",
        )
        self.personel_a = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            kisi=self.kisi,
            ad="Ali",
            soyad="Veli",
            tc_kimlik_no="12345678901",
            cep_telefon="05321112233",
            user=self.user,
        )
        self.personel_b = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_b,
            kisi=self.kisi,
            ad="Ali",
            soyad="Veli",
            cep_telefon="05321112233",
        )

    def test_resolve_links_orphan_user_by_tc(self):
        orphan = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad="Ayse",
            soyad="Yilmaz",
            tc_kimlik_no="98765432109",
        )
        orphan_user = User.objects.create_user(username="98765432109", password="x")
        resolved = resolve_personel_user(orphan, heal_link=True)
        self.assertEqual(resolved, orphan_user)
        orphan.refresh_from_db()
        self.assertEqual(orphan.user_id, orphan_user.id)

    def test_resolve_returns_linked_user(self):
        self.assertEqual(resolve_personel_user(self.personel_a), self.user)

    def test_sibling_record_shows_shared_account(self):
        """Şube B kaydında user FK yok ama aynı TC/kisi ile A'daki hesap görünür."""
        resolved = resolve_personel_user(self.personel_b)
        self.assertEqual(resolved, self.user)
        meta = personel_user_account_meta(self.personel_b)
        self.assertTrue(meta['has_user_account'])
        self.assertTrue(meta['user_account_shared'])
        self.assertEqual(meta['user_account_owner_sube_ad'], "Sube A")
        self.personel_b.refresh_from_db()
        self.assertIsNone(self.personel_b.user_id)

    def test_toggle_passive_disables_user_login(self):
        self.assertTrue(personel_user_login_allowed(self.user))
        personel = PersonelService().toggle_active_status(self.personel_a.id)
        self.assertFalse(personel.aktif_mi)
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)
        self.assertFalse(personel_user_login_allowed(self.user))

    def test_toggle_active_enables_user_login(self):
        PersonelService().toggle_active_status(self.personel_a.id)
        personel = PersonelService().toggle_active_status(self.personel_a.id)
        self.assertTrue(personel.aktif_mi)
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)
        self.assertTrue(personel_user_login_allowed(self.user))

    def test_soft_delete_disables_user_login(self):
        PersonelService().delete(self.personel_a.id)
        self.personel_a.refresh_from_db()
        self.assertFalse(self.personel_a.aktif_mi)
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)

    def test_resolve_personel_users_batch_matches_single_resolver(self):
        orphan = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad="Ayse",
            soyad="Yilmaz",
            tc_kimlik_no="98765432109",
        )
        User.objects.create_user(username="98765432109", password="x")

        email_match = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad="Mehmet",
            soyad="Kaya",
            email="mehmet.kaya@example.com",
        )
        email_user = User.objects.create_user(
            username="mkaya",
            email="MEHMET.KAYA@example.com",
            first_name="Mehmet",
            last_name="Kaya",
            password="x",
        )
        role, _ = Role.objects.get_or_create(
            code="ogretmen",
            defaults={"name": "Öğretmen", "level": 50, "is_system_role": True},
        )
        UserRole.objects.create(user=email_user, role=role, kurum=self.kurum)

        unmatched = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad="Zeynep",
            soyad="Demir",
            email="zeynep@example.com",
        )
        other_kurum = Kurum.objects.create(ad="Diger Kurum", kod="DGR")
        other_user = User.objects.create_user(
            username="zeynep@example.com",
            email="zeynep@example.com",
            first_name="Zeynep",
            last_name="Demir",
            password="x",
        )
        UserRole.objects.create(user=other_user, role=role, kurum=other_kurum)

        items = [self.personel_a, self.personel_b, orphan, email_match, unmatched]
        batch = resolve_personel_users_batch(items)
        for p in items:
            self.assertEqual(batch[p.id], resolve_personel_user(p))

    def test_personel_list_api_constant_queries_with_unlinked_staff(self):
        admin = User.objects.create_superuser(
            username="personel_list_admin", email="padmin@example.com", password="x",
        )
        role, _ = Role.objects.get_or_create(
            code="personel_admin_test",
            defaults={"name": "Personel Admin Test", "level": 100, "is_system_role": True},
        )
        perm, _ = Permission.objects.get_or_create(
            code="personel.view",
            defaults={"name": "personel.view", "module": "personel", "permission_type": "view"},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.create(user=admin, role=role, kurum=self.kurum)

        client = Client()
        client.force_login(admin)
        headers = {
            "HTTP_X_KURUM_ID": str(self.kurum.id),
            "HTTP_X_SUBE_ID": str(self.sube_a.id),
        }

        Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad="Tek",
            soyad="Personel",
            tc_kimlik_no="10000000001",
            email="tek1@example.com",
            aktif_mi=True,
        )
        with CaptureQueriesContext(connection) as q_one:
            r1 = client.get("/personel/api/list/?show_inactive=false", **headers)
        self.assertEqual(r1.status_code, 200, r1.content)

        for i in range(2, 10):
            Personel.objects.create(
                kurum=self.kurum,
                sube=self.sube_a,
                ad=f"Personel{i}",
                soyad=f"Soyad{i}",
                tc_kimlik_no=f"1000000000{i}",
                email=f"tek{i}@example.com",
                aktif_mi=True,
            )

        with CaptureQueriesContext(connection) as q_many:
            r_many = client.get("/personel/api/list/?show_inactive=false", **headers)
        self.assertEqual(r_many.status_code, 200, r_many.content)
        self.assertGreaterEqual(len(r_many.json()["personeller"]), 10)
        self.assertEqual(len(q_many), len(q_one))
