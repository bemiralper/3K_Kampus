import { expect, test, type Page } from '@playwright/test';

const mockOgrenci = {
  id: 58,
  ad: 'İpek',
  soyad: 'Işık',
  tam_ad: 'İpek Işık',
  okul_no: '00198',
  tc_kimlik_no: '10000000146',
  dogum_tarihi: '21.02.2009',
  cinsiyet: 'K',
  cinsiyet_display: 'Kadın',
  telefon: '05339648362',
  whatsapp_uygun: false,
  email: '',
  adres: 'Yakutiye, Erzurum',
  aktif_mi: true,
  kayit_turu: 'asil',
  kayit_turu_display: 'Asil',
  kurum: { id: 1, ad: '3K Kampüs' },
  sube: { id: 1, ad: 'Merkez Şube' },
  egitim_yili: { id: 1, ad: '2026-2027' },
  sinif_seviyesi: { id: 12, ad: '12. Sınıf', kod: '12' },
  veliler: [
    {
      id: 10,
      kisi_id: 99,
      veli_turu: 'baba',
      veli_turu_display: 'Baba',
      ad: 'İbrahim',
      soyad: 'Işık',
      tam_ad: 'İbrahim Işık',
      tc_kimlik_no: '45397050924',
      telefon: '05363098362',
      telefonlar: [{ numara: '05363098362', etiket: 'Cep', whatsapp_varsayilan: true }],
      email: '',
      meslek: 'Mühendis',
      varsayilan: true,
      sms_bildirimleri: ['duyuru'],
      sms_bildirimleri_etkin: ['duyuru'],
    },
  ],
};

async function setupShell(page: Page, authUser: Record<string, unknown> | null) {
  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
    document.cookie = 'lms_csrftoken=synthetic';
  });
  await page.route('**/sentry.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const reqUrl = new URL(route.request().url());
    const p = reqUrl.pathname;
    if (p.includes('/auth/api/me')) {
      return route.fulfill({ json: authUser ? { authenticated: true, user: authUser } : { authenticated: false, user: null } });
    }
    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
          subeler: [{ id: 1, kurum: { id: 1 }, kurum_id: 1, ad: 'Merkez Şube', aktif_mi: true }],
          egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          data: {
            kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, kurum_id: 1, ad: 'Merkez Şube', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (p.includes('/my-subeler/')) {
      return route.fulfill({
        json: {
          success: true,
          subeler: [{ id: 1, ad: 'Merkez Şube', kod: 'M', aktif_mi: true, kurum_id: 1, kurum_ad: '3K Kampüs' }],
          needs_sube_picker: false,
          requires_login_sube_selection: false,
        },
      });
    }
    if (p.endsWith('/ogrenciler/api/58/notlar/')) {
      return route.fulfill({ json: { success: true, notlar: [], data: { notlar: [] } } });
    }
    if (p.includes('/ogrenciler/api/list/')) {
      return route.fulfill({
        json: {
          success: true,
          ogrenciler: [mockOgrenci],
          total_count: 1,
          aktif_ogrenci: 1,
          filter_counts: { aktif: 1, pasif: 0 },
          page: 1,
          page_size: 25,
          total_pages: 1,
        },
      });
    }
    if (p.includes('/ogrenciler/api/filter-options/')) {
      return route.fulfill({ json: { success: true, sinif_seviyeleri: [], siniflar: [], kalem_gruplari: [] } });
    }
    if (p.endsWith('/ogrenciler/api/58/')) {
      return route.fulfill({ json: { success: true, data: mockOgrenci } });
    }
    if (p.endsWith('/ogrenciler/api/58/portal-account/')) {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          json: {
            has_account: true,
            username: '10000000146',
            temp_password: 'TempPass!123',
            is_enabled: true,
            can_login: true,
            must_change_password: true,
            student_active: true,
          },
        });
      }
      return route.fulfill({
        json: {
          has_account: false,
          suggested_username: '10000000146',
          student_active: true,
        },
      });
    }
    if (p.includes('/communication/conversations')) {
      return route.fulfill({ json: { conversations: [] } });
    }
    if (p.includes('/ogrenci-kayit/gunu-birlik/secenekler/')) {
      return route.fulfill({
        json: {
          sinavlar: [{ id: 5, name: 'LGS Deneme', exam_date: '2099-01-10', sessions: [{ id: 1, name: 'Sabah', session_date: '2099-01-10' }] }],
          seviyeler: [{ id: 8, ad: '8. Sınıf', kod: '8' }],
          odeme_yontemleri: [],
          mali_hesaplar: [],
        },
      });
    }
    if (p.includes('/ogrenci-kayit/gunu-birlik/excel/')) {
      return route.fulfill({
        json: {
          committed: false,
          ozet: { yeni: 1, mevcut_misafir: 0, kayitli_ogrenci: 0, zaten_sinavda: 0, hata: 1 },
          rows: [
            { index: 0, ad: 'İpek', soyad: 'Işık', sinif_seviyesi: '8. Sınıf', tc_kimlik_no: '10000000146', telefon: '05339648362', status: 'yeni', message: 'Yeni tek deneme kaydı açılacak.', ogrenci_id: null },
            { index: 1, ad: 'Hatalı', soyad: 'Kişi', sinif_seviyesi: '8. Sınıf', tc_kimlik_no: '123', telefon: '', status: 'hata', message: 'TC 11 hane olmalı.', ogrenci_id: null },
          ],
        },
      });
    }
    if (p.endsWith('/ogrenci-kayit/gunu-birlik/')) {
      return route.fulfill({ json: { ogrenciler: [], count: 0, aktif_count: 0, pasif_count: 0 } });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });
}

