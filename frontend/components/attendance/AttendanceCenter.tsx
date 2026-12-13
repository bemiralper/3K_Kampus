'use client';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CalendarDays, Check, ChevronLeft, ChevronRight, Search, Settings2, UsersRound } from 'lucide-react';
import {
  fetchCoachPeriodAttendanceContext,
  fetchCoachPeriodDayRoster,
  type CoachDayRoster,
  type CoachPeriodAttendanceContext,
  type CoachPeriodClassroom,
} from '@/lib/academic-api';
import { fetchAttendanceFollowup } from '@/lib/coaching-api';
import type { Library } from '@/lib/kutuphane-api';
import { KutuphanePathProvider } from '@/components/kutuphane/KutuphanePathProvider';
import { ADMIN_KUTUPHANE_BASE, COACH_KUTUPHANE_BASE } from '@/lib/kutuphane-routes';
import { useAuth } from '@/lib/contexts/AuthContext';
import { useKurum } from '@/lib/contexts/KurumContext';
import ClassAttendanceEditor from './ClassAttendanceEditor';
import DayStatusList from './DayStatusList';
import LibraryAttendancePanel from './LibraryAttendancePanel';
import { CLASS_STATE_LABEL, classState, formatLongDate, groupClassrooms, istanbulToday, shiftISO } from './attendance-utils';
import styles from './Yoklama.module.css';

const LibraryEditor = dynamic(() => import('@/components/kutuphane/SalonDetailPage').then((module) => module.YoklamaTab));

