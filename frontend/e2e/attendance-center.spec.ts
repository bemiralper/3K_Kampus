import { expect, test } from '@playwright/test';

test('attendance center separates a failed fetch from pending attendance and opens the chosen class', async ({ page }) => {
  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) {
      await route.fulfill({ json: { authenticated: true, user: {
        id: 1, username: 'fixture', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } } });
      return;
    }
    if (path.includes('/legacy/kurumlar')) {
      await route.fulfill({ json: { success: true, data: {
        kurumlar: [{ id: 1, ad: 'Örnek Kurum', aktif_mi: true }],
        subeler: [{ id: 1, kurum_id: 1, ad: 'Merkez', aktif_mi: true }],
        egitim_yillari: [],
      } } });
      return;
    }
    await route.fulfill({ json: { success: true, data: [] } });
  });
  let failing = true;
  await page.route('**/class-period-attendance/coach-context/**', (route) => route.fulfill({
    status: failing ? 503 : 200,
    json: failing ? { detail: 'Hizmet geçici olarak kullanılamıyor' } : {
      active_year: { id: 1, yil_str: '2026-2027' }, terms: [], active_term_id: 7,
      classrooms: [
        { id: 11, ad: '11-A', kod: '11A', term_id: 7, attendance_state: 'pending',
          periods: [{ period: 'SABAH', period_label: 'Sabah', has_lessons: true, taken: false }] },
        { id: 12, ad: '12-B', kod: '12B', term_id: 7, attendance_state: 'done',
          periods: [{ period: 'SABAH', period_label: 'Sabah', has_lessons: true, taken: true }] },
      ],
    },
  }));
  await page.route('**/api/coaching/attendance-followup/**', (route) => route.fulfill({
    json: { success: true, data: {
      day_counts: { absent: 2, late: 1, excused: 0 }, range_counts: { followup_pending: 3 },
    } },
  }));
  await page.route('**/api/academic/class-period-attendance/', (route) =>
    route.fulfill({ json: { sessions: [{ id: 101, period: 'MORNING', period_label: 'Sabah', taken: true }] } }),
  );

  await page.route('**/class-period-attendance/101/student-attendance/', (route) => route.fulfill({
    json: { roster: [{ student_id: 8, student_name: 'Test Öğrenci', status: 'ABSENT', record_id: 1 }] },
  }));
  await page.route('**/class-attendance/notify/preview/', (route) => route.fulfill({
    json: { oturum_ad: 'Sabah', recipients: [] },
  }));
  await page.route('**/class-period-attendance/101/notification-plan/', async (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({ scheduled_for: '2099-01-02T17:30' });
      await route.fulfill({ json: { plan: {
        scheduled_for: '2099-01-02T17:30:00+03:00', recipient_count: 1,
        queued: 0, skipped: 0, finished: false, errors: [],
      } } });
      return;
    }
    await route.fulfill({ json: { plan: null } });
  });

  await page.goto('/admin/yoklama');
  const error = page.getByRole('alert').filter({ hasText: 'Sınıf periyotları yüklenemedi.' });
  await expect(error).toBeVisible();
  failing = false;
  await error.getByRole('button', { name: 'Tekrar dene' }).click();
  await expect(page.getByText('12-B')).toBeVisible();
  await page.getByRole('button', { name: 'Yoklama bekleyen periyot 1' }).click();
  await expect(page.getByText('12-B')).toHaveCount(0);
  const request = page.waitForRequest((value) =>
    value.method() === 'POST' && value.url().endsWith('/api/academic/class-period-attendance/'),
  );
  await page.getByRole('button', { name: '11-A yoklamasını aç' }).click();
  await expect(page).toHaveURL(/\/admin\/yoklama$/);
  expect((await request).postDataJSON()).toMatchObject({ classroom_id: 11, term_id: 7 });
  await page.getByRole('button', { name: 'Veli bildirimi', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Planla', exact: true }).click();
  await dialog.getByLabel('Tarih ve saat (İstanbul)').fill('2099-01-02T17:30');
  await dialog.getByRole('button', { name: 'Gönderimi planla' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 veli için planlandı');
  await dialog.getByRole('button', { name: 'Planı iptal et' }).click();
  await expect(dialog.getByRole('status')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Bildirim penceresini kapat' }).click();
  await page.getByRole('button', { name: 'Çık', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Yoklama bekleyen periyot 1' })).toHaveAttribute('aria-pressed', 'true');

  let preferences = {
    sube: 'Merkez', parent_time: null as string | null, daily_time: null,
    weekly_time: null, monthly_time: null, coach_reports: false,
    manager: null as string | null, last_runs: {},
  };
  let settingsUnavailable = true;
  await page.route('**/api/academic/attendance-automation/**', async (route) => {
    if (settingsUnavailable) {
      await route.fulfill({ status: 500, json: { error: 'ProgrammingError: relation does not exist' } });
      return;
    }
    if (new URL(route.request().url()).searchParams.has('preview')) {
      await route.fulfill({ json: { preview: { date: '2099-01-02', recipients: [{
        id: 5, student: 'Deneme Öğrenci', guardian: 'Deneme Veli',
        body: 'Sabah periyoduna katılmadı.', blocked: '',
      }] } } });
      return;
    }
    if (route.request().method() === 'PUT') {
      preferences = { ...preferences, ...route.request().postDataJSON(), manager: 'fixture' };
    }
    await route.fulfill({ json: preferences });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/yoklama/otomasyon');
  const settingsError = page.getByRole('alert').filter({ hasText: 'Ayarlar şu anda açılamıyor' });
  await expect(settingsError).toBeVisible();
  await expect(page.getByText(/ProgrammingError/)).toHaveCount(0);
  settingsUnavailable = false;
  await settingsError.getByRole('button', { name: 'Tekrar dene' }).click();
  await page.getByRole('button', { name: 'Bugünkü veli mesajlarını önizle' }).click();
  await expect(page.getByText('Sabah periyoduna katılmadı.')).toBeVisible();
  await page.getByRole('switch', { name: 'Günlük veli devamsızlık özeti' }).check();
  await page.getByLabel('Günlük veli devamsızlık özeti saati').fill('18:45');
  await page.getByRole('button', { name: 'Ayarları kaydet' }).click();
  await expect(page.getByText('Otomasyon ayarları kaydedildi.')).toBeVisible();
  expect(preferences.parent_time).toBe('18:45');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();

  await page.route('**/api/academic/lesson-sessions/?**', (route) => route.fulfill({
    json: { sessions: [{ id: 300, start_time: '10:00:00', status: 'SCHEDULED',
      status_display: 'Planlandı', sinif: { name: '11-A' }, ders: { name: 'Matematik' } }] },
  }));
  await page.route('**/api/academic/lesson-sessions/300/student-attendance/', async (route) => {
    const row = { student_id: 8, student_name: 'Ders Öğrencisi', status: 'PRESENT', note: '' };
    if (route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({ records: [
        { student_id: 8, status: 'ABSENT', note: '', late_time: null },
      ] });
      await route.fulfill({ json: { roster: [{ ...row, status: 'ABSENT', record_id: 4 }], saved: 1 } });
      return;
    }
    await route.fulfill({ json: { roster: [{ ...row, record_id: null }],
      status_options: [{ value: 'PRESENT', label: 'Var' }, { value: 'ABSENT', label: 'Yok' }] } });
  });
  await page.goto('/admin/yoklama');
  const lesson = page.getByRole('listitem').filter({ hasText: '11-A · Matematik' });
  await lesson.getByRole('button', { name: 'Yoklamayı aç' }).click();
  const student = page.getByLabel('Ders Öğrencisi yoklama durumu');
  await expect(student).toHaveValue('');
  await student.selectOption('ABSENT');
  await page.getByRole('button', { name: 'Yoklamayı kaydet' }).click();
  await expect(page.getByText('Yoklama kaydedildi.')).toBeVisible();
  await page.getByRole('button', { name: 'Oturum listesine dön' }).click();

  const room = {
    id: 'room-library', ad: 'Merkez Kütüphane', kod: 'MK', sube_id: 1,
    durum: 'ACTIVE', kapasite: 20, attendance_summary: { open: 1, closed: 1 },
  };
  await page.route('**/kutuphane/api/salon/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/salon/')) {
      expect(url.searchParams.get('yoklama_tarihi')).toBe('2099-01-02');
      await route.fulfill({ json: { success: true, data: [room] } });
    } else if (url.pathname.endsWith('/room-library/')) {
      await route.fulfill({ json: { success: true, data: room } });
    } else {
      await route.fulfill({ json: { success: true, data: [] } });
    }
  });
  await page.goto('/admin/yoklama');
  await page.getByLabel('Yoklama tarihi').fill('2099-01-02');
  await page.getByRole('button', { name: 'Kütüphane yoklaması', exact: true }).click();
  await expect(page.getByText('1 açık oturum')).toBeVisible();
  await expect(page.getByText('1 kapatılmış oturum')).toBeVisible();
  const libraryRequest = page.waitForRequest((request) =>
    request.url().includes('/room-library/yoklama/?tarih=2099-01-02'),
  );
  await page.getByRole('button', { name: 'Merkez Kütüphane kütüphane yoklamasını aç' }).click();
  await expect(page).toHaveURL(/\/admin\/yoklama$/);
  await expect(page.getByRole('region', { name: 'Merkez Kütüphane kütüphane yoklaması' }).getByLabel('Yoklama tarihi')).toHaveValue('2099-01-02');
  await libraryRequest;
  await page.getByRole('button', { name: 'Oturum listesine dön' }).click();
  await expect(page.getByText('1 açık oturum')).toBeVisible();

});
