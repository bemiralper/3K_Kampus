import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import type { BirebirOturum } from '@/lib/ozel-ders-api';
import { resolveWaRowStatus } from './oturumUtils';

dayjs.locale('tr');

export type TelafiTab = 'kuyruk' | 'planlanan' | 'tamamlanan' | 'vazgecilen';
export type TelafiGroupBy = 'yas' | 'ogrenci' | 'ogretmen' | 'ders';
export type TelafiRailFilter = '' | 'kurum' | 'ogrenci' | 'iptal' | 'stale60' | 'wa_pending';
export type TelafiAgeBucket = '0_7' | '8_21' | '22_60' | '61_plus';

export function daysSinceSession(iso: string, today = dayjs()): number {
  const d = dayjs(iso.slice(0, 10));
  if (!d.isValid()) return 0;
  return Math.max(0, today.startOf('day').diff(d.startOf('day'), 'day'));
}

export function getAgeBucket(days: number): TelafiAgeBucket {
  if (days <= 7) return '0_7';
  if (days <= 21) return '8_21';
  if (days <= 60) return '22_60';
  return '61_plus';
}

export const AGE_BUCKET_META: Record<
  TelafiAgeBucket,
  { label: string; short: string; tone: 'done' | 'live' | 'overdue' | 'miss'; order: number }
> = {
  '61_plus': { label: '60+ gün bekleyen (Yüksek öncelik)', short: '60+ gün', tone: 'miss', order: 0 },
  '22_60': { label: '22–60 gün bekleyen', short: '22–60 gün', tone: 'overdue', order: 1 },
  '8_21': { label: '8–21 gün bekleyen', short: '8–21 gün', tone: 'live', order: 2 },
  '0_7': { label: 'Son 7 gün', short: '0–7 gün', tone: 'done', order: 3 },
};

export function isInstitutionDebt(r: BirebirOturum): boolean {
  return r.durum === 'OGRETMEN_GELMEDI';
}

export function telafiSourceLabel(r: BirebirOturum): string {
  if (r.durum === 'OGRETMEN_GELMEDI') return 'Öğretmen Gelmedi';
  if (r.durum === 'OGRENCI_GELMEDI') return 'Öğrenci Gelmedi';
  if (r.durum === 'IPTAL') return 'İptal';
  return r.durum_display;
}

export function computeTelafiDistribution(rows: BirebirOturum[]) {
  let kurum = 0;
  let ogrenci = 0;
  let iptal = 0;
  let stale60 = 0;
  let waPending = 0;
  let totalAge = 0;

  const today = dayjs();
  for (const r of rows) {
    if (r.durum === 'OGRETMEN_GELMEDI') kurum += 1;
    else if (r.durum === 'OGRENCI_GELMEDI') ogrenci += 1;
    else iptal += 1;

    const age = daysSinceSession(r.session_date, today);
    totalAge += age;
    if (age >= 60) stale60 += 1;

    if (resolveWaRowStatus(r).state === 'unsent') waPending += 1;
  }

  return {
    total: rows.length,
    kurum,
    ogrenci,
    iptal,
    stale60,
    waPending,
    avgAge: rows.length > 0 ? Math.round(totalAge / rows.length) : 0,
  };
}

export function matchesTelafiRail(r: BirebirOturum, rail: TelafiRailFilter): boolean {
  if (!rail) return true;
  if (rail === 'kurum') return r.durum === 'OGRETMEN_GELMEDI';
  if (rail === 'ogrenci') return r.durum === 'OGRENCI_GELMEDI';
  if (rail === 'iptal') return r.durum === 'IPTAL';
  if (rail === 'stale60') return daysSinceSession(r.session_date) >= 60;
  if (rail === 'wa_pending') return resolveWaRowStatus(r).state === 'unsent';
  return true;
}

export function telHref(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('90') && digits.length === 12) return `tel:+${digits}`;
  if (digits.startsWith('0') && digits.length === 11) return `tel:+9${digits}`;
  if (digits.length === 10 && digits.startsWith('5')) return `tel:+90${digits}`;
  return `tel:${digits}`;
}

const PREF_GROUP_KEY = 'ozel-ders-tfw-group';

export function readTelafiGroup(): TelafiGroupBy {
  if (typeof window === 'undefined') return 'yas';
  try {
    const v = localStorage.getItem(PREF_GROUP_KEY);
    if (v === 'yas' || v === 'ogrenci' || v === 'ogretmen' || v === 'ders') return v;
  } catch {
    /* ignore */
  }
  return 'yas';
}

export function saveTelafiGroup(g: TelafiGroupBy) {
  try {
    localStorage.setItem(PREF_GROUP_KEY, g);
  } catch {
    /* ignore */
  }
}
