/* ═══════════════════════════════════════════════════════════════
   Maaş Bordrosu — görünüm yardımcıları (saf fonksiyonlar)
   Sütun tanımları, filtre/sıralama, toplamlar ve kullanıcı tercihleri.
   Finansal hesap yapılmaz; tüm tutarlar backend'den gelir, burada yalnız
   görünen satırlar toplanır.
   ═══════════════════════════════════════════════════════════════ */
import { useCallback, useEffect, useState } from 'react';
import type {
  BordroKontrol, BordroKontrolSeviye, BordroSatirBulgusu, Hakedis, HakedisDurumu, OdemeDurumu, SozlesmeTuru,
} from '../../types';

export type ColumnKey =
  | 'maas' | 'ders' | 'ozel' | 'ek' | 'brut'
  | 'avans' | 'kesinti' | 'net' | 'odeme' | 'devreden' | 'durum';

export type ColumnGroup = 'kazanc' | 'hakedis' | 'dusulen' | 'odeme' | 'durum';

export interface ColumnDef {
  key: ColumnKey;
  label: string;
  short?: string;
  group: ColumnGroup;
  numeric: boolean;
  hint: string;
}

export const COLUMN_GROUP_LABEL: Record<ColumnGroup, string> = {
  kazanc: 'Kazançlar',
  hakedis: 'Hakediş',
  dusulen: 'Düşülenler',
  odeme: 'Ödeme',
  durum: 'Durum',
};

export const COLUMNS: ColumnDef[] = [
  { key: 'maas', label: 'Sabit maaş', group: 'kazanc', numeric: true, hint: 'Sözleşmenin maaş planındaki bu ay tutarı' },
  { key: 'ders', label: 'Ders ücreti', short: 'Ders', group: 'kazanc', numeric: true, hint: 'Yoklamadaki ücretli ders × birim ücret' },
  { key: 'ozel', label: 'Özel ders', group: 'kazanc', numeric: true, hint: 'Bordroya aktarılan onaylı özel ders hakedişi' },
  { key: 'ek', label: 'Prim · Mesai · Ek', short: 'Ek kazanç', group: 'kazanc', numeric: true, hint: 'Elle girilen prim, fazla mesai ve ek ödemeler' },
  { key: 'brut', label: 'Toplam hakediş', short: 'Hakediş', group: 'hakedis', numeric: true, hint: 'Tüm kazançların toplamı' },
  { key: 'avans', label: 'Avans', group: 'dusulen', numeric: true, hint: 'Bu aya mahsup edilen avans kayıtları' },
  { key: 'kesinti', label: 'Kesinti', group: 'dusulen', numeric: true, hint: 'Elle girilen diğer kesintiler' },
  { key: 'net', label: 'Net ödenecek', short: 'Net', group: 'odeme', numeric: true, hint: 'Toplam hakediş − avans − kesinti' },
  { key: 'odeme', label: 'Ödenen / Kalan', short: 'Ödenen · Kalan', group: 'odeme', numeric: true, hint: 'Ödendiyse ödenen tutar ve tarih; ödenmediyse kalan tutar' },
  { key: 'devreden', label: 'Önceki dönem açık', short: 'Devreden', group: 'odeme', numeric: true, hint: 'Geçmiş aylardan ödenmemiş bordro toplamı' },
  { key: 'durum', label: 'Bordro durumu', short: 'Durum', group: 'durum', numeric: false, hint: 'Hazırlıkta → Onaylandı → Ödendi' },
];

export type SortKey = 'personel' | ColumnKey;
export interface SortState { key: SortKey; dir: 'asc' | 'desc' }

export type Density = 'compact' | 'comfortable';

export interface ViewPrefs {
  hidden: ColumnKey[];
  density: Density;
  /** Dönemde hiç değeri olmayan sütunları otomatik gizle. */
  hideEmpty: boolean;
}

const PREFS_KEY = 'maasBordrosu.gorunum.v1';
const DEFAULT_PREFS: ViewPrefs = { hidden: [], density: 'compact', hideEmpty: true };

/** Kullanıcıya özel sütun ve yoğunluk tercihleri (tarayıcıda saklanır). */
export function useViewPrefs() {
  const [prefs, setPrefs] = useState<ViewPrefs>(DEFAULT_PREFS);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PREFS_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<ViewPrefs>;
      const valid = new Set(COLUMNS.map((c) => c.key));
      setPrefs({
        hidden: Array.isArray(parsed.hidden) ? parsed.hidden.filter((k): k is ColumnKey => valid.has(k as ColumnKey)) : [],
        density: parsed.density === 'comfortable' ? 'comfortable' : 'compact',
        hideEmpty: parsed.hideEmpty !== false,
      });
    } catch {
      /* bozuk tercih yok sayılır */
    }
  }, []);
  const update = useCallback((next: ViewPrefs) => {
    setPrefs(next);
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      /* gizli sekme / kota: tercih yalnız oturumda kalır */
    }
  }, []);
  return [prefs, update] as const;
}

