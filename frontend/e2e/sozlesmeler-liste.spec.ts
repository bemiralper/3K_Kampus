import { expect, test } from '@playwright/test';

const contracts = [
  { id: 9, sozlesme_no: 'PS-2026-0008', personel_ad: 'Deneme Personel', sozlesme_turu: 'KARMA', durum: 'AKTIF',
    baslangic_tarihi: '2026-09-01', bitis_tarihi: '2027-05-31', egitim_yili_display: '2026–2027',
    net_maas: 63000, plan_donem_sayisi: 9, plan_en_dusuk_net: 63000, plan_en_yuksek_net: 70000,
    ders_ucreti_aktif: true, ders_birim_ucret: 750, ders_ucret_tipi: 'SAAT_BASI' },
  { id: 10, sozlesme_no: 'PS-2026-0009', personel_ad: 'Başka Öğretmen', sozlesme_turu: 'DERS_UCRETLI', durum: 'TASLAK',
    baslangic_tarihi: '2026-09-01', bitis_tarihi: '2027-06-30', egitim_yili_display: '2026–2027',
    net_maas: 0, plan_donem_sayisi: 0, plan_en_dusuk_net: null, plan_en_yuksek_net: null,
    ders_ucreti_aktif: true, ders_birim_ucret: 0, brans_tarifesi_var: true },
];

