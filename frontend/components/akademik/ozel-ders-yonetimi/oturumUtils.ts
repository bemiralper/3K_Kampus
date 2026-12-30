import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import type { BirebirOturum } from '@/lib/ozel-ders-api';
import { isHakedisLocked } from './oturumDurum';

dayjs.locale('tr');

export type WorkbenchView = 'akis' | 'saat' | 'ogretmen';
export type GroupByMode = 'gun' | 'ogretmen' | 'ogrenci';
export type RailFilter =
  | ''
  | 'overdue'
  | 'live'
  | 'done'
  | 'miss'
  | 'future'
  | 'telafi_pending'
  | 'wa_pending';

export type WaVisualState =
  | 'none'
  | 'unsent'
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed';

export type WaRowStatus = {
  state: WaVisualState;
  title: string;
  count: number;
};

const WA_FINAL_STATUSES = new Set([
  'ISLENDI',
  'ONLINE',
  'OGRENCI_GELMEDI',
  'OGRETMEN_GELMEDI',
  'IPTAL',
]);

/**
 * Liste satırı veya detaydan güncellenmiş kayıttan gerçek WhatsApp durumunu çözer.
 * Detay cevabı `bildirimler`, liste cevabı `bildirim_ozeti` taşır; ikisini de destekler.
 */
export function resolveWaRowStatus(r: BirebirOturum): WaRowStatus {
  const logs = r.bildirimler;
  if (logs && logs.length > 0) {
    let failedCount = 0;
    let pendingCount = 0;
    let sentCount = 0;
    let deliveredCount = 0;
    let readCount = 0;
    let firstError = '';
    for (const b of logs) {
      const st = (b.status || '').toUpperCase();
      if (st === 'READ') readCount += 1;
      else if (st === 'DELIVERED') deliveredCount += 1;
      else if (st === 'SENT') sentCount += 1;
      else if (st === 'PENDING' || st === 'SENDING') pendingCount += 1;
      else {
        failedCount += 1;
        if (!firstError && b.failed_reason) firstError = b.failed_reason;
      }
    }
    if (failedCount > 0) {
      return {
        state: 'failed',
        title: firstError
          ? `WhatsApp başarısız (${failedCount}): ${firstError}`
          : `${failedCount} WhatsApp bildirimi başarısız`,
        count: logs.length,
      };
    }
    if (readCount > 0) {
      return { state: 'read', title: 'WhatsApp okundu', count: logs.length };
    }
    if (deliveredCount > 0) {
      return { state: 'delivered', title: 'WhatsApp iletildi', count: logs.length };
    }
    if (sentCount > 0) {
      return { state: 'sent', title: 'WhatsApp gönderildi', count: logs.length };
    }
    if (pendingCount > 0) {
      return { state: 'pending', title: 'WhatsApp gönderim kuyruğunda', count: logs.length };
    }
  }

  const oz = r.bildirim_ozeti;
  if (oz && oz.count > 0) {
    const last = (oz.last_status || '').toUpperCase();
    if (oz.failed_count > 0 || last === 'FAILED') {
      return {
        state: 'failed',
        title: `${oz.failed_count || 1} WhatsApp bildirimi başarısız`,
        count: oz.count,
      };
    }
    if ((oz.read_count || 0) > 0 || last === 'READ') {
      return { state: 'read', title: 'WhatsApp okundu', count: oz.count };
    }
    if ((oz.delivered_count || 0) > 0 || last === 'DELIVERED') {
      return { state: 'delivered', title: 'WhatsApp iletildi', count: oz.count };
    }
    if (last === 'SENT') {
      return { state: 'sent', title: 'WhatsApp gönderildi', count: oz.count };
    }
    if ((oz.pending_count || 0) > 0 || last === 'PENDING' || last === 'SENDING') {
      return { state: 'pending', title: 'WhatsApp gönderim kuyruğunda', count: oz.count };
    }
    return { state: 'sent', title: `${oz.sent_count} WhatsApp bildirimi gönderildi`, count: oz.count };
  }

  if (WA_FINAL_STATUSES.has(r.durum)) {
    return { state: 'unsent', title: 'Mesaj gönderilmedi — tıklayıp gönderin', count: 0 };
  }
  return { state: 'none', title: '', count: 0 };
}
export type DatePreset = 'today' | 'week' | 'month' | 'custom';

