import { expect, test, type Page } from '@playwright/test';

type Row = Record<string, unknown> & { student_id: number; status: string };

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

const CLASSROOMS = [
  { id: 11, ad: '11-A', kod: '11A', term_id: 7, term_name: 'Güz', seviye: '11', ogrenci_sayisi: 3, attendance_state: 'pending',
    periods: [
      { period: 'MORNING', period_label: 'Sabah', has_lessons: true, taken: false },
      { period: 'AFTERNOON', period_label: 'Öğle', has_lessons: true, taken: false },
    ] },
  { id: 12, ad: '12-B Sayısal Uzun Sınıf Adı', kod: '12B', term_id: 7, term_name: 'Güz', seviye: '12', ogrenci_sayisi: 24, attendance_state: 'done',
    periods: [{ period: 'MORNING', period_label: 'Sabah', has_lessons: true, taken: true }] },
  { id: 13, ad: '9-C', kod: '9C', term_id: 7, term_name: 'Güz', seviye: '9', ogrenci_sayisi: 0, attendance_state: 'no_lesson', periods: [] },
];

function baseRoster(): Row[] {
  return [
    { student_id: 1, student_name: 'Ali Yılmaz', status: 'PRESENT', status_display: 'Var', note: '', record_id: null,
      veli_ad: 'Mehmet Yılmaz', veli_telefon: '05551112233', izinli_mi: false },
    { student_id: 2, student_name: 'Ayşe Demir', status: 'EXCUSED', status_display: 'İzinli', note: 'Doktor', record_id: null,
      izinli_mi: true, izin_sebep: 'Doktor' },
    { student_id: 3, student_name: 'Can Çok Uzun İsimli Öğrenci Soyadıylabirlikte', status: 'PRESENT', status_display: 'Var',
      note: '', record_id: null, canli_ders: { derste: true, ders_turu: 'BIREBIR', ders_turu_label: 'Birebir', ders_adi: 'Matematik', ogretmen_adi: 'X', saat: '09:00' } },
  ];
}

