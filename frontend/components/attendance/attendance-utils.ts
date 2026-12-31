import type { CoachAttendanceState, CoachPeriodClassroom } from '@/lib/academic-api';

export type Status = 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED';

export const STATUS_ORDER: Status[] = ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'];

export const STATUS_LABEL: Record<Status, string> = {
  PRESENT: 'Var',
  LATE: 'Geç',
  ABSENT: 'Yok',
  EXCUSED: 'İzin',
};

export const CLASS_STATE_LABEL: Record<CoachAttendanceState, string> = {
  pending: 'Bekliyor',
  partial: 'Kısmen alındı',
  done: 'Alındı',
  no_lesson: 'Ders yok',
};

export function istanbulToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
}

export function shiftISO(iso: string, days: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

export function formatLongDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0][1] || '')).toLocaleUpperCase('tr');
}

export function nowHm() {
  const parts = new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date());
  const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '00';
  return `${pick('hour')}:${pick('minute')}`;
}

export function classState(row: CoachPeriodClassroom): CoachAttendanceState {
  if (!row.periods.length) return row.attendance_state === 'done' ? 'done' : 'no_lesson';
  const taken = row.periods.filter((period) => period.taken).length;
  if (taken === row.periods.length) return 'done';
  return taken ? 'partial' : 'pending';
}

function levelLabel(seviye: string) {
  const cleaned = seviye.replace(/\./g, ' ').replace(/\s+/g, ' ').trim();
  if (/^mezun$/i.test(cleaned)) return 'Mezun';
  return /sınıf/i.test(cleaned) ? cleaned : `${cleaned}. Sınıf`;
}

const STATE_RANK: Record<CoachAttendanceState, number> = { pending: 0, partial: 1, done: 2, no_lesson: 3 };

function sortRows(rows: CoachPeriodClassroom[]) {
  return [...rows].sort((a, b) => (
    STATE_RANK[classState(a)] - STATE_RANK[classState(b)] || a.ad.localeCompare(b.ad, 'tr', { numeric: true })
  ));
}

export function groupClassrooms(rows: CoachPeriodClassroom[]) {
  const terms = new Set(rows.map((row) => row.term_name).filter(Boolean));
  const levels = new Set(rows.map((row) => row.seviye).filter(Boolean));
  const keyOf = (row: CoachPeriodClassroom) => {
    const parts = [
      terms.size > 1 ? row.term_name : '',
      levels.size > 1 && row.seviye ? levelLabel(row.seviye) : '',
    ].filter(Boolean);
    return parts.join(' · ');
  };
  const map = new Map<string, CoachPeriodClassroom[]>();
  rows.forEach((row) => {
    const key = keyOf(row) || (terms.size > 1 || levels.size > 1 ? 'Diğer' : '');
    map.set(key, [...(map.get(key) || []), row]);
  });
  return [...map.entries()]
    .sort(([a], [b]) => (a === 'Diğer' ? 1 : b === 'Diğer' ? -1 : a.localeCompare(b, 'tr', { numeric: true })))
    .map(([title, items]) => ({ title, items: sortRows(items) }));
}
