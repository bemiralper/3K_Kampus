"""
Gün Sonu Detay Raporu — finans mantığı, mutabakat ve PDF HTML şablonu birim testleri.
"""
from datetime import date, timedelta
from decimal import Decimal

from django.test import SimpleTestCase, TestCase
from django.utils import timezone

from apps.finans.application.export.gun_sonu_detay_report_html import build_gun_sonu_detay_html
from apps.finans.application.export.report_html_template import _brand_display
from apps.finans.application.gun_sonu_detay_report_service import GunSonuDetayReportService, _banka_label
from apps.finans.application.gun_sonu_finans_helpers import (
    bugun_islem_q,
    build_kasa_ozeti,
    fmt_tl_tr,
    gun_datetime_araligi,
    gun_local_datetime_q,
    kasa_acilis_bakiye,
    kasa_gunluk_hareket,
    kova_listesi_with_yuzde,
    odeme_tip_to_bucket,
)
from apps.finans.constants.account_types import MaliHesapTipi
from apps.finans.constants.hareket_types import HareketKaynagi, HareketYonu, TransferTuru
from apps.finans.constants.payment_types import OdemeYontemiTipi


class GunSonuFinansHelpersTest(SimpleTestCase):
    def test_odeme_tip_to_bucket_separate_cek_senet(self):
        self.assertEqual(odeme_tip_to_bucket(OdemeYontemiTipi.CEK), 'cek')
        self.assertEqual(odeme_tip_to_bucket(OdemeYontemiTipi.SENET), 'senet')
        self.assertEqual(odeme_tip_to_bucket(OdemeYontemiTipi.NAKIT), 'nakit')
        self.assertEqual(odeme_tip_to_bucket(OdemeYontemiTipi.POS), 'kredi_karti')
        self.assertEqual(odeme_tip_to_bucket(None), 'diger')

    def test_kova_listesi_yuzde_toplam(self):
        rows = kova_listesi_with_yuzde({
            'nakit': {'toplam': 600, 'adet': 2},
            'havale': {'toplam': 400, 'adet': 1},
        })
        self.assertEqual(len(rows), 3)
        self.assertTrue(rows[-1]['is_total'])
        self.assertEqual(rows[-1]['tutar'], 1000)
        nakit = next(r for r in rows if r['tip'] == 'nakit')
        self.assertEqual(nakit['yuzde'], 60.0)

    def test_empty_kova_listesi(self):
        rows = kova_listesi_with_yuzde({})
        self.assertEqual(rows, [])

    def test_fmt_tl_tr_negative_and_signed(self):
        self.assertEqual(fmt_tl_tr(Decimal('39000')), '₺39.000,00')
        self.assertEqual(fmt_tl_tr(Decimal('-1017.50')), '-₺1.017,50')
        self.assertEqual(fmt_tl_tr(Decimal('34062.50'), signed=True), '+₺34.062,50')
        self.assertEqual(fmt_tl_tr(Decimal('-1017.50'), signed=True), '-₺1.017,50')
        self.assertEqual(fmt_tl_tr(None), '—')

    def test_brand_display_deduplicates_same_institution_and_branch(self):
        self.assertEqual(_brand_display('3K Kampüs', '3K Kampüs'), '3K Kampüs')
        self.assertEqual(_brand_display('3K Kampüs', '3k kampüs'), '3K Kampüs')
        self.assertEqual(_brand_display('3K Kampüs', 'Merkez Şube'), '3K Kampüs · Merkez Şube')


class GunSonuDateHelpersTest(SimpleTestCase):
    def test_gun_datetime_araligi_covers_full_local_day(self):
        gun = date(2026, 7, 7)
        start, end = gun_datetime_araligi(gun)
        self.assertLess(start, end)
        local_start = timezone.localtime(start)
        self.assertEqual(local_start.date(), gun)
        self.assertEqual(local_start.hour, 0)

    def test_bugun_islem_q_includes_both_date_and_created_at_paths(self):
        q = bugun_islem_q('tahsilat_tarihi', date(2026, 7, 7))
        self.assertIn('tahsilat_tarihi', str(q))
        self.assertIn('created_at', str(q))

    def test_gun_local_datetime_q_uses_range_not_date_lookup(self):
        q = gun_local_datetime_q('updated_at', date(2026, 7, 7))
        sql = str(q)
        self.assertIn('updated_at__gte', sql)
        self.assertIn('updated_at__lte', sql)
        self.assertNotIn('updated_at__date', sql)

    def test_bugun_alinan_toplam_imports_tahsilat(self):
        """Regression: NameError on Tahsilat crashed detay rapor (HTTP 500)."""
        import inspect
        from apps.finans.application import gun_sonu_finans_helpers as helpers

        src = inspect.getsource(helpers.bugun_alinan_toplam)
        self.assertIn('from apps.odeme_takip.domain.models import Tahsilat', src)


