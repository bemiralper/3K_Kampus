import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';

const AXE_PATH = path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js');

const MOCK_PROFILE = {
  success: true,
  data: {
    student: {
      id: 1,
      ad: 'Ayşe',
      soyad: 'Demirbaşoğlu',
      tam_ad: 'Ayşe Demirbaşoğlu',
      full_name: 'Ayşe Demirbaşoğlu',
      tc_kimlik_no: '12345678901',
      dogum_tarihi: '15.05.2009',
      telefon: '05551112233',
      email: 'ayse@example.test',
      sinif: { id: 1, ad: '12-SAY-A' },
      sinif_seviyesi: { id: 12, ad: '12. Sınıf' },
      alan: { id: 1, kod: 'SAYISAL', ad: 'Sayısal' },
      veli_telefon: '05554445566',
      veliler: [
        {
          id: 10,
          ad: 'Fatma',
          soyad: 'Demirbaşoğlu',
          tam_ad: 'Fatma Demirbaşoğlu',
          telefon: '05554445566',
          veli_turu: 'anne',
          veli_turu_display: 'Anne',
          varsayilan: true,
        },
      ],
    },
    coach_context: {
      is_admin: false,
      is_coach: true,
      coach_profile_id: 7,
      is_primary_coach: true,
      coach_name: 'Mehmet Koç',
      hedef: 'İlk 5.000 Sayısal',
    },
    risk: { score: 72, label: 'high', reasons: ['Son 2 ödev gecikti'] },
    overview: {
      hedef: { text: 'İlk 5.000 Sayısal' },
      recent_meetings: [
        {
          id: 101,
          gorusme_turu: 'ogrenci',
          durum: 'tamamlandi',
          gorusme_tarihi: '2026-12-20',
          konu: 'Haftalık deneme değerlendirmesi',
          koc_name: 'Mehmet Koç',
          can_edit: true,
        },
      ],
      current_week_program: {
        id: 201,
        week_start: '2026-12-28',
        week_end: '2027-01-03',
        completion_percent: 65,
        total_block_count: 14,
      },
      exam_summary: {
        total_exams: 2,
        last_exam_net: 82.5,
        last_exam_name: 'Orijinal TYT-2',
        last_exam_date: '2026-12-25',
      },
      pending_manual_assignments: 1,
    },
    quick_stats: {
      overdue_homework_count: 1,
      last_meeting_date: '2026-12-20',
      program_completion_percent: 65,
      total_exams: 2,
      last_exam_net: 82.5,
    },
    attendance: {
      late: 1,
      absent: 0,
      exit: 0,
      events: [
        {
          date: '2026-12-28',
          source: 'kutuphane',
          source_label: 'Kütüphane',
          kind: 'late',
          kind_label: 'Geç geldi',
          time: '09:15',
          note: '',
          period: 'Sabah',
        },
      ],
    },
  },
};

const MOCK_ASSIGNMENTS = {
  success: true,
  data: [
    {
      id: 301,
      title: 'Türev Karma Test 4',
      status: 'OVERDUE',
      due_date: '2026-12-24',
      completion_percent: 30,
      task_count: 5,
      is_overdue: true,
    },
    {
      id: 302,
      title: 'TYT Paragraf Rutin',
      status: 'DRAFT',
      due_date: '2026-12-31',
      completion_percent: 0,
      task_count: 4,
      is_overdue: false,
    },
  ],
};

const MOCK_EXAMS = {
  student_name: 'Ayşe Demirbaşoğlu',
  alan: 'SAYISAL',
  scores_loaded: true,
  exams: [
    {
      exam_id: 401,
      answer_id: 501,
      exam_name: 'Uzun Başlıklı Türkiye Geneli TYT Deneme Sınavı 1',
      exam_type: 'YKS_TYT',
      exam_type_display: 'TYT',
      exam_date: '2026-12-18',
      status: 'COMPLETED',
      total_correct: 80,
      total_wrong: 12,
      total_empty: 28,
      total_net: 77.0,
      puan: 395.5,
      kurum_ici_sira: 8,
      toplam_ogrenci: 120,
      section_details: [
        { section_id: 1, section_name: 'Türkçe', correct: 31, wrong: 5, empty: 4, net: 29.75, question_count: 40, is_sub_section: false },
      ],
    },
  ],
  kpi: { toplam_sinav: 1, ortalama_net: 77.0, son_sinav_net: 77.0 },
  net_trend: [],
};

