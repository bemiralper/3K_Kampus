import { expect, test } from '@playwright/test';

const baseRow = {
  sozlesme_id: 1, personel_id: 1, sozlesme_turu_display: 'Karma',
  sabit_maas: 800, ders_ucreti_toplam: 200, ozel_ders_hakedis_toplam: 75,
  prim: 0, fazla_mesai: 0, ek_odeme: 0, avans: 75, kesintiler: 0, brut_toplam: 1075,
  odeme_tarihi: null, notlar: '',
};
const rows = [
  { ...baseRow, id: 1, personel_ad: 'Deneme Personel', net_hakedis: 1000, durum: 'HESAPLANDI', durum_display: 'Hesaplandı' },
  { ...baseRow, id: 2, personel_ad: 'Onaylı Personel', net_hakedis: 500, durum: 'ONAYLANDI', durum_display: 'Onaylandı' },
  { ...baseRow, id: 3, personel_ad: 'İptal Personel', net_hakedis: 900, durum: 'IPTAL', durum_display: 'İptal' },
  { ...baseRow, id: 4, personel_ad: 'Negatif Personel', net_hakedis: -50, durum: 'HESAPLANDI', durum_display: 'Hesaplandı' },
  { ...baseRow, id: 5, personel_ad: 'Pasif Örnek', personel_aktif: false, net_hakedis: 0, durum: 'HESAPLANDI', durum_display: 'Hesaplandı' },
];

for (const width of [390, 820, 1440]) {
  test(`ödeme onayında dönem toplamı, seçim ve hata yönetimi (${width}px)`, async ({ page }) => {
    let failLoad = true;
    let approved = false;
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });
    await page.route('**/api/**', (route) => {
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
      if (path.endsWith('/finans/odeme-secenekleri/')) return route.fulfill({ json: { success: true, data: { finans_write: true, gider_kategorileri: [], mali_hesaplar: [], odeme_yontemleri: [] } } });
      if (path.endsWith('/hakedis/')) return route.fulfill({ status: failLoad ? 500 : 200, json: failLoad
        ? { success: false, error: 'Bordro yükleme hatası.' }
        : { success: true, data: approved ? rows.map((row) => row.id === 1 ? { ...row, durum: 'ONAYLANDI', durum_display: 'Onaylandı' } : row) : rows } });
      if (path.endsWith('/hakedis/1/onayla/')) {
        if (!approved) return route.fulfill({ status: 400, json: { success: false, error: 'Bordro kilitli.' } });
        return route.fulfill({ json: { success: true } });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/admin/personel/sozlesmeler/odeme-onay');
    await expect(page.getByText('Bordro yükleme hatası.', { exact: true })).toBeVisible();
    failLoad = false;
    await page.getByRole('button', { name: 'Tekrar dene' }).click();
    const records = page.getByRole('region', { name: 'Ödeme kayıtları' });
    await expect(records.getByRole('link', { name: 'Deneme Personel' })).toBeVisible();
    expect(await records.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const total = page.getByText('Dönem net toplamı', { exact: true }).locator('..');
    await expect(total).toContainText('1.450,00');
    await expect(records.getByRole('checkbox', { name: 'Negatif Personel bordrosunu seç' })).toHaveCount(0);
    await expect(records.getByText('Pasif personel', { exact: true })).toBeVisible();
    await expect(records.getByRole('checkbox', { name: 'Pasif Örnek bordrosunu seç' })).toHaveCount(0);
    await records.getByRole('checkbox', { name: 'Deneme Personel bordrosunu seç' }).check();
    await records.getByRole('combobox', { name: 'Bordro durumu' }).selectOption('ONAYLANDI');
    await expect(records.getByText('1 bordro seçili')).toHaveCount(0);
    await expect(total).toContainText('1.450,00');
    await expect(records.getByText(/Görünen net toplam/)).toContainText('500,00');
    await records.getByRole('combobox', { name: 'Bordro durumu' }).selectOption('HESAPLANDI');

    const row = records.getByRole('listitem').filter({ has: page.getByRole('link', { name: 'Deneme Personel' }) });
    await row.getByRole('button', { name: 'Bordro kalemleri' }).click();
    await expect(row.getByText('Özel ders')).toBeVisible();
    await row.getByRole('button', { name: 'Onayla', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Bordroyu onayla' });
    await expect(dialog).toContainText('Deneme Personel');
    await expect(dialog).toContainText('1.000,00');
    await dialog.getByRole('button', { name: 'Onayla' }).click();
    await expect(dialog.getByText('Deneme Personel: Bordro kilitli.')).toBeVisible();
    approved = true;
    await dialog.getByRole('button', { name: 'Onayla' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('1 bordro onaylandı.', { exact: true })).toBeVisible();
  });
}
