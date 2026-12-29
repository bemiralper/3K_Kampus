'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import Link from 'next/link';
import {
  BookMarked,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  GraduationCap,
  KeySquare,
  LayoutGrid,
  List,
  MapPin,
  Moon,
  ShieldAlert,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  studentPortalApi,
  type CampusLifeResponse,
  type ScheduleDay,
  type ScheduleItem,
  type UnifiedScheduleResponse,
} from '@/lib/student-portal-api';
import { fetchPortalCached, getCachedPortalData } from '@/lib/student-portal-cache';
import StudentDialog from '@/components/student/StudentDialog';

const SHORT_WEEKDAYS_TR = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

type CalendarTab = 'hafta' | 'ay' | 'yoklama';
type WeekLayoutMode = 'board' | 'list';
type KindFilter = 'all' | 'group_lesson' | 'private_lesson' | 'exam' | 'homework' | 'other';
type AttendanceFilter = 'all' | 'absent' | 'late' | 'excused';

const KIND_FILTER_OPTIONS: Array<{
  key: KindFilter;
  label: string;
  dotColor: string;
}> = [
  { key: 'all', label: 'Tümü', dotColor: 'var(--sp-accent)' },
  { key: 'group_lesson', label: 'Grup Dersi', dotColor: '#2563eb' },
  { key: 'private_lesson', label: 'Özel Ders', dotColor: '#0d9488' },
  { key: 'exam', label: 'Sınav', dotColor: '#f97316' },
  { key: 'homework', label: 'Ödev', dotColor: '#d946ef' },
  { key: 'other', label: 'Etkinlik & Tatil', dotColor: '#ef4444' },
];

function isPinnedCalendarItem(item: ScheduleItem): boolean {
  return (
    item.kind === 'homework' ||
    item.kind === 'exam' ||
    item.kind === 'holiday' ||
    item.kind === 'event' ||
    item.all_day
  );
}

interface BoardLessonBlock {
  key: string;
  item: ScheduleItem;
  startTime: string;
  endTime: string;
  blockCount: number;
  isLive: boolean;
}

function groupConsecutiveLessons(items: ScheduleItem[]): BoardLessonBlock[] {
  const blocks: BoardLessonBlock[] = [];
  for (const item of items) {
    const prev = blocks[blocks.length - 1];
    const canMerge =
      prev &&
      item.kind === 'group_lesson' &&
      prev.item.kind === 'group_lesson' &&
      prev.item.title === item.title &&
      (prev.item.teacher_name || '') === (item.teacher_name || '') &&
      (prev.item.room_name || '') === (item.room_name || '');

    if (canMerge) {
      prev.endTime = item.end_time || prev.endTime;
      prev.blockCount += 1;
      prev.isLive = prev.isLive || item.state === 'live';
      const mergedTopics = [prev.item.covered_topic, item.covered_topic]
        .filter((t): t is string => Boolean(t && t.trim()))
        .filter((t, idx, arr) => arr.indexOf(t) === idx)
        .join(', ');
      prev.item = {
        ...prev.item,
        end_time: prev.endTime,
        subtitle: `${prev.blockCount} ders bloğu`,
        covered_topic: mergedTopics || prev.item.covered_topic,
        state: prev.isLive ? 'live' : prev.item.state,
      };
    } else {
      blocks.push({
        key: item.id,
        item,
        startTime: item.start_time || '',
        endTime: item.end_time || '',
        blockCount: 1,
        isLive: item.state === 'live',
      });
    }
  }
  return blocks;
}

function boardKindShortLabel(item: ScheduleItem): string {
  switch (item.kind) {
    case 'homework':
      return 'Ödev';
    case 'exam':
      return 'Sınav';
    case 'private_lesson':
      return 'Birebir';
    case 'holiday':
      return 'Tatil';
    case 'event':
      return 'Etkinlik';
    default:
      return kindLabelOf(item);
  }
}

function renderBoardKindIcon(kind: ScheduleItem['kind']) {
  switch (kind) {
    case 'exam':
      return <GraduationCap size={11} strokeWidth={2.4} />;
    case 'homework':
      return <ClipboardCheck size={11} strokeWidth={2.4} />;
    case 'private_lesson':
      return <Sparkles size={11} strokeWidth={2.4} />;
    default:
      return <CalendarDays size={11} strokeWidth={2.4} />;
  }
}

function boardSecondaryText(item: ScheduleItem, classroomName?: string | null): string {
  if (item.kind === 'homework') {
    return item.teacher_name || item.subtitle || 'Koç Kontrolü';
  }
  if (item.kind === 'exam') {
    return item.room_name || item.subtitle || 'Deneme Sınavı';
  }
  if (item.kind === 'private_lesson') {
    return item.teacher_name || item.room_name || 'Birebir Etüt';
  }
  if (item.kind === 'group_lesson') {
    const differentRoom =
      item.room_name && classroomName && item.room_name.trim() !== classroomName.trim()
        ? item.room_name
        : '';
    if (item.teacher_name && differentRoom) return `${item.teacher_name} · ${differentRoom}`;
    if (item.teacher_name) return item.teacher_name;
    if (differentRoom) return differentRoom;
    return item.subtitle || '';
  }
  return item.room_name || item.teacher_name || item.subtitle || '';
}

