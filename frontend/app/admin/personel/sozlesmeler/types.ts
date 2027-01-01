/* ═══════════════════════════════════════════
   Personel Sözleşmeleri — TypeScript Tipleri
   ═══════════════════════════════════════════ */

export type SozlesmeTuru = 'TAM_ZAMANLI' | 'DERS_UCRETLI' | 'KARMA';
export type SozlesmeDurumu = 'TASLAK' | 'AKTIF' | 'ASKIDA' | 'SONA_ERDI' | 'FESHEDILDI' | 'PASIF' | 'SURESI_DOLMU';
export type UcretTipi = 'SAAT_BASI' | 'DERS_BASI' | 'AYLIK_PAKET';
export type DersUcretTipi = 'SAAT_BASI' | 'DERS_BASI';
export type HakedisDurumu = 'HESAPLANDI' | 'ONAYLANDI' | 'ODENDI' | 'IPTAL';

// ── Sözleşme v2 alt kayıtları ──

export interface MaasPlaniSatiri {
  id?: number;
  sira_no: number;
  baslangic_tarihi: string;
  bitis_tarihi: string;
  calisilan_gun: number;
  maas: number;
  aciklama: string;
}

export interface MesaiSaati {
  id?: number;
  gun: number;
  baslangic: string | null;
  bitis: string | null;
  mola_dakika: number;
  aktif: boolean;
}

export interface SozlesmeMadde {
  id?: number;
  sira: number;
  metin: string;
}

export interface OzetMetrikleri {
  toplam_maas: number;
  toplam_calisma_suresi_ay: number;
  haftalik_calisma_saati: number;
  ders_ucreti: number;
  ders_ucret_tipi: string;
  sgk_gun: number;
  haftalik_calisma_gun: number;
  gunluk_ucret: number;
  saatlik_ucret: number;
  tahmini_aylik_maliyet: number;
  kalan_gun: number;
}

export interface DersUcret {
  id?: number;
  brans_id: number | null;
  brans_ad?: string;
  ucret_tipi: UcretTipi;
  ucret_tipi_display?: string;
  birim_ucret: number;
  haftalik_saat: number;
  min_saat: number | null;
  max_saat: number | null;
  notlar: string;
}

export interface UcretDonemi {
  id?: number;
  baslangic_ay: number;
  bitis_ay: number;
  brut_maas: number;
  net_maas: number;
  aciklama: string;
}

export interface Sozlesme {
  id: number;
  sozlesme_no?: string;
  dogrulama_kodu?: string;
  is_ogretmen?: boolean;
  belge_basligi?: string;
  rol_kodu?: string;
  rol_ad?: string;
  kurum_id?: number;
  kurum?: { ad?: string; adres?: string; telefon_sabit?: string };
  login_logo_url?: string | null;
  personel_id: number;
  personel_ad: string;
  personel_tc?: string;
  personel_iban?: string;
  personel_iban_ad?: string;
  personel_iban_soyad?: string;
  personel_foto: string | null;
  personel_no_snapshot?: string;
  brans_snapshot?: string;
  gorev_snapshot?: string;
  departman_snapshot?: string;
  egitim_yili_id: number;
  egitim_yili_display: string;
  sube_id?: number | null;
  sube_ad?: string | null;
  gorevlendirme_id?: number | null;
  sozlesme_turu: SozlesmeTuru;
  sozlesme_turu_display: string;
  durum: SozlesmeDurumu;
  durum_display: string;
  duzenlenme_tarihi?: string | null;
  baslangic_tarihi: string;
  bitis_tarihi: string;
  brut_maas: number;
  net_maas: number;
  sgk_gun: number;
  haftalik_calisma_gun_sayisi?: number;
  haftalik_izin_gunleri?: number[];
  ders_ucreti_aktif: boolean;
  ders_ucret_tipi?: string;
  ders_birim_ucret?: number;
  toplam_calisma_suresi_ay?: number;
  toplam_sozlesme_bedeli?: number;
  auto_save_rev?: number;
  notlar: string;
  sozlesme_dosya: string | null;
  ders_ucretleri: DersUcret[];
  ucret_donemleri: UcretDonemi[];
  maas_plani?: MaasPlaniSatiri[];
  mesai_saatleri?: MesaiSaati[];
  maddeler?: SozlesmeMadde[];
  ozet?: OzetMetrikleri;
  fesih_tarihi: string | null;
  fesih_sebebi: string;
  created_at: string;
}

