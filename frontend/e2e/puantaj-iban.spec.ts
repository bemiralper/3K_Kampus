import { expect, test } from '@playwright/test';

const iban = 'TR330006100519786457841326';
const row = {
  id: 1, sozlesme_id: 1, personel_id: 1, personel_ad: 'Deneme Personel',
  personel_iban: iban.replace(/(.{4})/g, '$1 ').trim(), personel_iban_sahibi: 'Deneme Personel',
  sozlesme_turu: 'TAM_ZAMANLI', sozlesme_turu_display: 'Tam zamanlı', durum: 'HESAPLANDI', durum_display: 'Hesaplandı',
  yil: 2026, ay: 12, sabit_maas: 1000, toplam_ders_saati: 0, ders_basi_ucret: 20, ders_ucreti_toplam: 0,
  prim: 0, fazla_mesai: 0, ek_odeme: 0, avans: 0, kesintiler: 0, brut_toplam: 1000, net_hakedis: 1000,
};

for (const width of [390, 820, 1440]) {
  test(`bordro IBAN rehberi, çekmece, düzenleme ve avans pencereleri (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      let data: unknown = [];
      if (path.includes('/legacy/kurumlar')) data = {
        kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
        subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
        egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
      };
      if (path.endsWith('/hakedis/')) data = [row, { ...row, id: 2, personel_ad: 'Başka Personel', personel_iban: 'TR000000000000000000000000' }, { ...row, id: 3, personel_ad: 'Onaylı Personel', durum: 'ONAYLANDI', durum_display: 'Onaylandı' }];
      if (path.endsWith('/hakedis/stats/')) data = { kayit_sayisi: 3, toplam_brut: 3000, toplam_net: 3000, toplam_ders_saat: 0 };
      if (path.endsWith('/hakedis/kontroller/')) data = { yil: 2026, ay: 12, ozet: { hata: 0, uyari: 0, bilgi: 0 }, kontroller: [], satir_bulgulari: {}, olusturma: '' };
      if (path.endsWith('/odeme-gecmisi/')) data = {
        personel: { id: 1, ad: 'Deneme', soyad: 'Personel', tam_ad: 'Deneme Personel' },
        hakedisler: [], avanslar: [],
        ozet: { toplam_ay: 0, odenen_ay: 0, toplam_odenen: 0, toplam_odenecek: 0, toplam_verilen_avans: 0 },
      };
      if (path.endsWith('/finans/odeme-secenekleri/')) data = { gider_kategorileri: [], mali_hesaplar: [], odeme_yontemleri: [] };
      return route.fulfill({ json: { success: true, data } });
    });

    await page.goto('/admin/personel/sozlesmeler/puantaj?yil=2026&ay=12');
    await expect(page.getByRole('heading', { name: 'Maaş Bordrosu' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Kontrol masası/ })).toContainText('Onay ve ödemeyi engelleyen sorun yok');
    const filter = page.getByRole('textbox', { name: 'Personel, branş veya görev ara' });

    await page.route('**/api/personel/api/export/iban/**', (route) => {
      expect(new URL(route.request().url()).searchParams.get('format')).toBe('xlsx');
      return route.fulfill({
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: 'mock export',
      });
    });
    const ibanExport = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Dışa aktar', exact: true }).click();
    await page.getByRole('menuitem', { name: /IBAN rehberi \(Excel\)/ }).click();
    expect((await ibanExport).suggestedFilename()).toBe('personel_iban_rehberi.xlsx');
    // Liste IBAN numarasını açıkta göstermez
    await expect(page.getByText(row.personel_iban, { exact: true })).toHaveCount(0);

    // Filtre değişince seçim sıfırlanır (görünmeyen satıra toplu işlem yapılmaz)
    await filter.fill('Deneme');
    await page.getByRole('checkbox', { name: 'Deneme Personel seç' }).check();
    await expect(page.getByText('1 bordro seçili', { exact: true })).toBeVisible();
    await filter.fill('Başka');
    await expect(page.getByText('1 bordro seçili', { exact: true })).toHaveCount(0);
    await filter.fill('Deneme');

    await page.getByRole('button', { name: 'Deneme Personel', exact: true }).click();
    const drawer = page.locator('.ant-drawer-content');
    await expect(drawer.getByText('Kazanç ve Kesinti Dökümü')).toBeVisible();
    await drawer.getByRole('button', { name: 'Düzenle', exact: true }).click();
    const edit = page.locator('.ant-modal-content').filter({ has: page.getByLabel('Prim', { exact: true }) });
    await edit.getByLabel('Prim', { exact: true }).fill('1,50');
    await expect(edit.getByText(/1\.001,50/).first()).toBeVisible();
    await edit.getByLabel('Prim', { exact: true }).fill('1,555');
    await expect(edit.getByRole('button', { name: 'Kaydet', exact: true })).toBeDisabled();
    await edit.getByLabel('Prim', { exact: true }).fill('0');
    await edit.getByLabel('Kesintiler', { exact: false }).fill('-10');
    await expect(edit.getByRole('button', { name: 'Kaydet', exact: true })).toBeDisabled();
    await edit.getByLabel('Kesintiler', { exact: false }).fill('');
    await edit.getByRole('button', { name: 'Vazgeç', exact: true }).click();
    await expect(edit).toHaveCount(0);

    await drawer.getByRole('button', { name: 'Avans Yönetimi', exact: true }).click();
    const advance = page.getByRole('dialog', { name: /Avans.*Deneme Personel/ });
    await expect(advance.getByText('1 · Ne kadar avans?')).toBeVisible();
    await expect(advance.getByRole('button', { name: 'Avans ver', exact: true })).toBeDisabled();
    await advance.getByRole('button', { name: 'Kapat', exact: true }).click();
    await expect(advance).toHaveCount(0);
    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toHaveCount(0);

    await filter.fill('');
    const approvedStage = page.getByRole('button', { name: /Onaylandı/ }).filter({ has: page.locator('b') }).first();
    await approvedStage.click();
    await expect(approvedStage).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('checkbox', { name: 'Onaylı Personel seç', exact: true }).check();
    await expect(page.getByRole('button', { name: 'Ödeme kaydet (1)', exact: true })).toBeVisible();
    await approvedStage.click();
    await expect(approvedStage).toHaveAttribute('aria-pressed', 'false');

    const monthResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/hakedis/') && url.searchParams.get('ay') === '10';
    });
    await page.getByRole('button', { name: /Aralık 2026/ }).click();
    await page.getByRole('dialog', { name: 'Dönem seç' }).getByRole('button', { name: 'Eki', exact: true }).click();
    await monthResponse;
    await page.getByRole('button', { name: 'Deneme Personel', exact: true }).click();
    const historyLink = page.locator('.ant-drawer-content').getByRole('link', { name: 'Ödeme Geçmişi', exact: true });
    await expect(historyLink).toHaveAttribute('href', /&ay=10$/);
    await historyLink.click();
    await expect(page.getByRole('heading', { name: 'Ödeme Geçmişi' })).toBeVisible();
    await page.getByRole('link', { name: 'Geri', exact: true }).click();
    await expect(page).toHaveURL(/\/puantaj\?yil=\d{4}&ay=10$/);
    await expect(page.getByRole('button', { name: /Ekim 2026/ })).toBeVisible();
  });
}
