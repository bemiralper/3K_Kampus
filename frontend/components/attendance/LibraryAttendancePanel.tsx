'use client';

import { useEffect, useState } from 'react';
import { BookOpen, Check, ChevronRight, Search } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { fetchLibraries, type Library } from '@/lib/kutuphane-api';
import styles from './Yoklama.module.css';

export default function LibraryAttendancePanel({ date, onOpen }: { date: string; onOpen: (room: Library) => void }) {
  const [libraries, setLibraries] = useState<Library[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');

  useEffect(() => {
    let current = true;
    setLibraries(null);
    setError(false);
    fetchLibraries({ attendanceDate: date }).then((response) => {
      if (!current) return;
      if (response.success && Array.isArray(response.data)) {
        const rank = (room: Library) => (/^kütüphane/i.test(room.ad.trim()) ? 0 : 1);
        setLibraries(
          response.data
            .filter((room) => room.durum === 'ACTIVE')
            .sort((a, b) => rank(a) - rank(b) || a.ad.localeCompare(b.ad, 'tr', { numeric: true })),
        );
      } else {
        setError(true);
      }
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [date, attempt]);

  const q = search.trim().toLocaleLowerCase('tr');
  const rows = libraries?.filter((room) => `${room.ad} ${room.kod}`.toLocaleLowerCase('tr').includes(q));
  const totalSessions = libraries?.every((room) => room.attendance_summary)
    ? libraries.reduce((total, room) => total + (room.attendance_summary?.open ?? 0) + (room.attendance_summary?.closed ?? 0), 0)
    : null;

  return (
    <section className={`${styles.panel} ${styles.stack}`} aria-label="Kütüphane salonları">
      <div className={styles.toolbar}>
        <div>
          <h2>Kütüphane salonları</h2>
          {libraries && (
            <p className={styles.sub}>
              {libraries.length} aktif salon
              {totalSessions !== null && <> · <span>{totalSessions} oturum</span></>}
            </p>
          )}
        </div>
        <label className={styles.search}>
          <Search size={16} aria-hidden />
          <input aria-label="Salon ara" placeholder="Salon ara" type="search" value={search}
            onChange={(event) => setSearch(event.target.value)} />
        </label>
      </div>
      {error ? (
        <div role="alert" className={styles.alert}>
          <span>Kütüphane yoklamaları yüklenemedi.</span>
          <button type="button" className={styles.btn} onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button>
        </div>
      ) : !rows ? (
        <PageLoadingCard label="Kütüphane yoklamaları yükleniyor…" />
      ) : !rows.length ? (
        <div className={styles.state}><p>Bu aramaya uygun salon bulunamadı.</p></div>
      ) : (
        <div className={styles.cards}>
          {rows.map((room) => {
            const summary = room.attendance_summary;
            const total = (summary?.open ?? 0) + (summary?.closed ?? 0);
            const periodLabels = summary?.period_labels ?? [];
            return (
              <button key={room.id} type="button" className={styles.card} data-state={total ? 'done' : 'no_lesson'}
                onClick={() => onOpen(room)} aria-label={`${room.ad} kütüphane yoklamasını aç`}>
                <div className={styles.cardHead}>
                  <span className={styles.cardIcon} data-state={total ? 'done' : 'no_lesson'} aria-hidden>
                    <BookOpen size={16} />
                  </span>
                  <div className={styles.cardMeta}><strong>{room.ad}</strong><small>{room.kod}</small></div>
                  {total > 0 && <span className={styles.stateTag} data-state="done">Alındı</span>}
                  <ChevronRight size={16} aria-hidden />
                </div>
                <div className={styles.periodPills}>
                  {!summary && <span className={styles.stateTag}>Oturum bilgisi alınamadı</span>}
                  {summary && !total && <span className={styles.stateTag}>Oturum açılmadı</span>}
                  {periodLabels.map((label) => (
                    <span key={label} className={styles.periodPill} data-taken="true">
                      <Check size={12} aria-hidden /> {label}
                    </span>
                  ))}
                  {summary && total > 0 && periodLabels.length === 0 && (
                    <span className={styles.periodPill} data-taken="true">{total} oturum</span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
