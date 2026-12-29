"""MOD 2 Öğrenci Kayıt denetimi regresyon testleri (apps.ogrenci_kayit)."""
import json
from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.coaching.olcme_degerlendirme.models import Exam
from apps.egitim_tanimlari.models import Alan, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
from apps.ogrenci_kayit.application.deneme_ucret import parse_deneme_ucreti
from apps.ogrenci_kayit.application.gunu_birlik import classify_rows
from apps.ogrenci_kayit.application.services import generate_student_number
from apps.ogrenci_kayit.interfaces.serializers import DraftEnrollmentSerializer
from apps.personel.domain.models import Personel
from apps.roller.models import Role, UserRole
from apps.roller.seed import ensure_default_roles
from apps.sube.domain.models import Sube

User = get_user_model()


class OgrenciKayitAuditRegressionTests(TestCase):
    def setUp(self):
        ensure_default_roles()
        self.kurum = Kurum.objects.create(ad='Kayıt Audit Kurum', kod='KAK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='KAK-A')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='KAK-B')
        self.other_kurum = Kurum.objects.create(ad='Başka Kurum', kod='BSK')
        self.other_sube = Sube.objects.create(kurum=self.other_kurum, ad='Başka Şube', kod='BSK-A')

        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.sev_a = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube_a, ad='12. Sınıf', kod='12')
        self.sev_b = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube_b, ad='12. Sınıf', kod='12')
        self.other_sev = SinifSeviyesi.objects.create(kurum=self.other_kurum, sube=self.other_sube, ad='9. Sınıf', kod='9')
        self.other_alan = Alan.objects.create(kurum=self.other_kurum, sube=self.other_sube, ad='Gizli Alan', kod='GA')

        self.user_a = User.objects.create_user(username='aud_sube_a', password='x')
        UserRole.objects.create(
            user=self.user_a, role=Role.objects.get(code='kurum_yoneticisi'),
            kurum=self.kurum, must_change_password=False,
        )
        Personel.objects.create(
            user=self.user_a, kurum=self.kurum, sube=self.sube_a, ad='Yön', soyad='A', aktif_mi=True,
        )
        self.client = Client()
        self.client.force_login(self.user_a)
        self.headers_a = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }
        self.headers_other = {
            'HTTP_X_KURUM_ID': str(self.other_kurum.id),
            'HTTP_X_SUBE_ID': str(self.other_sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }

    def test_get_active_context_blocks_cross_tenant_headers_and_bad_int(self):
        res_spoof = self.client.get('/api/ogrenci-kayit/gunu-birlik/', **self.headers_other)
        self.assertEqual(res_spoof.status_code, 403, res_spoof.content)

        res_bad = self.client.get(
            '/api/ogrenci-kayit/gunu-birlik/',
            HTTP_X_KURUM_ID='abc',
            HTTP_X_SUBE_ID='xyz',
        )
        self.assertIn(res_bad.status_code, (400, 403), res_bad.content)

    def test_wizard_metadata_filters_by_kurum_without_sube(self):
        res = self.client.get('/api/ogrenci-kayit/metadata/', HTTP_X_KURUM_ID=str(self.kurum.id))
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        alan_ids = {a['id'] for a in body.get('alanlar', [])}
        self.assertNotIn(self.other_alan.id, alan_ids)

    def test_walk_in_cross_branch_does_not_move_active_asil_student(self):
        asil = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, tc_kimlik_no='10000000146',
            ad='Asil', soyad='Ogrenci', dogum_tarihi=date(2009, 1, 1),
            kayit_turu='asil', aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=asil, kurum=self.kurum, sube=self.sube_a,
            egitim_yili=self.yil, sinif_seviyesi=self.sev_a, aktif_mi=True,
        )
        exam_b = Exam.objects.create(
            kurum=self.kurum, sube=self.sube_b, egitim_yili=self.yil,
            name='Deneme B', exam_date=date.today() + timedelta(days=5), is_active=True,
        )
        res = self.client.post(
            '/api/ogrenci-kayit/register/',
            data=json.dumps({
                'student': {'tc_kimlik_no': '10000000146', 'ad': 'Farkli', 'soyad': 'Ad', 'dogum_tarihi': '2009-01-01'},
                'enrollment': {'egitim_yili': self.yil.id, 'sinif_seviyesi': self.sev_b.id},
                'address': {},
                'guardians': [],
                'package': {},
                'veliSecimi': 'add',
                'gunu_birlik': {'kayit': True, 'exam_id': exam_b.id},
            }),
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube_b.id),
            HTTP_X_EGITIMYILI_ID=str(self.yil.id),
        )
        asil.refresh_from_db()
        self.assertEqual(asil.sube_id, self.sube_a.id, f'Student moved to sube B! resp={res.status_code} {res.content}')
        self.assertEqual(asil.ad, 'Asil')

    def test_classify_rows_does_not_leak_other_branch_student_pii(self):
        Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, tc_kimlik_no='10000000146',
            ad='GizliAd', soyad='GizliSoyad', aktif_mi=True,
        )
        exam_b = Exam.objects.create(
            kurum=self.kurum, sube=self.sube_b, egitim_yili=self.yil,
            name='Deneme B2', exam_date=date.today() + timedelta(days=5), is_active=True,
        )
        rows = classify_rows(
            exam_b,
            [{'ad': 'Gelen', 'soyad': 'Kisi', 'tc_kimlik_no': '10000000146', 'sinif_seviyesi': '12. Sınıf'}],
            [self.sev_b],
        )
        self.assertEqual(rows[0].status, 'hata')
        self.assertIsNone(rows[0].ogrenci_id)
        self.assertNotEqual(rows[0].ad, 'GizliAd')
        self.assertNotEqual(rows[0].soyad, 'GizliSoyad')

    def test_parse_deneme_ucreti_rejects_decimal_dot_preserves_thousands(self):
        self.assertEqual(parse_deneme_ucreti('1.500'), 1500)
        self.assertEqual(parse_deneme_ucreti('1.250,00'), 1250)
        for bad in ('100.5', '100.50', '12,50'):
            with self.subTest(bad=bad):
                with self.assertRaises(ValueError):
                    parse_deneme_ucreti(bad)

    def test_generate_student_number_scoped_to_kurum_and_max_len_5(self):
        other_o = Ogrenci.objects.create(kurum=self.other_kurum, sube=self.other_sube, ad='O', soyad='O', aktif_mi=True)
        OgrenciKayit.objects.create(
            ogrenci=other_o, kurum=self.other_kurum, sube=self.other_sube,
            egitim_yili=self.yil, okul_no='9999', aktif_mi=True,
        )
        num = generate_student_number(kurum_id=self.kurum.id)
        self.assertEqual(num, '00001')

    def test_draft_student_no_validator_max_5(self):
        from apps.ogrenci_kayit.interfaces.serializers import STUDENT_NO_VALIDATOR
        self.assertIsNotNone(STUDENT_NO_VALIDATOR.regex.match('00123'))
        self.assertIsNone(STUDENT_NO_VALIDATOR.regex.match('123456'))

    def test_kimlik_resolve_invalid_exclude_id_and_cross_tenant(self):
        res_bad = self.client.get('/api/kimlik/resolve/?tc=10000000146&exclude_kisi_id=abc', **self.headers_a)
        self.assertEqual(res_bad.status_code, 400, res_bad.content)

        res_spoof = self.client.get('/api/kimlik/resolve/?tc=10000000146', **self.headers_other)
        self.assertEqual(res_spoof.status_code, 403, res_spoof.content)

    def test_tc_check_and_veli_tc_check_isolated_to_sube(self):
        from apps.ogrenci.domain.models import OgrenciVeli

        ogr_a = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, tc_kimlik_no='10000000146',
            ad='SubeA', soyad='Ogrenci', aktif_mi=True,
        )
        OgrenciVeli.objects.create(
            ogrenci=ogr_a, veli_turu='anne', tc_kimlik_no='20000000246',
            ad='SubeA', soyad='Veli', telefon='05321112233', varsayilan=True,
        )
        headers_b = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_b.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }
        r_tc_b = self.client.get('/api/ogrenci-kayit/tc-check/?tc=10000000146', **headers_b)
        self.assertEqual(r_tc_b.status_code, 200)
        self.assertFalse(r_tc_b.json()['found'])

        r_veli_b = self.client.get('/api/ogrenci-kayit/veli-tc-check/?tc=20000000246', **headers_b)
        self.assertEqual(r_veli_b.status_code, 200)
        self.assertFalse(r_veli_b.json()['found'])

        r_tc_a = self.client.get('/api/ogrenci-kayit/tc-check/?tc=10000000146', **self.headers_a)
        self.assertTrue(r_tc_a.json()['found'])

    def test_student_number_sequence_increments_atomically(self):
        from apps.ogrenci_kayit.domain.models import StudentNumberSequence

        n1 = generate_student_number(kurum_id=self.kurum.id)
        n2 = generate_student_number(kurum_id=self.kurum.id)
        self.assertEqual(n1, '00001')
        self.assertEqual(n2, '00002')
        seq = StudentNumberSequence.objects.get(kurum=self.kurum, prefix='')
        self.assertEqual(seq.last_number, 2)

    def test_gunu_birlik_server_side_pagination(self):
        for i in range(3):
            Ogrenci.objects.create(
                kurum=self.kurum, sube=self.sube_a, tc_kimlik_no=f'3000000000{i}',
                ad=f'Misafir{i}', soyad='Test', kayit_turu='gunu_birlik', aktif_mi=True,
            )
        r1 = self.client.get('/api/ogrenci-kayit/gunu-birlik/?page=1&page_size=2', **self.headers_a)
        self.assertEqual(r1.status_code, 200, r1.content)
        b1 = r1.json()
        self.assertEqual(b1['count'], 2)
        self.assertEqual(b1['total_count'], 3)
        self.assertEqual(b1['total_pages'], 2)
        self.assertEqual(b1['page'], 1)

        r2 = self.client.get('/api/ogrenci-kayit/gunu-birlik/?page=2&page_size=2', **self.headers_a)
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.json()['count'], 1)
        self.assertEqual(r2.json()['page'], 2)
