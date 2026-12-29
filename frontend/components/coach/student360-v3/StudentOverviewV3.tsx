'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  LogOut,
  MessageCircle,
  UserX,
} from 'lucide-react';
import type {
  CoachStudentProfileData,
  Student360ActionId,
} from '@/lib/coach-api';
import { isoToLocalDate } from '@/lib/date-utils';
import { APP_TIMEZONE } from '@/lib/format-date';
import s from './StudentProfileV3.module.css';

export type V3Tab = 'ozet' | 'odevler' | 'sinavlar' | 'iletisim';
type FeedFilter = 'all' | 'meeting' | 'exam' | 'attendance';
type FeedKind = Exclude<FeedFilter, 'all'>;

interface Props {
  profile: CoachStudentProfileData;
  onSelectTab: (tab: V3Tab, extra?: { openProgram?: boolean }) => void;
  onAction: (action: Student360ActionId) => void;
}

interface TimelineRow {
  id: string;
  kind: FeedKind;
  attKind?: 'absent' | 'late' | 'exit';
  title: string;
  sub: string;
  badge?: string;
  badgeTone?: 'blue' | 'good' | 'warn' | 'bad' | 'muted';
  date?: string | null;
  dateLabel: string;
  group: string;
  at: number;
  onClick?: () => void;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  return v as Record<string, unknown>;
}

function parseDateSafe(d?: string | null): Date | null {
  if (!d) return null;
  const local = isoToLocalDate(d);
  if (local) return local;
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function fmtDate(d?: string | null) {
  const dt = parseDateSafe(d);
  if (!dt) return '';
  return dt.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    timeZone: isoToLocalDate(d || '') ? undefined : APP_TIMEZONE,
  });
}

function daysSince(d?: string | null): number | null {
  const dt = parseDateSafe(d);
  if (!dt) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const cmp = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  return Math.floor((today.getTime() - cmp.getTime()) / 86_400_000);
}

function ts(d?: string | null) {
  const dt = parseDateSafe(d);
  return dt ? dt.getTime() : 0;
}

function bucketLabel(d?: string | null, fallback = 'Öne çıkan'): string {
  const dt = parseDateSafe(d);
  if (!dt) return fallback;
  const diffDays = daysSince(d) ?? 0;
  if (diffDays <= 0) return 'Bugün';
  if (diffDays === 1) return 'Dün';
  if (diffDays <= 7) return 'Bu hafta';
  if (diffDays <= 30) return 'Son 30 gün';
  return dt.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
}

