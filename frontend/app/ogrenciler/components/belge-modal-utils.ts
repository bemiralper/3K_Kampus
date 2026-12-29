import type { ClassScheduleGrid } from '@/lib/academic-api';
import type { OgrenciVeli } from '../[id]/types';

export type ListVeliItem = {
  id: number;
  ad_soyad: string;
  telefon?: string;
  yakinlik_display?: string;
};

export type ProgramSatiri = {
  id: string;
  gun: string;
  baslangic: string;
  bitis: string;
};

export function studentDisplayName(s: {
  tam_ad?: string;
  ad?: string;
  soyad?: string;
}): string {
  if (s.tam_ad?.trim()) return s.tam_ad.trim();
  return [s.ad?.trim(), s.soyad?.trim()].filter(Boolean).join(' ');
}

/** YYYY-MM-DD | GG.AA.YYYY | GG/AA/YYYY → YYYY-MM-DD */
export function toIsoDate(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoMatch) return isoMatch[1];
  const dotMatch = trimmed.match(/^(\d{2})[./](\d{2})[./](\d{4})$/);
  if (dotMatch) return `${dotMatch[3]}-${dotMatch[2]}-${dotMatch[1]}`;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/** Resmi belge gösterimi için GG.AA.YYYY */
export function formatDotDate(raw?: string | null): string {
  if (!raw) return '';
  const iso = toIsoDate(raw);
  if (!iso) return raw.trim();
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

function cleanVeliName(value: string): string {
  return value.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseCombinedVeliSummary(summary?: string | null): { baba: string; anne: string } {
  let baba = '';
  let anne = '';
  if (!summary) return { baba, anne };

  const parts = summary
    .split(/[·•;|]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  for (const part of parts) {
    const low = part.toLocaleLowerCase('tr-TR');
    if (low.includes('(baba)')) {
      if (!baba) baba = cleanVeliName(part);
    } else if (low.includes('(anne)')) {
      if (!anne) anne = cleanVeliName(part);
    }
  }
  return { baba, anne };
}

function firstNameOnly(fullName: string): string {
  const clean = cleanVeliName(fullName);
  if (!clean) return '';
  const parts = clean.split(' ').filter(Boolean);
  // Tek kelime ise olduğu gibi döndür; soyadlı tam ad ise son kelimeyi (soyad) at
  return parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0];
}

/**
 * Baba ve Anne adlarını (yalnızca ad — soyadsız) güvenle ayırır:
 * 1) Detay API `veliler` dizisi (`veli_turu`, doğrudan `veli.ad` alanı — çift isimleri korur)
 * 2) Liste API `veliler` dizisi (`yakinlik_display`)
 * 3) Özet metinde `(Baba)` / `(Anne)` etiket ayrıştırması (karıştırma yapmaz)
 */
export function resolveParentNames(params: {
  detailVeliler?: OgrenciVeli[];
  listVeliler?: ListVeliItem[];
  fallbackSummary?: string;
  fallbackYakinlik?: string;
}): { baba: string; anne: string } {
  const { detailVeliler, listVeliler, fallbackSummary, fallbackYakinlik } = params;
  let baba = '';
  let anne = '';

  const fromDetailBaba = detailVeliler?.find((x) => x.veli_turu === 'baba');
  const fromDetailAnne = detailVeliler?.find((x) => x.veli_turu === 'anne');
  if (fromDetailBaba) {
    baba = (fromDetailBaba.ad || '').replace(/\s+/g, ' ').trim() || firstNameOnly(fromDetailBaba.tam_ad || '');
  }
  if (fromDetailAnne) {
    anne = (fromDetailAnne.ad || '').replace(/\s+/g, ' ').trim() || firstNameOnly(fromDetailAnne.tam_ad || '');
  }

  if (listVeliler?.length) {
    for (const v of listVeliler) {
      const role = (v.yakinlik_display || '').toLocaleLowerCase('tr-TR');
      const name = firstNameOnly(v.ad_soyad || '');
      if (!name) continue;
      if (!baba && role.includes('baba')) baba = name;
      if (!anne && role.includes('anne')) anne = name;
    }
  }

  const parsed = parseCombinedVeliSummary(fallbackSummary);
  if (!baba && parsed.baba) baba = firstNameOnly(parsed.baba);
  if (!anne && parsed.anne) anne = firstNameOnly(parsed.anne);

  // Tekil düz metin (içinde · veya (Anne)/(Baba) etiketi yok)
  if (fallbackSummary && !/[·•;|()]/.test(fallbackSummary)) {
    const clean = firstNameOnly(fallbackSummary);
    const tur = (fallbackYakinlik || '').toLocaleLowerCase('tr-TR');
    if (clean && tur === 'baba' && !baba) baba = clean;
    if (clean && tur === 'anne' && !anne) anne = clean;
  }

  return { baba, anne };
}

export function buildAlanBolum(
  seviye?: { ad?: string } | string | null,
  alan?: { ad?: string } | string | null,
): string {
  const s = typeof seviye === 'string' ? seviye.trim() : seviye?.ad?.trim() || '';
  const a = typeof alan === 'string' ? alan.trim() : alan?.ad?.trim() || '';
  if (s && a) {
    if (s.toLocaleLowerCase('tr-TR').includes(a.toLocaleLowerCase('tr-TR'))) return s;
    return `${s} · ${a}`;
  }
  return s || a;
}

export function formatSchoolForPermission(schoolName?: string | null): string {
  const name = (schoolName || '').trim();
  if (!name) return '';
  const low = name.toLocaleLowerCase('tr-TR');
  if (low.includes('müdürlüğüne') || low.includes('mudurlugune')) return name;
  if (low.includes('müdürlüğü') || low.includes('mudurlugu')) return `${name}ne`;
  return `${name} Okul Müdürlüğüne`;
}

export function newProgramRow(gun = '', baslangic = '17.00', bitis = '21.00'): ProgramSatiri {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    gun,
    baslangic,
    bitis,
  };
}

function hmToMinutes(value?: string | null): number | null {
  if (!value) return null;
  const m = value.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function hmToDot(value?: string | null): string {
  if (!value) return '';
  const m = value.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!m) return value.trim();
  return `${m[1].padStart(2, '0')}.${m[2]}`;
}

/** Sınıf haftalık ders programından her günün ilk başlangıç ve son bitiş saatini çıkarır. */
export function buildProgramRowsFromGrid(grid: ClassScheduleGrid | null | undefined): ProgramSatiri[] {
  if (!grid?.days?.length || !grid?.cells?.length) return [];
  const slotById = new Map((grid.slots || []).map((s) => [s.id, s]));
  const days = [...grid.days].sort((a, b) => a.order - b.order);
  const rows: ProgramSatiri[] = [];

  for (const day of days) {
    const filled = grid.cells.filter(
      (c) => c.day_id === day.id && (c.status === 'FILLED' || Boolean(c.lesson)),
    );
    if (!filled.length) continue;

    let minStart: number | null = null;
    let maxEnd: number | null = null;
    let startStr = '';
    let endStr = '';

    for (const cell of filled) {
      const slot = slotById.get(cell.timeslot_id);
      const sRaw = cell.start || slot?.start;
      const eRaw = cell.end || slot?.end;
      const sMin = hmToMinutes(sRaw);
      const eMin = hmToMinutes(eRaw);
      if (sMin != null && (minStart == null || sMin < minStart)) {
        minStart = sMin;
        startStr = hmToDot(sRaw);
      }
      if (eMin != null && (maxEnd == null || eMin > maxEnd)) {
        maxEnd = eMin;
        endStr = hmToDot(eRaw);
      }
    }

    if (startStr || endStr) {
      rows.push(newProgramRow(day.name, startStr || '09.00', endStr || '17.00'));
    }
  }
  return rows;
}

export function absoluteAssetUrl(path: string): string {
  if (path.startsWith('http')) return path;
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}${path.startsWith('/') ? path : `/${path}`}`;
}

export function unwrapApiPayload<T>(res: { data?: T; success?: boolean } & Partial<T>): T {
  if (res.data !== undefined && res.data !== null) return res.data as T;
  return res as T;
}