export interface SozlesmeFormData {
  personel_id: number;
  auto_save_rev?: number;
  sozlesme_turu: SozlesmeTuru;
  durum?: SozlesmeDurumu;
  baslangic_tarihi: string;
  bitis_tarihi: string;
  duzenlenme_tarihi?: string;
  brut_maas: number;
  net_maas: number;
  sgk_gun: number;
  ders_ucreti_aktif: boolean;
  notlar: string;
  ders_ucretleri: DersUcret[];
  ucret_donemleri: UcretDonemi[];
  iban?: string;
  iban_ad?: string;
  iban_soyad?: string;
  sube_id?: number | null;
  gorevlendirme_id?: number | null;
  personel_no_snapshot?: string;
  brans_snapshot?: string;
  gorev_snapshot?: string;
  departman_snapshot?: string;
  haftalik_calisma_gun_sayisi?: number;
  haftalik_izin_gunleri?: number[];
  ders_ucret_tipi?: string;
  ders_birim_ucret?: number;
  maas_plani?: MaasPlaniSatiri[];
  mesai_saatleri?: MesaiSaati[];
  maddeler?: SozlesmeMadde[];
}

export interface BekleyenOzelDersOzet {
  onayli_adet: number;
  onayli_tutar: number;
  taslak_adet: number;
  inceleme_adet: number;
}

export interface GelecekAvansOzet {
  yil: number;
  ay: number;
  ay_display: string;
  tutar: number;
  adet: number;
}

export interface Hakedis {
  id: number;
  sozlesme_id: number;
  personel_ad: string;
  personel_aktif?: boolean;
  personel_id: number;
  personel_iban?: string;
  personel_iban_sahibi?: string;
  eksik_iban?: boolean;
  sozlesme_turu: SozlesmeTuru;
  sozlesme_turu_display: string;
  baslangic_tarihi?: string | null;
  bitis_tarihi?: string | null;
  fesih_tarihi?: string | null;
  ay_ici_hareket?: boolean;
  yil: number;
  ay: number;
  ay_display: string;
  sabit_maas: number;
  toplam_ders_saati: number;
  yoklama_ders_saati?: number;
  /** Dönemde en az bir öğretmen yoklama kararı var (ders adedi yoklamadan gelir). */
  yoklama_isaretli?: boolean;
  planlanan_ders_saati?: number;
  ders_basi_ucret: number;
  ders_ucreti_toplam: number;
  ozel_ders_hakedis_toplam?: number;
  ozel_ders_adet?: number;
  ozel_ders_birim_ucret?: number | null;
  bekleyen_ozel_ders?: BekleyenOzelDersOzet;
  prim: number;
  fazla_mesai: number;
  ek_odeme: number;
  avans: number;
  gelecek_avans_toplam?: number;
  gelecek_avans_ozet?: GelecekAvansOzet[];
  kesintiler: number;
  brut_toplam: number;
  net_hakedis: number;
  durum: HakedisDurumu;
  durum_display: string;
  odeme_tarihi: string | null;
  finans_gider_id?: number | null;
  odeme_hesaplari?: HakedisOdemeHesabi[];
  notlar: string;
  brans?: string;
  gorev?: string;
  /** Bordro durumundan bağımsız ödeme durumu. */
  odeme_durumu?: OdemeDurumu;
  odeme_durumu_display?: string;
  odenen_tutar?: number;
  kalan_tutar?: number;
  /** Önceki dönemlerden ödenmemiş (Hesaplandı/Onaylandı) net toplamı. */
  devreden_tutar?: number;
  devreden_adet?: number;
  finans_bagli?: boolean;
  updated_at?: string | null;
}

export type OdemeDurumu = 'ODENDI' | 'BEKLIYOR' | 'ODEME_YOK' | 'IPTAL';

export type BordroKontrolSeviye = 'hata' | 'uyari' | 'bilgi';

export interface BordroKontrolKaydi {
  hakedis_id: number | null;
  sozlesme_id: number | null;
  personel_id: number | null;
  personel_ad: string;
  detay: string;
}