export type SessionPhase =
  | 'overdue'
  | 'live'
  | 'today_upcoming'
  | 'future'
  | 'done'
  | 'miss'
  | 'cancel';

export function getSessionPhase(r: BirebirOturum, now = dayjs()): SessionPhase {
  if (r.durum === 'ISLENDI' || r.durum === 'ONLINE') return 'done';
  if (r.durum === 'OGRENCI_GELMEDI' || r.durum === 'OGRETMEN_GELMEDI') return 'miss';
  if (r.durum === 'IPTAL') return 'cancel';

  const today = now.format('YYYY-MM-DD');
  const nowHm = now.format('HH:mm');
  const d = r.session_date.slice(0, 10);
  const st = (r.start_time || '').slice(0, 5);
  const et = (r.end_time || '').slice(0, 5);

  if (d < today) return 'overdue';
  if (d > today) return 'future';
  if (et && et <= nowHm) return 'overdue';
  if (st && st <= nowHm && et && nowHm < et) return 'live';
  return 'today_upcoming';
}

export function isAttendanceAllowedNow(r: BirebirOturum, now = dayjs()): boolean {
  if (isHakedisLocked(r)) return false;
  const today = now.format('YYYY-MM-DD');
  if (r.session_date.slice(0, 10) > today) return false;
  if (r.telafi_oturum && r.telafi_oturum.durum !== 'IPTAL') return false;
  return r.durum === 'PLANLANDI';
}

export function phaseDotClass(phase: SessionPhase, oturumTuru?: string): string {
  if (phase === 'done') return 'is-done';
  if (phase === 'miss') return 'is-miss';
  if (phase === 'cancel') return 'is-cancel';
  if (phase === 'overdue') return 'is-overdue';
  if (phase === 'live') return 'is-live';
  if (oturumTuru === 'TELAFI') return 'is-makeup';
  return 'is-future';
}

export function phaseBlockClass(phase: SessionPhase, oturumTuru?: string): string {
  if (phase === 'done') return 'is-done';
  if (phase === 'miss') return 'is-miss';
  if (phase === 'overdue') return 'is-overdue';
  if (oturumTuru === 'TELAFI') return 'is-makeup';
  return '';
}

export function formatRangeLabel(start: string, end: string, preset: DatePreset): string {
  const s = dayjs(start);
  const e = dayjs(end);
  if (!s.isValid() || !e.isValid()) return 'Tarih seç';
  if (preset === 'today' || start === end) {
    return s.format('D MMM ddd');
  }
  if (preset === 'month' && s.date() === 1 && e.isSame(s.endOf('month'), 'day')) {
    return s.format('MMMM YYYY');
  }
  if (s.year() === e.year() && s.month() === e.month()) {
    return `${s.format('D')} – ${e.format('D MMM')}`;
  }
  return `${s.format('D MMM')} – ${e.format('D MMM')}`;
}

export function stepDateRange(
  start: string,
  end: string,
  preset: DatePreset,
  direction: -1 | 1,
): { start: string; end: string } {
  const s = dayjs(start);
  const e = dayjs(end);
  if (preset === 'today' || start === end) {
    const next = s.add(direction, 'day').format('YYYY-MM-DD');
    return { start: next, end: next };
  }
  if (preset === 'month') {
    const base = s.add(direction, 'month');
    return {
      start: base.startOf('month').format('YYYY-MM-DD'),
      end: base.endOf('month').format('YYYY-MM-DD'),
    };
  }
  if (preset === 'week') {
    const base = s.add(direction * 7, 'day');
    return {
      start: base.format('YYYY-MM-DD'),
      end: base.add(6, 'day').format('YYYY-MM-DD'),
    };
  }
  const span = Math.max(e.diff(s, 'day') + 1, 1);
  return {
    start: s.add(direction * span, 'day').format('YYYY-MM-DD'),
    end: e.add(direction * span, 'day').format('YYYY-MM-DD'),
  };
}

