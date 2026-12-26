import { test, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const OUT_DIR = process.env.UI_AUDIT_OUT_DIR || '/tmp/ui-audit';

interface RouteCase {
  name: string;
  url: string;
  role: 'admin' | 'coach' | 'ogrenci';
}

const ROUTES: RouteCase[] = [
  // Etüt Merkezi (Admin)
  { name: 'etut-admin-canli', url: '/admin/etut-merkezi', role: 'admin' },
  { name: 'etut-admin-dolaplar', url: '/admin/etut-merkezi/dolaplar', role: 'admin' },
  { name: 'etut-admin-kaynak', url: '/admin/etut-merkezi/ogrenci-kaynak', role: 'admin' },
  { name: 'etut-admin-program', url: '/admin/etut-merkezi/program-izin', role: 'admin' },
  { name: 'etut-admin-raporlar', url: '/admin/etut-merkezi/raporlar', role: 'admin' },
  // Etüt Merkezi (Coach)
  { name: 'etut-coach-canli', url: '/coach/etut-merkezi', role: 'coach' },
  // Öğrenci Yönetimi (Admin)
  { name: 'ogrenciler-liste', url: '/ogrenciler', role: 'admin' },
  { name: 'ogrenciler-yeni-kayit', url: '/ogrenciler/yeni-kayit', role: 'admin' },
  { name: 'ogrenciler-misafir', url: '/ogrenciler/misafir', role: 'admin' },
  { name: 'ogrenciler-misafir-yeni', url: '/ogrenciler/misafir/yeni', role: 'admin' },
  { name: 'ogrenciler-detay', url: '/ogrenciler/58', role: 'admin' },
  { name: 'ogrenciler-detay-finans', url: '/ogrenciler/58?tab=finans', role: 'admin' },
  { name: 'ogrenciler-detay-veli', url: '/ogrenciler/58?tab=veli', role: 'admin' },
  { name: 'ogrenciler-detay-duzenle', url: '/ogrenciler/58/duzenle', role: 'admin' },
  // Öğrenci Portalı (PWA)
  { name: 'ogrenci-ana', url: '/ogrenci', role: 'ogrenci' },
  { name: 'ogrenci-dersler', url: '/ogrenci/dersler', role: 'ogrenci' },
  { name: 'ogrenci-calisma', url: '/ogrenci/calisma', role: 'ogrenci' },
  { name: 'ogrenci-sinavlar', url: '/ogrenci/sinavlar', role: 'ogrenci' },
  { name: 'ogrenci-takvim', url: '/ogrenci/takvim', role: 'ogrenci' },
  { name: 'ogrenci-basari', url: '/ogrenci/basari-merkezi', role: 'ogrenci' },
  { name: 'ogrenci-iletisim', url: '/ogrenci/iletisim', role: 'ogrenci' },
  { name: 'ogrenci-profil', url: '/ogrenci/profil', role: 'ogrenci' },
];

const mockStudents = Array.from({ length: 12 }, (_, i) => ({
  id: 58 + i,
  ad: ['Zehra Beyza', 'Kerem Alp', 'Elif Naz', 'Yusuf Efe', 'Merve Nur', 'Ahmet Emre'][i % 6],
  soyad: ['Erden', 'Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik'][i % 6],
  tam_ad: `${['Zehra Beyza', 'Kerem Alp', 'Elif Naz', 'Yusuf Efe', 'Merve Nur', 'Ahmet Emre'][i % 6]} ${['Erden', 'Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik'][i % 6]}`,
  okul_no: String(198 + i).padStart(5, '0'),
  tc_kimlik_no: `1234567890${i % 10}`,
  telefon: '05339648362',
  aktif_mi: true,
  kayit_turu: 'asil',
  kayit_turu_display: 'Asil',
  sinif_seviyesi: { id: 12, ad: '12. Sınıf', kod: '12' },
  alan: { id: 2, ad: 'Eşit Ağırlık' },
  sinif: { id: 1, ad: '12-A SAY' },
  kurum: { id: 1, ad: '3K Kampüs' },
  sube: { id: 1, ad: 'Merkez Şube' },
  egitim_yili: { id: 1, ad: '2026-2027' },
  veli_ad_soyad: 'İbrahim Erden',
  veli_telefon: '05363098362',
  veliler: [
    {
      id: 10 + i,
      veli_turu: 'baba',
      veli_turu_display: 'Baba',
      ad: 'İbrahim',
      soyad: 'Erden',
      tam_ad: 'İbrahim Erden',
      telefon: '05363098362',
      telefonlar: [{ numara: '05363098362', etiket: 'Cep', whatsapp_varsayilan: true }],
      varsayilan: true,
      sms_bildirimleri: ['duyuru'],
      sms_bildirimleri_etkin: ['duyuru'],
    },
  ],
}));

async function setupMocks(page: Page, role: RouteCase['role']) {
  await page.addInitScript(() => {
    document.cookie = 'lms_csrftoken=audit-token';
  });

  await page.route('**/sentry.io/**', (route) => route.abort());
  await page.route('**/api/**', (route) => {
    const reqUrl = new URL(route.request().url());
    const p = reqUrl.pathname;

    if (p.includes('/auth/api/me')) {
      const user =
        role === 'ogrenci'
          ? {
              id: 58,
              username: 'ogrenci_test',
              first_name: 'Zehra Beyza',
              last_name: 'Erden',
              is_staff: false,
              is_superuser: false,
              role_code: 'ogrenci',
              student_portal: true,
              portals: [{ code: 'student' }],
              active_portal: 'student',
            }
          : {
              id: 1,
              username: role === 'admin' ? 'admin' : 'coach',
              first_name: role === 'admin' ? 'Taner' : 'Kadir',
              last_name: 'Alper',
              is_staff: true,
              is_superuser: role === 'admin',
              role_code: role === 'admin' ? 'super_admin' : 'koc',
              permissions: [
                'ogrenci.read',
                'ogrenci.write',
                'ogrenci.notes',
                'etut_merkezi.read',
                'etut_merkezi.write',
              ],
              portals: [{ code: role }],
              active_portal: role,
            };
      return route.fulfill({ json: { authenticated: true, user } });
    }

    if (p.includes('/legacy/kurumlar')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            kurumlar: [{ id: 1, ad: '3K Kampüs', aktif_mi: true }],
            subeler: [{ id: 1, kurum: { id: 1 }, ad: 'Merkez Şube', aktif_mi: true }],
            egitim_yillari: [{ id: 1, baslangic_yil: 2026, bitis_yil: 2027, aktif_mi: true }],
          },
        },
      });
    }

    // Etüt Merkezi mocks
    if (p.includes('/api/etut-merkezi/floor')) {
      const halls = [
        {
          id: 'h1',
          ad: 'Ana Etüt Salonu',
          kod: 'A',
          aciklama: '1. Kat Sessiz Çalışma',
          kapasite: 24,
          durum: 'ACTIVE',
          durum_label: 'Aktif',
          kurallar: 'Sessiz çalışma alanı',
          max_gecici_sure_saat: 4,
          toplam_masa: 16,
          aktif_masa: 16,
          dolu_masa: 12,
          bos_masa: 4,
          gecici_masa: 1,
          doluluk_orani: 75,
          aktif_oturum_sayisi: 1,
        },
        {
          id: 'h2',
          ad: 'VIP Çalışma Salonu',
          kod: 'B',
          aciklama: '2. Kat',
          kapasite: 16,
          durum: 'ACTIVE',
          durum_label: 'Aktif',
          kurallar: '',
          max_gecici_sure_saat: 2,
          toplam_masa: 16,
          aktif_masa: 16,
          dolu_masa: 10,
          bos_masa: 6,
          gecici_masa: 0,
          doluluk_orani: 63,
          aktif_oturum_sayisi: 0,
        },
      ];
      return route.fulfill({
        json: {
          success: true,
          data: {
            tarih: '2026-12-25',
            role: { is_admin: role === 'admin', is_coach: role === 'coach' },
            halls,
            selected_hall: halls[0],
            sessions: [],
            active_session: null,
            working_periods: [
              { kod: 'P1', ad: 'Sabah', baslangic: '09:00', bitis: '12:00' },
              { kod: 'P2', ad: 'Öğle', baslangic: '13:00', bitis: '16:00' },
            ],
            seats: Array.from({ length: 12 }, (_, i) => ({
              id: `s${i + 1}`,
              hall_id: 'h1',
              masa_no: `A-${String(i + 1).padStart(2, '0')}`,
              etiket: `A-${String(i + 1).padStart(2, '0')}`,
              bolge: i < 6 ? 'Pencere' : 'Orta',
              sira: i + 1,
              durum: i % 4 === 0 ? 'AVAILABLE' : 'OCCUPIED',
              durum_label: i % 4 === 0 ? 'Müsait' : 'Dolu',
              student:
                i % 4 === 0
                  ? null
                  : {
                      id: 58 + i,
                      ad_soyad: mockStudents[i % mockStudents.length].tam_ad,
                      telefon: '05339648362',
                      veli_ad_soyad: 'İbrahim Erden',
                      veli_telefon: '05363098362',
                      has_photo: false,
                      fotograf: '',
                      is_my_student: true,
                      can_view_360: true,
                    },
              assignment_id: i % 4 === 0 ? null : `sa${i}`,
              assignment_type: i % 4 === 0 ? null : 'PERMANENT',
              temp_id: null,
              exemption_periods: i === 2 ? ['P2'] : [],
              attendance: null,
              locker: null,
            })),
            lockers: [],
            inbox: {
              attendance_alerts: [],
              exempted_today_count: 1,
              pending_keys: [],
              pending_keys_total: 1,
              temp_active: [],
              unassigned_count: 2,
              unassigned_students: [],
            },
          },
        },
      });
    }

    if (p.includes('/api/etut-merkezi/analytics')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            baslangic: '2026-12-01',
            bitis: '2026-12-25',
            kpi: {
              ortalama_doluluk: 78,
              katilim_orani: 91,
              gecici_oturma_sayisi: 12,
              gecici_oturma_ort_dk: 85,
              izinli_orani: 6,
              toplam_masa: 120,
              dolu_masa: 94,
              bos_masa: 24,
              bakim_masa: 2,
              toplam_dolap: 80,
              atanmis_dolap: 62,
              bos_dolap: 18,
              anahtar_teslim: 58,
              anahtar_bekleyen: 4,
              aktif_izinli_ogrenci: 5,
            },
            dolap_dagilim: { assigned: 62, available: 16, maintenance: 2, out_of_service: 0, key_given: 58, key_pending: 4 },
            dagilim: { PRESENT: 180, LATE: 14, ABSENT: 11, EXCUSED: 8, NOT_AT_DESK: 3 },
            trend: [
              { tarih: '2026-12-20', katilim_orani: 89, toplam_kayit: 45 },
              { tarih: '2026-12-22', katilim_orani: 92, toplam_kayit: 48 },
              { tarih: '2026-12-24', katilim_orani: 91, toplam_kayit: 46 },
            ],
            en_yogun_saatler: [],
            salon_karsilastirma: [
              { id: 'h1', ad: 'Ana Etüt Salonu', kod: 'A', durum: 'ACTIVE', durum_label: 'Aktif', toplam_masa: 48, dolu_masa: 40, doluluk_orani: 83, katilim_orani: 92, toplam_dolap: 40, atanmis_dolap: 32 },
            ],
          },
        },
      });
    }

    if (p.includes('/api/ogrenci-kayit/metadata') || p.includes('/ogrenci-kayit/metadata')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            lookups: {
              gender: [{ id: 1, code: 'K', name: 'Kadın' }, { id: 2, code: 'E', name: 'Erkek' }],
              entry_type: [{ id: 1, code: 'yeni_kayit', name: 'Yeni Kayıt' }, { id: 2, code: 'kayit_yenileme', name: 'Kayıt Yenileme' }],
              registration_type: [{ id: 1, code: 'asil', name: 'Asil' }, { id: 2, code: 'gunu_birlik', name: 'Günü Birlik' }],
              guardian_type: [{ id: 1, code: 'anne', name: 'Anne' }, { id: 2, code: 'baba', name: 'Baba' }],
              address_type: [{ id: 1, code: 'ev', name: 'Ev' }],
            },
            sinif_seviyeleri: [{ id: 12, ad: '12. Sınıf', kod: '12' }],
            alanlar: [{ id: 2, ad: 'Eşit Ağırlık' }],
            siniflar: [{ id: 1, ad: '12-A SAY' }],
            egitim_yillari: [{ id: 1, ad: '2026-2027', aktif_mi: true }],
            paketler: [],
            ek_hizmetler: [],
          },
        },
      });
    }

    if (p.includes('/api/etut-merkezi/schedules')) {
      const slots = [
        { kod: 'MORNING', ad: 'Sabah', baslangic: '09:00', bitis: '13:00', dersler: [{ ders_no: 1, baslangic: '09:00', bitis: '10:20' }, { ders_no: 2, baslangic: '11:50', bitis: '13:00' }] },
        { kod: 'AFTERNOON', ad: 'Öğle', baslangic: '14:00', bitis: '17:00', dersler: [{ ders_no: 1, baslangic: '14:00', bitis: '15:20' }, { ders_no: 2, baslangic: '15:40', bitis: '17:00' }] },
        { kod: 'EVENING', ad: 'Akşam', baslangic: '18:00', bitis: '20:50', dersler: [{ ders_no: 1, baslangic: '18:00', bitis: '19:15' }, { ders_no: 2, baslangic: '19:30', bitis: '20:50' }] },
      ];
      return route.fulfill({
        json: {
          success: true,
          data: [
            {
              id: 'sc1',
              ad: 'Haftalık Standart Program',
              aktif_mi: true,
              updated_at: '2026-12-20T10:00:00Z',
              haftalik_plan: { '0': slots, '1': slots, '2': slots, '3': slots, '4': slots, '5': slots },
            },
          ],
        },
      });
    }

    if (p.includes('/api/etut-merkezi/exemptions')) {
      return route.fulfill({
        json: {
          success: true,
          data: mockStudents.slice(0, 6).map((s, i) => ({
            id: `ex${i}`,
            ogrenci_id: s.id,
            ogrenci_adi: s.tam_ad,
            tekrar_modu: 'WEEKLY',
            tekrar_modu_label: 'Haftalık',
            gunler: [i % 5],
            periyotlar: ['AFTERNOON'],
            baslangic_tarihi: '2026-12-01',
            bitis_tarihi: null,
            suresiz: true,
            sebep: 'Özel ders',
            notlar: '',
            aktif_mi: true,
          })),
        },
      });
    }

    if (p.includes('/api/etut-merkezi/overview')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            tarih: '2026-12-25',
            role: { is_admin: role === 'admin', is_coach: role === 'coach' },
            summary: {
              toplam_salon: 3,
              aktif_salon: 3,
              toplam_masa: 120,
              dolu_masa: 94,
              masa_doluluk_orani: 78,
              toplam_dolap: 80,
              dolu_dolap: 62,
              musait_dolap: 18,
              aktif_oturum: 2,
              gecici_oturma: 4,
            },
            halls: [
              {
                id: 'h1',
                ad: 'Ana Etüt Salonu',
                kod: 'A',
                aciklama: '1. Kat Sessiz Çalışma',
                kapasite: 48,
                durum: 'ACTIVE',
                durum_label: 'Aktif',
                kurallar: 'Sessiz çalışma alanı',
                max_gecici_sure_saat: 4,
                toplam_masa: 48,
                aktif_masa: 48,
                dolu_masa: 40,
                bos_masa: 8,
                gecici_masa: 2,
                doluluk_orani: 83,
                aktif_oturum_sayisi: 1,
              },
              {
                id: 'h2',
                ad: 'VIP Çalışma Salonu',
                kod: 'B',
                aciklama: '2. Kat Bireysel Masalar',
                kapasite: 36,
                durum: 'ACTIVE',
                durum_label: 'Aktif',
                kurallar: '',
                max_gecici_sure_saat: 2,
                toplam_masa: 36,
                aktif_masa: 36,
                dolu_masa: 30,
                bos_masa: 6,
                gecici_masa: 1,
                doluluk_orani: 83,
                aktif_oturum_sayisi: 1,
              },
            ],
          },
        },
      });
    }

    if (p.includes('/api/etut-merkezi/halls') && p.includes('/board')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            hall: { id: 'h1', ad: 'Ana Etüt Salonu', kod: 'A', kapasite: 24, durum: 'ACTIVE' },
            tarih: '2026-12-25',
            seats: Array.from({ length: 16 }, (_, i) => ({
              id: `s${i + 1}`,
              masa_no: `A-${String(i + 1).padStart(2, '0')}`,
              etiket: `A-${String(i + 1).padStart(2, '0')}`,
              bolge: i < 8 ? 'Pencere' : 'Orta',
              sira: i + 1,
              row_index: Math.floor(i / 4),
              col_index: i % 4,
              durum: i % 5 === 0 ? 'AVAILABLE' : 'OCCUPIED',
              student:
                i % 5 === 0
                  ? null
                  : {
                      id: 58 + i,
                      ad_soyad: mockStudents[i % mockStudents.length].tam_ad,
                      telefon: '05339648362',
                      veli_ad_soyad: 'İbrahim Erden',
                      veli_telefon: '05363098362',
                    },
              exemption_periods: i === 2 ? ['P2'] : [],
              attendance_status: i % 4 === 0 ? 'ABSENT' : i % 3 === 0 ? 'LATE' : 'PRESENT',
            })),
            sessions: [],
          },
        },
      });
    }

    if (p.includes('/api/etut-merkezi/lockers')) {
      return route.fulfill({
        json: {
          success: true,
          data: Array.from({ length: 12 }, (_, i) => ({
            id: `l${i + 1}`,
            blok: i < 6 ? 'A' : 'B',
            dolap_no: `${i < 6 ? 'A' : 'B'}-${String((i % 6) + 1).padStart(2, '0')}`,
            boyut: 'MEDIUM',
            boyut_label: 'Orta',
            kilit_tipi: 'KEY',
            kilit_tipi_label: 'Anahtar',
            durum: i % 4 === 0 ? 'AVAILABLE' : 'ASSIGNED',
            durum_label: i % 4 === 0 ? 'Müsait' : 'Atanmış',
            notlar: '',
            aktif_atama:
              i % 4 === 0
                ? null
                : {
                    id: `la${i}`,
                    ogrenci_id: 58 + i,
                    ogrenci_adi: mockStudents[i % mockStudents.length].tam_ad,
                    anahtar_durumu: i % 3 === 0 ? 'PENDING' : 'GIVEN',
                    anahtar_durumu_label: i % 3 === 0 ? 'Bekliyor' : 'Teslim Edildi',
                    anahtar_son_islem_at: '2026-12-20T10:00:00Z',
                  },
          })),
        },
      });
    }

    if (p.includes('/api/etut-merkezi/student-resources')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            page: 1,
            page_size: 20,
            total: 6,
            counts: { all: 6, has_seat: 4, no_seat: 2, has_locker: 4, pending_key: 1, temp: 1 },
            items: mockStudents.slice(0, 6).map((s, i) => ({
              ogrenci_id: s.id,
              ad_soyad: s.tam_ad,
              sinif_id: 1,
              has_photo: false,
              fotograf: '',
              seat: i < 4 ? { assignment_id: `sa${i}`, hall_id: 'h1', hall_adi: 'Ana Etüt Salonu', masa_no: `A-0${i + 1}`, atama_tipi: 'PERMANENT', atama_tipi_label: 'Kalıcı' } : null,
              temp_seating: i === 4 ? { id: 't1', hall_adi: 'VIP Çalışma Salonu', masa_no: 'B-02', beklenen_bitis_zamani: '2026-12-25T18:00:00Z', sebep: 'Deneme sonrası' } : null,
              locker: i < 4 ? { assignment_id: `la${i}`, locker_id: `l${i}`, dolap_no: `A-0${i + 1}`, blok: 'A', anahtar_durumu: i === 2 ? 'PENDING' : 'GIVEN', anahtar_durumu_label: i === 2 ? 'Bekliyor' : 'Teslim Edildi', anahtar_son_islem_at: null } : null,
            })),
          },
        },
      });
    }

    if (p.includes('/api/etut-merkezi/reports')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            range: { start: '2026-12-01', end: '2026-12-25' },
            summary: { toplam_oturum: 42, katilim_orani: 91, devamsizlik: 18, gec_kalma: 11, aktif_dolap: 62 },
            by_hall: [],
            daily: [],
            absent_students: [],
          },
        },
      });
    }

    // Öğrenci Yönetimi mocks
    if (p.endsWith('/ogrenciler/api/list/') || p.endsWith('/ogrenciler/api/list')) {
      return route.fulfill({
        json: {
          success: true,
          data: mockStudents,
          results: mockStudents,
          count: mockStudents.length,
          total: mockStudents.length,
          page: 1,
          page_size: 25,
          total_pages: 1,
        },
      });
    }

    if (p.endsWith('/ogrenciler/api/58/')) {
      return route.fulfill({ json: { success: true, data: mockStudents[0] } });
    }
    if (p.endsWith('/ogrenciler/api/58/finans-ozet/')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            sozlesmeler: [
              {
                id: 187,
                sozlesme_no: 'SZL-2627-0187',
                durum: 'aktif',
                paket_adi: '12. Sınıf Tam Paket',
                paket_turu: 'egitim',
                egitim_turu: 'Kurs',
                brut_tutar: 85000,
                kdv_orani: 0,
                kdv_tutari: 8500,
                kdv_dahil_tutar: 85000,
                toplam_indirim_tutari: 5000,
                net_tutar: 80000,
                odeme_turu: 'Taksitli',
                taksit_sayisi: 2,
                baslangic_tarihi: '2026-09-27',
                bitis_tarihi: '2027-06-30',
                toplam_odenen: 40000,
                kalan_borc: 40000,
                odeme_yuzdesi: 50,
                egitim_yili: '2026-2027',
                veli_adi: 'İbrahim Erden',
                odeme_yontemi_ad: 'Nakit',
                vadesi_gecen_toplam: 0,
                vadesi_gecen_sayisi: 0,
                taksitler: [
                  { id: 901, taksit_no: 1, vade_tarihi: '2026-11-15', tutar: 40000, odenen_tutar: 40000, kalan_tutar: 0, durum: 'odendi' },
                  { id: 902, taksit_no: 2, vade_tarihi: '2027-01-15', tutar: 40000, odenen_tutar: 0, kalan_tutar: 40000, durum: 'bekliyor' },
                ],
                tahsilatlar: [],
              },
            ],
            ozet: {
              toplam_sozlesme: 1,
              toplam_net_tutar: 80000,
              toplam_odenen: 40000,
              toplam_kalan: 40000,
              odeme_yuzdesi: 50,
              vadesi_gecen_toplam: 0,
              vadesi_gecen_sayisi: 0,
            },
          },
        },
      });
    }

    // Öğrenci Portalı mocks
    if (p.includes('/api/student/bootstrap')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            student: {
              id: 58,
              full_name: 'Zehra Beyza Erden',
              first_name: 'Zehra',
              sinif_adi: '12-A SAY',
              hedef: 'Tıp Fakültesi',
              preferences: { focus_minutes: 25, focus_presets: [25, 40, 50], theme: 'light' },
            },
            institution: { kurum_name: '3K Kampüs' },
            counters: { unread_coach_messages: 2, unread_announcements: 1 },
          },
        },
      });
    }
    if (p.includes('/api/student/home')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            server_time: '2026-12-25T09:00:00+03:00',
            context_mode: 'campus_hours',
            greeting_title: 'Merhaba Zehra',
            greeting_subtitle: '25 Aralık Cuma · Bugün 2 çalışma bloğun var',
            live_or_next_lesson: null,
            boarding_pass: null,
            stories: [
              { id: 1, title: 'Haftalık Hedef', badge: '7 Gün', color: '#4f46e5', summary: 'Bu hafta %65 tamamlandı.', items: [] },
            ],
            today_schedule: [],
            upcoming_items: [],
            today_study: null,
            study_summary: {
              has_program: true,
              week_completion_percent: 65,
              streak_days: 7,
              total_focused_minutes: 420,
              badges_count: 3,
              total_badges_count: 12,
              active_homework_count: 2,
            },
            latest_exam: null,
            campus: {
              seat: { hall_name: 'Ana Etüt Salonu', floor: '1. Kat', seat_number: 4 },
              locker: { code: 'A-04', key_status: 'GIVEN' },
            },
            counters: { unread_coach_messages: 2, unread_announcements: 1 },
          },
        },
      });
    }
    if (p.includes('/api/student/announcements')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            unread_count: 1,
            items: [{ id: 1, item_key: 'w:1', title: 'Haftalık Deneme Takvimi', summary: 'Pazartesi 09:00 TYT-6 yapılacaktır.', content: 'Pazartesi 09:00 TYT-6 yapılacaktır.', published_date: '2026-12-24', is_read: false }],
          },
        },
      });
    }
    if (p.includes('/api/student/messages')) {
      return route.fulfill({ json: { success: true, data: { unread_count: 0, messages: [], coach: { id: 2, name: 'Kadir Alper', full_name: 'Kadir Alper' } } } });
    }
    if (p.includes('/api/student/courses') || p.includes('/api/student/resources')) {
      return route.fulfill({ json: { success: true, data: { courses: [], resources: [], notes: [], summary: { total_courses: 0, total_resources: 0 } } } });
    }
    if (p.includes('/api/student/schedule')) {
      return route.fulfill({ json: { success: true, data: { week_label: '21-27 Aralık', days: [], attendance_summary: { present: 0, absent: 0, late: 0, excused: 0 } } } });
    }
    if (p.includes('/api/student/achievements')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            level: { current_level: 1, max_level: 10, xp: 120, next_level_xp: 300, title: 'Azimli', progress_percent: 40 },
            badges: [],
            quests: [],
            selected_goals: [],
            league: null,
            monthly_season: null,
          },
        },
      });
    }
    if (p.includes('/api/student/identity') || p.includes('/api/student/profile')) {
      return route.fulfill({
        json: {
          success: true,
          data: {
            id: 58,
            full_name: 'Zehra Beyza Erden',
            sinif_adi: '12-A SAY',
            preferences: { focus_minutes: 25, focus_presets: [25, 40, 50], theme: 'light' },
          },
        },
      });
    }

    return route.fulfill({ json: { success: true, data: [] } });
  });
}

