import { expect, test } from '@playwright/test';

const TODAY = new Date().toISOString().slice(0, 10);

test('read-only oturumlar sayfası ensure POST atmaz ve yazma butonları pasiftir (OZL2-04, OZL2-05)', async ({ page }) => {
  let ensureCalled = false;
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 2,
            username: 'readonly',
            is_staff: false,
            is_superuser: false,
            role_code: 'staff',
            permissions: ['ozel_ders.read'],
            portals: [{ code: 'admin' }],
            active_portal: 'admin',
          },
        },
      });
    }
    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (p.endsWith('/ozel-ders/meta/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            teachers: [{ id: 1, name: 'Ahmet Hoca', brans_ad: 'Mat', ders_ids: [1] }],
            dersler: [{ id: 1, ad: 'Matematik', kod: 'MAT', kisa_ad: 'Mat' }],
          },
        },
      });
    }
    if (p.endsWith('/ozel-ders/oturumlar/ensure/')) {
      ensureCalled = true;
      return route.fulfill({ status: 403, json: { success: false, error: 'Forbidden' } });
    }
    if (p.endsWith('/ozel-ders/oturumlar/')) {
      return route.fulfill({
        json: {
          success: true,
          data: [
            {
              id: 51,
              program: 10,
              source_slot: 1,
              session_date: TODAY,
              start_time: '16:00',
              end_time: '16:50',
              sure_dk: 50,
              ogrenci: 9,
              ogrenci_ad: 'Ece Naz Şen',
              ders: 1,
              ders_ad: 'Matematik',
              ders_kisa_ad: 'Mat',
              ogretmen: 1,
              ogretmen_ad: 'Ahmet Hoca',
              oda: null,
              oda_ad: null,
              oturum_turu: 'OZEL',
              oturum_turu_display: 'Özel Ders',
              durum: 'OGRENCI_GELMEDI',
              durum_display: 'Öğrenci Gelmedi',
              telafi_durumu: 'BEKLENIYOR',
              telafi_durumu_display: 'Telafi Bekleniyor',
              sebep_kodu: 'HASTALIK',
              sebep_aciklama: 'Ateşi var',
              sebep_display: 'Hastalık — Ateşi var',
              replaces_oturum: null,
              notes: '',
              has_hakedis: false,
              hakedis_durum: null,
              bildirimler: [],
            },
          ],
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/akademik-planlama/ozel-ders-yonetimi/birebir-ders-oturumlari');
  await expect(page.getByText('Ece Naz Şen')).toBeVisible({ timeout: 15_000 });
  expect(ensureCalled).toBe(false);
  await expect(page.getByRole('button', { name: /Tek Seferlik Ders/ })).toBeDisabled();

  await page.getByText('Ece Naz Şen').first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Hastalık — Ateşi var');
  await expect(page.getByRole('dialog')).not.toContainText('Ateşi var — Ateşi var');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Durum filtresi' }).click();
  await expect(page.getByRole('option', { name: 'Online', exact: true })).toHaveCount(0);
});

test('oturumlar listesinde geçmiş ONLINE kayıt varsa Durum filtresi Online seçeneğini gösterir (Öneri-2)', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.includes('/auth/api/me')) {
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
    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (p.endsWith('/ozel-ders/oturumlar/')) {
      return route.fulfill({
        json: {
          success: true,
          data: [
            {
              id: 77,
              program: 10,
              source_slot: 1,
              session_date: TODAY,
              start_time: '15:00',
              end_time: '15:50',
              sure_dk: 50,
              ogrenci: 9,
              ogrenci_ad: 'Online Öğrenci',
              ders: 1,
              ders_ad: 'Matematik',
              ders_kisa_ad: 'Mat',
              ogretmen: 1,
              ogretmen_ad: 'Ahmet Hoca',
              oda: null,
              oda_ad: null,
              oturum_turu: 'OZEL',
              oturum_turu_display: 'Özel Ders',
              durum: 'ONLINE',
              durum_display: 'Online',
              telafi_durumu: 'GEREKMIYOR',
              telafi_durumu_display: 'Telafi Gerekmiyor',
              sebep_kodu: '',
              sebep_aciklama: '',
              sebep_display: '',
              replaces_oturum: null,
              notes: '',
              has_hakedis: false,
              hakedis_durum: null,
              bildirimler: [],
            },
          ],
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/akademik-planlama/ozel-ders-yonetimi/birebir-ders-oturumlari');
  await expect(page.getByText('Online Öğrenci')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Durum filtresi' }).click();
  await expect(page.getByRole('option', { name: 'Online', exact: true })).toBeVisible();
});

test('muhasebe portalı öğrenci çalışma alanı bağlantıları muhasebe önekiyle kalır ve SlotSureFields etiketlidir (OZL2-09, OZL2-15, OZL2-16)', async ({ page }) => {
  await page.route('**/api/**', async (route) => {
    const p = new URL(route.request().url()).pathname;
    if (p.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 1,
            username: 'muh',
            is_staff: true,
            is_superuser: true,
            role_code: 'super_admin',
            portals: [{ code: 'admin' }, { code: 'muhasebe' }],
            active_portal: 'muhasebe',
          },
        },
      });
    }
    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: 'Test', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (p.endsWith('/ozel-ders/meta/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            teachers: [{ id: 1, name: 'Ahmet Hoca', brans_ad: 'Mat', ders_ids: [1] }],
            dersler: [{ id: 1, ad: 'Matematik', kod: 'MAT', kisa_ad: 'Mat' }],
          },
        },
      });
    }
    if (p.endsWith('/ozel-ders/programlar/')) {
      return route.fulfill({
        json: {
          success: true,
          data: [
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
              ozel_ders_paket_ad: 'Matematik Paketi',
              baslangic_tarihi: '2026-09-01',
              bitis_tarihi: '2027-06-30',
              zaman_baslangic: '09:00',
              zaman_sure_dk: 50,
              zaman_ara_dk: 10,
              zaman_ders_adet: 8,
              durum: 'AKTIF',
              durum_display: 'Aktif',
              notlar: '',
              slot_count: 1,
              islenen_ders: 1,
              islenen_dakika: 50,
              hedef_dakika_toplam: 1000,
              guncel_slot_dersleri: { '1': 1 },
              slot_ozeti: [],
              ogretmenler: [{ id: 1, ad: 'Ahmet Hoca' }],
              paket_dersleri: [{ id: 1, ad: 'Matematik', kisa_ad: 'Mat', haftalik_adet: 1, varsayilan_sure_dk: 50 }],
            },
          ],
        },
      });
    }
    if (p.match(/\/ozel-ders\/programlar\/\d+\/slots\/$/)) {
      return route.fulfill({ json: { success: true, data: [] } });
    }
    if (p.endsWith('/ozel-ders/oturumlar/')) {
      return route.fulfill({
        json: {
          success: true,
          data: [
            {
              id: 302,
              program: 101,
              source_slot: 1,
              session_date: TODAY,
              start_time: '17:00',
              end_time: '17:50',
              sure_dk: 50,
              ogrenci: 222,
              ogrenci_ad: 'Ece Naz Şen',
              ders: 1,
              ders_ad: 'Matematik',
              ders_kisa_ad: 'Mat',
              ogretmen: 1,
              ogretmen_ad: 'Ahmet Hoca',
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
              notes: '',
              has_hakedis: false,
              hakedis_durum: null,
              bildirimler: [],
            },
          ],
        },
      });
    }
    if (p.match(/\/ozel-ders\/ogrenci\/\d+\/ozet-donem\/$/)) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            ogrenci_id: 222,
            ogrenci_ad: 'Ece Naz Şen',
            sinif_ad: '12-A',
            donem: { baslangic: '2026-09-01', bitis: '2027-06-30' },
            program_ids: [101],
            ozet: { planlanan_ders: 10, islenen_ders: 1, kalan_ders: 9, telafi_ders: 0, ek_ders: 0, iptal_ders: 0, tatil_gun_sayisi: 0, tatilden_dusulen_ders: 0 },
            dersler: [{ ders_id: 1, ders_ad: 'Matematik', ders_kisa_ad: 'Mat', planlanan_ders: 10, islenen_ders: 1, kalan_ders: 9, telafi_ders: 0, ek_ders: 0, iptal_ders: 0, hedef_dakika: 1000, kullanilan_dakika: 50, kalan_dakika: 950 }],
            tatiller: [],
            tatil_carpmalari: [],
            paketler: [{ id: 101, ad: 'Matematik Paketi' }],
            paket: { program_sayisi: 1 },
            zaman: { baslangic: '09:00', sure_dk: 50, ara_dk: 10, ders_adet: 8 },
          },
        },
      });
    }
    return route.fulfill({ json: { success: true, data: [] } });
  });

  await page.goto('/muhasebe/akademik-planlama/ozel-ders-yonetimi/ogrenci-ozel-ders?ogrenci_id=222');
  await expect(page.getByText('Ece Naz Şen').first()).toBeVisible({ timeout: 15_000 });
  const backHref = await page.locator('a.od-ws-back').getAttribute('href');
  expect(backHref).toContain('/muhasebe/akademik-planlama/ozel-ders-yonetimi/ogrenci-programlari');

  // Verify no nested interactive controls inside role=button
  const nestedCount = await page.locator('[role="button"] button, [role="button"] input, [role="button"] a').count();
  expect(nestedCount).toBe(0);

  // Open Ders Ekle drawer and verify all inputs have accessible labels
  await page.getByRole('button', { name: /Ders Ekle/ }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const unlabeled = await page.evaluate(() => {
    const dlg = document.querySelector('[role="dialog"]');
    if (!dlg) return 99;
    let bad = 0;
    for (const el of dlg.querySelectorAll('input, select, textarea')) {
      const id = el.id;
      const hasFor = id && dlg.querySelector(`label[for="${CSS.escape(id)}"]`);
      const hasAria = el.getAttribute('aria-label') || el.getAttribute('aria-labelledby');
      if (!hasFor && !hasAria && !el.closest('label')) bad += 1;
    }
    return bad;
  });
  expect(unlabeled).toBe(0);
});