async function mockApp(page: Page, portal: 'admin' | 'coach' = 'admin') {
  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) localStorage.setItem(`3k_active_${key}`, '1');
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) {
      await route.fulfill({ json: { authenticated: true, user: portal === 'admin' ? {
        id: 1, username: 'fixture', is_staff: true, is_superuser: true, role_code: 'super_admin',
        portals: [{ code: 'admin' }], active_portal: 'admin',
      } : {
        id: 2, username: 'koc', is_staff: false, is_superuser: false, role_code: 'koc', is_coach: true,
        portals: [{ code: 'coach' }], active_portal: 'coach', permissions: [],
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
  await page.route('**/api/coaching/attendance-followup/**', (route) => route.fulfill({
    json: { success: true, data: { day_counts: { absent: 2, late: 1, excused: 0 }, range_counts: { followup_pending: 3 } } },
  }));
}

async function mockClasses(page: Page) {
  const state = { failing: false, taken: false, roster: baseRoster(), saved: null as null | Row[] };
  await page.route('**/class-period-attendance/coach-context/**', (route) => route.fulfill({
    status: state.failing ? 503 : 200,
    json: state.failing ? { detail: 'Hizmet geçici olarak kullanılamıyor' } : {
      active_year: { id: 1, yil_str: '2026-2027' }, terms: [], active_term_id: 7,
      classrooms: CLASSROOMS.map((row) => (row.id === 11 && state.taken
        ? { ...row, attendance_state: 'partial', periods: row.periods.map((p, i) => ({ ...p, taken: i === 0 })) }
        : row)),
    },
  }));
  await page.route('**/class-period-attendance/coach-day-roster/**', (route) => route.fulfill({
    json: {
      date: '2099-01-02',
      counts: { present: 1, late: 0, absent: 1, excused: 0, total: 2 },
      classrooms: [{ id: 11, ad: '11-A' }, { id: 12, ad: '12-B Sayısal Uzun Sınıf Adı' }],
      rows: [
        { record_id: 1, student_id: 1, student_name: 'Ali Yılmaz', classroom_id: 11, classroom_ad: '11-A', period: 'MORNING',
          period_label: 'Sabah', status: 'ABSENT', status_display: 'Yok', late_time: null, note: '', izinli_mi: false },
        { record_id: 2, student_id: 9, student_name: 'Zeynep Kaya', classroom_id: 12, classroom_ad: '12-B Sayısal Uzun Sınıf Adı',
          period: 'MORNING', period_label: 'Sabah', status: 'PRESENT', status_display: 'Var', late_time: null, note: '', izinli_mi: false },
      ],
    },
  }));
  await page.route('**/api/academic/class-period-attendance/', (route) => route.fulfill({ json: { sessions: [
    { id: 101, period: 'MORNING', period_label: 'Sabah', taken: state.taken },
    { id: 102, period: 'AFTERNOON', period_label: 'Öğle', taken: false },
  ] } }));
  await page.route(/\/class-period-attendance\/10[12]\/student-attendance\/$/, async (route) => {
    if (route.request().method() === 'POST') {
      const records = route.request().postDataJSON().records as Row[];
      state.saved = records;
      state.taken = true;
      state.roster = state.roster.map((row) => {
        const next = records.find((item) => item.student_id === row.student_id)!;
        return { ...row, ...next, record_id: row.student_id };
      });
      await route.fulfill({ json: { roster: state.roster, saved: records.length } });
      return;
    }
    await route.fulfill({ json: { roster: state.roster, status_options: [] } });
  });
  await page.route('**/class-attendance/notify/preview/', (route) => route.fulfill({
    json: { oturum_ad: 'Sabah', pending_count: 1, recipients: [
      { ogrenci_id: 3, ogrenci_ad: 'Can', recipient_type: 'VELI', recipient_id: 5, recipient_ad: 'Veli',
        telefon: '0555***33', event_key: 'sinif.yoklama.gelmedi', status: 'ABSENT', body: 'Can bugün sabah gelmedi.', skip_reason: '' },
    ] },
  }));
  await page.route('**/class-period-attendance/101/notification-plan/', async (route) => {
    if (route.request().method() === 'PUT') {
      expect(route.request().postDataJSON()).toEqual({ scheduled_for: '2099-01-02T17:30' });
      await route.fulfill({ json: { plan: {
        scheduled_for: '2099-01-02T17:30:00+03:00', recipient_count: 1, queued: 0, skipped: 0, finished: false, errors: [],
      } } });
      return;
    }
    await route.fulfill({ json: { plan: null } });
  });
  return state;
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const overflow = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const offenders = Array.from(document.querySelectorAll<HTMLElement>('body *'))
      .filter((el) => {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return false;
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.position === 'fixed' && rect.width === 0) return false;
        let parent = el.parentElement;
        while (parent) {
          const ps = getComputedStyle(parent);
          if (/(auto|scroll|hidden|clip)/.test(ps.overflowX) && parent !== document.body && parent !== document.documentElement) return false;
          parent = parent.parentElement;
        }
        return rect.right > width + 1 || rect.left < -1;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName}.${el.className}`.slice(0, 120));
    return { scroll: document.documentElement.scrollWidth, width, offenders };
  });
  expect(overflow.offenders, `${label}: taşan öğeler`).toEqual([]);
  expect(overflow.scroll, `${label}: yatay kaydırma`).toBeLessThanOrEqual(overflow.width);
}

async function expectClickable(page: Page, locator: ReturnType<Page['locator']>, label: string) {
  await expect(locator, label).toBeVisible();
  await locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
  const box = await locator.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box, label).not.toBeNull();
  expect(box!.x, `${label} sol`).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width, `${label} sağ`).toBeLessThanOrEqual(viewport.width + 2);
  expect(box!.y + box!.height, `${label} alt`).toBeLessThanOrEqual(viewport.height + 2);
  const covered = await locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return !(hit && (hit === el || el.contains(hit)));
  });
  expect(covered, `${label} başka öğenin altında`).toBe(false);
}

test('sınıf yoklaması: hata, süzme, satırdan işaretleme, kaydetme ve bildirim', async ({ page }) => {
  await mockApp(page);
  const state = await mockClasses(page);
  state.failing = true;

  await page.goto('/admin/yoklama');
  const error = page.getByRole('alert').filter({ hasText: 'Sınıf listesi yüklenemedi.' });
  await expect(error).toBeVisible();
  state.failing = false;
  await error.getByRole('button', { name: 'Tekrar dene' }).click();

  await expect(page.getByText('Bugünkü periyot')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Yoklama özeti' }).getByText('1/3')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: /Devam Analizi/ })).toHaveAttribute('href', /\/admin\/yoklama\/takip\?/);
  await page.getByRole('button', { name: /Bekleyen/ }).click();
  await expect(page.getByRole('button', { name: /12-B/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Toplam sınıf/ }).click();
  await page.getByLabel('Sınıf ara').fill('9-c');
  await expect(page.getByRole('button', { name: '9-C yoklamasını aç' })).toBeVisible();
  await expect(page.getByRole('button', { name: '11-A yoklamasını aç' })).toHaveCount(0);
  await page.getByLabel('Sınıf ara').fill('');

  const ensure = page.waitForRequest((req) => req.method() === 'POST' && req.url().endsWith('/api/academic/class-period-attendance/'));
  await page.getByRole('button', { name: '11-A yoklamasını aç' }).click();
  expect((await ensure).postDataJSON()).toMatchObject({ classroom_id: 11, term_id: 7 });

  const editor = page.getByRole('dialog', { name: '11-A' });
  await expect(editor).toBeVisible();
  await expect(editor.getByText(/henüz kaydedilmedi\. İzinli olmayan öğrenciler/)).toBeVisible();
  const save = editor.getByRole('button', { name: 'Yoklamayı kaydet' });
  await expect(save).toBeEnabled();
  await expect(editor.getByRole('button', { name: 'Veli bildirimi' })).toBeDisabled();

  await editor.locator('#yk-card-3').click();
  const can = editor.getByRole('radiogroup', { name: /^Can Çok Uzun/ });
  await can.getByRole('radio', { name: 'Yok' }).click();
  await expect(can.getByRole('radio', { name: 'Yok' })).toHaveAttribute('aria-checked', 'true');
  if (await editor.getByRole('button', { name: 'Detayı kapat' }).isVisible()) {
    await editor.getByRole('button', { name: 'Detayı kapat' }).click();
  }
  await editor.getByRole('button', { name: 'Hepsi var' }).click();
  await editor.getByRole('alertdialog').getByRole('button', { name: 'Hepsini var yap' }).click();
  await editor.locator('#yk-card-3').click();
  await expect(can.getByRole('radio', { name: 'Var' })).toHaveAttribute('aria-checked', 'true');
  await editor.locator('#yk-card-2').click();
  await expect(editor.getByRole('radiogroup', { name: 'Ayşe Demir yoklama durumu' }).getByRole('radio', { name: 'İzin' }))
    .toHaveAttribute('aria-checked', 'true');

  await editor.locator('#yk-card-3').click();
  await can.getByRole('radio', { name: 'Yok' }).click();
  await editor.locator('#yk-card-1').click();
  await editor.getByRole('radiogroup', { name: 'Ali Yılmaz yoklama durumu' }).getByRole('radio', { name: 'Geç' }).click();
  await expect(editor.getByLabel('Geliş saati')).toHaveValue(/^\d{2}:\d{2}$/);
  await editor.getByLabel('Geliş saati').fill('08:47');

  await editor.getByRole('group', { name: 'Duruma göre süz' }).getByRole('button', { name: /Yok/ }).click();
  await expect(editor.locator('[id^="yk-card-"]')).toHaveCount(1);
  await editor.getByRole('button', { name: /^Tümü/ }).click();

  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Yoklama kaydedildi' })).toBeVisible();
  expect(state.saved).toEqual([
    { student_id: 1, status: 'LATE', note: '', late_time: '08:47', exit_time: null },
    { student_id: 2, status: 'EXCUSED', note: 'Doktor', late_time: null, exit_time: null },
    { student_id: 3, status: 'ABSENT', note: '', late_time: null, exit_time: null },
  ]);
  await expect(editor.getByRole('button', { name: 'Kaydet', exact: true })).toBeDisabled();

  await editor.getByRole('button', { name: 'Veli bildirimi (2)' }).click();
  const sheet = page.getByRole('dialog', { name: 'Sabah bildirimi' });
  await expect(sheet.getByText('Can bugün sabah gelmedi.')).toBeVisible();
  await sheet.getByRole('tab', { name: 'Planla' }).click();
  await sheet.getByLabel('Plan tarihi').fill('02.01.2099');
  await sheet.getByLabel('Saat (İstanbul)').fill('17:30');
  await sheet.getByRole('button', { name: 'Gönderimi planla' }).click();
  await expect(sheet.getByRole('status')).toContainText('1 veli için planlandı');
  await sheet.getByRole('button', { name: 'Planı iptal et' }).click();
  await expect(sheet.getByRole('status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(editor).toBeVisible();

  await editor.locator('#yk-card-3').click();
  await editor.getByRole('radiogroup', { name: /^Can Çok Uzun/ }).getByRole('radio', { name: 'Var' }).click();
  await editor.getByRole('button', { name: 'Sınıf listesine dön' }).click();
  await editor.getByRole('alertdialog').getByRole('button', { name: 'İptal' }).click();
  await expect(editor).toBeVisible();
  await editor.getByRole('button', { name: 'Sınıf listesine dön' }).click();
  await editor.getByRole('alertdialog').getByRole('button', { name: 'Vazgeç ve çık' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Yoklama özeti' }).getByText('2/3')).toBeVisible();
});

test('klavye ile hızlı yoklama', async ({ page }) => {
  await mockApp(page);
  const state = await mockClasses(page);
  await page.goto('/admin/yoklama?date=2099-01-02&classroom=11');
  const editor = page.getByRole('dialog', { name: '11-A' });
  await expect(editor.locator('[id^="yk-card-"]')).toHaveCount(3);
  await expect(editor.getByRole('radiogroup')).toHaveCount(1);
  await page.keyboard.press('3');
  // 2. öğrenci izinli olduğundan klavye kısayolu izin durumunu ezmez.
  await page.keyboard.press('2');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('1');
  await page.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => state.saved?.map((row) => row.status)).toEqual(['PRESENT', 'EXCUSED', 'PRESENT']);
});

test('eski adresler yeni yoklama ekranına yönlenir', async ({ page }) => {
  await mockApp(page);
  await mockClasses(page);
  await page.goto('/admin/yoklama/oturumlar?date=2099-01-02&classroom=11');
  await expect(page).toHaveURL(/\/admin\/yoklama\?date=2099-01-02&classroom=11$/);
  await expect(page.getByRole('dialog', { name: '11-A' })).toBeVisible();
  await expect(page.getByLabel('Yoklama tarihi')).toHaveValue('02.01.2099');
});

test('koç portalı aynı yoklama ekranını kullanır', async ({ page }) => {
  await mockApp(page, 'coach');
  await mockClasses(page);
  await page.goto('/coach/yoklama-merkezi');
  await expect(page).toHaveURL(/\/coach\/yoklama(\?date=.*)?$/);
  await expect(page.getByRole('main').getByRole('heading', { name: 'Yoklama', level: 1 })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: /Devam Analizi/ })).toHaveAttribute('href', /\/coach\/yoklama-takibi\?/);
  await expect(page.getByRole('main').getByRole('link', { name: /Otomasyon/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '11-A yoklamasını aç' })).toBeVisible();
});

test('günlük liste ve dışa aktarma penceresi', async ({ page }) => {
  await mockApp(page);
  await mockClasses(page);
  await page.goto('/admin/yoklama');
  await page.getByRole('tab', { name: 'Günlük liste' }).click();
  await expect(page.getByText('Zeynep Kaya')).toBeVisible();
  await page.getByRole('group', { name: 'Duruma göre süz' }).getByRole('button', { name: /Yok/ }).click();
  await expect(page.getByText('Zeynep Kaya')).toHaveCount(0);
  await page.getByRole('button', { name: 'İndir' }).click();
  const sheet = page.getByRole('dialog', { name: 'Durum listesini indir' });
  await expect(sheet.getByRole('button', { name: /indir \(1\)/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /Ali Yılmaz/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

for (const viewport of VIEWPORTS) {
  test(`her ekran boyutunda taşma ve erişilebilirlik ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await mockApp(page);
    await mockClasses(page);
    await page.goto('/admin/yoklama');
    await expect(page.getByRole('button', { name: '11-A yoklamasını aç' })).toBeVisible();
    await expectNoHorizontalOverflow(page, 'liste');
    const rowTops = await Promise.all(['Önceki gün', 'Sonraki gün'].map(async (name) =>
      (await page.getByRole('button', { name }).boundingBox())!.y));
    const dateTop = (await page.getByLabel('Yoklama tarihi').boundingBox())!;
    expect(Math.abs(rowTops[0] - rowTops[1]), 'tarih okları aynı satırda').toBeLessThan(2);
    expect(dateTop.y + dateTop.height / 2, 'tarih okların hizasında').toBeGreaterThan(rowTops[0]);
    expect(dateTop.y + dateTop.height / 2, 'tarih okların hizasında').toBeLessThan(rowTops[0] + 42);
    await page.getByRole('button', { name: 'Önceki gün' }).click();
    await expect(page.getByRole('button', { name: 'Bugün' })).toBeVisible();
    await expectNoHorizontalOverflow(page, 'geçmiş gün');
    await page.getByRole('button', { name: 'Bugün' }).click();
    await expect(page.getByRole('button', { name: 'Bugün' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '11-A yoklamasını aç' })).toBeVisible();
    await expectClickable(page, page.getByRole('button', { name: '11-A yoklamasını aç' }), 'sınıf kartı');
    const lastCard = page.getByRole('button', { name: /yoklamasını aç$/ }).last();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(100);
    const lastCovered = await lastCard.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 4);
      return !(hit && (hit === el || el.contains(hit)));
    });
    expect(lastCovered, 'en alttaki kart alt menünün altında').toBe(false);

    await page.getByRole('tab', { name: 'Günlük liste' }).click();
    await expect(page.getByText('Zeynep Kaya')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'günlük liste');
    await page.getByRole('tab', { name: 'Sınıflar' }).click();

    await page.getByRole('button', { name: '11-A yoklamasını aç' }).click();
    const editor = page.getByRole('dialog', { name: '11-A' });
    await expect(editor.locator('[id^="yk-card-"]')).toHaveCount(3);
    await expectNoHorizontalOverflow(page, 'düzenleyici');
    await expectClickable(page, editor.getByRole('button', { name: 'Yoklamayı kaydet' }), 'kaydet');
    await expectClickable(page, editor.getByRole('button', { name: 'Sınıf listesine dön' }), 'geri');
    if (viewport.width < 900) {
      await editor.locator('#yk-card-1').click();
      await page.waitForTimeout(260);
    }
    const first = editor.getByRole('radiogroup').first();
    for (const name of ['Var', 'Geç', 'Yok', 'İzin']) {
      const radio = first.getByRole('radio', { name });
      await expectClickable(page, radio, `durum ${name}`);
      const box = (await radio.boundingBox())!;
      expect(box.height, `durum ${name} dokunma yüksekliği`).toBeGreaterThanOrEqual(36);
    }
    await first.getByRole('radio', { name: 'Geç' }).click();
    await expect(editor.getByLabel('Geliş saati')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'düzenleyici geç');
    if (viewport.width < 900) {
      await editor.getByRole('button', { name: 'Detayı kapat' }).click();
    }
    await editor.getByRole('button', { name: 'Yoklamayı kaydet' }).click();
    await editor.getByRole('button', { name: /Veli bildirimi/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Sabah bildirimi' });
    await expect(sheet.getByText('Can bugün sabah gelmedi.')).toBeVisible();
    await expectNoHorizontalOverflow(page, 'bildirim');
    await expectClickable(page, sheet.getByRole('button', { name: /^Gönder \(/ }), 'gönder');
    await expectClickable(page, sheet.getByRole('button', { name: 'Bildirim penceresini kapat' }), 'kapat');
  });
}

test('otomasyon ayarları ve kütüphane yoklaması', async ({ page }) => {
  await mockApp(page);
  await mockClasses(page);
  const slot = (time: string, extra: Record<string, unknown>) => ({ enabled: false, time, ...extra });
  const schoolDays = [0, 1, 2, 3, 4, 5];
  let preferences = {
    sube: 'Merkez', parent_time: null as string | null, daily_time: null,
    weekly_time: null, monthly_time: null, coach_reports: false,
    manager: null as string | null, last_runs: {},
    schedule_active: false,
    manager_candidates: [{ id: 1, name: 'Deneme Yönetici', username: 'yonetici' }],
    missed: [],
    schedule: {
      manager: {
        daily: slot('19:00', { days: schoolDays }), weekly: slot('08:30', { weekday: 0 }),
        monthly: slot('08:30', { month_day: 1 }), recipients: [] as number[],
      },
      coach: {
        daily: slot('08:15', { days: schoolDays }), weekly: slot('08:15', { weekday: 0 }),
        monthly: slot('08:15', { month_day: 1 }),
      },
      parent: {
        daily: slot('18:30', { days: schoolDays }), weekly: slot('18:30', { weekday: 5 }),
        monthly: slot('18:30', { month_day: 'last' }), include_student: false,
      },
    },
  };
  let settingsUnavailable = true;
  await page.route('**/api/academic/attendance-automation/**', async (route) => {
    if (settingsUnavailable) {
      await route.fulfill({ status: 500, json: { error: 'ProgrammingError: relation does not exist' } });
      return;
    }
    if (new URL(route.request().url()).searchParams.has('preview')) {
      await route.fulfill({ json: { preview: { key: 'parent_daily', start: '2099-01-02', end: '2099-01-02', parents: [{
        id: 5, student: 'Deneme Öğrenci', guardian: 'Deneme Veli', body: 'Sabah periyoduna katılmadı.', blocked: '',
      }] } } });
      return;
    }
    if (route.request().method() === 'PUT') {
      preferences = { ...preferences, ...route.request().postDataJSON(), schedule_active: true, manager: 'fixture' };
    }
    await route.fulfill({ json: preferences });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/yoklama');
  await page.getByRole('link', { name: /Otomasyon/ }).click();
  await expect(page).toHaveURL(/\/admin\/yoklama\/otomasyon$/);
  const settingsError = page.getByRole('alert').filter({ hasText: 'Ayarlar şu anda açılamıyor' });
  await expect(settingsError).toBeVisible();
  await expect(page.getByText(/ProgrammingError/)).toHaveCount(0);
  settingsUnavailable = false;
  await settingsError.getByRole('button', { name: 'Tekrar dene' }).click();
  await page.getByRole('button', { name: 'Günlük veli bildirimi önizle' }).click();
  await expect(page.getByText('Sabah periyoduna katılmadı.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Veli günlük önizlemesi' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Günlük veli bildirimi şimdi gönder' })).toHaveCount(0);
  await page.getByRole('switch', { name: 'Günlük veli bildirimi' }).check();
  await page.getByLabel('Günlük veli bildirimi saati').fill('18:45');
  await page.getByRole('button', { name: 'Planı kaydet' }).click();
  await expect(page.getByText('Gönderim planı kaydedildi.')).toBeVisible();
  expect(preferences.schedule.parent.daily).toMatchObject({ enabled: true, time: '18:45' });
  await page.getByRole('button', { name: 'Günlük veli bildirimi önizle' }).click();
  await expect(page.getByText('Sabah periyoduna katılmadı.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Günlük veli bildirimi şimdi gönder' })).toBeEnabled();

  await page.getByRole('button', { name: 'Aralık ekle' }).click();
  await expect(page.getByText('Yeni · kaydedince plana girer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aralık 1 önizle' })).toBeDisabled();
  await page.getByLabel('Aralık 1 başlangıç').fill('01.11.2026');
  await page.getByLabel('Aralık 1 bitiş').fill('15.11.2026');
  await page.getByLabel('Aralık 1 gönderim günü').fill('16.11.2026');
  await page.getByLabel('Aralık 1 saati').fill('19:00');
  await page.getByRole('button', { name: 'Planı kaydet' }).click();
  await expect(page.getByText('Gönderim planı kaydedildi.')).toBeVisible();
  const saved = (preferences.schedule.parent as { ranges?: Array<Record<string, unknown>> }).ranges;
  expect(saved).toHaveLength(1);
  expect(saved?.[0]).toMatchObject({ enabled: true, start: '2026-11-01', end: '2026-11-15', send_on: '2026-11-16', time: '19:00' });
  expect(String(saved?.[0].id)).toMatch(/^[a-z0-9]{1,16}$/);
  await expect(page.getByRole('button', { name: 'Aralık 1 önizle' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Aralık 1 şimdi gönder' })).toBeEnabled();
  await page.getByRole('switch', { name: 'Aralık 1 açık' }).uncheck();
  await expect(page.getByText('Kaydedilmemiş değişiklikler var')).toBeVisible();
  await page.getByRole('button', { name: 'Aralık 1 sil' }).click();
  await page.getByRole('button', { name: 'Planı kaydet' }).click();
  await expect(page.getByText('Gönderim planı kaydedildi.')).toBeVisible();
  expect((preferences.schedule.parent as { ranges?: unknown[] }).ranges).toEqual([]);
  await expectNoHorizontalOverflow(page, 'otomasyon');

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
  await page.getByLabel('Yoklama tarihi').fill('02.01.2099');
  await page.getByRole('tab', { name: 'Kütüphane' }).click();
  await expect(page.getByText('2 oturum').first()).toBeVisible();
  await expectNoHorizontalOverflow(page, 'kütüphane listesi');
  const libraryRequest = page.waitForRequest((request) => request.url().includes('/room-library/yoklama/?tarih=2099-01-02'));
  await page.getByRole('button', { name: 'Merkez Kütüphane kütüphane yoklamasını aç' }).click();
  await expect(page.getByRole('region', { name: 'Merkez Kütüphane kütüphane yoklaması' })).toBeVisible();
  await libraryRequest;
  await page.getByRole('button', { name: 'Salon listesine dön' }).click();
  await expect(page.getByText('2 oturum').first()).toBeVisible();
});

function makeAnalyticsStudent(overrides: Record<string, unknown>) {
  return {
    student_id: 1,
    student_name: 'Ali Kaya',
    photo_url: null,
    sinif_id: 1,
    sinif_name: '11-A',
    library_id: '',
    library_name: '',
    library_seat: '',
    coach_id: 1,
    coach_name: 'Banu Kaya',
    school_days: 10,
    absent_days: 0,
    late_days: 0,
    exit_days: 0,
    excused_days: 0,
    partial_days: 0,
    not_at_desk_count: 0,
    consecutive_absent: 0,
    recent_7d_absent: 0,
    prev_7d_absent: 0,
    trend_delta: 0,
    attendance_rate: 80,
    class_rate: 80,
    library_rate: null,
    severity: 'none',
    reasons: [],
    threshold_label: '',
    last_absent_date: '',
    last_late_time: '',
    absent_sources: [],
    last_14_days: [],
    last_notification: null,
    needs_followup: false,
    ...overrides,
  };
}

function makeAnalyticsPayload(students: Array<Record<string, unknown>>, startDate = '2026-11-01', endDate = '2026-11-30') {
  const zero = { total: 0, present: 0, late: 0, absent: 0, excused: 0, partial: 0, exit: 0, not_at_desk: 0 };
  return {
    start_date: startDate,
    end_date: endDate,
    prev_start_date: '2026-10-01',
    prev_end_date: '2026-10-31',
    span_days: 30,
    source: 'all',
    thresholds: {
      absence_attention: 2,
      absence_alarm: 4,
      late_attention: 2,
      late_alarm: 4,
      consecutive_absent_alarm: 2,
      recommended_action_attention: '',
      recommended_action_alarm: '',
      updated_at: null,
    },
    filter_options: {
      classes: [{ id: 1, name: '11-A' }],
      libraries: [{ id: 'a', name: 'Kütüphane-4' }],
      coaches: [{ id: 1, name: 'Banu Kaya' }],
    },
    kpis: {
      total_students: students.length,
      tracked_students: students.length,
      attendance_rate: 85,
      prev_attendance_rate: 80,
      attendance_rate_delta: 5,
      total_absent_days: 2,
      prev_absent_days: 1,
      absent_days_delta: 1,
      alarm_count: 0,
      attention_count: 1,
      consecutive_alarm_count: 0,
      late_days: 1,
      exit_days: 0,
      excused_days: 0,
      not_at_desk_count: 0,
      followup_pending_count: 0,
    },
    status_totals: zero,
    source_compare: { class: zero, library: zero },
    daily_series: [],
    breakdown: { by_class: [], by_library: [], by_coach: [] },
    heatmap: [],
    students,
  };
}

test('devam takibi seçili aralığın raporunu velilere toplu gönderir', async ({ page }) => {
  await mockApp(page);
  const bodies: Array<Record<string, unknown>> = [];
  await page.route('**/api/coaching/attendance-followup/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/parent-report/')) {
      const body = route.request().postDataJSON();
      bodies.push(body);
      const base = { start_date: body.start_date, end_date: body.end_date, out_of_scope: 0 };
      await route.fulfill({ json: { success: true, data: body.dry_run ? { ...base, already_sent: 1, students: [
        { student_id: 1, student: 'Ali Kaya', absent: 2, late: 0, recipients: 1, blocked: '' },
        { student_id: 2, student: 'Ece Su', absent: 0, late: 1, recipients: 0, blocked: 'Gönderilebilir veli yok' },
      ] } : { ...base, already_sent: 0, queued: body.student_ids.length, skipped: 0, failed: 0 } } });
      return;
    }
    await route.fulfill({ json: { success: true, data: makeAnalyticsPayload([
      makeAnalyticsStudent({ student_id: 1, student_name: 'Ali Kaya', absent_days: 2, severity: 'attention' }),
      makeAnalyticsStudent({ student_id: 2, student_name: 'Ece Su', late_days: 1 }),
      makeAnalyticsStudent({ student_id: 3, student_name: 'Can Er' }),
    ]) } });
  });
  await page.goto('/admin/coaching/attendance?mode=custom&start_date=2026-11-01&end_date=2026-11-30');
  await page.getByRole('checkbox', { name: 'Ali Kaya seç' }).check();
  await page.getByRole('checkbox', { name: 'Ece Su seç' }).check();
  await page.getByRole('button', { name: 'Veli raporu gönder (2)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Toplu veli raporu gönder' });
  await expect(dialog.getByText('Ali Kaya')).toBeVisible();
  await expect(dialog.getByText('Gönderilebilir veli yok')).toBeVisible();
  expect(bodies[0]).toMatchObject({ dry_run: true, student_ids: [1, 2] });
  await dialog.getByRole('button', { name: 'Veli raporlarını gönder' }).click();
  await expect(dialog).toHaveCount(0);
  expect(bodies.at(-1)).toMatchObject({ dry_run: false, student_ids: [1, 2] });
  await expect(page.getByRole('status').filter({ hasText: '2 veli raporu sıraya alındı.' })).toBeVisible();
});

function dayFixture(date: string, state: string, statuses: string[], lateTime = '') {
  const periods = (['morning', 'afternoon', 'evening'] as const).map((period, i) => ({
    source: 'library', period, period_label: ['Sabah', 'Öğle', 'Akşam'][i], place: 'Kütüphane-4',
    status: statuses[i], entry_time: statuses[i] === 'late' ? lateTime : '', exit_time: '',
  }));
  return {
    date, state, periods, attended: state !== 'absent', absent: state === 'absent',
    late: state === 'late', exit: false, partial: state === 'partial',
  };
}

test('devam takibi öğrenci analiz çekmecesi geçmişi yükler ve kapanır', async ({ page }) => {
  await mockApp(page);
  const historyQueries: URLSearchParams[] = [];
  await page.route('**/api/coaching/attendance-followup/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/analytics/')) {
      await route.fulfill({ json: { success: true, data: makeAnalyticsPayload([
        makeAnalyticsStudent({
          student_id: 5,
          student_name: 'Fatma Dölek',
          library_id: 'a',
          library_name: 'Kütüphane-4',
          library_seat: 'M-16',
          coach_name: 'Banu Kaya',
          absent_days: 1,
          late_days: 1,
          excused_days: 1,
        }),
      ], '2098-11-01', '2098-11-30') } });
      return;
    }
    historyQueries.push(url.searchParams);
    await route.fulfill({ json: { success: true, data: {
      date: '2098-11-30', student_id: 5, student_name: 'Fatma Dölek',
      start_date: '2098-11-01', end_date: '2098-11-30',
      library_name: 'Kütüphane-4', library_seat: 'M-16', coach_name: 'Banu Kaya',
      absent_days: 1, late_days: 1, exit_days: 0, excused_days: 1, consecutive_absent: 0,
      severity: 'none', threshold_label: '', recommended_action: '', last_3_days: [], last_3_absent: 0,
      days: [
        dayFixture('2098-11-05', 'absent', ['absent', 'absent', 'absent']),
        dayFixture('2098-11-06', 'present', ['present', 'present', 'present']),
        dayFixture('2098-11-07', 'partial', ['absent', 'present', 'present']),
        dayFixture('2098-11-10', 'late', ['late', 'present', 'present'], '09:15'),
      ],
    } } });
  });
  await page.route('**/ogrenciler/api/5/veliler/', (route) => route.fulfill({ json: { veliler: [
    { id: 8, tam_ad: 'Ayten Dölek', veli_turu_display: 'Anne', telefon: '0555 111 22 33', varsayilan: true },
  ] } }));
  await page.goto('/admin/coaching/attendance?mode=custom&start_date=2098-11-01&end_date=2098-11-30');
  await page.getByRole('button', { name: 'Fatma Dölek detay' }).click();
  const panel = page.getByRole('dialog', { name: 'Fatma Dölek analiz detayı' });
  await expect(panel.getByText('11-A · Kütüphane-4 · M-16 · Banu Kaya')).toBeVisible();
  await expect(panel.getByText('Normal')).toBeVisible();
  await expect(panel.getByText('Kasım 2098', { exact: true })).toBeVisible();
  await expect.poll(() => historyQueries.length).toBeGreaterThan(0);
  expect(historyQueries[0]?.get('student_id')).toBe('5');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
});

test('risk merkezi ve bildirim derin bağlantıları öğrenci ve tarihi açar', async ({ page }) => {
  await mockApp(page);
  const analyticsUrls: URL[] = [];
  await page.route('**/api/coaching/attendance-followup/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/analytics/')) {
      analyticsUrls.push(url);
      await route.fulfill({ json: { success: true, data: makeAnalyticsPayload([
        makeAnalyticsStudent({
          student_id: 5,
          student_name: 'Fatma Dölek',
          library_id: 'a',
          library_name: 'Kütüphane-4',
          library_seat: 'M-16',
          coach_name: 'Banu Kaya',
        }),
      ], '2098-11-01', '2098-11-30') } });
      return;
    }
    await route.fulfill({ json: { success: true, data: {
      date: '2098-11-30', student_id: 5, student_name: 'Fatma Dölek',
      start_date: '2098-11-01', end_date: '2098-11-30',
      absent_days: 0, late_days: 0, exit_days: 0, excused_days: 0, consecutive_absent: 0,
      severity: 'none', threshold_label: '', recommended_action: '', last_3_days: [], last_3_absent: 0,
      days: [dayFixture('2098-11-30', 'present', ['present', 'present', 'present'])],
    } } });
  });
  await page.route('**/ogrenciler/api/5/veliler/', (route) => route.fulfill({ json: { veliler: [] } }));

  // Risk Merkezi bağlantısı: ?student=5&date=2098-11-30 (mode=today yok)
  await page.goto('/admin/coaching/attendance?student=5&date=2098-11-30');
  const panel = page.getByRole('dialog', { name: 'Fatma Dölek analiz detayı' });
  await expect(panel).toBeVisible();
  expect(analyticsUrls[0]?.searchParams.get('start_date')).toBe('2098-11-01');
  expect(analyticsUrls[0]?.searchParams.get('end_date')).toBe('2098-11-30');

  // Koç/Yönetici bildirimi bağlantısı: ?date=2098-11-25 (mode=today yok)
  analyticsUrls.length = 0;
  await page.goto('/admin/yoklama/takip?date=2098-11-25');
  await expect.poll(() => analyticsUrls.length).toBeGreaterThan(0);
  expect(analyticsUrls[0]?.searchParams.get('start_date')).toBe('2098-11-25');
  expect(analyticsUrls[0]?.searchParams.get('end_date')).toBe('2098-11-25');
});

