import { expect, test } from '@playwright/test';

const mockOgrenci = {
  id: 58,
  ad: 'Zehra Beyza',
  soyad: 'Erden',
  tam_ad: 'Zehra Beyza Erden',
  okul_no: '00198',
  tc_kimlik_no: '70918187292',
  dogum_tarihi: '21.02.2009',
  cinsiyet: 'K',
  cinsiyet_display: 'Kadın',
  telefon: '05339648362',
  email: null,
  adres: 'Yakutiye, Erzurum',
  geldigi_okul: 'Nurettin Topçu Sosyal Bilimler Lisesi',
  aktif_mi: true,
  kayit_turu: 'asil',
  kayit_turu_display: 'Asil',
  kayit_tarihi: '27.09.2026',
  kurum: { id: 1, ad: '3K Kampüs' },
  sube: { id: 1, ad: '3K Kampüs' },
  egitim_yili: { id: 1, ad: '2026-2027' },
  sinif_seviyesi: { id: 12, ad: '12. Sınıf', kod: '12' },
  alan: { id: 2, ad: 'Eşit Ağırlık' },
  sinif: null,
  donem_sinif: null,
  ek_hizmetler: [],
  veliler: [
    {
      id: 10,
      veli_turu: 'baba',
      veli_turu_display: 'Baba',
      ad: 'İbrahim',
      soyad: 'Erden',
      tam_ad: 'İbrahim Erden',
      tc_kimlik_no: '45397050924',
      telefon: '05363098362',
      telefonlar: [{ numara: '05363098362', etiket: 'Cep', whatsapp_varsayilan: true }],
      email: '',
      meslek: '',
      varsayilan: true,
      sms_bildirimleri: ['duyuru', 'devamsizlik', 'odeme'],
      sms_bildirimleri_etkin: ['duyuru', 'devamsizlik', 'odeme'],
    },
  ],
};

const mockFinansOzet = {
  sozlesmeler: [
    {
      id: 187,
      sozlesme_no: 'SZL-2627-0187',
      durum: 'feshedilmis',
      paket_adi: 'Ek Hizmetler',
      paket_turu: 'ek_hizmet',
      egitim_turu: 'Diğer',
      brut_tutar: 230000,
      kdv_orani: 0,
      kdv_tutari: 21000,
      kdv_dahil_tutar: 230000,
      toplam_indirim_tutari: 30000,
      net_tutar: 200000,
      odeme_turu: 'Taksitli',
      taksit_sayisi: 1,
      baslangic_tarihi: '2026-09-27',
      bitis_tarihi: '2027-06-30',
      toplam_odenen: 0,
      kalan_borc: 200000,
      odeme_yuzdesi: 0,
      egitim_yili: '2026-2027',
      veli_adi: 'İbrahim Erden',
      odeme_yontemi_ad: 'Nakit',
      vadesi_gecen_toplam: 0,
      vadesi_gecen_sayisi: 0,
      taksitler: [
        {
          id: 901,
          taksit_no: 1,
          vade_tarihi: '2026-10-27',
          tutar: 200000,
          odenen_tutar: 0,
          kalan_tutar: 200000,
          durum: 'iptal',
        },
      ],
      tahsilatlar: [],
    },
  ],
  ozet: {
    toplam_sozlesme: 1,
    toplam_net_tutar: 200000,
    toplam_odenen: 0,
    toplam_kalan: 0,
    odeme_yuzdesi: 0,
    vadesi_gecen_toplam: 0,
    vadesi_gecen_sayisi: 0,
  },
};

const mockConversations = {
  conversations: [
    {
      id: 77,
      contact_name: 'İbrahim Erden',
      contact_phone: '05363098362',
      last_message_preview: 'Merhaba, ödeme planını aldık teşekkürler.',
      last_message_at: '2026-12-10T14:30:00Z',
      unread_count_coach: 2,
    },
  ],
};

