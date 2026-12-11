import { expect, test } from '@playwright/test';

const feshedilmisSozlesme = {
  id: 187,
  sozlesme_no: 'SZL-2627-0187',
  ogrenci: { id: 58, ad: 'Zehra Beyza', soyad: 'Erden', ogrenci_no: '00058', profil_foto: null },
  veli: {
    id: 10, ad: 'Mehmet', soyad: 'Erden', veli_turu: 'Baba',
    tam_ad: 'Mehmet Erden', telefon: '05519439966', email: 'mehmet@example.com',
  },
  tarih: '2026-09-27',
  paket_adi: 'Ek Hizmetler',
  paket_turu: 'ek_hizmet',
  brut_tutar: 230000,
  kdv_orani: 0,
  kdv_tutari: 21000,
  kdv_dahil_tutar: 230000,
  toplam_indirim_tutari: 30000,
  net_tutar: 200000,
  odeme_turu: 'taksitli',
  taksit_sayisi: 9,
  durum: 'feshedilmis',
  toplam_odenen: 0,
  kalan_borc: 200000,
  odeme_yuzdesi: 0,
  olusturma_tarihi: '2026-09-27T10:00:00Z',
  baslangic_tarihi: '2026-09-27',
  bitis_tarihi: '2027-06-30',
  ilk_odeme_tarihi: '2026-10-27',
  taksit_periyodu: 'aylik',
  muacceliyet_durumu: false,
  cayma_suresi: 14,
  egitim_turu: 'diger',
  versiyon: 1,
  kalemler: [],
  indirimler: [],
  taksitler: [],
  tahsilatlar: [],
  gecmis: [
    {
      id: 1, islem_turu: 'fesih', islem_turu_label: 'Fesih',
      eski_deger: null, yeni_deger: null,
      aciklama: 'Veli talebi ile feshedildi.', islem_yapan: 'Taner Kaya', islem_tarihi: '2026-11-10T12:00:00Z',
    },
    {
      id: 2, islem_turu: 'olusturma', islem_turu_label: 'Oluşturma',
      eski_deger: null, yeni_deger: null,
      aciklama: 'Sözleşme oluşturuldu.', islem_yapan: 'Taner Kaya', islem_tarihi: '2026-09-27T10:00:00Z',
    },
  ],
};

const aktifSozlesme = {
  ...feshedilmisSozlesme,
  id: 188,
  sozlesme_no: 'SZL-2627-0188',
  durum: 'aktif',
  toplam_odenen: 50000,
  kalan_borc: 150000,
  odeme_yuzdesi: 25,
  taksitler: [
    {
      id: 901, taksit_no: 1, vade_tarihi: '2026-11-01', tutar: 25000,
      odenen_tutar: 0, kalan_tutar: 25000, durum: 'beklemede', odeme_yontemi_id: 1,
    },
  ],
};

const fesihDetay = {
  id: 5, sozlesme_id: 187, sozlesme_no: 'SZL-2627-0187',
  fesih_tarihi: '2026-11-10', fesih_nedeni: 'veli_talebi', fesih_nedeni_display: 'Veli Talebi',
  kullanilan_tutar: 35000, kesinti_tutari: 5000, ceza_tutari: 0,
  iade_tutari: 0, iade_yapildi_mi: false, iptal_edilen_taksit_sayisi: 9,
};

for (const width of [390, 820, 1440]) {
  test(`sözleşme detay modern arayüzü: fesih özeti, bağlantılar ve hızlı tahsilat (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });

    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/api/me')) {
        return route.fulfill({ json: { authenticated: true, user: {
          id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
          portals: [{ code: 'admin' }], active_portal: 'admin',
        } } });
      }
      if (path.includes('/legacy/kurumlar')) {
        return route.fulfill({ json: { success: true, data: {
          kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
          subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
          egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
        } } });
      }
      if (path.endsWith('/sozlesmeler/187/fesih/')) return route.fulfill({ json: fesihDetay });
      if (path.endsWith('/sozlesmeler/187/')) return route.fulfill({ json: feshedilmisSozlesme });
      if (path.endsWith('/sozlesmeler/188/')) return route.fulfill({ json: aktifSozlesme });
      if (path.endsWith('/sozlesmeler/')) return route.fulfill({ json: [feshedilmisSozlesme, aktifSozlesme] });
      if (path.endsWith('/odeme-yontemleri/')) return route.fulfill({ json: [{ id: 1, ad: 'Nakit', kod: 'nakit', tip: 'nakit', aktif_mi: true }] });
      return route.fulfill({ json: { success: true, data: [] } });
    });

    // 1. Feshedilmiş sözleşme
    await page.goto('/odeme-takip?sozlesme=187');
    await expect(page.getByRole('heading', { name: 'Zehra Beyza Erden' })).toBeVisible();
    await expect(page.getByTestId('fesih-ozet-bandi')).toContainText('Veli Talebi');
    await expect(page.getByTestId('fesih-ozet-bandi')).toContainText('İptal edilen taksit: 9');
    await expect(page.getByTestId('sozlesme-kpi-grid')).toContainText('Fesih Sonrası Durum');
    await expect(page.getByText('KDV (Kalem bazlı)')).toBeVisible();
    await expect(page.getByText('KDV Oranı')).toHaveCount(0);
    await expect(page.getByText('Mehmet Erden').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Telefonu Kopyala' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Öğrenci Profili' })).toHaveAttribute('href', /\/58$/);
    await expect(page.getByRole('link', { name: 'Öğrenci Finansı' })).toHaveAttribute('href', /\/58\?tab=finans$/);
    await expect(page.getByTestId('sozlesme-islem-gecmisi')).toContainText('Veli talebi ile feshedildi.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Sekme geçişleri: Kalemler, Belgeler, Tahsilatlar, Genel Bilgiler
    const subTabs = page.getByRole('tablist', { name: 'Sözleşme bölümleri' });
    await subTabs.getByRole('tab', { name: /Kalemler/ }).click();
    await expect(page.getByRole('heading', { name: 'Sözleşme Kalemleri' })).toBeVisible();
    await subTabs.getByRole('tab', { name: /Belgeler/ }).click();
    await expect(page.getByRole('heading', { name: 'Sözleşme Belgeleri' })).toBeVisible();
    await expect(page.getByText('Fesih Belgesi', { exact: true }).first()).toBeVisible();
    await subTabs.getByRole('tab', { name: /Tahsilatlar/ }).click();
    await expect(page.getByRole('heading', { name: 'Tahsilat Geçmişi' })).toBeVisible();
    await subTabs.getByRole('tab', { name: /Genel Bilgiler/ }).click();

    // 2. Aktif sözleşme: üstten hızlı Tahsilat Al ve Belgeler menüsü
    await page.goto('/odeme-takip?sozlesme=188');
    await expect(page.getByRole('button', { name: 'Tahsilat Al' })).toBeVisible();
    await page.getByRole('button', { name: 'Belgeler ▾' }).click();
    await expect(page.getByRole('menuitem', { name: 'WhatsApp · Ödeme Planı' })).toBeVisible();
    await page.getByRole('button', { name: 'Tahsilat Al' }).click();
    await expect(page.getByRole('heading', { name: /Tahsilat Kaydı/i })).toBeVisible();
  });
}
