'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  GUN_LABELS,
  resolveDersLabel,
  type BirebirOturum,
  type DonemTatilGun,
} from '@/lib/ozel-ders-api';
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconGrid,
  IconPlus,
} from './icons';
import {
  addDaysIso,
  formatWeekRangeTr,
  matchLessonToPeriod,
  startOfIsoWeek,
  todayIso,
  type PeriodRow,
} from './haftalikGridUtils';
import { isFutureSession, isHakedisLocked } from './oturumDurum';

type Props = {
  weekStart: string;
  periods: PeriodRow[];
  oturumlar: BirebirOturum[];
  slotStarts?: string[];
  holidays?: DonemTatilGun[];
  useKisaAd: boolean;
  active?: boolean;
  loading?: boolean;
  moving?: boolean;
  zamanSummary?: string;
  zamanOpen?: boolean;
  onToggleZaman?: () => void;
  zamanPanel?: ReactNode;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onThisWeek: () => void;
  onAddAt: (date: string, period: PeriodRow) => void;
  onOpenOturum: (oturum: BirebirOturum) => void;
  onQuickApprove?: (oturum: BirebirOturum) => void;
  onMove: (oturum: BirebirOturum, date: string, period: PeriodRow) => void;
  onSwap: (a: BirebirOturum, b: BirebirOturum) => void;
};

type CalendarViewMode = 'board' | 'matrix';

const LEGEND = [
  { key: 'plan', label: 'Planlandı' },
  { key: 'done', label: 'İşlendi' },
  { key: 'miss', label: 'Gelmedi' },
  { key: 'cancel', label: 'İptal' },
  { key: 'telafi', label: 'Telafi' },
] as const;

function durumKey(o: BirebirOturum): string {
  if (o.oturum_turu === 'TELAFI') return 'telafi';
  if (o.durum === 'ISLENDI' || o.durum === 'ONLINE') return 'done';
  if (o.durum === 'IPTAL') return 'cancel';
  if (o.durum === 'OGRENCI_GELMEDI' || o.durum === 'OGRETMEN_GELMEDI') return 'miss';
  return 'plan';
}

function durumLine(o: BirebirOturum): string {
  if (o.oturum_turu === 'TELAFI') {
    return o.durum !== 'PLANLANDI' ? `Telafi · ${o.durum_display}` : 'Telafi';
  }
  if (o.oturum_turu === 'EK') return 'Ek ders';
  if (o.durum === 'ISLENDI' || o.durum === 'ONLINE') return o.durum_display || 'İşlendi';
  if (o.durum === 'IPTAL') return 'İptal';
  if (o.durum === 'OGRENCI_GELMEDI' || o.durum === 'OGRETMEN_GELMEDI') {
    return o.durum_display || 'Gelmedi';
  }
  return o.durum_display || 'Planlandı';
}

function subjectAccentIndex(dersId: number): number {
  return Math.abs(dersId || 0) % 6;
}

