import { expect, test } from '@playwright/test';

const BASE_EXAM = {
  id: 1,
  name: 'Deneme LGS Audit',
  exam_type: 'LGS',
  status: 'ANSWER_KEY_READY',
  status_display: 'Cevap Anahtarı Hazır',
  exam_date: '2026-10-15',
  duration_minutes: 155,
  wrong_answer_count: 3,
  per_section_penalty: false,
  booklet_type: 'AB',
  booklet_auto_detect: false,
  puan_yili: 2026,
  is_locked: false,
  total_questions: 20,
  participant_count: 1,
  answer_count: 0,
  sinif_ids: [],
  sinif_seviyesi_ids: [],
  deneme_paketi_ids: [],
  include_optional_philosophy: true,
  sections: [
    {
      id: 10,
      name: 'Türkçe',
      question_start: 1,
      question_end: 20,
      question_count: 20,
      order: 0,
      is_sub_section: false,
      subject: 1,
      subject_name: 'Türkçe',
    },
  ],
  exam_sessions: [
    {
      id: 101,
      name: '1. Oturum',
      order: 0,
      session_date: '2026-10-15',
      start_time: '09:30',
      end_time: '11:00',
      duration_minutes: 90,
      schedule_preference: 'FARKETMEZ',
      schedule_preference_display: 'Fark etmez',
    },
  ],
};

