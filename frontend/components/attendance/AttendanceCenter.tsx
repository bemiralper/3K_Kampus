'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CalendarDays, ClipboardCheck, Clock, Search, Settings2, UsersRound } from 'lucide-react';
import { fetchCoachPeriodAttendanceContext, fetchLessonSessions, type CoachPeriodAttendanceContext, type LessonSession } from '@/lib/academic-api';
import { fetchAttendanceFollowup, type AttendanceFollowupPayload } from '@/lib/coaching-api';
import dynamic from 'next/dynamic';
import { KutuphanePathProvider } from '@/components/kutuphane/KutuphanePathProvider';
import { ADMIN_KUTUPHANE_BASE, COACH_KUTUPHANE_BASE } from '@/lib/kutuphane-routes';
import type { Library } from '@/lib/kutuphane-api';
import { useAuth } from '@/lib/contexts/AuthContext';
import { useKurum } from '@/lib/contexts/KurumContext';
import styles from './AttendanceCenter.module.css';
import LessonAttendanceEditor from './LessonAttendanceEditor';
import LibraryAttendancePanel from './LibraryAttendancePanel';

const ClassEditor = dynamic(() => import('@/components/coach/yoklama/CoachClassYoklamaClient'));
const LibraryEditor = dynamic(() => import('@/components/kutuphane/SalonDetailPage').then((module) => module.YoklamaTab));

type Selection = { kind: 'class' | 'lesson'; id: number; name: string } | { kind: 'library'; room: Library };

const labels = {
  pending: 'Yoklama bekliyor',
  partial: 'Kısmen alındı',
  done: 'Yoklama alındı',
  no_lesson: 'Planlı periyot yok',
};

function istanbulToday() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date());
}

