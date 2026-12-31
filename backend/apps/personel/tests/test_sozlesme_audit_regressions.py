"""MOD 2 denetiminde doğrulanan sözleşme ve bordro hatalarının regresyon testleri."""
import json
from datetime import date
from decimal import Decimal
from io import StringIO
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import Client, TestCase

from apps.egitim_yili.domain.models import EgitimYili
from apps.finans.domain.financial_account import MaliHesap
from apps.finans.domain.gider_kaydi import GiderKaydi
from apps.finans.domain.gider_kategorisi import GiderKategorisi
from apps.finans.domain.payment_method import OdemeYontemi
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.personel.domain.sozlesme_models import (
    AylikHakedis,
    HakedisDurumu,
    MaasPlaniSatiri,
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)
from apps.personel.infrastructure.sozlesme_repository import SozlesmeRepository
from apps.personel.interfaces.sozlesme_serializers import parse_sozlesme_body
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()


class SozlesmeAuditRegressionsTest(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='AUD')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='AUD-M')
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)

        self.user = User.objects.create_user('soz_audit', 'soz_audit@test.com', 'pass')
        role, _ = Role.objects.get_or_create(
            code='personel_soz_audit_role',
            defaults={'name': 'Audit Role', 'level': 100, 'is_system_role': True},
        )
        for code, ptype in (('personel.manage', 'manage'), ('finans.write', 'write')):
            perm, _ = Permission.objects.get_or_create(
                code=code,
                defaults={'name': code, 'module': code.split('.')[0], 'permission_type': ptype},
            )
            RolePermission.objects.get_or_create(role=role, permission=perm)
        UserRole.objects.update_or_create(user=self.user, defaults={'role': role, 'kurum': self.kurum})

        self.actor = Personel.objects.create(
            user=self.user, kurum=self.kurum, sube=self.sube, ad='Denetim', soyad='Yetkili', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.actor, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey, aktif_mi=True,
        )
        self.personel = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Sentetik', soyad='Ogretmen', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.personel, kurum=self.kurum, gorev_sube=self.sube, egitim_yili=self.ey, aktif_mi=True,
        )
        self.client.force_login(self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.ey.id),
        }

    def _create_contract(self):
        soz = PersonelSozlesme.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            personel=self.personel,
            egitim_yili=self.ey,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI,
            durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2026, 10, 31),
            net_maas=Decimal('20000.00'),
        )
        MaasPlaniSatiri.objects.create(
            sozlesme=soz,
            sira_no=1,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2026, 9, 30),
            calisilan_gun=30,
            maas=Decimal('20000.00'),
        )
        return soz

    def test_f02_repository_update_recomputes_from_new_maas_plani_not_stale_prefetch(self):
        soz = self._create_contract()
        repo = SozlesmeRepository()

        updated = repo.update(soz.id, {
            'maas_plani': [
                {
                    'sira_no': 1,
                    'baslangic_tarihi': date(2026, 9, 1),
                    'bitis_tarihi': date(2026, 9, 30),
                    'calisilan_gun': 30,
                    'maas': Decimal('35000.00'),
                    'aciklama': '',
                },
                {
                    'sira_no': 2,
                    'baslangic_tarihi': date(2026, 10, 1),
                    'bitis_tarihi': date(2026, 10, 31),
                    'calisilan_gun': 30,
                    'maas': Decimal('35000.00'),
                    'aciklama': '',
                },
            ],
        })
        updated.refresh_from_db()
        self.assertEqual(updated.toplam_sozlesme_bedeli, Decimal('70000.00'))
        self.assertEqual(updated.toplam_calisma_suresi_ay, Decimal('2.00'))
        self.assertEqual(updated.net_maas, Decimal('35000.00'))

    def test_f03_toplu_bordro_pdf_has_14_cell_total_row_and_valid_pdf_bytes(self):
        soz = self._create_contract()
        row = AylikHakedis.objects.create(
            sozlesme=soz,
            yil=2026,
            ay=9,
            sabit_maas=Decimal('20000.50'),
            durum=HakedisDurumu.HESAPLANDI,
        )
        row.hesapla()
        row.save()

        captured = {}
        from shared.export.pdf_export_service import PdfExportService
        real_render = PdfExportService.render_bytes

        def spy_render(html_doc, *args, **kwargs):
            captured['html'] = html_doc
            captured['kwargs'] = kwargs
            return b'%PDF-1.4\n%stub\n'

        with patch.object(PdfExportService, 'render_bytes', side_effect=spy_render):
            res = self.client.get(
                '/personel/api/sozlesmeler/hakedis/pdf-toplu/?yil=2026&ay=9',
                **self.headers,
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res['Content-Type'], 'application/pdf')
        self.assertTrue(res.content.startswith(b'%PDF-'))
        self.assertIn('filename=', res['Content-Disposition'])
        self.assertIn('html', captured)
        self.assertTrue(captured['kwargs'].get('landscape'))
        self.assertTrue(captured['kwargs'].get('css_page_size'))
        self.assertTrue(captured['kwargs'].get('footer_template'))
        import re
        thead = re.search(r'<thead><tr>(.*?)</tr></thead>', captured['html'], re.S)
        tfoot = re.search(r'<tfoot><tr>(.*?)</tr></tfoot>', captured['html'], re.S)
        self.assertIsNotNone(thead)
        self.assertIsNotNone(tfoot)
        header_cells = re.findall(r'<th\b[^>]*>.*?</th>', thead.group(1), re.S)
        total_cells = re.findall(r'<td\b[^>]*>.*?</td>', tfoot.group(1), re.S)
        self.assertEqual(len(header_cells), 14)
        self.assertEqual(len(total_cells), 14)
        self.assertIn('20.000,50', total_cells[12])
        self.assertTrue(callable(real_render))

    def test_f07_audit_payroll_integrity_accepts_pos_to_pos(self):
        from apps.finans.domain.gider_odeme import GiderOdeme

        soz = self._create_contract()
        kat = GiderKategorisi.objects.create(kurum=self.kurum, sube=self.sube, ad='Maaş')
        hesap = MaliHesap.objects.create(sube=self.sube, ad='Ana POS', tip='pos')
        yontem = OdemeYontemi.objects.create(kurum=self.kurum, mali_hesap=hesap, ad='POS Çıkış', tip='pos')
        gider = GiderKaydi.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            gider_kategorisi=kat,
            mali_hesap=hesap,
            odeme_yontemi=yontem,
            brut_tutar=Decimal('20000.00'),
            kdv_orani=0,
            kdv_tutar=Decimal('0.00'),
            net_tutar=Decimal('20000.00'),
            odenen_toplam=Decimal('20000.00'),
            fatura_tarihi=date(2026, 9, 30),
            vade_tarihi=date(2026, 9, 30),
        )
        GiderOdeme.objects.create(
            gider_kaydi=gider,
            mali_hesap=hesap,
            odeme_yontemi=yontem,
            tutar=Decimal('20000.00'),
            odeme_tarihi=date(2026, 9, 30),
            durum='tamamlandi',
        )
        hk = AylikHakedis.objects.create(
            sozlesme=soz,
            yil=2026,
            ay=9,
            sabit_maas=Decimal('20000.00'),
            durum=HakedisDurumu.ODENDI,
            odeme_tarihi=date(2026, 9, 30),
            finans_gider=gider,
        )
        hk.hesapla()
        hk.save()

        out = StringIO()
        call_command('audit_payroll_integrity', '--kurum-id', str(self.kurum.id), '--sube-id', str(self.sube.id), stdout=out)
        raw = out.getvalue().rsplit('\nDry-run:', 1)[0]
        report = json.loads(raw)
        self.assertEqual(report['gecersiz_odeme_hesabi'], [])

    def test_f08_invalid_inputs_return_400_and_bitis_ay_zero_allowed(self):
        self.assertEqual(
            self.client.get('/personel/api/sozlesmeler/hakedis/stats/?yil=abc&ay=9', **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get('/personel/api/sozlesmeler/avans/?sozlesme_id=abc', **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.get('/personel/api/sozlesmeler/hakedis/pdf-toplu/?yil=2026&ay=13', **self.headers).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                '/personel/api/sozlesmeler/',
                data='[]',
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.post(
                '/personel/api/sozlesmeler/hakedis/toplu-olustur/',
                data='{"yil":"abc","ay":9}',
                content_type='application/json',
                **self.headers,
            ).status_code,
            400,
        )

        parsed = parse_sozlesme_body({
            'personel_id': self.personel.id,
            'sozlesme_turu': 'TAM_ZAMANLI',
            'baslangic_tarihi': '2026-09-01',
            'bitis_tarihi': '2027-08-31',
            'sgk_gun': None,
            'ucret_donemleri': [
                {
                    'baslangic_ay': 1,
                    'bitis_ay': 0,
                    'brut_maas': '30000.00',
                    'net_maas': '30000.00',
                },
            ],
        }, self.kurum.id, self.ey.id)
        self.assertEqual(parsed['sgk_gun'], 30)
        self.assertEqual(parsed['ucret_donemleri'][0]['bitis_ay'], 0)

    def test_f15_db_constraints_reject_invalid_values(self):
        from django.db import IntegrityError, transaction
        from apps.personel.domain.sozlesme_models import AvansKaydi

        soz = self._create_contract()
        soz.sozlesme_no = 'PS-2026-0100'
        soz.save(update_fields=['sozlesme_no'])

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                PersonelSozlesme.objects.create(
                    kurum=self.kurum,
                    sube=self.sube,
                    personel=self.actor,
                    egitim_yili=self.ey,
                    sozlesme_no='PS-2026-0100',
                    durum=SozlesmeDurumu.TASLAK,
                    baslangic_tarihi=date(2026, 9, 1),
                    bitis_tarihi=date(2027, 6, 30),
                )

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                PersonelSozlesme.objects.create(
                    kurum=self.kurum,
                    sube=self.sube,
                    personel=self.actor,
                    egitim_yili=self.ey,
                    durum=SozlesmeDurumu.TASLAK,
                    baslangic_tarihi=date(2026, 10, 1),
                    bitis_tarihi=date(2026, 9, 1),
                )

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                PersonelSozlesme.objects.filter(pk=soz.pk).update(sgk_gun=31)

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                AylikHakedis.objects.create(sozlesme=soz, yil=2026, ay=13, sabit_maas=Decimal('1000.00'))

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                AvansKaydi.objects.create(
                    sozlesme=soz,
                    tarih=date(2026, 9, 1),
                    tutar=Decimal('0.00'),
                    mahsup_yil=2026,
                    mahsup_ay=9,
                )

    def test_f16_generate_sozlesme_no_numeric_and_partial_plan_date_validation(self):
        from apps.personel.application.contract_calc_service import generate_sozlesme_no
        from apps.personel.application.sozlesme_service import SozlesmeService

        soz = self._create_contract()
        soz.sozlesme_no = 'PS-2026-9999'
        soz.save(update_fields=['sozlesme_no'])
        PersonelSozlesme.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            personel=self.actor,
            egitim_yili=self.ey,
            sozlesme_no='PS-2026-10000',
            durum=SozlesmeDurumu.TASLAK,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2027, 6, 30),
        )
        self.assertEqual(generate_sozlesme_no(self.kurum.id, self.ey.id), 'PS-2026-10001')

        with self.assertRaises(ValueError):
            SozlesmeService().update(soz.id, {
                'maas_plani': [
                    {
                        'sira_no': 1,
                        'baslangic_tarihi': '2026-09-30',
                        'bitis_tarihi': '2026-09-01',
                        'maas': '20000.00',
                    },
                ],
            })

    def test_f16_print_html_matches_pdf_template_and_requires_token(self):
        from apps.personel.application.print_token import create_print_token, DOC_PERSONEL_SOZLESME

        soz = self._create_contract()
        soz.sozlesme_no = 'PS-2026-0777'
        soz.notlar = '<script>alert(1)</script>Guvenli'
        soz.save(update_fields=['sozlesme_no', 'notlar'])

        bad = self.client.get(f'/personel/api/sozlesmeler/{soz.id}/print-html/')
        self.assertEqual(bad.status_code, 403)

        token = create_print_token(soz.id, self.kurum.id, doc_type=DOC_PERSONEL_SOZLESME)
        ok = self.client.get(
            f'/personel/api/sozlesmeler/{soz.id}/print-html/',
            HTTP_X_PRINT_TOKEN=token,
        )
        self.assertEqual(ok.status_code, 200)
        self.assertIn('text/html', ok['Content-Type'])
        self.assertIn("default-src 'none'", ok['Content-Security-Policy'])
        body = ok.content.decode('utf-8')
        self.assertIn('PS-2026-0777', body)
        self.assertNotIn('<script>alert(1)</script>', body)
        self.assertIn('&lt;script&gt;alert(1)&lt;/script&gt;Guvenli', body)
