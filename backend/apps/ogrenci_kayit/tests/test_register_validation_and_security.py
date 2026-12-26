"""Doğrudan kayıt, telefon normalizasyonu, yaş sınırı ve tenant izolasyonu testleri."""
import json

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.egitim_paketleri.models import EkHizmet
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import OgrenciVeli
from apps.ogrenci_kayit.domain.models import WizardDraft
from apps.ogrenci_kayit.interfaces.views import normalize_phone
from apps.roller.models import Role, UserRole
from apps.roller.seed import ensure_default_roles
from apps.sube.domain.models import Sube

User = get_user_model()


class RegisterValidationAndSecurityTests(TestCase):
    def setUp(self):
        ensure_default_roles()
        self.kurum = Kurum.objects.create(ad="Kayıt Test Kurum", kod="KTK")
        self.sube = Sube.objects.create(kurum=self.kurum, ad="Merkez", kod="KTK-M")
        self.other_kurum = Kurum.objects.create(ad="Diğer Kurum", kod="DTK")
        self.other_sube = Sube.objects.create(kurum=self.other_kurum, ad="Diğer", kod="DTK-M")

        self.ey = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad="8. Sınıf", kod="8",
        )
        self.other_seviye = SinifSeviyesi.objects.create(
            kurum=self.other_kurum, sube=self.other_sube, ad="8. Sınıf", kod="8",
        )
        self.hizmet = EkHizmet.objects.create(
            ad="Koçluk",
            kod="KOC",
            hizmet_turu="kocluk",
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            brut_fiyat=500,
            kdv_orani=10,
        )
        self.other_hizmet = EkHizmet.objects.create(
            ad="Diğer Hizmet",
            kod="DGR",
            hizmet_turu="kocluk",
            kurum=self.other_kurum,
            sube=self.other_sube,
            egitim_yili=self.ey,
            brut_fiyat=500,
            kdv_orani=10,
        )

        self.user = User.objects.create_user(
            username="kayit_sec_user", password="x", first_name="Deniz", last_name="Test",
        )
        UserRole.objects.create(
            user=self.user,
            role=Role.objects.get(code="kurum_yoneticisi"),
            kurum=self.kurum,
            must_change_password=False,
        )
        self.client = Client()
        self.client.force_login(self.user)
        self.headers = {
            "HTTP_X_KURUM_ID": str(self.kurum.id),
            "HTTP_X_SUBE_ID": str(self.sube.id),
            "HTTP_X_EGITIMYILI_ID": str(self.ey.id),
        }

    def _base_payload(self, **overrides):
        payload = {
            "student": {
                "tc_kimlik_no": "12345678901",
                "ad": "Elif",
                "soyad": "Yılmaz",
                "dogum_tarihi": "2010-05-10",
                "telefon": "+90 551 679 75 49",
                "email": "elif@example.com",
            },
            "enrollment": {
                "egitim_yili": self.ey.id,
                "sinif_seviyesi": self.seviye.id,
            },
            "address": {},
            "guardians": [],
            "package": {"ek_hizmet_ids": [self.hizmet.id]},
            "veliSecimi": "add",
        }
        payload.update(overrides)
        return payload

    def _post(self, payload):
        return self.client.post(
            "/api/ogrenci-kayit/register/",
            data=json.dumps(payload),
            content_type="application/json",
            **self.headers,
        )

    def test_normalize_phone_tr_prefixes(self):
        self.assertEqual(normalize_phone("+90 551 679 75 49"), "05516797549")
        self.assertEqual(normalize_phone("0090 532 111 22 33"), "05321112233")
        self.assertEqual(normalize_phone("(530) 882 71 98"), "05308827198")
        self.assertEqual(normalize_phone("5308827198"), "05308827198")

    def test_rejects_invalid_student_tc_email_phone(self):
        bad_tc = self._base_payload()
        bad_tc["student"]["tc_kimlik_no"] = "12345"
        self.assertEqual(self._post(bad_tc).status_code, 400)

        bad_email = self._base_payload()
        bad_email["student"]["email"] = "not-an-email"
        self.assertEqual(self._post(bad_email).status_code, 400)

        bad_phone = self._base_payload()
        bad_phone["student"]["telefon"] = "1234"
        self.assertEqual(self._post(bad_phone).status_code, 400)

    def test_under_18_cannot_be_self_guardian(self):
        payload = self._base_payload(veliSecimi="self")
        payload["student"]["dogum_tarihi"] = "2012-01-01"
        res = self._post(payload)
        self.assertEqual(res.status_code, 400)
        self.assertIn("18", res.json().get("detail", ""))

    def test_guardian_sms_bildirimleri_persisted(self):
        payload = self._base_payload(
            guardians=[
                {
                    "tc_kimlik_no": "98765432109",
                    "ad": "Mehmet",
                    "soyad": "Yılmaz",
                    "telefon": "+90 532 123 45 67",
                    "email": "mehmet@example.com",
                    "sms_bildirimleri": ["duyuru", "odeme"],
                    "adres_ayni_mi": True,
                }
            ]
        )
        res = self._post(payload)
        self.assertEqual(res.status_code, 201, res.content)
        veli = OgrenciVeli.objects.get(tc_kimlik_no="98765432109")
        self.assertEqual(veli.telefon, "05321234567")
        self.assertTrue(veli.sms_tercih_kayitli)
        self.assertEqual(veli.sms_bildirimleri, ["duyuru", "odeme"])

    def test_cross_tenant_sinif_seviyesi_rejected(self):
        payload = self._base_payload()
        payload["enrollment"]["sinif_seviyesi"] = self.other_seviye.id
        self.assertEqual(self._post(payload).status_code, 400)

    def test_next_student_number_invalid_param_returns_400(self):
        res = self.client.get(
            "/api/ogrenci-kayit/next-student-number/?sinif_seviyesi=abc",
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_draft_viewset_cross_tenant_returns_404(self):
        other_draft = WizardDraft.objects.create(
            kurum_id=self.other_kurum.id,
            sube_id=self.other_sube.id,
            current_step=1,
        )
        res = self.client.get(f"/api/ogrenci-kayit/drafts/{other_draft.id}/", **self.headers)
        self.assertEqual(res.status_code, 404)