export default function AttendanceCenter({ portal }: { portal: 'admin' | 'coach' }) {
  const { user } = useAuth();
  const canConfigure = portal === 'admin' && (user?.is_superuser || user?.permissions?.some(
    (permission) => ['sistem.admin', 'sinif.manage', 'egitim_tanimlari.manage'].includes(permission),
  ));
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const [selection, setSelection] = useState<Selection | null>(null);
  const [source, setSource] = useState<'class' | 'library'>('class');
  const [date, setDate] = useState(istanbulToday);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<'all' | 'pending' | 'done'>('all');
  const [query, setQuery] = useState('');
  const [lessons, setLessons] = useState<LessonSession[] | null>(null);
  const [lessonError, setLessonError] = useState(false);
  const [periods, setPeriods] = useState<CoachPeriodAttendanceContext | null>(null);
  const [followup, setFollowup] = useState<AttendanceFollowupPayload | null>(null);
  const [periodError, setPeriodError] = useState(false);
  const [followupError, setFollowupError] = useState(false);
  const sessionPath = portal === 'admin' ? '/admin/yoklama/oturumlar' : '/coach/yoklama';
  const followupPath = portal === 'admin' ? '/admin/yoklama/takip' : '/coach/yoklama-takibi';

  useEffect(() => {
    let current = true;
    setPeriods(null);
    setFollowup(null);
    setPeriodError(false);
    setFollowupError(false);
    fetchCoachPeriodAttendanceContext(date).then((data) => {
      if (current) setPeriods(data);
    }).catch(() => {
      if (current) setPeriodError(true);
    });
    fetchAttendanceFollowup({ date, range: 'today' }).then((response) => {
      if (!current) return;
      if (response.success && response.data) setFollowup(response.data);
      else setFollowupError(true);
    }).catch(() => {
      if (current) setFollowupError(true);
    });
    return () => { current = false; };
  }, [date, attempt, activeKurum?.id, activeSube?.id, activeEgitimYili?.id]);

  useEffect(() => {
    let active = true;
    setLessons(null);
    setLessonError(false);
    const termId = periods?.active_term_id;
    if (periods && !termId) setLessons([]);
    if (termId) {
      fetchLessonSessions({ term_id: termId, date, session_kind: 'REGULAR' })
        .then((rows) => { if (active) setLessons(rows); })
        .catch(() => { if (active) setLessonError(true); });
    }
    return () => { active = false; };
  }, [periods, date]);

  const closeEditor = () => {
    setSelection(null);
    setAttempt((value) => value + 1);
  };

  const classes = periods?.classrooms ?? [];
  const planned = classes.flatMap((row) => row.periods);
  const completed = planned.filter((period) => period.taken).length;
  const rows = classes.filter((row) => {
    if (filter === 'pending' && !['pending', 'partial'].includes(row.attendance_state)) return false;
    if (filter === 'done' && !row.periods.some((period) => period.taken)) return false;
    return `${row.ad} ${row.kod}`.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr'));
  });
  const followupUrl = `${followupPath}?date=${date}&range=today`;

  return (
    <div className={styles.page}>
      <header className={styles.featureHeader}>
        <div className={styles.headerLine}>
          <div>
            <h1>Yoklama Merkezi</h1>
            <p>Sınıf ve kütüphane yoklamalarını, öğrenci devamsızlığını ve takibi izleyin.</p>
          </div>
          {canConfigure && (
            <Link className={styles.secondary} href="/admin/yoklama/otomasyon">
              <Settings2 size={16} aria-hidden /> Otomasyon ayarları
            </Link>
          )}
        </div>
        <div className={styles.dateBar}>
          <span className={styles.contextTag}>{activeSube?.ad || 'Seçili şube'}</span>
          <label className={styles.date}>
            <CalendarDays size={17} aria-hidden />
            <span>Yoklama tarihi</span>
            <input type="date" disabled={Boolean(selection)} value={date} onChange={(event) => {
              if (event.target.value) setDate(event.target.value);
            }} />
          </label>
        </div>
      </header>

      <div hidden={Boolean(selection)} className={styles.listStack}>
      <div className={styles.sourceTabs} aria-label="Yoklama türü">
        <button type="button" aria-pressed={source === 'class'} onClick={() => setSource('class')}>Sınıf yoklaması</button>
        <button type="button" aria-pressed={source === 'library'} onClick={() => setSource('library')}>Kütüphane yoklaması</button>
      </div>

      {source === 'library' ? (
        <LibraryAttendancePanel key={`${activeKurum?.id}:${activeSube?.id}`} date={date} onOpen={(room) => setSelection({ kind: 'library', room })} />
      ) : (
        <>
          <div className={styles.metrics} aria-label="Yoklama özeti">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              <CalendarDays aria-hidden /><span>Planlı sınıf periyodu</span><strong>{periods ? planned.length : '—'}</strong>
            </button>
            <button type="button" aria-pressed={filter === 'done'} onClick={() => setFilter('done')} data-tone="green">
              <ClipboardCheck aria-hidden /><span>Yoklama alınan periyot</span><strong>{periods ? completed : '—'}</strong>
            </button>
            <button type="button" aria-pressed={filter === 'pending'} onClick={() => setFilter('pending')} data-tone="amber">
              <Clock aria-hidden /><span>Yoklama bekleyen periyot</span><strong>{periods ? planned.length - completed : '—'}</strong>
            </button>
            <Link href={`${followupUrl}&tab=takip`}>
              <UsersRound aria-hidden /><span>Takip bekleyen öğrenci</span><strong>{followup?.range_counts?.followup_pending ?? '—'}</strong>
            </Link>
          </div>

          <section className={styles.panel}>
            <div className={styles.toolbar}>
              <h2>Sınıf periyotları</h2>
              <label><Search size={16} aria-hidden /><input aria-label="Sınıf ara" placeholder="Sınıf ara" type="search" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
              <nav aria-label="Yoklama kaynakları" className={styles.reportLinks}>
                <Link href={`${sessionPath}?date=${date}`}>Sınıf yoklamasını aç</Link>
              </nav>
            </div>
            {periodError ? (
              <p className={styles.notice} data-tone="error" role="alert">Sınıf periyotları yüklenemedi. <button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button></p>
            ) : !periods ? <p role="status">Sınıf periyotları yükleniyor…</p>
              : !rows.length ? <p>Bu filtrelere uygun sınıf bulunamadı.</p>
                : (
                  <ul className={styles.rows}>
                    {rows.map((row) => (
                      <li key={row.id}>
                        <div><strong>{row.ad}</strong><small>{labels[row.attendance_state]}</small></div>
                        <div className={styles.periods}>
                          {row.periods.map((period) => (
                            <span key={period.period} data-taken={period.taken}>
                              {period.period_label} · {period.taken ? 'Alındı' : 'Bekliyor'}
                            </span>
                          ))}
                        </div>
                        <button type="button" onClick={() => setSelection({ kind: 'class', id: row.id, name: row.ad })}
                          aria-label={`${row.ad} yoklamasını aç`}>Yoklamayı aç <span aria-hidden>→</span></button>
                      </li>
                    ))}
                  </ul>
                )}
          </section>
          <section className={styles.panel}>
            <div className={styles.toolbar}><h2>Ders oturumları</h2></div>
            {lessonError ? <p role="alert">Ders oturumları yüklenemedi. <button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button></p>
              : lessons?.length ? <ul className={styles.rows}>{lessons.map((lesson) => {
                const name = [lesson.sinif?.name, lesson.ders?.name].filter(Boolean).join(' · ') || 'Ders';
                return <li key={lesson.id}>
                  <strong>{name}</strong>
                  <span>{lesson.start_time?.slice(0, 5)} · {lesson.status_display}</span>
                  <button type="button" disabled={['CANCELLED', 'POSTPONED', 'NO_SHOW'].includes(lesson.status)}
                    onClick={() => setSelection({ kind: 'lesson', id: lesson.id, name })}>Yoklamayı aç</button>
                </li>;
              })}</ul> : <p>{lessons ? 'Bu tarihte açılmış ders oturumu yok.' : 'Ders oturumları yükleniyor…'}</p>}
          </section>
        </>
      )}

      <section className={styles.panel}>
        <div className={styles.toolbar}>
          <h2>Öğrenci takibi</h2>
          <nav aria-label="Devamsızlık raporları" className={styles.reportLinks}>
            <Link href={followupUrl}>Günlük</Link>
            <Link href={`${followupPath}?date=${date}&range=calendar-week`}>Takvim haftası</Link>
            <Link href={`${followupPath}?date=${date}&range=month`}>Aylık</Link>
          </nav>
        </div>
        {followupError ? (
          <p className={styles.notice} data-tone="error" role="alert">Öğrenci takibi yüklenemedi. <button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button></p>
        ) : followup ? (
          <dl className={styles.followup}>
            <div><dt>Devamsızlığı olan</dt><dd>{followup.day_counts.absent}</dd></div>
            <div><dt>Geç kalan</dt><dd>{followup.day_counts.late}</dd></div>
            <div><dt>İzinli</dt><dd>{followup.day_counts.excused}</dd></div>
          </dl>
        ) : <p role="status">Öğrenci takibi yükleniyor…</p>}
      </section>
      </div>
      {selection?.kind === 'class' && (
        <section aria-label={`${selection.name} sınıf yoklaması`}>
          <ClassEditor key={selection.id} initialClassroomId={selection.id} initialDate={date} onExit={closeEditor} />
        </section>
      )}
      {selection?.kind === 'lesson' && (
        <LessonAttendanceEditor key={selection.id} id={selection.id} name={selection.name} onExit={closeEditor} />
      )}
      {selection?.kind === 'library' && (
        <section className={styles.panel} aria-label={`${selection.room.ad} kütüphane yoklaması`}>
          <div className={styles.toolbar}>
            <h2>{selection.room.ad}</h2>
            <button type="button" onClick={closeEditor}>Oturum listesine dön</button>
          </div>
          <KutuphanePathProvider basePath={portal === 'coach' ? COACH_KUTUPHANE_BASE : ADMIN_KUTUPHANE_BASE}>
            <LibraryEditor key={selection.room.id} initialDate={date} libraryId={selection.room.id}
              libraryName={selection.room.ad} librarySubeId={selection.room.sube_id}
              librarySubeAdi={selection.room.sube_adi} />
          </KutuphanePathProvider>
        </section>
      )}
    </div>
  );
}
