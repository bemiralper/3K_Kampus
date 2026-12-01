/* ═══════════════════════════════════════════
   Personel Sözleşmeleri — API Servisi
   ═══════════════════════════════════════════ */
import { apiGet, apiPost, apiPut, apiDelete, apiFetch, resolveApiUrl, getContextHeaders, type ApiResponse } from '@/lib/api';
import { downloadPdfBlob } from '@/lib/download-file';
import type {
  Sozlesme, SozlesmeFormData, SozlesmeStats, Hakedis, HakedisStats, HelperData,
  AvansKaydi, PersonelOdemeGecmisi, GiderKategorisi, FesihData, OzetMetrikleri,
  FinansOdemeSecenekleri, HakedisOdemePayload, TopluOdemeItemPayload,
} from '../types';

const BASE = '/personel/api/sozlesmeler';

// ── Sözleşmeler ──

export async function fetchSozlesmeler(filters?: Record<string, string>): Promise<ApiResponse<Sozlesme[]>> {
  const params = new URLSearchParams(filters || {}).toString();
  return apiGet<Sozlesme[]>(`${BASE}/${params ? `?${params}` : ''}`);
}

export async function fetchSozlesme(id: number): Promise<ApiResponse<Sozlesme>> {
  return apiGet<Sozlesme>(`${BASE}/${id}/`);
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

export async function previewHesap(payload: Partial<SozlesmeFormData>): Promise<ApiResponse<OzetMetrikleri>> {
  return apiPost<OzetMetrikleri>(`${BASE}/preview-hesap/`, payload);
}

export async function fetchPrintToken(id: number): Promise<{ success: boolean; token?: string; error?: string }> {
  const res = await apiFetch<Record<string, unknown>>(`${BASE}/${id}/print-token/`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  const token = typeof res.token === 'string' ? res.token : undefined;
  if (res.success && token) {
    return { success: true, token };
  }
  return { success: false, error: res.error || 'Print token alınamadı.' };
}

export function getSozlesmePdfUrl(id: number): string {
  return resolveApiUrl(`${BASE}/${id}/pdf/`);
}

export async function downloadSozlesmePdf(id: number): Promise<{ success: boolean; error?: string }> {
  try {
    const url = resolveApiUrl(`${BASE}/${id}/pdf/`);
    const res = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        return { success: false, error: (json.error as string) || 'PDF oluşturulamadı.' };
      }
      return { success: false, error: `PDF indirilemedi (${res.status})` };
    }
    const blob = await res.blob();
    if (!blob.size) {
      return { success: false, error: 'PDF dosyası boş.' };
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    const filename = match?.[1] || `personel_sozlesme_${id}.pdf`;
    await downloadPdfBlob(blob, filename);
    return { success: true };
  } catch {
    return { success: false, error: 'Bağlantı hatası.' };
  }
}

export function getPrintTokenUrl(id: number, token: string): string {
  const qs = `token=${encodeURIComponent(token)}`;
  if (typeof window !== 'undefined') {
    return `/print/personel/sozlesme/${id}?${qs}`;
  }
  const frontendUrl = process.env.NEXT_PUBLIC_FRONTEND_URL || 'http://localhost:3000';
  return `${frontendUrl}/print/personel/sozlesme/${id}?${qs}`;
}

export async function deleteSozlesme(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`${BASE}/${id}/`);
}

export async function changeSozlesmeDurum(id: number, durum: string, fesihData?: FesihData): Promise<ApiResponse<Sozlesme>> {
  return apiPost<Sozlesme>(`${BASE}/${id}/durum/`, { durum, ...fesihData });
}

export async function fetchSozlesmeStats(filters?: Record<string, string>): Promise<ApiResponse<SozlesmeStats>> {
  const qs = filters ? `?${new URLSearchParams(filters).toString()}` : '';
  return apiGet<SozlesmeStats>(`${BASE}/stats/${qs}`);
}

export async function fetchHelperData(excludeSozlesmeId?: number): Promise<ApiResponse<HelperData>> {
  const params = new URLSearchParams();
  if (excludeSozlesmeId) params.set('exclude_sozlesme_id', String(excludeSozlesmeId));
  const qs = params.toString();
  return apiGet<HelperData>(`${BASE}/helper-data/${qs ? `?${qs}` : ''}`);
}

// ── Hakedişler ──

export async function fetchHakedisler(yil?: number, ay?: number, durum?: string): Promise<ApiResponse<Hakedis[]>> {
  const params = new URLSearchParams();
  if (yil) params.set('yil', String(yil));
  if (ay) params.set('ay', String(ay));
  if (durum) params.set('durum', durum);
  const qs = params.toString();
  return apiGet<Hakedis[]>(`${BASE}/hakedis/${qs ? `?${qs}` : ''}`);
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
}): Promise<ApiResponse<YillikRapor>> {
  const sp = new URLSearchParams();
  sp.set('egitim_yili_id', String(params.egitim_yili_id));
  sp.set('kapsam', params.kapsam);
  if (params.kapsam === 'donem' && params.donem) sp.set('donem', params.donem);
  if (params.kapsam === 'aylar' && params.aylar) sp.set('aylar', params.aylar);
  return apiGet<YillikRapor>(`${BASE}/rapor/yillik/?${sp.toString()}`);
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

export async function fetchPersonelOdemeGecmisi(personelId: number): Promise<ApiResponse<PersonelOdemeGecmisi>> {
  return apiGet<PersonelOdemeGecmisi>(`${BASE}/personel/${personelId}/odeme-gecmisi/`);
}

// ── PDF Export ──

export function getBordroPdfTekilUrl(hakedisId: number): string {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';
  return `${backendUrl}${BASE}/hakedis/${hakedisId}/pdf/`;
}

export function getBordroPdfTopluUrl(yil: number, ay: number): string {
  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';
  return `${backendUrl}${BASE}/hakedis/pdf-toplu/?yil=${yil}&ay=${ay}`;
}

async function downloadBordroPdf(url: string, fallbackName: string): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await fetch(resolveApiUrl(url), {
      method: 'GET',
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        const json = await res.json();
        return { success: false, error: (json.error as string) || 'PDF oluşturulamadı.' };
      }
      return { success: false, error: `PDF indirilemedi (${res.status})` };
    }
    const blob = await res.blob();
    if (!blob.size) {
      return { success: false, error: 'PDF dosyası boş.' };
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^";]+)"?/);
    await downloadPdfBlob(blob, match?.[1] || fallbackName);
    return { success: true };
  } catch {
    return { success: false, error: 'Bağlantı hatası.' };
  }
}

export function downloadBordroPdfToplu(yil: number, ay: number): Promise<{ success: boolean; error?: string }> {
  return downloadBordroPdf(
    `${BASE}/hakedis/pdf-toplu/?yil=${yil}&ay=${ay}`,
    `bordro_listesi_${ay}_${yil}.pdf`,
  );
}

export function downloadBordroPdfTekil(hakedisId: number): Promise<{ success: boolean; error?: string }> {
  return downloadBordroPdf(
    `${BASE}/hakedis/${hakedisId}/pdf/`,
    `bordro_${hakedisId}.pdf`,
  );
}

// ── Finans Entegrasyonu ──

export async function fetchGiderKategorileri(): Promise<ApiResponse<GiderKategorisi[]>> {
  return apiGet<GiderKategorisi[]>(`${BASE}/finans/gider-kategorileri/`);
}

export async function fetchFinansOdemeSecenekleri(): Promise<ApiResponse<FinansOdemeSecenekleri>> {
  return apiGet<FinansOdemeSecenekleri>(`${BASE}/finans/odeme-secenekleri/`);
}