export default function OgrenciHaftalikTakvim({
  weekStart,
  periods,
  oturumlar,
  slotStarts = [],
  holidays = [],
  useKisaAd,
  active = true,
  loading,
  moving,
  zamanSummary,
  zamanOpen = false,
  onToggleZaman,
  zamanPanel,
  onPrevWeek,
  onNextWeek,
  onThisWeek,
  onAddAt,
  onOpenOturum,
  onQuickApprove,
  onMove,
  onSwap,
}: Props) {
  const dragIdRef = useRef<number | null>(null);
  const dropKeyRef = useRef<string | null>(null);
  const suppressClickRef = useRef(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('board');
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const [showAllHours, setShowAllHours] = useState(false);
  const today = todayIso();
  const thisWeek = weekStart === startOfIsoWeek();
  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDaysIso(weekStart, i)),
    [weekStart],
  );
  const [activeDate, setActiveDate] = useState<string>(() => today);

  useEffect(() => {
    if (!days.includes(activeDate)) {
      const todayInWeek = days.find((d) => d === today);
      if (todayInWeek) {
        setActiveDate(todayInWeek);
        return;
      }
      const firstWithLesson = days.find((d) => oturumlar.some((o) => o.session_date === d));
      setActiveDate(firstWithLesson || days[0]);
    }
  }, [days, activeDate, today, oturumlar]);

  const lessonPeriods = useMemo(() => periods.filter((p) => !p.isBreak), [periods]);
  const defaultPeriod = lessonPeriods[0] || periods[0];

  const {
    visiblePeriods,
    hiddenTopCount,
    hiddenBottomCount,
    hiddenTopRange,
    hiddenBottomRange,
    canFold,
  } = useMemo(() => {
    const empty = {
      visiblePeriods: lessonPeriods,
      hiddenTopCount: 0,
      hiddenBottomCount: 0,
      hiddenTopRange: '',
      hiddenBottomRange: '',
      canFold: false,
    };
    if (lessonPeriods.length <= 3) return empty;
    const occupied = new Set<number>();
    for (const o of oturumlar) {
      const matched = matchLessonToPeriod({ baslangic: o.start_time }, lessonPeriods);
      if (matched) {
        const idx = lessonPeriods.findIndex((p) => p.key === matched.key);
        if (idx >= 0) occupied.add(idx);
      }
    }
    for (const start of slotStarts) {
      const matched = matchLessonToPeriod({ baslangic: start }, lessonPeriods);
      if (matched) {
        const idx = lessonPeriods.findIndex((p) => p.key === matched.key);
        if (idx >= 0) occupied.add(idx);
      }
    }
    if (occupied.size === 0) return empty;
    let minIdx = lessonPeriods.length;
    let maxIdx = -1;
    for (const idx of occupied) {
      if (idx < minIdx) minIdx = idx;
      if (idx > maxIdx) maxIdx = idx;
    }
    const rawStart = Math.max(0, minIdx - 1);
    const rawEnd = Math.min(lessonPeriods.length - 1, maxIdx + 1);
    const startIdx = rawStart < 2 ? 0 : rawStart;
    const endIdx = lessonPeriods.length - 1 - rawEnd < 2 ? lessonPeriods.length - 1 : rawEnd;
    const topCount = startIdx;
    const bottomCount = lessonPeriods.length - 1 - endIdx;
    if (topCount < 2 && bottomCount < 2) return empty;
    const slice = showAllHours ? lessonPeriods : lessonPeriods.slice(startIdx, endIdx + 1);
    return {
      visiblePeriods: slice,
      hiddenTopCount: showAllHours ? 0 : topCount,
      hiddenBottomCount: showAllHours ? 0 : bottomCount,
      hiddenTopRange:
        topCount > 0 ? `${lessonPeriods[0].baslangic}–${lessonPeriods[topCount - 1].bitis}` : '',
      hiddenBottomRange:
        bottomCount > 0
          ? `${lessonPeriods[endIdx + 1].baslangic}–${lessonPeriods[lessonPeriods.length - 1].bitis}`
          : '',
      canFold: true,
    };
  }, [lessonPeriods, oturumlar, slotStarts, showAllHours]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || viewMode !== 'matrix') return;

    const fit = () => {
      const top = shell.getBoundingClientRect().top;
      const gap = 16;
      if (top >= window.innerHeight - 120) {
        if (shell.style.maxHeight) shell.style.maxHeight = '';
        shell.style.height = '';
        return;
      }
      const next = `${Math.max(380, Math.round(window.innerHeight - Math.max(top, 8) - gap))}px`;
      if (shell.style.maxHeight !== next) shell.style.maxHeight = next;
      if (shell.style.height) shell.style.height = '';
    };

    fit();
    const frame = window.requestAnimationFrame(fit);
    window.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    const header = document.querySelector('.od-ws-shell') || document.querySelector('.od-ops-top');
    const observer = new ResizeObserver(fit);
    if (header) observer.observe(header);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
      observer.disconnect();
    };
  }, [visiblePeriods.length, zamanOpen, viewMode]);

  const holidayByDate = useMemo(() => {
    const map = new Map<string, DonemTatilGun>();
    for (const h of holidays) {
      if (h.date >= weekStart && h.date <= addDaysIso(weekStart, 6)) {
        map.set(h.date, h);
      }
    }
    return map;
  }, [holidays, weekStart]);

  const byDate = useMemo(() => {
    const map = new Map<string, BirebirOturum[]>();
    for (const d of days) map.set(d, []);
    for (const o of oturumlar) {
      const list = map.get(o.session_date);
      if (list) list.push(o);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start_time.localeCompare(b.start_time));
    }
    return map;
  }, [oturumlar, days]);

  const cellMap = useMemo(() => {
    const map = new Map<string, BirebirOturum[]>();
    const extra: BirebirOturum[] = [];
    for (const o of oturumlar) {
      const period = matchLessonToPeriod({ baslangic: o.start_time }, periods);
      if (!period) {
        extra.push(o);
        continue;
      }
      const key = `${o.session_date}:${period.key}`;
      const list = map.get(key) || [];
      list.push(o);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start_time.localeCompare(b.start_time));
    }
    extra.sort((a, b) =>
      `${a.session_date}${a.start_time}`.localeCompare(`${b.session_date}${b.start_time}`),
    );
    return { map, extra };
  }, [oturumlar, periods]);

  const stats = useMemo(() => {
    let done = 0;
    let wait = 0;
    let miss = 0;
    let cancel = 0;
    for (const o of oturumlar) {
      const k = durumKey(o);
      if (k === 'done') done += 1;
      else if (k === 'miss') miss += 1;
      else if (k === 'cancel') cancel += 1;
      else wait += 1;
    }
    return { total: oturumlar.length, done, wait, miss, cancel };
  }, [oturumlar]);

  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === 'ArrowLeft') onPrevWeek();
      if (e.key === 'ArrowRight') onNextWeek();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, onPrevWeek, onNextWeek]);

  function endDrag() {
    dragIdRef.current = null;
    dropKeyRef.current = null;
    setDraggingId(null);
    setDropKey(null);
  }

  function startDrag(e: React.DragEvent, oturum: BirebirOturum) {
    if (!oturum.source_slot) return;
    dragIdRef.current = oturum.id;
    setDraggingId(oturum.id);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(oturum.id));
    const el = e.currentTarget as HTMLElement;
    try {
      e.dataTransfer.setDragImage(el, el.offsetWidth / 2, el.offsetHeight / 2);
    } catch {
      /* ignore */
    }
  }

  function onCellDragOver(e: React.DragEvent, key: string) {
    if (dragIdRef.current == null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropKeyRef.current !== key) {
      dropKeyRef.current = key;
      setDropKey(key);
    }
  }

  function onCellDrop(e: React.DragEvent, date: string, period: PeriodRow) {
    e.preventDefault();
    const id = dragIdRef.current;
    endDrag();
    if (!id) return;
    const dragged = oturumlar.find((o) => o.id === id);
    if (!dragged) return;
    suppressClickRef.current = true;
    const target = (cellMap.map.get(`${date}:${period.key}`) || [])[0];
    if (target && target.id !== dragged.id) {
      onSwap(dragged, target);
      return;
    }
    if (dragged.session_date !== date || dragged.start_time.slice(0, 5) !== period.baslangic) {
      onMove(dragged, date, period);
    }
  }

  function openChip(o: BirebirOturum) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    onOpenOturum(o);
  }

  function canQuickComplete(o: BirebirOturum): boolean {
    return (
      Boolean(onQuickApprove) &&
      o.durum === 'PLANLANDI' &&
      !isFutureSession(o) &&
      !isHakedisLocked(o) &&
      (!o.telafi_oturum || o.telafi_oturum.durum === 'IPTAL')
    );
  }

  return (
    <div className={`od-week-cal${loading ? ' is-loading' : ''}`}>
      <div className="od-week-cal-bar">
        <div className="od-week-cal-nav">
          <button
            type="button"
            className="od-week-cal-arrow"
            onClick={onPrevWeek}
            aria-label="Önceki hafta"
          >
            <IconChevronLeft size={16} />
          </button>
          <div className="od-week-cal-title">
            <strong>{formatWeekRangeTr(weekStart)}</strong>
            {thisWeek ? (
              <span className="od-week-cal-now">Bu hafta</span>
            ) : (
              <button type="button" className="od-week-cal-now is-btn" onClick={onThisWeek}>
                Bugüne dön
              </button>
            )}
          </div>
          <button
            type="button"
            className="od-week-cal-arrow"
            onClick={onNextWeek}
            aria-label="Sonraki hafta"
          >
            <IconChevronRight size={16} />
          </button>
        </div>

        <div className="od-week-cal-summary" aria-label="Haftalık özet">
          <span>
            <strong>{stats.total}</strong> ders
          </span>
          {stats.done > 0 && <span className="is-done">{stats.done} işlendi</span>}
          {stats.wait > 0 && <span className="is-wait">{stats.wait} bekliyor</span>}
          {stats.miss > 0 && <span className="is-miss">{stats.miss} gelmedi</span>}
          {stats.cancel > 0 && <span className="is-cancel">{stats.cancel} iptal</span>}
        </div>

        <div className="od-week-cal-tools">
          <div className="od-cal-mode-switch" role="group" aria-label="Takvim görünümü">
            <button
              type="button"
              className={`od-cal-mode-btn${viewMode === 'board' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'board'}
              onClick={() => setViewMode('board')}
            >
              Pano
            </button>
            <button
              type="button"
              className={`od-cal-mode-btn${viewMode === 'matrix' ? ' is-active' : ''}`}
              aria-pressed={viewMode === 'matrix'}
              onClick={() => setViewMode('matrix')}
            >
              <IconGrid size={12} /> Matris
            </button>
          </div>

          {viewMode === 'matrix' && canFold && (
            <button
              type="button"
              className={`od-week-tool-btn${!showAllHours ? ' is-active' : ''}`}
              aria-pressed={!showAllHours}
              onClick={() => setShowAllHours((v) => !v)}
              title={
                showAllHours
                  ? 'Boş kenar saatleri gizleyip yalnızca ders saatlerine odaklan'
                  : 'Tüm saat dilimlerini göster'
              }
            >
              {showAllHours
                ? `Odaklı Saatler (${lessonPeriods.length})`
                : `Saatler (${visiblePeriods.length}/${lessonPeriods.length})`}
            </button>
          )}

          {onToggleZaman && (
            <button
              type="button"
              className={`od-week-tool-btn${zamanOpen ? ' is-open' : ''}`}
              aria-expanded={zamanOpen}
              onClick={onToggleZaman}
            >
              <IconClock size={14} />
              <span>{zamanSummary || 'Saat Izgarası'}</span>
            </button>
          )}
        </div>
      </div>

      {zamanOpen && zamanPanel && <div className="od-week-zaman-pop">{zamanPanel}</div>}

      {/* Mobil / Dar Ekran: 7 Günlük Seçici Şerit + Modern Gündem Kartları */}
      <div className="od-week-mobile">
        <div className="od-week-mobile-days" role="tablist" aria-label="Haftanın günleri">
          {days.map((date, idx) => {
            const count = (byDate.get(date) || []).length;
            const isSelected = date === activeDate;
            const isToday = date === today;
            const holiday = holidayByDate.get(date);
            return (
              <button
                key={date}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`od-week-mobile-day${isToday ? ' is-today' : ''}${
                  isSelected ? ' is-active' : ''
                }${holiday ? ' is-holiday' : ''}`}
                onClick={() => setActiveDate(date)}
              >
                <span>{GUN_LABELS[idx + 1]}</span>
                <strong>{Number(date.slice(8))}</strong>
                <em>{count}</em>
              </button>
            );
          })}
        </div>

        <div className="od-week-mobile-agenda">
          {(byDate.get(activeDate) || []).length === 0 ? (
            <div className="od-week-mobile-empty">
              <p>
                {holidayByDate.get(activeDate)
                  ? `Tatil günü (${holidayByDate.get(activeDate)?.title})`
                  : 'Bu gün için planlanmış ders yok.'}
              </p>
              {defaultPeriod && (
                <button
                  type="button"
                  className="od-btn od-btn-primary od-btn-sm"
                  onClick={() => onAddAt(activeDate, defaultPeriod)}
                >
                  <IconPlus size={14} /> Bu güne ders ekle
                </button>
              )}
            </div>
          ) : (
            <div className="od-board-day-cards">
              {(byDate.get(activeDate) || []).map((o) => {
                const k = durumKey(o);
                const accent = subjectAccentIndex(o.ders);
                return (
                  <div
                    key={o.id}
                    className={`od-board-card is-${k} accent-${accent}`}
                    onClick={() => openChip(o)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openChip(o);
                      }
                    }}
                  >
                    <div className="od-board-card-top">
                      <span className="od-board-time">
                        {o.start_time.slice(0, 5)}–{o.end_time.slice(0, 5)}
                      </span>
                      <span className={`od-board-status is-${k}`}>
                        <i className={`od-week-dot is-${k}`} aria-hidden="true" />
                        {durumLine(o)}
                      </span>
                    </div>
                    <strong className="od-board-subject">
                      {resolveDersLabel(o, useKisaAd)}
                    </strong>
                    <div className="od-board-meta">
                      <span>{o.ogretmen_ad}</span>
                      {o.oda_ad && <span className="od-board-room">{o.oda_ad}</span>}
                    </div>
                    {canQuickComplete(o) && onQuickApprove && (
                      <button
                        type="button"
                        className="od-board-quick-ok"
                        onClick={(e) => {
                          e.stopPropagation();
                          onQuickApprove(o);
                        }}
                      >
                        <IconCheck size={12} /> İşlendi işaretle
                      </button>
                    )}
                  </div>
                );
              })}
              {defaultPeriod && (
                <button
                  type="button"
                  className="od-week-mobile-add"
                  onClick={() => onAddAt(activeDate, defaultPeriod)}
                >
                  + Bu güne ders ekle
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Masaüstü Görünüm 1 (Varsayılan): Modern 7 Sütunlu Haftalık Pano */}
      {viewMode === 'board' ? (
        <div className={`od-board-shell${moving ? ' is-moving' : ''}`}>
          <div className="od-board-scroll">
            <div className="od-board-grid">
              {days.map((date, i) => {
                const dayItems = byDate.get(date) || [];
                const holiday = holidayByDate.get(date);
                const isToday = date === today;
                const isPast = date < today;
                const isWeekend = i >= 5;
                return (
                  <section
                    key={date}
                    aria-label={`${GUN_LABELS[i + 1]} ${Number(date.slice(8))}`}
                    className={[
                      'od-board-col',
                      isToday ? 'is-today' : '',
                      holiday ? 'is-holiday' : '',
                      isWeekend ? 'is-weekend' : '',
                      isPast ? 'is-past' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    <header className="od-board-col-head">
                      <div className="od-board-col-day-wrap">
                        <span className="od-board-col-day">{GUN_LABELS[i + 1]}</span>
                        <span className="od-board-col-num">{Number(date.slice(8))}</span>
                      </div>
                      {holiday ? (
                        <span className="od-board-col-holiday" title={holiday.title}>
                          {holiday.title}
                        </span>
                      ) : (
                        <span className="od-board-col-count">
                          {dayItems.length > 0 ? `${dayItems.length} ders` : 'Boş'}
                        </span>
                      )}
                    </header>

                    <div className="od-board-col-body">
                      {dayItems.map((o) => {
                        const k = durumKey(o);
                        const accent = subjectAccentIndex(o.ders);
                        const quickOk = canQuickComplete(o);
                        return (
                          <div
                            key={o.id}
                            role="button"
                            tabIndex={0}
                            className={`od-board-card is-${k} accent-${accent}`}
                            onClick={() => openChip(o)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                openChip(o);
                              }
                            }}
                          >
                            <div className="od-board-card-top">
                              <span className="od-board-time">
                                {o.start_time.slice(0, 5)}–{o.end_time.slice(0, 5)}
                              </span>
                              {quickOk && onQuickApprove && (
                                <button
                                  type="button"
                                  className="od-board-card-check"
                                  aria-label={`${resolveDersLabel(o, useKisaAd)} işlendi işaretle`}
                                  title="İşlendi olarak işaretle"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onQuickApprove(o);
                                  }}
                                >
                                  <IconCheck size={12} />
                                </button>
                              )}
                            </div>

                            <strong className="od-board-subject">
                              {resolveDersLabel(o, useKisaAd)}
                            </strong>

                            <div className="od-board-meta">
                              <span>{o.ogretmen_ad}</span>
                              {o.oda_ad && <span className="od-board-room">{o.oda_ad}</span>}
                            </div>

                            <div className="od-board-card-foot">
                              <span className={`od-board-status is-${k}`}>
                                <i className={`od-week-dot is-${k}`} aria-hidden="true" />
                                {durumLine(o)}
                              </span>
                            </div>
                          </div>
                        );
                      })}

                      {defaultPeriod && (
                        <button
                          type="button"
                          className={`od-board-add${dayItems.length === 0 ? ' is-quiet' : ''}`}
                          onClick={() => onAddAt(date, defaultPeriod)}
                          title={`${GUN_LABELS[i + 1]} gününe ders ekle`}
                        >
                          <IconPlus size={13} />
                          <span>Ekle</span>
                        </button>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>

          <div className="od-week-cal-legend">
            {LEGEND.map((item) => (
              <span key={item.key} className="od-week-cal-legend-item">
                <i className={`od-week-dot is-${item.key}`} />
                {item.label}
              </span>
            ))}
            <span className="od-week-cal-hint">
              Detay ve şablon için derse tıklayın · saat taşımak için Matris görünümü
            </span>
          </div>
        </div>
      ) : (
        /* Masaüstü Görünüm 2: Sürükle-Bırak Saat Matrisi */
        <div ref={shellRef} className={`od-week-cal-shell${moving ? ' is-moving' : ''}`}>
          {hiddenTopCount > 0 && (
            <button
              type="button"
              className="od-week-folded-bar is-top"
              onClick={() => setShowAllHours(true)}
            >
              <span>
                {hiddenTopRange} arası ({hiddenTopCount} boş saat gizli)
              </span>
              <strong>Tümünü göster</strong>
            </button>
          )}
          <div className="od-table-scroll">
            <table className="od-grid-table od-week-cal-table">
              <thead>
                <tr>
                  <th className="od-grid-time-col">Saat</th>
                  {days.map((date, i) => {
                    const holiday = holidayByDate.get(date);
                    const count = (byDate.get(date) || []).length;
                    const weekend = i >= 5;
                    return (
                      <th
                        key={date}
                        className={
                          [
                            date === today ? 'is-today' : '',
                            holiday ? 'is-holiday' : '',
                            weekend ? 'is-weekend' : '',
                          ]
                            .filter(Boolean)
                            .join(' ') || undefined
                        }
                      >
                        <span className="od-week-head-day">{GUN_LABELS[i + 1]}</span>
                        <span className="od-week-head-date">{date.slice(8)}</span>
                        <span className="od-week-head-count">
                          {holiday ? holiday.title : count ? `${count} ders` : '—'}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {visiblePeriods.map((period) => (
                  <tr key={period.key}>
                    <td className="od-grid-time-col">
                      <strong>{period.baslangic}</strong>
                      <span>{period.bitis}</span>
                    </td>
                    {days.map((date, i) => {
                      const items = cellMap.map.get(`${date}:${period.key}`) || [];
                      const holiday = holidayByDate.get(date);
                      const past = date < today;
                      const key = `${date}:${period.key}`;
                      return (
                        <td
                          key={date}
                          className={[
                            'od-grid-cell',
                            items.length ? 'is-filled' : '',
                            date === today ? 'is-today' : '',
                            holiday ? 'is-holiday' : '',
                            past ? 'is-past' : '',
                            i >= 5 ? 'is-weekend' : '',
                            dropKey === key ? 'is-drop' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onDragOver={(e) => onCellDragOver(e, key)}
                          onDragLeave={() => {
                            if (dropKeyRef.current === key) {
                              dropKeyRef.current = null;
                              setDropKey(null);
                            }
                          }}
                          onDrop={(e) => onCellDrop(e, date, period)}
                          onClick={() => {
                            if (suppressClickRef.current) {
                              suppressClickRef.current = false;
                              return;
                            }
                            if (items.length === 1) openChip(items[0]);
                            else if (items.length === 0) onAddAt(date, period);
                          }}
                        >
                          {items.length ? (
                            items.map((o) => (
                              <button
                                key={o.id}
                                type="button"
                                draggable={Boolean(o.source_slot) && !moving}
                                className={`od-week-chip is-${durumKey(o)}${
                                  draggingId === o.id ? ' is-dragging' : ''
                                }`}
                                onDragStart={(e) => {
                                  e.stopPropagation();
                                  startDrag(e, o);
                                }}
                                onDragEnd={endDrag}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openChip(o);
                                }}
                              >
                                <span className="od-week-chip-top">
                                  <i className={`od-week-dot is-${durumKey(o)}`} aria-hidden="true" />
                                  <span className="od-week-chip-title">
                                    {resolveDersLabel(o, useKisaAd)}
                                  </span>
                                </span>
                                <span className="od-week-chip-sub">
                                  {o.end_time.slice(0, 5) !== period.bitis
                                    ? `${o.start_time.slice(0, 5)}–${o.end_time.slice(0, 5)} · ${o.ogretmen_ad}`
                                    : o.ogretmen_ad}
                                </span>
                                <span className="od-week-chip-status">{durumLine(o)}</span>
                              </button>
                            ))
                          ) : (
                            <span className="od-grid-empty">{holiday ? 'Tatil' : '+'}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {cellMap.extra.length > 0 && (
                  <tr>
                    <td className="od-grid-time-col">
                      <strong>Diğer</strong>
                      <span>Saat dışı</span>
                    </td>
                    {days.map((date) => {
                      const items = cellMap.extra.filter((o) => o.session_date === date);
                      return (
                        <td
                          key={date}
                          className={`od-grid-cell is-extra${items.length ? ' is-filled' : ''}`}
                        >
                          {items.map((o) => (
                            <button
                              key={o.id}
                              type="button"
                              className={`od-week-chip is-${durumKey(o)}`}
                              onClick={() => onOpenOturum(o)}
                            >
                              <span className="od-week-chip-top">
                                <i className={`od-week-dot is-${durumKey(o)}`} aria-hidden="true" />
                                <span className="od-week-chip-title">
                                  {resolveDersLabel(o, useKisaAd)}
                                </span>
                              </span>
                              <span className="od-week-chip-sub">
                                {o.start_time.slice(0, 5)}–{o.end_time.slice(0, 5)} ·{' '}
                                {o.ogretmen_ad}
                              </span>
                              <span className="od-week-chip-status">{durumLine(o)}</span>
                            </button>
                          ))}
                        </td>
                      );
                    })}
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {hiddenBottomCount > 0 && (
            <button
              type="button"
              className="od-week-folded-bar is-bottom"
              onClick={() => setShowAllHours(true)}
            >
              <span>
                {hiddenBottomRange} arası ({hiddenBottomCount} boş saat gizli)
              </span>
              <strong>Tümünü göster</strong>
            </button>
          )}
          <div className="od-week-cal-legend">
            {LEGEND.map((item) => (
              <span key={item.key} className="od-week-cal-legend-item">
                <i className={`od-week-dot is-${item.key}`} />
                {item.label}
              </span>
            ))}
            <span className="od-week-cal-hint">Sürükleyerek taşı · boş hücreye tıklayınca ekle</span>
          </div>
        </div>
      )}
    </div>
  );
}