async function setupRoutes(page: import('@playwright/test').Page, opts: { canWrite: boolean }) {
  await page.addInitScript(() => { document.cookie = 'lms_csrftoken=synthetic'; });
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/auth/api/me')) {
      return route.fulfill({
        json: {
          authenticated: true,
          user: {
            id: 1,
            username: opts.canWrite ? 'admin' : 'viewer',
            is_staff: true,
            is_superuser: opts.canWrite,
            role_code: opts.canWrite ? 'super_admin' : 'viewer',
            permissions: opts.canWrite ? ['ogrenci.read', 'ogrenci.write', 'ogrenci.notes'] : ['ogrenci.read'],
            portals: [{ code: 'admin' }],
            active_portal: 'admin',
          },
        },
      });
    }
    if (path.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: '3K Kampüs', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }
    if (path.endsWith('/ogrenciler/api/58/')) return route.fulfill({ json: { success: true, data: mockOgrenci } });
    if (path.endsWith('/ogrenciler/api/58/akademik/')) return route.fulfill({ json: { success: true, data: { kayitlar: [] } } });
    if (path.endsWith('/ogrenciler/api/58/finans-ozet/')) return route.fulfill({ json: { success: true, data: mockFinansOzet } });
    if (path.includes('/communication/conversations')) return route.fulfill({ json: mockConversations });
    return route.fulfill({ json: { success: true, data: [] } });
  });
}