test('devam analizi: AuraSelect filtre ve veli bildirim sent=0 koruması', async ({ page }) => {
  await mockApp(page);
  const analyticsUrls: URL[] = [];
  await page.route('**/api/coaching/attendance-followup/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/analytics/')) {
      analyticsUrls.push(url);
      await route.fulfill({ json: { success: true, data: makeAnalyticsPayload([
        makeAnalyticsStudent({
          student_id: 5,
          student_name: 'Fatma Dölek',
          sinif_id: 1,
          sinif_name: '11-A',
          library_id: 'a',
          library_name: 'Kütüphane-4',
          coach_name: 'Banu Kaya',
        }),
      ], '2098-11-01', '2098-11-30') } });
      return;
    }
    if (url.pathname.endsWith('/notify-preview/')) {
      await route.fulfill({ json: { success: true, data: {
        student_id: 5, student_name: 'Fatma Dölek',
        start_date: '2098-11-01', end_date: '2098-11-30',
        baslangic_tarihi: '01.11.2098', bitis_tarihi: '30.11.2098',
        gelmedigi_gun_sayisi: 1, gec_geldigi_gun_sayisi: 0,
        recipients: [{
          recipient_type: 'veli', ogrenci_id: 5, veli_id: 8,
          display_name: 'Ayten Dölek', telefon: '0555***33', body: 'Test', skip_reason: '',
        }],
      } } });
      return;
    }
    if (url.pathname.endsWith('/notify-send/')) {
      await route.fulfill({ json: { success: true, data: {
        sent: 0, skipped: 1, errors: ['Şablon onaylı değil'], sent_details: [],
      } } });
      return;
    }
    await route.fulfill({ json: { success: true, data: {
      date: '2098-11-30', student_id: 5, student_name: 'Fatma Dölek',
      start_date: '2098-11-01', end_date: '2098-11-30',
      absent_days: 1, late_days: 0, exit_days: 0, excused_days: 0, consecutive_absent: 0,
      severity: 'none', threshold_label: '', recommended_action: '', last_3_days: [], last_3_absent: 0,
      days: [dayFixture('2098-11-30', 'not_at_desk', ['not_at_desk', 'present', 'present'])],
    } } });
  });
  await page.route('**/ogrenciler/api/5/veliler/', (route) => route.fulfill({ json: { veliler: [] } }));

  await page.goto('/admin/yoklama/takip?mode=custom&start_date=2098-11-01&end_date=2098-11-30');
  analyticsUrls.length = 0;
  await page.getByRole('button', { name: 'Sınıf filtresi' }).click();
  await page.getByRole('option', { name: '11-A' }).click();
  await expect.poll(() => analyticsUrls.some((u) => u.searchParams.get('class_id') === '1')).toBe(true);

  await page.getByRole('button', { name: 'Fatma Dölek detay' }).click();
  const panel = page.getByRole('dialog', { name: 'Fatma Dölek analiz detayı' });
  await expect(panel.getByText('Masada Değil').first()).toBeVisible();
  await panel.getByRole('button', { name: 'Veliye gönder' }).click();
  await panel.getByRole('button', { name: 'Gönder (1)' }).click();
  await expect(panel.getByText('Şablon onaylı değil')).toBeVisible();
  await expect(panel.getByText('bildirim sıraya alındı')).toHaveCount(0);
});