const MUTED_CHECKS_PREFIX = 'maasBordrosu.gizliUyarilar.v1';

export function isCheckMuteable(
  item: Pick<BordroKontrol | BordroSatirBulgusu, 'seviye' | 'onay_engeli'>,
): boolean {
  return item.seviye !== 'hata' && !item.onay_engeli;
}

/** Kontrol Masası'ndaki tekrarlayan uyarı/bilgi kurallarını şube bazlı gizleyip açma tercihi. */
export function useMutedChecks(kurumId?: number | null, subeId?: number | null) {
  const storageKey = `${MUTED_CHECKS_PREFIX}.${kurumId ?? 0}.${subeId ?? 0}`;
  const [mutedCodes, setMutedCodes] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) {
        setMutedCodes([]);
        return;
      }
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        setMutedCodes(parsed.filter((v): v is string => typeof v === 'string' && v.length > 0));
      } else {
        setMutedCodes([]);
      }
    } catch {
      setMutedCodes([]);
    }
  }, [storageKey]);

  const persist = useCallback((next: string[]) => {
    setMutedCodes(next);
    try {
      if (next.length === 0) window.localStorage.removeItem(storageKey);
      else window.localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* gizli sekme / kota: tercih yalnız oturumda kalır */
    }
  }, [storageKey]);

  const toggleMuted = useCallback((kod: string) => {
    persist(mutedCodes.includes(kod) ? mutedCodes.filter((c) => c !== kod) : [...mutedCodes, kod]);
  }, [mutedCodes, persist]);

  const unmuteAll = useCallback(() => persist([]), [persist]);

  return { mutedCodes, toggleMuted, unmuteAll } as const;
}

export const MODEL_KISA: Record<SozlesmeTuru, string> = {
  TAM_ZAMANLI: 'Sabit maaşlı',
  DERS_UCRETLI: 'Ders ücretli',
  KARMA: 'Karma',
};

export const STAGE_LABEL: Record<HakedisDurumu, string> = {
  HESAPLANDI: 'Hazırlıkta',
  ONAYLANDI: 'Onaylandı',
  ODENDI: 'Ödendi',
  IPTAL: 'İptal',
};

export const ODEME_LABEL: Record<OdemeDurumu, string> = {
  BEKLIYOR: 'Ödenmedi',
  ODENDI: 'Ödendi',
  ODEME_YOK: 'Ödeme yok',
  IPTAL: 'İptal',
};

export function odemeDurumu(h: Hakedis): OdemeDurumu {
  if (h.odeme_durumu) return h.odeme_durumu;
  if (h.durum === 'ODENDI') return 'ODENDI';
  if (h.durum === 'IPTAL') return 'IPTAL';
  return h.net_hakedis > 0 ? 'BEKLIYOR' : 'ODEME_YOK';
}

export function ekKazanc(h: Hakedis) {
  return (h.prim || 0) + (h.fazla_mesai || 0) + (h.ek_odeme || 0);
}

export function odenen(h: Hakedis) {
  return h.odenen_tutar ?? (odemeDurumu(h) === 'ODENDI' ? h.net_hakedis : 0);
}

export function kalan(h: Hakedis) {
  return h.kalan_tutar ?? (odemeDurumu(h) === 'BEKLIYOR' ? h.net_hakedis : 0);
}

export function columnValue(h: Hakedis, key: SortKey): number | string {
  switch (key) {
    case 'personel': return h.personel_ad;
    case 'maas': return h.sabit_maas;
    case 'ders': return h.ders_ucreti_toplam;
    case 'ozel': return h.ozel_ders_hakedis_toplam || 0;
    case 'ek': return ekKazanc(h);
    case 'brut': return h.brut_toplam;
    case 'avans': return h.avans;
    case 'kesinti': return h.kesintiler;
    case 'net': return h.net_hakedis;
    case 'odeme': return kalan(h) > 0 ? kalan(h) : -odenen(h);
    case 'devreden': return h.devreden_tutar || 0;
    case 'durum': return ['HESAPLANDI', 'ONAYLANDI', 'ODENDI', 'IPTAL'].indexOf(h.durum);
    default: return 0;
  }
}

const collator = new Intl.Collator('tr', { sensitivity: 'base', numeric: true });

export function sortRows(rows: Hakedis[], sort: SortState): Hakedis[] {
  const dir = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = columnValue(a, sort.key);
    const vb = columnValue(b, sort.key);
    const cmp = typeof va === 'string' && typeof vb === 'string'
      ? collator.compare(va, vb)
      : (Number(va) - Number(vb));
    return cmp !== 0 ? cmp * dir : collator.compare(a.personel_ad, b.personel_ad);
  });
}

