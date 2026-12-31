'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Bell, CalendarClock, Check, ChevronLeft, ChevronRight, ClipboardCheck, MailCheck, Search, Settings2, UsersRound } from 'lucide-react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  fetchCoachPeriodAttendanceContext,
  fetchCoachPeriodDayRoster,
  type CoachDayRoster,
  type CoachPeriodAttendanceContext,
  type CoachPeriodClassroom,
} from '@/lib/academic-api';
import { fetchAttendanceFollowup } from '@/lib/coaching-api';
import { fetchLibraries, fetchLibrary, type Library } from '@/lib/kutuphane-api';
import { KutuphanePathProvider } from '@/components/kutuphane/KutuphanePathProvider';
import { ADMIN_KUTUPHANE_BASE, COACH_KUTUPHANE_BASE } from '@/lib/kutuphane-routes';
import { useAuth } from '@/lib/contexts/AuthContext';
import { useKurum } from '@/lib/contexts/KurumContext';
import ClassAttendanceEditor from './ClassAttendanceEditor';
import DayStatusList from './DayStatusList';
import LibraryAttendancePanel from './LibraryAttendancePanel';
import YoklamaStudentDrawer from './YoklamaStudentDrawer';
import { CLASS_STATE_LABEL, classState, formatLongDate, groupClassrooms, istanbulToday, shiftISO } from './attendance-utils';
import styles from './Yoklama.module.css';
import ac from './attendance-center.module.css';

