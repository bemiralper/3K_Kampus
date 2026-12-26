"""Admin dashboard API ve servis testleri — yetki, tenant izolasyonu, komuta metrikleri."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.egitim_yili.domain.models import EgitimYili
from apps.finans.constants.account_types import MaliHesapTipi
from apps.finans.constants.hareket_types import HareketKaynagi, HareketYonu
from apps.finans.domain.bakiye_hareketi import BakiyeHareketi
from apps.finans.domain.financial_account import MaliHesap
from apps.gorev.domain.enums import GorevDurum
from apps.gorev.domain.models import Gorev, GorevAtama, GorevTipi
from apps.kurum.domain.models import Kurum
from apps.odeme_takip.domain.enums import SozlesmeDurum, TaksitDurum
from apps.odeme_takip.domain.models import Sozlesme, Taksit
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
from apps.personel.domain.models import Personel
from apps.roller.models import Role, UserRole
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.takvim.domain.models import Event, EventType

User = get_user_model()


class AdminDashboardApiTest(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.today = timezone.localdate()

        self.kurum_a = Kurum.objects.create(ad='Kurum A', kod='KA')
        self.sube_a = Sube.objects.create(kurum=self.kurum_a, ad='Şube A', kod='SA')
        self.yil_a = EgitimYili.objects.create(
            baslangic_yil=self.today.year,
            bitis_yil=self.today.year + 1,
            aktif_mi=True,
        )

        self.kurum_b = Kurum.objects.create(ad='Kurum B', kod='KB')
        self.sube_b = Sube.objects.create(kurum=self.kurum_b, ad='Şube B', kod='SB')
        self.yil_b = self.yil_a

        self.super_user = User.objects.create_superuser(
            username='dash_super', email='s@test.local', password='pw',
        )
        self.ogretmen_user = User.objects.create_user(
            username='dash_teacher', email='t@test.local', password='pw',
        )
        self.teacher_role, _ = Role.objects.get_or_create(
            code='ogretmen', defaults={'name': 'Öğretmen'},
        )
        UserRole.objects.create(user=self.ogretmen_user, role=self.teacher_role)
        Personel.objects.create(
            user=self.ogretmen_user,
            kurum=self.kurum_a,
            sube=self.sube_a,
            ad='Ayşe',
            soyad='Öğretmen',
            aktif_mi=True,
        )

        # Kurum A verileri
        self.sinif_a = Sinif.objects.create(
            kurum=self.kurum_a, sube=self.sube_a, egitim_yili=self.yil_a, ad='12-A', aktif_mi=True,
        )
        self.ogr_a = Ogrenci.objects.create(
            kurum=self.kurum_a,
            sube=self.sube_a,
            ad='Ali',
            soyad='Yılmaz',
            cinsiyet='E',
            dogum_tarihi=self.today.replace(year=self.today.year - 17),
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.ogr_a,
            sinif=self.sinif_a,
            kurum=self.kurum_a,
            sube=self.sube_a,
            egitim_yili=self.yil_a,
            aktif_mi=True,
        )

        # Kurum B verileri (izolasyon kontrolü)
        self.ogr_b = Ogrenci.objects.create(
            kurum=self.kurum_b, sube=self.sube_b, ad='Veli', soyad='Diğer', aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.ogr_b,
            kurum=self.kurum_b,
            sube=self.sube_b,
            egitim_yili=self.yil_b,
            aktif_mi=True,
        )

        # Mali hesap & bakiye
        self.kasa_a = MaliHesap.objects.create(
            sube=self.sube_a, ad='Merkez Kasa', tip=MaliHesapTipi.KASA, aktif_mi=True,
        )
        BakiyeHareketi.objects.create(
            mali_hesap=self.kasa_a,
            kurum=self.kurum_a,
            sube=self.sube_a,
            egitim_yili=self.yil_a,
            yon=HareketYonu.GIRIS,
            tutar=50000,
            kaynak=HareketKaynagi.ACILIS,
            bakiye_oncesi=0,
            bakiye_sonrasi=50000,
            islem_tarihi=self.today,
        )

        # Gecikmiş taksit
        soz_a = Sozlesme.objects.create(
            kurum=self.kurum_a,
            sube=self.sube_a,
            egitim_yili=self.yil_a,
            ogrenci=self.ogr_a,
            sozlesme_no='SOZ-A-001',
            durum=SozlesmeDurum.AKTIF,
            baslangic_tarihi=self.today - timedelta(days=30),
            bitis_tarihi=self.today + timedelta(days=300),
            brut_tutar=10000,
            net_tutar=10000,
        )
        Taksit.objects.create(
            sozlesme=soz_a,
            taksit_no=1,
            vade_tarihi=self.today - timedelta(days=5),
            tutar=2500,
            odenen_tutar=0,
            kalan_tutar=2500,
            durum=TaksitDurum.GECIKTI,
        )

        # Gecikmiş görev
        gtip = GorevTipi.objects.create(kurum_id=self.kurum_a.id, kod='GENEL', ad='Genel')
        gorev = Gorev.objects.create(
            kurum_id=self.kurum_a.id,
            sube_id=self.sube_a.id,
            gorev_tipi=gtip,
            baslik='Veli araması',
            son_tarih=timezone.now() - timedelta(days=2),
        )
        GorevAtama.objects.create(
            gorev=gorev,
            atanan_user_id=self.super_user.id,
            durum=GorevDurum.BEKLIYOR,
        )

        # Yaklaşan takvim etkinliği (kurumsal + bireysel koçluk gürültüsü filtre testi)
        et = EventType.objects.create(kurum_id=self.kurum_a.id, ad='Toplantı', kategori='TOPLANTI')
        et_odev = EventType.objects.create(kurum_id=self.kurum_a.id, ad='Ödev', kategori='ODEV')
        et_tatil = EventType.objects.create(kurum_id=self.kurum_a.id, ad='Tatil', kategori='TATIL')
        Event.objects.create(
            kurum_id=self.kurum_a.id,
            sube_id=self.sube_a.id,
            egitim_yili_id=self.yil_a.id,
            event_type=et,
            baslik='Veli Toplantısı',
            baslangic=timezone.now() + timedelta(days=2),
            bitis=timezone.now() + timedelta(days=2, hours=1),
        )
        Event.objects.create(
            kurum_id=self.kurum_a.id,
            sube_id=self.sube_a.id,
            egitim_yili_id=self.yil_a.id,
            event_type=et_odev,
            baslik='🟡 Ali · Ödev kontrol',
            baslangic=timezone.now() + timedelta(days=3),
            bitis=timezone.now() + timedelta(days=3, hours=1),
        )
        Event.objects.create(
            kurum_id=self.kurum_a.id,
            sube_id=self.sube_a.id,
            egitim_yili_id=self.yil_a.id,
            event_type=et_tatil,
            baslik='Yılbaşı',
            baslangic=timezone.now() + timedelta(days=8),
            bitis=timezone.now() + timedelta(days=8, hours=1),
            tum_gun=True,
        )

    def _set_context_session(self, user, kurum, sube, yil):
        self.client.force_authenticate(user=user)
        session = self.client.session
        session['secili_kurum_id'] = kurum.id
        session['secili_sube_id'] = sube.id
        session['secili_egitim_yili_id'] = yil.id
        session.save()

    def test_unauthenticated_rejected(self):
        res = self.client.get('/api/admin/dashboard/')
        self.assertIn(res.status_code, (401, 403))

    def test_missing_egitim_yili_returns_400(self):
        from unittest.mock import patch

        self.client.force_authenticate(user=self.super_user)
        with patch(
            'apps.dashboard.interfaces.views.resolve_mandatory_odeme_context',
            return_value=(self.kurum_a.id, self.sube_a.id, None, None),
        ):
            res = self.client.get('/api/admin/dashboard/')
        self.assertEqual(res.status_code, 400)

    def test_invalid_egitim_yili_returns_400(self):
        from unittest.mock import patch

        self.client.force_authenticate(user=self.super_user)
        with patch(
            'apps.dashboard.interfaces.views.resolve_mandatory_odeme_context',
            return_value=(self.kurum_a.id, self.sube_a.id, 'gecersiz', None),
        ):
            res = self.client.get('/api/admin/dashboard/')
        self.assertEqual(res.status_code, 400)

    def test_superuser_receives_full_command_center_data_isolated_to_tenant(self):
        self._set_context_session(self.super_user, self.kurum_a, self.sube_a, self.yil_a)
        res = self.client.get(
            f'/api/admin/dashboard/?kurum_id={self.kurum_a.id}&sube_id={self.sube_a.id}&egitim_yili_id={self.yil_a.id}',
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()

        self.assertTrue(body['permissions']['can_view_finans'])
        komuta = body['komuta']
        # Sadece Kurum A öğrencisi sayılmalı (Kurum B sızmamalı)
        self.assertEqual(komuta['kpi']['aktif_ogrenci']['toplam'], 1)
        self.assertEqual(komuta['kpi']['aktif_ogrenci']['bu_ay_yeni'], 1)
        self.assertEqual(komuta['kpi']['gecikmis_tahsilat']['tutar'], 2500)
        self.assertEqual(komuta['kpi']['gecikmis_tahsilat']['taksit_sayisi'], 1)
        self.assertEqual(komuta['kpi']['gecikmis_tahsilat']['ogrenci_sayisi'], 1)
        self.assertEqual(komuta['kpi']['kasa_banka']['toplam'], 50000)

        dikkat_ids = {r['id'] for r in komuta['dikkat']['satirlar']}
        self.assertIn('gecikmis_tahsilat', dikkat_ids)
        self.assertIn('gecikmis_gorev', dikkat_ids)

        # include_legacy=False kontrolü + parasal alanlar tam TL int olmalı
        self.assertNotIn('genel', body)
        self.assertNotIn('ogrenci', body)
        self.assertNotIn('finans', body)
        self.assertIsInstance(komuta['kpi']['kasa_banka']['toplam'], int)
        self.assertIsInstance(komuta['kpi']['kasa_banka']['bu_ay_net'], int)

        # Bireysel ODEV kaydı ve üst şeritteki Yılbaşı mükerrerliği alt listede elenmeli.
        etkinlik_basliklar = [e['baslik'] for e in komuta['ajanda']['yaklasan_etkinlikler']]
        self.assertEqual(etkinlik_basliklar, ['Veli Toplantısı'])
        self.assertEqual(komuta['ajanda']['yaklasan_tatil']['baslik'], 'Yılbaşı')
        self.assertEqual(komuta['ajanda']['pencere_gun'], 14)
        self.assertEqual(komuta['ajanda']['dogum_gunleri']['ozet']['bugun'], 1)
        self.assertEqual(len(komuta['ajanda']['dogum_gunleri']['yaklasan_7_gun']), 1)
        self.assertIn('bugunku_dersler', komuta['kpi'])
        self.assertEqual(komuta['kpi']['kocluk_aktivitesi'], {
            'aktif_odev': 0,
            'gecikmis_odev': 0,
            'gorusme_bugun': 0,
        })
        self.assertEqual(len(komuta['trendler']['gelir_gider_12_ay']), 12)
        self.assertEqual(len(komuta['trendler']['kayit_akisi_12_ay']), 12)

    def test_non_finance_user_has_financial_data_redacted(self):
        self._set_context_session(self.ogretmen_user, self.kurum_a, self.sube_a, self.yil_a)
        res = self.client.get(
            f'/api/admin/dashboard/?kurum_id={self.kurum_a.id}&sube_id={self.sube_a.id}&egitim_yili_id={self.yil_a.id}',
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()

        self.assertFalse(body['permissions']['can_view_finans'])
        self.assertIsNone(body['komuta']['kpi']['gecikmis_tahsilat'])
        self.assertIsNone(body['komuta']['kpi']['kasa_banka'])
        self.assertEqual(body['komuta']['trendler']['gelir_gider_12_ay'], [])
        self.assertNotIn('genel', body)
        self.assertNotIn('finans', body)
        dikkat_ids = {r['id'] for r in body['komuta']['dikkat']['satirlar']}
        self.assertNotIn('gecikmis_tahsilat', dikkat_ids)

    def test_sinav_takvim_and_sla_only_message_label(self):
        from apps.dashboard.application.admin_dashboard_service import AdminDashboardService
        from apps.website.models import SinavTakvim

        SinavTakvim.objects.create(
            kurum=self.kurum_a,
            tur='TYT',
            tarih=self.today + timedelta(days=2),
            baslik='3D TYT Türkiye Geneli',
            aktif=True,
        )
        rows = AdminDashboardService._yaklasan_sinavlar(
            self.kurum_a.id, self.sube_a.id, self.yil_a.id, self.today,
        )
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['ad'], '3D TYT Türkiye Geneli')

        dikkat = AdminDashboardService._build_dikkat_satirlari(
            yoklama_ozet={'bekleyen_sinif': 0, 'bekleyen_sinif_adlari': []},
            gecikmis_ozet={'tutar': 0, 'taksit_sayisi': 0, 'ogrenci_sayisi': 0},
            bugun_vade_ozet={'tutar': 0, 'taksit_sayisi': 0, 'ogrenci_sayisi': 0},
            mesaj_ozet={'sohbet_sayisi': 0, 'destek_gereken': 5},
            gorev_ozet={'gorev_sayisi': 2, 'atama_sayisi': 6},
            risk_ozet={'kayit_sayisi': 0, 'ogrenci_sayisi': 0},
            can_view_finans=True,
            can_view_iletisim=True,
            can_view_risk=True,
        )
        by_id = {r['id']: r for r in dikkat}
        self.assertEqual(by_id['whatsapp_bekleyen']['baslik'], 'SLA destek bekleyen sohbetler')
        self.assertEqual(by_id['whatsapp_bekleyen']['oncelik'], 'orta')
        self.assertEqual(by_id['gecikmis_gorev']['detay'], '2 görev · 6 açık atama')
