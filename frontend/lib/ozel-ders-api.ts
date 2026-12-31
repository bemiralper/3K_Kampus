import { apiFetch, getContextHeaders, resolveApiUrl } from '@/lib/api';

const BASE = '/api/ozel-ders';

export type PaketDersi = {
  id: number;
  ad: string;
  kisa_ad?: string;
  haftalik_adet?: number;
  varsayilan_sure_dk?: number;
};

export type BirebirProgramSlotOzet = {
  id: number;
  gun: number;
  baslangic: string;
  bitis: string;
  ders_id: number;
  ders_ad: string;
  ders_kisa_ad?: string;
  ogretmen_id: number;
  ogretmen_ad: string;
};

export type BirebirProgramOgretmen = {
  id: number;
  ad: string;
};

export type BirebirProgram = {
  id: number;
  kurum: number;
  sube: number;
  egitim_yili: number;
  term: number | null;
  ogrenci: number;
  ogrenci_ad: string;
  ogrenci_sinif_ad?: string | null;
  ogrenci_egitim_paketi: number | null;
  premium_paket: number | null;
  premium_paket_ad: string | null;
  ozel_ders_paket: number | null;
  ozel_ders_paket_ad: string | null;
  baslangic_tarihi: string;
  bitis_tarihi: string | null;
  zaman_baslangic?: string;
  zaman_sure_dk?: number;
  zaman_ara_dk?: number;
  zaman_ders_adet?: number;
  durum: string;
  durum_display: string;
  notlar: string;
  slot_count: number;
  islenen_ders?: number;
  islenen_dakika?: number;
  hedef_dakika_toplam?: number;
  /** Süresi dolmamış aktif slot sayısı, ders_id → adet. */
  guncel_slot_dersleri?: Record<string, number>;
  slot_ozeti?: BirebirProgramSlotOzet[];
  ogretmenler?: BirebirProgramOgretmen[];
  paket_dersleri?: PaketDersi[];
};

export type BirebirSlot = {
  id: number;
  program: number;
  gun: number;
  baslangic: string;
  bitis: string;
  sure_dk: number;
  ders: number;
  ders_ad: string;
  ders_kisa_ad?: string;
  ogretmen: number;
  ogretmen_ad: string;
  oda: number | null;
  oda_ad: string | null;
  aktif: boolean;
  baslangic_tarihi?: string | null;
  bitis_tarihi?: string | null;
  hedef_dakika?: number | null;
};

export type OturumLinkOzet = {
  id: number;
  session_date: string;
  start_time: string;
  end_time: string;
  ders_ad: string;
  ogretmen_ad: string;
  durum: string;
  durum_display: string;
  telafi_durumu: string;
  telafi_durumu_display: string;
  oturum_turu: string;
};

export type OturumBildirim = {
  id: number;
  event_key: string;
  event_label: string;
  veli_id: number;
  gonderim_tarihi: string | null;
  status: string;
  status_display: string;
  provider_message_id: string;
  failed_reason: string;
  body?: string;
  gonderildi: boolean;
};

export type OturumVeliIletisim = {
  id: number;
  ad: string;
  yakinlik: string;
  phone: string;
};

export type BirebirOturum = {
  id: number;
  program: number | null;
  source_slot?: number | null;
  session_date: string;
  start_time: string;
  end_time: string;
  sure_dk: number;
  ogrenci: number;
  ogrenci_ad: string;
  ders: number;
  ders_ad: string;
  ders_kisa_ad?: string;
  ogretmen: number;
  ogretmen_ad: string;
  oda: number | null;
  oda_ad: string | null;
  oturum_turu: string;
  oturum_turu_display: string;
  durum: string;
  durum_display: string;
  telafi_durumu: string;
  telafi_durumu_display: string;
  sebep_kodu: string;
  sebep_aciklama: string;
  sebep_display: string;
  replaces_oturum: number | null;
  kaynak_oturum?: OturumLinkOzet | null;
  telafi_oturum?: OturumLinkOzet | null;
  bildirimler?: OturumBildirim[];
  veli_iletisim?: OturumVeliIletisim[];
  ogrenci_tel?: string;
  bildirim_ozeti?: {
    count: number;
    sent_count: number;
    pending_count?: number;
    delivered_count?: number;
    read_count?: number;
    failed_count: number;
    last_status?: string;
  } | null;
  notes: string;
  has_hakedis: boolean;
  hakedis_durum?: string | null;
  /** Yalnızca oluşturma / öğretmen değişimi yanıtında; kayıtta tutulmaz. */
  warnings?: string[];
};

export type SetOturumDurumPayload = {
  durum: string;
  notes?: string;
  sebep_kodu?: string;
  sebep_aciklama?: string;
  telafi_durumu?: string;
  send_whatsapp?: boolean;
  /** Yalnızca WhatsApp "Ek bilgi" satırına gider; iç not (notes) veliye gönderilmez. */
  veli_notu?: string;
};

