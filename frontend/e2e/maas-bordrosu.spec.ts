import { expect, test, type Page, type Route } from '@playwright/test';

/* Maaş Bordrosu (Bordro Defteri) — yanıtlar sahte; gerçek ödeme/veri yok. */

const iban = 'TR330006100519786457841326';
const base = {
  sozlesme_turu_display: 'Tam Zamanlı (Maaşlı)', yil: 2026, ay: 12, ay_display: 'Aralık',
  toplam_ders_saati: 0, yoklama_ders_saati: 0, planlanan_ders_saati: 0, ders_basi_ucret: 0, ders_ucreti_toplam: 0,
  ozel_ders_hakedis_toplam: 0, ozel_ders_adet: 0, prim: 0, fazla_mesai: 0, ek_odeme: 0, avans: 0, kesintiler: 0,
  gelecek_avans_toplam: 0, gelecek_avans_ozet: [], bekleyen_ozel_ders: { onayli_adet: 0, onayli_tutar: 0, taslak_adet: 0, inceleme_adet: 0 },
  odeme_tarihi: null, finans_gider_id: null, odeme_hesaplari: [], notlar: '', personel_aktif: true,
  personel_iban: iban.replace(/(.{4})/g, '$1 ').trim(), eksik_iban: false, devreden_tutar: 0, devreden_adet: 0,
  updated_at: '2026-12-31T10:00:00Z',
};
const rows = [
  { ...base, id: 1, sozlesme_id: 11, personel_id: 101, personel_ad: 'Deneme Personel', personel_iban_sahibi: 'Deneme Personel',
    sozlesme_turu: 'TAM_ZAMANLI', gorev: 'Muhasebe Uzmanı', brans: '', durum: 'HESAPLANDI', durum_display: 'Hesaplandı',
    sabit_maas: 30000, prim: 1500, avans: 2500, brut_toplam: 31500, net_hakedis: 29000,
    odeme_durumu: 'BEKLIYOR', odenen_tutar: 0, kalan_tutar: 29000, devreden_tutar: 30000, devreden_adet: 1 },
  { ...base, id: 2, sozlesme_id: 12, personel_id: 102, personel_ad: 'Muhammed Emin Abdurrahman Karamanoğlu Yıldırımoğulları',
    sozlesme_turu: 'DERS_UCRETLI', sozlesme_turu_display: 'Ders Ücretli', brans: 'Fizik', gorev: 'Öğretmen', durum: 'HESAPLANDI',
    durum_display: 'Hesaplandı', sabit_maas: 0, toplam_ders_saati: 24, yoklama_ders_saati: 24, ders_basi_ucret: 450,
    ders_ucreti_toplam: 10800, brut_toplam: 10800, net_hakedis: 10800, eksik_iban: true, personel_iban: '',
    odeme_durumu: 'BEKLIYOR', odenen_tutar: 0, kalan_tutar: 10800 },
  { ...base, id: 3, sozlesme_id: 13, personel_id: 103, personel_ad: 'Onaylı Personel', personel_iban_sahibi: 'Onaylı Personel',
    sozlesme_turu: 'KARMA', sozlesme_turu_display: 'Karma', brans: 'Matematik', gorev: 'Öğretmen', durum: 'ONAYLANDI',
    durum_display: 'Onaylandı', sabit_maas: 1250000, toplam_ders_saati: 12, yoklama_ders_saati: 12, ders_basi_ucret: 500,
    ders_ucreti_toplam: 6000, brut_toplam: 1256000, net_hakedis: 1256000, odeme_durumu: 'BEKLIYOR', odenen_tutar: 0, kalan_tutar: 1256000 },
  { ...base, id: 4, sozlesme_id: 14, personel_id: 104, personel_ad: 'Ödenmiş Personel', sozlesme_turu: 'TAM_ZAMANLI',
    gorev: 'Sekreter', durum: 'ODENDI', durum_display: 'Ödendi', sabit_maas: 28000, brut_toplam: 28000, net_hakedis: 28000,
    odeme_tarihi: '2026-12-31', finans_gider_id: 77, finans_bagli: true,
    odeme_hesaplari: [{ hesap_ad: 'Ana Banka', hesap_turu: 'banka', hesap_turu_ad: 'Banka Hesabı', yontem_ad: 'Havale/EFT', tutar: 28000 }],
    odeme_durumu: 'ODENDI', odenen_tutar: 28000, kalan_tutar: 0 },
  { ...base, id: 5, sozlesme_id: 15, personel_id: 105, personel_ad: 'Negatif Netli', sozlesme_turu: 'KARMA', sozlesme_turu_display: 'Karma',
    durum: 'HESAPLANDI', durum_display: 'Hesaplandı', sabit_maas: 20000, kesintiler: 22500, brut_toplam: 20000, net_hakedis: -2500,
    odeme_durumu: 'ODEME_YOK', odenen_tutar: 0, kalan_tutar: 0 },
];
const kontroller = {
  yil: 2026, ay: 12, ozet: { hata: 1, uyari: 2, bilgi: 0 }, olusturma: '2026-12-31T10:00:00Z',
  kontroller: [
    { kod: 'NEGATIF_NET', seviye: 'hata', baslik: 'Negatif net tutar', aciklama: 'Avans ve kesintiler hakedişi aşıyor.',
      cozum: 'Kesintiyi düzeltin.', aksiyon: { tip: 'filtre' }, adet: 1, tutar: -2500,
      kayitlar: [{ hakedis_id: 5, sozlesme_id: 15, personel_id: 105, personel_ad: 'Negatif Netli', detay: 'Net −2.500 ₺' }] },
    { kod: 'IBAN_EKSIK', seviye: 'uyari', baslik: 'IBAN eksik veya geçersiz', aciklama: 'EFT yapılamaz.', cozum: 'IBAN girin.',
      aksiyon: { tip: 'personel' }, adet: 1, tutar: null,
      kayitlar: [{ hakedis_id: 2, sozlesme_id: 12, personel_id: 102, personel_ad: rows[1].personel_ad, detay: 'IBAN yok' }] },
    { kod: 'ONCEKI_DONEM_ACIK', seviye: 'uyari', baslik: 'Önceki dönemlerden ödenmemiş bordro', aciklama: 'Devreden borç var.',
      cozum: 'Döneme geçip ödeyin.', aksiyon: { tip: 'donem', yil: 2026, ay: 11 }, adet: 1, tutar: 30000,
      kayitlar: [{ hakedis_id: 90, sozlesme_id: 11, personel_id: 101, personel_ad: 'Deneme Personel', detay: '11/2026 · Onaylandı' }] },
  ],
  satir_bulgulari: {
    '5': [{ kod: 'NEGATIF_NET', seviye: 'hata', baslik: 'Negatif net tutar', detay: 'Net −2.500 ₺', onay_engeli: true }],
    '2': [{ kod: 'IBAN_EKSIK', seviye: 'uyari', baslik: 'IBAN eksik veya geçersiz', detay: 'IBAN yok' }],
  },
};
const gecmis = [
  { id: 2, islem: 'DUZELTME', islem_display: 'Elle düzeltildi', aciklama: 'Ocak primi',
    degisiklikler: [{ alan: 'prim', etiket: 'Prim', eski: '0.00', yeni: '1500.00' }], net_once: 27500, net_sonra: 29000,
    kullanici: 'Muhasebe Sorumlusu', tarih: '2026-12-30T09:00:00Z' },
  { id: 1, islem: 'OLUSTURMA', islem_display: 'Oluşturuldu', aciklama: '', degisiklikler: [], net_once: null, net_sonra: 27500,
    kullanici: 'Sistem', tarih: '2026-12-29T09:00:00Z' },
];

