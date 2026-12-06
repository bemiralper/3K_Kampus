import { expect, test } from '@playwright/test';
import { jsPDF } from 'jspdf';

const doc = new jsPDF();
doc.text('Sozlesme', 20, 20);
const pdf = Buffer.from(doc.output('arraybuffer'));

const contract = {
  id: 9, personel_id: 2, personel_ad: 'Örnek Personel', sozlesme_no: 'PS-2026-0008',
  sozlesme_turu: 'KARMA', sozlesme_turu_display: 'Karma (Maaş + Ders Ücreti)',
  durum: 'AKTIF', durum_display: 'Aktif', baslangic_tarihi: '2026-09-01', bitis_tarihi: '2027-05-31',
  egitim_yili_display: '2026–2027', sube_ad: 'Örnek Şube', net_maas: 63000, sgk_gun: 20,
  ders_ucreti_aktif: true, ders_ucret_tipi: 'SAAT_BASI', ders_birim_ucret: 700.25, ders_ucretleri: [],
  toplam_sozlesme_bedeli: 600000, toplam_calisma_suresi_ay: 10.5,
  ozet: { toplam_maas: 133000, toplam_calisma_suresi_ay: 9, haftalik_calisma_saati: 46.5 },
  maas_plani: [
    { sira_no: 1, baslangic_tarihi: '2026-09-01', bitis_tarihi: '2026-09-30', calisilan_gun: 30, maas: 63000 },
    { sira_no: 2, baslangic_tarihi: '2026-10-03', bitis_tarihi: '2026-10-31', calisilan_gun: 29, maas: 70000 },
  ],
  mesai_saatleri: [
    { gun: 1, aktif: false }, { gun: 2, aktif: true, baslangic: '09:00', bitis: '19:30', mola_dakika: 0 },
  ],
};

for (const width of [390, 820, 1440]) {
  test(`sözleşme detay ve belge önizlemesi (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    let detailFails = true;
    let pdfFails = true;
    let detailLoads = 0;
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      if (path.endsWith('/sozlesmeler/9/')) {
        detailLoads += 1;
        return route.fulfill({ status: detailFails ? 500 : 200, json: detailFails
          ? { success: false, error: 'Sözleşme yüklenemedi.' } : { success: true, data: contract } });
      }
      if (path.endsWith('/sozlesmeler/9/pdf/')) {
        if (pdfFails) return route.fulfill({ status: 500, json: { error: 'Belge üretilemedi.' } });
        return route.fulfill({ contentType: 'application/pdf', body: pdf });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/admin/personel/sozlesmeler/9');
    await expect(page.getByText('Sözleşme yüklenemedi.', { exact: true })).toBeVisible();
    detailFails = false;
    await page.getByRole('button', { name: 'Tekrar dene' }).click();
    await expect(page.getByRole('heading', { name: 'Örnek Personel', exact: true })).toBeVisible();
    await expect(page.getByText('9 ay', { exact: true })).toBeVisible();
    await expect(page.getByText('10,5 ay', { exact: true })).toHaveCount(0);
    await expect(page.getByText('66.500 ₺', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Ders ücretleri' }).getByText('700,25 ₺')).toBeVisible();
    await expect(page.getByText(/Plan dönemleri arasında tarih boşluğu/)).toBeVisible();
    const plan = page.getByRole('region', { name: 'Maaş planı' });
    await expect(plan.getByText('Eylül 2026', { exact: true })).toBeVisible();
    expect(await plan.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.getByRole('button', { name: 'PDF önizle' }).click();
    const modal = page.getByRole('dialog', { name: 'Sözleşme PDF önizlemesi' });
    await expect(modal.getByText('Belge üretilemedi.')).toBeVisible();
    pdfFails = false;
    await modal.getByRole('button', { name: 'Tekrar dene' }).click();
    await expect(modal.locator('iframe')).toHaveAttribute('src', /^blob:/);
    await expect(modal.getByRole('link', { name: 'PDF indir' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toHaveCount(0);

    const loadsBeforeInvalidRoute = detailLoads;
    await page.goto('/admin/personel/sozlesmeler/9abc');
    await expect(page.getByRole('heading', { name: '404', exact: true })).toBeVisible();
    expect(detailLoads).toBe(loadsBeforeInvalidRoute);
  });
}