for (const width of [390, 1024, 1440]) {
  test(`öğrenci detay profili: modern sekmeler, ölü sekme temizliği, finans ve iletişim (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await setupRoutes(page, { canWrite: true });

    await page.goto('/ogrenciler/58');
    await expect(page.getByRole('heading', { name: 'Zehra Beyza Erden' })).toBeVisible();

    // Tek Düzenle butonu (profil kartındaki kopya kalem butonu kaldırıldı)
    await expect(page.locator('.profile-edit-btn')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Kopyala' }).first()).toBeVisible();
    await expect(page.locator('a[href="tel:05339648362"]')).toBeVisible();

    // Ölü Rehberlik sekmesi kaldırıldı, Veli sekmesi sayaçlı
    const tablist = page.getByRole('tablist', { name: 'Öğrenci detay sekmeleri' });
    await expect(tablist.getByRole('tab', { name: 'Rehberlik' })).toHaveCount(0);
    await expect(tablist.getByRole('tab', { name: /Veli/ })).toContainText('1');
    await expect(page.getByRole('button', { name: 'Veli Ekle' })).toBeVisible();

    // Akademik sekmesi: yalnızca gerçek alt sekmeler var, boş placeholder'lar yok
    await tablist.getByRole('tab', { name: 'Akademik' }).click();
    await expect(page).toHaveURL(/tab=akademik/);
    await expect(page.getByRole('button', { name: 'Genel Bakış' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ödevler' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sınıf Dersleri' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Akademik Analiz' })).toHaveCount(0);

    // Finans sekmesi: feshedilmiş sözleşme uyarısı, KDV (Kalem bazlı), Sözleşme Detayı linki
    await tablist.getByRole('tab', { name: 'Finans' }).click();
    await expect(page).toHaveURL(/tab=finans/);
    await expect(page.getByText('Sözleşme feshedilmiş')).toBeVisible();
    await expect(page.getByText('KDV (Kalem bazlı)')).toBeVisible();
    await expect(page.getByText('Feshedilmiş (Açık alacak yok)')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sözleşme Detayı →' })).toHaveAttribute('href', /\?sozlesme=187$/);

    // İletişim sekmesi: tıklanabilir konuşma satırı ve hızlı WhatsApp butonları
    await tablist.getByRole('tab', { name: 'İletişim' }).click();
    await expect(page).toHaveURL(/tab=iletisim/);
    await expect(page.getByRole('link', { name: /İbrahim Erden/ })).toHaveAttribute('href', '/admin/iletisim/sohbetler?conversation=77');
    await expect(page.getByRole('button', { name: 'Öğrenciye WhatsApp mesajı gönder' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Veliye WhatsApp mesajı gönder' })).toBeVisible();

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}

test('okuma yetkili kullanıcıda veli düzenleme/silme/ekleme butonları gizlenir', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setupRoutes(page, { canWrite: false });

  await page.goto('/ogrenciler/58');
  await expect(page.getByRole('heading', { name: 'Zehra Beyza Erden' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Düzenle' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Veli Ekle' })).toHaveCount(0);
  await expect(page.locator('.veli-card-top-right')).toHaveCount(0);
});

test('notlar sekmesinden akademik alt sekmelerine geçince notlara geri atmaz', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setupRoutes(page, { canWrite: true });

  await page.goto('/ogrenciler/58?tab=notlar');
  const tablist = page.getByRole('tablist', { name: 'Öğrenci detay sekmeleri' });
  await expect(tablist.getByRole('tab', { name: 'Notlar' })).toHaveAttribute('aria-selected', 'true');

  await tablist.getByRole('tab', { name: 'Akademik' }).click();
  await expect(tablist.getByRole('tab', { name: 'Akademik' })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: 'Ödevler' }).click();
  await expect(tablist.getByRole('tab', { name: 'Akademik' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/tab=akademik.*akademik=odevler/);

  await page.getByRole('button', { name: 'Genel Bakış' }).click();
  await expect(tablist.getByRole('tab', { name: 'Akademik' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/tab=akademik.*akademik=genel/);

  // Akademik alt sekmesinden diğer tüm üst sekmelere sorunsuz geçiş yapılabilmeli
  await tablist.getByRole('tab', { name: /Veli/ }).click();
  await expect(tablist.getByRole('tab', { name: /Veli/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/tab=veli/);
  await expect(page).not.toHaveURL(/akademik=/);

  await tablist.getByRole('tab', { name: 'Finans' }).click();
  await expect(tablist.getByRole('tab', { name: 'Finans' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/tab=finans/);
});

test('veli sekmesi: kart tıklaması drawer açmaz, tel/kopyala, birincil veli ve uygulama içi silme modalı', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setupRoutes(page, { canWrite: true });

  await page.goto('/ogrenciler/58?tab=veli');
  await expect(page.getByText('İbrahim Erden')).toBeVisible();

  // Kart gövdesine tıklamak düzenleme çekmecesini açmamalı
  await page.locator('.veli-card .veli-name').click();
  await expect(page.locator('.drawer.drawer-open')).toHaveCount(0);

  // Telefon tel: linki ve Kopyala butonu mevcut
  await expect(page.locator('.veli-card a[href="tel:05363098362"]')).toBeVisible();
  await expect(page.locator('.veli-card').getByRole('button', { name: 'Kopyala' })).toBeVisible();

  // Düzenle butonuna tıklayınca drawer açılır ve Birincil Veli seçeneği görünür
  await page.locator('.veli-card').getByRole('button', { name: 'Düzenle' }).click();
  await expect(page.locator('.drawer.drawer-open')).toBeVisible();
  await expect(page.getByText('Birincil Veli Olarak Ayarla')).toBeVisible();
  await page.locator('.drawer-close-btn').click();

  // Sil butonuna tıklayınca tarayıcı confirm() yerine uygulama içi modal açılır
  await page.locator('.veli-card').getByRole('button', { name: 'Sil' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Veliyi Sil')).toBeVisible();
  await dialog.getByRole('button', { name: 'İptal' }).click();
  await expect(dialog).toHaveCount(0);
});

test('akademik genel bakış sözleşme bağlantısı ve ödevler çift sayım / filtreleme', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await setupRoutes(page, { canWrite: true });

  await page.route('**/ogrenciler/api/58/akademik/', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: {
          kayitlar: [
            {
              id: 1,
              egitim_yili: '2026-2027',
              aktif_mi: true,
              sinif_seviyesi: '12. Sınıf',
              sinif_ad: '12-A',
              sube_ad: '3K Kampüs',
              okul_no: '00198',
              kayit_tarihi: '27.09.2026',
              giris_turu_display: 'Asil',
              kalemler: [
                {
                  kalem_adi: 'TYT Kampı',
                  kalem_turu: 'ek_hizmet',
                  kalem_turu_display: 'Ek Hizmet',
                  sozlesme_id: 187,
                  sozlesme_no: 'SZL-2627-0187',
                },
              ],
            },
          ],
        },
      },
    }),
  );

  await page.route('**/manual-assignments/assignments/student_assignments/**', (route) =>
    route.fulfill({
      json: {
        success: true,
        data: [
          {
            id: 1,
            title: 'Tamamlanan Ödev',
            status: 'COMPLETED',
            due_date: '2026-12-20',
            is_overdue: false,
            completion_percent: 100,
          },
          {
            id: 2,
            title: 'Aktif Ödev',
            status: 'ASSIGNED',
            due_date: '2026-12-25',
            is_overdue: false,
            progress_percent: 40,
          },
          {
            id: 3,
            title: 'Geciken Ödev',
            status: 'OVERDUE',
            due_date: '2026-12-01',
            is_overdue: true,
            completion_percent: 10,
          },
        ],
      },
    }),
  );

  await page.goto('/ogrenciler/58?tab=akademik');
  const kalemLink = page.getByRole('link', { name: /TYT Kampı/ });
  await expect(kalemLink).toBeVisible();
  await expect(kalemLink).toHaveAttribute('href', /\?sozlesme=187$/);

  await page.getByRole('button', { name: 'Ödevler' }).click();
  const filterGroup = page.getByRole('group', { name: 'Ödev durum filtresi' });
  await expect(filterGroup.getByRole('button', { name: /Toplam/ })).toContainText('3');
  await expect(filterGroup.getByRole('button', { name: /Tamamlandı/ })).toContainText('1');
  await expect(filterGroup.getByRole('button', { name: /Aktif/ })).toContainText('1');
  await expect(filterGroup.getByRole('button', { name: /Geciken/ })).toContainText('1');

  // Geciken filtresine tıklayınca yalnızca geciken ödev görünür
  await filterGroup.getByRole('button', { name: /Geciken/ }).click();
  await expect(page.getByText('Geciken Ödev')).toBeVisible();
  await expect(page.getByText('Aktif Ödev')).toHaveCount(0);
  await expect(page.getByText('Tamamlanan Ödev')).toHaveCount(0);
});

test('kompakt profil kartı: TC kopyala, koç atama varsayılan kapalı ve sekmeler ilk ekranda görünür', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setupRoutes(page, { canWrite: true });

  await page.goto('/ogrenciler/58');
  await expect(page.getByRole('heading', { name: 'Zehra Beyza Erden' })).toBeVisible();

  // TC Kimlik No ve Telefon kopyalama butonları mevcut
  await expect(page.locator('.student-profile-compact button[title="TC Kimlik No kopyala"]')).toBeVisible();
  await expect(page.locator('.student-profile-compact button[title="Telefon numarasını kopyala"]')).toBeVisible();

  // Tekrarlı Kurum / Şube kutusu kaldırıldı, sağ tarafla bütünleşik bilgi kutuları mevcut
  await expect(page.locator('.student-location-info')).toHaveCount(0);
  await expect(page.locator('.student-identity-meta-list')).toContainText('00198');
  await expect(page.locator('.student-identity-meta-list')).toContainText('2026-2027');

  // Koç atama formu varsayılan olarak kapalı
  await expect(page.locator('select[aria-label="Koç seçimi"]')).toHaveCount(0);
  await page.locator('.student-coach-section').getByRole('button', { name: /Ata|Değiştir/ }).click();
  await expect(page.locator('select[aria-label="Koç seçimi"]')).toBeVisible();
  await page.locator('.student-coach-section').getByRole('button', { name: 'Vazgeç' }).click();
  await expect(page.locator('select[aria-label="Koç seçimi"]')).toHaveCount(0);

  // Sekme çubuğu 1440x900 masaüstünde scroll yapmadan ilk ekranda görünür
  const tablistBox = await page.getByRole('tablist', { name: 'Öğrenci detay sekmeleri' }).boundingBox();
  expect(tablistBox).not.toBeNull();
  expect((tablistBox?.y ?? 9999) + (tablistBox?.height ?? 0)).toBeLessThanOrEqual(900);
});
