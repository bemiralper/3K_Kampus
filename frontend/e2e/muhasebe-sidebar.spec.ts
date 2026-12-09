import { expect, test, type Page } from '@playwright/test';

async function mockMuhasebe(page: Page, storage: Record<string, string> = {}) {
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('__seeded')) return;
    sessionStorage.setItem('__seeded', '1');
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value);
  }, storage);
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) {
      await route.fulfill({ json: { authenticated: true, user: {
        id: 3, username: 'muh', is_staff: false, is_superuser: false, role_code: 'muhasebe',
        portals: [{ code: 'muhasebe' }], active_portal: 'muhasebe', permissions: [],
      } } });
      return;
    }
    await route.fulfill({ json: { success: true, data: [] } });
  });
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Muhasebe menüsü', exact: true });

async function setSidebar(page: Page, expanded: boolean) {
  const toggle = page.locator('.muhasebe-sidebar-toggle');
  await expect(toggle).toBeVisible();
  const isExpanded = (await toggle.getAttribute('aria-label')) === 'Menüyü daralt';
  if (isExpanded !== expanded) await toggle.click();
  await expect(page.locator(`.muhasebe-sidebar.${expanded ? 'is-open' : 'is-collapsed'}`)).toBeVisible();
}

test('muhasebe menüsü: Öğrenciler ve Personel grupları, aktif öğe', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockMuhasebe(page);
  await page.goto('/muhasebe/ogrenci/misafir');
  await setSidebar(page, true);
  const menu = nav(page);
  const labels = await menu.locator(':scope > .muhasebe-nav-list > li .muhasebe-nav-link .muhasebe-nav-label').allTextContents();
  expect(labels).toEqual([
    'Dashboard', 'Akademik', 'Öğrenciler', 'Ölçme & Değerlendirme', 'Sözleşme/Tahsilat', 'WhatsApp',
    'Görevler', 'Takvim', 'Finans', 'Kurum', 'Kütüphane', 'Koçluk', 'Personel',
  ]);
  await expect(menu.getByRole('button', { name: 'Öğrenciler' })).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('link', { name: 'Deneme Öğrencileri' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Öğrenci Listesi' })).not.toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Yeni Kayıt' })).toHaveAttribute('href', '/muhasebe/ogrenci/yeni-kayit');

  await menu.getByRole('button', { name: 'Personel' }).click();
  await expect(menu.getByRole('link', { name: 'Personel Tanımları' })).toBeVisible();
  await menu.getByRole('link', { name: 'Görevlendirmeler' }).click();
  await expect(page).toHaveURL(/\/muhasebe\/personel\/gorevlendirmeler$/, { timeout: 30_000 });
  await expect(menu.getByRole('link', { name: 'Görevlendirmeler' })).toHaveAttribute('aria-current', 'page');
  await expect(menu.getByRole('link', { name: 'Personel Tanımları' })).not.toHaveAttribute('aria-current', 'page');
});

test('kayıtlı menü sırası ve sabitlemeler gruplara aktarılır', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockMuhasebe(page, {
    'muhasebe-sidebar-menu-order': JSON.stringify([
      'dashboard', 'odeme-takip', 'yeni-kayit', 'ogrenci-liste', 'finans', 'gorevlendirmeler', 'iletisim',
    ]),
    'muhasebe-sidebar-pinned': JSON.stringify(['yeni-kayit', 'ogrenci-liste', 'personel']),
  });
  await page.goto('/muhasebe/dashboard');
  await setSidebar(page, true);
  const menu = nav(page);
  const labels = await menu.locator(':scope > .muhasebe-nav-list > li .muhasebe-nav-link .muhasebe-nav-label').allTextContents();
  expect(labels.slice(0, 6)).toEqual(['Dashboard', 'Sözleşme/Tahsilat', 'Öğrenciler', 'Finans', 'Personel', 'WhatsApp']);
  const pinned = await menu.locator('.muhasebe-pinned-list .muhasebe-nav-label').allTextContents();
  expect(pinned).toEqual(['Öğrenciler', 'Personel']);
});