export type BirebirHakedis = {
  id: number;
  oturum: number;
  ogretmen: number;
  ogretmen_ad: string;
  ders: number;
  ders_ad: string;
  ders_kisa_ad?: string;
  tarih: string;
  sure_dk: number;
  birim_ucret: number;
  tutar: number;
  aciklama: string;
  durum: string;
  durum_display: string;
  aylik_hakedis: number | null;
  aylik_hakedis_durum?: string | null;
  aylik_hakedis_durum_display?: string;
  hesap_detayi?: { ucret_tipi?: string; ucretli_dakika?: number; sozlesme_id?: number; tarife_id?: number; kural_id?: number; mesai_modu?: string };
  islem_gecmisi?: { islem: string; kullanici_id: number | null; kullanici_ad?: string; zaman: string; gerekce: string }[];
  manuel_iptal?: boolean;
  session_date?: string | null;
  start_time?: string;
  end_time?: string | null;
  oturum_turu?: string | null;
  oturum_turu_display?: string;
  oturum_durumu?: string | null;
  oturum_durumu_display?: string;
  ogrenci?: number;
  ogrenci_ad?: string;
};

export type HakedisAcikDonem = {
  yil: number;
  ay: number;
  taslak_count: number;
  taslak_total: number;
  inceleme_count: number;
  onayli_count: number;
  onayli_total: number;
  missing_count: number;
};

export type PremiumKota = {
  id: number;
  premium_paket: number;
  ders: number;
  ders_ad: string;
  haftalik_adet: number;
  varsayilan_sure_dk: number;
};

export type OzelDersTatil = {
  date: string;
  title: string;
  bitis: string;
  holiday_key?: string;
  source?: 'resmi' | 'manuel' | string;
  ozel_ders_aktif?: boolean;
};

export type ResmiTatilGun = {
  date: string;
  title: string;
  holiday_key: string;
  year: number;
  synced: boolean;
  ozel_ders_aktif: boolean;
  mode: 'tatil' | 'devam' | string;
};

export type ResmiTatilYearData = {
  year: number;
  available_years: number[];
  synced_count: number;
  source?: 'google' | 'fallback' | string;
  days: ResmiTatilGun[];
};

export type MaterializeResult = {
  created: number;
  skipped_holiday: number;
  skipped_existing: number;
  skipped_conflict: number;
  holiday_dates: string[];
  warnings?: unknown[];
};

async function unwrap<T>(res: { success?: boolean; data?: T; error?: string }): Promise<T> {
  if (!res || res.success === false) {
    throw new Error(res?.error || 'İstek başarısız');
  }
  return res.data as T;
}

/** Sunucu uyarılarını (öğretmen çakışması, izin günü…) dönen kayda ekler. */
async function unwrapWithWarnings(res: {
  success?: boolean;
  data?: BirebirOturum;
  error?: string;
  warnings?: unknown[];
}): Promise<BirebirOturum> {
  const data = await unwrap(res);
  const warnings = (res.warnings || [])
    .map((w) => (w && typeof w === 'object' ? String((w as { message?: unknown }).message || '') : String(w || '')))
    .filter(Boolean);
  return warnings.length ? { ...data, warnings } : data;
}

/** "Kaydedildi" mesajına sunucu uyarılarını ekler. */
export function withWarningText(message: string, o: { warnings?: string[] } | null | undefined): string {
  return o?.warnings?.length ? `${message} Uyarı: ${o.warnings.join(' · ')}` : message;
}

function withQuery(path: string, params?: Record<string, string | number | undefined>) {
  const qs = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v != null && v !== '') qs.set(k, String(v));
    });
  }
  const q = qs.toString();
  return q ? `${path}?${q}` : path;
}

export type OzelDersTeacher = {
  id: number;
  name: string;
  brans_ad?: string;
  ders_ids?: number[];
};

export type OzelDersOda = {
  id: number;
  ad: string;
  kapasite?: number | null;
  oda_turu?: string;
};

export type OzelDersMeta = {
  teachers: OzelDersTeacher[];
  dersler: { id: number; ad: string; kod: string; kisa_ad?: string }[];
  odalar?: OzelDersOda[];
};

export async function fetchOzelDersMeta() {
  const res = await apiFetch<OzelDersMeta>(`${BASE}/meta/`);
  return unwrap(res);
}

export async function fetchProgramlar(params?: Record<string, string | number | undefined>) {
  const res = await apiFetch<BirebirProgram[]>(withQuery(`${BASE}/programlar/`, params));
  return unwrap(res);
}