const adminUser = {
  id: 1,
  username: 'admin',
  is_staff: true,
  is_superuser: true,
  role_code: 'super_admin',
  permissions: ['ogrenci.read', 'ogrenci.write', 'ogrenci.notes', 'ogrenci.delete', 'finans.read'],
  portals: [{ code: 'admin' }],
  active_portal: 'admin',
};

test('misafir Excel önizleme sözleşmesi sinif_seviyesi, message ve hesaplanan Toplam gösterir', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setupShell(page, adminUser);
  await page.goto('/ogrenciler/misafir');
  await page.getByRole('button', { name: /Excel/i }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await dialog.locator('button[aria-label$="Deneme sınavı"]').click();
  await page.getByRole('option', { name: /LGS Deneme/i }).click();
  const buf = Buffer.from('PK\x03\x04dummy');
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'test.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: buf });
  await expect(dialog.getByText('Toplam: 2')).toBeVisible();
  await expect(dialog.getByText('8. Sınıf').first()).toBeVisible();
  await expect(dialog.getByText('TC 11 hane olmalı.')).toBeVisible();
  expect(errors).toEqual([]);
});

test('detay: IletisimTab whatsapp_uygun=false için öğrenci WA gizler, PortalHesabiTab şifre kartı kapatılır', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await setupShell(page, adminUser);
  await page.goto('/ogrenciler/58?tab=iletisim');
  await expect(page.getByRole('button', { name: 'Veliye WhatsApp mesajı gönder' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Öğrenciye WhatsApp mesajı gönder' })).toHaveCount(0);

  await page.getByRole('tablist', { name: 'Öğrenci detay sekmeleri' }).getByRole('tab', { name: 'Portal Hesabı' }).click();
  await page.getByRole('button', { name: 'Portal Hesabı Oluştur' }).click();
  await expect(page.getByText('TempPass!123')).toBeVisible();
  await page.getByRole('button', { name: 'Geçici giriş bilgilerini kapat' }).click();
  await expect(page.getByText('TempPass!123')).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const vp of [
  { width: 320, height: 700, label: '320px' },
  { width: 390, height: 844, label: 'iphone13-390x844' },
  { width: 768, height: 1024, label: '768px' },
  { width: 1024, height: 768, label: '1024px' },
  { width: 1440, height: 900, label: '1440px' },
  { width: 1920, height: 1080, label: '1920px' },
  { width: 2560, height: 1440, label: '2560px' },
]) {
  test(`responsive overflow kontrolü /ogrenciler (${vp.label})`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await setupShell(page, adminUser);
    await page.goto('/ogrenciler');
    await expect(page.getByText('İpek Işık').filter({ visible: true }).first()).toBeVisible();
    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }));
    expect(overflow.sw).toBeLessThanOrEqual(overflow.iw + 1);
  });
}

test('ogrenci.export olmayan kullanıcı Dışa aktar butonunu görmez, yetkili görür', async ({ page }) => {
  const readerUser = {
    ...adminUser,
    is_superuser: false,
    role_code: 'sekreter',
    permissions: ['ogrenci.read'],
  };
  await setupShell(page, readerUser);
  await page.goto('/ogrenciler');
  await expect(page.getByText('İpek Işık').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dışa aktar' })).toHaveCount(0);

  const exporterUser = {
    ...adminUser,
    is_superuser: false,
    role_code: 'custom_exporter',
    permissions: ['ogrenci.read', 'ogrenci.export'],
  };
  await setupShell(page, exporterUser);
  await page.goto('/ogrenciler');
  await expect(page.getByText('İpek Işık').filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dışa aktar' })).toBeVisible();
});