export interface BordroKontrolAksiyon {
  tip: 'hesapla' | 'aktar' | 'filtre' | 'link' | 'donem' | 'sozlesme' | 'personel';
  href?: string;
  yil?: number;
  ay?: number;
}

export interface BordroKontrol {
  kod: string;
  seviye: BordroKontrolSeviye;
  /** Backend onayı bu bulgu varken reddeder. */
  onay_engeli?: boolean;
  baslik: string;
  aciklama: string;
  cozum: string;
  aksiyon: BordroKontrolAksiyon;
  adet: number;
  tutar: number | null;
  kayitlar: BordroKontrolKaydi[];
}

export interface BordroSatirBulgusu {
  kod: string;
  seviye: BordroKontrolSeviye;
  onay_engeli?: boolean;
  baslik: string;
  detay: string;
}

export interface BordroKontrolSonucu {
  yil: number;
  ay: number;
  ozet: Record<BordroKontrolSeviye, number>;
  kontroller: BordroKontrol[];
  satir_bulgulari: Record<string, BordroSatirBulgusu[]>;
  olusturma: string;
}

export interface BordroIslemKaydi {
  id: number;
  islem: string;
  islem_display: string;
  aciklama: string;
  degisiklikler: { alan: string; etiket: string; eski: string | null; yeni: string | null }[];
  net_once: number | null;
  net_sonra: number | null;
  kullanici: string;
  tarih: string | null;
}

export interface HakedisOdemeHesabi {
  hesap_ad: string;
  hesap_turu: string;
  hesap_turu_ad: string;
  yontem_ad: string;
  tutar: number;
  islem_masrafi_toplam?: number;
}

export function odemeHesapMetni(lines: HakedisOdemeHesabi[] | undefined, durum?: string): string {
  if (!lines?.length) return durum === 'ODENDI' ? 'Hesap kaydı yok' : '—';
  return lines
    .map((line) => {
      const ad = [line.hesap_ad, line.hesap_turu_ad].filter(Boolean).join(' · ');
      const yontem = line.yontem_ad ? ` · ${line.yontem_ad}` : '';
      const tutar = lines.length > 1
        ? ` ${new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(line.tutar)}`
        : '';
      const masraf = Number(line.islem_masrafi_toplam || 0) > 0
        ? ` · +${new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' }).format(Number(line.islem_masrafi_toplam))} masraf`
        : '';
      return `${ad}${yontem}${tutar}${masraf}`.trim();
    })
    .join('\n');
}

export type SozlesmeListItem = Pick<Sozlesme,
  'id' | 'sozlesme_no' | 'personel_ad' | 'personel_foto' | 'brans_snapshot' | 'gorev_snapshot' |
  'egitim_yili_display' | 'sozlesme_turu' | 'durum' | 'net_maas' | 'ders_ucreti_aktif' |
  'ders_birim_ucret' | 'ders_ucret_tipi'
> & {
  baslangic_tarihi: string | null;
  bitis_tarihi: string | null;
  plan_donem_sayisi: number;
  plan_en_dusuk_net: number | null;
  plan_en_yuksek_net: number | null;
  brans_tarifesi_var: boolean;
};

export interface SozlesmeStats {
  toplam: number;
  aktif: number;
  taslak: number;
  tur_dagilimi: Record<string, number>;
  aktif_net_plan_toplami: number;
  toplam_brut_maas: number;
}

export interface HakedisStats {
  kayit_sayisi: number;
  toplam_brut: number;
  toplam_net: number;
  toplam_ders_saat: number;
  toplam_avans?: number;
  toplam_kesinti?: number;
  sifir_net_sayisi?: number;
  eksik_iban_sayisi?: number;
  ay_ici_hareket_sayisi?: number;
  bekleyen_ozel_ders?: BekleyenOzelDersOzet;
  onceki_ay?: {
    yil: number;
    ay: number;
    kayit_sayisi: number;
    toplam_brut: number;
    toplam_net: number;
    toplam_ders_saat: number;
  };
  durum_dagilimi: Record<string, number>;
}

export interface Gorevlendirme {
  id: number;
  personel_id: number;
  brans_id: number | null;
  brans_ad: string;
  gorev_ad: string;
  sube_id: number | null;
  sube_ad: string;
}