type Tab = 'classes' | 'day' | 'library';
type Filter = 'all' | 'pending' | 'done';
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
  const [query, setQuery] = useState('');
  const [ctx, setCtx] = useState<CoachPeriodAttendanceContext | null>(null);
  const [ctxError, setCtxError] = useState(false);
  const [day, setDay] = useState<CoachDayRoster | null>(null);
  const [dayError, setDayError] = useState(false);
  const [dayLoading, setDayLoading] = useState(false);
  const [followupPending, setFollowupPending] = useState<number | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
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

  useEffect(() => {
    if (tab === 'day' && !day && !dayLoading && !dayError) void loadDay();
  }, [day, dayError, dayLoading, loadDay, tab]);

  const classes = useMemo(() => ctx?.classrooms ?? [], [ctx]);
  const periods = classes.flatMap((row) => row.periods);
  const takenPeriods = periods.filter((period) => period.taken).length;
  const stateCounts = useMemo(() => {
    const value = { pending: 0, done: 0 };
    classes.forEach((row) => {
      const state = classState(row);
      if (state === 'pending' || state === 'partial') value.pending += 1;
      if (state === 'done') value.done += 1;
    });
    return value;
  }, [classes]);

  const groups = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    return groupClassrooms(classes.filter((row) => {
      const state = classState(row);
      if (filter === 'pending' && state !== 'pending' && state !== 'partial') return false;
      if (filter === 'done' && state !== 'done') return false;
      return !q || `${row.ad} ${row.kod} ${row.seviye}`.toLocaleLowerCase('tr').includes(q);
    }));
  }, [classes, filter, query]);

  const openClass = (row: CoachPeriodClassroom) => {
    const termId = row.term_id ?? ctx?.active_term_id;
    if (termId) setEditing({ id: row.id, name: row.ad, termId });
  };

  const onSaved = () => {
    void loadContext(true);
    setDay(null);
  };

  const closeRoom = () => {
    setRoom(null);
  };

  const dateLabel = formatLongDate(date);
  const visibleCount = groups.reduce((total, group) => total + group.items.length, 0);

  return (
    <div className={styles.page}>
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroTitle}>
            <h1>Yoklama</h1>
            <p>{[activeSube?.ad, ctx?.active_year?.yil_str].filter(Boolean).join(' · ') || 'Sınıf ve kütüphane yoklaması'}</p>
          </div>
          <div className={styles.heroActions}>
            <Link className={styles.btn} href={`${followupPath}?date=${date}&range=today`}>
              <UsersRound size={16} aria-hidden /> Devamsızlık takibi
              {followupPending ? <span className={styles.badge} aria-label={`${followupPending} takip bekleyen`}>{followupPending}</span> : null}
            </Link>
            {canConfigure && (
              <Link className={styles.btn} href="/admin/yoklama/otomasyon">
                <Settings2 size={16} aria-hidden /> Raporlar ve veli mesajları
              </Link>
            )}
          </div>
        </div>
        <div className={styles.dateNav}>
          <button type="button" className={styles.iconBtn} aria-label="Önceki gün" disabled={Boolean(room)}
            onClick={() => setDate((value) => shiftISO(value, -1))}><ChevronLeft size={18} aria-hidden /></button>
          <label className={styles.dateField}>
            <CalendarDays size={17} aria-hidden />
            <input type="date" aria-label="Yoklama tarihi" value={date} disabled={Boolean(room)}
              onChange={(event) => { if (event.target.value) setDate(event.target.value); }} />
          </label>
          <button type="button" className={styles.iconBtn} aria-label="Sonraki gün" disabled={Boolean(room)}
            onClick={() => setDate((value) => shiftISO(value, 1))}><ChevronRight size={18} aria-hidden /></button>
          {date !== istanbulToday() && (
            <button type="button" className={styles.btn} disabled={Boolean(room)}
              onClick={() => setDate(istanbulToday())}>Bugün</button>
          )}
          <span className={styles.dateLong}>{dateLabel}</span>
        </div>
      </header>

      {room ? (
        <section className={`${styles.panel} ${styles.stack}`} aria-label={`${room.ad} kütüphane yoklaması`}>
          <div className={styles.libraryHead}>
            <button type="button" className={styles.btn} onClick={closeRoom}>
              <ArrowLeft size={16} aria-hidden /> Salon listesine dön
            </button>
            <h2>{room.ad}</h2>
          </div>
          <KutuphanePathProvider basePath={portal === 'coach' ? COACH_KUTUPHANE_BASE : ADMIN_KUTUPHANE_BASE}>
            <LibraryEditor key={room.id} initialDate={date} libraryId={room.id} libraryName={room.ad}
              librarySubeId={room.sube_id} librarySubeAdi={room.sube_adi} />
          </KutuphanePathProvider>
        </section>
      ) : (
        <>
          <div className={styles.tabs} role="tablist" aria-label="Yoklama türü">
            <button type="button" role="tab" className={styles.tab} aria-selected={tab === 'classes'} onClick={() => setTab('classes')}>Sınıflar</button>
            <button type="button" role="tab" className={styles.tab} aria-selected={tab === 'day'} onClick={() => setTab('day')}>Günlük liste</button>
            <button type="button" role="tab" className={styles.tab} aria-selected={tab === 'library'} onClick={() => setTab('library')}>Kütüphane</button>
          </div>

          {tab === 'library' && (
            <LibraryAttendancePanel key={contextKey} date={date} onOpen={setRoom} />
          )}

          {tab === 'day' && (
            <DayStatusList data={day} loading={dayLoading} error={dayError} dateLabel={dateLabel}
              onRetry={() => void loadDay()}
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
                <div className={styles.state} role="status">Sınıflar yükleniyor…</div>
              ) : !classes.length ? (
                <div className={styles.state}>
                  <h3>Bu eğitim yılında sınıf yok</h3>
                  <p>Seçili şube ve eğitim yılındaki sınıflar burada listelenir.</p>
                </div>
              ) : (
                <>
                  <div className={styles.progress}>
                    <div className={styles.progressHead}>
                      <span>Bugünkü periyotlar</span>
                      <strong>{takenPeriods} / {periods.length} alındı</strong>
                    </div>
                    <div className={styles.bar} role="progressbar" aria-label="Alınan periyot oranı"
                      aria-valuemin={0} aria-valuemax={periods.length || 1} aria-valuenow={takenPeriods}>
                      <span style={{ width: `${periods.length ? (takenPeriods / periods.length) * 100 : 0}%` }} />
                    </div>
                  </div>
                  <div className={styles.toolbar}>
                    <div className={styles.chips} role="group" aria-label="Duruma göre süz">
                      <button type="button" className={styles.chip} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Tümü <b>{classes.length}</b></button>
                      <button type="button" className={styles.chip} aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')}>Bekleyen <b>{stateCounts.pending}</b></button>
                      <button type="button" className={styles.chip} aria-pressed={filter === 'done'} onClick={() => setFilter('done')}>Alınan <b>{stateCounts.done}</b></button>
                    </div>
                    <label className={styles.search}>
                      <Search size={16} aria-hidden />
                      <input type="search" placeholder="Sınıf ara" aria-label="Sınıf ara" value={query}
                        onChange={(event) => setQuery(event.target.value)} />
                    </label>
                  </div>
                  {!visibleCount ? (
                    <div className={styles.state}>
                      <h3>{filter === 'pending' && !query ? 'Bekleyen yoklama kalmadı' : 'Bu filtrede sınıf yok'}</h3>
                    </div>
                  ) : groups.map((group) => (
                    <section key={group.title || 'all'} className={styles.group} aria-label={group.title || undefined}>
                      {group.title && <h3 className={styles.groupTitle}>{group.title}</h3>}
                      <div className={styles.cards}>
                        {group.items.map((row) => {
                          const state = classState(row);
                          return (
                            <button key={row.id} type="button" className={styles.card} data-state={state}
                              onClick={() => openClass(row)} aria-label={`${row.ad} yoklamasını aç`}>
                              <div className={styles.cardHead}>
                                <div><strong>{row.ad}</strong><small>{row.ogrenci_sayisi} öğrenci</small></div>
                                <span className={styles.stateTag} data-state={state}>{CLASS_STATE_LABEL[state]}</span>
                              </div>
                              {row.periods.length > 0 && (
                                <div className={styles.periodPills}>
                                  {row.periods.map((period) => (
                                    <span key={period.period} className={styles.periodPill} data-taken={period.taken}>
                                      {period.taken && <Check aria-hidden />}
                                      {period.period_label}
                                      <span className={styles.srOnly}>{period.taken ? ' alındı' : ' bekliyor'}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  ))}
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
    </div>
  );
}