type Calls = { approve: unknown[]; excel: string[]; list: URLSearchParams[] };

async function mockApi(page: Page, opts: { listStatus?: number; empty?: boolean; kontrolStatus?: number; rows?: typeof rows } = {}): Promise<Calls> {
  const calls: Calls = { approve: [], excel: [], list: [] };
  await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.includes('/auth/api/me')) return route.fulfill({ json: { authenticated: true, user: {
      id: 1, username: 'mock', is_staff: true, is_superuser: true, role_code: 'super_admin',
      portals: [{ code: 'admin' }], active_portal: 'admin',
    } } });
    if (path.includes('/csrf')) return route.fulfill({ json: { success: true } });
    let data: unknown = [];
    if (path.includes('/legacy/kurumlar')) data = {
      kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
      subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
      egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
    };
    if (path.endsWith('/hakedis/')) {
      calls.list.push(url.searchParams);
      if (opts.listStatus) return route.fulfill({ status: opts.listStatus, json: { success: false, error: 'Sunucu hatası: bordrolar okunamadı.' } });
      data = opts.empty ? [] : (opts.rows ?? rows);
    }
    if (path.endsWith('/hakedis/stats/')) data = {
      kayit_sayisi: 5, toplam_brut: 1346300, toplam_net: 1341300, toplam_ders_saat: 36,
      onceki_ay: { yil: 2026, ay: 11, kayit_sayisi: 5, toplam_brut: 1200000, toplam_net: 1190000, toplam_ders_saat: 30 },
      durum_dagilimi: {},
    };
    if (path.endsWith('/hakedis/kontroller/')) {
      if (opts.kontrolStatus) return route.fulfill({ status: opts.kontrolStatus, json: { success: false, error: 'Kontrol servisi geçici olarak erişilemez.' } });
      data = opts.empty
        ? { ...kontroller, ozet: { hata: 0, uyari: 1, bilgi: 0 }, satir_bulgulari: {}, kontroller: [{
          kod: 'BORDRO_EKSIK', seviye: 'uyari', baslik: 'Bordrosu hazırlanmamış personel', aciklama: 'Satır yok.',
          cozum: 'Yeniden hesaplayın.', aksiyon: { tip: 'hesapla' }, adet: 3, tutar: null,
          kayitlar: [{ hakedis_id: null, sozlesme_id: 1, personel_id: 1, personel_ad: 'A', detay: '' }],
        }] }
        : kontroller;
    }
    if (/\/hakedis\/\d+\/gecmis\/$/.test(path)) data = gecmis;
    if (path.endsWith('/hakedis/toplu-onayla/')) {
      calls.approve.push(route.request().postDataJSON());
      data = { onaylanan: 1, hatalar: [] };
    }
    if (path.endsWith('/hakedis/liste-excel/')) {
      calls.excel.push(url.search);
      return route.fulfill({ contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body: 'xlsx' });
    }
    if (path.endsWith('/finans/odeme-secenekleri/')) data = {
      model_a_enabled: true,
      finans_write: true,
      finans_manage: false,
      gider_kategorileri: [{ id: 10, ad: 'Personel Maaşları', ikon: '', renk: '', ust_kategori_id: null }],
      mali_hesaplar: [
        { id: 1, ad: 'Aktif Banka', hesap_turu: 'banka', bakiye: 120000, aktif_mi: true },
        { id: 2, ad: 'Pasif Gizli Hesap', hesap_turu: 'banka', bakiye: 50000, aktif_mi: false },
      ],
      odeme_yontemleri: [
        { id: 101, ad: 'Havale / EFT', mali_hesap_id: 1, tip: 'havale_eft' },
        { id: 102, ad: 'Pasif Havale', mali_hesap_id: 2, tip: 'havale_eft' },
      ],
      masraf_turleri: [],
    };
    if (path.endsWith('/avans/')) data = [];
    return route.fulfill({ json: { success: true, data } });
  });
  return calls;
}