export interface HelperPersonel {
  id: number;
  ad: string;
  soyad: string;
  tam_ad: string;
  tc_kimlik_no: string;
  iban?: string;
  iban_ad?: string;
  iban_soyad?: string;
  sube_id?: number;
  fotograf?: string;
  personel_no?: string;
  /** Diğer şubede aktif sözleşme varsa uyarı bilgisi */
  diger_sube_sozlesme?: {
    sozlesme_id: number;
    sube_id: number | null;
    sube_ad: string;
    durum: string;
    durum_label?: string;
  } | null;
  uyari?: string | null;
}

export interface HelperData {
  personeller: HelperPersonel[];
  gorevlendirmeler?: Gorevlendirme[];
  branslar: { id: number; ad: string; kod: string }[];
  sozlesme_turleri: { value: string; label: string }[];
  sozlesme_durumlari: { value: string; label: string }[];
  ucret_tipleri: { value: string; label: string }[];
  ders_ucret_tipleri?: { value: string; label: string }[];
  sube_id?: number;
}

// ── Sabitler ──
export const SOZLESME_TURU_LABELS: Record<SozlesmeTuru, string> = {
  TAM_ZAMANLI: 'Tam Zamanlı (Maaşlı)',
  DERS_UCRETLI: 'Ders Ücretli',
  KARMA: 'Karma (Maaş + Ders Ücreti)',
};

export const SOZLESME_TURU_COLORS: Record<SozlesmeTuru, string> = {
  TAM_ZAMANLI: '#3b82f6',
  DERS_UCRETLI: '#8b5cf6',
  KARMA: '#f59e0b',
};

export const DURUM_LABELS: Record<SozlesmeDurumu, string> = {
  TASLAK: 'Taslak',
  AKTIF: 'Aktif',
  PASIF: 'Pasif',
  SURESI_DOLMU: 'Süresi Doldu',
  ASKIDA: 'Askıda',
  SONA_ERDI: 'Sona Erdi',
  FESHEDILDI: 'Feshedildi',
};

export const DURUM_COLORS: Record<SozlesmeDurumu, string> = {
  TASLAK: '#6b7280',
  AKTIF: '#10b981',
  PASIF: '#f59e0b',
  SURESI_DOLMU: '#6b7280',
  ASKIDA: '#f59e0b',
  SONA_ERDI: '#6b7280',
  FESHEDILDI: '#ef4444',
};

export const HAKEDIS_DURUM_COLORS: Record<HakedisDurumu, string> = {
  HESAPLANDI: '#3b82f6',
  ONAYLANDI: '#f59e0b',
  ODENDI: '#10b981',
  IPTAL: '#ef4444',
};

export const AY_ADLARI: Record<number, string> = {
  1: 'Ocak', 2: 'Şubat', 3: 'Mart', 4: 'Nisan',
  5: 'Mayıs', 6: 'Haziran', 7: 'Temmuz', 8: 'Ağustos',
  9: 'Eylül', 10: 'Ekim', 11: 'Kasım', 12: 'Aralık',
};

// ── Avans Kayıt Tipleri ──
export interface AvansKaydi {
  id: number;
  sozlesme_id: number;
  personel_ad: string;
  personel_id: number;
  tarih: string;
  tutar: number;
  aciklama: string;
  mahsup_yil: number;
  mahsup_ay: number;
  mahsup_ay_display: string;
  grup_id: string;
  finans_gider_id?: number | null;
  mahsup_durum?: string | null;
  mahsup_durum_display?: string;
  mahsup_kilitli?: boolean;
  olusturan: string | null;
  created_at: string;
}

export interface AvansFormData {
  sozlesme_id: number;
  tarih: string;
  tutar: number;
  aciklama: string;
  mahsup_yil: number;
  mahsup_ay: number;
}

// ── Personel Ödeme Geçmişi ──
export interface PersonelOdemeGecmisiSozlesme {
  id: number;
  sozlesme_no: string;
  sozlesme_turu: SozlesmeTuru;
  sozlesme_turu_display: string;
  durum: SozlesmeDurumu;
  durum_display: string;
  baslangic_tarihi: string | null;
  bitis_tarihi: string | null;
  net_maas: number;
  ders_ucreti_aktif: boolean;
  ders_birim_ucret: number;
  ders_ucret_tipi: string;
  brans: string;
  gorev: string;
}

