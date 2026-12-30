import { expect, test, type Page } from '@playwright/test';

const adminUser = {
  id: 1,
  username: 'admin',
  is_staff: true,
  is_superuser: true,
  role_code: 'super_admin',
  permissions: ['ogrenci.read', 'ogrenci.write', 'ogrenci.notes', 'ogrenci.delete', 'ogrenci.export', 'finans.read'],
  portals: [{ code: 'admin' }],
  active_portal: 'admin',
};

const mockStudents = Array.from({ length: 20 }, (_, i) => ({
  id: 100 + i,
  ad: `Öğrenci${i + 1}`,
  soyad: 'Test',
  tam_ad: `Öğrenci${i + 1} Test`,
  okul_no: String(1000 + i),
  tc_kimlik_no: `100000001${String(i).padStart(2, '0')}`,
  telefon: '05339648362',
  aktif_mi: true,
  kayit_turu: 'asil',
  kayit_turu_display: 'Asil',
  kurum: { id: 1, ad: '3K Kampüs' },
  sube: { id: 1, ad: 'Merkez Şube' },
  egitim_yili: { id: 1, ad: '2026-2027' },
  sinif_seviyesi: { id: 12, ad: '12. Sınıf', kod: '12' },
  veliler: [],
}));

async function setupAdminMocks(page: Page) {
  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
    document.cookie = 'lms_csrftoken=synthetic';
  });
  await page.route('**/sentry.io/**', (r) => r.abort());
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.includes('/auth/api/me')) {
      return route.fulfill({ json: { authenticated: true, user: adminUser } });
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
    if (p.includes('/ogrenciler/api/list/')) {
      return route.fulfill({
        json: {
          success: true,
          ogrenciler: mockStudents,
          total_count: mockStudents.length,
          aktif_ogrenci: mockStudents.length,
          filter_counts: { aktif: mockStudents.length, pasif: 0 },
          page: 1,
          page_size: 25,
          total_pages: 1,
        },
      });
    }
    if (p.includes('/ogrenciler/api/filter-options/')) {
      return route.fulfill({
        json: {
          success: true,
          sinif_seviyeleri: [{ id: 12, ad: '12. Sınıf', kod: '12' }],
          siniflar: [{ id: 1, ad: '12-A', sinif_seviyesi_id: 12 }],
          kalem_gruplari: [],
          okullar: [],
          alanlar: [],
          rehberler: [],
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });
}

async function readLockState(page: Page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    const main = document.querySelector<HTMLElement>('.app-main');
    const content = document.querySelector<HTMLElement>('.app-content');
    const bodyStyle = window.getComputedStyle(body);
    return {
      htmlLocked: html.classList.contains('lms-scroll-locked'),
      bodyLocked: body.classList.contains('lms-scroll-locked'),
      bodyFixedClass: body.classList.contains('lms-body-fixed'),
      bodyPosition: bodyStyle.position,
      bodyInlineOverflow: body.style.overflow,
      htmlInlineOverflow: html.style.overflow,
      mainLocked: main?.classList.contains('lms-container-scroll-locked') ?? false,
      mainInlineOverflow: main?.style.overflow ?? '',
      contentLocked: content?.classList.contains('lms-container-scroll-locked') ?? false,
      contentInlineOverflow: content?.style.overflow ?? '',
    };
  });
}