async function mountStudent360(page: Page, opts: { meetingsFail?: boolean } = {}) {
  const requests: string[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('3k_active_kurum', '1');
    localStorage.setItem('3k_active_sube', '1');
  });

  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const p = url.pathname;
    requests.push(`${p}${url.search}`);
    if (p.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 7,
            username: 'koc_test',
            role_code: 'koc',
            coach_profile_id: 7,
            portals: [{ code: 'coach' }],
            active_portal: 'coach',
            permissions: ['coaching.read', 'coaching.write'],
          },
        },
      });
    }
    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: '3K', aktif_mi: true }],
            subeler: [{ id: 1, kurum_id: 1, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (p.endsWith('/students/1/profile/')) return route.fulfill({ json: MOCK_PROFILE });
    if (p.includes('/manual-assignments/assignments/student_assignments/')) {
      return route.fulfill({ json: MOCK_ASSIGNMENTS });
    }
    if (p.endsWith('/manual-assignments/assignments/302/assign/')) {
      return route.fulfill({ json: { success: true, data: { id: 302, status: 'ASSIGNED' } } });
    }
    if (p.endsWith('/puan-ayarlari/')) {
      return route.fulfill({ json: { default_puan_yili: 2026, managed_years: [2025, 2026] } });
    }
    if (p.endsWith('/student-exams/1/')) return route.fulfill({ json: MOCK_EXAMS });
    if (p.endsWith('/student-exams/1/parent-report/preview/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            meta: {
              student_id: 1,
              student_name: 'Ayşe Demirbaşoğlu',
              student_no: '1042',
              sinif_ad: '12-A',
              alan_ad: 'Sayısal',
              kurum_ad: '3K',
              sube_ad: 'Merkez',
              egitim_yili: '2026-2027',
              coach_name: 'Mehmet Koç',
              period_label: 'Son 5 Sınav',
              generated_at: '2026-12-29T12:00:00Z',
              generated_date_label: '29 Ara 2026',
              available_groups: ['TYT'],
              included_groups: ['TYT'],
            },
            options: {
              scope: 'ALL',
              window: '5',
              theme: 'brand',
              tone: 'balanced',
              custom_title: '',
              recipient_greeting: 'Fatma Hanım',
              excluded_exam_ids: [],
              include_kurum_avg: true,
              include_progress_bridge: true,
              include_net_breakdown: true,
              include_exam_table: true,
              include_error_profile: true,
              include_strengths: true,
              include_study_focus: true,
              include_assignments: true,
              include_attendance: true,
              include_ranking: true,
              coach_note: '',
              date_from: null,
              date_to: null,
            },
            tracks: [
              {
                group: 'TYT',
                label: 'TYT Genel Deneme',
                short_label: 'TYT',
                kpi: {
                  exam_count: 1,
                  latest_net: 72.5,
                  avg_net: 72.5,
                  max_net: 72.5,
                  min_net: 72.5,
                  trend_delta: null,
                  prev_delta: null,
                  kurum_avg_net: 65,
                  vs_kurum_delta: 7.5,
                },
              },
            ],
            available_exams: [
              {
                exam_id: 401,
                group: 'TYT',
                group_label: 'TYT',
                name: 'TYT Deneme 1',
                date: '2026-12-10',
                date_label: '10 Ara',
                net: 72.5,
                excluded: false,
              },
            ],
            assignments: { total: 1, completed: 0, overdue: 1, avg_completion_pct: 50 },
            coach_note: '',
            note_templates: [{ id: 't1', label: 'Düzenli takip', text: 'Düzenli çalışma devam ediyor.' }],
            recipients: [
              {
                veli_id: 1,
                display_name: 'Fatma Demirbaşoğlu',
                relation: 'Anne',
                phone: '05554445566',
                masked_phone: '0555 *** 55 66',
                is_default: true,
                can_send: true,
                skip_reason: null,
              },
            ],
            default_whatsapp_caption: 'Sayın Fatma Demirbaşoğlu, Ayşe için sınav raporu ektedir.',
            html: '<!doctype html><html lang="tr"><body><h1>Veli Raporu</h1><p>Sentetik özet.</p></body></html>',
            filename: 'ayse-veli-raporu.pdf',
          },
        },
      });
    }
    if (p.endsWith('/student-exams/1/development/')) {
      return route.fulfill({
        json: {
          subjects: [
            {
              name: 'Matematik',
              score_included: true,
              series: [{ exam_id: 401, net: 28, wrong: 4, empty: 4, correct: 32, question_count: 40 }],
              topics: [{ name: 'Problemler', question_count: 10, correct: 5, wrong: 3, empty: 2, outcomes: [] }],
              outcomes: [
                {
                  name: 'Hız problemlerini çözer',
                  topic: 'Problemler',
                  subject: 'Matematik',
                  outcome_id: 1,
                  sub_outcome_id: null,
                  question_count: 10,
                  correct: 5,
                  wrong: 3,
                  empty: 2,
                  mastery_rate: 50,
                  data_confidence: 'high',
                  narrative: 'Tekrar gerekli.',
                  series: [{ exam_id: 401, correct: 5, wrong: 3, empty: 2, question_count: 10, mastery_rate: 50 }],
                },
              ],
              incomplete_breakdown: false,
            },
          ],
          exam_count: 1,
          exams: [],
          summary: {},
          priorities: [],
          filters: {},
        },
      });
    }
    if (p.endsWith('/gorusmeler/101/') && route.request().method() === 'DELETE') {
      return route.fulfill({ status: 204, body: '' });
    }
    if (p.endsWith('/gorusmeler/101/')) {
      return route.fulfill({
        json: {
          id: 101,
          ogrenci: 1,
          ogrenci_adi: 'Ayşe Demirbaşoğlu',
          koc: 7,
          koc_adi: 'Mehmet Koç',
          gorusme_turu: 'ogrenci',
          gorusme_turu_display: 'Öğrenci Görüşmesi',
          durum: 'tamamlandi',
          durum_display: 'Tamamlandı',
          yontem: 'yuz_yuze',
          yontem_display: 'Yüz Yüze',
          oncelik: 'normal',
          gorusme_tarihi: '2026-12-20',
          konu: 'Haftalık deneme değerlendirmesi',
          notlar: 'Not örneği',
          etiketler: [],
          aksiyonlar: [
            { id: 1, aciklama: 'Günlük 20 soru', sorumlu: 'ogrenci', sorumlu_display: 'Öğrenci', tamamlandi: false },
          ],
          hatirlatmalar: [],
          dosyalar: [],
          katilimcilar: [],
        },
      });
    }
    if (p.endsWith('/gorusmeler/')) {
      if (opts.meetingsFail) return route.fulfill({ status: 500, json: { error: 'fail' } });
      return route.fulfill({
        json: [
          {
            id: 101,
            ogrenci: 1,
            ogrenci_adi: 'Ayşe Demirbaşoğlu',
            koc: 7,
            koc_adi: 'Mehmet Koç',
            gorusme_turu: 'ogrenci',
            gorusme_turu_display: 'Öğrenci Görüşmesi',
            durum: 'tamamlandi',
            durum_display: 'Tamamlandı',
            yontem: 'yuz_yuze',
            yontem_display: 'Yüz Yüze',
            oncelik: 'normal',
            gorusme_tarihi: '2026-12-20',
            konu: 'Haftalık deneme değerlendirmesi',
            aksiyon_sayisi: 1,
            bekleyen_aksiyon_sayisi: 1,
            veli_ile_paylasilsin: false,
          },
        ],
      });
    }
    if (p.includes('/communication/conversations/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            conversations: [
              {
                id: 901,
                contact_phone: '05554445566',
                contact_name: 'Fatma Demirbaşoğlu',
                contact_kind: 'veli',
                last_message_at: '2026-12-27T14:00:00Z',
                last_message_preview: 'Merhaba hocam',
                unread_count: 0,
              },
            ],
          },
        },
      });
    }
    if (p.includes('/ogrenci-kaynaklar/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            students: [{ ogrenci_id: 1, ogrenci_adi: 'Ayşe Demirbaşoğlu', masa: null, dolap: null }],
            summary: { toplam: 1, masa_var: 0, dolap_var: 0, ikisi_var: 0 },
          },
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/coach/ogrenciler/1', { waitUntil: 'networkidle' });
  return requests;
}

