import { expect, test } from '@playwright/test';
import { jsPDF } from 'jspdf';

const documentFixture = new jsPDF();
documentFixture.text('Bordro', 20, 20);
const pdfBody = Buffer.from(documentFixture.output('arraybuffer'));

const data = {
  personel: {
    id: 1,
    ad: 'Deneme',
    soyad: 'Personel',
    tam_ad: 'Deneme Personel',
    aktif_mi: true,
    brans: 'Matematik',
    gorev: 'Öğretmen',
    sube_ad: 'Merkez Şube',
    iban: 'TR33 0006 1005 1978 6457 8413 26',
    iban_sahibi: 'Deneme Personel',
    eksik_iban: false,
  },
  sozlesmeler: [
    {
      id: 42,
      sozlesme_no: 'SZ-2026-042',
      sozlesme_turu: 'KARMA',
      sozlesme_turu_display: 'Karma (Maaş + Ders Ücreti)',
      durum: 'AKTIF',
      durum_display: 'Aktif',
      baslangic_tarihi: '2026-09-01',
      bitis_tarihi: '2027-06-30',
      net_maas: 35000,
      ders_ucreti_aktif: true,
      ders_birim_ucret: 500,
      ders_ucret_tipi: 'SAAT_BASI',
      brans: 'Matematik',
      gorev: 'Öğretmen',
    },
  ],
  hakedisler: [
    {
      id: 1, ay: 12, yil: 2026, durum: 'ODENDI', durum_display: 'Ödendi',
      brut_toplam: 37500, net_hakedis: 35000, sabit_maas: 35000, avans: 2500,
      odeme_tarihi: '2026-12-31', prim: 0, fazla_mesai: 0, ek_odeme: 2500, kesintiler: 0,
      toplam_ders_saati: 0, ders_ucreti_toplam: 0, ozel_ders_hakedis_toplam: 0,
      odeme_hesaplari: [
        { hesap_ad: 'Denizbank', hesap_turu: 'banka', hesap_turu_ad: 'Banka', yontem_ad: 'Havale / EFT', tutar: 35000 },
      ],
    },
    {
      id: 2, ay: 11, yil: 2026, durum: 'HESAPLANDI', durum_display: 'Hesaplandı',
      brut_toplam: 35000, net_hakedis: 35000, sabit_maas: 35000,
      avans: 0, kesintiler: 0, toplam_ders_saati: 0, ders_ucreti_toplam: 0,
    },
  ],
  avanslar: [
    {
      id: 1, tarih: '2026-12-01', mahsup_ay: 12, mahsup_yil: 2026, tutar: 2500,
      aciklama: 'Aralık avansı', mahsup_durum: 'ODENDI', mahsup_durum_display: 'Ödendi',
    },
  ],
  ozet: {
    toplam_ay: 2, odenen_ay: 1, bekleyen_ay: 1,
    toplam_odenen: 35000, toplam_odenecek: 35000,
    toplam_verilen_avans: 2500, toplam_avans: 2500, kalan_avans: 0,
    toplam_brut: 72500, toplam_net: 70000, toplam_ders_saat: 0,
    toplam_sabit_maas: 70000, toplam_ders_ucreti: 0, toplam_ozel_ders: 0,
    toplam_ek_kazanc: 2500, toplam_kesinti: 0,
  },
};

for (const width of [390, 820, 1440]) {
  test(`ödeme geçmişi, filtreler, koyu tema ve PDF akışı (${width}px)`, async ({ page }) => {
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
    await expect(history.getByText('Matematik · Öğretmen')).toBeVisible();
    await expect(history.getByRole('link', { name: /SZ-2026-042/ })).toBeVisible();
    await expect(history.getByRole('region', { name: 'Dönem ödeme bilançosu' })).toContainText('%50 ödendi');
    expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

    // AuraSelect durum filtresi
    await history.getByRole('button', { name: /Bordro durumu/i }).click();
    await page.getByRole('option', { name: 'Ödendi', exact: true }).click();
    await expect(history.getByRole('button', { name: /Kasım 2026/ })).toHaveCount(0);

    // Özet ve Detaylı PDF indirme
    const historyDownload = page.waitForEvent('download');
    await history.getByRole('button', { name: 'Özet PDF indir' }).click();
    expect((await historyDownload).suggestedFilename()).toBe('odeme_gecmisi.pdf');
    const detailedDownload = page.waitForEvent('download');
    await history.getByRole('button', { name: 'Detaylı PDF indir' }).click();
    expect((await detailedDownload).suggestedFilename()).toBe('odeme_gecmisi_detay.pdf');

    // Satır dökümü + tekil Bordro PDF önizleme modalı
    await history.getByRole('button', { name: /Aralık 2026/ }).click();
    await expect(history.getByText('Avans mahsubu', { exact: true })).toBeVisible();
    await expect(history.getByRole('link', { name: /Dönem bordrosuna git/ })).toBeVisible();
    await history.getByRole('button', { name: 'Bordro PDF' }).click();

    const dialog = page.getByRole('dialog', { name: 'Aralık 2026 bordrosu' });
    await expect(dialog.locator('iframe')).toHaveAttribute('src', /^blob:/);
    expect(page.context().pages()).toHaveLength(1);
    const download = page.waitForEvent('download', (file) => file.suggestedFilename() === 'bordro_Örnek.pdf');
    await dialog.getByRole('link', { name: 'PDF indir' }).click();
    expect((await download).suggestedFilename()).toBe('bordro_Örnek.pdf');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // Avanslar sekmesi (WAI-ARIA role="tab")
    await history.getByRole('tab', { name: /Avanslar/ }).click();
    await expect(history.getByText('Mahsup dönemi · Aralık 2026')).toBeVisible();
    await expect(history.getByText('Aralık avansı')).toBeVisible();
  });
}
