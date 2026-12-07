import { expect, test } from '@playwright/test';

test('student can retry marking an announcement as read after a failure', async ({ page }) => {
  const announcement = {
    id: 1,
    item_key: 'website:1',
    title: 'Kampüs duyurusu',
    summary: 'Haftalık program güncellendi.',
    content: 'Haftalık program güncellendi.',
    published_date: '2026-12-07',
  };
  let requests = 0;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/api/me/')) {
      await route.fulfill({ json: { authenticated: true, user: { id: 1, role_code: 'ogrenci' } } });
      return;
    }
    if (path === '/api/student/announcements/read/') {
      expect(route.request().postDataJSON()).toEqual({ ids: [announcement.item_key] });
      requests++;
      if (requests === 1) {
        await route.fulfill({ status: 503, json: { success: false } });
        return;
      }
    }
    const responses: Record<string, unknown> = {
      '/api/student/bootstrap/': {
        student: { id: 1, full_name: 'Deneme Öğrenci' },
        institution: { kurum_name: '3K Kampüs' },
      },
      '/api/student/messages/': { unread_count: 0, messages: [], coach: null },
      '/api/student/announcements/': {
        unread_count: 1,
        items: [{ ...announcement, is_read: false }],
      },
      '/api/student/announcements/read/': {
        unread_count: 0,
        items: [{ ...announcement, is_read: true }],
      },
    };
    await route.fulfill({ json: { success: true, data: responses[path] ?? {} } });
  });

  await page.goto('/ogrenci/iletisim?tab=duyurular');
  const markRead = page.getByRole('button', { name: 'Okundu', exact: true });
  await markRead.click();
  const error = page.getByRole('alert').filter({ hasText: 'Duyurular okundu olarak işaretlenemedi.' });
  await expect(error).toBeVisible();
  await expect(markRead).toBeEnabled();
  await markRead.click();
  await expect(error).toHaveCount(0);
  await expect(markRead).toHaveCount(0);
  expect(requests).toBe(2);
});
