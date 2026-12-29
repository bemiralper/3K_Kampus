import { test, expect, type Page } from '@playwright/test';

const TANIMLAR_PAGES = [
  'kazanimlar',
  'ayarlar',
  'oturum-gruplari',
  'salonlar',
  'daire-dizisi',
  'optik-okuma',
] as const;

type RoleKey = 'admin' | 'ogretmen' | 'okuyucu';

const ROLE_CONFIG: Record<RoleKey, { is_superuser: boolean; role_code: string; permissions: string[] }> = {
  admin: {
    is_superuser: true,
    role_code: 'kurum_yoneticisi',
    permissions: ['olcme.read', 'olcme.write', 'olcme.manage', 'sistem.admin'],
  },
  ogretmen: {
    is_superuser: false,
    role_code: 'ogretmen',
    permissions: ['olcme.read', 'olcme.write'],
  },
  okuyucu: {
    is_superuser: false,
    role_code: 'okuyucu',
    permissions: ['olcme.read'],
  },
};

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const MOCK_TEMPLATE_SUMMARY = {
  id: 1,
  ad: 'Sentetik TYT Form',
  kaynak_tur: 'pdf',
  sayfa_sayisi: 1,
  sayfa_no: 1,
  sayfa_genislik_mm: 210,
  sayfa_yukseklik_mm: 297,
  alan_sayisi: 1,
  aktif: true,
  yazici_profili_id: null,
  yazici_profili_ad: null,
};

const MOCK_TEMPLATE_DETAIL = {
  ...MOCK_TEMPLATE_SUMMARY,
  belge: {
    alanlar: [
      {
        id: 'f1',
        ad: 'T.C. Kimlik No',
        tur: 'tc_kimlik',
        aktif: true,
        veri_kaynagi: 'tc',
        sabit_deger: '',
        x_mm: 10,
        y_mm: 20,
        satir: 11,
        sutun: 10,
        cap_mm: 3.5,
        isaret_cap_mm: 2.4,
        aralik_x_mm: 4.5,
        aralik_y_mm: 4.5,
        kodlama_yonu: 'satir_karakter',
        kod_hizasi: 'sol',
        etiketler: [],
        genislik_mm: 0,
        yukseklik_mm: 0,
        punto: 9,
        karakter_araligi: 0,
        hizalama: 'sol',
      },
    ],
    iz: null,
    izler: [],
    kalibrasyon: { ofset_x_mm: 0, ofset_y_mm: 0, olcek: 1, olcek_y: 1 },
  },
  uyarilar: [],
};

const MOCK_ERROR_JOB = {
  id: 99,
  sablon_id: 1,
  sablon_ad: 'Sentetik TYT Form',
  status: 'ERROR',
  original_filename: 'hatali-tarama.pdf',
  total_pages: 1,
  processed_pages: 1,
  created_at: '2026-12-28T10:00:00+03:00',
  sayfalar: [
    {
      id: 501,
      sequence: 1,
      status: 'ERROR',
      confidence: 0,
      warnings: [],
      critical_warnings: [],
      error_message: 'Tarama dosyası okunamadı. Geçerli bir PDF veya görsel yükleyin.',
      registration: {},
      image_url: '',
      decoded: {},
      etkin: {},
      overlay: [],
      review: {},
      page_width_mm: 210,
      page_height_mm: 297,
    },
  ],
};