export function computeDistribution(rows: BirebirOturum[], now = dayjs()) {
  let overdue = 0;
  let live = 0;
  let done = 0;
  let miss = 0;
  let future = 0;
  let telafiPending = 0;
  let waPending = 0;

  for (const r of rows) {
    const phase = getSessionPhase(r, now);
    if (phase === 'overdue') overdue += 1;
    else if (phase === 'live' || phase === 'today_upcoming') live += 1;
    else if (phase === 'done') done += 1;
    else if (phase === 'miss' || phase === 'cancel') miss += 1;
    else future += 1;

    if (r.telafi_durumu === 'BEKLENIYOR') telafiPending += 1;
    if (resolveWaRowStatus(r).state === 'unsent') waPending += 1;
  }

  return { total: rows.length, overdue, live, done, miss, future, telafiPending, waPending };
}

export function matchesRailFilter(
  r: BirebirOturum,
  rail: RailFilter,
  now = dayjs(),
): boolean {
  if (!rail) return true;
  if (rail === 'telafi_pending') return r.telafi_durumu === 'BEKLENIYOR';
  if (rail === 'wa_pending') return resolveWaRowStatus(r).state === 'unsent';
  const phase = getSessionPhase(r, now);
  if (rail === 'overdue') return phase === 'overdue';
  if (rail === 'live') return phase === 'live' || phase === 'today_upcoming';
  if (rail === 'done') return phase === 'done';
  if (rail === 'miss') return phase === 'miss' || phase === 'cancel';
  if (rail === 'future') return phase === 'future';
  return true;
}

export function shortDayLabel(iso: string): string {
  const today = dayjs().format('YYYY-MM-DD');
  const tomorrow = dayjs().add(1, 'day').format('YYYY-MM-DD');
  const yesterday = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  if (iso === today) return `Bugün · ${dayjs(iso).format('D MMM dddd')}`;
  if (iso === tomorrow) return `Yarın · ${dayjs(iso).format('D MMM dddd')}`;
  if (iso === yesterday) return `Dün · ${dayjs(iso).format('D MMM dddd')}`;
  return dayjs(iso).format('D MMMM YYYY, dddd');
}

export function hourOf(timeStr: string): number {
  const h = Number((timeStr || '09:00').slice(0, 2));
  return Number.isFinite(h) ? h : 9;
}

export function computeHourBounds(rows: { start_time: string; end_time: string }[]): number[] {
  if (rows.length === 0) {
    return [9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
  }
  const minH = Math.max(7, Math.min(...rows.map((r) => hourOf(r.start_time))) - 1);
  const maxH = Math.min(22, Math.max(...rows.map((r) => hourOf(r.end_time)), minH + 4));
  const out: number[] = [];
  for (let h = minH; h <= maxH; h += 1) out.push(h);
  return out;
}

const PREF_VIEW_KEY = 'ozel-ders-owb-view';
const PREF_GROUP_KEY = 'ozel-ders-owb-group';
const PREF_WA_ISLENDI_KEY = 'ozel-ders-owb-wa-islendi';

export function readWaOnIslendi(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(PREF_WA_ISLENDI_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveWaOnIslendi(enabled: boolean) {
  try {
    localStorage.setItem(PREF_WA_ISLENDI_KEY, enabled ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function readWorkbenchView(): WorkbenchView {
  if (typeof window === 'undefined') return 'akis';
  try {
    const v = localStorage.getItem(PREF_VIEW_KEY);
    if (v === 'akis' || v === 'saat' || v === 'ogretmen') return v;
  } catch {
    /* ignore */
  }
  return 'akis';
}

export function saveWorkbenchView(v: WorkbenchView) {
  try {
    localStorage.setItem(PREF_VIEW_KEY, v);
  } catch {
    /* ignore */
  }
}

export function readWorkbenchGroup(): GroupByMode {
  if (typeof window === 'undefined') return 'gun';
  try {
    const v = localStorage.getItem(PREF_GROUP_KEY);
    if (v === 'gun' || v === 'ogretmen' || v === 'ogrenci') return v;
  } catch {
    /* ignore */
  }
  return 'gun';
}

export function saveWorkbenchGroup(g: GroupByMode) {
  try {
    localStorage.setItem(PREF_GROUP_KEY, g);
  } catch {
    /* ignore */
  }
}