test.describe('Responsive UI Audit', () => {
  test('audit all öğrenci and etüt merkezi routes', async ({ browser }, testInfo) => {
    const project = testInfo.project.name;
    const isMobile = project === 'iphone13';
    const isTablet = project === 'tablet';
    const dir = path.join(OUT_DIR, project);
    fs.mkdirSync(dir, { recursive: true });

    const report: Array<Record<string, unknown>> = [];

    for (const rc of ROUTES) {
      const context = await browser.newContext(testInfo.project.use);
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const onConsole = (msg: import('@playwright/test').ConsoleMessage) => {
        if (msg.type() === 'error') {
          const txt = msg.text();
          if (!txt.includes('favicon') && !txt.includes('student-sw.js')) {
            consoleErrors.push(txt.slice(0, 180));
          }
        }
      };
      const onPageError = (err: Error) => pageErrors.push(err.message.slice(0, 180));
      page.on('console', onConsole);
      page.on('pageerror', onPageError);

      await setupMocks(page, rc.role);

      let audit: {
        vw: number;
        sw: number;
        overflowPx: number;
        hasOverflow: boolean;
        overflowing: string[];
        clippedInteractive: string[];
        smallInputs: string[];
        tinyTargets: string[];
        brokenImages: string[];
        bodyTextLen: number;
      };
      try {
        await page.goto(rc.url, { waitUntil: 'domcontentloaded', timeout: 25_000 });
        await page.waitForTimeout(1500);
        audit = await page.evaluate((mobileFlag) => {
        const vw = window.innerWidth;
        const sw = document.documentElement.scrollWidth;
        const hasOverflow = sw > vw + 1;

        const descEl = (el: Element) => {
          const tag = el.tagName.toLowerCase();
          const cls = typeof (el as HTMLElement).className === 'string'
            ? (el as HTMLElement).className.trim().split(/\s+/).slice(0, 3).join('.')
            : '';
          const txt = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30);
          return `${tag}${cls ? '.' + cls : ''}${txt ? `("${txt}")` : ''}`;
        };

        const overflowing: string[] = [];
        const clippedInteractive: string[] = [];
        const tinyTargets: string[] = [];
        const smallInputs: string[] = [];

        const isVisible = (el: Element) => {
          const st = window.getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        };

        const isInsideScrollable = (el: Element) => {
          let cur = el.parentElement;
          while (cur && cur !== document.body && cur !== document.documentElement) {
            const ox = window.getComputedStyle(cur).overflowX;
            if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true;
            cur = cur.parentElement;
          }
          return false;
        };

        if (hasOverflow) {
          for (const el of Array.from(document.querySelectorAll('body *'))) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.right > vw + 2 && !isInsideScrollable(el)) {
              overflowing.push(`${descEl(el)} [right:${Math.round(r.right)} w:${Math.round(r.width)}]`);
              if (overflowing.length >= 6) break;
            }
          }
        }

        for (const el of Array.from(document.querySelectorAll('button, a, [role="button"], [role="tab"], input, select, textarea'))) {
          if (!isVisible(el)) continue;
          const r = el.getBoundingClientRect();
          const st = window.getComputedStyle(el);
          const tag = el.tagName.toLowerCase();

          if (r.right > vw + 2 && !isInsideScrollable(el) && clippedInteractive.length < 6) {
            clippedInteractive.push(`${descEl(el)} [right:${Math.round(r.right)}]`);
          }

          if (mobileFlag && (tag === 'input' || tag === 'select' || tag === 'textarea')) {
            const type = (el as HTMLInputElement).type;
            if (!['hidden', 'checkbox', 'radio', 'range', 'file'].includes(type)) {
              const fs = parseFloat(st.fontSize);
              if (fs > 0 && fs < 16 && smallInputs.length < 6) {
                smallInputs.push(`${descEl(el)} [${fs}px]`);
              }
            }
          }

          if (mobileFlag && (tag === 'button' || tag === 'a' || el.getAttribute('role') === 'tab')) {
            if ((r.height < 32 || r.width < 32) && tinyTargets.length < 6) {
              tinyTargets.push(`${descEl(el)} [${Math.round(r.width)}x${Math.round(r.height)}]`);
            }
          }
        }

        const brokenImages = Array.from(document.querySelectorAll('img'))
          .filter((img) => img.complete && img.naturalWidth === 0)
          .map((img) => img.getAttribute('src') || 'no-src')
          .slice(0, 5);

        return {
          vw,
          sw,
          overflowPx: Math.max(0, sw - vw),
          hasOverflow,
          overflowing,
          clippedInteractive,
          smallInputs,
          tinyTargets,
          brokenImages,
          bodyTextLen: (document.body.innerText || '').trim().length,
        };
      }, isMobile || isTablet);
      } catch (e) {
        report.push({ route: rc.url, name: rc.name, navError: String(e).slice(0, 160) });
        await context.close();
        continue;
      }

      const hasIssues =
        audit.hasOverflow ||
        audit.clippedInteractive.length > 0 ||
        audit.smallInputs.length > 0 ||
        audit.tinyTargets.length > 0 ||
        audit.brokenImages.length > 0 ||
        pageErrors.length > 0;

      if (isMobile || hasIssues) {
        await page.screenshot({ path: path.join(dir, `${rc.name}.png`), fullPage: false }).catch(() => undefined);
      }

      report.push({
        route: rc.url,
        name: rc.name,
        ...audit,
        consoleErrors: consoleErrors.slice(0, 3),
        pageErrors: pageErrors.slice(0, 3),
      });

      await context.close();
    }

    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2));

    console.log(`\n=== AUDIT SUMMARY [${project}] ===`);
    for (const r of report) {
      const flags: string[] = [];
      if ((r.overflowPx as number) > 0) flags.push(`OVERFLOW+${r.overflowPx}px`);
      if (((r.clippedInteractive as string[]) || []).length) flags.push(`CLIPPED:${(r.clippedInteractive as string[]).length}`);
      if (((r.smallInputs as string[]) || []).length) flags.push(`INPUT<16px:${(r.smallInputs as string[]).length}`);
      if (((r.tinyTargets as string[]) || []).length) flags.push(`TINY_TAP:${(r.tinyTargets as string[]).length}`);
      if (((r.brokenImages as string[]) || []).length) flags.push(`BROKEN_IMG:${(r.brokenImages as string[]).length}`);
      if (((r.pageErrors as string[]) || []).length) flags.push(`JS_ERR:${(r.pageErrors as string[]).length}`);
      if (r.navError) flags.push(`NAV_ERR`);
      console.log(`${flags.length ? '❌' : '✅'} ${r.name} (${r.route}): ${flags.join(', ') || 'OK'}`);
    }
  });
});
