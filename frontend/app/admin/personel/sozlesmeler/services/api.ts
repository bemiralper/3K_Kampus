/* ═══════════════════════════════════════════
   Personel Sözleşmeleri — API Servisi
   ═══════════════════════════════════════════ */
import { apiGet, apiPost, apiPut, apiDelete, apiFetch, resolveApiUrl, getContextHeaders, type ApiResponse } from '@/lib/api';
import { downloadPdfBlob } from '@/lib/download-file';
import type {
  Sozlesme, SozlesmeFormData, SozlesmeListItem, SozlesmeStats, Hakedis, HakedisStats, HelperData,
  AvansKaydi, PersonelOdemeGecmisi, GiderKategorisi, FesihData, FesihEtkisi, FesihMeta, OzetMetrikleri,
  FinansOdemeSecenekleri, HakedisOdemePayload, TopluOdemeItemPayload,
  BordroKontrolSonucu, BordroIslemKaydi,
} from '../types';

const BASE = '/personel/api/sozlesmeler';

// ── Sözleşmeler ──

export function fetchSozlesmeler(filters: Record<string, string>, signal?: AbortSignal) {
  const params = new URLSearchParams({ ...filters, gorunum: 'liste' });
  return apiGet<SozlesmeListItem[]>(`${BASE}/?${params}`, { signal });
}

export async function fetchSozlesme(id: number, signal?: AbortSignal): Promise<ApiResponse<Sozlesme>> {
  return apiGet<Sozlesme>(`${BASE}/${id}/`, { signal, cache: 'no-store' });
}

export async function createSozlesme(data: SozlesmeFormData): Promise<ApiResponse<Sozlesme>> {
  return apiPost<Sozlesme>(`${BASE}/`, data);
}

export async function updateSozlesme(id: number, data: Partial<SozlesmeFormData>): Promise<ApiResponse<Sozlesme>> {
  return apiPut<Sozlesme>(`${BASE}/${id}/`, data);
}

export async function saveTaslak(id: number, data: Partial<SozlesmeFormData>): Promise<ApiResponse<Sozlesme>> {
  return apiPut<Sozlesme>(`${BASE}/${id}/taslak/`, { ...data, durum: 'TASLAK' });
}

export async function previewHesap(payload: Partial<SozlesmeFormData>, signal?: AbortSignal): Promise<ApiResponse<OzetMetrikleri>> {
  return apiPost<OzetMetrikleri>(`${BASE}/preview-hesap/`, payload, { signal });
}

export function fetchSozlesmePdf(id: number, signal?: AbortSignal) {
  return fetchPdf(`${BASE}/${id}/pdf/`, `personel_sozlesme_${id}.pdf`, signal);
}

export function downloadSozlesmePdf(id: number) {
  return downloadPdf(`${BASE}/${id}/pdf/`, `personel_sozlesme_${id}.pdf`);
}

export async function deleteSozlesme(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`${BASE}/${id}/`);
}

export async function fetchSozlesmeFesihEtkisi(id: number, signal?: AbortSignal): Promise<ApiResponse<FesihEtkisi>> {
  return apiGet<FesihEtkisi>(`${BASE}/${id}/fesih-etkisi/`, { signal, cache: 'no-store' });
}

export async function changeSozlesmeDurum(
  id: number,
  durum: string,
  fesihData?: FesihData,
): Promise<ApiResponse<Sozlesme> & { meta?: FesihMeta }> {
  return apiPost<Sozlesme>(`${BASE}/${id}/durum/`, { durum, ...fesihData }) as Promise<ApiResponse<Sozlesme> & { meta?: FesihMeta }>;
}

export async function fetchSozlesmeStats(filters?: Record<string, string>, signal?: AbortSignal): Promise<ApiResponse<SozlesmeStats>> {
  const qs = filters ? `?${new URLSearchParams(filters).toString()}` : '';
  return apiGet<SozlesmeStats>(`${BASE}/stats/${qs}`, { signal });
}