export async function createProgram(body: Record<string, unknown>) {
  const res = await apiFetch<BirebirProgram>(`${BASE}/programlar/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function syncProgramlar(egitim_yili_id?: number | null) {
  const res = await apiFetch<{ created: number; updated: number; skipped: number; noop: number }>(
    `${BASE}/programlar/sync/`,
    {
      method: 'POST',
      body: JSON.stringify({ egitim_yili_id: egitim_yili_id || undefined }),
    },
  );
  return unwrap(res);
}

/**
 * Kısa ad: Eğitim Tanımları’ndaki kisa_ad varsa onu kullan;
 * yoksa Fizik-1 / Fizik 2 / Matematik_1 → Fizik / Matematik gibi türet.
 */
export function deriveKisaAd(fullName: string): string {
  const full = (fullName || '').trim();
  if (!full) return '';
  const m = full.match(/^(.*?)[\s\-_/]+(?:\d+|[ivxlcdm]+)$/i);
  if (m?.[1]?.trim()) return m[1].trim();
  return full;
}

export function resolveDersLabel(
  item: { ders_ad?: string; ders_kisa_ad?: string; ad?: string; kisa_ad?: string },
  useKisaAd: boolean,
): string {
  const full = (item.ders_ad || item.ad || '').trim();
  const explicit = (item.ders_kisa_ad || item.kisa_ad || '').trim();
  if (useKisaAd) return explicit || deriveKisaAd(full) || full || '—';
  return full || explicit || '—';
}

export async function updateProgram(id: number, body: Record<string, unknown>) {
  const res = await apiFetch<BirebirProgram>(`${BASE}/programlar/${id}/`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function fetchSlots(programId: number) {
  const res = await apiFetch<BirebirSlot[]>(`${BASE}/programlar/${programId}/slots/`);
  return unwrap(res);
}

export async function createSlot(programId: number, body: Record<string, unknown>) {
  const res = await apiFetch<BirebirSlot>(`${BASE}/programlar/${programId}/slots/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function updateSlot(slotId: number, body: Record<string, unknown>) {
  const res = await apiFetch<BirebirSlot>(`${BASE}/slots/${slotId}/`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function swapSlots(slotAId: number, slotBId: number) {
  const res = await apiFetch<BirebirSlot[]>(`${BASE}/slots/swap/`, {
    method: 'POST',
    body: JSON.stringify({ slot_a_id: slotAId, slot_b_id: slotBId }),
  });
  return unwrap(res);
}

export async function deleteSlot(slotId: number) {
  const res = await apiFetch<unknown>(`${BASE}/slots/${slotId}/`, { method: 'DELETE' });
  if (!res.success) throw new Error(res.error || 'Silinemedi');
}

export async function endSlotEarly(slotId: number, bitis_tarihi?: string) {
  const res = await apiFetch<BirebirSlot>(`${BASE}/slots/${slotId}/erken-bitir/`, {
    method: 'POST',
    body: JSON.stringify(bitis_tarihi ? { bitis_tarihi } : {}),
  });
  return unwrap(res);
}

export async function ensureOturumlar(
  start_date: string,
  end_date: string,
  ogrenci_id?: number,
) {
  const res = await apiFetch<{ created: number; updated: number; programs: number }>(
    `${BASE}/oturumlar/ensure/`,
    {
      method: 'POST',
      body: JSON.stringify({
        start_date,
        end_date,
        ...(ogrenci_id ? { ogrenci_id } : {}),
      }),
    },
  );
  return unwrap(res);
}

export async function materializeProgram(
  programId: number,
  start_date: string,
  end_date: string,
): Promise<MaterializeResult> {
  const res = await apiFetch<MaterializeResult>(
    `${BASE}/programlar/${programId}/materialize/`,
    { method: 'POST', body: JSON.stringify({ start_date, end_date }) },
  );
  return unwrap(res);
}

export async function fetchTatiller(start_date: string, end_date: string) {
  const res = await apiFetch<OzelDersTatil[]>(
    withQuery(`${BASE}/tatiller/`, { start_date, end_date }),
  );
  return unwrap(res);
}

/** @deprecated Takvim API kullanın — `/takvim/api/resmi-tatiller/` */
export async function fetchResmiTatiller(year: number) {
  const res = await apiFetch<ResmiTatilYearData>(
    withQuery('/takvim/api/resmi-tatiller/', { year }),
  );
  return unwrap(res);
}

/** @deprecated Takvim API kullanın — `/takvim/api/resmi-tatiller/` */
export async function syncResmiTatiller(year?: number) {
  const res = await apiFetch<{
    created: number;
    updated: number;
    restored: number;
    years: number[];
    source?: string;
  }>('/takvim/api/resmi-tatiller/', {
    method: 'POST',
    body: JSON.stringify({ year: year || undefined }),
  });
  return unwrap(res);
}

/** @deprecated Takvim API kullanın — `/takvim/api/resmi-tatiller/karar/` */
export async function setResmiTatilKarar(body: {
  holiday_key: string;
  date: string;
  ozel_ders_aktif: boolean;
}) {
  const res = await apiFetch<ResmiTatilGun>('/takvim/api/resmi-tatiller/karar/', {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function fetchOturumlar(params?: Record<string, string | number | undefined>) {
  const res = await apiFetch<BirebirOturum[]>(withQuery(`${BASE}/oturumlar/`, params));
  return unwrap(res);
}

export async function fetchOgrenciOzelDersOzet(
  ogrenciId: number,
  params?: { egitim_yili_id?: number },
) {
  const res = await apiFetch<Record<string, unknown>>(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ozet/`, params),
  );
  return unwrap(res);
}

export type DersOzetKirilimi = {
  ders_id: number;
  ders_ad: string;
  ders_kisa_ad?: string;
  planlanan_ders: number;
  islenen_ders: number;
  kalan_ders: number;
  telafi_ders: number;
  ek_ders: number;
  iptal_ders: number;
  hedef_dakika?: number | null;
  kullanilan_dakika?: number | null;
  kalan_dakika?: number | null;
};

export type OgrenciPaketOzeti = { id: number; ad: string };

export type OgrenciDonemOzeti = {
  ogrenci_id: number;
  ogrenci_ad: string;
  sinif_ad: string | null;
  donem: { baslangic: string; bitis: string };
  program_ids: number[];
  ozet: {
    /** Ders adedi — dakika/saat değil. 1 oturum/1 şablon tekrarı = 1 ders. */
    planlanan_ders: number;
    islenen_ders: number;
    kalan_ders: number;
    telafi_ders: number;
    ek_ders: number;
    iptal_ders: number;
    tatil_gun_sayisi: number;
    tatilden_dusulen_ders: number;
  };
  /** Bir öğrencinin birden fazla dersi/paketi olabilir — ders bazında kırılım. */
  dersler: DersOzetKirilimi[];
  tatiller?: DonemTatilGun[];
  tatil_carpmalari?: TatilCarpma[];
  /** Öğrencinin bu dönemdeki tüm aktif paket/programları (tek bir ad değil). */
  paketler: OgrenciPaketOzeti[];
  paket: { program_sayisi: number };
  zaman: {
    baslangic: string;
    sure_dk: number;
    ara_dk: number;
    ders_adet: number;
  };
};

async function downloadPdfFrom(path: string, fallbackName: string, fallbackError = 'PDF indirilemedi') {
  const res = await fetch(resolveApiUrl(path), {
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) {
    let message = fallbackError;
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
    } catch {
      /* binary */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const match = /filename="?([^"]+)"?/.exec(cd);
  const filename = match?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadHaftalikProgramPdf(
  ogrenciId: number,
  startDate?: string,
  endDate?: string,
) {
  await downloadPdfFrom(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/haftalik-program/pdf/`, {
      start_date: startDate,
      end_date: endDate,
    }),
    `ozel-ders-program-${ogrenciId}.pdf`,
  );
}

export async function downloadDersOzetiPdf(
  ogrenciId: number,
  startDate?: string,
  endDate?: string,
) {
  await downloadPdfFrom(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ders-ozeti/pdf/`, {
      start_date: startDate,
      end_date: endDate,
    }),
    `ders-ozeti-${ogrenciId}.pdf`,
  );
}

export async function downloadDersGecmisPdf(
  ogrenciId: number,
  dersId: number,
  startDate?: string,
  endDate?: string,
) {
  await downloadPdfFrom(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ders/${dersId}/gecmis/pdf/`, {
      start_date: startDate,
      end_date: endDate,
    }),
    `ders-gecmis-${ogrenciId}-${dersId}.pdf`,
  );
}

export type HaftalikProgramRecipient = {
  recipient_type: 'veli' | 'ogrenci' | string;
  ogrenci_id: number;
  veli_id: number | null;
  display_name: string;
  telefon: string;
  body: string;
  skip_reason: string;
};

export type HaftalikProgramTemplateInfo = {
  recipient_type: string;
  meta_name: string;
  meta_status: string;
  meta_usable: boolean;
  app_template: string;
  has_catalog_body: boolean;
};

export type HaftalikProgramPreview = {
  ogrenci_id: number;
  ogrenci_ad: string;
  pdf_baslik: string;
  slot_count: number;
  paketler: string[];
  recipients: HaftalikProgramRecipient[];
  templates: {
    veli: HaftalikProgramTemplateInfo;
    ogrenci: HaftalikProgramTemplateInfo;
  };
  send_mode: 'meta_template' | 'document' | string;
  has_template: boolean;
  event_key: string;
  event_label: string;
};

export type HaftalikProgramSendResult = {
  veli_sent: number;
  ogrenci_sent: number;
  skipped: number;
  errors: string[];
  filename: string;
};

export async function previewHaftalikProgramWhatsApp(ogrenciId: number) {
  const res = await apiFetch<HaftalikProgramPreview>(
    `${BASE}/ogrenci/${ogrenciId}/haftalik-program/onizleme/`,
  );
  return unwrap(res);
}

export async function sendHaftalikProgramWhatsApp(
  ogrenciId: number,
  opts?: {
    send_veli?: boolean;
    send_ogrenci?: boolean;
    veli_ids?: number[];
    include_student?: boolean;
  },
) {
  const res = await apiFetch<HaftalikProgramSendResult>(
    `${BASE}/ogrenci/${ogrenciId}/haftalik-program/gonder/`,
    {
      method: 'POST',
      body: JSON.stringify({
        send_veli: opts?.send_veli !== false,
        send_ogrenci: opts?.send_ogrenci !== false,
        veli_ids: opts?.veli_ids,
        include_student: opts?.include_student,
      }),
    },
  );
  return unwrap(res);
}

export async function previewDersOzetWhatsApp(
  ogrenciId: number,
  startDate?: string,
  endDate?: string,
) {
  const res = await apiFetch<HaftalikProgramPreview>(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ders-ozeti/onizleme/`, {
      start_date: startDate,
      end_date: endDate,
    }),
  );
  return unwrap(res);
}

export async function sendDersOzetWhatsApp(
  ogrenciId: number,
  opts?: {
    send_veli?: boolean;
    send_ogrenci?: boolean;
    veli_ids?: number[];
    include_student?: boolean;
    start_date?: string;
    end_date?: string;
  },
) {
  const res = await apiFetch<HaftalikProgramSendResult>(
    `${BASE}/ogrenci/${ogrenciId}/ders-ozeti/gonder/`,
    {
      method: 'POST',
      body: JSON.stringify({
        send_veli: opts?.send_veli !== false,
        send_ogrenci: opts?.send_ogrenci !== false,
        veli_ids: opts?.veli_ids,
        include_student: opts?.include_student,
        start_date: opts?.start_date,
        end_date: opts?.end_date,
      }),
    },
  );
  return unwrap(res);
}

export type DonemTatilGun = {
  date: string;
  title: string;
  bitis?: string;
  holiday_key: string;
  source: string;
  ozel_ders_aktif?: boolean;
};

export type TatilCarpma = {
  slot_id: number;
  ders_id: number;
  ders_ad: string;
  tarih: string;
  tarih_label: string;
  saat: string;
  ogretmen_ad: string;
  tatil_baslik: string;
  holiday_key: string;
  tatil_source: string;
  tatil_mode: 'tatil' | 'devam' | string;
  oturum_id: number | null;
  can_toggle_tatil: boolean;
};

export type DersGecmisKayit = {
  id: number | string;
  tarih: string;
  tarih_label: string;
  saat: string;
  durum: string;
  durum_kod: string;
  tur: string;
  tur_kod: string;
  ogretmen_ad: string;
  oda_ad: string;
  telafi_durumu: string;
  sebep: string;
  notlar: string;
  aciklama: string;
  tatil_gun?: boolean;
  tatil_baslik?: string;
  holiday_key?: string;
  tatil_mode?: 'tatil' | 'devam' | string;
  can_toggle_tatil?: boolean;
  virtual?: boolean;
  slot_id?: number | null;
};

export type DersGecmisPayload = {
  ogrenci_id: number;
  ogrenci_ad: string;
  ders_id: number;
  ders_ad: string;
  donem: { baslangic: string; bitis: string };
  donem_label: string;
  ders_ozet: DersOzetKirilimi;
  kayitlar: DersGecmisKayit[];
};

export async function previewDersGecmisWhatsApp(
  ogrenciId: number,
  dersId: number,
  startDate?: string,
  endDate?: string,
) {
  const res = await apiFetch<HaftalikProgramPreview>(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ders/${dersId}/gecmis/onizleme/`, {
      start_date: startDate,
      end_date: endDate,
    }),
  );
  return unwrap(res);
}

export async function sendDersGecmisWhatsApp(
  ogrenciId: number,
  dersId: number,
  opts?: {
    send_veli?: boolean;
    send_ogrenci?: boolean;
    veli_ids?: number[];
    include_student?: boolean;
    start_date?: string;
    end_date?: string;
  },
) {
  const res = await apiFetch<HaftalikProgramSendResult>(
    `${BASE}/ogrenci/${ogrenciId}/ders/${dersId}/gecmis/gonder/`,
    {
      method: 'POST',
      body: JSON.stringify({
        send_veli: opts?.send_veli !== false,
        send_ogrenci: opts?.send_ogrenci !== false,
        veli_ids: opts?.veli_ids,
        include_student: opts?.include_student,
        start_date: opts?.start_date,
        end_date: opts?.end_date,
      }),
    },
  );
  return unwrap(res);
}

export async function setDersTatilKarar(
  ogrenciId: number,
  dersId: number,
  opts: { date: string; mode: 'tatil' | 'devam' },
) {
  const res = await apiFetch<{
    date: string;
    ders_id: number;
    mode: string;
    message: string;
  }>(`${BASE}/ogrenci/${ogrenciId}/ders/${dersId}/gecmis/tatil/`, {
    method: 'POST',
    body: JSON.stringify(opts),
  });
  return unwrap(res);
}

export async function fetchDersGecmis(
  ogrenciId: number,
  dersId: number,
  startDate?: string,
  endDate?: string,
) {
  const res = await apiFetch<DersGecmisPayload>(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ders/${dersId}/gecmis/`, {
      start_date: startDate,
      end_date: endDate,
    }),
  );
  return unwrap(res);
}

export async function fetchOgrenciDonemOzeti(
  ogrenciId: number,
  start_date?: string,
  end_date?: string,
) {
  const res = await apiFetch<OgrenciDonemOzeti>(
    withQuery(`${BASE}/ogrenci/${ogrenciId}/ozet-donem/`, {
      start_date,
      end_date,
    }),
  );
  return unwrap(res);
}

export async function createOturum(body: Record<string, unknown>) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrapWithWarnings(res);
}

export async function setOturumDurum(
  id: number,
  durumOrPayload: string | SetOturumDurumPayload,
  notes?: string,
) {
  const body: SetOturumDurumPayload =
    typeof durumOrPayload === 'string'
      ? { durum: durumOrPayload, notes }
      : durumOrPayload;
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/durum/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrap(res);
}

export async function changeOturumOgretmen(id: number, ogretmen_id: number) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/ogretmen/`, {
    method: 'POST',
    body: JSON.stringify({ ogretmen_id }),
  });
  return unwrapWithWarnings(res);
}

export async function fetchOturum(id: number) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/`);
  return unwrap(res);
}

export async function createTelafi(id: number, body: Record<string, unknown>) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/telafi/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return unwrapWithWarnings(res);
}

export async function vazgecTelafi(id: number, gerekce?: string) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/telafi-vazgec/`, {
    method: 'POST',
    body: JSON.stringify(gerekce ? { gerekce } : {}),
  });
  return unwrap(res);
}

export async function geriAlTelafiVazgec(id: number) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/telafi-geri-al/`, {
    method: 'POST',
    body: '{}',
  });
  return unwrap(res);
}

export async function vazgecTelafiToplu(ids: number[], gerekce?: string) {
  const res = await apiFetch<{ count: number; ids: number[] }>(`${BASE}/oturumlar/telafi-vazgec/`, {
    method: 'POST',
    body: JSON.stringify(gerekce ? { ids, gerekce } : { ids }),
  });
  return unwrap(res);
}

type HakedisQuery = Record<string, string | number | undefined>;
export type HakedisTransferLine = {
  ogretmen: string; sozlesme_id?: number; bordro_id?: number | null;
  adet?: number; tutar: string; neden: string; hakedis_id?: number;
};
export type HakedisTransferPreview = { satirlar: HakedisTransferLine[]; engeller: HakedisTransferLine[] };

export type HakedisTeacherSummary = {
  ogretmen: number;
  ogretmen_ad: string;
  dersler: { ad: string; kisa_ad?: string }[];
  count: number;
  sure_dk: number;
  taslak: number;
  inceleme: number;
  onayli: number;
  bordro: number;
  tutar: number;
};

type HakedisPagination = {
  page: number; filtered_count: number; period_count: number; filtered_total: number; period_total: number;
  counts: Record<string, number>; approved_for_transfer: number;
  teachers: [number, string][]; students: [number, string][];
  lessons: [number, { ad: string; kisa_ad?: string }][];
  teacher_summary?: HakedisTeacherSummary[];
  cutoff_date?: string | null;
};

export type HakedisAyar = {
  baslangic_tarihi: string | null;
  scope: 'sube' | 'kurum' | 'none';
  can_manage: boolean;
};

export async function fetchHakedisPage(params: HakedisQuery) {
  const res = await apiFetch<BirebirHakedis[]>(withQuery(`${BASE}/hakedis/`, params)) as Awaited<ReturnType<typeof apiFetch<BirebirHakedis[]>>> & { cutoff_date?: string | null };
  return {
    rows: await unwrap(res),
    pagination: res.pagination as HakedisPagination | undefined,
    capabilities: res.capabilities as { can_manage: boolean; can_approve: boolean } | undefined,
    cutoffDate: res.cutoff_date ?? (res.pagination as HakedisPagination | undefined)?.cutoff_date ?? null,
  };
}

export async function fetchHakedisAyar() {
  return unwrap(await apiFetch<HakedisAyar>(`${BASE}/hakedis/ayar/`));
}

export async function saveHakedisAyar(payload: {
  baslangic_tarihi: string | null;
  scope: 'sube' | 'kurum';
}) {
  return unwrap(await apiFetch<HakedisAyar>(`${BASE}/hakedis/ayar/`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  }));
}

export async function fetchHakedis(params: HakedisQuery) {
  return (await fetchHakedisPage(params)).rows;
}

async function postHakedis<T>(action: string, payload: object) {
  return unwrap(await apiFetch<T>(`${BASE}/hakedis/${action}/`, {
    method: 'POST', body: JSON.stringify(payload),
  }));
}

export function bulkApproveHakedis(ids: number[]) {
  return postHakedis<{ id: number; ok: boolean; error?: string }[]>('toplu-onayla', { ids });
}

export function changeHakedisDecision(id: number, gerekce: string, action: 'cancel' | 'undo' | 'restore') {
  return postHakedis<BirebirHakedis>(`${id}/${{ cancel: 'iptal', undo: 'onay-geri-al', restore: 'iptal-geri-al' }[action]}`, { gerekce });
}

export function recalculateHakedis(sessionId: number) {
  return postHakedis<BirebirHakedis>(`oturum/${sessionId}/hesapla`, {});
}

export function previewHakedisTransfer(yil: number, ay: number, ogretmen_id?: number) {
  return postHakedis<HakedisTransferPreview>('bordro-onizleme', { yil, ay, ogretmen_id });
}

export function bordroAktar(yil: number, ay: number, ogretmen_id?: number) {
  return postHakedis<{ hakedis_linked: number; bordro_updated: number }>(
    'bordro-aktar', { yil, ay, ogretmen_id },
  );
}

export function downloadHakedisReport(params: HakedisQuery, format: 'pdf' | 'xlsx') {
  return downloadPdfFrom(withQuery(`${BASE}/hakedis/`, { ...params, format }), `hakedis.${format}`, 'Hakediş raporu indirilemedi');
}

export async function fetchHakedisForBordro(aylikHakedisId: number) {
  const res = await apiFetch<BirebirHakedis[]>(`${BASE}/hakedis/bordro/${aylikHakedisId}/`);
  return unwrap(res);
}

export async function fetchHakedisAcikDonemler(excludeYil?: number, excludeAy?: number) {
  const res = await apiFetch<HakedisAcikDonem[]>(
    withQuery(`${BASE}/hakedis/acik-donemler/`, {
      exclude_yil: excludeYil,
      exclude_ay: excludeAy,
    }),
  );
  return unwrap(res);
}

export async function unapplyBordroHakedis(aylikHakedisId: number) {
  const res = await apiFetch<{ geri_alinan: number; aylik_hakedis_id: number }>(
    `${BASE}/hakedis/bordro/${aylikHakedisId}/geri-al/`,
    { method: 'POST', body: JSON.stringify({}) },
  );
  return unwrap(res);
}

export async function fetchPremiumKota(premiumPaketId: number) {
  const res = await apiFetch<PremiumKota[]>(`${BASE}/premium-paketler/${premiumPaketId}/kota/`);
  return unwrap(res);
}

export async function setPremiumKota(
  premiumPaketId: number,
  kotalar: { ders_id: number; haftalik_adet: number; varsayilan_sure_dk: number }[],
) {
  const res = await apiFetch<PremiumKota[]>(`${BASE}/premium-paketler/${premiumPaketId}/kota/`, {
    method: 'PUT',
    body: JSON.stringify({ kotalar }),
  });
  return unwrap(res);
}

export async function suggestPremiumSlots(premiumPaketId: number) {
  const res = await apiFetch<Record<string, unknown>[]>(
    `${BASE}/premium-paketler/${premiumPaketId}/kota/suggest/`,
  );
  return unwrap(res);
}

export async function fetchEffectiveUcretRules() {
  return unwrap(await apiFetch<{
    id: number | null; oturum: string; sozlesme: string; mesai: string; online: boolean; kaynak: string;
  }[]>(`${BASE}/ucret-kurallari/`));
}

export async function seedUcretKurallari(scope: 'global' | 'kurum' | 'sube' = 'kurum') {
  const res = await apiFetch<{ created: number }>(`${BASE}/ucret-kurallari/seed/`, {
    method: 'POST',
    body: JSON.stringify({ scope }),
  });
  return unwrap(res);
}

export const OTURUM_DURUMLARI = [
  { value: 'PLANLANDI', label: 'Planlandı', color: '#64748b' },
  { value: 'ISLENDI', label: 'İşlendi', color: '#16a34a' },
  { value: 'ONLINE', label: 'Online', color: '#2563eb' },
  { value: 'OGRETMEN_GELMEDI', label: 'Öğretmen Gelmedi', color: '#db2777' },
  { value: 'OGRENCI_GELMEDI', label: 'Öğrenci Gelmedi', color: '#ca8a04' },
  { value: 'IPTAL', label: 'İptal', color: '#dc2626' },
] as const;

export const TELAFI_DURUMLARI = [
  { value: 'GEREKMIYOR', label: 'Telafi Gerekmiyor', color: '#64748b' },
  { value: 'BEKLENIYOR', label: 'Telafi Bekleniyor', color: '#ea580c' },
  { value: 'PLANLANDI', label: 'Telafi Planlandı', color: '#2563eb' },
  { value: 'EDILDI', label: 'Telafi Edildi', color: '#16a34a' },
  { value: 'VAZGECILDI', label: 'Telafiden Vazgeçildi', color: '#64748b' },
] as const;

export const GUN_LABELS = ['', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export type TeacherOccupancyBlock = {
  start_time: string;
  end_time: string;
  kind: 'ozel' | 'sinif';
  title: string;
};

export type BulkRecalculateGap = {
  ogretmen_id: number;
  ogretmen_ad: string;
  reason: string;
  count: number;
};

export type BulkRecalculateResult = {
  total_checked: number;
  resolved_count: number;
  still_review_count: number;
  free_count: number;
  gap_summary: BulkRecalculateGap[];
};

export type OturumOzetSayac = {
  overdue_pending_count: number;
  past_day_overdue_count: number;
  today_past_pending_count: number;
  oldest_overdue_date: string | null;
  today_total: number;
  today_pending_count: number;
  today_done_count: number;
  telafi_pending_count: number;
};

export type TelafiSlotOneri = {
  session_date: string;
  start_time: string;
  end_time: string;
  sure_dk: string;
};

export type UpdateOturumPayload = {
  session_date?: string;
  start_time?: string;
  end_time?: string;
  ogretmen_id?: number;
  oda_id?: number | null;
  notes?: string;
};

export async function fetchOturumOzet(egitim_yili_id?: number | null) {
  const res = await apiFetch<OturumOzetSayac>(
    withQuery(`${BASE}/oturumlar/ozet/`, { egitim_yili_id: egitim_yili_id ?? undefined }),
  );
  return unwrap(res);
}

export async function updateOturum(id: number, body: UpdateOturumPayload) {
  const res = await apiFetch<BirebirOturum>(`${BASE}/oturumlar/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
  return unwrapWithWarnings(res);
}

export async function topluChangeOturumOgretmen(ids: number[], ogretmen_id: number) {
  const res = await apiFetch<{ updated_count: number; sessions: BirebirOturum[] }>(
    `${BASE}/oturumlar/toplu-ogretmen/`,
    {
      method: 'POST',
      body: JSON.stringify({ ids, ogretmen_id }),
    },
  );
  const data = await unwrap(res);
  const rawWarnings = Array.isArray(res.warnings) ? (res.warnings as unknown[]) : [];
  const warnings = rawWarnings
    .map((w) => (w && typeof w === 'object' ? String((w as { message?: unknown }).message || '') : String(w || '')))
    .filter(Boolean);
  return { ...data, warnings };
}

export async function fetchTelafiOnerileri(
  id: number,
  limit = 5,
  ogretmenId?: number | null,
) {
  const res = await apiFetch<TelafiSlotOneri[]>(
    withQuery(`${BASE}/oturumlar/${id}/telafi-onerileri/`, {
      limit,
      ...(ogretmenId ? { ogretmen_id: ogretmenId } : {}),
    }),
  );
  return unwrap(res);
}

export async function eskiOturumlariKapat(params: {
  before_date: string;
  egitim_yili_id?: number | null;
  reason_note?: string;
  dry_run?: boolean;
}) {
  const res = await apiFetch<{
    count: number;
    closed_count: number;
    before_date: string;
    dry_run: boolean;
  }>(`${BASE}/oturumlar/eski-kapat/`, {
    method: 'POST',
    body: JSON.stringify(params),
  });
  return unwrap(res);
}

export async function topluSetOturumDurum(
  ids: number[],
  durum: 'ISLENDI' | 'ONLINE' = 'ISLENDI',
  notes?: string,
  send_whatsapp = false,
) {
  const res = await apiFetch<{ updated_count: number; sessions: BirebirOturum[] }>(
    `${BASE}/oturumlar/toplu-durum/`,
    {
      method: 'POST',
      body: JSON.stringify({ ids, durum, send_whatsapp, ...(notes ? { notes } : {}) }),
    },
  );
  return unwrap(res);
}

export async function fetchTeacherDayOccupancy(params: {
  ogretmen_id: number;
  gun?: number;
  date?: string;
}) {
  const res = await apiFetch<TeacherOccupancyBlock[]>(
    withQuery(`${BASE}/ogretmen-gunluk/`, params),
  );
  return unwrap(res);
}

export async function bulkRecalculateHakedis(params: {
  yil: number;
  ay: number;
  ogretmen_id?: number;
  include_all_open?: boolean;
}) {
  const res = await apiFetch<BulkRecalculateResult>(
    `${BASE}/hakedis/toplu-hesapla/`,
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
  );
  return unwrap(res);
}