function kindLabelOf(item: ScheduleItem): string {
  if (item.kind_label) return item.kind_label;
  switch (item.kind) {
    case 'group_lesson':
      return 'Grup Dersi';
    case 'private_lesson':
      return 'Özel Ders';
    case 'exam':
      return 'Sınav';
    case 'homework':
      return 'Koç Ödevi';
    case 'holiday':
      return 'Resmi Tatil';
    default:
      return 'Etkinlik';
  }
}

function matchesKindFilter(item: ScheduleItem, filter: KindFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'other') return item.kind === 'holiday' || item.kind === 'event';
  return item.kind === filter;
}

function isoOf(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfWeekMonday(base: Date): Date {
  const copy = new Date(base);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(base: Date, delta: number): Date {
  const copy = new Date(base);
  copy.setDate(copy.getDate() + delta);
  return copy;
}

function parseIsoDate(isoDate: string): Date {
  return new Date(`${isoDate}T12:00:00`);
}

function formatLongDateTR(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    weekday: 'long',
  });
}

function formatShortDayMonthTR(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate.slice(5);
  return parsed.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
  });
}

function formatPeriodTitleTR(startIso: string, endIso: string, tab: CalendarTab, anchor: Date): string {
  if (tab === 'ay') {
    const label = anchor.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    return label.charAt(0).toLocaleUpperCase('tr-TR') + label.slice(1);
  }
  const s = parseIsoDate(startIso);
  const e = parseIsoDate(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
    return `${startIso} – ${endIso}`;
  }
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
    const monthYear = e.toLocaleDateString('tr-TR', { month: 'long', year: 'numeric' });
    return `${s.getDate()} – ${e.getDate()} ${monthYear}`;
  }
  const startPart = s.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
  const endPart = e.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${startPart} – ${endPart}`;
}

export default function StudentScheduleAndAttendancePage() {
  const [tab, setTab] = useState<CalendarTab>('hafta');
  const [weekLayout, setWeekLayout] = useState<WeekLayoutMode>('board');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [attFilter, setAttFilter] = useState<AttendanceFilter>('all');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [selectedDayIso, setSelectedDayIso] = useState<string>(() => isoOf(new Date()));
  const [schedule, setSchedule] = useState<UnifiedScheduleResponse | null>(null);
  const [campus, setCampus] = useState<CampusLifeResponse | null>(() =>
    getCachedPortalData<CampusLifeResponse>('campus'),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState<(ScheduleItem & { date: string }) | null>(null);
  const selectedDayIsoRef = useRef(selectedDayIso);
  selectedDayIsoRef.current = selectedDayIso;

  const changeTab = (next: CalendarTab) => {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', next);
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  };

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested === 'hafta' || requested === 'ay' || requested === 'yoklama') {
      setTab(requested);
    }
  }, []);

  const range = useMemo(() => {
    if (tab === 'ay') {
      const first = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1);
      const last = new Date(anchorDate.getFullYear(), anchorDate.getMonth() + 1, 0);
      const gridStart = startOfWeekMonday(first);
      const lastWeekday = last.getDay() === 0 ? 6 : last.getDay() - 1;
      const gridEnd = addDays(last, 6 - lastWeekday);
      return { start: isoOf(gridStart), end: isoOf(gridEnd) };
    }
    const mon = startOfWeekMonday(anchorDate);
    return { start: isoOf(mon), end: isoOf(addDays(mon, 6)) };
  }, [anchorDate, tab]);

  const loadData = useCallback(
    async (opts?: { force?: boolean }) => {
      const schedKey = `schedule:${range.start}:${range.end}`;
      const cachedSched = getCachedPortalData<UnifiedScheduleResponse>(schedKey);
      const cachedCampus = getCachedPortalData<CampusLifeResponse>('campus');

      if (cachedSched && !opts?.force) {
        setSchedule(cachedSched);
        if (cachedCampus) setCampus(cachedCampus);
        setLoading(false);
        if (cachedSched.days.length > 0) {
          const hasCurrent = cachedSched.days.some((d) => d.date === selectedDayIsoRef.current);
          if (!hasCurrent) {
            const todayMatch = cachedSched.days.find((d) => d.is_today);
            const firstWithItem = cachedSched.days.find((d) => d.items.length > 0);
            setSelectedDayIso((todayMatch || firstWithItem || cachedSched.days[0]).date);
          }
        }
      } else {
        setLoading(true);
      }

      setError(null);
      try {
        const [schedData, campusData] = await Promise.all([
          fetchPortalCached(
            schedKey,
            () => studentPortalApi.schedule(range.start, range.end),
            { force: opts?.force },
          ),
          fetchPortalCached('campus', () => studentPortalApi.campus(), {
            force: opts?.force,
          }),
        ]);
        setSchedule(schedData);
        setCampus(campusData);
        if (schedData.days.length > 0) {
          const hasCurrent = schedData.days.some((d) => d.date === selectedDayIsoRef.current);
          if (!hasCurrent) {
            const todayMatch = schedData.days.find((d) => d.is_today);
            const firstWithItem = schedData.days.find((d) => d.items.length > 0);
            setSelectedDayIso((todayMatch || firstWithItem || schedData.days[0]).date);
          }
        }
      } catch (err) {
        if (!cachedSched) {
          setError(err instanceof Error ? err.message : 'Takvim verileri yüklenemedi.');
        }
      } finally {
        setLoading(false);
      }
    },
    [range.end, range.start],
  );

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Period-wide counts for filter chips
  const kindCounts = useMemo(() => {
    const counts: Record<KindFilter, number> = {
      all: 0,
      group_lesson: 0,
      private_lesson: 0,
      exam: 0,
      homework: 0,
      other: 0,
    };
    if (!schedule) return counts;
    for (const day of schedule.days) {
      for (const item of day.items) {
        counts.all += 1;
        if (item.kind === 'holiday' || item.kind === 'event') counts.other += 1;
        else counts[item.kind] = (counts[item.kind] || 0) + 1;
      }
    }
    return counts;
  }, [schedule]);

  const filteredDays: ScheduleDay[] = useMemo(() => {
    if (!schedule) return [];
    if (kindFilter === 'all') return schedule.days;
    return schedule.days.map((day) => {
      const items = day.items.filter((it) => matchesKindFilter(it, kindFilter));
      return { ...day, items, item_count: items.length };
    });
  }, [schedule, kindFilter]);

  const selectedDay: ScheduleDay | null = useMemo(() => {
    if (filteredDays.length === 0) return null;
    return (
      filteredDays.find((d) => d.date === selectedDayIso) ||
      filteredDays.find((d) => d.is_today) ||
      filteredDays[0]
    );
  }, [filteredDays, selectedDayIso]);

  // Other events in current period for smart empty-day state
  const periodOtherItems = useMemo(() => {
    const out: Array<ScheduleItem & { date: string; dayLabel: string }> = [];
    for (const day of filteredDays) {
      if (day.date === selectedDay?.date) continue;
      for (const it of day.items) {
        out.push({ ...it, date: day.date, dayLabel: day.day_label });
      }
    }
    return out.slice(0, 6);
  }, [filteredDays, selectedDay?.date]);

  const filteredAttendanceHistory = useMemo(() => {
    const rows = campus?.attendance.history || [];
    if (attFilter === 'all') return rows;
    return rows.filter((r) => r.status === attFilter);
  }, [campus?.attendance.history, attFilter]);

  const periodTitle = useMemo(
    () => formatPeriodTitleTR(range.start, range.end, tab, anchorDate),
    [range.start, range.end, tab, anchorDate],
  );

  const shiftPeriod = (dir: -1 | 1) => {
    if (tab === 'ay') {
      setAnchorDate(new Date(anchorDate.getFullYear(), anchorDate.getMonth() + dir, 1));
    } else {
      setAnchorDate(addDays(anchorDate, dir * 7));
    }
  };

  const goToday = () => {
    const now = new Date();
    setAnchorDate(now);
    setSelectedDayIso(isoOf(now));
  };

  const renderTimelineSection = (day: ScheduleDay, compact = false) => (
    <section className={`sp-card sp-cal-timeline-card${compact ? ' is-compact' : ''}`}>
      <div className="sp-cal-timeline-head">
        <div>
          <div className="sp-cal-timeline-badges">
            {day.is_today ? <span className="sp-chip sp-chip-accent">Bugün</span> : null}
            {day.is_holiday ? (
              <span className="sp-chip sp-chip-danger">
                <ShieldAlert size={12} /> Resmi Tatil
              </span>
            ) : null}
            <span className="sp-cal-count-pill">
              {day.items.length === 0 ? 'Kayıt yok' : `${day.items.length} etkinlik`}
            </span>
          </div>
          <h2>{formatLongDateTR(day.date)}</h2>
        </div>
      </div>

      {day.items.length === 0 ? (
        <div className="sp-cal-empty-day">
          <div className="sp-cal-empty-copy">
            <Sparkles size={22} color="var(--sp-accent)" />
            <div>
              <strong>Bu gün için planlanmış etkinlik yok</strong>
              <p>Serbest tekrar, soru çözümü veya odak oturumu için harika bir gün.</p>
            </div>
          </div>

          {periodOtherItems.length > 0 ? (
            <div className="sp-cal-nearby">
              <span className="sp-eyebrow">
                {tab === 'ay' ? 'Bu Aydaki Diğer Kayıtlar' : 'Bu Haftaki Diğer Kayıtlar'}
              </span>
              <div className="sp-cal-nearby-list">
                {periodOtherItems.map((up) => (
                  <button
                    key={`${up.date}-${up.id}`}
                    type="button"
                    className="sp-cal-nearby-item"
                    style={{ borderLeftColor: up.color }}
                    onClick={() => {
                      setSelectedDayIso(up.date);
                      setActiveItem({ ...up, date: up.date });
                    }}
                  >
                    <span className="sp-cal-nearby-date">
                      {formatShortDayMonthTR(up.date)} · {up.all_day ? 'Tüm Gün' : up.start_time}
                    </span>
                    <strong>{up.title}</strong>
                    <small>{kindLabelOf(up)}</small>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="sp-cal-timeline">
          {day.items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="sp-cal-tl-row"
              data-live={item.state === 'live' ? '1' : '0'}
              onClick={() => setActiveItem({ ...item, date: day.date })}
            >
              <div className="sp-cal-tl-time">
                {item.all_day ? (
                  <span className="sp-cal-tl-allday">Tüm Gün</span>
                ) : (
                  <>
                    <strong>{item.start_time || '—'}</strong>
                    {item.end_time ? <span>{item.end_time}</span> : null}
                  </>
                )}
              </div>

              <div className="sp-cal-tl-rail" aria-hidden="true">
                <span className="sp-cal-tl-node" style={{ backgroundColor: item.color }} />
              </div>

              <div
                className="sp-cal-tl-card"
                data-kind={item.kind}
                style={{ borderLeftColor: item.color }}
              >
                <div className="sp-cal-tl-card-top">
                  <span className="sp-cal-kind-tag" style={{ color: item.color }}>
                    {kindLabelOf(item)}
                  </span>
                  {item.state === 'live' ? (
                    <span className="sp-chip sp-chip-emerald">
                      <span className="sp-live-dot" /> Şu an canlı
                    </span>
                  ) : null}
                </div>

                <strong className="sp-cal-tl-title">{item.title}</strong>

                <div className="sp-cal-tl-meta">
                  {item.subtitle ? <span>{item.subtitle}</span> : null}
                  {item.teacher_name ? <span>· {item.teacher_name}</span> : null}
                  {item.room_name &&
                  !(
                    item.kind === 'group_lesson' &&
                    item.teacher_name &&
                    schedule?.classroom?.name &&
                    item.room_name.trim() === schedule.classroom.name.trim()
                  ) ? (
                    <span>· {item.room_name}</span>
                  ) : null}
                  {item.seat_no ? <span>· Sıra #{item.seat_no}</span> : null}
                </div>

                {item.covered_topic ? (
                  <div className="sp-cal-tl-topic">İşlenen Konu: {item.covered_topic}</div>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <>
      {/* Modern Üst Kontrol ve Filtre Kartı */}
      <div className="sp-card sp-cal-header-card">
        <div className="sp-cal-header-top">
          <div>
            <span className="sp-eyebrow">Akademik & Birebir Ajanda</span>
            <div className="sp-cal-title-row">
              <h1>Takvim & Yoklama</h1>
              {schedule?.classroom ? (
                <span className="sp-chip sp-chip-accent">{schedule.classroom.name}</span>
              ) : null}
              {campus ? (
                <button
                  type="button"
                  className="sp-chip sp-chip-emerald sp-cal-rate-chip"
                  onClick={() => changeTab('yoklama')}
                  title="Yoklama detaylarına git"
                >
                  Devam %{campus.attendance.rate_percent}
                </button>
              ) : null}
            </div>
          </div>

          <div className="sp-cal-segmented" role="tablist" aria-label="Takvim görünümü">
            <button
              type="button"
              role="tab"
              className="sp-cal-seg-btn"
              data-active={tab === 'hafta' ? '1' : '0'}
              aria-selected={tab === 'hafta'}
              onClick={() => changeTab('hafta')}
            >
              Hafta
            </button>
            <button
              type="button"
              role="tab"
              className="sp-cal-seg-btn"
              data-active={tab === 'ay' ? '1' : '0'}
              aria-selected={tab === 'ay'}
              onClick={() => changeTab('ay')}
            >
              Ay
            </button>
            <button
              type="button"
              role="tab"
              className="sp-cal-seg-btn"
              data-active={tab === 'yoklama' ? '1' : '0'}
              aria-selected={tab === 'yoklama'}
              onClick={() => changeTab('yoklama')}
            >
              Yoklama
            </button>
          </div>
        </div>

        {tab !== 'yoklama' ? (
          <>
            <div className="sp-cal-toolbar">
              <div className="sp-cal-nav-group">
                <button
                  type="button"
                  className="sp-icon-btn"
                  onClick={() => shiftPeriod(-1)}
                  aria-label="Önceki dönem"
                >
                  <ChevronLeft size={16} />
                </button>
                <strong className="sp-cal-period-title">{periodTitle}</strong>
                <button
                  type="button"
                  className="sp-icon-btn"
                  onClick={() => shiftPeriod(1)}
                  aria-label="Sonraki dönem"
                >
                  <ChevronRight size={16} />
                </button>
                <button
                  type="button"
                  className="sp-btn sp-btn-secondary sp-btn-sm"
                  onClick={goToday}
                >
                  Bugün
                </button>
              </div>

              {tab === 'hafta' ? (
                <div className="sp-cal-view-switch" role="group" aria-label="Haftalık düzen">
                  <button
                    type="button"
                    className="sp-cal-view-btn"
                    data-active={weekLayout === 'board' ? '1' : '0'}
                    onClick={() => setWeekLayout('board')}
                    title="7 Sütunlu Haftalık Pano"
                  >
                    <LayoutGrid size={14} />
                    <span>Pano</span>
                  </button>
                  <button
                    type="button"
                    className="sp-cal-view-btn"
                    data-active={weekLayout === 'list' ? '1' : '0'}
                    onClick={() => setWeekLayout('list')}
                    title="Günlük Zaman Çizelgesi"
                  >
                    <List size={14} />
                    <span>Günlük</span>
                  </button>
                </div>
              ) : null}
            </div>

            <div className="sp-cal-filter-bar" role="group" aria-label="Etkinlik türü filtresi">
              {KIND_FILTER_OPTIONS.map((opt) => {
                const count = kindCounts[opt.key];
                const active = kindFilter === opt.key;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    className="sp-cal-filter-chip"
                    data-active={active ? '1' : '0'}
                    data-empty={count === 0 && opt.key !== 'all' ? '1' : '0'}
                    onClick={() => setKindFilter(opt.key)}
                  >
                    <span
                      className="sp-cal-filter-dot"
                      style={{ backgroundColor: opt.dotColor }}
                    />
                    <span>{opt.label}</span>
                    <span className="sp-cal-filter-count">{count}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      {/* Ana İçerik */}
      {loading ? (
        <PageLoadingCard label="Takvim yükleniyor…" />
      ) : error ? (
        <div className="sp-card sp-empty-box" role="alert">
          <CalendarDays size={30} />
          <p>{error}</p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => loadData({ force: true })}
          >
            Tekrar Dene
          </button>
        </div>
      ) : tab === 'yoklama' && campus ? (
        <div className="sp-bento-grid">
          <section className="sp-card sp-col-4">
            <span className="sp-eyebrow">Katılım Özeti</span>
            <div className="sp-cal-att-ring-wrap">
              <svg width="150" height="150" viewBox="0 0 150 150">
                <circle
                  cx="75"
                  cy="75"
                  r="60"
                  fill="none"
                  stroke="var(--sp-border-strong)"
                  strokeWidth="12"
                />
                <circle
                  cx="75"
                  cy="75"
                  r="60"
                  fill="none"
                  stroke="var(--sp-emerald)"
                  strokeWidth="12"
                  strokeLinecap="round"
                  strokeDasharray={`${(campus.attendance.rate_percent / 100) * 377} 377`}
                  transform="rotate(-90 75 75)"
                />
                <text
                  x="75"
                  y="73"
                  textAnchor="middle"
                  fill="var(--sp-ink)"
                  fontSize="26"
                  fontWeight="800"
                >
                  %{campus.attendance.rate_percent}
                </text>
                <text
                  x="75"
                  y="95"
                  textAnchor="middle"
                  fill="var(--sp-muted)"
                  fontSize="11.5"
                >
                  Devam Oranı
                </text>
              </svg>

              <div className="sp-two-col-auto" style={{ width: '100%' }}>
                <div className="sp-kpi-box">
                  <span>Katıldı</span>
                  <strong style={{ color: 'var(--sp-emerald)' }}>
                    {campus.attendance.present_count}
                  </strong>
                </div>
                <div className="sp-kpi-box">
                  <span>Gelmedi</span>
                  <strong style={{ color: 'var(--sp-danger)' }}>
                    {campus.attendance.absent_count}
                  </strong>
                </div>
                <div className="sp-kpi-box">
                  <span>Geç Kaldı</span>
                  <strong style={{ color: 'var(--sp-warm)' }}>
                    {campus.attendance.late_count}
                  </strong>
                </div>
                <div className="sp-kpi-box">
                  <span>İzinli / Raporlu</span>
                  <strong>{campus.attendance.excused_count}</strong>
                </div>
              </div>

              {campus.seat || campus.locker ? (
                <div className="sp-cal-campus-mini">
                  {campus.seat ? (
                    <div className="sp-cal-campus-row">
                      <BookMarked size={15} color="var(--sp-accent)" />
                      <span>{campus.seat.label}</span>
                    </div>
                  ) : null}
                  {campus.locker ? (
                    <div className="sp-cal-campus-row">
                      <KeySquare size={15} color="var(--sp-warm)" />
                      <span>{campus.locker.label}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>

          <section className="sp-card sp-col-8">
            <div className="sp-card-header" style={{ flexWrap: 'wrap' }}>
              <div>
                <span className="sp-eyebrow">Grup Dersi · Özel Ders · Etüt</span>
                <h2>Yoklama Geçmişi</h2>
              </div>
              <div className="sp-pill-bar">
                {(
                  [
                    ['all', 'Tümü'],
                    ['absent', 'Gelmedi'],
                    ['late', 'Geç Kaldı'],
                    ['excused', 'İzinli'],
                  ] as const
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    className="sp-pill"
                    data-active={attFilter === code ? '1' : '0'}
                    onClick={() => setAttFilter(code)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredAttendanceHistory.length === 0 ? (
              <div className="sp-empty-box">
                <UserCheck size={28} />
                <p>Bu filtrede yoklama kaydı bulunmuyor.</p>
              </div>
            ) : (
              <div className="sp-stack">
                {filteredAttendanceHistory.map((row) => (
                  <div key={row.id} className="sp-row-card">
                    <div className="sp-row-left">
                      <div className="sp-time-pill">{formatShortDayMonthTR(row.date)}</div>
                      <div className="sp-row-copy">
                        <strong>{row.title}</strong>
                        <span>
                          {row.kind_label}
                          {row.period_label ? ` · ${row.period_label}` : ''}
                        </span>
                      </div>
                    </div>
                    <span
                      className={`sp-chip ${
                        row.tone === 'ok'
                          ? 'sp-chip-emerald'
                          : row.tone === 'danger'
                            ? 'sp-chip-danger'
                            : row.tone === 'warn'
                              ? 'sp-chip-warm'
                              : ''
                      }`}
                    >
                      {row.status_label}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : tab === 'ay' && schedule ? (
        /* Gerçek Aylık Takvim Izgarası + Yan Gün Paneli */
        <div className="sp-cal-month-layout">
          <section className="sp-card sp-cal-month-card">
            <div className="sp-cal-weekdays-row" aria-hidden="true">
              {SHORT_WEEKDAYS_TR.map((wd) => (
                <span key={wd}>{wd}</span>
              ))}
            </div>
            <div className="sp-cal-month-grid">
              {filteredDays.map((day) => {
                const selected = day.date === selectedDay?.date;
                const dayDateObj = parseIsoDate(day.date);
                const isOutsideMonth = dayDateObj.getMonth() !== anchorDate.getMonth();
                const dayNum = Number(day.date.slice(8));
                return (
                  <button
                    key={day.date}
                    type="button"
                    className="sp-cal-month-cell"
                    data-selected={selected ? '1' : '0'}
                    data-today={day.is_today ? '1' : '0'}
                    data-holiday={day.is_holiday ? '1' : '0'}
                    data-outside={isOutsideMonth ? '1' : '0'}
                    onClick={() => setSelectedDayIso(day.date)}
                  >
                    <div className="sp-cal-month-cell-top">
                      <span className="sp-cal-day-num">{dayNum}</span>
                      {day.items.length > 0 ? (
                        <span className="sp-cal-cell-count">{day.items.length}</span>
                      ) : null}
                    </div>

                    {/* Tablet/PC mini etkinlik etiketleri */}
                    <div className="sp-cal-month-pills">
                      {day.items.slice(0, 2).map((it) => (
                        <span
                          key={it.id}
                          className="sp-cal-month-pill"
                          style={{
                            borderLeftColor: it.color,
                            backgroundColor: `${it.color}18`,
                          }}
                        >
                          {!it.all_day && it.start_time ? `${it.start_time} ` : ''}
                          {it.title}
                        </span>
                      ))}
                      {day.items.length > 2 ? (
                        <span className="sp-cal-month-more">+{day.items.length - 2} diğer</span>
                      ) : null}
                    </div>

                    {/* Telefon kompakt noktaları */}
                    <div className="sp-cal-month-dots">
                      {day.items.slice(0, 4).map((it) => (
                        <span
                          key={it.id}
                          className="sp-cal-dot"
                          style={{ backgroundColor: it.color }}
                        />
                      ))}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="sp-cal-month-side">
            {selectedDay ? renderTimelineSection(selectedDay, true) : null}
          </div>
        </div>
      ) : schedule ? (
        /* Hafta Görünümü: Desktop/iPad 7 Sütunlu Pano + Mobil/Liste Zaman Çizelgesi */
        <>
          {weekLayout === 'board' ? (
            <div className="sp-cal-week-board-wrap">
              <div className="sp-cal-week-board">
                {filteredDays.map((day) => {
                  const selected = day.date === selectedDay?.date;
                  const dayNum = Number(day.date.slice(8));
                  const restWeekday = schedule.rest_weekday ?? 0;
                  const isRestDay = !day.is_holiday && day.weekday === restWeekday && day.items.length === 0;
                  const pinnedItems = day.items.filter(isPinnedCalendarItem);
                  const lessonItems = day.items.filter((it) => !isPinnedCalendarItem(it));
                  const lessonBlocks = groupConsecutiveLessons(lessonItems);

                  const lessonCount = day.items.filter(
                    (it) => it.kind === 'group_lesson' || it.kind === 'private_lesson',
                  ).length;
                  const hwCount = day.items.filter((it) => it.kind === 'homework').length;
                  const examCount = day.items.filter((it) => it.kind === 'exam').length;
                  const classroomName = schedule.classroom?.name;

                  return (
                    <div
                      key={day.date}
                      className="sp-cal-board-col"
                      data-today={day.is_today ? '1' : '0'}
                      data-selected={selected ? '1' : '0'}
                      data-holiday={day.is_holiday ? '1' : '0'}
                      data-rest={isRestDay ? '1' : '0'}
                    >
                      <button
                        type="button"
                        className="sp-cal-board-col-head"
                        onClick={() => setSelectedDayIso(day.date)}
                      >
                        <div className="sp-cal-board-col-head-top">
                          <span>{SHORT_WEEKDAYS_TR[day.weekday] || day.day_label.slice(0, 3)}</span>
                          {day.is_today ? <em className="sp-cal-today-tag">Bugün</em> : null}
                        </div>
                        <div className="sp-cal-board-num-row">
                          <strong className="sp-cal-board-num">{dayNum}</strong>
                          <div className="sp-cal-board-summary">
                            {lessonCount > 0 ? (
                              <span className="sp-cal-board-summary-pill" data-tone="lesson">
                                {lessonCount} ders
                              </span>
                            ) : null}
                            {hwCount > 0 ? (
                              <span className="sp-cal-board-summary-pill" data-tone="hw">
                                {hwCount} ödev
                              </span>
                            ) : null}
                            {examCount > 0 ? (
                              <span className="sp-cal-board-summary-pill" data-tone="exam">
                                {examCount} sınav
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </button>

                      <div className="sp-cal-board-col-body">
                        {day.items.length === 0 ? (
                          <div className="sp-cal-board-empty" data-rest={isRestDay ? '1' : '0'}>
                            <span className="sp-cal-empty-label">
                              {day.is_holiday ? (
                                <>
                                  <CalendarDays size={13} /> Resmi Tatil
                                </>
                              ) : isRestDay ? (
                                <>
                                  <Moon size={13} /> Tatil Günü
                                </>
                              ) : (
                                'Boş'
                              )}
                            </span>
                          </div>
                        ) : (
                          <>
                            {/* Üst Bant: Ödev Kontrolü, Deneme Sınavı, Resmi Tatil & Etkinlik */}
                            {pinnedItems.length > 0 ? (
                              <div className="sp-cal-board-pinned">
                                {pinnedItems.map((item) => {
                                  const secondary = boardSecondaryText(item, classroomName);
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      className="sp-cal-board-event"
                                      data-kind={item.kind}
                                      data-live={item.state === 'live' ? '1' : '0'}
                                      style={{ borderLeftColor: item.color }}
                                      onClick={() => {
                                        setSelectedDayIso(day.date);
                                        setActiveItem({ ...item, date: day.date });
                                      }}
                                    >
                                      <div className="sp-cal-board-event-time">
                                        <span className="sp-cal-board-kind-pill" data-kind={item.kind}>
                                          {renderBoardKindIcon(item.kind)}
                                          <span>{boardKindShortLabel(item)}</span>
                                        </span>
                                        {!item.all_day && item.start_time ? (
                                          <span className="sp-cal-time-nowrap">{item.start_time}</span>
                                        ) : null}
                                      </div>
                                      <strong>{item.title}</strong>
                                      {secondary ? <small>{secondary}</small> : null}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}

                            {pinnedItems.length > 0 && lessonBlocks.length > 0 ? (
                              <div className="sp-cal-board-divider" aria-hidden="true">
                                <span>Dersler</span>
                              </div>
                            ) : null}

                            {/* Alt Akış: Ders Programı & Birebir Özel Dersler */}
                            {lessonBlocks.length > 0 ? (
                              <div className="sp-cal-board-lessons">
                                {lessonBlocks.map((blk) => {
                                  const item = blk.item;
                                  const isPrivate = item.kind === 'private_lesson';
                                  const timeRange =
                                    blk.startTime && blk.endTime
                                      ? `${blk.startTime}–${blk.endTime}`
                                      : blk.startTime || '—';
                                  const secondary = boardSecondaryText(item, classroomName);
                                  return (
                                    <button
                                      key={blk.key}
                                      type="button"
                                      className="sp-cal-board-event"
                                      data-kind={item.kind}
                                      data-live={blk.isLive ? '1' : '0'}
                                      style={{ borderLeftColor: item.color }}
                                      onClick={() => {
                                        setSelectedDayIso(day.date);
                                        setActiveItem({ ...item, date: day.date });
                                      }}
                                    >
                                      <div className="sp-cal-board-event-time">
                                        <span className="sp-cal-time-nowrap">{timeRange}</span>
                                        <div className="sp-cal-time-badges">
                                          {isPrivate ? (
                                            <span className="sp-cal-board-kind-pill" data-kind="private_lesson">
                                              <Sparkles size={10} />
                                              <span>Birebir</span>
                                            </span>
                                          ) : blk.blockCount > 1 ? (
                                            <span className="sp-cal-block-pill">
                                              {blk.blockCount} Ders
                                            </span>
                                          ) : null}
                                          {blk.isLive ? (
                                            <span className="sp-live-dot" title="Şu an canlı" />
                                          ) : null}
                                        </div>
                                      </div>
                                      <strong>{item.title}</strong>
                                      {secondary ? <small>{secondary}</small> : null}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Mobil (<960px) her zaman, Desktop'ta 'Günlük' modunda görünür */}
          <div className={`sp-cal-mobile-week${weekLayout === 'list' ? ' force-visible' : ''}`}>
            <div className="sp-card sp-cal-strip-card">
              <div className="sp-day-grid">
                {filteredDays.map((day) => {
                  const selected = day.date === selectedDay?.date;
                  const dayNum = Number(day.date.slice(8));
                  return (
                    <button
                      key={day.date}
                      type="button"
                      className="sp-cal-day-pill"
                      data-selected={selected ? '1' : '0'}
                      data-today={day.is_today ? '1' : '0'}
                      data-holiday={day.is_holiday ? '1' : '0'}
                      onClick={() => setSelectedDayIso(day.date)}
                    >
                      <span className="sp-cal-day-pill-wd">
                        {SHORT_WEEKDAYS_TR[day.weekday] || day.day_label.slice(0, 3)}
                      </span>
                      <strong className="sp-cal-day-pill-num">{dayNum}</strong>
                      <div className="sp-cal-day-pill-dots">
                        {day.items.slice(0, 4).map((it) => (
                          <span
                            key={it.id}
                            className="sp-cal-dot"
                            style={{ backgroundColor: it.color }}
                          />
                        ))}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {selectedDay ? renderTimelineSection(selectedDay) : null}
          </div>
        </>
      ) : null}

      {/* Ders / Sınav / Ödev Detay Çekmecesi */}
      {activeItem ? (
        <StudentDialog
          title={activeItem.title}
          onClose={() => setActiveItem(null)}
          variant="detail"
        >
          <header className="sp-detail-header">
            <div className="sp-detail-heading">
              <span className="sp-chip sp-chip-accent">{kindLabelOf(activeItem)}</span>
              <h2>{activeItem.title}</h2>
              <p>
                {formatLongDateTR(activeItem.date)}
                {activeItem.period_no ? ` · ${activeItem.period_no}. ders` : ''}
              </p>
            </div>
            <button
              type="button"
              className="sp-icon-btn"
              onClick={() => setActiveItem(null)}
              aria-label="Takvim detayını kapat"
            >
              <X size={16} />
            </button>
          </header>

          <div className="sp-detail-body">
            <div className="sp-detail-facts">
              <div className="sp-detail-fact">
                <span className="sp-detail-fact-icon">
                  <CalendarDays size={18} />
                </span>
                <div>
                  <span>Tarih</span>
                  <strong>{formatLongDateTR(activeItem.date)}</strong>
                </div>
              </div>
              <div className="sp-detail-fact">
                <span className="sp-detail-fact-icon">
                  <Clock size={18} />
                </span>
                <div>
                  <span>Saat</span>
                  <strong>
                    {activeItem.all_day
                      ? 'Tüm gün'
                      : `${activeItem.start_time || '—'} – ${activeItem.end_time || '—'}`}
                  </strong>
                </div>
              </div>
            </div>

            {activeItem.teacher_name || activeItem.room_name ? (
              <div className="sp-detail-section">
                <span className="sp-detail-section-icon">
                  <MapPin size={18} />
                </span>
                <div>
                  <span>Öğretmen & Derslik / Salon</span>
                  <strong>{activeItem.teacher_name || 'Öğretmen belirtilmedi'}</strong>
                  <p>
                    {activeItem.room_name || 'Salon belirtilmedi'}
                    {activeItem.seat_no ? ` · Sıra #${activeItem.seat_no}` : ''}
                  </p>
                </div>
              </div>
            ) : null}

            {activeItem.covered_topic ? (
              <div className="sp-detail-section">
                <span className="sp-detail-section-icon">
                  <UserCheck size={18} />
                </span>
                <div>
                  <span>İşlenen Konu</span>
                  <strong>{activeItem.covered_topic}</strong>
                </div>
              </div>
            ) : null}
          </div>

          <footer className="sp-detail-footer">
            <button
              type="button"
              className="sp-btn sp-btn-secondary"
              onClick={() => setActiveItem(null)}
            >
              Kapat
            </button>
            {activeItem.exam_id ? (
              <Link
                href={`/ogrenci/sinavlar?exam=${activeItem.exam_id}`}
                className="sp-btn sp-btn-primary"
                onClick={() => setActiveItem(null)}
              >
                Sınav Analizini Gör
              </Link>
            ) : activeItem.assignment_id ? (
              <Link
                href={`/ogrenci/calisma?tab=odevler&assignment=${activeItem.assignment_id}`}
                className="sp-btn sp-btn-primary"
                onClick={() => setActiveItem(null)}
              >
                Ödev İçeriğini Aç
              </Link>
            ) : null}
          </footer>
        </StudentDialog>
      ) : null}
    </>
  );
}
