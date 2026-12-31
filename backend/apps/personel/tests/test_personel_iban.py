"""Personel IBAN kaydı, doğrulama ve IBAN listesi."""
import json
from datetime import date
from decimal import Decimal
from io import BytesIO

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.application.iban import format_tr_iban, validate_tr_iban
from apps.personel.application.services import PersonelService
from apps.personel.domain.models import Personel
from apps.personel.domain.sozlesme_models import AylikHakedis, HakedisDurumu, PersonelSozlesme
from apps.personel.tests.test_export import _assign_personel_read
from apps.personel.tests.test_sube_isolation import (
    PersonelSubeIsolationAPITest,
    _assign_personel_manage,
)
from apps.roller.models import Permission, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()


def _valid_iban(account_24: str) -> str:
    provisional = 'TR00' + account_24
    rearranged = provisional[4:] + provisional[:4]
    digits = ''.join(str(int(ch, 36)) for ch in rearranged)
    remainder = 0
    for char in digits:
        remainder = (remainder * 10 + int(char)) % 97
    return f'TR{98 - remainder:02d}{account_24}'


class PersonelIbanServiceTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='IBAN Kurum', kod='IBK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='IBK-M')

    def test_create_defaults_account_holder_to_personnel_name(self):
        iban = _valid_iban('0006100519786457841326')
        personel = PersonelService().create({
            'kurum_id': self.kurum.id,
            'sube_id': self.sube.id,
            'ad': 'Ayşe',
            'soyad': 'Yılmaz',
            'iban': f' {iban[:4]} {iban[4:]} ',
            'iban_ad': '',
            'iban_soyad': '  ',
        })
        personel.refresh_from_db()
        self.assertEqual(personel.iban, iban)
        self.assertEqual(personel.iban_ad, 'Ayşe')
        self.assertEqual(personel.iban_soyad, 'Yılmaz')

    def test_update_keeps_a_different_account_holder(self):
        personel = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mehmet', soyad='Demir',
        )
        updated = PersonelService().update(personel.id, {
            'iban': _valid_iban('0006200123456789000011'),
            'iban_ad': 'Ali',
            'iban_soyad': 'Demir',
        })
        self.assertEqual(updated.iban_ad, 'Ali')
        renamed = PersonelService().update(personel.id, {'ad': 'Mehmetcan'})
        renamed.refresh_from_db()
        self.assertEqual(renamed.ad, 'Mehmetcan')
        self.assertEqual(renamed.iban_ad, 'Ali')

    def test_invalid_iban_is_rejected_and_not_stored(self):
        personel = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Cem', soyad='Kaya',
        )
        with self.assertRaisesMessage(ValueError, 'doğrulanamadı'):
            PersonelService().update(personel.id, {
                'iban': 'TR000006100519786457841326',
                'iban_ad': 'Cem',
                'iban_soyad': 'Kaya',
            })
        personel.refresh_from_db()
        self.assertEqual(personel.iban, '')
        self.assertIsNotNone(validate_tr_iban('TR12'))
        self.assertIsNone(validate_tr_iban(''))


