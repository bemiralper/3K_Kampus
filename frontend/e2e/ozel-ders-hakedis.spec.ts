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