export async function fetchHelperData(excludeSozlesmeId?: number): Promise<ApiResponse<HelperData>> {
  const params = new URLSearchParams();
  if (excludeSozlesmeId) params.set('exclude_sozlesme_id', String(excludeSozlesmeId));
  const qs = params.toString();
  return apiGet<HelperData>(`${BASE}/helper-data/${qs ? `?${qs}` : ''}`);
}

// ── Hakedişler ──

export async function fetchHakedisler(yil?: number, ay?: number, durum?: string, signal?: AbortSignal): Promise<ApiResponse<Hakedis[]>> {
  const params = new URLSearchParams();
  if (yil) params.set('yil', String(yil));
  if (ay) params.set('ay', String(ay));
  if (durum) params.set('durum', durum);
  const qs = params.toString();
  return apiGet<Hakedis[]>(`${BASE}/hakedis/${qs ? `?${qs}` : ''}`, { signal });
}

export async function fetchHakedis(id: number): Promise<ApiResponse<Hakedis>> {
  return apiGet<Hakedis>(`${BASE}/hakedis/${id}/`);
}

export async function createHakedis(data: Record<string, unknown>): Promise<ApiResponse<Hakedis>> {
  return apiPost<Hakedis>(`${BASE}/hakedis/`, data);
}

export async function updateHakedis(id: number, data: Record<string, unknown>): Promise<ApiResponse<Hakedis>> {
  return apiPut<Hakedis>(`${BASE}/hakedis/${id}/`, data);
}

export async function deleteHakedis(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`${BASE}/hakedis/${id}/`);
}

export async function onaylaHakedis(id: number): Promise<ApiResponse<Hakedis>> {
  return apiPost<Hakedis>(`${BASE}/hakedis/${id}/onayla/`, {});
}

export async function onayGeriAlHakedis(id: number): Promise<ApiResponse<Hakedis>> {
  return apiPost<Hakedis>(`${BASE}/hakedis/${id}/onay-geri-al/`, {});
}

export async function odendiHakedis(
  id: number,
  odemeTarihiOrPayload: string | HakedisOdemePayload,
): Promise<ApiResponse<Hakedis>> {
  const payload =
    typeof odemeTarihiOrPayload === 'string'
      ? { odeme_tarihi: odemeTarihiOrPayload }
      : odemeTarihiOrPayload;
  return apiPost<Hakedis>(`${BASE}/hakedis/${id}/odendi/`, payload);
}

export async function odemeIptalHakedis(id: number): Promise<ApiResponse<Hakedis>> {
  return apiPost<Hakedis>(`${BASE}/hakedis/${id}/odeme-iptal/`, {});
}

export async function geriAlOzelDersHakedis(
  id: number,
): Promise<ApiResponse<{ geri_alinan: number; aylik_hakedis_id: number }>> {
  return apiPost<{ geri_alinan: number; aylik_hakedis_id: number }>(
    `${BASE}/hakedis/${id}/ozel-ders-geri-al/`,
    {},
  );
}

export async function topluHakedisOlustur(yil: number, ay: number): Promise<ApiResponse<{ olusturulan: number; hakedisler: Hakedis[] }>> {
  return apiPost<{ olusturulan: number; hakedisler: Hakedis[] }>(`${BASE}/hakedis/toplu-olustur/`, { yil, ay });
}

export async function fetchHakedisStats(yil: number, ay: number): Promise<ApiResponse<HakedisStats>> {
  return apiGet<HakedisStats>(`${BASE}/hakedis/stats/?yil=${yil}&ay=${ay}`);
}