export interface Totals {
  adet: number;
  maas: number; ders: number; ozel: number; ek: number; brut: number;
  avans: number; kesinti: number; net: number; odenen: number; kalan: number; devreden: number;
}

/** Görünen satır toplamları (iptal satırları hariç). Kuruş hassasiyetinde toplanır. */
export function totalsOf(rows: Hakedis[]): Totals {
  const acc = { adet: 0, maas: 0, ders: 0, ozel: 0, ek: 0, brut: 0, avans: 0, kesinti: 0, net: 0, odenen: 0, kalan: 0, devreden: 0 };
  const devredenSeen = new Set<number>();
  rows.forEach((h) => {
    if (h.durum === 'IPTAL') return;
    acc.adet += 1;
    acc.maas += Math.round(h.sabit_maas * 100);
    acc.ders += Math.round(h.ders_ucreti_toplam * 100);
    acc.ozel += Math.round((h.ozel_ders_hakedis_toplam || 0) * 100);
    acc.ek += Math.round(ekKazanc(h) * 100);
    acc.brut += Math.round(h.brut_toplam * 100);
    acc.avans += Math.round(h.avans * 100);
    acc.kesinti += Math.round(h.kesintiler * 100);
    acc.net += Math.round(h.net_hakedis * 100);
    acc.odenen += Math.round(odenen(h) * 100);
    acc.kalan += Math.round(kalan(h) * 100);
    // Devreden kişi bazlıdır: aynı kişinin birden fazla bordrosu varsa bir kez sayılır.
    if (!devredenSeen.has(h.personel_id)) {
      devredenSeen.add(h.personel_id);
      acc.devreden += Math.round((h.devreden_tutar || 0) * 100);
    }
  });
  const out = { ...acc } as Totals;
  (Object.keys(acc) as (keyof Totals)[]).forEach((k) => {
    if (k !== 'adet') out[k] = acc[k] / 100;
  });
  return out;
}

/** Sütunda dönem boyunca en az bir anlamlı değer var mı? (Net ve durum her zaman görünür.) */
export function columnHasData(rows: Hakedis[], key: ColumnKey): boolean {
  if (key === 'net' || key === 'durum' || key === 'brut' || key === 'odeme') return true;
  if (key === 'ders') return rows.some((h) => h.ders_ucreti_toplam !== 0 || h.ders_basi_ucret > 0 || h.sozlesme_turu !== 'TAM_ZAMANLI');
  if (key === 'ozel') {
    return rows.some((h) => (h.ozel_ders_hakedis_toplam || 0) !== 0
      || ((h.bekleyen_ozel_ders?.onayli_adet || 0) + (h.bekleyen_ozel_ders?.taslak_adet || 0) + (h.bekleyen_ozel_ders?.inceleme_adet || 0)) > 0);
  }
  if (key === 'avans') return rows.some((h) => h.avans !== 0 || (h.gelecek_avans_toplam || 0) > 0);
  return rows.some((h) => Number(columnValue(h, key)) !== 0);
}

export function totalFor(t: Totals, key: ColumnKey): number | null {
  if (key === 'durum' || key === 'odeme') return null;
  return t[key];
}

const numFmt = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/** Tablo hücresi için sembolsüz tutar (sütun başlığı ₺ belirtir). */
export function fmtNum(n: number) {
  return numFmt.format(n || 0);
}

export const SEVIYE_SIRA: Record<BordroKontrolSeviye, number> = { hata: 0, uyari: 1, bilgi: 2 };

export function worstSeverity(items: BordroSatirBulgusu[] | undefined): BordroKontrolSeviye | null {
  if (!items?.length) return null;
  return items.reduce<BordroKontrolSeviye>(
    (worst, it) => (SEVIYE_SIRA[it.seviye] < SEVIYE_SIRA[worst] ? it.seviye : worst),
    'bilgi',
  );
}

export function initials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

export function normalizeSearch(value: string) {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
}

export function fmtTarihKisa(iso?: string | null) {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return d && m && y ? `${d}.${m}.${y}` : iso;
}

export function pctDelta(current: number, prev: number | undefined): { text: string; dir: 'up' | 'down' | 'flat' } | null {
  if (prev === undefined || prev <= 0) return null;
  const diff = ((current - prev) / prev) * 100;
  if (!Number.isFinite(diff)) return null;
  if (Math.abs(diff) < 0.05) return { text: '0%', dir: 'flat' };
  return { text: `${diff > 0 ? '+' : '−'}${Math.abs(diff).toFixed(1).replace('.', ',')}%`, dir: diff > 0 ? 'up' : 'down' };
}
