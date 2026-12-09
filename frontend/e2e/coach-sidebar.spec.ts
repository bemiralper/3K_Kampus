import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1024, height: 560 }, { width: 820, height: 600 }, { width: 1440, height: 900 }]) {
  test(`daraltılmış koç menüsü kaydırılır, ipuçları ekranda kalır ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
      for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
    });
    await page.route('**/api/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.includes('/auth/api/me')) {
        await route.fulfill({ json: { authenticated: true, user: {
          id: 2, username: 'koc', is_staff: false, is_superuser: false, role_code: 'koc', is_coach: true,
          portals: [{ code: 'coach' }], active_portal: 'coach', permissions: [],
        } } });
        return;
      }
      await route.fulfill({ json: { success: true, data: [] } });
    });
    await page.goto('/coach/yoklama');
    const toggle = page.getByRole('button', { name: /Menüyü (daralt|genişlet)/ });
    await expect(toggle).toBeVisible();
    if ((await toggle.getAttribute('aria-label')) === 'Menüyü daralt') await toggle.click();
    await expect(page.locator('.coach-sidebar.is-collapsed')).toBeVisible();
    await page.waitForTimeout(400);

    const nav = page.locator('.coach-nav-sidebar');
    await nav.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await page.waitForTimeout(200);
    const geo = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.coach-nav-sidebar .coach-nav-item')];
      const last = items[items.length - 1].getBoundingClientRect();
      const nav = document.querySelector('.coach-nav-sidebar')!.getBoundingClientRect();
      const footer = document.querySelector('.coach-sidebar-footer')!.getBoundingClientRect();
      const logout = document.querySelector('.coach-logout-btn')!.getBoundingClientRect();
      return { lastBottom: last.bottom, navBottom: nav.bottom, footerTop: footer.top, logoutW: logout.width, logoutH: logout.height };
    });
    expect(geo.lastBottom).toBeLessThanOrEqual(geo.footerTop + 1);

    const library = page.locator('.coach-nav-group').filter({ has: page.locator('[title="Kütüphane"]') });
    await library.hover();
    const sub = library.locator('.coach-nav-submenu-tooltip');
    await expect(sub).toBeVisible();
    const box = (await sub.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    await sub.getByRole('link').first().hover();
    await expect(sub).toBeVisible();

    const reports = page.locator('.coach-nav-item').filter({ has: page.locator('[title="Raporlar"]') });
    await reports.hover();
    const tip = reports.locator('.coach-nav-tooltip');
    await expect(tip).toHaveCSS('opacity', '1');
    const tipBox = (await tip.boundingBox())!;
    const linkBox = (await reports.boundingBox())!;
    expect(Math.abs(tipBox.y + tipBox.height / 2 - (linkBox.y + linkBox.height / 2))).toBeLessThan(4);
  });
}