/** Dönem ön kontrolleri: hata / uyarı / bilgi (salt okunur). */
export async function fetchBordroKontrolleri(
  yil: number,
  ay: number,
  signal?: AbortSignal,
): Promise<ApiResponse<BordroKontrolSonucu>> {
  return apiGet<BordroKontrolSonucu>(`${BASE}/hakedis/kontroller/?yil=${yil}&ay=${ay}`, { signal, cache: 'no-store' });
}

/** Bordronun hesap / düzeltme / onay / ödeme geçmişi. */
export async function fetchHakedisGecmis(id: number, signal?: AbortSignal): Promise<ApiResponse<BordroIslemKaydi[]>> {
  return apiGet<BordroIslemKaydi[]>(`${BASE}/hakedis/${id}/gecmis/`, { signal, cache: 'no-store' });
}

/** Dönem bordro listesini tüm kalemleriyle Excel olarak indirir. */
export async function downloadBordroListeExcel(
  yil: number,
  ay: number,
  ids?: number[],
): Promise<{ success: boolean; error?: string }> {
  const sp = new URLSearchParams({ yil: String(yil), ay: String(ay) });
  if (ids && ids.length > 0) sp.set('ids', ids.join(','));
  try {
    const res = await fetch(resolveApiUrl(`${BASE}/hakedis/liste-excel/?${sp.toString()}`), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        return { success: false, error: (json.error as string) || 'Bordro listesi indirilemedi.' };
      }
      return { success: false, error: `Bordro listesi indirilemedi (${res.status})` };
    }
    const blob = await res.blob();
    if (!blob.size) return { success: false, error: 'Excel dosyası boş.' };
    const { downloadBlob } = await import('@/lib/download-file');
    downloadBlob(blob, `maas_bordrosu_${ay}_${yil}.xlsx`);
    return { success: true };
  } catch {
    return { success: false, error: 'Ağ bağlantısı kurulamadı. Bağlantınızı kontrol edip tekrar deneyin.' };
  }
}

// ── Raporlar ──

export interface YillikRaporAylik {
  yil: number;
  ay: number;
  ay_adi: string;
  etiket: string;
  personel_sayisi: number;
  brut_toplam: number;
  net_toplam: number;
  ders_saat_toplam: number;
  ders_ucret_toplam: number;
  sabit_maas_toplam: number;
  prim_toplam: number;
  fazla_mesai_toplam: number;
  ek_odeme_toplam: number;
  ozel_ders_toplam: number;
  avans_toplam: number;
  kesinti_toplam: number;
}

export interface YillikRapor {
  yil: number;
  egitim_yili_id: number | null;
  egitim_yili: string;
  kapsam: 'yillik' | 'donem' | 'aylar';
  donem: string | null;
  donem_adi: string;
  aralik: string;
  ay_sayisi: number;
  aylik: YillikRaporAylik[];
  genel_brut: number;
  genel_net: number;
  genel_ders_saat: number;
  genel_kisi: number;
  tur_dagilimi: { tur: string; toplam_brut: number; toplam_net: number; kisi_sayisi: number }[];
  durum_dagilimi: { durum: string; sayi: number; toplam: number }[];
}

export async function fetchYillikRapor(params: {
  egitim_yili_id: number;
  kapsam: 'yillik' | 'donem' | 'aylar';
  donem?: string;
  aylar?: string;
}, signal?: AbortSignal): Promise<ApiResponse<YillikRapor>> {
  const sp = new URLSearchParams();
  sp.set('egitim_yili_id', String(params.egitim_yili_id));
  sp.set('kapsam', params.kapsam);
  if (params.kapsam === 'donem' && params.donem) sp.set('donem', params.donem);
  if (params.kapsam === 'aylar' && params.aylar) sp.set('aylar', params.aylar);
  return apiGet<YillikRapor>(`${BASE}/rapor/yillik/?${sp.toString()}`, { signal });
}

// ── Avanslar ──