class BankaLabelTest(SimpleTestCase):
    def test_banka_label_from_banka_field(self):
        class Hesap:
            banka = 'garanti'
            banka_adi = ''

        self.assertEqual(_banka_label(Hesap()), 'Garanti BBVA')

    def test_banka_label_missing(self):
        self.assertEqual(_banka_label(None), '—')


class GunSonuDetayReconciliationAndHtmlTest(TestCase):
    """Gerçek mutabakat senaryosu: POS + Nakit tahsilat, nakit gider, transfer ve PDF HTML doğrulaması."""

    def setUp(self):
        from apps.egitim_yili.domain.models import EgitimYili
        from apps.finans.application.bakiye_hareketi_service import BakiyeHareketiService
        from apps.finans.application.hesap_transferi_service import HesapTransferiService
        from apps.finans.domain.bakiye_hareketi import BakiyeHareketi
        from apps.finans.domain.financial_account import MaliHesap
        from apps.finans.domain.payment_method import OdemeYontemi
        from apps.kurum.domain.models import Kurum
        from apps.sube.domain.models import Sube

        self.kurum = Kurum.objects.create(ad='3K Kampüs', kod='3KK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='3K Kampüs', kod='MRK')
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)

        self.kasa = MaliHesap.objects.create(sube=self.sube, ad='Merkez Nakit Kasa', tip=MaliHesapTipi.KASA)
        self.banka = MaliHesap.objects.create(sube=self.sube, ad='Garanti Bankası', tip=MaliHesapTipi.BANKA, banka='garanti')
        self.odeme_nakit = OdemeYontemi.objects.create(kurum=self.kurum, ad='Nakit', tip=OdemeYontemiTipi.NAKIT)
        self.odeme_pos = OdemeYontemi.objects.create(kurum=self.kurum, ad='POS', tip=OdemeYontemiTipi.POS)

        self.today = timezone.localdate()
        self.yesterday = self.today - timedelta(days=1)
        self.bakiye_svc = BakiyeHareketiService()
        self.transfer_svc = HesapTransferiService()
        self.BakiyeHareketi = BakiyeHareketi

    def test_kasa_acilis_sum_based_and_excludes_acilis_from_daily_inflow(self):
        # Önceki günden zinciri kopuk (bakiye_sonrasi=0 kalmış) iki hareket + bugünkü ACILIS
        self.BakiyeHareketi.objects.create(
            mali_hesap=self.kasa, kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            yon=HareketYonu.GIRIS, tutar=Decimal('5000'), kaynak=HareketKaynagi.TAHSILAT,
            bakiye_oncesi=0, bakiye_sonrasi=0, islem_tarihi=self.yesterday,
        )
        self.BakiyeHareketi.objects.create(
            mali_hesap=self.kasa, kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            yon=HareketYonu.GIRIS, tutar=Decimal('2000'), kaynak=HareketKaynagi.ACILIS,
            bakiye_oncesi=0, bakiye_sonrasi=2000, islem_tarihi=self.today,
        )
        self.BakiyeHareketi.objects.create(
            mali_hesap=self.kasa, kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            yon=HareketYonu.GIRIS, tutar=Decimal('10100'), kaynak=HareketKaynagi.TAHSILAT,
            bakiye_oncesi=7000, bakiye_sonrasi=17100, islem_tarihi=self.today,
        )
        self.BakiyeHareketi.objects.create(
            mali_hesap=self.kasa, kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            yon=HareketYonu.CIKIS, tutar=Decimal('11117.50'), kaynak=HareketKaynagi.GIDER,
            bakiye_oncesi=17100, bakiye_sonrasi=Decimal('5982.50'), islem_tarihi=self.today,
        )

        acilis = kasa_acilis_bakiye([self.kasa.id], self.today)
        giris, cikis = kasa_gunluk_hareket([self.kasa.id], self.today)
        ozet = build_kasa_ozeti(self.kurum.id, self.today, self.sube.id)

        self.assertEqual(acilis, Decimal('7000.00'))
        self.assertEqual(giris, Decimal('10100.00'))
        self.assertEqual(cikis, Decimal('11117.50'))
        self.assertEqual(ozet['gunluk_net_degisim'], Decimal('-1017.50'))
        self.assertEqual(ozet['beklenen_kasa'], Decimal('5982.50'))

    def test_transfers_not_double_counted_in_kasa_hareketleri_and_cancelled_ignored(self):
        self.bakiye_svc.hareket_olustur(
            mali_hesap_id=self.kasa.id, kurum_id=self.kurum.id, sube_id=self.sube.id,
            egitim_yili_id=self.ey.id, yon=HareketYonu.GIRIS, tutar=Decimal('10000'),
            kaynak=HareketKaynagi.TAHSILAT, islem_tarihi=self.today,
        )
        t1, err = self.transfer_svc.transfer_yap({
            'kaynak_hesap_id': self.kasa.id,
            'hedef_hesap_id': self.banka.id,
            'tutar': Decimal('3000'),
            'transfer_tarihi': self.today,
            'transfer_turu': TransferTuru.KASADAN_BANKAYA,
            'egitim_yili_id': self.ey.id,
        })
        self.assertIsNone(err)

        t2, err2 = self.transfer_svc.transfer_yap({
            'kaynak_hesap_id': self.kasa.id,
            'hedef_hesap_id': self.banka.id,
            'tutar': Decimal('1500'),
            'transfer_tarihi': self.today,
            'transfer_turu': TransferTuru.KASADAN_BANKAYA,
            'egitim_yili_id': self.ey.id,
        })
        self.assertIsNone(err2)
        _, cancel_err = self.transfer_svc.iptal(t2.id, neden='Hatalı tutar')
        self.assertIsNone(cancel_err)

        report = GunSonuDetayReportService().build_detay_rapor(
            self.kurum.id, self.today, self.sube.id, hazirlayan='Tuba Korkmaz', notlar='Kasa kontrol edildi.',
        )
        detay = report['detay_rapor']

        # Aktif transfer sadece 3.000 TL; iptal edilen 1.500 TL aktarım toplamına girmemeli
        self.assertEqual(detay['kasa_ozeti']['bankaya_aktarim'], Decimal('3000.00'))
        self.assertEqual(detay['banka_hareketleri']['kasadan_bankaya'], Decimal('3000.00'))
        # Kasa hareketleri: 1 tahsilat + 1 aktif transfer + 1 iptal edilen transfer + 1 iptal ters kaydı = 4 satır (çift sayım yok)
        self.assertEqual(len(detay['kasa_hareketleri']), 4)

        # Yanıltıcı "Eksik kasa sayımı" uyarısı üst uyarı listesinde olmamalı
        self.assertFalse(any('Eksik kasa sayımı' in u['mesaj'] for u in detay['uyarilar']))

        html_doc = build_gun_sonu_detay_html(report, orientation='landscape')
        self.assertIn('GÜN SONU DETAY RAPORU', html_doc)
        self.assertNotIn('3K Kampüs · 3K Kampüs', html_doc)
        self.assertIn('Kasa kontrol edildi.', html_doc)
        self.assertIn(detay['meta']['olusturulma'], html_doc)

    def test_kullanici_islem_detayi_separates_giren_and_cikan(self):
        svc = GunSonuDetayReportService()
        blocks = svc._kullanici_islem_detayi(
            tahsilat_listesi=[{
                'personel': 'Tuba Korkmaz', 'saat': '10:15',
                'ogrenci': 'Zeynep Yılmaz', 'makbuz': 'TH-01', 'tutar': Decimal('39000.00'),
            }],
            gelir_hareketleri=[{
                'personel': 'Tuba Korkmaz', 'saat': '13:15',
                'kategori': 'Yayın Satışı', 'gelir_kodu': 'GL-01', 'tutar': Decimal('6180.00'),
            }],
            gider_hareketleri=[{
                'personel': 'Tuba Korkmaz', 'saat': '16:10',
                'kategori': 'Kırtasiye', 'gider_kodu': 'GD-01', 'tutar': Decimal('11117.50'),
            }],
        )
        self.assertEqual(len(blocks), 1)
        b = blocks[0]
        self.assertEqual(b['adet'], 3)
        self.assertEqual(b['giren_toplam'], Decimal('45180.00'))
        self.assertEqual(b['cikan_toplam'], Decimal('11117.50'))
        self.assertEqual(b['toplam'], Decimal('56297.50'))

