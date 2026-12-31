import { expect, test } from '@playwright/test';
import { jsPDF } from 'jspdf';

const documentFixture = new jsPDF();
documentFixture.text('Bordro', 20, 20);
const pdfBody = Buffer.from(documentFixture.output('arraybuffer'));

const data = {
  personel: { id: 1, ad: 'Deneme', soyad: 'Personel', tam_ad: 'Deneme Personel' },
  hakedisler: [
    { id: 1, ay: 12, yil: 2026, durum: 'ODENDI', durum_display: 'Ödendi', brut_toplam: 5000, net_hakedis: 4500, sabit_maas: 5000, avans: 500,
      odeme_tarihi: '2026-12-06', prim: 0, fazla_mesai: 0, ek_odeme: 0, kesintiler: 0, toplam_ders_saati: 0, ders_ucreti_toplam: 0 },
    { id: 2, ay: 11, yil: 2026, durum: 'HESAPLANDI', durum_display: 'Hesaplandı', brut_toplam: 1000, net_hakedis: 1000 },
  ],
  avanslar: [{ id: 1, tarih: '2026-12-01', mahsup_ay: 12, mahsup_yil: 2026, tutar: 500 }],
  ozet: { toplam_ay: 2, odenen_ay: 1, toplam_odenen: 4500, toplam_odenecek: 1000, toplam_verilen_avans: 500,
    toplam_avans: 500, toplam_brut: 6000, toplam_net: 5500, toplam_ders_saat: 0 },
};

for (const width of [390, 820, 1440]) {
  test(`ödeme geçmişi, filtreler ve PDF akışı (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/api/me')) {
        return route.fulfill({ json: { authenticated: true, user: {
          id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
          portals: [{ code: 'admin' }], active_portal: 'admin',
        } } });
      }
      if (path.endsWith('/odeme-gecmisi/')) return route.fulfill({ json: { success: true, data } });
      if (path.endsWith('/odeme-gecmisi/pdf/')) {
        const query = new URL(route.request().url()).searchParams;
        const report = query.get('rapor');
        expect([...query.keys()]).toEqual(['rapor']);
        expect(['ozet', 'detay']).toContain(report);
        const filename = report === 'detay' ? 'odeme_gecmisi_detay.pdf' : 'odeme_gecmisi.pdf';
        return route.fulfill({
          contentType: 'application/pdf',
          headers: { 'content-disposition': `attachment; filename="${filename}"` },
          body: pdfBody,
        });
      }
      if (path.endsWith('/hakedis/1/pdf/')) {
        return route.fulfill({
          contentType: 'application/pdf',
          headers: { 'content-disposition': "attachment; filename*=utf-8''bordro_%C3%96rnek.pdf" },
          body: pdfBody,
        });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/admin/personel/sozlesmeler/personel-detay/1');
    const history = page.getByRole('region', { name: 'Ödeme Geçmişi' });
    await expect(history).toBeVisible();
    expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await history.getByRole('combobox', { name: 'Bordro durumu' }).click();
    await page.getByRole('option', { name: 'Ödendi', exact: true }).click();
    await expect(history.getByRole('button', { name: /Kasım 2026/ })).toHaveCount(0);
    const historyDownload = page.waitForEvent('download');
    await history.getByRole('button', { name: 'Özet PDF indir' }).click();
    expect((await historyDownload).suggestedFilename()).toBe('odeme_gecmisi.pdf');
    const detailedDownload = page.waitForEvent('download');
    await history.getByRole('button', { name: 'Detaylı PDF indir' }).click();
    expect((await detailedDownload).suggestedFilename()).toBe('odeme_gecmisi_detay.pdf');
    await history.getByRole('button', { name: /Aralık 2026/ }).click();
    await expect(history.getByText('Avans mahsubu', { exact: true })).toBeVisible();
    await history.getByRole('button', { name: 'Bordro PDF' }).click();

    const dialog = page.getByRole('dialog', { name: 'Aralık 2026 bordrosu' });
    await expect(dialog.locator('iframe')).toHaveAttribute('src', /^blob:/);
    expect(page.context().pages()).toHaveLength(1);
    const download = page.waitForEvent('download', (file) => file.suggestedFilename() === 'bordro_Örnek.pdf');
    await dialog.getByRole('link', { name: 'PDF indir' }).click();
    expect((await download).suggestedFilename()).toBe('bordro_Örnek.pdf');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await history.getByRole('button', { name: /Avanslar/ }).click();
    await expect(history.getByText('Mahsup dönemi · Aralık 2026')).toBeVisible();
  });
}