async function setupMockPortal(
  page: Page,
  role: RoleKey,
  options: { theme?: 'light' | 'dark'; errorSession?: boolean } = {},
) {
  const cfg = ROLE_CONFIG[role];
  const theme = options.theme ?? 'light';
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (!txt.includes('fonts.googleapis.com')) consoleErrors.push(txt);
    }
  });

  await page.addInitScript(t => {
    localStorage.setItem('3k_active_kurum', '1');
    localStorage.setItem('3k_active_sube', '1');
    localStorage.setItem('3k_admin_theme', t);
  }, theme);

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;

    if (path.includes('/events/stream')) {
      return route.fulfill({ status: 204, body: '' });
    }

    if (path.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 1,
            username: `synthetic_${role}`,
            first_name: 'Sentetik',
            last_name: role,
            is_staff: true,
            is_superuser: cfg.is_superuser,
            role_code: cfg.role_code,
            permissions: cfg.permissions,
            portals: [{ code: 'admin', label: 'Yönetim' }],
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
            kurumlar: [{ id: 1, ad: 'Sentetik Kurum', aktif_mi: true }],
            subeler: [{ id: 1, kurum_id: 1, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (path.endsWith('/puan-ayarlari/')) {
      return route.fulfill({
        json: {
          default_puan_yili: 2026,
          managed_years: [2026],
          years: [
            {
              year: 2026,
              is_published: true,
              sets: {
                TYT: { kind: 'TYT', kind_display: 'TYT', coefficients: { _base: 100, 'Türkçe': 3.3 } },
              },
            },
          ],
        },
      });
    }
    if (path.endsWith('/oturum-ayarlari/seviyeler/')) {
      return route.fulfill({
        json: {
          items: [
            { sinif_seviyesi_id: 1, sinif_seviyesi_ad: '12. Sınıf', preference: 'HAFTA_ICI', student_count: 1 },
          ],
        },
      });
    }
    if (path.endsWith('/oturum-ayarlari/ogrenciler/')) {
      return route.fulfill({
        json: {
          items: [
            {
              ogrenci_id: 1,
              full_name: 'Sentetik Öğrenci',
              tc_kimlik_no: '*******0146',
              sinif: '12-A',
              sinif_seviyesi: '12. Sınıf',
              paket_ad: null,
              default_preference: 'HAFTA_ICI',
              preference: 'HAFTA_ICI',
              is_override: false,
            },
          ],
          paketler: [],
        },
      });
    }
    if (path.endsWith('/deneme-salonlari/ozet/')) {
      return route.fulfill({ json: { missing_rooms: [] } });
    }
    if (path.endsWith('/deneme-salonlari/')) {
      return route.fulfill({
        json: [{ id: 1, name: 'Salon 1', capacity: 30, inactive_seats: [], usage_count: 1 }],
      });
    }
    if (path.endsWith('/curriculum/subjects/')) {
      return route.fulfill({
        json: [
          {
            id: 1,
            name: 'Matematik',
            display_name: 'Matematik',
            code: 'MAT',
            program: 'program_2018',
            exam_type_filter: 'ALL',
            topic_count: 1,
            outcome_count: 1,
            total_outcomes: 1,
            total_sub_outcomes: 0,
            linked_sections: [],
          },
        ],
      });
    }
    if (path.endsWith('/curriculum/subjects/1/')) {
      return route.fulfill({
        json: {
          id: 1,
          name: 'Matematik',
          display_name: 'Matematik',
          code: 'MAT',
          program: 'program_2018',
          exam_type_filter: 'ALL',
          topic_count: 1,
          outcome_count: 1,
          total_outcomes: 1,
          total_sub_outcomes: 0,
          linked_sections: [],
          topics: [],
        },
      });
    }
    if (path.endsWith('/optik-yazici-profilleri/')) {
      return route.fulfill({ json: [] });
    }
    if (path.endsWith('/optik-daire-sablonlar/')) {
      return route.fulfill({ json: [MOCK_TEMPLATE_SUMMARY] });
    }
    if (path.endsWith('/optik-daire-sablonlar/1/')) {
      return route.fulfill({ json: MOCK_TEMPLATE_DETAIL });
    }
    if (path.includes('/optik-daire-sablonlar/1/sayfa/')) {
      return route.fulfill({ contentType: 'image/png', body: TINY_PNG });
    }
    if (path.endsWith('/optik-daire-sablonlar/1/layout/')) {
      return route.fulfill({ json: { lines: [], marks: [], warnings: [] } });
    }
    if (path.endsWith('/optik-okuma/')) {
      return route.fulfill({ json: options.errorSession ? [MOCK_ERROR_JOB] : [] });
    }
    if (path.endsWith('/optik-okuma/99/')) {
      return route.fulfill({ json: MOCK_ERROR_JOB });
    }
    if (path.endsWith('/optik-okuma/sayfalar/501/')) {
      return route.fulfill({ json: MOCK_ERROR_JOB.sayfalar[0] });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  return { pageErrors, consoleErrors };
}

for (const vp of [
  { label: 'desktop-light', width: 1440, height: 900, theme: 'light' as const },
  { label: 'desktop-dark', width: 1440, height: 900, theme: 'dark' as const },
  { label: 'iphone13', width: 390, height: 844, theme: 'light' as const },
]) {
  test(`admin renders all 6 Tanımlar pages cleanly (${vp.label})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const { pageErrors, consoleErrors } = await setupMockPortal(page, 'admin', { theme: vp.theme });

    for (const seg of TANIMLAR_PAGES) {
      await page.goto(`/admin/olcme-degerlendirme/${seg}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('h1').first()).toBeVisible();
      await page.waitForTimeout(300);
      await expect(page.getByText('Salt okunur', { exact: true })).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${seg} overflow at ${vp.label}`).toBeLessThanOrEqual(0);
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
}

test('okuyucu (olcme.read only) sees Salt okunur and readOnly editor/file inputs', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const { pageErrors } = await setupMockPortal(page, 'okuyucu');

  for (const seg of TANIMLAR_PAGES) {
    await page.goto(`/admin/olcme-degerlendirme/${seg}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByText('Salt okunur', { exact: true })).toBeVisible();
  }

  // kazanimlar: subject delete button & drag handle hidden for read-only
  await page.goto('/admin/olcme-degerlendirme/kazanimlar', { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('MAT', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Matematik dersini sil' })).toHaveCount(0);

  // daire-dizisi: write controls & file inputs disabled; preview/test-print stay enabled
  await page.goto('/admin/olcme-degerlendirme/daire-dizisi');
  await page.getByRole('button', { name: /Sentetik TYT Form/ }).click();
  await expect(page.locator('#dd-new-name')).toBeDisabled();
  await expect(page.locator('#dd-new-file')).toBeDisabled();
  await expect(page.locator('#dd-replace-file')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'FMT Oku' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '+ Daire Alanı' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Kaydet', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'PDF önizleme' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Test baskısı' })).toBeEnabled();

  // optik-okuma: file input & Oku disabled
  await page.goto('/admin/olcme-degerlendirme/optik-okuma');
  await expect(page.locator('#optik-okuma-file')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Oku', exact: true })).toBeDisabled();

  expect(pageErrors).toEqual([]);
});

test('ogretmen (olcme.write) is read-only on global settings and editable on operational pages', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { pageErrors } = await setupMockPortal(page, 'ogretmen');

  for (const seg of ['kazanimlar', 'ayarlar', 'daire-dizisi']) {
    await page.goto(`/admin/olcme-degerlendirme/${seg}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByText('Salt okunur', { exact: true })).toBeVisible();
  }

  for (const seg of ['salonlar', 'oturum-gruplari', 'optik-okuma']) {
    await page.goto(`/admin/olcme-degerlendirme/${seg}`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.getByText('Salt okunur', { exact: true })).toHaveCount(0);
  }

  expect(pageErrors).toEqual([]);
});

test('optik-okuma renders ERROR alert without hanging on loading message', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { pageErrors } = await setupMockPortal(page, 'admin', { errorSession: true });

  await page.goto('/admin/olcme-degerlendirme/optik-okuma');
  await page.getByRole('button', { name: /hatali-tarama\.pdf/ }).click();
  await page.getByRole('button', { name: /Sayfa 1/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Tarama dosyası okunamadı.' })).toBeVisible();
  await expect(page.getByText('Görsel yükleniyor…')).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});
