import { expect, test } from '@playwright/test';

const mockSozlesmeler = [
  {
    id: 187,
    sozlesme_no: 'SZL-2627-0187',
    ogrenci: { id: 58, ad: 'Zehra Beyza', soyad: 'Erden', ogrenci_no: '00058', profil_foto: null },
    tarih: '2026-09-27',
    paket_adi: 'Ek Hizmetler',
    paket_turu: 'ek_hizmet',
    brut_tutar: 200000,
    kdv_orani: 0,
    kdv_tutari: 0,
    kdv_dahil_tutar: 200000,
    toplam_indirim_tutari: 0,
    net_tutar: 200000,
    odeme_turu: 'taksitli',
    taksit_sayisi: 9,
    durum: 'feshedilmis',
    toplam_odenen: 0,
    kalan_borc: 200000,
    odeme_yuzdesi: 0,
    olusturma_tarihi: '2026-09-27T10:00:00Z',
  },
  {
    id: 188,
    sozlesme_no: 'SZL-2627-0188',
    ogrenci: { id: 59, ad: 'Elif', soyad: 'Harmandar', ogrenci_no: '00059', profil_foto: null },
    tarih: '2026-09-26',
    paket_adi: 'Sayısal Grup',
    paket_turu: 'grup',
    brut_tutar: 265000,
    kdv_orani: 10,
    kdv_tutari: 24090,
    kdv_dahil_tutar: 265000,
    toplam_indirim_tutari: 0,
    net_tutar: 265000,
    odeme_turu: 'taksitli',
    taksit_sayisi: 10,
    durum: 'aktif',
    toplam_odenen: 65000,
    kalan_borc: 200000,
    odeme_yuzdesi: 25,
    olusturma_tarihi: '2026-09-26T10:00:00Z',
    kalemler: [],
    indirimler: [],
    taksitler: [],
    tahsilatlar: [],
    gecmis: [],
  },
];

const mockTahsilatlar = [
  {
    id: 501,
    sozlesme_id: 188,
    sozlesme_no: 'SZL-2627-0188',
    ogrenci_adi: 'Elif Harmandar',
    taksit_id: 901,
    taksit_no: 1,
    odeme_yontemi: { id: 1, ad: 'Nakit', tip: 'nakit' },
    tutar: 65000,
    tahsilat_tarihi: '2026-10-05',
    referans_no: 'REF-1',
    tahsilat_turu: 'taksit',
    durum: 'aktif',
    iptal_nedeni: '',
    iptal_tarihi: null,
    islem_yapan: 'Taner',
    aciklama: '',
    olusturma_tarihi: '2026-10-05T10:00:00Z',
  },
  {
    id: 502,
    sozlesme_id: 188,
    sozlesme_no: 'SZL-2627-0188',
    ogrenci_adi: 'Elif Harmandar',
    taksit_id: null,
    taksit_no: null,
    odeme_yontemi: { id: 1, ad: 'Nakit', tip: 'nakit' },
    tutar: 5000,
    tahsilat_tarihi: '2026-10-10',
    referans_no: 'IADE-1',
    tahsilat_turu: 'iade',
    durum: 'aktif',
    iptal_nedeni: '',
    iptal_tarihi: null,
    islem_yapan: 'Taner',
    aciklama: '',
    olusturma_tarihi: '2026-10-10T10:00:00Z',
  },
];

const mockDashboard = {
  toplam_sozlesme: 2,
  brut_toplam: 265000,
  toplam_indirim: 0,
  toplam_hacim: 265000,
  toplam_tahsilat: 65000,
  acik_alacak: 200000,
  geciken_tutar: 25000,
  geciken_taksit_sayisi: 1,
  bu_ay_tahsilat: 65000,
  ort_tahsil_suresi: 3,
};

const mockVadesiGecenler = [
  {
    id: 901,
    taksit_no: 2,
    vade_tarihi: '2026-11-01',
    tutar: 25000,
    odenen_tutar: 0,
    kalan_tutar: 25000,
    durum: 'gecikmis',
    sozlesme_no: 'SZL-2627-0188',
    ogrenci_adi: 'Elif Harmandar',
  },
];