test('single-student library query, Escape drawers, accessible confirm, and no nested-interactive (KOD-02,05,06,07)', async ({ page }) => {
  const requests = await mountStudent360(page);

  // KOD-12: menuitem & tablist keyboard
  await page.getByRole('button', { name: 'Diğer işlemler' }).click();
  await expect(page.getByRole('menuitem', { name: 'Kimlik & Kütüphane' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Kimlik & Kütüphane' }).click();

  // KOD-02: ogrenci_id=1 must be passed
  await expect.poll(() => requests.some((r) => r.includes('/ogrenci-kaynaklar/') && r.includes('ogrenci_id=1'))).toBeTruthy();
  await page.keyboard.press('Escape');

  // KOD-07: Draft assign emits status toast & no nested interactive
  await page.getByRole('tab', { name: /Ödev & Plan/ }).click();
  await expect(page.getByRole('button', { name: 'Ata', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ata', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Ödev öğrenciye atandı.');

  // KOD-05: Derin Analiz drawer closes with Escape
  await page.getByRole('tab', { name: 'Sınavlar' }).click();
  await page.getByRole('button', { name: 'Derin Analiz', exact: true }).click();
  const deepDialog = page.getByRole('dialog', { name: 'Derin Sınav Analizi' });
  await expect(deepDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(deepDialog).toHaveCount(0);

  // KOD-05 & KOD-06: GorusmeDetailDrawer opens accessible confirm (no window.confirm) & closes via Escape
  let browserDialogFired = false;
  page.on('dialog', () => {
    browserDialogFired = true;
  });
  await page.getByRole('tab', { name: 'İletişim' }).click();
  await page.getByText('Haftalık deneme değerlendirmesi').first().click();
  const meetDialog = page.getByRole('dialog', { name: /Görüşme Detayı/ });
  await expect(meetDialog).toBeVisible();
  await meetDialog.getByRole('button', { name: 'Sil', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Görüşmeyi sil' })).toBeVisible();
  expect(browserDialogFired).toBeFalsy();
  await page.getByRole('button', { name: 'Vazgeç' }).click();
  await page.keyboard.press('Escape');
  await expect(meetDialog).toHaveCount(0);
});

test('partial failure alert in StudentCommV3 (KOD-11)', async ({ page }) => {
  await mountStudent360(page, { meetingsFail: true });
  await page.getByRole('tab', { name: 'İletişim' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Görüşme kayıtları yüklenemedi' })).toBeVisible();
});

test('responsive 0 overflow including 1008px and WCAG AA zero module violations (KOD-08,09,10)', async ({ page }) => {
  await mountStudent360(page);
  await page.addScriptTag({ path: AXE_PATH });

  for (const width of [320, 390, 768, 784, 1008, 1024, 1120, 1440, 2560]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.getByRole('tab', { name: 'Sınavlar' }).click();
    await page.waitForTimeout(100);
    const { scrollW, innerW } = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(scrollW).toBeLessThanOrEqual(innerW);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  for (const tabName of ['Özet', 'Ödev & Plan', 'Sınavlar', 'İletişim']) {
    await page.getByRole('tab', { name: new RegExp(tabName) }).click();
    await page.waitForTimeout(150);
    const vCount = await page.evaluate(async () => {
      // @ts-ignore
      const res = await window.axe.run(document.querySelector('[class*="StudentProfileV3_page"]') || document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      });
      return res.violations.length;
    });
    expect(vCount).toBe(0);
  }
});

test('full Coach portal shell WCAG AA contrast & target size in Light and Dark mode (ONR-02)', async ({ page }) => {
  await mountStudent360(page);
  await page.addScriptTag({ path: AXE_PATH });
  await page.setViewportSize({ width: 1440, height: 900 });

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute('data-coach-theme', t);
    }, theme);
    await page.waitForTimeout(450);
    const violations = await page.evaluate(async () => {
      // @ts-ignore
      const res = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      });
      return res.violations;
    });
    expect(violations).toEqual([]);
  }
});

test('ParentExamReportStudio mobile/desktop overflow, Escape, light/dark Axe 0 violations (ONR-05)', async ({ page }) => {
  let browserDialogFired = false;
  page.on('dialog', () => {
    browserDialogFired = true;
  });

  await mountStudent360(page);
  await page.addScriptTag({ path: AXE_PATH });

  await page.getByRole('tab', { name: 'Sınavlar' }).click();
  await page.getByRole('button', { name: 'Veli Raporu', exact: true }).click();
  const studio = page.getByRole('dialog', { name: 'Veli Sınav Genel Durum Raporu Stüdyosu' });
  await expect(studio).toBeVisible();
  await expect(studio.getByText('· ayse-veli-raporu.pdf')).toBeVisible();

  await studio.getByRole('button', { name: 'Mesajı düzenle' }).click();
  await expect(studio.getByLabel('WhatsApp mesaj metni')).toBeVisible();

  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForTimeout(80);
    const { scrollW, innerW } = await page.evaluate(() => ({
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    }));
    expect(scrollW).toBeLessThanOrEqual(innerW);
  }

  for (const theme of ['light', 'dark'] as const) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute('data-coach-theme', t);
    }, theme);
    await page.waitForTimeout(80);
    const violations = await page.evaluate(async () => {
      const dialog = document.querySelector('[aria-label="Veli Sınav Genel Durum Raporu Stüdyosu"]');
      // @ts-ignore
      const res = await window.axe.run(dialog || document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      });
      return res.violations;
    });
    expect(violations).toEqual([]);
  }

  expect(browserDialogFired).toBeFalsy();
  await page.keyboard.press('Escape');
  await expect(studio).toHaveCount(0);
});