test('telefonda alt çubuk Yeni Kayıt kısayolu korunur', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockMuhasebe(page);
  await page.goto('/muhasebe/dashboard');
  const bottom = page.getByRole('navigation', { name: 'Muhasebe menüsü mobil' });
  await expect(bottom.getByRole('link')).toHaveText([/Dashboard/, /Yeni/, /Sözleşme/]);
  await expect(bottom.getByRole('link', { name: /Dashboard/ })).toHaveAttribute('aria-current', 'page');
  await expect(bottom.getByRole('link', { name: /Yeni/ }).locator('svg')).toHaveCount(1);
  await expect(bottom.getByRole('link', { name: /Yeni/ })).toHaveAttribute('href', '/muhasebe/ogrenci/yeni-kayit');
});

for (const viewport of [{ width: 1024, height: 560 }, { width: 1440, height: 900 }]) {
  test(`daraltılmış muhasebe menüsü ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockMuhasebe(page);
    await page.goto('/muhasebe/ogrenci/liste');
    await setSidebar(page, false);
    const menu = page.locator('.muhasebe-nav-sidebar');
    await expect(menu.locator('[title]'), 'tarayıcı ipucu çift pencere açar').toHaveCount(0);

    await menu.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const geo = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.muhasebe-nav-sidebar .muhasebe-nav-list > .muhasebe-nav-item')];
      const last = items[items.length - 1].getBoundingClientRect();
      const footer = document.querySelector('.muhasebe-sidebar-footer')!.getBoundingClientRect();
      return { lastBottom: last.bottom, footerTop: footer.top };
    });
    expect(geo.lastBottom, 'son öğe çıkış alanının üstünde').toBeLessThanOrEqual(geo.footerTop + 1);

    for (const label of ['Öğrenciler', 'Personel', 'Finans']) {
      const group = page.locator('.muhasebe-nav-group').filter({ has: page.locator(`[aria-label="${label}"]`) });
      await group.hover();
      const sub = group.locator('.muhasebe-nav-submenu-tooltip');
      await expect(sub).toBeVisible();
      await expect(group.locator('.muhasebe-nav-tooltip'), `${label} tek pencere`).toBeHidden();
      const box = (await sub.boundingBox())!;
      expect(box.y, `${label} alt menü üst`).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height, `${label} alt menü alt`).toBeLessThanOrEqual(viewport.height);
      const coveredBy = await sub.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const hits: string[] = [];
        for (let i = 1; i < 6; i++) for (let j = 1; j < 6; j++) {
          const hit = document.elementFromPoint(rect.left + (rect.width * i) / 6, rect.top + (rect.height * j) / 6);
          if (hit && !el.contains(hit)) hits.push(`${hit.tagName}.${String(hit.className).slice(0, 40)}`);
        }
        return [...new Set(hits)];
      });
      expect(coveredBy, `${label} alt menü sayfa içeriğinin altında`).toEqual([]);
      await sub.getByRole('link').first().hover();
      await expect(sub).toBeVisible();
      if (label === 'Finans') {
        const scroll = await sub.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
        if (scroll.sh > scroll.ch) {
          await sub.getByRole('link').last().scrollIntoViewIfNeeded();
          await expect(sub.getByRole('link').last()).toBeInViewport();
        }
      }
    }

    const single = page.locator('.muhasebe-nav-item:not(.muhasebe-nav-group)').filter({ has: page.locator('[aria-label="Takvim"]') });
    await single.hover();
    const tip = single.locator('.muhasebe-nav-tooltip');
    await expect(tip).toBeVisible();
    const tipBox = (await tip.boundingBox())!;
    const linkBox = (await single.boundingBox())!;
    expect(Math.abs(tipBox.y + tipBox.height / 2 - (linkBox.y + linkBox.height / 2))).toBeLessThan(4);
  });
}