class PersonelIbanExportAPITest(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='IBAN Export', kod='IBE')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='IBE-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.same = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Yılmaz',
            iban=_valid_iban('0006100519786457841326'),
            iban_ad='Ayşe', iban_soyad='Yılmaz', aktif_mi=True,
        )
        self.different = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mehmet', soyad='Demir',
            iban=_valid_iban('0006200123456789000011'),
            iban_ad='Ali', iban_soyad='Demir', aktif_mi=True,
        )
        self.missing = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Cem', soyad='Kaya', aktif_mi=True,
        )
        Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Pasif', soyad='Kayıt', aktif_mi=False,
        )
        from apps.personel.domain.models import PersonelGorevlendirme

        self.user = User.objects.create_user(username='ibanexport', password='test')
        _assign_personel_read(self.user, self.kurum)
        role = UserRole.objects.get(user=self.user).role
        write, _ = Permission.objects.get_or_create(
            code='personel.write',
            defaults={'name': 'personel.write', 'module': 'personel', 'permission_type': 'write'},
        )
        RolePermission.objects.get_or_create(role=role, permission=write)
        self.actor_personel = Personel.objects.create(
            user=self.user, kurum=self.kurum, sube=self.sube, ad='Export', soyad='Admin', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.actor_personel,
            kurum=self.kurum,
            gorev_sube=self.sube,
            egitim_yili=self.yil,
            aktif_mi=True,
        )
        self.client.force_login(self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }

    def test_csv_hides_matching_holder_and_shows_a_different_one(self):
        res = self.client.get('/personel/api/export/iban/?format=csv', **self.headers)
        self.assertEqual(res.status_code, 200)
        content = res.content.decode('utf-8-sig')
        self.assertIn('Personel', content)
        self.assertIn('IBAN', content)
        self.assertIn('Hesap Sahibi', content)
        self.assertEqual(content.count('Ayşe Yılmaz'), 1)
        self.assertEqual(content.count('Mehmet Demir'), 1)
        self.assertIn('Ali Demir', content)
        self.assertIn(format_tr_iban(self.same.iban), content)
        self.assertIn(format_tr_iban(self.different.iban), content)
        self.assertIn('Cem Kaya', content)
        self.assertNotIn('Pasif Kayıt', content)

    def test_xlsx_keeps_iban_as_text_and_labels_missing_and_invalid_values(self):
        from openpyxl import load_workbook

        invalid = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Hatalı', soyad='Kayıt',
            aktif_mi=True,
        )
        Personel.objects.filter(pk=invalid.pk).update(iban='TR123')
        res = self.client.get('/personel/api/export/iban/?format=xlsx', **self.headers)
        self.assertEqual(res.status_code, 200)
        self.assertIn('no-store', res['Cache-Control'])
        sheet = load_workbook(BytesIO(res.content)).active
        self.assertEqual(sheet.title, 'IBAN Listesi')
        columns = next(cells for cells in sheet.iter_rows() if cells[0].value == 'Personel')
        self.assertEqual([cell.value for cell in columns], ['Personel', 'IBAN', 'Hesap Sahibi', 'Personel Durumu', 'IBAN Durumu'])
        first = columns[0].row + 1
        self.assertEqual(sheet.freeze_panes, f'A{first}')
        self.assertEqual(sheet.auto_filter.ref, f'A{first - 1}:E{sheet.max_row}')
        self.assertEqual(sheet.max_column, 5)
        self.assertEqual(str(sheet.page_setup.paperSize), sheet.PAPERSIZE_A4)
        self.assertEqual(sheet.page_setup.orientation, 'portrait')
        self.assertTrue(sheet.sheet_properties.pageSetUpPr.fitToPage)
        self.assertEqual(sheet.page_setup.fitToWidth, 1)
        self.assertEqual(sheet.page_setup.fitToHeight, 0)
        self.assertIn(f'$A$1:$E${sheet.max_row}', sheet.print_area)
        self.assertIn(f'${first - 1}:${first - 1}', sheet.print_title_rows)
        rows = {cells[0].value: cells for cells in sheet.iter_rows(min_row=first)}
        iban = rows['Ayşe Yılmaz'][1]
        self.assertEqual(iban.value, self.same.iban)
        self.assertEqual(iban.data_type, 's')
        self.assertEqual(iban.number_format, '@')
        self.assertIsNone(rows['Ayşe Yılmaz'][2].value)
        self.assertEqual(rows['Mehmet Demir'][2].value, 'Ali Demir')
        self.assertEqual(rows['Cem Kaya'][4].value, 'Eksik')
        self.assertEqual(rows['Hatalı Kayıt'][4].value, 'Geçersiz')
        self.assertNotIn('Pasif Kayıt', rows)

    def test_search_export_includes_all_matching_records_and_respects_inactive_filter(self):
        Personel.objects.bulk_create([
            Personel(kurum=self.kurum, sube=self.sube, ad='Ortak', soyad=f'Test {index:02d}', aktif_mi=index < 51)
            for index in range(52)
        ])
        url = '/personel/api/export/iban/?format=csv&q=Ortak'
        active = self.client.get(url, **self.headers).content.decode('utf-8-sig')
        all_rows = self.client.get(f'{url}&show_inactive=true', **self.headers).content.decode('utf-8-sig')
        self.assertEqual(active.count('Ortak Test'), 51)
        self.assertEqual(all_rows.count('Ortak Test'), 52)

    def test_update_api_rejects_invalid_iban(self):
        res = self.client.put(
            f'/personel/api/{self.same.id}/update/',
            data=json.dumps({'iban': 'TR123', 'iban_ad': 'Ayşe', 'iban_soyad': 'Yılmaz'}),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)
        self.same.refresh_from_db()
        self.assertEqual(self.same.iban, _valid_iban('0006100519786457841326'))

    def test_contract_create_and_update_persists_personel_iban_and_holder(self):
        from apps.personel.domain.models import PersonelGorevlendirme

        _assign_personel_manage(self.user, self.kurum)
        PersonelGorevlendirme.objects.create(
            personel=self.missing,
            kurum=self.kurum,
            gorev_sube=self.sube,
            egitim_yili=self.yil,
            aktif_mi=True,
        )
        valid = _valid_iban('0006100519786457841999')
        create_res = self.client.post(
            '/personel/api/sozlesmeler/',
            data=json.dumps({
                'personel_id': self.missing.id,
                'sozlesme_turu': 'TAM_ZAMANLI',
                'durum': 'TASLAK',
                'baslangic_tarihi': '2025-09-01',
                'bitis_tarihi': '2026-06-30',
                'net_maas': '30000',
                'brut_maas': '30000',
                'iban': valid,
                'iban_ad': '',
                'iban_soyad': '',
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(create_res.status_code, 201, create_res.content.decode())
        body = create_res.json()['data']
        self.assertEqual(body['personel_iban'], valid)
        self.assertEqual(body['personel_iban_ad'], 'Cem')
        self.assertEqual(body['personel_iban_soyad'], 'Kaya')
        self.missing.refresh_from_db()
        self.assertEqual(self.missing.iban, valid)
        self.assertEqual(self.missing.iban_ad, 'Cem')
        self.assertEqual(self.missing.iban_soyad, 'Kaya')

        # Hesap sahibi adı sözleşme güncellemesinde değiştirilebilmeli
        upd_res = self.client.put(
            f"/personel/api/sozlesmeler/{body['id']}/",
            data=json.dumps({
                'auto_save_rev': body['auto_save_rev'],
                'iban': valid,
                'iban_ad': 'Zeynep',
                'iban_soyad': 'Kaya',
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(upd_res.status_code, 200, upd_res.content.decode())
        self.missing.refresh_from_db()
        self.assertEqual(self.missing.iban_ad, 'Zeynep')
        self.assertEqual(self.missing.iban_soyad, 'Kaya')

        # Geçersiz IBAN reddedilmeli
        bad_res = self.client.put(
            f"/personel/api/sozlesmeler/{body['id']}/",
            data=json.dumps({
                'auto_save_rev': upd_res.json()['data']['auto_save_rev'],
                'iban': 'TR0000',
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(bad_res.status_code, 400)

        # Taslak otomatik kayıtta yarım IBAN yok sayılır; hesap sahibi alanları
        # ve sözleşmenin diğer değişiklikleri kaybolmadan kaydedilir.
        draft_res = self.client.put(
            f"/personel/api/sozlesmeler/{body['id']}/taslak/",
            data=json.dumps({
                'auto_save_rev': upd_res.json()['data']['auto_save_rev'],
                'iban': 'TR0000',
                'iban_ad': 'Nazlı',
                'iban_soyad': 'Kaya',
                'notlar': 'Taslak otomatik kayıt devam etti',
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(draft_res.status_code, 200, draft_res.content.decode())
        self.missing.refresh_from_db()
        self.assertEqual(self.missing.iban, valid)
        self.assertEqual(self.missing.iban_ad, 'Nazlı')
        self.assertEqual(self.missing.iban_soyad, 'Kaya')
        self.assertEqual(draft_res.json()['data']['notlar'], 'Taslak otomatik kayıt devam etti')


class OnayGeriAlAPITest(TestCase):
    def setUp(self):
        PersonelSubeIsolationAPITest.setUp(self)
        _assign_personel_manage(self.user, self.kurum)
        self.contract = PersonelSozlesme.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            personel=self.personel_home_a,
            egitim_yili=self.yil,
            durum='AKTIF',
            baslangic_tarihi=date(2025, 9, 1),
            bitis_tarihi=date(2026, 6, 30),
            net_maas=Decimal('1000'),
        )
        self.hakedis = AylikHakedis(
            sozlesme=self.contract,
            yil=2025,
            ay=9,
            sabit_maas=Decimal('1000'),
            durum=HakedisDurumu.ONAYLANDI,
        )
        self.hakedis.hesapla()
        self.hakedis.save()
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
            'HTTP_X_EGITIMYILI_ID': str(self.yil.id),
        }

    def test_approved_payroll_can_be_returned_to_calculated(self):
        res = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{self.hakedis.pk}/onay-geri-al/',
            data='{}',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200)
        self.hakedis.refresh_from_db()
        self.assertEqual(self.hakedis.durum, HakedisDurumu.HESAPLANDI)

    def test_paid_payroll_stays_paid(self):
        self.hakedis.durum = HakedisDurumu.ODENDI
        self.hakedis.odeme_tarihi = date(2025, 10, 1)
        self.hakedis.save(update_fields=['durum', 'odeme_tarihi'])
        res = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{self.hakedis.pk}/onay-geri-al/',
            data='{}',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)
        self.hakedis.refresh_from_db()
        self.assertEqual(self.hakedis.durum, HakedisDurumu.ODENDI)

    def test_other_branch_cannot_reverse_approval(self):
        res = self.client.post(
            f'/personel/api/sozlesmeler/hakedis/{self.hakedis.pk}/onay-geri-al/',
            data='{}',
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube_b.id),
            HTTP_X_EGITIMYILI_ID=str(self.yil.id),
        )
        self.assertIn(res.status_code, (400, 403, 404))
        self.hakedis.refresh_from_db()
        self.assertEqual(self.hakedis.durum, HakedisDurumu.ONAYLANDI)