export async function fetchAvanslar(params?: { sozlesme_id?: number; personel_id?: number; yil?: number; ay?: number }): Promise<ApiResponse<AvansKaydi[]>> {
  const sp = new URLSearchParams();
  if (params?.sozlesme_id) sp.set('sozlesme_id', String(params.sozlesme_id));
  if (params?.personel_id) sp.set('personel_id', String(params.personel_id));
  if (params?.yil) sp.set('yil', String(params.yil));
  if (params?.ay) sp.set('ay', String(params.ay));
  const qs = sp.toString();
  return apiGet<AvansKaydi[]>(`${BASE}/avans/${qs ? `?${qs}` : ''}`);
}

export async function createAvans(
  data: Record<string, unknown>,
): Promise<ApiResponse<{ adet: number; kayitlar: AvansKaydi[] }>> {
  return apiPost<{ adet: number; kayitlar: AvansKaydi[] }>(`${BASE}/avans/`, data);
}

export async function updateAvans(id: number, data: Record<string, unknown>): Promise<ApiResponse<AvansKaydi>> {
  return apiPut<AvansKaydi>(`${BASE}/avans/${id}/`, data);
}

export async function deleteAvans(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`${BASE}/avans/${id}/`);
}

export async function iptalAvans(
  id: number,
): Promise<ApiResponse<{ silinen_adet: number; silinen_ids: number[]; iptal_gider_id: number | null }>> {
  return apiPost<{ silinen_adet: number; silinen_ids: number[]; iptal_gider_id: number | null }>(
    `${BASE}/avans/${id}/iptal/`,
    {},
  );
}

// ── Toplu İşlemler ──

export async function topluOnayla(ids: number[]): Promise<ApiResponse<{ onaylanan: number; hatalar: string[] }>> {
  return apiPost<{ onaylanan: number; hatalar: string[] }>(`${BASE}/hakedis/toplu-onayla/`, { ids });
}

export async function topluOnayGeriAl(ids: number[]): Promise<ApiResponse<{ geri_alinan: number; hatalar: string[] }>> {
  return apiPost<{ geri_alinan: number; hatalar: string[] }>(`${BASE}/hakedis/toplu-onay-geri-al/`, { ids });
}

export async function topluOdendi(
  ids: number[],
  odeme_tarihi: string,
): Promise<ApiResponse<{ odenen: number; hatalar: string[] }>> {
  return apiPost<{ odenen: number; hatalar: string[] }>(`${BASE}/hakedis/toplu-odendi/`, { ids, odeme_tarihi });
}

export async function topluOdendiModelA(payload: {
  items: TopluOdemeItemPayload[];
  odeme_tarihi?: string;
  gider_kategorisi_id?: number;
}): Promise<ApiResponse<{ odenen: number; hatalar: string[]; hakedisler: Hakedis[] }>> {
  return apiPost<{ odenen: number; hatalar: string[]; hakedisler: Hakedis[] }>(
    `${BASE}/hakedis/toplu-odendi/`,
    payload,
  );
}

// ── Personel Detay ──

export async function fetchPersonelOdemeGecmisi(personelId: number, signal?: AbortSignal): Promise<ApiResponse<PersonelOdemeGecmisi>> {
  return apiGet<PersonelOdemeGecmisi>(`${BASE}/personel/${personelId}/odeme-gecmisi/`, { signal });
}

// ── PDF Export ──

