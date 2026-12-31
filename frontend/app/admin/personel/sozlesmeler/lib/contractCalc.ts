/**
 * Personel sözleşmesi — paylaşılan hesaplama mantığı.
 * Backend contract_calc_service.py ile aynı kuralları uygular.
 */
import type { MaasPlaniSatiri, MesaiSaati, OzetMetrikleri } from '../types';

const AVG_MONTH_DAYS = 30.4375;

function dec(val: unknown, defaultVal = 0): number {
  if (val === null || val === undefined || val === '') return defaultVal;
  const n = Number(val);
  return Number.isFinite(n) ? n : defaultVal;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function parseDate(val: string | null | undefined): Date | null {
  if (!val) return null;
  const d = new Date(val.slice(0, 10) + 'T12:00:00');
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function calcCalisilanGun(
  baslangic: string | null | undefined,
  bitis: string | null | undefined,
): number {
  const b = parseDate(baslangic);
  const e = parseDate(bitis);
  if (!b || !e || e < b) return 0;
  const utcDay = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (utcDay(e) - utcDay(b)) / 86400000;
  return diff + 1;
}

export function addMonths(d: Date, months: number): Date {
  const monthIndex = d.getMonth() + months;
  const year = d.getFullYear() + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(year, month + 1, 0).getDate();
  const day = Math.min(d.getDate(), lastDay);
  return new Date(year, month, day);
}

export function monthEnd(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0);
}

export function deriveMonthDates(
  rows: MaasPlaniSatiri[],
  contractStart?: string | null,
): MaasPlaniSatiri[] {
  if (!rows.length) return rows;
  const start = contractStart || rows[0]?.baslangic_tarihi;
  if (!start) return rows;

  const out: MaasPlaniSatiri[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = { ...rows[i] };
    let b: Date;
    if (i === 0) {
      if (!row.baslangic_tarihi) row.baslangic_tarihi = start;
      b = parseDate(row.baslangic_tarihi) || parseDate(start)!;
      row.baslangic_tarihi = toIsoDate(b);
    } else {
      const prevEnd = parseDate(out[i - 1].bitis_tarihi);
      if (prevEnd) {
        b = new Date(prevEnd);
        b.setDate(b.getDate() + 1);
      } else {
        b = addMonths(parseDate(start)!, i);
      }
      row.baslangic_tarihi = toIsoDate(b);
    }
    // Kısmi ay (ör. son ay 15 gün): aynı ay içindeki kullanıcı bitişini koru.
    // Zincir kayınca (başlangıç başka aya kaydıysa) ay sonuna tamamla.
    const existingEnd = parseDate(row.bitis_tarihi);
    const sameMonth =
      !!existingEnd &&
      existingEnd.getFullYear() === b.getFullYear() &&
      existingEnd.getMonth() === b.getMonth();
    if (!existingEnd || existingEnd < b || !sameMonth) {
      row.bitis_tarihi = toIsoDate(monthEnd(b));
    }
    row.calisilan_gun = calcCalisilanGun(row.baslangic_tarihi, row.bitis_tarihi);
    out.push(row);
  }
  return out;
}

export function chainFillFromIndex(
  rows: MaasPlaniSatiri[],
  index: number,
  fields: (keyof MaasPlaniSatiri)[] = ['maas'],
): MaasPlaniSatiri[] {
  if (!rows.length || index < 0 || index >= rows.length) return rows;
  const out = rows.map((r) => ({ ...r }));
  const source = out[index];
  for (let i = index + 1; i < out.length; i++) {
    for (const f of fields) {
      const val = source[f];
      if (val !== null && val !== undefined && val !== '') {
        (out[i] as Record<string, unknown>)[f] = val;
      }
    }
  }
  return deriveMonthDates(out, out[0]?.baslangic_tarihi);
}

export function calcToplamMaas(rows: MaasPlaniSatiri[]): number {
  return rows.reduce((sum, r) => sum + dec(r.maas), 0);
}

export function contractNetMaas(s: {
  net_maas?: number;
  maas_plani?: { maas?: number; baslangic_tarihi?: string; bitis_tarihi?: string }[];
  brut_maas?: number;
}): number {
  const rankedPlan = [...(s.maas_plani || [])].sort(
    (a, b) => calcCalisilanGun(b.baslangic_tarihi, b.bitis_tarihi)
      - calcCalisilanGun(a.baslangic_tarihi, a.bitis_tarihi),
  );
  const planMaas = rankedPlan[0]?.maas;
  if (planMaas && planMaas > 0) return planMaas;
  if (s.net_maas && s.net_maas > 0) return s.net_maas;
  return s.brut_maas ?? 0;
}

export function calcToplamCalismaSuresi(
  rows: MaasPlaniSatiri[],
  contractStart?: string | null,
  contractEnd?: string | null,
): number {
  const start = parseDate(contractStart) ?? rows.reduce<Date | null>((earliest, row) => {
    const date = parseDate(row.baslangic_tarihi);
    return date && (!earliest || date < earliest) ? date : earliest;
  }, null);
  const end = parseDate(contractEnd) ?? rows.reduce<Date | null>((latest, row) => {
    const date = parseDate(row.bitis_tarihi);
    return date && (!latest || date > latest) ? date : latest;
  }, null);
  return start && end && end >= start ? monthsFromSpan(start, end) : 0;
}

function monthsFromSpan(start: Date, end: Date): number {
  const totalDays = calcCalisilanGun(toIsoDate(start), toIsoDate(end));
  if (totalDays <= 0) return 0;
  const raw = totalDays / AVG_MONTH_DAYS;
  const half = Math.max(0.5, Math.round(raw * 2) / 2);
  if (Math.abs(half - Math.round(half)) < 0.001) return Math.round(half);
  return half;
}

/** Görüntüleme: "12 ay", "12,5 ay" */
export function fmtAySuresi(months: number): string {
  const half = Math.round(months * 2) / 2;
  if (Math.abs(half - Math.round(half)) < 0.001) {
    return `${Math.round(half)} ay`;
  }
  const whole = Math.floor(half);
  return `${whole},5 ay`;
}

function timeToMinutes(t: string | null | undefined): number | null {
  if (!t) return null;
  const parts = t.split(':');
  return parseInt(parts[0], 10) * 60 + parseInt(parts[1], 10);
}

export function calcGunlukSaat(
  baslangic: string | null | undefined,
  bitis: string | null | undefined,
  molaDakika = 0,
): number {
  const s = timeToMinutes(baslangic);
  const e = timeToMinutes(bitis);
  if (s === null || e === null || e <= s) return 0;
  const minutes = e - s - (molaDakika || 0);
  if (minutes <= 0) return 0;
  return round2(minutes / 60);
}

export function calcHaftalikSaat(mesaiRows: MesaiSaati[]): number {
  let total = 0;
  for (const row of mesaiRows) {
    if (!row.aktif) continue;
    total += calcGunlukSaat(row.baslangic, row.bitis, row.mola_dakika);
  }
  return round2(total);
}

export function defaultMesaiSaatleri(): MesaiSaati[] {
  const rows: MesaiSaati[] = [];
  for (let gun = 1; gun <= 7; gun++) {
    const aktif = gun <= 5;
    rows.push({
      gun,
      baslangic: aktif ? '09:00' : null,
      bitis: aktif ? '18:00' : null,
      mola_dakika: 0,
      aktif,
    });
  }
  return rows;
}

export function normalizeIzinGunleri(days?: number[] | null): number[] {
  const unique = new Set<number>();
  for (const raw of days || []) {
    const gun = Number(raw);
    if (Number.isInteger(gun) && gun >= 1 && gun <= 7) unique.add(gun);
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function deriveIzinFromMesai(rows?: MesaiSaati[] | null): number[] {
  if (!rows?.length) return [];
  const unique = new Set<number>();
  for (const row of rows) {
    if (!row.aktif && Number.isInteger(row.gun) && row.gun >= 1 && row.gun <= 7) {
      unique.add(row.gun);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function syncMesaiWithIzin(
  rows: MesaiSaati[] | undefined | null,
  izinDays: number[] | undefined | null,
): MesaiSaati[] {
  const izinSet = new Set(normalizeIzinGunleri(izinDays));
  const byGun = new Map<number, MesaiSaati>();
  for (const row of rows || []) {
    if (Number.isInteger(row.gun) && row.gun >= 1 && row.gun <= 7) {
      byGun.set(row.gun, row);
    }
  }
  return defaultMesaiSaatleri().map((fallback) => {
    const existing = byGun.get(fallback.gun);
    const aktif = !izinSet.has(fallback.gun);
    if (!existing) {
      return {
        ...fallback,
        aktif,
        baslangic: aktif ? '09:00' : null,
        bitis: aktif ? '18:00' : null,
      };
    }
    return {
      ...existing,
      aktif,
      baslangic: aktif ? (existing.baslangic || '09:00') : existing.baslangic,
      bitis: aktif ? (existing.bitis || '18:00') : existing.bitis,
    };
  });
}

export function findIzinMesaiMismatchDays(
  izinDays: number[] | undefined | null,
  rows: MesaiSaati[] | undefined | null,
): number[] {
  if (!rows?.length) return [];
  const izinSet = new Set(normalizeIzinGunleri(izinDays));
  const mismatch = new Set<number>();
  for (const row of rows) {
    if (Number.isInteger(row.gun) && row.gun >= 1 && row.gun <= 7) {
      if (izinSet.has(row.gun) === Boolean(row.aktif)) mismatch.add(row.gun);
    }
  }
  return Array.from(mismatch).sort((a, b) => a - b);
}

export function calcOzetMetrikleri(params: {
  maas_plani: MaasPlaniSatiri[];
  mesai_saatleri: MesaiSaati[];
  ders_birim_ucret?: number | string;
  ders_ucret_tipi?: string;
  sgk_gun?: number;
  haftalik_calisma_gun?: number;
  baslangic_tarihi?: string | null;
  bitis_tarihi?: string | null;
}): OzetMetrikleri {
  const {
    maas_plani,
    mesai_saatleri,
    ders_birim_ucret = 0,
    ders_ucret_tipi = '',
    sgk_gun = 30,
    haftalik_calisma_gun = 5,
    baslangic_tarihi,
    bitis_tarihi,
  } = params;

  const toplamMaas = calcToplamMaas(maas_plani);
  const toplamAy = calcToplamCalismaSuresi(
    maas_plani,
    baslangic_tarihi,
    bitis_tarihi,
  );
  const haftalikSaat = calcHaftalikSaat(mesai_saatleri);
  const dersUcret = dec(ders_birim_ucret);

  const totalDays = maas_plani.reduce(
    (sum, r) => sum + calcCalisilanGun(r.baslangic_tarihi, r.bitis_tarihi),
    0,
  );
  const gunlukUcret = totalDays ? round2(toplamMaas / totalDays) : 0;
  const saatlikUcret = gunlukUcret ? round2(gunlukUcret / 8) : 0;

  const tahminiAylik = maas_plani.length ? round2(toplamMaas / maas_plani.length) : 0;

  let kalanGun = 0;
  const bitis = parseDate(bitis_tarihi);
  if (bitis) {
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    kalanGun = Math.max(0, Math.floor((bitis.getTime() - today.getTime()) / 86400000));
  }

  return {
    toplam_maas: toplamMaas,
    toplam_calisma_suresi_ay: toplamAy,
    haftalik_calisma_saati: haftalikSaat,
    ders_ucreti: dersUcret,
    ders_ucret_tipi,
    sgk_gun,
    haftalik_calisma_gun,
    gunluk_ucret: gunlukUcret,
    saatlik_ucret: saatlikUcret,
    tahmini_aylik_maliyet: tahminiAylik,
    kalan_gun: kalanGun,
  };
}

/** Sözleşme tarih aralığından ay bazlı maaş planı satırları üret. */
export function generateDefaultMaasPlani(
  baslangic: string,
  bitis: string,
  maas = 0,
): MaasPlaniSatiri[] {
  const start = parseDate(baslangic);
  const end = parseDate(bitis);
  if (!start || !end || end < start) {
    return [{
      sira_no: 1,
      baslangic_tarihi: baslangic || '',
      bitis_tarihi: bitis || '',
      calisilan_gun: calcCalisilanGun(baslangic, bitis),
      maas,
      aciklama: '',
    }];
  }

  const rows: MaasPlaniSatiri[] = [];
  let current = start;
  let sira = 1;

  while (current <= end && sira <= 120) {
    const mEnd = monthEnd(current);
    const rowEnd = mEnd > end ? end : mEnd;
    const bas = toIsoDate(current);
    const bit = toIsoDate(rowEnd);
    rows.push({
      sira_no: sira,
      baslangic_tarihi: bas,
      bitis_tarihi: bit,
      calisilan_gun: calcCalisilanGun(bas, bit),
      maas,
      aciklama: '',
    });
    const next = new Date(rowEnd);
    next.setDate(next.getDate() + 1);
    if (next > end) break;
    current = next;
    sira++;
  }

  return deriveMonthDates(rows, baslangic);
}

export const GUN_ADLARI: Record<number, string> = {
  1: 'Pazartesi',
  2: 'Salı',
  3: 'Çarşamba',
  4: 'Perşembe',
  5: 'Cuma',
  6: 'Cumartesi',
  7: 'Pazar',
};

function fmtTry(n: number, digits: number): string {
  const formatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(n) ? n : 0);
  return `${formatted} ₺`;
}

export const fmtTL = (n: number) => fmtTry(n, 0);

export const fmtTLDec = (n: number) => fmtTry(n, 2);

/** 5 → "5", 2.5 → "2,5". Boş veya geçersiz değerde "—". */
export function formatCalismaGunu(value: number | string | null | undefined): string {
  if (value == null || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
  if (!Number.isFinite(n)) return '—';
  const half = Math.round(n * 2) / 2;
  if (Number.isInteger(half)) return String(half);
  return half.toFixed(1).replace('.', ',');
}

/**
 * Tam veya yarım gün. "2,5" ve "2.5" kabul edilir.
 * Yarım adım değilse veya 0,5–7 dışındaysa null.
 */
export function parseCalismaGunu(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  const doubled = Math.round(n * 2);
  if (Math.abs(n * 2 - doubled) > 0.001) return null;
  if (doubled < 1 || doubled > 14) return null;
  return doubled / 2;
}

export const fmtTarih = (d: string | null | undefined) => {
  if (!d) return '—';
  return new Date(d.slice(0, 10) + 'T12:00:00').toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
};
