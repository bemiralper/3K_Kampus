"""Sentry N+1 regresyon testleri — sözleşmeler, tahsilatlar ve dashboard."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.odeme_takip.domain.enums import SozlesmeDurum, TahsilatDurum, TaksitDurum
from apps.odeme_takip.domain.models import Sozlesme, Tahsilat, TahsilatDagitim, Taksit
from apps.ogrenci.domain.models import Ogrenci
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()
API = '/odeme-takip/api'


def _assign_finans_manage(user, kurum):
    role, _ = Role.objects.get_or_create(
        code='odeme_n1_test',
        defaults={'name': 'Odeme N1 Test', 'level': 100, 'is_system_role': True},
    )
    perm, _ = Permission.objects.get_or_create(
        code='finans.manage',
        defaults={'name': 'finans.manage', 'module': 'finans', 'permission_type': 'manage'},
    )
    RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(user=user, defaults={'role': role, 'kurum': kurum})


class OdemeTakipNPlusOneFixesTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.kurum = Kurum.objects.create(ad='N1 Kurum', kod='N1K')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='N1M')
        self.egitim_yili = EgitimYili.objects.create(
            baslangic_yil=2025, bitis_yil=2026, aktif_mi=True,
        )
        self.user = User.objects.create_user(
            username='n1user', password='test', is_superuser=True,
        )
        _assign_finans_manage(self.user, self.kurum)
        self.client.force_authenticate(user=self.user)
        self.today = timezone.localdate()

    def _headers(self):
        return {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIM_YILI_ID': str(self.egitim_yili.id),
        }

    def _create_contract_with_payment(self, idx: int, days_after_due: int = 4):
        ogr = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad=f'Ad{idx}', soyad=f'Soy{idx}', aktif_mi=True,
        )
        soz = Sozlesme.objects.create(
            sozlesme_no=f'SZ-N1-{idx:03d}',
            ogrenci=ogr,
            egitim_yili=self.egitim_yili,
            kurum=self.kurum,
            sube=self.sube,
            baslangic_tarihi=self.today,
            bitis_tarihi=self.today + timedelta(days=365),
            brut_tutar=10000,
            net_tutar=10000,
            durum=SozlesmeDurum.AKTIF,
            yetkili_personel=self.user,
        )
        taksit = Taksit.objects.create(
            sozlesme=soz,
            taksit_no=1,
            vade_tarihi=self.today - timedelta(days=days_after_due),
            tutar=4000,
            odenen_tutar=4000,
            kalan_tutar=0,
            durum=TaksitDurum.ODENDI,
        )
        tahsilat = Tahsilat.objects.create(
            sozlesme=soz,
            taksit=taksit,
            tutar=4000,
            tahsilat_tarihi=self.today,
            durum=TahsilatDurum.AKTIF,
        )
        TahsilatDagitim.objects.create(tahsilat=tahsilat, taksit=taksit, tutar=4000)
        return soz, tahsilat

    def test_constant_queries_across_sozlesme_tahsilat_and_dashboard(self):
        self._create_contract_with_payment(1, days_after_due=2)

        with CaptureQueriesContext(connection) as q_soz_1:
            r_soz_1 = self.client.get(f'{API}/sozlesmeler/', **self._headers())
        with CaptureQueriesContext(connection) as q_tah_1:
            r_tah_1 = self.client.get(f'{API}/tahsilatlar/', **self._headers())
        with CaptureQueriesContext(connection) as q_dash_1:
            r_dash_1 = self.client.get(f'{API}/dashboard/', **self._headers())

        self.assertEqual(r_soz_1.status_code, 200)
        self.assertEqual(r_tah_1.status_code, 200)
        self.assertEqual(r_dash_1.status_code, 200)

        for i in range(2, 8):
            self._create_contract_with_payment(i, days_after_due=6)

        with CaptureQueriesContext(connection) as q_soz_n:
            r_soz_n = self.client.get(f'{API}/sozlesmeler/', **self._headers())
        with CaptureQueriesContext(connection) as q_tah_n:
            r_tah_n = self.client.get(f'{API}/tahsilatlar/', **self._headers())
        with CaptureQueriesContext(connection) as q_dash_n:
            r_dash_n = self.client.get(f'{API}/dashboard/', **self._headers())

        self.assertEqual(r_soz_n.status_code, 200)
        self.assertEqual(r_tah_n.status_code, 200)
        self.assertEqual(r_dash_n.status_code, 200)

        # Sorgu sayısı kayıt sayısına (1 → 7) göre artmamalı.
        self.assertEqual(len(q_soz_n), len(q_soz_1))
        self.assertEqual(len(q_tah_n), len(q_tah_1))
        self.assertEqual(len(q_dash_n), len(q_dash_1))

        soz_rows = r_soz_n.json()
        self.assertEqual(len(soz_rows), 7)
        self.assertEqual(soz_rows[0]['toplam_odenen'], 4000)
        self.assertEqual(soz_rows[0]['kalan_borc'], 6000)
        self.assertEqual(soz_rows[0]['odeme_yuzdesi'], 40.0)

        tah_rows = r_tah_n.json()
        self.assertEqual(len(tah_rows), 7)
        self.assertEqual(tah_rows[0]['dagitim'][0]['taksit_no'], 1)
        self.assertEqual(tah_rows[0]['dagitim'][0]['tutar'], 4000)

        dash_data = r_dash_n.json()
        # (2 + 6 * 6) / 7 = 38 / 7 ≈ 5.4
        self.assertEqual(dash_data['ort_tahsil_suresi'], 5.4)