async function fetchPdf(
  url: string,
  fallbackName: string,
  signal?: AbortSignal,
): Promise<{ blob?: Blob; filename: string; error?: string }> {
  try {
    const res = await fetch(resolveApiUrl(url), {
      method: 'GET',
      signal,
      cache: 'no-store',
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        return { filename: fallbackName, error: (json.error as string) || 'PDF oluşturulamadı.' };
      }
      return { filename: fallbackName, error: `PDF indirilemedi (${res.status})` };
    }
    if (res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/pdf') {
      return { filename: fallbackName, error: 'Sunucu PDF belgesi döndürmedi.' };
    }
    const blob = await res.blob();
    if (!blob.size) {
      return { filename: fallbackName, error: 'PDF dosyası boş.' };
    }
    const disposition = res.headers.get('content-disposition') || '';
    const encoded = disposition.match(/filename\*=utf-8''([^;]+)/i)?.[1];
    const match = disposition.match(/filename="?([^";]+)"?/);
    if (encoded) {
      try {
        return { blob, filename: decodeURIComponent(encoded) || fallbackName };
      } catch {
        return { blob, filename: fallbackName };
      }
    }
    return { blob, filename: match?.[1] || fallbackName };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { filename: fallbackName };
    }
    return { filename: fallbackName, error: 'Bağlantı hatası.' };
  }
}

async function downloadPdf(url: string, fallbackName: string): Promise<{ success: boolean; error?: string }> {
  const loaded = await fetchPdf(url, fallbackName);
  if (!loaded.blob) return { success: false, error: loaded.error || 'PDF oluşturulamadı.' };
  await downloadPdfBlob(loaded.blob, loaded.filename);
  return { success: true };
}

export function downloadPersonelOdemeGecmisiPdf(personelId: number, report: 'ozet' | 'detay') {
  const prefix = report === 'detay' ? 'odeme_gecmisi_detay' : 'odeme_gecmisi';
  return downloadPdf(
    `${BASE}/personel/${personelId}/odeme-gecmisi/pdf/?rapor=${report}`,
    `${prefix}_${personelId}.pdf`,
  );
}

export function downloadBordroPdfToplu(yil: number, ay: number): Promise<{ success: boolean; error?: string }> {
  return downloadPdf(
    `${BASE}/hakedis/pdf-toplu/?yil=${yil}&ay=${ay}`,
    `bordro_listesi_${ay}_${yil}.pdf`,
  );
}

export function fetchBordroPdfTekil(hakedisId: number, signal?: AbortSignal) {
  return fetchPdf(
    `${BASE}/hakedis/${hakedisId}/pdf/`,
    `bordro_${hakedisId}.pdf`,
    signal,
  );
}

export function downloadBordroPdfTekil(hakedisId: number): Promise<{ success: boolean; error?: string }> {
  return downloadPdf(
    `${BASE}/hakedis/${hakedisId}/pdf/`,
    `bordro_${hakedisId}.pdf`,
  );
}

export async function downloadBordroEftExcel(
  yil: number,
  ay: number,
  ids?: number[],
): Promise<{ success: boolean; error?: string }> {
  const sp = new URLSearchParams({ yil: String(yil), ay: String(ay) });
  if (ids && ids.length > 0) sp.set('ids', ids.join(','));
  try {
    const res = await fetch(resolveApiUrl(`${BASE}/hakedis/eft-excel/?${sp.toString()}`), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        return { success: false, error: (json.error as string) || 'EFT listesi indirilemedi.' };
      }
      return { success: false, error: `EFT listesi indirilemedi (${res.status})` };
    }
    const blob = await res.blob();
    if (!blob.size) return { success: false, error: 'Excel dosyası boş.' };
    const { downloadBlob } = await import('@/lib/download-file');
    downloadBlob(blob, `bordro_eft_${ay}_${yil}.xlsx`);
    return { success: true };
  } catch {
    return { success: false, error: 'Bağlantı hatası.' };
  }
}

// ── Finans Entegrasyonu ──

export async function fetchGiderKategorileri(): Promise<ApiResponse<GiderKategorisi[]>> {
  return apiGet<GiderKategorisi[]>(`${BASE}/finans/gider-kategorileri/`);
}

export async function fetchFinansOdemeSecenekleri(signal?: AbortSignal): Promise<ApiResponse<FinansOdemeSecenekleri>> {
  return apiGet<FinansOdemeSecenekleri>(`${BASE}/finans/odeme-secenekleri/`, { signal, cache: 'no-store' });
}