const PAGE = '/admin/personel/sozlesmeler/puantaj?yil=2026&ay=12';

for (const width of [320, 375, 412, 768, 1024, 1366, 1920, 2560]) {
  test(`bordro defteri ${width}px: yatay taşma yok, bilanço okunur`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width < 800 ? 844 : 960 });
    await mockApi(page);
    await page.goto(PAGE);
    await expect(page.getByRole('heading', { name: 'Maaş Bordrosu' })).toBeVisible();
    await expect(page.getByText('Net ödenecek').first()).toBeVisible();
    await expect(page.getByText('Deneme Personel', { exact: true }).first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    if (width < 900) {
      await expect(page.locator('article').first()).toBeVisible();
      await expect(page.locator('table')).toHaveCount(0);
    } else {
      await expect(page.getByRole('table')).toBeVisible();
    }
    await page.screenshot({ path: info.outputPath(`bordro-${width}.png`), fullPage: true });
  });
}

test('masaüstü: kontrol masası filtresi, sıralama, satır dökümü, sütun tercihi ve toplu onay', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  const calls = await mockApi(page);
  await page.goto(PAGE);
  const table = page.getByRole('table');
  await expect(table).toBeVisible();

  // Dönem bilançosu dönem toplamını gösterir (iptal hariç)
  await expect(page.getByRole('region', { name: /Aralık 2026 bordro bilançosu/ })).toContainText('1.321.300'); // 29.000 + 10.800 + 1.256.000 + 28.000 − 2.500

  // Kontrol masası: bulgu sayıları ve listede filtreleme
  await page.getByRole('button', { name: /Kontrol masası/ }).click();
  await expect(page.getByText('Negatif net tutar').first()).toBeVisible();
  await page.getByRole('button', { name: 'Listede göster' }).first().click();
  await expect(table.locator('tbody tr')).toHaveCount(1);
  await expect(table).toContainText('Negatif Netli');
  await page.getByRole('button', { name: 'Kontrol filtresini kaldır' }).click();

  // Sıralama: Net başlığı
  await page.getByRole('button', { name: /^Net/ }).click();
  await expect(table.locator('tbody tr').first()).toContainText('Onaylı Personel');

  // Satır dökümü: kaynaklarıyla hesap ve işlem geçmişi
  await page.getByRole('button', { name: 'Deneme Personel hesap dökümü' }).click();
  await expect(page.getByText('Hesap dökümü')).toBeVisible();
  await expect(page.getByText('Sözleşme maaş planı · Aralık')).toBeVisible();
  await expect(page.getByText('Elle düzeltildi')).toBeVisible();
  await expect(page.getByText('Ocak primi')).toBeVisible();

  // Sütun tercihi kalıcıdır
  await page.getByRole('button', { name: 'Sütunları seç' }).click();
  await page.getByRole('checkbox', { name: 'Kesinti' }).uncheck();
  await page.keyboard.press('Escape');
  await expect(table.getByRole('columnheader', { name: /^Kesinti/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('table').getByRole('columnheader', { name: /^Kesinti/ })).toHaveCount(0);

  // Toplu seçim → yuva → onay (yalnız hazırlıktaki satırlar gönderilir)
  await page.getByRole('checkbox', { name: 'Deneme Personel seç' }).check();
  await page.getByRole('checkbox', { name: 'Onaylı Personel seç' }).check();
  const dock = page.getByRole('region', { name: 'Toplu bordro işlemleri' });
  await expect(dock).toContainText('2 bordro seçili');
  await dock.getByRole('button', { name: 'Onayla (1)' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect(page.getByText('Bordro onaylandı.')).toBeVisible();

  // Excel dışa aktarma
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Dışa aktar', exact: true }).click();
  await page.getByRole('menuitem', { name: /Bordro listesi \(Excel\)/ }).click();
  expect((await download).suggestedFilename()).toBe('maas_bordrosu_12_2026.xlsx');
  expect(calls.excel[0]).toContain('yil=2026');
});

test('akış: hazır bordroları tek tıkla onayla, hatalı satır dahil edilmez', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = await mockApi(page);
  await page.goto(PAGE);
  await page.getByRole('button', { name: '2 hazırı onayla' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('tek tek incelenmesi gereken 1 bordro bu işleme dahil edilmedi.');
  await dialog.getByRole('button', { name: 'Onayla', exact: true }).click();
  await expect.poll(() => calls.approve.length).toBe(1);
  expect(calls.approve[0]).toEqual({ ids: [1, 2] });
});

test('mobil: kart dökümü, işlem menüsü, düzeltme doğrulaması ve kaydedilmemiş değişiklik uyarısı', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  await page.goto(PAGE);
  const card = page.locator('article').filter({ hasText: 'Deneme Personel' });
  await card.getByRole('button', { name: 'Döküm' }).click();
  await expect(card.getByText('Toplam hakediş')).toBeVisible();
  await card.getByRole('button', { name: 'Deneme Personel işlemleri' }).click();
  await page.getByRole('menuitem', { name: 'Kalemleri düzelt' }).click();
  const edit = page.locator('.ant-modal-content').filter({ has: page.getByLabel('Prim', { exact: true }) });
  await edit.getByLabel('Prim', { exact: true }).fill('1,555');
  await expect(edit.getByRole('button', { name: 'Kaydet', exact: true })).toBeDisabled();
  await edit.getByLabel('Prim', { exact: true }).fill('1600');
  await expect(edit.getByRole('button', { name: 'Kaydet', exact: true })).toBeEnabled();
  await edit.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  await expect(page.getByText('Kaydedilmemiş düzeltme')).toBeVisible();
  await page.getByRole('button', { name: 'Düzenlemeye dön' }).click();
  await expect(edit).toBeVisible();
  await edit.getByRole('button', { name: 'Vazgeç', exact: true }).click();
  await page.getByRole('button', { name: 'Değişiklikleri at' }).click();
  await expect(edit).toHaveCount(0);
});

test('onaylı satır: Öde düğmesi ödeme penceresini açar ve IBAN görüntülenir', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await mockApi(page);
  await page.goto(PAGE);
  await page.getByRole('row', { name: /Onaylı Personel/ }).getByRole('button', { name: 'Öde' }).click();
  const payment = page.getByRole('dialog', { name: /Bordro Ödemesi.*Onaylı Personel/ });
  await expect(payment).toBeVisible();
  await payment.getByRole('button', { name: 'IBAN', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Alıcı IBAN’ı' }).getByLabel('IBAN', { exact: true })).toHaveValue(iban);
});

test('durumlar: sunucu hatası yeniden denenebilir; boş dönem hesaplama çağrısı sunar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page, { listStatus: 500 });
  await page.goto(PAGE);
  await expect(page.getByRole('alert').filter({ hasText: 'Bordro yüklenemedi' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tekrar dene' })).toBeVisible();

  const empty = await page.context().newPage();
  await empty.setViewportSize({ width: 1280, height: 900 });
  await mockApi(empty, { empty: true });
  await empty.goto(PAGE);
  await expect(empty.getByRole('heading', { name: 'Aralık 2026 için bordro yok' })).toBeVisible();
  await expect(empty.getByText('3 personelin bu dönemde aktif sözleşmesi var.', { exact: false })).toBeVisible();
  await expect(empty.getByRole('button', { name: 'Bordroları hesapla' })).toBeVisible();
});

test('dönem değişimi URL ve önceki dönem kontrolüne gider', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const calls = await mockApi(page);
  await page.goto(PAGE);
  await page.getByRole('button', { name: /Kontrol masası/ }).click();
  await page.getByRole('button', { name: 'Döneme git' }).click();
  await expect(page).toHaveURL(/yil=2026&ay=11/);
  await expect.poll(() => calls.list.some((p) => p.get('ay') === '11')).toBe(true);
  await page.getByRole('button', { name: 'Sonraki ay' }).click();
  await expect(page).toHaveURL(/yil=2026&ay=12/);
});

test('klavye: dönem seçici odağı seçili aya taşır, Escape ve seçim odağı tetikleyiciye döndürür', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page);
  await page.goto(PAGE);
  const trigger = page.getByRole('button', { name: /Dönem/ }).first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Dönem seç' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('button[aria-pressed="true"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab'); // seçili ay → önceki aylar
  await dialog.getByRole('button', { name: 'Kas' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/yil=2026&ay=11/);
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('mobil: çalışma modeli seçici kırpılmaz ve kontrol hatasında toplu onay açılmaz; onaylı ayda gelecek ay avansı açılır', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { kontrolStatus: 500 });
  await page.goto(PAGE);
  await expect(page.getByRole('button', { name: /Kontrol masası/ })).toContainText('Kontroller yüklenemedi');
  await expect(page.getByRole('button', { name: /hazırı onayla/ })).toHaveCount(0);

  // AuraSelect mobilde kırpılmadan açılır ve filtreler
  await page.getByRole('button', { name: /Tüm modeller — Çalışma modeli/ }).click();
  const opt = page.getByRole('option', { name: 'Sabit maaşlı' });
  await expect(opt).toBeVisible();
  const box = await opt.boundingBox();
  expect(box && box.height).toBeGreaterThan(24);
  await opt.click();
  await expect(page.locator('article')).toHaveCount(2);

  // Yalnız Onaylı/Ödenmiş bordro varken "Avans ver" açık kalır ve Gelecek ay seçili gelir
  const lockedPage = await page.context().newPage();
  await lockedPage.setViewportSize({ width: 1280, height: 900 });
  await mockApi(lockedPage, { rows: [rows[2], rows[3]] });
  await lockedPage.goto(PAGE);
  await lockedPage.getByRole('button', { name: 'Avans ver', exact: true }).click();
  const adv = lockedPage.getByRole('dialog', { name: /Avans/ });
  await expect(adv.getByRole('button', { name: /Bu ay/ })).toBeDisabled();
  await expect(adv.getByText(/Kesinti Ocak 2027 bordrosunda yapılır/)).toBeVisible();
});

test('ödeme seçimi pasif hesabı göstermez, liste kesilmez ve kontrol uyarıları kapatılıp açılır', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const manyRows = Array.from({ length: 24 }, (_, idx) => ({
    ...rows[idx % rows.length],
    id: idx + 10,
    sozlesme_id: idx + 100,
    personel_id: idx + 200,
    personel_ad: `Personel ${String(idx + 1).padStart(2, '0')}`,
    durum: idx === 0 ? 'ONAYLANDI' : rows[idx % rows.length].durum,
    net_hakedis: idx === 0 ? 35000 : rows[idx % rows.length].net_hakedis,
  }));
  await mockApi(page, { rows: manyRows });
  await page.goto(PAGE);

  // 1) Tüm satırlar dikey kırpma/kaydırma kutusu olmadan tam listelenir
  const table = page.getByRole('table');
  await expect(table).toBeVisible();
  await expect(table.getByText('Personel 24')).toBeVisible();
  const hasVerticalCrop = await page.evaluate(() => {
    const el = document.querySelector('[aria-label*="yatay kaydırılabilir"]') as HTMLElement | null;
    if (!el) return true;
    return el.scrollHeight > el.clientHeight + 2;
  });
  expect(hasVerticalCrop).toBe(false);

  // 2) Ödeme penceresinde pasif hesaplar listelenmez
  await page.getByRole('row', { name: /Personel 01/ }).getByRole('button', { name: 'Öde' }).click();
  const payment = page.getByRole('dialog', { name: /Bordro Ödemesi/ });
  await payment.getByRole('combobox', { name: 'Mali Hesap' }).click();
  await expect(page.getByRole('option', { name: /Aktif Banka/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Pasif Gizli Hesap/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await payment.getByRole('button', { name: 'Vazgeç' }).click();

  // 3) Kontrol Masası: hatalar kapatılamaz, uyarılar kapatılıp tekrar açılabilir ve yenilemede korunur
  await page.getByRole('button', { name: /Kontrol masası/ }).click();
  const errorItem = page.locator('li').filter({ hasText: 'Negatif net tutar' });
  await expect(errorItem.getByRole('button', { name: 'Uyarıyı kapat' })).toHaveCount(0);

  const ibanItem = page.locator('li').filter({ hasText: 'IBAN eksik veya geçersiz' });
  await ibanItem.getByRole('button', { name: 'Uyarıyı kapat' }).click();
  await expect(page.getByText('1 gizli')).toBeVisible();
  await expect(page.getByText('Kapatılan uyarılar (1)')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: /Kontrol masası/ }).click();
  await expect(page.getByText('Kapatılan uyarılar (1)')).toBeVisible();
  await page.getByRole('button', { name: 'Tekrar aç' }).click();
  await expect(page.getByText('Kapatılan uyarılar')).toHaveCount(0);
  await expect(page.locator('li').filter({ hasText: 'IBAN eksik veya geçersiz' })).toBeVisible();
});
