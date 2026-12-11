import { expect, test } from '@playwright/test';

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  sozlesme_no: 'SZ-1', ogrenci_no: '', veli_email: null, sube_id: 1, sube_ad: 'Merkez',
  sinif_id: null, sinif_ad: '', rehber_ogretmen: '', taksit_no: 1, sozlesme_tutari: 40000,
  toplam_odenen: 0, durum_renk: 'orange', liste_durumu: 'gecikmis', egitim_yili_id: 1,
  already_sent_24h: false, son_tahsilat_tarihi: null, son_tahsilat_tutari: null, ...over,
});

const results = [
  row({
    taksit_id: 11, taksit_ids: [11, 12], taksit_sayisi: 2, sozlesme_id: 1, ogrenci_id: 1,
    ogrenci_adi: 'Ayşe Yılmaz', veli_adi: 'Fatma Yılmaz', veli_telefon: '05321112233',
    vade_tarihi: '2026-11-01', gecikme_gun: 41, taksit_tutari: 7500, kalan_tutar: 7500,
    toplam_gecikmis_tutar: 7500, toplam_kalan_borc: 30000, durum_label: '30+ Gün Gecikmiş', durum_renk: 'red',
    son_tahsilat_tarihi: '2026-10-15', son_tahsilat_tutari: 2500,
  }),
  row({
    taksit_id: 21, taksit_ids: [21], taksit_sayisi: 1, sozlesme_id: 2, ogrenci_id: 2,
    ogrenci_adi: 'Berk Demir', veli_adi: 'Ali Demir', veli_telefon: '05329998877',
    vade_tarihi: '2026-12-08', gecikme_gun: 4, taksit_tutari: 3000, kalan_tutar: 3000,
    toplam_gecikmis_tutar: 3000, toplam_kalan_borc: 12000, durum_label: '1-7 Gün Gecikmiş', durum_renk: 'yellow',
  }),
];

const ozet = {
  toplam_geciken_tutar: 10500, geciken_ogrenci_sayisi: 2, bugun_vadesi_gelen: 0,
  otuz_artı_geciken: 7500, ortalama_gecikme_gun: 22, tahsilat_basarisi_orani: 0,
  yaslandirma: [
    { aralik: '1-7', tutar: 3000, taksit_sayisi: 1, ogrenci_sayisi: 1 },
    { aralik: '8-15', tutar: 0, taksit_sayisi: 0, ogrenci_sayisi: 0 },
    { aralik: '16-30', tutar: 0, taksit_sayisi: 0, ogrenci_sayisi: 0 },
    { aralik: '30+', tutar: 7500, taksit_sayisi: 2, ogrenci_sayisi: 1 },
  ],
};