async function installBaseMocks(
  page: import('@playwright/test').Page,
  opts: {
    permissions?: string[];
    isSuperuser?: boolean;
    roleCode?: string;
    examOverrides?: Partial<typeof BASE_EXAM>;
  } = {},
) {
  const {
    permissions = ['olcme.read', 'olcme.write'],
    isSuperuser = true,
    roleCode = 'super_admin',
    examOverrides = {},
  } = opts;
  const exam = { ...BASE_EXAM, ...examOverrides };
  let examFetchCount = 0;
  let listFetchCount = 0;

  await page.addInitScript(() => {
    for (const key of ['kurum', 'sube', 'egitim_yili']) {
      localStorage.setItem(`3k_active_${key}`, '1');
    }
    document.cookie = 'lms_csrftoken=synthetic';
  });

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    let body: unknown = { success: true, data: [] };

    if (path.includes('/auth/api/me')) {
      body = {
        authenticated: true,
        user: {
          id: 99,
          username: 'audit_user',
          is_staff: true,
          is_superuser: isSuperuser,
          role_code: roleCode,
          permissions,
          portals: [{ code: 'admin' }],
          active_portal: 'admin',
        },
      };
    } else if (path.includes('/legacy/kurumlar')) {
      body = {
        success: true,
        data: {
          kurumlar: [
            { id: 1, ad: 'Audit Kurum 1', aktif_mi: true },
            { id: 2, ad: 'Audit Kurum 2', aktif_mi: true },
          ],
          subeler: [
            { id: 1, kurum_id: 1, ad: 'Merkez', aktif_mi: true },
            { id: 2, kurum_id: 2, ad: 'Şube 2', aktif_mi: true },
          ],
          egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
        },
      };
    } else if (path.endsWith('/exams/')) {
      listFetchCount += 1;
      body = url.searchParams.get('paginate') === '1'
        ? { count: 1, page: 1, total_pages: 1, next: null, previous: null, results: [exam] }
        : [exam];
    } else if (path.endsWith('/exams/summary/')) {
      body = {
        total: 1,
        status_counts: { DRAFT: 0, ANSWER_KEY_READY: 1, RESULTS_UPLOADED: 0, COMPLETED: 0 },
        total_participants: 1,
        total_unmatched: 0,
      };
    } else if (path.endsWith('/exams/1/')) {
      examFetchCount += 1;
      body = exam;
    } else if (path.endsWith('/participants/')) {
      body = {
        participants: [
          {
            id: 501,
            student: 1,
            full_name: "=CMD('calc'); Ali Yılmaz",
            okul_no: '101',
            sinif: '8-A',
            sinif_seviyesi: '8. Sınıf',
            program_label: 'LGS',
            attendance: 'present',
            room_id: null,
            room_name: null,
            seat_no: null,
            seat_locked: false,
            seat_stale: false,
          },
        ],
        rooms: [],
        sessions: exam.exam_sessions,
      };
    } else if (path.endsWith('/participants/missing/')) {
      body = { students: [] };
    } else if (path.includes('/deneme-salonlari/')) {
      body = [];
    } else if (path.endsWith('/rooms/')) {
      body = [];
    } else if (path.endsWith('/siniflar/') || path.endsWith('/sinif-seviyeleri/') || path.endsWith('/deneme-paketleri/')) {
      body = [];
    } else if (path.endsWith('/exams/templates/')) {
      body = {};
    } else if (path.endsWith('/answer-keys/')) {
      body = [{ id: 1, exam: 1, booklet_type: 'A', answers: {}, items: [] }];
    } else if (path.endsWith('/results/sessions/')) {
      body = [];
    } else if (path.endsWith('/analysis/summary/')) {
      body = {
        exam_name: exam.name,
        exam_type: exam.exam_type,
        exam_type_display: 'LGS (8. Sınıf)',
        exam_date: exam.exam_date,
        total_questions: 20,
        katilim: 1,
        ortalama_net: 14.67,
        medyan_net: 14.67,
        max_net: 14.67,
        min_net: 14.67,
        std_sapma_net: 0,
        ortalama_puan: 380,
        max_puan: 380,
        min_puan: 380,
        std_sapma_puan: 0,
        basari_yuzdesi: 73.3,
        basari_esik: 50,
        puan_turleri: null,
        linked_tyt_exam: null,
        trend: { prev: null, delta_net: null },
        sessions: [],
      };
    } else if (path.endsWith('/analysis/sections/')) {
      body = {
        sections: [
          {
            section_id: 10,
            section_name: 'Türkçe',
            question_count: 20,
            is_sub_section: false,
            parent_id: null,
            student_count: 1,
            ortalama_net: 14.67,
            ortalama_dogru: 16,
            ortalama_yanlis: 4,
            ortalama_bos: 0,
            bos_orani: 0,
            max_net: 14.67,
            min_net: 14.67,
            std_sapma: 0,
            medyan_net: 14.67,
            dagilim: [{ label: '10–20', min: 10, max: 20, count: 1 }],
          },
        ],
      };
    } else if (path.endsWith('/analysis/students/')) {
      body = {
        total_students: 1,
        students: [
          {
            answer_id: 1,
            student_id: 1,
            student_name: '',
            raw_student_id: '101',
            sinif: '8-A',
            booklet: 'A',
            toplam_net: 14.67,
            alan_net: 14.67,
            total_correct: 16,
            total_wrong: 4,
            total_empty: 0,
            puan: 380,
            ham_puan: 375,
            puan_turleri: {
              SAY: { puan: 380, ham_puan: 375, ayt_net: 0, tyt_net: 0 },
              EA: { puan: 380, ham_puan: 375, ayt_net: 0, tyt_net: 0 },
              SOZ: { puan: 380, ham_puan: 375, ayt_net: 0, tyt_net: 0 },
            },
            section_nets: { Türkçe: { dogru: 16, yanlis: 4, bos: 0, net: 14.67 } },
            strong_areas: null,
            weak_areas: null,
          },
        ],
      };
    } else if (path.endsWith('/analysis/classes/')) {
      body = { classes: [] };
    } else if (path.endsWith('/analysis/rankings/')) {
      body = { rankings: [], sections: [], total_students: 1, top_10_count: 0, bottom_10_count: 0, avg_score: 0, referans_yil: 2026 };
    } else if (path.endsWith('/analysis/questions/')) {
      body = { questions: [], total_students: 1 };
    } else if (path.endsWith('/analysis/strategy/')) {
      body = { strategies: [] };
    } else if (path.endsWith('/analysis/comparison/')) {
      body = { comparisons: [] };
    } else if (path.endsWith('/publish-dispatch/')) {
      body = {
        exam_id: 1,
        graded: true,
        answer_key_ready: true,
        has_uploaded_pdf: false,
        karne_students: 1,
        answer_key_students: 1,
        karne: {
          id: 1,
          kind: 'karne',
          status: 'idle',
          is_enabled: false,
          scheduled_at: null,
          sent_at: null,
          total_count: 1,
          sent_count: 0,
          delivered_count: 0,
          read_count: 0,
          failed_count: 0,
          last_error: null,
        },
        answer_key: null,
      };
    } else if (path.includes('/puan-ayarlari/')) {
      body = { default_puan_yili: 2026, managed_years: [2024, 2025, 2026] };
    }

    await route.fulfill({ json: body });
  });

  return {
    getCounts: () => ({ examFetchCount, listFetchCount }),
  };
}

