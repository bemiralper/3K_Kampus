import { expect, test } from '@playwright/test';

const rows = [
  { id: 11, oturum: 11, ogretmen: 1, ogretmen_ad: 'Deneme Öğretmen', ders: 1, ders_ad: 'Matematik', tarih: '2026-12-01',
    sure_dk: 50, birim_ucret: 600, tutar: 500, aciklama: 'Ücret hesaplandı', durum: 'TASLAK', durum_display: 'Taslak',
    hesap_detayi: { ucret_tipi: 'SAAT_BASI', ucretli_dakika: 50 } },
  { id: 12, oturum: 12, ogretmen: 2, ogretmen_ad: 'Deneme Öğretmen', ders: 1, ders_ad: 'Matematik', tarih: '2026-12-01',
    sure_dk: 50, birim_ucret: 700, tutar: 700, aciklama: 'Ücret hesaplandı', durum: 'ONAYLANDI', durum_display: 'Onaylandı' },
];

for (const width of [390, 820, 1440]) {
  test(`hakediş kapsamı, ayrıntı ve hata durumu (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let failLoad = false;
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      if (path.includes('/legacy/kurumlar')) return route.fulfill({ json: { success: true, data: {
        kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
        subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
        egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
      } } });
      if (path.endsWith('/ozel-ders/hakedis/')) {
        const params = new URL(route.request().url()).searchParams;
        expect(params.get('page')).toBe('1');
        const teacher = params.get('ogretmen_id');
        const listed = rows.filter((row) => !teacher || String(row.ogretmen) === teacher);
        return route.fulfill(failLoad ? { status: 500, json: { success: false, error: 'Dönem yüklenemedi' } } : {
          json: {
            success: true, data: listed, capabilities: { can_manage: true, can_approve: true },
            pagination: { page: 1, filtered_count: listed.length, period_count: rows.length,
              filtered_total: listed.reduce((total, row) => total + row.tutar, 0), period_total: 1200,
              counts: { TASLAK: 1, ONAYLANDI: 1, INCELEME: 0, BORDOYA_ISLENDI: 0 },
              approved_for_transfer: !teacher || teacher === '2' ? 1 : 0,
              teachers: rows.map((row) => [row.ogretmen, row.ogretmen_ad]), students: [],
              lessons: [[1, { ad: 'Matematik' }]],
            },
          },
        });
      }
      if (path.endsWith('/bordro-onizleme/')) {
        expect(route.request().postDataJSON().ogretmen_id).toBe(2);
        return route.fulfill({ json: { success: true, data: { satirlar: [
          { ogretmen: 'Deneme Öğretmen', sozlesme_id: 2, adet: 1, tutar: '700.00' },
        ], engeller: [{ ogretmen: 'Deneme Öğretmen', neden: 'Bordro kilitli' }] } } });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });
    await page.goto('/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi');
    await expect(page.getByRole('heading', { name: 'Özel Dersler' })).toBeVisible({ timeout: 15_000 });
    const teacher = page.getByRole('button', { name: 'Öğretmen', exact: true });
    await teacher.click();
    await page.getByRole('option', { name: 'Deneme Öğretmen (#1)' }).click();
    await expect(page.getByRole('button', { name: 'Ayrıntı', exact: true })).toHaveCount(1);
    await page.getByRole('button', { name: 'Ayrıntı', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('50 ücretli dakika');
    await page.getByRole('dialog').getByRole('button', { name: 'Kapat', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await teacher.click();
    await page.getByRole('option', { name: 'Deneme Öğretmen (#2)' }).click();
    await page.getByRole('button', { name: 'Öğretmeni Bordroya Aktar' }).click();
    await expect(page.getByRole('dialog')).toContainText('Bordro kilitli');
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Bordroya Aktar', exact: true })).toBeDisabled();
    await page.getByRole('dialog').getByRole('button', { name: 'Vazgeç', exact: true }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    failLoad = true;
    await page.getByRole('button', { name: 'Sonraki ay' }).click();
    await expect(page.getByText('Dönem yüklenemedi')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ayrıntı', exact: true })).toHaveCount(0);
  });
}

test('öğretmen özeti tüm sayfalardaki hakediş kayıtlarını toplar (OZL2-01)', async ({ page }) => {
  const multiRows = Array.from({ length: 30 }, (_, i) => ({
    id: 200 + i,
    oturum: 200 + i,
    ogretmen: i < 25 ? 1 : 3,
    ogretmen_ad: i < 25 ? 'Birinci Sayfa Hoca' : 'İkinci Sayfa Hoca',
    ders: 1,
    ders_ad: 'Matematik',
    tarih: '2026-12-01',
    sure_dk: 50,
    birim_ucret: 500,
    tutar: 500,
    aciklama: 'Ücret hesaplandı',
    durum: 'TASLAK',
    durum_display: 'Taslak',
    hesap_detayi: { ucret_tipi: 'SAAT_BASI', ucretli_dakika: 50 },
  }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 1,
            username: 'mock',
            is_staff: true,
            is_superuser: true,
            role_code: 'super_admin',
            portals: [{ code: 'admin' }],
            active_portal: 'admin',
          },
        },
      });
    }
    if (path.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (path.endsWith('/ozel-ders/hakedis/')) {
      const pageParam = url.searchParams.get('page');
      if (!pageParam) {
        return route.fulfill({
          json: {
            success: true,
            data: multiRows,
            capabilities: { can_manage: true, can_approve: true },
          },
        });
      }
      return route.fulfill({
        json: {
          success: true,
          data: multiRows.slice(0, 25),
          capabilities: { can_manage: true, can_approve: true },
          pagination: {
            page: 1,
            filtered_count: multiRows.length,
            period_count: multiRows.length,
            filtered_total: 15000,
            period_total: 15000,
            counts: { TASLAK: 30, ONAYLANDI: 0, INCELEME: 0, BORDOYA_ISLENDI: 0 },
            approved_for_transfer: 0,
            teachers: [
              [1, 'Birinci Sayfa Hoca'],
              [3, 'İkinci Sayfa Hoca'],
            ],
            students: [],
            lessons: [[1, { ad: 'Matematik' }]],
          },
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi');
  const ozetTab = page.getByRole('button', { name: 'Öğretmen Özeti (2)' });
  await expect(ozetTab).toBeVisible({ timeout: 15_000 });
  await ozetTab.click();
  await expect(page.getByText('İkinci Sayfa Hoca')).toBeVisible();
  await expect(page.getByText('Birinci Sayfa Hoca')).toBeVisible();
});

test('öğretmen özeti sunucu teacher_summary geldiğinde ekstra tam-liste çağrısı yapmaz (Öneri-1)', async ({ page }) => {
  let pageRequests = 0;
  let unpaginatedRequests = 0;
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 1,
            username: 'mock',
            is_staff: true,
            is_superuser: true,
            role_code: 'super_admin',
            portals: [{ code: 'admin' }],
            active_portal: 'admin',
          },
        },
      });
    }
    if (path.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (path.endsWith('/ozel-ders/hakedis/')) {
      if (url.searchParams.get('page')) pageRequests += 1;
      else unpaginatedRequests += 1;
      return route.fulfill({
        json: {
          success: true,
          data: [rows[0]],
          capabilities: { can_manage: true, can_approve: true },
          pagination: {
            page: 1,
            filtered_count: 35,
            period_count: 35,
            filtered_total: 17500,
            period_total: 17500,
            counts: { TASLAK: 35, ONAYLANDI: 0, INCELEME: 0, BORDOYA_ISLENDI: 0 },
            approved_for_transfer: 0,
            teachers: [[1, 'Deneme Öğretmen'], [9, 'Sunucu Özeti Hocası']],
            students: [],
            lessons: [[1, { ad: 'Matematik' }]],
            teacher_summary: [
              {
                ogretmen: 9,
                ogretmen_ad: 'Sunucu Özeti Hocası',
                dersler: [{ ad: 'Matematik', kisa_ad: 'Mat' }],
                count: 10,
                sure_dk: 500,
                taslak: 10,
                inceleme: 0,
                onayli: 0,
                bordro: 0,
                tutar: 6000,
              },
              {
                ogretmen: 1,
                ogretmen_ad: 'Deneme Öğretmen',
                dersler: [{ ad: 'Matematik', kisa_ad: 'Mat' }],
                count: 25,
                sure_dk: 1250,
                taslak: 25,
                inceleme: 0,
                onayli: 0,
                bordro: 0,
                tutar: 11500,
              },
            ],
          },
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi');
  const ozetTab = page.getByRole('button', { name: 'Öğretmen Özeti (2)' });
  await expect(ozetTab).toBeVisible({ timeout: 15_000 });
  await ozetTab.click();
  await expect(page.getByText('Sunucu Özeti Hocası')).toBeVisible();
  expect(pageRequests).toBeGreaterThanOrEqual(1);
  expect(unpaginatedRequests).toBe(0);
});
