export const ATTENDANCE_STATUS_LABELS: Record<string, { label: string; color: string; bg: string }> = {
  PRESENT:     { label: 'Var',          color: '#059669', bg: '#d1fae5' },
  ABSENT:      { label: 'Yok',          color: '#dc2626', bg: '#fee2e2' },
  LATE:        { label: 'Geç',          color: '#d97706', bg: '#fef3c7' },
  EXCUSED:     { label: 'İzinli',       color: '#6366f1', bg: '#e0e7ff' },
  NOT_AT_DESK: { label: 'Masada Değil', color: '#9333ea', bg: '#f3e8ff' },
};

export const PERIOD_LABELS: Record<string, string> = {
  MORNING: 'Sabah',
  AFTERNOON: 'Öğle',
  EVENING: 'Akşam',
  SABAH: 'Sabah',
  OGLE: 'Öğle',
  AKSAM: 'Akşam',
  GECE: 'Gece',
  TAM_GUN: 'Tam gün',
  OZEL: 'Özel',
  CUSTOM: 'Özel',
};

export const ALL_PERIYOT_OPTIONS = [
  { key: 'MORNING', label: 'Sabah', shortLabel: 'Sabah' },
  { key: 'AFTERNOON', label: 'Öğle', shortLabel: 'Öğle' },
  { key: 'EVENING', label: 'Akşam', shortLabel: 'Akşam' },
] as const;

export const PERIYOT_SIRA: Record<string, number> = {
  MORNING: 0,
  AFTERNOON: 1,
  EVENING: 2,
  CUSTOM: 3,
};

export function safeDate(iso: string): Date {
  return new Date(iso.includes('T') ? iso : `${iso}T12:00:00`);
}

export function toISODateLocal(d: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(d);
}

export function roundTo5Min(d: Date): string {
  const h = d.getHours().toString().padStart(2, '0');
  const m = (Math.floor(d.getMinutes() / 5) * 5).toString().padStart(2, '0');
  return `${h}:${m}`;
}
