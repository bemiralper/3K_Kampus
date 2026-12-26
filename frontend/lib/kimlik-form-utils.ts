import type { KimlikResolveResponse, KimlikRol } from '@/lib/kimlik-api';
import type { TcCheckResponse, VeliTcCheckResponse } from '@/app/ogrenciler/yeni-kayit/types';
import { formatPhone, normalizeTrPhoneDigits } from '@/lib/phone-format';

/** T.C. Kimlik No 11 hane + algoritma doğrulaması (TEK KAYNAK). */
export function validateTcKimlik(tc: string): boolean {
  if (!/^\d{11}$/.test(tc)) return false;
  if (tc[0] === '0') return false;

  const digits = tc.split('').map(Number);
  const oddSum = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const evenSum = digits[1] + digits[3] + digits[5] + digits[7];

  const digit10 = (((oddSum * 7 - evenSum) % 10) + 10) % 10;
  const digit11 = digits.slice(0, 10).reduce((a, b) => a + b, 0) % 10;

  return digits[9] === digit10 && digits[10] === digit11;
}

/** Basit e-posta doğrulaması (boş değer geçerli sayılır; opsiyonel alanlar için). */
export function isValidEmail(email: string): boolean {
  const trimmed = (email || '').trim();
  if (!trimmed) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

/** Çakışma modalından 'değiştir' basıldığında hangi alanın temizleneceğini döndürür. */
export function resolveConflictResetField(
  result: KimlikResolveResponse | null | undefined,
): 'tc' | 'telefon' {
  return result?.eslesme === 'tc' ? 'tc' : 'telefon';
}

export const KIMLIK_APPLY_LABELS: Record<'personel' | 'ogrenci' | 'veli', string> = {
  personel: 'Mevcut Personeli Kullan',
  ogrenci: 'Mevcut Öğrenciyi Kullan',
  veli: 'Mevcut Veliyi Kullan',
};

/** Telefon alanından normalize edilmiş TR 10 haneli rakamları al (resolve API için). */
export function digitsOnlyPhone(phone: string): string {
  return normalizeTrPhoneDigits(phone || '');
}

/** Otomatik doldurulan alanları kısa süre vurgula. */
export function flashHighlightedFields(
  fields: string[],
  setter: (fields: Set<string>) => void,
  durationMs = 3000,
): void {
  setter(new Set(fields));
  window.setTimeout(() => setter(new Set()), durationMs);
}

export function kimlikFieldClass(base: string, field: string, highlighted: Set<string>): string {
  const extra = highlighted.has(field) ? ' kimlik-prefilled' : '';
  return `${base}${extra}`.trim();
}

export function tcReadonlyClass(locked: boolean): string {
  return locked ? ' kimlik-readonly-tc' : '';
}

/** Resolve yanıtından ortak alan ön-doldurma haritası. */
export function extractOrtakPrefill(result: KimlikResolveResponse | null): Record<string, string> {
  if (!result) return {};
  return { ...(result.ortak_alanlar || {}) };
}

export function formatKimlikPhone(phone?: string | null): string {
  if (!phone) return '—';
  const formatted = formatPhone(phone);
  return formatted || phone;
}

/** tc-check yanıtından modal için kimlik özeti (resolve boş dönerse). */
export function mergeKimlikForOgrenci(
  kimlik: KimlikResolveResponse | null | undefined,
  tcCheck: TcCheckResponse | null | undefined,
): KimlikResolveResponse | null {
  if (kimlik?.found) return kimlik;
  if (!tcCheck?.found || !tcCheck.ogrenci) return null;
  const o = tcCheck.ogrenci;
  const roller: KimlikRol[] =
    tcCheck.kimlik_roller?.length
      ? tcCheck.kimlik_roller
      : [
          {
            tip: 'ogrenci',
            id: o.id,
            ad: o.ad,
            soyad: o.soyad,
            tam_ad: `${o.ad} ${o.soyad}`.trim(),
            aktif_mi: o.aktif_mi,
          },
        ];
  return {
    found: true,
    eslesme: 'tc',
    kisi: {
      id: o.kisi_id || 0,
      ad: o.ad,
      soyad: o.soyad,
      tam_ad: `${o.ad} ${o.soyad}`.trim(),
      tc_kimlik_no: o.tc_kimlik_no,
      telefon: o.telefon,
      email: o.email,
      aktif_mi: o.aktif_mi,
    },
    roller,
    uyarilar: tcCheck.kimlik_uyarilari,
  };
}

export function mergeKimlikForVeli(
  kimlik: KimlikResolveResponse | null | undefined,
  veliCheck: VeliTcCheckResponse | null | undefined,
): KimlikResolveResponse | null {
  if (kimlik?.found) return kimlik;
  if (!veliCheck?.found || !veliCheck.veli) return null;
  const v = veliCheck.veli;
  return {
    found: true,
    eslesme: 'tc',
    kisi: {
      id: v.kisi_id || 0,
      ad: v.ad,
      soyad: v.soyad,
      tam_ad: `${v.ad} ${v.soyad}`.trim(),
      tc_kimlik_no: v.tc_kimlik_no,
      telefon: v.telefon,
      email: v.email,
    },
    roller: veliCheck.kimlik_roller?.length
      ? veliCheck.kimlik_roller
      : [
          {
            tip: 'veli',
            id: 0,
            ad: v.ad,
            soyad: v.soyad,
            tam_ad: `${v.ad} ${v.soyad}`.trim(),
            meslek: v.meslek,
            veli_turu_display: v.veli_turu_display,
            bagli_ogrenciler: veliCheck.bagli_ogrenciler?.map((o) => ({
              id: o.id,
              ad: o.ad,
              soyad: o.soyad,
              yakinlik: o.yakinlik,
            })),
          },
        ],
    uyarilar: veliCheck.kimlik_uyarilari,
  };
}