test('OLC-04: salt okunur olcme.read kullanıcısı yazma kontrollerini devre dışı görür', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));

  await installBaseMocks(page, {
    permissions: ['olcme.read'],
    isSuperuser: false,
    roleCode: 'teacher',
  });

  await page.goto('/admin/olcme-degerlendirme');
  await expect(page.getByRole('heading', { name: 'Sınav Listesi' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Yeni sınav/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Toplu eşleştir/i })).toHaveCount(0);

  await page.goto('/admin/olcme-degerlendirme/1');
  await expect(page.getByRole('heading', { name: BASE_EXAM.name })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cevap Anahtarı Hazır/i })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Kilitle' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Kopyala' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Diğer sınav işlemleri' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Düzenle' }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Oturum ekle' })).toBeDisabled();

  await page.goto('/admin/olcme-degerlendirme/1?stage=katilim');
  await expect(page.getByRole('button', { name: /Öğrenci ekle/i })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Geldi', exact: true }).first()).toBeDisabled();

  await page.goto('/admin/olcme-degerlendirme/1?stage=anahtar');
  await expect(page.getByRole('button', { name: 'Temizle', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Toplu yapıştır' })).toBeDisabled();

  await page.goto('/admin/olcme-degerlendirme/1?stage=sonuc');
  await expect(page.getByRole('tab', { name: 'Optik Dosya (DAT)' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /Optik dosyayı sürükleyin/i })).toBeDisabled();

  await page.goto('/admin/olcme-degerlendirme/1?stage=analiz');
  await expect(page.getByRole('button', { name: 'Planla' }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Gönder' }).first()).toBeDisabled();
  expect(errors).toEqual([]);
});

test('OLC-05, OLC-07, OLC-10, OLC-11, OLC-12, OLC-13, OLC-17, OLC-19 regresyonları', async ({ page }) => {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', err => pageErrors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // 1. OLC-10: Liste SortHeader içinde gerçek <button>
  const counters = await installBaseMocks(page);
  await page.goto('/admin/olcme-degerlendirme');
  const sortHeaderBtn = page.locator('thead th button').first();
  await expect(sortHeaderBtn).toBeVisible();
  expect(counters.getCounts().listFetchCount).toBeGreaterThanOrEqual(1);

  // 2. OLC-12 & OLC-17: Setup form label htmlFor + 'Fark etmez' + target >= 24px (OLC-11)
  await page.goto('/admin/olcme-degerlendirme/1');
  const backBtn = page.getByRole('button', { name: 'Sınav Listesi' });
  await expect(backBtn).toBeVisible();
  const backBox = await backBtn.boundingBox();
  expect(backBox && backBox.height).toBeGreaterThanOrEqual(24);
  await page.getByRole('button', { name: 'Oturum ekle' }).click();
  await expect(page.getByRole('radio', { name: 'Fark etmez' })).toBeVisible();
  await page.getByRole('button', { name: 'Vazgeç' }).first().click();

  await page.getByRole('button', { name: 'Düzenle' }).first().click();
  await page.locator('label', { hasText: 'Sınav adı' }).click();
  await expect(page.getByLabel('Sınav adı')).toBeFocused();
  await page.locator('label', { hasText: 'Süre (dk)' }).click();
  await expect(page.getByLabel('Süre (dk)')).toBeFocused();
  await page.getByRole('button', { name: 'İptal' }).first().click();

  // 3. OLC-07 & Checkbox target >= 24px: CSV formula injection + 24x24 seçim kutusu
  await page.goto('/admin/olcme-degerlendirme/1?stage=katilim');
  const allSelectBox = await page.getByLabel('Tümünü seç').boundingBox();
  expect(allSelectBox && allSelectBox.width).toBeGreaterThanOrEqual(24);
  expect(allSelectBox && allSelectBox.height).toBeGreaterThanOrEqual(24);
  await page.getByRole('button', { name: /İşlemler/i }).click();
  await page.getByRole('menuitem', { name: /Dışa aktar/i }).click();
  await page.getByRole('button', { name: 'CSV', exact: true }).click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: /CSV indir/i }).click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  let csvContent = '';
  for await (const chunk of stream) csvContent += Buffer.from(chunk).toString('utf8');
  expect(csvContent).toContain("'=CMD('calc'); Ali Yılmaz");

  // 4. OLC-10 & OLC-13: Analiz boş/null diziler ve Ders Karnesi klavye erişilebilir <button aria-expanded>
  await page.goto('/admin/olcme-degerlendirme/1?stage=analiz');
  const secExpandBtn = page.locator('button[aria-expanded]', { hasText: 'Türkçe' }).first();
  await expect(secExpandBtn).toHaveAttribute('aria-expanded', 'false');
  await secExpandBtn.click();
  await expect(secExpandBtn).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('tab', { name: /Öğrenciler/i }).click();
  const anaSortBtn = page.locator('thead th button').first();
  await expect(anaSortBtn).toBeVisible();

  expect(pageErrors).toEqual([]);
  expect(consoleErrors).toEqual([]);

  // 5. OLC-19 & ONR-03: Kilitli sınav düzenlemede ceza / oturum ekle / katılım / sonuç devre dışı
  await page.unrouteAll();
  await installBaseMocks(page, { examOverrides: { is_locked: true } });
  await page.goto('/admin/olcme-degerlendirme/1');
  await expect(page.getByRole('button', { name: 'Oturum ekle' })).toBeDisabled();
  await page.getByRole('button', { name: 'Düzenle' }).first().click();
  await expect(page.getByRole('radiogroup', { name: 'Yanlış düzeltme' }).getByRole('radio').first()).toBeDisabled();
  await page.goto('/admin/olcme-degerlendirme/1?stage=katilim');
  await expect(page.getByRole('button', { name: /Öğrenci ekle/i })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Geldi', exact: true }).first()).toBeDisabled();
  await page.goto('/admin/olcme-degerlendirme/1?stage=sonuc');
  await expect(page.getByRole('button', { name: /Optik dosyayı sürükleyin/i })).toBeDisabled();

  // 6. ONR-04: /yeni sayfasında window.confirm yerine ortak UnsavedChangesModal
  let nativeDialogSeen = false;
  page.on('dialog', () => { nativeDialogSeen = true; });
  await page.goto('/admin/olcme-degerlendirme/yeni');
  await page.getByPlaceholder('Örn: TYT Deneme 1').fill('Taslak Sınav');
  await page.getByRole('button', { name: 'Sınav Listesi' }).click();
  await expect(page.getByRole('button', { name: 'Kaydetmeden Ayrıl' })).toBeVisible();
  expect(nativeDialogSeen).toBe(false);
});
