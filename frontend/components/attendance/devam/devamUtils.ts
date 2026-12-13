import type {
  AttendanceDayState,
  AttendanceFollowupStudent,
  AttendancePeriodRow,
  AttendanceRangeParams,
} from '@/lib/coaching-api';

export type Mode = 'today' | 'week' | 'month' | 'term' | 'custom';
export type StatusFilter = '' | 'absent' | 'partial' | 'late' | 'exit' | 'excused' | 'consecutive' | 'threshold';
export type SortKey = 'name' | 'absent' | 'partial' | 'late' | 'exit' | 'excused' | 'consecutive';
export type Sort = { key: SortKey; dir: 'asc' | 'desc' };

export const EMPTY_OPTION = '__none__';
export const TODAY_LOOKBACK_DAYS = 13;

export function localISO(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function todayISO() {
  return localISO(new Date());
}

export function parseISO(iso: string) {
  return new Date(`${iso}T00:00:00`);
}

export function shiftISO(iso: string, days: number) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return localISO(d);
}

export function shiftMonthISO(iso: string, months: number) {
  const d = parseISO(iso);
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  return localISO(d);
}

export function mondayOf(iso: string) {
  const day = parseISO(iso).getDay();
  return shiftISO(iso, -((day + 6) % 7));
}

export function monthBounds(iso: string) {
  const d = parseISO(iso);
  const start = new Date(d.getFullYear(), d.getMonth(), 1);
  const end = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return { start: localISO(start), end: localISO(end) };
}

function minISO(a: string, b: string) {
  return a < b ? a : b;
}

export function rangeFor(mode: Mode, anchor: string, customStart: string, customEnd: string): AttendanceRangeParams {
  const today = todayISO();
  if (mode === 'today') {
    return { date: anchor, range: 'custom', start_date: shiftISO(anchor, -TODAY_LOOKBACK_DAYS), end_date: anchor };
  }
  if (mode === 'week') {
    const start = mondayOf(anchor);
    const end = shiftISO(start, 6);
    return { date: minISO(end, today), range: 'custom', start_date: start, end_date: end };
  }
  if (mode === 'month') {
    const { start, end } = monthBounds(anchor);
    return { date: minISO(end, today), range: 'custom', start_date: start, end_date: end };
  }
  if (mode === 'custom') {
    const [start, end] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
    return { date: minISO(end, today), range: 'custom', start_date: start, end_date: end };
  }
  return { date: today, range: 'term' };
}

export function formatDay(iso?: string, withWeekday = false) {
  if (!iso) return '—';
  return parseISO(iso).toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    ...(withWeekday ? { weekday: 'long' as const } : {}),
  });
}

export function formatShort(iso?: string) {
  if (!iso) return '—';
  return parseISO(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

export function rangeTitle(mode: Mode, anchor: string, start?: string, end?: string) {
  if (mode === 'today') return formatDay(anchor, true);
  if (mode === 'month') {
    return parseISO(anchor).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
  }
  if (start && end) return start === end ? formatDay(start) : `${formatShort(start)} – ${formatShort(end)}`;
  return 'Dönem';
}

export function surname(name: string) {
  const parts = name.trim().split(/\s+/);
  return parts[parts.length - 1] || name;
}

export function compareTr(a: string, b: string) {
  return a.localeCompare(b, 'tr', { sensitivity: 'base', numeric: true });
}

export function hasAnyEvent(row: AttendanceFollowupStudent) {
  return Boolean(
    row.absent_days || row.partial_absent_days || row.late_days || row.exit_days || row.excused_days,
  );
}

export function matchesStatus(row: AttendanceFollowupStudent, status: StatusFilter, consecutiveAlarm: number) {
  switch (status) {
    case 'absent': return row.absent_days > 0;
    case 'partial': return Boolean(row.partial_absent_days);
    case 'late': return row.late_days > 0;
    case 'exit': return row.exit_days > 0;
    case 'excused': return Boolean(row.excused_days);
    case 'consecutive': return row.consecutive_absent >= Math.max(consecutiveAlarm, 2);
    case 'threshold': return row.severity === 'alarm' || row.severity === 'attention';
    default: return true;
  }
}

const SORT_VALUE: Record<Exclude<SortKey, 'name'>, (row: AttendanceFollowupStudent) => number> = {
  absent: (r) => r.absent_days,
  partial: (r) => r.partial_absent_days || 0,
  late: (r) => r.late_days,
  exit: (r) => r.exit_days,
  excused: (r) => r.excused_days || 0,
  consecutive: (r) => r.consecutive_absent,
};

const TIEBREAK: Array<Exclude<SortKey, 'name'>> = ['absent', 'partial', 'late', 'exit'];

export function sortRows(rows: AttendanceFollowupStudent[], sort: Sort) {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.key === 'name') {
      return sign * (compareTr(surname(a.student_name), surname(b.student_name))
        || compareTr(a.student_name, b.student_name));
    }
    const primary = SORT_VALUE[sort.key](a) - SORT_VALUE[sort.key](b);
    if (primary) return sign * primary;
    for (const key of TIEBREAK) {
      const diff = SORT_VALUE[key](b) - SORT_VALUE[key](a);
      if (diff) return diff;
    }
    return compareTr(surname(a.student_name), surname(b.student_name));
  });
}

export const STATE_LABEL: Record<AttendanceDayState, string> = {
  absent: 'Gelmedi',
  partial: 'Kısmi',
  late: 'Geç',
  exit: 'Çıkış',
  present: 'Geldi',
  excused: 'İzinli',
  none: 'Kayıt yok',
};

export const PERIOD_STATUS_LABEL: Record<string, string> = {
  present: 'Geldi',
  late: 'Geç',
  absent: 'Gelmedi',
  excused: 'İzinli',
  not_at_desk: 'Masada yok',
};

export const ANY_LIBRARY = '__any__';

export function libraryText(row: { library_name?: string; library_seat?: string }) {
  if (!row.library_name) return '';
  return row.library_seat ? `${row.library_name} · Masa ${row.library_seat}` : row.library_name;
}

/** Sınıf, kütüphane salonu ve koç; kütüphane öğrencisi "Sınıfı yok" sayılmaz. */
export function studentMeta(row: { sinif_name?: string; library_name?: string; library_seat?: string; coach_name?: string }) {
  const library = libraryText(row);
  const parts = [row.sinif_name, library].filter(Boolean) as string[];
  if (!parts.length) parts.push('Sınıfı yok');
  parts.push(row.coach_name || 'Koçu yok');
  return parts.join(' · ');
}

export function periodPlace(p: AttendancePeriodRow) {
  if (p.source === 'library') return [p.place || 'Kütüphane', p.period_label].filter(Boolean).join(' · ');
  return p.period_label || 'Sınıf';
}

export function periodText(p: AttendancePeriodRow) {
  const parts = [PERIOD_STATUS_LABEL[p.status] || p.status];
  if (p.entry_time) parts.push(p.entry_time);
  if (p.exit_time) parts.push(`çıkış ${p.exit_time}`);
  return parts.join(' ');
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

export function csvEscape(value: string | number) {
  const text = String(value ?? '');
  return /[";\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