const mockRisk = [
  {
    ogrenci_id: 59,
    ogrenci_adi: 'Elif Harmandar',
    ogrenci_no: '00059',
    toplam_taksit: 10,
    gecikme_sayisi: 1,
    ort_gecikme_gun: 12,
    kismi_oran: 0,
    odeme_orani: 25,
    vade_uyum_orani: 75,
    vadesi_gelen_sayisi: 2,
    toplam_tutar: 265000,
    toplam_odenen: 65000,
    kalan_borc: 200000,
    risk_skoru: 62,
    risk_seviye: 'orta',
  },
];

for (const width of [360, 768, 1024, 1440, 1920]) {
  test(`sözleşme / tahsilat ana sayfa 3 sekme ve akışkan yerleşim (${width}px)`, async ({ page }) => {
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
      if (path.endsWith('/sozlesmeler/188/')) return route.fulfill({ json: mockSozlesmeler[1] });
      if (path.endsWith('/sozlesmeler/')) return route.fulfill({ json: mockSozlesmeler });
      if (path.endsWith('/tahsilatlar/')) return route.fulfill({ json: mockTahsilatlar });
      if (path.endsWith('/dashboard/')) return route.fulfill({ json: mockDashboard });
      if (path.endsWith('/taksitler/vadesi-gecenler/')) return route.fulfill({ json: mockVadesiGecenler });
      if (path.endsWith('/risk-skorlari/')) return route.fulfill({ json: mockRisk });
      if (path.endsWith('/odeme-yontemleri/')) return route.fulfill({ json: [{ id: 1, ad: 'Nakit', kod: 'nakit', tip: 'nakit', aktif_mi: true }] });
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/odeme-takip');
    await expect(page.getByRole('heading', { name: 'Sözleşme / Tahsilat' })).toBeVisible();

    // 1. Sözleşmeler sekmesi: üst modern header kartı + kısayol + feshedilmiş sözleşme satırında sözleşme no görünür, KPI kartları yok
    await expect(page.getByText('Net Sözleşme Hacmi')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Gecikmiş Ödemeler' })).toHaveAttribute('href', '/finans/gecikmis-odemeler');
    await expect(page.locator('text=SZL-2627-0187 >> visible=true').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Hızlı durum chip filtresi
    const chipGroup = page.getByRole('group', { name: 'Hızlı durum filtreleri' });
    await chipGroup.getByRole('button', { name: /Feshedilmiş/ }).click();
    await expect(page.locator('text=Zehra Beyza Erden >> visible=true').first()).toBeVisible();
    await chipGroup.getByRole('button', { name: /Tümü/ }).click();

    // 2. Tahsilatlar sekmesi: iade ayrı gösterilir, Net Tahsilat = 65.000 - 5.000 = 60.000
    const mainTabs = page.getByRole('tablist', { name: 'Sözleşme ve tahsilat' });
    await mainTabs.getByRole('tab', { name: /Tahsilatlar/ }).click();
    await expect(page.getByText('Aktif Tahsilat (1)')).toBeVisible();
    await expect(page.getByText('İade (1)')).toBeVisible();
    await expect(page.getByText('Net Tahsilat')).toBeVisible();
    await expect(page.getByText('₺60.000')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // 3. Raporlar sekmesi: tıklanabilir öğrenci linki ve sözleşmeye giden vadesi geçen satır
    await mainTabs.getByRole('tab', { name: /Raporlar/ }).click();
    await expect(page.getByRole('heading', { name: 'Öğrenci Bazlı Risk' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Elif Harmandar' })).toHaveAttribute('href', /\/59\?tab=finans$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // Vadesi geçen taksit satırına tıklayınca sözleşme detayı açılır
    await page.getByRole('button', { name: 'SZL-2627-0188' }).click();
    await expect(page.getByRole('heading', { name: 'Elif Harmandar' })).toBeVisible();
  });
}