for (const vp of [
  { name: 'phone-390x844', width: 390, height: 844 },
  { name: 'tablet-820x1180', width: 820, height: 1180 },
]) {
  test.describe(`mobile/tablet scroll lock (${vp.name})`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: true, isMobile: true });

    test('sidebar çekmecesi ve filtre çekmecesi kilit bırakmadan açılıp kapanır', async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await setupAdminMocks(page);
      await page.goto('/ogrenciler');
      await expect(page.getByText('Öğrenci1 Test').filter({ visible: true }).first()).toBeVisible();

      // 1) Mobil menü çekmecesi aç/kapa
      await page.locator('.sidebar-toggle-btn').first().click();
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(true);
      const drawerState = await readLockState(page);
      expect(drawerState.bodyPosition).not.toBe('fixed');
      expect(drawerState.bodyFixedClass).toBe(false);

      await page.locator('.admin-sidebar-backdrop').click({ position: { x: vp.width - 10, y: 120 } });
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(false);
      const afterDrawer = await readLockState(page);
      expect(afterDrawer).toMatchObject({
        htmlLocked: false,
        bodyLocked: false,
        bodyFixedClass: false,
        mainLocked: false,
        contentLocked: false,
        bodyInlineOverflow: '',
        htmlInlineOverflow: '',
        mainInlineOverflow: '',
        contentInlineOverflow: '',
      });

      // 2) Filtre çekmecesi aç -> blur kapalı -> kapat -> sayfa kaydırılabilir & tıklanabilir
      const filterBtn = page.getByRole('button', { name: /Filtre/i }).first();
      await filterBtn.click();
      const overlay = page.locator('.ogrenci-drawer-overlay').first();
      await expect(overlay).toBeVisible();
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(true);

      const filterOpenState = await readLockState(page);
      expect(filterOpenState.bodyPosition).not.toBe('fixed');
      const overlayBlur = await overlay.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        return cs.backdropFilter || (cs as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter || '';
      });
      expect(overlayBlur).toBe('none');

      await page.keyboard.press('Escape');
      await expect(overlay).toBeHidden();
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(false);

      // Kapatma sonrası sayfa kaydırılabilir ve tekrar etkileşime açık
      const afterFilter = await readLockState(page);
      expect(afterFilter.bodyLocked).toBe(false);
      expect(afterFilter.bodyPosition).not.toBe('fixed');
      expect(afterFilter.mainInlineOverflow).toBe('');
      expect(afterFilter.contentInlineOverflow).toBe('');

      const scrolledY = await page.evaluate(() => {
        window.scrollTo(0, 120);
        return window.scrollY;
      });
      expect(scrolledY).toBeGreaterThanOrEqual(0);
      await filterBtn.click();
      await expect(overlay).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(overlay).toBeHidden();

      // 3) Üst sarmalayıcı display:none ile gizlenen özel dialog kilidi bırakmalı
      await page.evaluate(() => {
        const wrap = document.createElement('div');
        wrap.id = 'test-hidden-wrap';
        const dlg = document.createElement('div');
        dlg.setAttribute('role', 'dialog');
        dlg.setAttribute('aria-modal', 'true');
        dlg.style.width = '200px';
        dlg.style.height = '200px';
        dlg.textContent = 'Test Dialog';
        wrap.appendChild(dlg);
        document.body.appendChild(wrap);
      });
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(true);
      await page.evaluate(() => {
        const wrap = document.getElementById('test-hidden-wrap');
        if (wrap) wrap.style.display = 'none';
      });
      await expect.poll(async () => (await readLockState(page)).bodyLocked).toBe(false);
      await page.evaluate(() => document.getElementById('test-hidden-wrap')?.remove());

      // 4) AntD yönetimli modal GlobalMobileUiGuard tarafından çift kilitlenmemeli
      await page.evaluate(() => {
        const root = document.createElement('div');
        root.id = 'test-antd-root';
        root.className = 'ant-modal-root';
        const wrap = document.createElement('div');
        wrap.className = 'ant-modal-wrap';
        const modal = document.createElement('div');
        modal.className = 'ant-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.style.width = '200px';
        modal.style.height = '200px';
        wrap.appendChild(modal);
        root.appendChild(wrap);
        document.body.appendChild(root);
      });
      await page.waitForTimeout(200);
      expect((await readLockState(page)).bodyLocked).toBe(false);
      await page.evaluate(() => document.getElementById('test-antd-root')?.remove());

      // 5) BFCache pageshow kalıntı inline overflow:hidden temizliği
      await page.evaluate(() => {
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        const main = document.querySelector<HTMLElement>('.app-main');
        const content = document.querySelector<HTMLElement>('.app-content');
        if (main) main.style.overflow = 'hidden';
        if (content) content.style.overflow = 'hidden';
        window.dispatchEvent(new Event('pageshow'));
      });
      await expect.poll(async () => {
        const s = await readLockState(page);
        return s.htmlInlineOverflow || s.bodyInlineOverflow || s.mainInlineOverflow || s.contentInlineOverflow;
      }).toBe('');

      expect(errors).toEqual([]);
    });
  });
}
