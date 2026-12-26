'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  MessageCircle,
} from 'lucide-react';
import type {
  CoachStudentProfileData,
  Student360ActionId,
  Student360TabId,
} from '@/lib/coach-api';

type PanelId = Exclude<Student360TabId, 'genel'>;
type FeedKind = 'all' | 'meeting' | 'exam' | 'attendance';

interface WorkspaceOverviewProps {
  profile: CoachStudentProfileData;
  onNavigateTab?: (tab: PanelId) => void;
  onAction?: (action: Student360ActionId) => void;
}

interface TimelineEntry {
  id: string;
  kind: Exclude<FeedKind, 'all'>;
  title: string;
  subtitle: string;
  date?: string | null;
  sortKey: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function daysSince(d?: string | null): number | null {
  if (!d) return null;
  const then = new Date(d);
  if (Number.isNaN(then.getTime())) return null;
  return Math.floor((Date.now() - then.getTime()) / 86_400_000);
}

function fmtDate(d?: string | null) {
  if (!d) return '—';
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

function toTimestamp(d?: string | null): number {
  if (!d) return 0;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export default function WorkspaceOverview({
  profile,
  onNavigateTab,
  onAction,
}: WorkspaceOverviewProps) {
  const [feedFilter, setFeedFilter] = useState<FeedKind>('all');

  const qs = profile.quick_stats || {};
  const ov = asRecord(profile.overview);
  const exam = asRecord(ov?.exam_summary) || {};
  const program = asRecord(ov?.current_week_program);

  const overdue = Number(qs.overdue_homework_count ?? qs.overdue_homework ?? 0) || 0;
  const pending =
    Number(qs.pending_manual_assignments ?? ov?.pending_manual_assignments ?? qs.open_assignments ?? 0) || 0;
  const lastNet = qs.last_exam_net ?? (exam.last_exam_net as number | undefined);
  const lastExamName = (exam.last_exam_name as string | undefined) || null;
  const lastExamDate = (exam.last_exam_date as string | undefined) || null;
  const programPct =
    qs.program_completion_percent ??
    qs.program_completion ??
    (program?.completion_percent as number | undefined);
  const meetingDays = daysSince(profile.last_meeting?.date || qs.last_meeting_date || null);
  const totalMeetings = Number(qs.total_meetings ?? 0) || 0;

  const signals = useMemo(() => {
    const list: Array<{
      id: string;
      tone: 'danger' | 'warn' | 'info' | 'ok';
      label: string;
      cta: string;
      Icon: typeof AlertCircle;
      onClick: () => void;
    }> = [];

    if (overdue > 0) {
      list.push({
        id: 'overdue',
        tone: 'danger',
        label: `${overdue} geciken ödev`,
        cta: 'İncele →',
        Icon: AlertCircle,
        onClick: () => onNavigateTab?.('odevler'),
      });
    } else if (pending > 0) {
      list.push({
        id: 'pending',
        tone: 'info',
        label: `${pending} açık ödev`,
        cta: 'Ödevler →',
        Icon: BookOpen,
        onClick: () => onNavigateTab?.('odevler'),
      });
    }

    if (meetingDays != null && meetingDays >= 14) {
      list.push({
        id: 'stale-meeting',
        tone: 'warn',
        label: `${meetingDays} gündür görüşme yok`,
        cta: 'Görüşme ekle →',
        Icon: MessageCircle,
        onClick: () => onAction?.('gorusme-ekle'),
      });
    }

    if (!program && programPct == null) {
      list.push({
        id: 'no-program',
        tone: 'info',
        label: 'Bu hafta program yok',
        cta: 'Oluştur →',
        Icon: Calendar,
        onClick: () => onAction?.('program'),
      });
    }

    if (list.length === 0) {
      list.push({
        id: 'ok',
        tone: 'ok',
        label: 'Acil aksiyon yok, süreç yolunda',
        cta: 'Ödev ver →',
        Icon: CheckCircle2,
        onClick: () => onAction?.('odev-ver'),
      });
    }

    return list;
  }, [overdue, pending, meetingDays, program, programPct, onNavigateTab, onAction]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const entries: TimelineEntry[] = [];

    const recentMeetings = Array.isArray(ov?.recent_meetings)
      ? (ov!.recent_meetings as Array<{
          id?: number;
          tarih?: string;
          gorusme_tarihi?: string;
          konu?: string;
        }>)
      : [];

    recentMeetings.slice(0, 6).forEach((m, idx) => {
      const d = m.gorusme_tarihi || m.tarih;
      entries.push({
        id: `meeting-${m.id ?? idx}`,
        kind: 'meeting',
        title: m.konu || 'Koçluk görüşmesi',
        subtitle: 'Görüşme kaydı',
        date: d,
        sortKey: toTimestamp(d),
      });
    });

    if (entries.length === 0 && profile.last_meeting?.date) {
      entries.push({
        id: 'meeting-last',
        kind: 'meeting',
        title: profile.last_meeting.konu || 'Koçluk görüşmesi',
        subtitle: 'Son görüşme',
        date: profile.last_meeting.date,
        sortKey: toTimestamp(profile.last_meeting.date),
      });
    }

    if (lastExamName || lastNet != null) {
      entries.push({
        id: 'exam-last',
        kind: 'exam',
        title: lastExamName || 'Son deneme sınavı',
        subtitle: lastNet != null ? `Net: ${Number(lastNet).toFixed(1)}` : 'Sınav kaydı',
        date: lastExamDate,
        sortKey: toTimestamp(lastExamDate),
      });
    }

    (profile.attendance?.events ?? []).slice(0, 8).forEach((row, idx) => {
      entries.push({
        id: `att-${row.date}-${row.kind}-${idx}`,
        kind: 'attendance',
        title: `${row.kind_label} · ${row.source_label}`,
        subtitle: [row.period, row.time, row.note?.trim()].filter(Boolean).join(' · ') || 'Yoklama kaydı',
        date: row.date,
        sortKey: toTimestamp(row.date),
      });
    });

    entries.sort((a, b) => b.sortKey - a.sortKey);
    return entries;
  }, [ov, profile.last_meeting, profile.attendance?.events, lastExamName, lastNet, lastExamDate]);

  const filteredTimeline = useMemo(() => {
    if (feedFilter === 'all') return timeline.slice(0, 10);
    return timeline.filter((e) => e.kind === feedFilter).slice(0, 10);
  }, [timeline, feedFilter]);

  return (
    <div className="s360r-overview">
      <div className="s360r-signal-strip" aria-label="Öncelikli sinyaller">
        {signals.map(({ id, tone, label, cta, Icon, onClick }) => (
          <button key={id} type="button" className={`s360r-signal is-${tone}`} onClick={onClick}>
            <Icon size={15} />
            <span>{label}</span>
            <span className="s360r-signal-cta">{cta}</span>
          </button>
        ))}
      </div>

      <div className="s360r-metrics" aria-label="Özet göstergeler">
        <button
          type="button"
          className={`s360r-metric${overdue > 0 ? ' is-alert' : ''}`}
          onClick={() => onNavigateTab?.('odevler')}
        >
          <strong>{overdue}</strong>
          <span>Geciken Ödev</span>
          <small>{pending > 0 ? `${pending} açık ödev` : 'Açık ödev yok'}</small>
        </button>

        <button type="button" className="s360r-metric" onClick={() => onNavigateTab?.('sinavlar')}>
          <strong>{lastNet != null ? Number(lastNet).toFixed(1) : '—'}</strong>
          <span>Son Net</span>
          <small>{lastExamName || 'Sınav kaydı yok'}</small>
        </button>

        <button type="button" className="s360r-metric" onClick={() => onNavigateTab?.('program')}>
          <strong>{programPct != null ? `%${Math.round(Number(programPct))}` : '—'}</strong>
          <span>Haftalık Program</span>
          <small>{program ? 'Aktif plan' : 'Plan oluşturulmadı'}</small>
        </button>

        <button type="button" className="s360r-metric" onClick={() => onNavigateTab?.('gorusmeler')}>
          <strong>{totalMeetings}</strong>
          <span>Görüşme</span>
          <small>
            {meetingDays == null ? 'Henüz yok' : meetingDays === 0 ? 'Bugün' : `${meetingDays} gün önce`}
          </small>
        </button>
      </div>

      {program && programPct != null && (
        <section className="s360r-card">
          <div className="s360r-program-bar-wrap">
            <div className="s360r-program-bar-top">
              <span>
                Bu haftaki çalışma programı ({fmtDate(program.week_start as string)} –{' '}
                {fmtDate(program.week_end as string)})
              </span>
              <strong>%{Math.round(Number(programPct))}</strong>
            </div>
            <div className="s360r-program-track">
              <div
                className="s360r-program-fill"
                style={{ width: `${Math.min(100, Math.max(0, Number(programPct)))}%` }}
              />
            </div>
          </div>
        </section>
      )}

      <section className="s360r-card" aria-label="Birleşik aktivite akışı">
        <div className="s360r-feed-head">
          <h2 className="s360r-feed-title">Son Hareketler</h2>
          <div className="s360r-feed-filters" role="tablist" aria-label="Akış filtresi">
            {(
              [
                ['all', 'Tümü'],
                ['meeting', 'Görüşme'],
                ['exam', 'Sınav'],
                ['attendance', 'Yoklama'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={feedFilter === id}
                className={`s360r-filter-pill${feedFilter === id ? ' is-active' : ''}`}
                onClick={() => setFeedFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredTimeline.length === 0 ? (
          <div className="s360r-feed-empty">Bu kategoride henüz hareket kaydı bulunmuyor.</div>
        ) : (
          <ul className="s360r-timeline">
            {filteredTimeline.map((entry) => (
              <li className="s360r-timeline-item" key={entry.id}>
                <span className={`s360r-timeline-icon is-${entry.kind}`}>
                  {entry.kind === 'meeting' ? (
                    <MessageCircle size={14} />
                  ) : entry.kind === 'exam' ? (
                    <BarChart3 size={14} />
                  ) : entry.kind === 'attendance' ? (
                    <Clock size={14} />
                  ) : (
                    <CalendarCheck size={14} />
                  )}
                </span>
                <div className="s360r-timeline-body">
                  <strong>{entry.title}</strong>
                  <span>{entry.subtitle}</span>
                </div>
                <span className="s360r-timeline-date">{fmtDate(entry.date)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