export default function StudentOverviewV3({ profile, onSelectTab, onAction }: Props) {
  const [filter, setFilter] = useState<FeedFilter>('all');
  const [expanded, setExpanded] = useState(false);

  const qs = profile.quick_stats || {};
  const ov = asRecord(profile.overview);
  const exam = asRecord(ov?.exam_summary) || {};
  const program = asRecord(ov?.current_week_program);

  const overdue = Number(qs.overdue_homework_count ?? qs.overdue_homework ?? 0) || 0;
  const pending =
    Number(qs.pending_manual_assignments ?? ov?.pending_manual_assignments ?? qs.open_assignments ?? 0) || 0;
  const lastNet = qs.last_exam_net ?? (exam.last_exam_net as number | undefined);
  const lastExamName = (exam.last_exam_name as string | undefined) || null;
  const lastExamDate =
    (exam.last_exam_date as string | undefined) ||
    (exam.date as string | undefined) ||
    (exam.exam_date as string | undefined) ||
    null;
  const programPct =
    qs.program_completion_percent ??
    qs.program_completion ??
    (program?.completion_percent as number | undefined);
  const meetingDays = daysSince(profile.last_meeting?.date || qs.last_meeting_date || null);
  const totalMeetings = Number(qs.total_meetings ?? 0) || 0;

  const alerts = useMemo(() => {
    const out: Array<{
      id: string;
      cls: string;
      text: string;
      Icon: typeof AlertCircle;
      onClick: () => void;
    }> = [];

    if (overdue > 0) {
      out.push({
        id: 'overdue',
        cls: s.alertDanger,
        text: `${overdue} geciken ödev var`,
        Icon: AlertCircle,
        onClick: () => onSelectTab('odevler'),
      });
    } else if (pending > 0) {
      out.push({
        id: 'pending',
        cls: s.alertInfo,
        text: `${pending} açık ödev takip bekliyor`,
        Icon: BookOpen,
        onClick: () => onSelectTab('odevler'),
      });
    }

    if (meetingDays != null && meetingDays >= 14) {
      out.push({
        id: 'meeting',
        cls: s.alertWarn,
        text: `${meetingDays} gündür görüşme yok`,
        Icon: MessageCircle,
        onClick: () => onAction('gorusme-ekle'),
      });
    }

    if (!program && programPct == null) {
      out.push({
        id: 'program',
        cls: s.alertInfo,
        text: 'Bu hafta program oluşturulmamış',
        Icon: Calendar,
        onClick: () => onSelectTab('odevler', { openProgram: true }),
      });
    }

    if (out.length === 0) {
      out.push({
        id: 'ok',
        cls: s.alertOk,
        text: 'Acil aksiyon yok, süreç yolunda',
        Icon: CheckCircle2,
        onClick: () => onAction('odev-ver'),
      });
    }
    return out;
  }, [overdue, pending, meetingDays, program, programPct, onSelectTab, onAction]);

  const feed = useMemo<TimelineRow[]>(() => {
    const items: TimelineRow[] = [];

    const recentMeetings = Array.isArray(ov?.recent_meetings)
      ? (ov!.recent_meetings as Array<{
          id?: number;
          tarih?: string;
          gorusme_tarihi?: string;
          konu?: string;
        }>)
      : [];

    recentMeetings.slice(0, 6).forEach((m, i) => {
      const d = m.gorusme_tarihi || m.tarih;
      items.push({
        id: `m-${m.id ?? i}`,
        kind: 'meeting',
        title: m.konu || 'Koçluk görüşmesi',
        sub: 'Görüşme kaydı',
        badge: 'Görüşme',
        badgeTone: 'good',
        date: d,
        dateLabel: fmtDate(d) || 'Tarih yok',
        group: bucketLabel(d, 'Görüşmeler'),
        at: ts(d),
        onClick: () => onSelectTab('iletisim'),
      });
    });

    if (items.length === 0 && profile.last_meeting?.date) {
      const d = profile.last_meeting.date;
      items.push({
        id: 'm-last',
        kind: 'meeting',
        title: profile.last_meeting.konu || 'Koçluk görüşmesi',
        sub: 'Son görüşme',
        badge: 'Görüşme',
        badgeTone: 'good',
        date: d,
        dateLabel: fmtDate(d) || 'Tarih yok',
        group: bucketLabel(d, 'Görüşmeler'),
        at: ts(d),
        onClick: () => onSelectTab('iletisim'),
      });
    }

    if (lastExamName || lastNet != null) {
      const parsedAt = ts(lastExamDate);
      items.push({
        id: 'ex-last',
        kind: 'exam',
        title: lastExamName || 'Son deneme sınavı',
        sub: 'Deneme sonucu · Karne ve analiz',
        badge: lastNet != null ? `${Number(lastNet).toFixed(2).replace('.', ',')} net` : 'Sınav',
        badgeTone: 'blue',
        date: lastExamDate,
        dateLabel: fmtDate(lastExamDate) || 'Son sınav',
        group: lastExamDate ? bucketLabel(lastExamDate, 'Öne çıkan') : 'Öne çıkan',
        // Tarih bilgisi eksikse Ekim kayıtlarının dibine gömülmesin; en üstte öne çıksın.
        at: parsedAt || Date.now() + 1,
        onClick: () => onSelectTab('sinavlar'),
      });
    }

    (profile.attendance?.events ?? []).slice(0, 12).forEach((ev, i) => {
      const attKind: 'absent' | 'late' | 'exit' =
        ev.kind === 'absent' ? 'absent' : ev.kind === 'late' ? 'late' : 'exit';
      items.push({
        id: `att-${ev.date}-${ev.kind}-${i}`,
        kind: 'attendance',
        attKind,
        title: ev.source_label || 'Yoklama',
        sub: [ev.period, ev.time, ev.note?.trim()].filter(Boolean).join(' · ') || 'Yoklama kaydı',
        badge: ev.kind_label,
        badgeTone: attKind === 'absent' ? 'bad' : attKind === 'late' ? 'warn' : 'muted',
        date: ev.date,
        dateLabel: fmtDate(ev.date) || '—',
        group: bucketLabel(ev.date, 'Yoklama'),
        at: ts(ev.date),
      });
    });

    return items.sort((a, b) => b.at - a.at);
  }, [ov, profile.last_meeting, profile.attendance?.events, lastExamName, lastNet, lastExamDate, onSelectTab]);

  const counts = useMemo(
    () => ({
      all: feed.length,
      meeting: feed.filter((x) => x.kind === 'meeting').length,
      exam: feed.filter((x) => x.kind === 'exam').length,
      attendance: feed.filter((x) => x.kind === 'attendance').length,
    }),
    [feed],
  );

  const filtered = useMemo(
    () => (filter === 'all' ? feed : feed.filter((x) => x.kind === filter)),
    [feed, filter],
  );

  const LIMIT = filter === 'all' ? 6 : 10;
  const visible = expanded ? filtered : filtered.slice(0, LIMIT);
  const hiddenCount = Math.max(0, filtered.length - visible.length);

  const grouped = useMemo(() => {
    const out: Array<{ label: string; rows: TimelineRow[] }> = [];
    visible.forEach((row) => {
      const last = out[out.length - 1];
      if (last && last.label === row.group) last.rows.push(row);
      else out.push({ label: row.group, rows: [row] });
    });
    return out;
  }, [visible]);

  const badgeClass = (tone?: TimelineRow['badgeTone']) => {
    if (tone === 'blue') return s.tlBadgeBlue;
    if (tone === 'good') return s.tlBadgeGood;
    if (tone === 'warn') return s.tlBadgeWarn;
    if (tone === 'bad') return s.tlBadgeBad;
    return s.tlBadgeMuted;
  };

  const nodeClass = (row: TimelineRow) => {
    if (row.kind === 'exam') return s.tlNodeBlue;
    if (row.kind === 'meeting') return s.tlNodeGood;
    if (row.attKind === 'absent') return s.tlNodeBad;
    if (row.attKind === 'late') return s.tlNodeWarn;
    return s.tlNodeMuted;
  };

  const renderNodeIcon = (row: TimelineRow) => {
    if (row.kind === 'exam') return <BarChart3 size={14} />;
    if (row.kind === 'meeting') return <MessageCircle size={14} />;
    if (row.attKind === 'absent') return <UserX size={14} />;
    if (row.attKind === 'late') return <Clock size={14} />;
    return <LogOut size={14} />;
  };

  return (
    <div className={s.stack}>
      <div className={s.alertRow}>
        {alerts.map(({ id, cls, text, Icon, onClick }) => (
          <button key={id} type="button" className={`${s.alertPill} ${cls}`} onClick={onClick}>
            <Icon size={14} />
            <span>{text}</span>
          </button>
        ))}
      </div>

      <div className={s.kpiStrip}>
        <button type="button" className={s.kpiCell} onClick={() => onSelectTab('sinavlar')}>
          <span className={s.kpiLabel}>Son Net</span>
          <strong className={s.kpiValue}>
            {lastNet != null ? Number(lastNet).toFixed(1) : '—'}
          </strong>
          <span className={s.kpiSub}>{lastExamName || 'Sınav kaydı yok'}</span>
        </button>

        <button type="button" className={s.kpiCell} onClick={() => onSelectTab('odevler')}>
          <span className={s.kpiLabel}>Geciken Ödev</span>
          <strong className={`${s.kpiValue}${overdue > 0 ? ` ${s.kpiAlert}` : ''}`}>
            {overdue}
          </strong>
          <span className={s.kpiSub}>{pending > 0 ? `${pending} açık ödev` : 'Açık ödev yok'}</span>
        </button>

        <button
          type="button"
          className={s.kpiCell}
          onClick={() => onSelectTab('odevler', { openProgram: true })}
        >
          <span className={s.kpiLabel}>Haftalık Program</span>
          <strong className={s.kpiValue}>
            {programPct != null ? `%${Math.round(Number(programPct))}` : '—'}
          </strong>
          <span className={s.kpiSub}>{program ? 'Aktif plan' : 'Plan yok'}</span>
        </button>

        <button type="button" className={s.kpiCell} onClick={() => onSelectTab('iletisim')}>
          <span className={s.kpiLabel}>Görüşme</span>
          <strong className={s.kpiValue}>{totalMeetings}</strong>
          <span className={s.kpiSub}>
            {meetingDays == null ? 'Henüz yok' : meetingDays === 0 ? 'Bugün' : `${meetingDays} gün önce`}
          </span>
        </button>
      </div>

      {program && programPct != null && (
        <div className={s.meter}>
          <div className={s.meterTop}>
            <span>
              Bu hafta: {fmtDate(program.week_start as string)} – {fmtDate(program.week_end as string)}
            </span>
            <strong>%{Math.round(Number(programPct))}</strong>
          </div>
          <div className={s.meterTrack}>
            <div
              className={s.meterFill}
              style={{ width: `${Math.min(100, Math.max(0, Number(programPct)))}%` }}
            />
          </div>
        </div>
      )}

      <section className={s.section}>
        <div className={s.sectionHead}>
          <h2 className={s.sectionTitle}>Son Hareketler</h2>
          <div className={s.filterGroup} role="tablist" aria-label="Hareket filtresi">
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
                aria-selected={filter === id}
                className={`${s.filterBtn}${filter === id ? ` ${s.filterBtnActive}` : ''}`}
                onClick={() => {
                  setFilter(id);
                  setExpanded(false);
                }}
              >
                <span>{label}</span>
                {counts[id] > 0 && <span className={s.filterCount}>{counts[id]}</span>}
              </button>
            ))}
          </div>
        </div>

        {grouped.length === 0 ? (
          <div className={s.empty}>Bu filtrede henüz hareket kaydı bulunmuyor.</div>
        ) : (
          <div className={s.tlWrap}>
            {grouped.map((g) => (
              <div key={g.label} className={s.tlGroup}>
                <div className={s.tlGroupLabel}>{g.label}</div>
                <ul className={s.tlList}>
                  {g.rows.map((row) => {
                    const inner = (
                      <>
                        <span className={`${s.tlNode} ${nodeClass(row)}`}>
                          {renderNodeIcon(row)}
                        </span>
                        <div className={s.tlContent}>
                          <span className={s.tlTitle}>{row.title}</span>
                          <span className={s.tlSub}>{row.sub}</span>
                        </div>
                        <div className={s.tlRight}>
                          {row.badge && (
                            <span className={`${s.tlBadge} ${badgeClass(row.badgeTone)}`}>
                              {row.badge}
                            </span>
                          )}
                          <span className={s.tlDate}>{row.dateLabel}</span>
                          {row.onClick && <ChevronRight size={14} className={s.tlChev} />}
                        </div>
                      </>
                    );

                    return (
                      <li key={row.id} className={s.tlItem}>
                        {row.onClick ? (
                          <button
                            type="button"
                            className={`${s.tlRow} ${s.tlRowClickable}${
                              row.kind === 'exam' ? ` ${s.tlRowHighlight}` : ''
                            }`}
                            onClick={row.onClick}
                          >
                            {inner}
                          </button>
                        ) : (
                          <div className={s.tlRow}>{inner}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}

            {hiddenCount > 0 ? (
              <button
                type="button"
                className={s.tlMoreBtn}
                onClick={() => setExpanded(true)}
              >
                +{hiddenCount} hareket daha göster
              </button>
            ) : expanded && filtered.length > LIMIT ? (
              <button
                type="button"
                className={s.tlMoreBtn}
                onClick={() => setExpanded(false)}
              >
                Daha az göster
              </button>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