for (const width of [390, 820, 1440]) {
  test(`gecikmiş ödemeler: dağılım filtresi, sade liste ve detay (${width}px)`, async ({ page }) => {
    const listQueries: URLSearchParams[] = [];
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      if (path.includes('/legacy/kurumlar')) return route.fulfill({ json: { success: true, data: {
        kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
        subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
        egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
      } } });
      if (/\/overdue-payments\/\d+\/$/.test(path)) {
        return route.fulfill({ json: { ...results[0], finans: {
          sozlesme_no: 'SZ-1', sozlesme_tutari: 40000, toplam_odenen: 10000, kalan_borc: 30000,
          geciken_tutar: 7500, geciken_taksit_sayisi: 2, son_tahsilat_tarihi: '2026-10-15', son_tahsilat_tutari: 2500,
        }, geciken_taksitler: [
          { taksit_id: 11, taksit_no: 1, vade_tarihi: '2026-11-01', tutar: 5000, odenen_tutar: 0, kalan_tutar: 5000, gecikme_gun: 41 },
          { taksit_id: 12, taksit_no: 2, vade_tarihi: '2026-12-01', tutar: 2500, odenen_tutar: 0, kalan_tutar: 2500, gecikme_gun: 11 },
        ], iletisim: { veli: 'Fatma Yılmaz', telefon: '05321112233', email: null },
        gecmis: { son_arama: null, son_whatsapp: null, son_not: null } } });
      }
      if (path.endsWith('/overdue-payments/')) {
        listQueries.push(url.searchParams);
        const aralik = url.searchParams.get('gecikme_araligi');
        const filtered = aralik === '30+' ? results.slice(0, 1) : results;
        return route.fulfill({ json: {
          ozet, results: filtered, count: filtered.length, page: 1, page_size: 25, total_pages: 1,
          liste_toplam_geciken_tutar: filtered.reduce((s, r) => s + (r.toplam_gecikmis_tutar as number), 0),
        } });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/finans/gecikmis-odemeler');
    await expect(page.getByText('Toplam Geciken', { exact: true })).toBeVisible();
    await expect(page.getByText('Tahsilat Başarısı')).toHaveCount(0);
    await expect(page.getByText('Ayşe Yılmaz').first()).toBeVisible();
    await expect(page.getByTestId('filtre-toplam')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    if (width < 992) {
      await expect(page.getByTestId('geciken-kart-listesi')).toBeVisible();
      await expect(page.locator('.ant-table')).toHaveCount(0);
      await expect(page.locator('.geciken-kart').first()).toContainText('Kalan borç');
      const sorted = page.waitForRequest((r) => r.url().includes('ordering=-toplam_kalan_borc'));
      await page.locator('.geciken-sirala').click();
      await page.locator('.ant-select-item-option').filter({ hasText: 'En yüksek kalan borç' }).click();
      await sorted;
    } else {
      const headers = page.locator('.ant-table-thead th');
      await expect(headers.filter({ hasText: 'Geciken Tutar' })).toHaveCount(1);
      await expect(headers.filter({ hasText: 'Toplam Kalan Borç' })).toHaveCount(1);
      await expect(headers.filter({ hasText: 'Taksit Kalan' })).toHaveCount(0);
      await expect(headers.filter({ hasText: 'Son Ödeme' })).toHaveCount(0);
      await expect(page.locator('.ant-table-tbody')).toContainText('İlk vade 01.11.2026');
      await expect(page.locator('.ant-table-tbody')).toContainText('Hiç ödeme yok');

      const sorted = page.waitForRequest((r) => r.url().includes('toplam_kalan_borc'));
      await headers.filter({ hasText: 'Toplam Kalan Borç' }).click();
      await sorted;
    }

    const filtered = page.waitForRequest((r) => r.url().includes('gecikme_araligi=30%2B'));
    await page.getByTestId('aging-30+').click();
    await filtered;
    await expect(page.getByTestId('aging-30+')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('filtre-toplam')).toContainText('1 öğrenci');
    await expect(page.getByText('Berk Demir')).toHaveCount(0);

    await page.getByRole('button', { name: 'Tümünü göster' }).click();
    await expect(page.getByText('Berk Demir').first()).toBeVisible();
    await expect(page.getByTestId('filtre-toplam')).toHaveCount(0);

    await page.getByRole('button', { name: 'Detay' }).first().click();
    const drawer = page.locator('.fd-panel').filter({ hasText: 'Geciken Taksitler' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('2 geciken taksit');
    await expect(drawer.getByTestId('drawer-taksit-11')).toContainText('Taksit #1');
    await expect(drawer.getByTestId('drawer-taksit-12')).toContainText('Taksit #2');
    await expect(drawer.getByRole('button', { name: 'Tahsilat Al' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Telefonu kopyala' })).toBeVisible();
    await expect(drawer.getByRole('link', { name: /Ödeme Planı/ })).toHaveAttribute('href', /sozlesme=1&sub=odeme-plani/);
    await expect(drawer.getByRole('link', { name: /Tahsilat Geçmişi/ })).toHaveAttribute('href', /sozlesme=1&sub=tahsilatlar/);
    await expect(drawer.getByRole('link', { name: /Öğrenci Finansı/ })).toHaveAttribute('href', /\/1\?tab=finans$/);
    await expect(drawer.getByRole('link', { name: /Öğrenci Profili/ })).toBeVisible();
    await expect(drawer.getByRole('link', { name: /Cari Hesaplar/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Not Ekle' })).toHaveCount(0);
    expect(listQueries.length).toBeGreaterThan(0);
  });
}
