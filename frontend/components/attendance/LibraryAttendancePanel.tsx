'use client';

import { useEffect, useState } from 'react';
import { BookOpen, ChevronRight, Search } from 'lucide-react';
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
        setLibraries(response.data.filter((room) => room.durum === 'ACTIVE'));
      } else {
        setError(true);
      }
    }).catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [date, attempt]);

  const q = search.trim().toLocaleLowerCase('tr');
  const rows = libraries?.filter((room) => `${room.ad} ${room.kod}`.toLocaleLowerCase('tr').includes(q));
  const counts = libraries?.every((room) => room.attendance_summary) ? libraries.reduce((total, room) => ({
    open: total.open + (room.attendance_summary?.open ?? 0),
    closed: total.closed + (room.attendance_summary?.closed ?? 0),
  }), { open: 0, closed: 0 }) : null;

  return (
    <section className={`${styles.panel} ${styles.stack}`} aria-label="Kütüphane salonları">
      <div className={styles.toolbar}>
        <div>
          <h2>Kütüphane salonları</h2>
          {libraries && (
            <p className={styles.sub}>
              {libraries.length} aktif salon
              {counts && <> · <span>{counts.open} açık oturum</span> · <span>{counts.closed} kapatılmış oturum</span></>}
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
        <div className={styles.state} role="status">Kütüphane yoklamaları yükleniyor…</div>
      ) : !rows.length ? (
        <div className={styles.state}><p>Bu aramaya uygun salon bulunamadı.</p></div>
      ) : (
        <div className={styles.cards}>
          {rows.map((room) => {
            const summary = room.attendance_summary;
            const open = summary?.open ?? 0;
            const closed = summary?.closed ?? 0;
            return (
              <button key={room.id} type="button" className={styles.card} data-state={open ? 'partial' : closed ? 'done' : 'no_lesson'}
                onClick={() => onOpen(room)} aria-label={`${room.ad} kütüphane yoklamasını aç`}>
                <div className={styles.cardHead}>
                  <div><strong>{room.ad}</strong><small>{room.kod}</small></div>
                  <BookOpen size={18} aria-hidden />
                </div>
                <div className={styles.periodPills}>
                  {!summary && <span className={styles.stateTag}>Oturum bilgisi alınamadı</span>}
                  {summary && !open && !closed && <span className={styles.stateTag}>Açılmış oturum yok</span>}
                  {open > 0 && <span className={styles.periodPill}>{open} açık</span>}
                  {closed > 0 && <span className={styles.periodPill} data-taken="true">{closed} kapatıldı</span>}
                </div>
                <span className={styles.cardLink} aria-hidden>Yoklamayı aç <ChevronRight size={16} /></span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
