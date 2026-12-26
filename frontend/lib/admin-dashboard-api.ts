import { apiGet } from '@/lib/api';

export type DikkatSatiri = {
  id: string;
  baslik: string;
  detay: string;
  badge: string;
  sayi: number;
  oncelik: 'kritik' | 'yuksek' | 'orta';
  href: string;
};

export type YaklasanSinav = {
  id: number;
  ad: string;
  tur: string;
  tarih: string | null;
  kalan_gun: number;
};

export type YaklasanEtkinlik = {
  id: string;
  baslik: string;
  tur: string;
  kategori: string;
  renk: string;
  tarih: string;
  saat: string | null;
  tum_gun: boolean;
  kalan_gun: number;
};

export type DogumGunuOgrenci = {
  ogrenci_id: number;
  ad_soyad: string;
  sinif: string;
  dogum_gunu: string;
  yas: number;
  kalan_gun: number;
  etiket: string;
};

export type GelirGiderPoint = {
  ay: string;
  label: string;
  gelir: number;
  gider: number;
  net: number;
};

export type KayitAkisiPoint = {
  ay: string;
  label: string;
  yeni: number;
  ayrilan: number;
};

export type AdminDashboardData = {
  context: {
    kurum_id: number;
    sube_id: number;
    egitim_yili_id: number;
    referans_tarih: string;
    olusturulma_zamani?: string;
  };
  permissions: {
    can_view_finans: boolean;
    can_view_risk: boolean;
    can_view_iletisim: boolean;
  };
  komuta: {
    kpi: {
      aktif_ogrenci: {
        toplam: number;
        pasif: number;
        bu_ay_yeni: number;
        bu_ay_ayrilan: number;
        aktif_sozlesme: number;
      };
      bugunku_yoklama: {
        oran: number | null;
        var: number;
        gec: number;
        yok: number;
        izinli: number;
        toplam_kayit: number;
        yoklama_alinan_sinif: number;
        beklenen_sinif: number;
        bekleyen_sinif: number;
        bekleyen_sinif_adlari: string[];
      };
      bugunku_dersler: {
        toplam: number;
        tamamlanan: number;
        devam_eden: number;
        planlanan: number;
        iptal: number;
      };
      kocluk_aktivitesi: {
        aktif_odev: number;
        gecikmis_odev: number;
        gorusme_bugun: number;
      };
      gecikmis_tahsilat: {
        tutar: number;
        taksit_sayisi: number;
        ogrenci_sayisi: number;
        bugun_vade_tutar: number;
        bugun_vade_taksit: number;
      } | null;
      kasa_banka: {
        toplam: number;
        kasa_toplam: number;
        banka_toplam: number;
        pos_toplam: number;
        bu_ay_gelir: number;
        bu_ay_gider: number;
        bu_ay_net: number;
      } | null;
      aktif_personel: number;
    };
    dikkat: {
      toplam_kalem: number;
      satirlar: DikkatSatiri[];
    };
    ajanda: {
      pencere_gun: number;
      bugunku_dersler: {
        toplam: number;
        tamamlanan: number;
        devam_eden: number;
        planlanan: number;
        iptal: number;
      };
      yaklasan_sinavlar: YaklasanSinav[];
      yaklasan_etkinlikler: YaklasanEtkinlik[];
      yaklasan_tatil: {
        id: string;
        baslik: string;
        tarih: string;
        kalan_gun: number;
      } | null;
      dogum_gunleri: {
        bugun: DogumGunuOgrenci[];
        yarin: DogumGunuOgrenci[];
        yaklasan_7_gun: DogumGunuOgrenci[];
        ozet: { bugun: number; yarin: number; otuz_gun_icinde: number };
      };
    };
    trendler: {
      gelir_gider_12_ay: GelirGiderPoint[];
      kayit_akisi_12_ay: KayitAkisiPoint[];
      ayrilan_kaynak: string;
    };
  };
};

const numFmt = new Intl.NumberFormat('tr-TR');
const moneyFmt = new Intl.NumberFormat('tr-TR', {
  style: 'currency',
  currency: 'TRY',
  maximumFractionDigits: 0,
});
const compactFmt = new Intl.NumberFormat('tr-TR', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function fmtNum(value: number | null | undefined): string {
  return numFmt.format(value || 0);
}

export function fmtMoney(value: number | null | undefined): string {
  return moneyFmt.format(value || 0);
}

export function fmtCompactMoney(value: number): string {
  return compactFmt.format(value || 0);
}

export async function fetchAdminDashboard(): Promise<AdminDashboardData> {
  const res = await apiGet<AdminDashboardData>('/api/admin/dashboard/');
  if (!res.success || !res.data) {
    throw new Error(res.error || 'Yönetim paneli yüklenemedi.');
  }
  return res.data;
}
