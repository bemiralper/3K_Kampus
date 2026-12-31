import * as XLSX from 'xlsx';
import type { AttendanceAnalyticsStudent } from '@/lib/coaching-api';

export function istanbulTodayISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
}

export function shiftISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const MONTHS_TR = [
  'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
  'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
];

export function formatDateTR(iso: string): string {
  if (!iso || iso.length < 10) return iso;
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return iso;
  return `${d} ${MONTHS_TR[m - 1]} ${y}`;
}

export function formatDateTimeTR(iso?: string | null): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

export function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr');
}

export function fmtPct(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `%${value.toFixed(1).replace('.', ',')}`;
}

export const DAY_STATE_LABEL: Record<string, string> = {
  present: 'Var',
  late: 'Geç',
  absent: 'Gelmedi',
  partial: 'Kısmi devamsız',
  exit: 'Erken çıkış',
  excused: 'İzinli',
  not_at_desk: 'Masada Değil',
  none: 'Kayıt yok',
};

function safeExcelCell(value: string): string {
  const s = String(value ?? '');
  return s && ['=', '+', '-', '@', '\t', '\r'].includes(s[0]) ? `'${s}` : s;
}

export const SEVERITY_LABEL: Record<'alarm' | 'attention' | 'none', string> = {
  alarm: 'Kritik',
  attention: 'Dikkat',
  none: 'Normal',
};

export function exportStudentsExcel(
  rows: AttendanceAnalyticsStudent[],
  meta: { startDate: string; endDate: string; sourceLabel: string },
) {
  const sheetRows = rows.map((r) => ({
    'Öğrenci': safeExcelCell(r.student_name),
    'Sınıf': safeExcelCell(r.sinif_name || '—'),
    'Kütüphane Salonu': safeExcelCell(r.library_name || '—'),
    'Masa': safeExcelCell(r.library_seat || '—'),
    'Koç': safeExcelCell(r.coach_name || '—'),
    'Katılım %': r.attendance_rate ?? '',
    'Sınıf %': r.class_rate ?? '',
    'Kütüphane %': r.library_rate ?? '',
    'Okul Günü': r.school_days,
    'Devamsız Gün': r.absent_days,
    'Geç Gün': r.late_days,
    'Erken Çıkış': r.exit_days,
    'İzinli Gün': r.excused_days,
    'Masada Değil': r.not_at_desk_count,
    'Ardışık Devamsız': r.consecutive_absent,
    'Son 7G Devamsız': r.recent_7d_absent,
    'Önceki 7G Devamsız': r.prev_7d_absent,
    'Trend Farkı': r.trend_delta,
    'Risk': SEVERITY_LABEL[r.severity],
    'Son Bildirim': safeExcelCell(r.last_notification ? r.last_notification.status_label : 'Gönderilmedi'),
  }));
  const ws = XLSX.utils.json_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 24 }, { wch: 14 }, { wch: 16 }, { wch: 10 }, { wch: 20 },
    { wch: 11 }, { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 13 },
    { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 16 },
    { wch: 14 }, { wch: 16 }, { wch: 12 }, { wch: 10 }, { wch: 20 },
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Devam Analizi');
  const stamp = `${meta.startDate.replaceAll('-', '')}_${meta.endDate.replaceAll('-', '')}`;
  XLSX.writeFile(wb, `devam_analizi_${meta.sourceLabel}_${stamp}.xlsx`);
}
