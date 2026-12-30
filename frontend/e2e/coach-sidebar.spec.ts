import { expect, test, type Page } from '@playwright/test';

async function mockCoach(page: Page, permissions: string[] = []) {
  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) {
      await route.fulfill({ json: { authenticated: true, user: {
        id: 2, username: 'koc', is_staff: false, is_superuser: false, role_code: 'koc', is_coach: true,
        portals: [{ code: 'coach' }], active_portal: 'coach', permissions,
      } } });
      return;
    }
    if (path.endsWith('/kontrol_badge/')) {
      await route.fulfill({ json: { success: true, data: { count: 44 } } });
      return;
    }
    await route.fulfill({ json: { success: true, data: [] } });
  });
}

async function setSidebar(page: Page, expanded: boolean) {
  const toggle = page.getByRole('button', { name: /Menüyü (daralt|genişlet)/ });
  await expect(toggle).toBeVisible();
  const isExpanded = (await toggle.getAttribute('aria-label')) === 'Menüyü daralt';
  if (isExpanded !== expanded) await toggle.click();
  await expect(page.locator(`.coach-sidebar.${expanded ? 'is-open' : 'is-collapsed'}`)).toBeVisible();
}

test('koç menüsü gruplu: aktif grup açılır, rozet ve yetki doğru', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockCoach(page);
  await page.goto('/coach/yoklama-takibi');
  await setSidebar(page, true);
  const nav = page.getByRole('navigation', { name: 'Koç menüsü', exact: true });

  const topLevel = await nav.locator('.coach-nav-list > li > :is(a, button) .coach-nav-label').allTextContents();
  expect(topLevel).toEqual([
    'Bugün', 'Öğrencilerim', 'Takvim', 'Ödevler', 'Görevler',
    'Devam Takibi', 'Ölçme & Sınav', 'Kütüphane', 'Etüt Merkezi', 'Raporlar', 'İletişim',
  ]);

  await expect(nav.getByRole('button', { name: 'Devam Takibi' })).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Devam Analizi' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Günlük Yoklama' })).not.toHaveAttribute('aria-current', 'page');

  await expect(nav.getByRole('button', { name: /Ödevler/ }).locator('.coach-nav-badge')).toHaveText('44');
  await nav.getByRole('button', { name: /Ödevler/ }).click();
  await expect(nav.getByRole('link', { name: /Ödev Kontrol/ }).locator('.coach-nav-badge')).toHaveText('44');
  await expect(nav.getByRole('button', { name: 'Devam Takibi' })).toHaveAttribute('aria-expanded', 'false');

  await nav.getByRole('button', { name: 'İletişim' }).click();
  await expect(nav.getByRole('link', { name: 'Toplu Gönder' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Bildirim Şablonları' })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Günlük Yoklama' }).waitFor({ state: 'detached' });
  await nav.getByRole('button', { name: 'Devam Takibi' }).click();
  await nav.getByRole('link', { name: 'Günlük Yoklama' }).click();
  await expect(page).toHaveURL(/\/coach\/yoklama$/);
  await expect(nav.getByRole('link', { name: 'Günlük Yoklama' })).toHaveAttribute('aria-current', 'page');
});

test('yetkili koç bildirim şablonlarını İletişim altında görür', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockCoach(page, ['communication.config']);
  await page.goto('/coach/sohbetler');
  await setSidebar(page, true);
  const nav = page.getByRole('navigation', { name: 'Koç menüsü', exact: true });
  await expect(nav.getByRole('button', { name: 'İletişim' })).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Bildirim Şablonları' })).toBeVisible();
});

test('telefonda alt çubuk kısayolları ve menü araması', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCoach(page);
  await page.goto('/coach/odev/kontrol');
  const bottom = page.getByRole('navigation', { name: 'Koç menüsü mobil' });
  await expect(bottom.getByRole('link')).toHaveText([/Bugün/, /Öğrenciler/, /Ödev/, /Sohbet/]);
  await expect(bottom.getByRole('link', { name: /Ödev/ })).toHaveAttribute('aria-current', 'page');
  await expect(bottom.getByRole('link', { name: /Ödev/ })).toContainText('44');

  await bottom.getByRole('button', { name: 'Tüm menü' }).click();
  const nav = page.getByRole('navigation', { name: 'Koç menüsü', exact: true });
  await nav.getByLabel('Menüde ara').fill('toplu');
  await expect(nav.getByRole('link', { name: 'Toplu Gönder' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Sohbetler' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Bugün' })).toHaveCount(0);
});

for (const viewport of [{ width: 1024, height: 560 }, { width: 820, height: 600 }, { width: 1440, height: 900 }]) {
  test(`daraltılmış koç menüsü kaydırılır, ipuçları ekranda kalır ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockCoach(page);
    await page.goto('/coach/ogrenciler');
    await setSidebar(page, false);

    const nav = page.locator('.coach-nav-sidebar');
    await expect(nav.locator('[title]'), 'tarayıcı ipucu çift pencere açar').toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Ödevler' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Raporlar' })).toBeVisible();
    await nav.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    const geo = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.coach-nav-sidebar .coach-nav-item')];
      const last = items[items.length - 1].getBoundingClientRect();
      const boundaryEl =
        document.querySelector('.coach-sidebar-footer') ??
        document.querySelector('#coach-sidebar')!;
      const boundary = boundaryEl.getBoundingClientRect();
      return { lastBottom: last.bottom, boundaryBottom: boundaryEl.classList.contains('coach-sidebar-footer') ? boundary.top : boundary.bottom };
    });
    expect(geo.lastBottom).toBeLessThanOrEqual(geo.boundaryBottom + 1);

    for (const label of ['Kütüphane', 'İletişim']) {
      const group = page.locator('.coach-nav-group').filter({ has: page.locator(`[aria-label="${label}"]`) });
      await group.hover();
      const sub = group.locator('.coach-nav-submenu-tooltip');
      await expect(sub).toBeVisible();
      await expect(group.locator('.coach-nav-tooltip'), `${label} tek pencere`).toHaveCSS('opacity', '0');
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
    }

    const reports = page.locator('.coach-nav-item').filter({ has: page.locator('[aria-label="Raporlar"]') });
    await reports.hover();
    const tip = reports.locator('.coach-nav-tooltip');
    await expect(tip).toHaveCSS('opacity', '1');
    const tipBox = (await tip.boundingBox())!;
    const linkBox = (await reports.boundingBox())!;
    expect(Math.abs(tipBox.y + tipBox.height / 2 - (linkBox.y + linkBox.height / 2))).toBeLessThan(4);
  });
}
