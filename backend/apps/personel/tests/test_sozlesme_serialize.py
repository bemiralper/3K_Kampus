"""Personel sözleşme serializer — görevlendirme rol alan adları."""
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase

from apps.personel.interfaces.sozlesme_serializers import (
    parse_sozlesme_body,
    parse_haftalik_calisma_gun,
    serialize_sozlesme,
)


class SozlesmeSerializeTests(SimpleTestCase):
    def test_nested_validation_rejects_overlap_and_parses_false_boolean(self):
        with self.assertRaisesMessage(ValueError, 'çakışamaz'):
            parse_sozlesme_body({
                'sgk_gun': 30,
                'baslangic_tarihi': '2026-09-01',
                'bitis_tarihi': '2026-10-31',
                'maas_plani': [
                    {'sira_no': 1, 'baslangic_tarihi': '2026-09-01', 'bitis_tarihi': '2026-09-30', 'maas': 1},
                    {'sira_no': 2, 'baslangic_tarihi': '2026-09-30', 'bitis_tarihi': '2026-10-31', 'maas': 1},
                ],
            }, 1, 1)

        parsed = parse_sozlesme_body({
            'sgk_gun': 30,
            'haftalik_izin_gunleri': [1],
            'mesai_saatleri': [{
                'gun': 1, 'baslangic': '09:00', 'bitis': '18:00',
                'mola_dakika': 60, 'aktif': 'false',
            }],
        }, 1, 1)
        self.assertFalse(parsed['mesai_saatleri'][0]['aktif'])
        self.assertEqual(parsed['haftalik_izin_gunleri'], [1])

    def test_izin_gunleri_and_mesai_must_match_on_create(self):
        with self.assertRaisesMessage(ValueError, 'Cumartesi, Pazar'):
            parse_sozlesme_body({
                'sozlesme_turu': 'KARMA',
                'sgk_gun': 30,
                'haftalik_izin_gunleri': [7, 6, 6],
                'mesai_saatleri': [
                    {'gun': 6, 'baslangic': '09:00', 'bitis': '13:00', 'aktif': True},
                    {'gun': 7, 'baslangic': '09:00', 'bitis': '18:00', 'aktif': True},
                ],
            }, 1, 1)

        with self.assertRaisesMessage(ValueError, '1 ile 7 arasında'):
            parse_sozlesme_body({
                'sozlesme_turu': 'TAM_ZAMANLI',
                'sgk_gun': 30,
                'haftalik_izin_gunleri': [0],
            }, 1, 1)

        # DERS_UCRETLI mesai kullanmadığı için çelişki üretmemeli.
        ders_ucretli = parse_sozlesme_body({
            'sozlesme_turu': 'DERS_UCRETLI',
            'sgk_gun': 30,
            'haftalik_izin_gunleri': [7, 6, 6],
            'mesai_saatleri': [],
        }, 1, 1)
        self.assertEqual(ders_ucretli['haftalik_izin_gunleri'], [6, 7])

        # haftalik_izin_gunleri gönderilmezse mesai aktifliğinden otomatik türetilir.
        derived = parse_sozlesme_body({
            'sozlesme_turu': 'KARMA',
            'sgk_gun': 30,
            'mesai_saatleri': [
                {'gun': 1, 'baslangic': '09:00', 'bitis': '18:00', 'aktif': True},
                {'gun': 6, 'baslangic': '09:00', 'bitis': '13:00', 'aktif': False},
                {'gun': 7, 'baslangic': '09:00', 'bitis': '18:00', 'aktif': False},
            ],
        }, 1, 1)
        self.assertEqual(derived['haftalik_izin_gunleri'], [6, 7])

    def test_serialize_with_role_code_and_name(self):
        rol = SimpleNamespace(code='ogretmen', name='Öğretmen')
        gorevlendirme = SimpleNamespace(rol=rol)
        personel = SimpleNamespace(
            tam_ad='Ayşe Yılmaz',
            tc_kimlik_no='12345678901',
            fotograf=None,
        )
        egitim_yili = SimpleNamespace(__str__=lambda self: '2025-2026')
        kurum = SimpleNamespace(ad='Demo', adres='', telefon_sabit='')
        sozlesme = SimpleNamespace(
            id=1,
            sozlesme_no='PS-2026-0001',
            kurum_id=1,
            kurum=kurum,
            sube_id=2,
            sube=SimpleNamespace(
                id=2,
                ad='Merkez',
                kod='MRK',
                kurum_id=1,
                gorunen_ad='',
                slogan='',
                login_logo=None,
                app_logo=None,
                favicon=None,
                login_arkaplan_rengi='#1e3a5f',
                login_arkaplan_rengi_2='#2d5a87',
                tema_rengi='#0262a7',
                updated_at=None,
            ),
            personel_id=10,
            personel=personel,
            gorevlendirme_id=5,
            gorevlendirme=gorevlendirme,
            personel_no_snapshot='P-010',
            brans_snapshot='Matematik',
            gorev_snapshot='Öğretmen',
            departman_snapshot='Merkez',
            egitim_yili_id=3,
            egitim_yili=egitim_yili,
            sozlesme_turu='TAM_ZAMANLI',
            get_sozlesme_turu_display=lambda: 'Tam Zamanlı',
            durum='AKTIF',
            get_durum_display=lambda: 'Aktif',
            duzenlenme_tarihi=None,
            baslangic_tarihi=SimpleNamespace(isoformat=lambda: '2026-09-01'),
            bitis_tarihi=SimpleNamespace(isoformat=lambda: '2027-06-30'),
            brut_maas=50000,
            net_maas=40000,
            sgk_gun=30,
            haftalik_calisma_gun_sayisi=5,
            haftalik_izin_gunleri=[],
            ders_ucreti_aktif=False,
            ders_ucret_tipi='',
            ders_birim_ucret=0,
            toplam_calisma_suresi_ay=10.5,
            toplam_sozlesme_bedeli=499000,
            auto_save_rev=0,
            notlar='',
            sozlesme_dosya=None,
            fesih_tarihi=None,
            fesih_sebebi='',
            created_at=None,
        )

        mesai_qs = MagicMock()
        mesai_qs.all.return_value = []
        plan_qs = MagicMock()
        plan_qs.all.return_value = []
        ders_qs = MagicMock()
        ders_qs.all.return_value = []
        ucret_qs = MagicMock()
        ucret_qs.all.return_value = []
        madde_qs = MagicMock()
        madde_qs.all.return_value = []

        sozlesme.mesai_saatleri = mesai_qs
        sozlesme.maas_plani = plan_qs
        sozlesme.ders_ucretleri = ders_qs
        sozlesme.ucret_donemleri = ucret_qs
        sozlesme.maddeler = madde_qs

        with patch('apps.personel.interfaces.sozlesme_serializers.calc_ozet_metrikleri') as mock_ozet:
            mock_ozet.return_value = {
                'toplam_maas': 500000,
                'toplam_calisma_suresi_ay': 10,
                'haftalik_calisma_saati': 40,
                'ders_ucreti': 0,
                'ders_ucret_tipi': '',
                'sgk_gun': 30,
                'haftalik_calisma_gun': 5,
                'gunluk_ucret': 0,
                'saatlik_ucret': 0,
                'tahmini_aylik_maliyet': 50000,
                'kalan_gun': 300,
            }
            data = serialize_sozlesme(sozlesme)

        self.assertEqual(data['toplam_calisma_suresi_ay'], 10)
        self.assertEqual(data['toplam_sozlesme_bedeli'], 500000)
        self.assertEqual(data['is_ogretmen'], True)
        self.assertEqual(data['belge_basligi'], 'Öğretmen İş Sözleşmesi')


class HaftalikCalismaGunParseTests(SimpleTestCase):
    def test_half_day_accepts_dot_and_comma(self):
        self.assertEqual(parse_haftalik_calisma_gun(2.5), Decimal('2.5'))
        self.assertEqual(parse_haftalik_calisma_gun('2,5'), Decimal('2.5'))
        self.assertEqual(parse_haftalik_calisma_gun('5'), Decimal('5.0'))

    def test_rejects_non_half_step_and_out_of_range(self):
        with self.assertRaises(ValueError):
            parse_haftalik_calisma_gun('2,3')
        with self.assertRaises(ValueError):
            parse_haftalik_calisma_gun(8)
        with self.assertRaises(ValueError):
            parse_haftalik_calisma_gun(0)