export interface PersonelOdemeGecmisi {
  personel: {
    id: number;
    ad: string;
    soyad: string;
    tam_ad: string;
    fotograf: string | null;
    aktif_mi?: boolean;
    brans?: string;
    gorev?: string;
    sube_ad?: string;
    iban?: string;
    iban_sahibi?: string;
    eksik_iban?: boolean;
  };
  sozlesmeler?: PersonelOdemeGecmisiSozlesme[];
  hakedisler: Hakedis[];
  avanslar: AvansKaydi[];
  ozet: {
    toplam_ay: number;
    toplam_brut: number;
    toplam_net: number;
    toplam_ders_saat: number;
    toplam_sabit_maas?: number;
    toplam_ders_ucreti?: number;
    toplam_ozel_ders?: number;
    toplam_ek_kazanc?: number;
    toplam_kesinti?: number;
    toplam_avans: number;
    toplam_verilen_avans: number;
    kalan_avans?: number;
    toplam_odenecek: number;
    toplam_odenen: number;
    odenen_ay: number;
    bekleyen_ay?: number;
  };
}

// ── Finans Entegrasyonu ──
export interface GiderKategorisi {
  id: number;
  ad: string;
  ikon: string;
  renk: string;
  ust_kategori_id: number | null;
}

export interface FinansMaliHesapSecenek {
  id: number;
  ad: string;
  hesap_turu: string;
  bakiye: number;
  aktif_mi?: boolean;
  silindi_mi?: boolean;
}

export interface FinansOdemeYontemiSecenek {
  id: number;
  ad: string;
  mali_hesap_id: number | null;
  tip?: string;
}

export interface FinansMasrafTuruSecenek {
  id: number;
  ad: string;
  kesinti_turu: string;
  varsayilan_tutar: number;
}

export interface FinansIslemMasrafiPayload {
  masraf_turu_id?: number | null;
  kesinti_turu?: string;
  kesinti_tutar: string;
  kesinti_aciklama?: string;
}

export interface FinansOdemeSecenekleri {
  model_a_enabled: boolean;
  finans_write: boolean;
  finans_manage: boolean;
  gider_kategorileri: GiderKategorisi[];
  mali_hesaplar: FinansMaliHesapSecenek[];
  odeme_yontemleri: FinansOdemeYontemiSecenek[];
  masraf_turleri?: FinansMasrafTuruSecenek[];
}

export interface FinansOdemeSatiri {
  mali_hesap_id: number;
  odeme_yontemi_id: number;
  tutar: string;
  aciklama?: string;
  masraflar?: FinansIslemMasrafiPayload[];
}

export interface HakedisOdemePayload {
  odeme_tarihi: string;
  gider_kategorisi_id?: number;
  odemeler?: FinansOdemeSatiri[];
  skip_finans?: boolean;
  skip_finans_nedeni?: string;
}

export interface TopluOdemeItemPayload extends HakedisOdemePayload {
  hakedis_id: number;
}

export interface FesihData {
  fesih_sebebi: string;
  fesih_tarihi: string;
  gorevlendirmeyi_kapat?: boolean;
  personeli_pasife_al?: boolean;
}

export interface FesihEtkisi {
  sozlesme_id: number;
  personel_id: number;
  personel_aktif_mi: boolean;
  has_user_account: boolean;
  matching_assignments: Array<{
    id: number;
    rol_ad: string;
    brans_ad: string;
    sube_ad: string;
  }>;
  other_active_contracts_count: number;
  other_active_assignments_count: number;
  can_deactivate_personel: boolean;
  active_lesson_plans_count: number;
  active_lesson_plan_samples: Array<{
    id: number;
    sinif_ad: string;
    ders_ad: string;
    weekly_hours: number;
  }>;
  active_grid_cells_count: number;
}

export interface FesihMeta {
  kapatilan_gorevlendirme_sayisi: number;
  personel_pasife_alindi: boolean;
  aktif_ders_plani_sayisi: number;
  aktif_program_hucresi_sayisi: number;
  uyari: string | null;
}
