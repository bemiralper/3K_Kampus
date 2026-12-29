import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function mondayOfWeekStr() {
  const d = new Date();
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

function addDaysStr(iso: string, days: number) {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dd}`;
}

const today = todayStr();
const mon = mondayOfWeekStr();
const tue = addDaysStr(mon, 1);
const wed = addDaysStr(mon, 2);
const pastDate = addDaysStr(mon, -2);

const basePrograms = [
  {
    id: 101,
    kurum: 1,
    sube: 1,
    egitim_yili: 1,
    term: null,
    ogrenci: 222,
    ogrenci_ad: 'Ece Naz Şen',
    ogrenci_sinif_ad: '12-A',
    ogrenci_egitim_paketi: 1,
    premium_paket: null,
    premium_paket_ad: null,
    ozel_ders_paket: 10,
    ozel_ders_paket_ad: 'TYT Matematik',
    baslangic_tarihi: '2026-08-25',
    bitis_tarihi: null,
    zaman_baslangic: '09:00',
    zaman_sure_dk: 50,
    zaman_ara_dk: 10,
    zaman_ders_adet: 9,
    durum: 'AKTIF',
    durum_display: 'Aktif',
    notlar: 'Hafta içi 16:00 sonrası uygun.',
    slot_count: 2,
    islenen_ders: 23,
    islenen_dakika: 1150,
    hedef_dakika_toplam: 1800,
    guncel_slot_dersleri: { '1': 2 },
    paket_dersleri: [{ id: 1, ad: 'Matematik-1', kisa_ad: 'Matematik', haftalik_adet: 2, varsayilan_sure_dk: 50 }],
  },
  {
    id: 102,
    kurum: 1,
    sube: 1,
    egitim_yili: 1,
    term: null,
    ogrenci: 222,
    ogrenci_ad: 'Ece Naz Şen',
    ogrenci_sinif_ad: '12-A',
    ogrenci_egitim_paketi: 2,
    premium_paket: null,
    premium_paket_ad: null,
    ozel_ders_paket: 11,
    ozel_ders_paket_ad: 'AYT Matematik',
    baslangic_tarihi: '2026-08-25',
    bitis_tarihi: null,
    zaman_baslangic: '09:00',
    zaman_sure_dk: 50,
    zaman_ara_dk: 10,
    zaman_ders_adet: 9,
    durum: 'AKTIF',
    durum_display: 'Aktif',
    notlar: '',
    slot_count: 0,
    islenen_ders: 21,
    islenen_dakika: 1050,
    hedef_dakika_toplam: 1800,
    guncel_slot_dersleri: {},
    paket_dersleri: [{ id: 2, ad: 'Matematik-2', kisa_ad: 'AYT Mat', haftalik_adet: 1, varsayilan_sure_dk: 50 }],
  },
  {
    id: 103,
    kurum: 1,
    sube: 1,
    egitim_yili: 1,
    term: null,
    ogrenci: 222,
    ogrenci_ad: 'Ece Naz Şen',
    ogrenci_sinif_ad: '12-A',
    ogrenci_egitim_paketi: 3,
    premium_paket: null,
    premium_paket_ad: null,
    ozel_ders_paket: 12,
    ozel_ders_paket_ad: 'Fizik',
    baslangic_tarihi: '2026-08-25',
    bitis_tarihi: null,
    zaman_baslangic: '09:00',
    zaman_sure_dk: 50,
    zaman_ara_dk: 10,
    zaman_ders_adet: 9,
    durum: 'AKTIF',
    durum_display: 'Aktif',
    notlar: '',
    slot_count: 1,
    islenen_ders: 25,
    islenen_dakika: 1250,
    hedef_dakika_toplam: 1800,
    guncel_slot_dersleri: { '3': 1 },
    paket_dersleri: [{ id: 3, ad: 'Fizik-1', kisa_ad: 'Fizik', haftalik_adet: 1, varsayilan_sure_dk: 50 }],
  },
];

const baseSlots: Record<number, Array<Record<string, unknown>>> = {
  101: [
    {
      id: 501,
      program: 101,
      gun: 1,
      baslangic: '16:00',
      bitis: '16:50',
      sure_dk: 50,
      ders: 1,
      ders_ad: 'Matematik-1',
      ders_kisa_ad: 'Matematik',
      ogretmen: 11,
      ogretmen_ad: 'Oğuz Hoca',
      oda: null,
      oda_ad: 'Derslik 2',
      aktif: true,
      baslangic_tarihi: null,
      bitis_tarihi: null,
      hedef_dakika: null,
    },
    {
      id: 502,
      program: 101,
      gun: 3,
      baslangic: '15:00',
      bitis: '15:50',
      sure_dk: 50,
      ders: 1,
      ders_ad: 'Matematik-1',
      ders_kisa_ad: 'Matematik',
      ogretmen: 11,
      ogretmen_ad: 'Oğuz Hoca',
      oda: null,
      oda_ad: null,
      aktif: true,
      baslangic_tarihi: null,
      bitis_tarihi: null,
      hedef_dakika: null,
    },
  ],
  102: [],
  103: [
    {
      id: 503,
      program: 103,
      gun: 2,
      baslangic: '14:00',
      bitis: '14:50',
      sure_dk: 50,
      ders: 3,
      ders_ad: 'Fizik-1',
      ders_kisa_ad: 'Fizik',
      ogretmen: 12,
      ogretmen_ad: 'Ayşe Yılmaz',
      oda: null,
      oda_ad: 'Lab 1',
      aktif: true,
      baslangic_tarihi: null,
      bitis_tarihi: null,
      hedef_dakika: 1500,
    },
  ],
};

type MockOturum = { id: number; session_date: string; [key: string]: unknown };

function makeInitialOturumlar(): MockOturum[] {
  return [
    {
      id: 901,
      program: 102,
      source_slot: null,
      session_date: today,
      start_time: '16:00',
      end_time: '16:50',
      sure_dk: 50,
      ogrenci: 222,
      ogrenci_ad: 'Ece Naz Şen',
      ders: 2,
      ders_ad: 'Matematik-2',
      ders_kisa_ad: 'AYT Mat',
      ogretmen: 11,
      ogretmen_ad: 'Oğuz Hoca',
      oda: null,
      oda_ad: 'Birebir 3',
      oturum_turu: 'OZEL',
      oturum_turu_display: 'Özel Ders',
      durum: 'PLANLANDI',
      durum_display: 'Planlandı',
      telafi_durumu: 'GEREKMIYOR',
      telafi_durumu_display: 'Telafi Gerekmiyor',
      sebep_kodu: '',
      sebep_aciklama: '',
      sebep_display: '',
      replaces_oturum: null,
      notes: '',
      has_hakedis: false,
    },
    {
      id: 902,
      program: 101,
      source_slot: 501,
      session_date: pastDate,
      start_time: '16:00',
      end_time: '16:50',
      sure_dk: 50,
      ogrenci: 222,
      ogrenci_ad: 'Ece Naz Şen',
      ders: 1,
      ders_ad: 'Matematik-1',
      ders_kisa_ad: 'Matematik',
      ogretmen: 11,
      ogretmen_ad: 'Oğuz Hoca',
      oda: null,
      oda_ad: null,
      oturum_turu: 'OZEL',
      oturum_turu_display: 'Özel Ders',
      durum: 'PLANLANDI',
      durum_display: 'Planlandı',
      telafi_durumu: 'GEREKMIYOR',
      telafi_durumu_display: 'Telafi Gerekmiyor',
      sebep_kodu: '',
      sebep_aciklama: '',
      sebep_display: '',
      replaces_oturum: null,
      notes: 'Türev tekrar',
      has_hakedis: false,
    },
    {
      id: 903,
      program: 103,
      source_slot: 503,
      session_date: tue,
      start_time: '14:00',
      end_time: '14:50',
      sure_dk: 50,
      ogrenci: 222,
      ogrenci_ad: 'Ece Naz Şen',
      ders: 3,
      ders_ad: 'Fizik-1',
      ders_kisa_ad: 'Fizik',
      ogretmen: 12,
      ogretmen_ad: 'Ayşe Yılmaz',
      oda: null,
      oda_ad: 'Lab 1',
      oturum_turu: 'OZEL',
      oturum_turu_display: 'Özel Ders',
      durum: 'ISLENDI',
      durum_display: 'İşlendi',
      telafi_durumu: 'GEREKMIYOR',
      telafi_durumu_display: 'Telafi Gerekmiyor',
      sebep_kodu: '',
      sebep_aciklama: '',
      sebep_display: '',
      replaces_oturum: null,
      notes: '',
      has_hakedis: true,
      hakedis_durum: 'TASLAK',
    },
    {
      id: 904,
      program: 101,
      source_slot: 502,
      session_date: wed,
      start_time: '15:00',
      end_time: '15:50',
      sure_dk: 50,
      ogrenci: 222,
      ogrenci_ad: 'Ece Naz Şen',
      ders: 1,
      ders_ad: 'Matematik-1',
      ders_kisa_ad: 'Matematik',
      ogretmen: 11,
      ogretmen_ad: 'Oğuz Hoca',
      oda: null,
      oda_ad: null,
      oturum_turu: 'OZEL',
      oturum_turu_display: 'Özel Ders',
      durum: 'OGRENCI_GELMEDI',
      durum_display: 'Öğrenci Gelmedi',
      telafi_durumu: 'BEKLENIYOR',
      telafi_durumu_display: 'Telafi Bekleniyor',
      sebep_kodu: 'HASTALIK',
      sebep_aciklama: '',
      sebep_display: 'Hastalık',
      replaces_oturum: null,
      notes: '',
      has_hakedis: false,
    },
  ];
}

for (const width of [390, 820, 1280, 1440]) {
  test(`öğrenci özel ders sıfırdan arayüz: Program, Dersler, Ayarlar (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const oturumlar = makeInitialOturumlar();
    const programs = structuredClone(basePrograms);
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;

      if (pathname.includes('/auth/api/me')) {
        return route.fulfill({
          json: {
            authenticated: true,
            user: {
              id: 1,
              username: 'admin',
              is_staff: true,
              is_superuser: true,
              role_code: 'super_admin',
              portals: [{ code: 'admin' }],
              active_portal: 'admin',
            },
          },
        });
      }
      if (pathname.includes('/legacy/kurumlar')) {
        return route.fulfill({
          json: {
            success: true,
            data: {
              kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
              subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
              egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
            },
          },
        });
      }
      if (pathname.includes('/ogrenciler/api/') && pathname.includes('/notlar')) {
        return route.fulfill({
          json: {
            success: true,
            data: {
              notlar: [],
              kategoriler: [
                { code: 'genel', label: 'Genel' },
                { code: 'egitim', label: 'Eğitim' },
              ],
            },
          },
        });
      }
      if (pathname.endsWith('/ozel-ders/meta/')) {
        return route.fulfill({
          json: {
            success: true,
            data: {
              teachers: [
                { id: 11, name: 'Oğuz Hoca', brans_ad: 'Matematik', ders_ids: [1, 2] },
                { id: 12, name: 'Ayşe Yılmaz', brans_ad: 'Fizik', ders_ids: [3] },
                { id: 13, name: 'Mehmet İdari', brans_ad: '', ders_ids: [] },
              ],
              dersler: [
                { id: 1, ad: 'Matematik-1', kod: 'MAT1', kisa_ad: 'Matematik' },
                { id: 2, ad: 'Matematik-2', kod: 'MAT2', kisa_ad: 'AYT Mat' },
                { id: 3, ad: 'Fizik-1', kod: 'FIZ1', kisa_ad: 'Fizik' },
              ],
            },
          },
        });
      }
      if (pathname.endsWith('/ozel-ders/programlar/')) {
        return route.fulfill({ json: { success: true, data: programs } });
      }
      const progDetail = pathname.match(/\/ozel-ders\/programlar\/(\d+)\/$/);
      if (progDetail && req.method() === 'PUT') {
        const pid = Number(progDetail[1]);
        const body = req.postDataJSON();
        const target = programs.find((p) => p.id === pid);
        if (target) Object.assign(target, body);
        return route.fulfill({ json: { success: true, data: target } });
      }
      const slotMatch = pathname.match(/\/ozel-ders\/programlar\/(\d+)\/slots\/$/);
      if (slotMatch) {
        const pid = Number(slotMatch[1]);
        return route.fulfill({ json: { success: true, data: baseSlots[pid] || [] } });
      }
      if (pathname.endsWith('/ozel-ders/ogrenci/222/ozet-donem/')) {
        return route.fulfill({
          json: {
            success: true,
            data: {
              ogrenci_id: 222,
              ogrenci_ad: 'Ece Naz Şen',
              sinif_ad: '12-A',
              donem: { baslangic: '2026-08-25', bitis: '2026-12-31' },
              program_ids: [101, 102, 103],
              ozet: {
                planlanan_ders: 100,
                islenen_ders: 69,
                kalan_ders: 31,
                telafi_ders: 0,
                ek_ders: 0,
                iptal_ders: 1,
                tatil_gun_sayisi: 3,
                tatilden_dusulen_ders: 2,
              },
              dersler: [
                {
                  ders_id: 3,
                  ders_ad: 'Fizik-1',
                  ders_kisa_ad: 'Fizik',
                  planlanan_ders: 36,
                  islenen_ders: 25,
                  kalan_ders: 11,
                  telafi_ders: 0,
                  ek_ders: 0,
                  iptal_ders: 0,
                  hedef_dakika: 1500,
                  kullanilan_dakika: 1000,
                  kalan_dakika: 500,
                },
                {
                  ders_id: 1,
                  ders_ad: 'Matematik-1',
                  ders_kisa_ad: 'Matematik',
                  planlanan_ders: 30,
                  islenen_ders: 23,
                  kalan_ders: 7,
                  telafi_ders: 0,
                  ek_ders: 0,
                  iptal_ders: 1,
                  hedef_dakika: null,
                  kullanilan_dakika: 0,
                  kalan_dakika: null,
                },
                {
                  ders_id: 2,
                  ders_ad: 'Matematik-2',
                  ders_kisa_ad: 'AYT Mat',
                  planlanan_ders: 34,
                  islenen_ders: 21,
                  kalan_ders: 13,
                  telafi_ders: 0,
                  ek_ders: 0,
                  iptal_ders: 0,
                  hedef_dakika: null,
                  kullanilan_dakika: 0,
                  kalan_dakika: null,
                },
              ],
              tatiller: [
                { date: '2026-10-29', title: 'Cumhuriyet Bayramı', holiday_key: '29ekim', source: 'resmi', ozel_ders_aktif: false },
              ],
              tatil_carpmalari: [
                {
                  slot_id: 501,
                  ders_id: 1,
                  ders_ad: 'Matematik-1',
                  tarih: '2026-10-29',
                  tarih_label: '29.10.2026',
                  saat: '16:00–16:50',
                  ogretmen_ad: 'Oğuz Hoca',
                  tatil_baslik: 'Cumhuriyet Bayramı',
                  holiday_key: '29ekim',
                  tatil_source: 'resmi',
                  tatil_mode: 'tatil',
                  oturum_id: null,
                  can_toggle_tatil: true,
                },
              ],
              paketler: [
                { id: 101, ad: 'TYT Matematik' },
                { id: 102, ad: 'AYT Matematik' },
                { id: 103, ad: 'Fizik' },
              ],
              paket: { program_sayisi: 3 },
              zaman: { baslangic: '09:00', sure_dk: 50, ara_dk: 10, ders_adet: 9 },
            },
          },
        });
      }
      if (pathname.endsWith('/ozel-ders/oturumlar/toplu-durum/')) {
        const body = req.postDataJSON();
        const updated = [];
        for (const id of body.ids as number[]) {
          const item = oturumlar.find((o) => o.id === id);
          if (item) {
            item.durum = body.durum;
            item.durum_display = 'İşlendi';
            updated.push(item);
          }
        }
        return route.fulfill({
          json: { success: true, data: { updated_count: updated.length, sessions: updated } },
        });
      }
      if (pathname.endsWith('/ozel-ders/oturumlar/') && req.method() === 'POST') {
        const body = req.postDataJSON();
        const created = {
          id: 999,
          program: body.program_id || 101,
          source_slot: null,
          session_date: body.session_date,
          start_time: body.start_time,
          end_time: body.end_time,
          sure_dk: 50,
          ogrenci: 222,
          ogrenci_ad: 'Ece Naz Şen',
          ders: body.ders_id,
          ders_ad: 'Matematik-2',
          ders_kisa_ad: 'AYT Mat',
          ogretmen: body.ogretmen_id,
          ogretmen_ad: 'Oğuz Hoca',
          oda: null,
          oda_ad: null,
          oturum_turu: body.oturum_turu || 'EK',
          oturum_turu_display: 'Ek Ders',
          durum: 'PLANLANDI',
          durum_display: 'Planlandı',
          telafi_durumu: 'GEREKMIYOR',
          telafi_durumu_display: 'Telafi Gerekmiyor',
          sebep_kodu: '',
          sebep_aciklama: '',
          sebep_display: '',
          replaces_oturum: null,
          notes: body.notes || '',
          has_hakedis: false,
        };
        oturumlar.unshift(created);
        return route.fulfill({ status: 201, json: { success: true, data: created, warnings: [] } });
      }
      const durumMatch = pathname.match(/\/ozel-ders\/oturumlar\/(\d+)\/durum\/$/);
      if (durumMatch && req.method() === 'POST') {
        const oid = Number(durumMatch[1]);
        const body = req.postDataJSON();
        const item = oturumlar.find((o) => o.id === oid);
        if (item) {
          if (body.durum) item.durum = body.durum;
          if (body.notes !== undefined) item.notes = body.notes;
          item.durum_display =
            body.durum === 'ISLENDI'
              ? 'İşlendi'
              : body.durum === 'IPTAL'
                ? 'İptal'
                : 'Planlandı';
        }
        return route.fulfill({ json: { success: true, data: item } });
      }
      if (pathname.endsWith('/ozel-ders/ogretmen-doluluk/')) {
        return route.fulfill({
          json: {
            success: true,
            data: [{ start_time: '14:00', end_time: '14:50', kind: 'ozel' }],
          },
        });
      }
      const teacherChange = pathname.match(/\/ozel-ders\/oturumlar\/(\d+)\/ogretmen\/$/);
      if (teacherChange) {
        const oid = Number(teacherChange[1]);
        const body = req.postDataJSON();
        const item = oturumlar.find((o) => o.id === oid);
        if (item) {
          item.ogretmen = body.ogretmen_id;
          item.ogretmen_ad = body.ogretmen_id === 12 ? 'Ayşe Yılmaz' : 'Oğuz Hoca';
        }
        return route.fulfill({ json: { success: true, data: item, warnings: [] } });
      }
      if (pathname.endsWith('/ozel-ders/oturumlar/')) {
        const s = url.searchParams.get('start_date') || '';
        const e = url.searchParams.get('end_date') || '';
        const filtered = oturumlar.filter(
          (o) => (!s || o.session_date >= s) && (!e || o.session_date <= e),
        );
        return route.fulfill({ json: { success: true, data: filtered } });
      }
      return route.fulfill({ json: { success: true, data: [] } });
    });

    await page.goto('/akademik-planlama/ozel-ders-yonetimi/ogrenci-ozel-ders?ogrenci_id=222');
    await expect(page.getByRole('heading', { name: 'Ece Naz Şen' })).toBeVisible({ timeout: 20_000 });

    // Program sekmesi: yan şablon/kota paneli ve eksik ders butonu görünür
    const programTab = page.getByRole('tab', { name: /Program/ });
    await expect(programTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Haftalık Şablon' })).toBeVisible();
    await expect(page.getByText('1 eksik')).toBeVisible();

    const shotDir = process.env.E2E_SHOT_DIR;
    if (width >= 1280) {
      // Modern 7 sütunlu Haftalık Pano + sağ ray yan yana (1280px Safari dahil)
      await expect(page.locator('.od-board-shell')).toBeVisible();
      await expect(page.locator('.od-board-shell .od-board-card').first()).toBeVisible();
      const calBox = await page.locator('.od-prog-calendar-col').boundingBox();
      const railBox = await page.locator('.od-prog-rail').boundingBox();
      expect(calBox).toBeTruthy();
      expect(railBox).toBeTruthy();
      expect(railBox!.x).toBeGreaterThanOrEqual(calBox!.x + calBox!.width);

      // Pano -> Matris -> Pano görünüm geçişi
      await page.getByRole('button', { name: 'Matris' }).click();
      await expect(page.locator('.od-week-cal-shell')).toBeVisible();
      await page.getByRole('button', { name: 'Pano' }).click();
      await expect(page.locator('.od-board-shell')).toBeVisible();

      if (shotDir && width === 1440) {
        fs.mkdirSync(shotDir, { recursive: true });
        await page.screenshot({ path: path.join(shotDir, 'program-light.png'), fullPage: false });
      }

      // Modern Floating Glass Oturum Çekmecesi (Pano kartına tıklayarak)
      await page
        .locator('.od-board-shell .od-board-card', { hasText: 'Matematik-2' })
        .first()
        .click();
      const drawerDialog = page.getByRole('dialog');
      await expect(drawerDialog).toBeVisible();
      await expect(drawerDialog.getByText('Yoklama & Durum')).toBeVisible();
      await expect(drawerDialog.getByText('Öğretmen & Derslik')).toBeVisible();
      await expect(drawerDialog.getByText('Birebir 3')).toBeVisible();
      await expect(drawerDialog.getByText('İç Not & Sebep')).toBeVisible();
      await expect(drawerDialog.getByText('Veli WhatsApp Bildirimleri')).toBeVisible();
      // Mükerrer Planlandı rozeti yok (has_hakedis: false iken Hakediş: Planlandı gizli)
      await expect(drawerDialog.locator('.od-drw-badges').getByText('Planlandı')).toHaveCount(1);

      // İç not kaydı
      await drawerDialog.getByLabel('Oturum iç notu').fill('İntegral test ödevi verildi');
      await drawerDialog.getByRole('button', { name: 'Notu Kaydet' }).click();
      await expect(drawerDialog.getByRole('button', { name: 'Notu Kaydet' })).toBeHidden();

      if (shotDir && width === 1440) {
        await page.screenshot({ path: path.join(shotDir, 'drawer-light.png'), fullPage: false });
        await page.evaluate(() => {
          document.documentElement.setAttribute('data-admin-theme', 'dark');
        });
        await page.waitForTimeout(260);
        await page.screenshot({ path: path.join(shotDir, 'drawer-dark.png'), fullPage: false });
        await page.evaluate(() => {
          document.documentElement.removeAttribute('data-admin-theme');
        });
        await page.waitForTimeout(260);
      }
      await page.keyboard.press('Escape');
      await expect(drawerDialog).toBeHidden();

      // Şablona bağlı oturumda çekmece içi Bu Ders | Haftalık Şablon geçişi
      const templateLinkedCard = page
        .locator('.od-board-shell .od-board-card')
        .filter({ hasText: /Fizik-1|Matematik-1/ })
        .first();
      await templateLinkedCard.click();
      await expect(drawerDialog).toBeVisible();
      const tmplSwitch = drawerDialog.getByRole('button', { name: /Haftalık Şablon/ });
      await expect(tmplSwitch).toBeVisible();
      await tmplSwitch.click();
      await expect(drawerDialog.getByRole('button', { name: 'Şablonu Kaydet' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(drawerDialog).toBeHidden();
    }
    if (shotDir && width === 390) {
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, 'mobile-program.png'), fullPage: false });
    }

    // Dual-mode Ders Ekle drawer (Şablon / Ek Ders geçişi + derse göre branş öğretmen filtresi)
    await page.getByRole('button', { name: 'Ders Ekle', exact: true }).click();
    const createDialog = page.getByRole('dialog');
    await expect(createDialog).toBeVisible();
    await expect(createDialog.getByText(/Branştan 1 kişi/)).toBeVisible();
    await createDialog.getByRole('button', { name: 'Öğretmen' }).click();
    await expect(page.getByRole('option', { name: 'Ayşe Yılmaz' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'Oğuz Hoca' })).toHaveCount(0);
    await expect(page.getByRole('option', { name: 'Mehmet İdari' })).toHaveCount(0);
    await createDialog.getByRole('button', { name: 'Öğretmen' }).click();
    await createDialog.getByRole('button', { name: 'Tüm personeli göster' }).click();
    await expect(createDialog.getByText('Tüm personel (3)')).toBeVisible();

    await expect(createDialog.getByRole('button', { name: 'Tek Seferlik Ek Ders' })).toBeVisible();
    await createDialog.getByRole('button', { name: 'Tek Seferlik Ek Ders' }).click();
    await expect(createDialog.getByLabel('Ek ders tarihi')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Klavye ok tuşu ile sekmeler arası geçiş (Program -> Dersler)
    await programTab.focus();
    await page.keyboard.press('ArrowRight');
    const derslerTab = page.getByRole('tab', { name: /Dersler/ });
    await expect(derslerTab).toHaveAttribute('aria-selected', 'true');

    // Dersler sekmesi: Ders bazlı kota kartları, ay gruplu modern akış listesi, hızlı filtre ve toplu onay
    await expect(page.getByText('25/36 ders')).toBeVisible();
    await expect(page.locator('.od-feed-group').first()).toBeVisible();
    if (shotDir && width === 1440) {
      await page.screenshot({ path: path.join(shotDir, 'dersler-light.png'), fullPage: false });
      await page.evaluate(() => document.documentElement.setAttribute('data-admin-theme', 'dark'));
      await page.waitForTimeout(240);
      await page.screenshot({ path: path.join(shotDir, 'dersler-dark.png'), fullPage: false });
      await page.evaluate(() => document.documentElement.removeAttribute('data-admin-theme'));
      await page.waitForTimeout(240);
    }
    if (shotDir && width === 390) {
      await page.screenshot({ path: path.join(shotDir, 'mobile-dersler.png'), fullPage: false });
    }

    // Satır detay çekmecesi ve öğretmen değiştirme
    await page.locator('.od-ledger-row', { hasText: 'Matematik-2' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText('Öğretmen & Derslik')).toBeVisible();
    await expect(page.getByText('Bu oturum için öğretmen değiştirilebilir')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();

    // Toplu onay (geçmiş planlı ders)
    await page.getByRole('button', { name: /Bekleyenleri İşlendi Yap/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Dersi İşlendi Yap/ }).click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Ayarlar sekmesi: Sol menülü konsol (Paketler & Dönem, Takvim & Görünüm, Tatil, Notlar, Programı Kapat)
    const ayarlarTab = page.getByRole('tab', { name: /Ayarlar/ });
    await ayarlarTab.click();
    await expect(ayarlarTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Program Dönemi' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Aktif Paketler & Ders Hedefleri' })).toBeVisible();
    if (shotDir && width === 1440) {
      await page.screenshot({ path: path.join(shotDir, 'ayarlar-light.png'), fullPage: false });
    }

    await page.getByRole('button', { name: 'Takvim & Görünüm' }).click();
    await expect(page.getByRole('heading', { name: 'Takvim Saat Izgarası' })).toBeVisible();
    await expect(page.getByText(/Oluşan Satır Önizlemesi/)).toBeVisible();
    if (shotDir && width === 1440) {
      await page.evaluate(() => {
        document.documentElement.setAttribute('data-admin-theme', 'dark');
      });
      await page.waitForTimeout(260);
      await page.screenshot({ path: path.join(shotDir, 'ayarlar-dark.png'), fullPage: false });
      await page.evaluate(() => {
        document.documentElement.removeAttribute('data-admin-theme');
      });
      await page.waitForTimeout(260);
    }

    await page.getByRole('button', { name: /Tatil İstisnaları/ }).click();
    await expect(page.getByText('Cumhuriyet Bayramı').first()).toBeVisible();

    await page.getByRole('button', { name: 'Notlar', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Özel Ders Program Notu' })).toBeVisible();

    // Sıfır yatay taşma ve sıfır konsol hatası
    const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(scrollW).toBeLessThanOrEqual(width);
    expect(consoleErrors).toEqual([]);
  });
}

test('öğrenci planları tablosu sarı yıkamasız temiz durum rozetleri (1440px)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const planRows = [
    {
      ...basePrograms[0],
      id: 201,
      ogrenci: 301,
      ogrenci_ad: 'Ali Veli',
      ogrenci_sinif_ad: 'Mezun',
      paket_dersleri: [
        { id: 1, ad: 'Matematik-1', kisa_ad: 'Mat-1', haftalik_adet: 1 },
        { id: 4, ad: 'Türkçe', kisa_ad: 'Türkçe', haftalik_adet: 1 },
      ],
      slot_count: 0,
      slot_ozeti: [],
      guncel_slot_dersleri: {},
      ogretmenler: [],
      islenen_ders: 0,
      islenen_dakika: 0,
      hedef_dakika_toplam: 0,
    },
    {
      ...basePrograms[0],
      id: 202,
      ogrenci: 302,
      ogrenci_ad: 'Yusuf Talha Yaşar',
      ogrenci_sinif_ad: 'M_EA/LOCA 4',
      paket_dersleri: [
        { id: 1, ad: 'Matematik-1', kisa_ad: 'Mat-1', haftalik_adet: 1 },
        { id: 4, ad: 'Türkçe', kisa_ad: 'Türkçe', haftalik_adet: 1 },
      ],
      slot_count: 2,
      slot_ozeti: [
        { id: 11, gun: 2, baslangic: '18:00', bitis: '18:50', ders_id: 1, ders_ad: 'Matematik-1', ogretmen_id: 21, ogretmen_ad: 'Seda Kaya' },
        { id: 12, gun: 6, baslangic: '18:00', bitis: '18:50', ders_id: 1, ders_ad: 'Matematik-1', ogretmen_id: 21, ogretmen_ad: 'Seda Kaya' },
      ],
      guncel_slot_dersleri: { '1': 2 },
      ogretmenler: [{ id: 21, ad: 'Seda Kaya' }],
      islenen_ders: 4,
      islenen_dakika: 200,
      hedef_dakika_toplam: 0,
    },
    {
      ...basePrograms[0],
      id: 203,
      ogrenci: 303,
      ogrenci_ad: 'Ahmet Enes Yıldız',
      ogrenci_sinif_ad: '12-A',
      paket_dersleri: [{ id: 3, ad: 'Fizik-1', kisa_ad: 'Fizik-1', haftalik_adet: 1 }],
      slot_count: 1,
      slot_ozeti: [
        { id: 13, gun: 1, baslangic: '19:00', bitis: '19:50', ders_id: 3, ders_ad: 'Fizik-1', ogretmen_id: 11, ogretmen_ad: 'Oğuz Hoca' },
      ],
      guncel_slot_dersleri: { '3': 1 },
      ogretmenler: [{ id: 11, ad: 'Oğuz Hoca' }],
      islenen_ders: 9,
      islenen_dakika: 450,
      hedef_dakika_toplam: 450,
    },
  ];

  await page.route('**/api/**', async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: { id: 1, username: 'admin', is_staff: true, is_superuser: true, role_code: 'super_admin', portals: [{ code: 'admin' }], active_portal: 'admin' },
        },
      });
    }
    if (pathname.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (pathname.endsWith('/ozel-ders/meta/')) {
      return route.fulfill({ json: { success: true, data: { teachers: [], dersler: [] } } });
    }
    if (pathname.endsWith('/ozel-ders/programlar/')) {
      return route.fulfill({ json: { success: true, data: planRows } });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/akademik-planlama/ozel-ders-yonetimi/ogrenci-programlari');
  await expect(page.getByText('Ali Veli')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.op-status-pill.is-pending', { hasText: 'Atama bekliyor' })).toBeVisible();
  await expect(page.locator('.op-status-pill.is-partial', { hasText: '1 ders eksik' })).toBeVisible();

  const rowBg = await page.locator('.op-row.is-gap').first().evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(rowBg).toBe('rgba(0, 0, 0, 0)');

  const shotDir = process.env.E2E_SHOT_DIR;
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, 'planlar-light.png'), fullPage: false });
    await page.evaluate(() => document.documentElement.setAttribute('data-admin-theme', 'dark'));
    await page.waitForTimeout(240);
    await page.screenshot({ path: path.join(shotDir, 'planlar-dark.png'), fullPage: false });
    await page.evaluate(() => document.documentElement.removeAttribute('data-admin-theme'));
  }
});