function classMonogram(name: string): string {
  const cleaned = name.trim();
  const num = cleaned.match(/^\d+/);
  if (num) return num[0].slice(0, 2);
  const parts = cleaned.split(/[\s/-]+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return (parts[0][0] + parts[1][0]).toLocaleUpperCase('tr-TR');
}

const LibraryEditor = dynamic(() => import('@/components/kutuphane/yoklama/YoklamaTab'));

type Tab = 'classes' | 'day' | 'library';
type Filter = 'all' | 'pending' | 'done' | 'notify_pending';
type Editing = { id: number; name: string; termId: number };

export default function AttendanceCenter({
  portal,
  initialDate,
  initialClassroomId,
}: {
  portal: 'admin' | 'coach';
  initialDate?: string;
  initialClassroomId?: number;
}) {
  const { user } = useAuth();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const canConfigure = portal === 'admin' && Boolean(user?.is_superuser || user?.permissions?.some(
    (permission) => ['sistem.admin', 'sinif.manage', 'egitim_tanimlari.manage'].includes(permission),
  ));
  const followupPath = portal === 'admin' ? '/admin/yoklama/takip' : '/coach/yoklama-takibi';

  const [date, setDate] = useState(initialDate ?? istanbulToday);
  const [tab, setTab] = useState<Tab>('classes');
  const [filter, setFilter] = useState<Filter>('all');
  const [urlHydrated, setUrlHydrated] = useState(false);

  useEffect(() => {
    const syncFromUrl = () => {
      const sp = new URLSearchParams(window.location.search);
      const dt = sp.get('date');
      const t = sp.get('tab');
      const f = sp.get('filter');
      if (dt && /^\d{4}-\d{2}-\d{2}$/.test(dt)) setDate(dt);
      if (t === 'classes' || t === 'day' || t === 'library') setTab(t);
      else setTab('classes');
      if (f === 'all' || f === 'pending' || f === 'done' || f === 'notify_pending') setFilter(f);
      else setFilter('all');
    };
    syncFromUrl();
    setUrlHydrated(true);
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, []);

  useEffect(() => {
    if (!urlHydrated) return;
    const sp = new URLSearchParams(window.location.search);
    sp.set('date', date);
    if (tab === 'classes') sp.delete('tab');
    else sp.set('tab', tab);
    if (filter === 'all') sp.delete('filter');
    else sp.set('filter', filter);
    const qs = sp.toString();
    window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
  }, [date, filter, tab, urlHydrated]);
  const [query, setQuery] = useState('');
  const [ctx, setCtx] = useState<CoachPeriodAttendanceContext | null>(null);
  const [ctxError, setCtxError] = useState(false);
  const [day, setDay] = useState<CoachDayRoster | null>(null);
  const [dayError, setDayError] = useState(false);
  const [dayLoading, setDayLoading] = useState(false);
  const [followupPending, setFollowupPending] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [drawerStudentId, setDrawerStudentId] = useState<number | null>(null);
  const [room, setRoom] = useState<Library | null>(null);
  const pendingOpen = useRef(initialClassroomId);
  const ctxSeq = useRef(0);
  const daySeq = useRef(0);
  const contextKey = `${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`;

  const loadContext = useCallback(async (silent = false) => {
    const seq = ++ctxSeq.current;
    if (!silent) {
      setCtx(null);
      setCtxError(false);
    }
    try {
      const data = await fetchCoachPeriodAttendanceContext(date);
      if (seq !== ctxSeq.current) return null;
      setCtx(data);
      setCtxError(false);
      return data;
    } catch {
      if (seq === ctxSeq.current && !silent) setCtxError(true);
      return null;
    }
  }, [date]);

  const loadDay = useCallback(async () => {
    const seq = ++daySeq.current;
    setDayLoading(true);
    setDayError(false);
    try {
      const data = await fetchCoachPeriodDayRoster(date);
      if (seq === daySeq.current) setDay(data);
    } catch {
      if (seq === daySeq.current) setDayError(true);
    } finally {
      if (seq === daySeq.current) setDayLoading(false);
    }
  }, [date]);

  useEffect(() => {
    let current = true;
    void loadContext().then((data) => {
      if (!current || !data || !pendingOpen.current) return;
      const target = data.classrooms.find((row) => row.id === pendingOpen.current);
      pendingOpen.current = undefined;
      const termId = target?.term_id ?? data.active_term_id;
      if (target && termId) setEditing({ id: target.id, name: target.ad, termId });
    });
    setFollowupPending(null);
    fetchAttendanceFollowup({ date, range: 'today' }).then((response) => {
      if (current && response.success && response.data) setFollowupPending(response.data.range_counts?.followup_pending ?? null);
    }).catch(() => undefined);
    return () => { current = false; };
    // contextKey kurum/şube/yıl değişince listeyi tazeler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadContext, contextKey]);

  useEffect(() => {
    daySeq.current += 1;
    setDay(null);
    setDayError(false);
    setDayLoading(false);
  }, [date, contextKey]);

  const prevContextKeyRef = useRef<string | null>(null);
  useEffect(() => {
    const prev = prevContextKeyRef.current;
    prevContextKeyRef.current = contextKey;
    if (!prev || prev === contextKey || prev.includes('undefined')) return;
    setEditing(null);
    setRoom(null);
    setDrawerStudentId(null);
    setActionError('');
  }, [contextKey]);

  useEffect(() => {
    if (tab === 'day' && !day && !dayLoading && !dayError) void loadDay();
  }, [day, dayError, dayLoading, loadDay, tab]);

  const classes = useMemo(() => ctx?.classrooms ?? [], [ctx]);
  const periods = classes.flatMap((row) => row.periods);
  const takenPeriods = periods.filter((period) => period.taken).length;
  const stateCounts = useMemo(() => {
    const value = { pending: 0, done: 0, notifyPending: 0 };
    classes.forEach((row) => {
      const state = classState(row);
      if (state === 'pending' || state === 'partial') value.pending += 1;
      if (state === 'done') value.done += 1;
      if ((row.notify_summary?.pending ?? 0) > 0) value.notifyPending += 1;
    });
    return value;
  }, [classes]);

  const groups = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return groupClassrooms(classes.filter((row) => {
      const state = classState(row);
      if (filter === 'pending' && state !== 'pending' && state !== 'partial') return false;
      if (filter === 'done' && state !== 'done') return false;
      if (filter === 'notify_pending' && (row.notify_summary?.pending ?? 0) <= 0) return false;
      return !q || `${row.ad} ${row.kod} ${row.seviye}`.toLocaleLowerCase('tr').includes(q);
    }));
  }, [classes, filter, query]);

  const [actionError, setActionError] = useState('');
  const openClass = (row: CoachPeriodClassroom) => {
    const termId = row.term_id ?? ctx?.active_term_id;
    if (!termId) {
      setActionError(`${row.ad} sınıfı için aktif dönem bulunamadı.`);
      return;
    }
    setActionError('');
    setEditing({ id: row.id, name: row.ad, termId });
  };

  const onSaved = () => {
    void loadContext(true);
    setDay(null);
  };

  const closeRoom = () => {
    setRoom(null);
    setDay(null);
  };

  const openLibSeq = useRef(0);
  const openLibraryById = useCallback(async (libraryId: string) => {
    const seq = ++openLibSeq.current;
    setActionError('');
    try {
      const listRes = await fetchLibraries({ attendanceDate: date });
      if (seq !== openLibSeq.current) return;
      const found = listRes.success && Array.isArray(listRes.data)
        ? listRes.data.find((item) => item.id === libraryId)
        : undefined;
      if (found) {
        setRoom(found);
        return;
      }
      const singleRes = await fetchLibrary(libraryId);
      if (seq !== openLibSeq.current) return;
      if (singleRes.success && singleRes.data) {
        setRoom(singleRes.data);
        return;
      }
      setActionError('Kütüphane salonu bulunamadı.');
    } catch {
      if (seq === openLibSeq.current) setActionError('Kütüphane salonu açılamadı.');
    }
  }, [date]);

  const isToday = date === istanbulToday();
  const dateLabel = formatLongDate(date);
  const periodPct = periods.length ? Math.round((takenPeriods / periods.length) * 100) : 0;
  const visibleCount = groups.reduce((total, group) => total + group.items.length, 0);

  return (
    <div className={`${styles.page} ${ac.center}`} data-yoklama-bento="center">
      <header className={ac.hero}>
        <div className={ac.heroIdentity}>
          <span className={ac.heroIcon} aria-hidden><ClipboardCheck size={20} /></span>
          <div className={ac.heroText}>
            <h1 className={ac.heroTitle}>Yoklama</h1>
            <p className={ac.heroSub}>
              {[activeSube?.ad, ctx?.active_year?.yil_str, dateLabel].filter(Boolean).join(' · ') || 'Sınıf ve kütüphane yoklaması'}
            </p>
          </div>
        </div>
        <div className={ac.heroControls}>
          <div className={ac.dateBar}>
            <button
              type="button"
              className={ac.dateStep}
              aria-label="Önceki gün"
              onClick={() => setDate((value) => shiftISO(value, -1))}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <div className={ac.datePickerSlot}>
              <AppDatePicker
                size="small"
                ariaLabel="Yoklama tarihi"
                allowClear={false}
                value={date}
                onChange={(iso) => { if (iso) setDate(iso); }}
              />
            </div>
            <button
              type="button"
              className={ac.dateStep}
              aria-label="Sonraki gün"
              onClick={() => setDate((value) => shiftISO(value, 1))}
            >
              <ChevronRight size={16} aria-hidden />
            </button>
            {!isToday && (
              <button
                type="button"
                className={ac.todayPill}
                onClick={() => setDate(istanbulToday())}
              >
                Bugün
              </button>
            )}
          </div>
          <div className={ac.ctaGroup}>
            <Link className={ac.ctaPrimary} href={`${followupPath}?date=${date}&mode=today`}>
              <UsersRound size={15} aria-hidden />
              <span>Devam Analizi</span>
              {followupPending ? (
                <span className={ac.ctaBadge} aria-label={`${followupPending} takip bekleyen`}>{followupPending}</span>
              ) : null}
            </Link>
            {canConfigure && (
              <Link className={ac.ctaSecondary} href="/admin/yoklama/otomasyon">
                <Settings2 size={15} aria-hidden />
                <span>Otomasyon</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className={ac.navRow}>
        <div className={ac.tabRail} role="tablist" aria-label="Yoklama türü">
          <button type="button" role="tab" className={ac.tabBtn} aria-selected={!room && tab === 'classes'} onClick={() => { setRoom(null); setTab('classes'); }}>Sınıflar</button>
          <button type="button" role="tab" className={ac.tabBtn} aria-selected={!room && tab === 'day'} onClick={() => { setRoom(null); setTab('day'); }}>Günlük liste</button>
          <button type="button" role="tab" className={ac.tabBtn} aria-selected={Boolean(room) || tab === 'library'} onClick={() => { setRoom(null); setTab('library'); }}>Kütüphane</button>
        </div>
        {!room && tab === 'classes' && classes.length > 0 && (
          <label className={ac.searchBox}>
            <Search size={15} aria-hidden />
            <input type="search" placeholder="Sınıf ara" aria-label="Sınıf ara" value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </label>
        )}
      </div>

      {room ? (
        <section className={`${styles.panel} ${styles.stack}`} aria-label={`${room.ad} kütüphane yoklaması`}>
          <div className={styles.libraryHead}>
            <button type="button" className={styles.btn} onClick={closeRoom}>
              <ArrowLeft size={16} aria-hidden /> Salon listesine dön
            </button>
            <h2>{room.ad}</h2>
          </div>
          <KutuphanePathProvider basePath={portal === 'coach' ? COACH_KUTUPHANE_BASE : ADMIN_KUTUPHANE_BASE}>
            <LibraryEditor key={room.id} initialDate={date} controlledDate={date} onDateChange={setDate}
              libraryId={room.id} libraryName={room.ad}
              librarySubeId={room.sube_id} librarySubeAdi={room.sube_adi} />
          </KutuphanePathProvider>
        </section>
      ) : (
        <>

          {actionError && tab !== 'classes' ? (
            <div role="alert" className={styles.alert}><span>{actionError}</span></div>
          ) : null}

          {tab === 'library' && (
            <LibraryAttendancePanel key={contextKey} date={date} onOpen={setRoom} />
          )}

          {tab === 'day' && (
            <DayStatusList data={day} loading={dayLoading} error={dayError} dateLabel={dateLabel}
              onRetry={() => void loadDay()}
              onOpenStudent={(id) => setDrawerStudentId(id)}
              onOpenLibrary={(id) => void openLibraryById(id)}
              onOpenClass={(id) => {
                const row = classes.find((item) => item.id === id);
                if (row) openClass(row);
              }} />
          )}

          {tab === 'classes' && (
            <section className={`${styles.panel} ${styles.stack}`} aria-label="Sınıflar">
              {ctxError ? (
                <div role="alert" className={styles.alert}>
                  <span>Sınıf listesi yüklenemedi.</span>
                  <button type="button" className={styles.btn} onClick={() => void loadContext()}>Tekrar dene</button>
                </div>
              ) : !ctx ? (
                <PageLoadingCard variant="inline" label="Sınıflar yükleniyor…" />
              ) : !classes.length ? (
                <div className={styles.state}>
                  <h3>Bu eğitim yılında sınıf yok</h3>
                  <p>Seçili şube ve eğitim yılındaki sınıflar burada listelenir.</p>
                </div>
              ) : (
                <>
                  {actionError ? (
                    <div role="alert" className={styles.alert}><span>{actionError}</span></div>
                  ) : null}
                  <div className={ac.kpiStrip} role="group" aria-label="Yoklama özeti">
                    <button type="button" className={ac.kpiTile} data-tone="brand"
                      aria-label={`Toplam sınıf: ${classes.length}`}
                      aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                      <span className={ac.kpiTop}>
                        <span className={ac.kpiLabel}>Toplam</span>
                        <span className={ac.kpiDot} aria-hidden />
                      </span>
                      <strong className={ac.kpiNum}>{classes.length}</strong>
                    </button>
                    <button type="button" className={ac.kpiTile} data-tone="warn"
                      aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>
                      <span className={ac.kpiTop}>
                        <span className={ac.kpiLabel}>Bekleyen</span>
                        <span className={ac.kpiDot} aria-hidden />
                      </span>
                      <strong className={ac.kpiNum}>{stateCounts.pending}</strong>
                    </button>
                    <button type="button" className={ac.kpiTile} data-tone="good"
                      aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>
                      <span className={ac.kpiTop}>
                        <span className={ac.kpiLabel}>Alınan</span>
                        <span className={ac.kpiDot} aria-hidden />
                      </span>
                      <strong className={ac.kpiNum}>{stateCounts.done}</strong>
                    </button>
                    <div className={ac.progressTile}>
                      <div className={ac.progTop}>
                        <span className={ac.progLabel}>{isToday ? 'Bugünkü periyot' : 'Günün periyotları'}</span>
                        <span className={ac.progPct}>{periods.length ? `%${periodPct}` : 'Ders yok'}</span>
                      </div>
                      <div className={ac.progVal}>
                        {periods.length ? `${takenPeriods}/${periods.length}` : '0'}
                        <small> periyot</small>
                      </div>
                      <div className={ac.progTrack} aria-hidden>
                        <div className={ac.progFill} style={{ width: `${periodPct}%` }} />
                      </div>
                    </div>
                  </div>
                  {stateCounts.notifyPending > 0 && (
                    <div className={ac.msgRow}>
                      <button
                        type="button"
                        className={ac.notifyFilterChip}
                        aria-pressed={filter === 'notify_pending'}
                        onClick={() => setFilter((prev) => (prev === 'notify_pending' ? 'all' : 'notify_pending'))}
                      >
                        <Bell size={12} aria-hidden />
                        <span>Mesaj bekleyen: {stateCounts.notifyPending} sınıf</span>
                      </button>
                    </div>
                  )}
                  {!periods.length && ctx.last_attendance_date ? (
                    <div className={styles.infoBanner}>
                      <span>{isToday ? 'Bugün planlı ders yok.' : 'Seçili günde planlı ders yok.'} Son alınan yoklama: <strong>{formatLongDate(ctx.last_attendance_date)}</strong></span>
                      <button type="button" className={styles.btn} onClick={() => setDate(ctx.last_attendance_date!)}>
                        Son yoklama gününe git
                      </button>
                    </div>
                  ) : null}
                  {!visibleCount ? (
                    <div className={styles.state}>
                      <h3>{filter === 'pending' && !query ? 'Bekleyen yoklama kalmadı' : 'Bu filtrede sınıf yok'}</h3>
                    </div>
                  ) : groups.map((group) => {
                    const groupDone = group.items.filter((row) => classState(row) === 'done').length;
                    return (
                      <section key={group.title || 'all'} className={ac.groupBlock} aria-label={group.title || undefined}>
                        {group.title && (
                          <div className={ac.groupHead}>
                            <h2 className={ac.groupTitle}>{group.title}</h2>
                            <span className={ac.groupCount}>
                              {groupDone ? `${groupDone}/${group.items.length} alındı` : `${group.items.length} sınıf`}
                            </span>
                          </div>
                        )}
                        <div className={ac.cardGrid}>
                          {group.items.map((row) => {
                            const state = classState(row);
                            const rowTaken = row.periods.filter((p) => p.taken).length;
                            const rowTotal = row.periods.length;
                            const ns = row.notify_summary;
                            const hasMsgInfo = Boolean(ns && (ns.eligible > 0 || ns.scheduled_time));
                            return (
                              <button
                                key={row.id}
                                type="button"
                                className={ac.entityCard}
                                data-state={state}
                                onClick={() => openClass(row)}
                                aria-label={`${row.ad} yoklamasını aç`}
                              >
                                <div className={ac.entityTop}>
                                  <span className={ac.monogram} aria-hidden>{classMonogram(row.ad)}</span>
                                  <div className={ac.entityMeta}>
                                    <strong>{row.ad}</strong>
                                    <small>{row.ogrenci_sayisi} öğrenci</small>
                                  </div>
                                  <span className={ac.statusChip} data-state={state}>
                                    {state === 'done' && <Check size={12} aria-hidden />}
                                    {CLASS_STATE_LABEL[state]}
                                  </span>
                                </div>
                                {(rowTotal > 0 || hasMsgInfo) && (
                                  <div className={ac.entityFoot}>
                                    {rowTotal > 0 && (
                                      <div className={ac.periodRow}>
                                        {row.periods.map((period) => (
                                          <span key={period.period} className={ac.pPill} data-taken={period.taken}>
                                            {period.taken ? <Check size={11} aria-hidden /> : <span className={ac.pDot} aria-hidden />}
                                            {period.period_label}
                                            <span className={styles.srOnly}>{period.taken ? ' alındı' : ' bekliyor'}</span>
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {rowTotal > 0 && (
                                      <span className={ac.miniProgress} aria-hidden>
                                        <span className={ac.miniTrack}>
                                          <span className={ac.miniFill} style={{ width: `${Math.round((rowTaken / rowTotal) * 100)}%` }} />
                                        </span>
                                        {rowTaken}/{rowTotal}
                                      </span>
                                    )}
                                    {hasMsgInfo && ns && (
                                      <div className={ac.msgRow} style={{ width: '100%' }}>
                                        {ns.scheduled_time && (
                                          <span className={ac.msgBadge} data-tone="scheduled">
                                            <CalendarClock size={11} aria-hidden /> {ns.scheduled_time} planlandı
                                          </span>
                                        )}
                                        {ns.pending > 0 ? (
                                          <span className={ac.msgBadge} data-tone="pending">
                                            <Bell size={11} aria-hidden />{' '}
                                            {ns.sent > 0 ? `${ns.sent}/${ns.eligible} · ${ns.pending} bekliyor` : `${ns.pending} mesaj bekliyor`}
                                          </span>
                                        ) : ns.sent > 0 ? (
                                          <span className={ac.msgBadge} data-tone="sent">
                                            <MailCheck size={11} aria-hidden /> {ns.sent} mesaj gönderildi
                                          </span>
                                        ) : null}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                </>
              )}
            </section>
          )}
        </>
      )}

      {editing && (
        <ClassAttendanceEditor
          key={`${editing.id}:${date}`}
          classroomId={editing.id}
          classroomName={editing.name}
          termId={editing.termId}
          date={date}
          onExit={() => setEditing(null)}
          onSaved={onSaved}
        />
      )}
      {drawerStudentId && (
        <YoklamaStudentDrawer
          studentId={drawerStudentId}
          date={date}
          onClose={() => setDrawerStudentId(null)}
          onChanged={onSaved}
        />
      )}
    </div>
  );
}