for (const width of [390, 820, 1440]) {
  test(`sözleşme listesi, arama ve işlem penceresi (${width}px)`, async ({ page }) => {
    let statsCalls = 0;
    let askedForFullName = false;
    let rejectList = true;
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/**', (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      if (path.includes('/legacy/kurumlar')) return route.fulfill({ json: { success: true, data: {
        kurumlar: [{ id: 1, ad: 'Örnek', aktif_mi: true }],
        subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
        egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
      } } });
      if (path.endsWith('/sozlesmeler/stats/')) {
        statsCalls += 1;
        return route.fulfill({ json: { success: true, data: { toplam: 2, aktif: 1, taslak: 1, aktif_net_plan_toplami: 567000 } } });
      }
      if (path.endsWith('/sozlesmeler/9/durum/')) return route.fulfill({
        status: 400, json: { success: false, error: 'Kilitli bordro nedeniyle işlem reddedildi.' },
      });
      if (path.endsWith('/sozlesmeler/')) {
        expect(url.searchParams.get('gorunum')).toBe('liste');
        if (rejectList) return route.fulfill({ status: 500, json: { success: false, error: 'Liste alınamadı.' } });
        const search = url.searchParams.get('search');
        if (search === 'Deneme Personel') askedForFullName = true;
        const data = contracts.filter((row) => (!search || row.personel_ad === search)
          && (!url.searchParams.get('durum') || row.durum === url.searchParams.get('durum')));
        return route.fulfill({ json: { success: true, data } });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/admin/personel/sozlesmeler');
    const list = page.getByRole('region', { name: 'Sözleşme listesi', exact: true });
    await expect(list.getByText('Liste alınamadı.', { exact: true })).toBeVisible();
    await expect(list.getByText('Bu kapsamda sözleşme bulunmuyor.')).toHaveCount(0);
    rejectList = false;
    await list.getByRole('button', { name: 'Tekrar dene' }).click();
    await expect(list.getByRole('link', { name: 'Deneme Personel', exact: true })).toBeVisible();
    await expect(list.getByText('Branşa özel ders tarifesi')).toBeVisible();
    await expect(list.getByText('Net plan aralığı · 9 dönem')).toBeVisible();
    expect(await list.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);

    const summaryCallsBeforeSearch = statsCalls;
    await list.getByRole('textbox', { name: 'Personel veya sözleşme numarası ara' }).fill('Deneme   Personel');
    await expect(list.getByRole('link', { name: 'Başka Öğretmen' })).toHaveCount(0);
    expect(askedForFullName).toBe(true);
    expect(statsCalls).toBe(summaryCallsBeforeSearch);

    await list.getByRole('button', { name: 'Deneme Personel işlemleri' }).click();
    await page.getByRole('menuitem', { name: 'Pasife al' }).click();
    const dialog = page.getByRole('dialog', { name: 'Sözleşmeyi pasife al' });
    await expect(dialog.getByText('PS-2026-0008', { exact: false })).toBeVisible();
    await dialog.getByRole('button', { name: 'Onayla', exact: true }).click();
    await expect(dialog.getByText('Kilitli bordro nedeniyle işlem reddedildi.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Vazgeç' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(list.locator('[data-status="AKTIF"]')).toHaveText('Aktif');

    await list.getByRole('checkbox', { name: 'Tüm yıllar' }).check();
    await expect(list.getByText('2026–2027 eğitim yılı')).toBeVisible();
  });
}

test('yeni sözleşme önce taslak kaydedilir ve aktivasyon başarısızsa mevcut kayda dönülür', async ({ page }) => {
  const writes: string[] = [];
  await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
      id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
      portals: [{ code: 'admin' }], active_portal: 'admin',
    } } });
    if (path.includes('/legacy/kurumlar')) return route.fulfill({ json: { success: true, data: {
      kurumlar: [{ id: 1, ad: 'Örnek', aktif_mi: true }],
      subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
      egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
    } } });
    if (path.endsWith('/sozlesmeler/helper-data/')) return route.fulfill({ json: { success: true, data: {
      personeller: [{ id: 1, ad: 'Deneme', soyad: 'Personel', tam_ad: 'Deneme Personel' }],
      sozlesme_turleri: [{ value: 'TAM_ZAMANLI', label: 'Tam zamanlı' }],
    } } });
    if (path.endsWith('/sozlesmeler/preview-hesap/')) return route.fulfill({ json: { success: true, data: {
      toplam_maas: 0, toplam_calisma_suresi_ay: 9, haftalik_calisma_saati: 40, ders_ucreti: 0,
      ders_ucret_tipi: '', sgk_gun: 30, haftalik_calisma_gun: 5, gunluk_ucret: 0, saatlik_ucret: 0,
      tahmini_aylik_maliyet: 0, kalan_gun: 0,
    } } });
    if (path.endsWith('/sozlesmeler/') && route.request().method() === 'POST') {
      writes.push(route.request().postDataJSON().durum);
      return route.fulfill({ status: 201, json: { success: true, data: { id: 9 } } });
    }
    if (path.endsWith('/sozlesmeler/9/durum/')) {
      writes.push(route.request().postDataJSON().durum);
      return route.fulfill({ status: 400, json: { success: false, error: 'Aktifleştirilemedi.' } });
    }
    if (path.endsWith('/sozlesmeler/9/')) return route.fulfill({ json: { success: true, data: {
      ...contracts[0], durum: 'TASLAK', sozlesme_turu_display: 'Karma', ders_ucretleri: [],
    } } });
    return route.fulfill({ json: { success: true, data: [] } });
  });

  const previewed = page.waitForResponse((r) => r.url().includes('/sozlesmeler/preview-hesap/'));
  await page.goto('/admin/personel/sozlesmeler/yeni');
  await page.getByRole('combobox', { name: 'Personel *' }).click();
  await page.getByRole('option', { name: 'Deneme Personel', exact: true }).click();
  await previewed;
  await page.getByRole('button', { name: 'Kaydet ve aktifleştir', exact: true }).click();
  await expect.poll(() => writes).toEqual(['TASLAK', 'AKTIF']);
  await expect(page).toHaveURL(/\/sozlesmeler\/9\?aktivasyon=1$/);
  await expect(page.getByText(/Sözleşme taslak olarak kaydedildi/)).toBeVisible();
});

test('sözleşme düzenlemeden geri dönünce masaüstü tablo düzeni korunur', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
      id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
      portals: [{ code: 'admin' }], active_portal: 'admin',
    } } });
    if (path.includes('/legacy/kurumlar')) return route.fulfill({ json: { success: true, data: {
      kurumlar: [{ id: 1, ad: 'Örnek', aktif_mi: true }],
      subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
      egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
    } } });
    if (path.endsWith('/sozlesmeler/')) return route.fulfill({ json: { success: true, data: contracts } });
    if (path.endsWith('/sozlesmeler/stats/')) return route.fulfill({ json: { success: true, data: {
      toplam: 2, aktif: 1, taslak: 1, tur_dagilimi: { KARMA: 1, DERS_UCRETLI: 1 }, aktif_net_plan_toplami: 567000,
    } } });
    if (path.endsWith('/sozlesmeler/9/')) return route.fulfill({ json: { success: true, data: {
      ...contracts[0], personel_id: 1, brut_maas: 0, sgk_gun: 30, haftalik_calisma_gun_sayisi: 5,
      haftalik_izin_gunleri: [], maas_plani: [], mesai_saatleri: [], maddeler: [], ders_ucretleri: [],
    } } });
    if (path.endsWith('/sozlesmeler/helper-data/')) return route.fulfill({ json: { success: true, data: {
      personeller: [], gorevlendirmeler: [], branslar: [],
      sozlesme_turleri: [{ value: 'KARMA', label: 'Karma' }], sozlesme_durumlari: [], ucret_tipleri: [], ders_ucret_tipleri: [],
    } } });
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/admin/personel/sozlesmeler');
  await page.getByRole('button', { name: 'Deneme Personel düzenle' }).click();
  await expect(page.getByRole('heading', { name: 'Sözleşme Düzenle' })).toBeVisible();
  await page.getByRole('button', { name: 'Listeye Dön' }).click();
  await expect(page.getByRole('heading', { name: 'Personel Sözleşmeleri' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sayfa yolu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deneme Personel düzenle' })).toBeVisible();
  const containerName = await page.locator('[class*="prs-page"]').evaluate((el) => getComputedStyle(el).containerName);
  expect(containerName).toBe('contract-hub');

  await page.getByRole('button', { name: 'Deneme Personel düzenle' }).click();
  await expect(page.getByRole('heading', { name: 'Sözleşme Düzenle' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Personel Sözleşmeleri' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sayfa yolu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deneme Personel düzenle' })).toBeVisible();
});
