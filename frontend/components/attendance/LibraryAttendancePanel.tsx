'use client';

import { useEffect, useState } from 'react';
import { BookOpen, Search } from 'lucide-react';
import { fetchLibraries, type Library } from '@/lib/kutuphane-api';
import styles from './AttendanceCenter.module.css';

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

  const rows = libraries?.filter((room) =>
    `${room.ad} ${room.kod}`.toLocaleLowerCase('tr').includes(search.trim().toLocaleLowerCase('tr')),
  );
  const counts = libraries?.every((room) => room.attendance_summary) ? libraries.reduce((total, room) => ({
    open: total.open + (room.attendance_summary?.open ?? 0),
    closed: total.closed + (room.attendance_summary?.closed ?? 0),
  }), { open: 0, closed: 0 }) : null;

  return (
    <section className={styles.panel}>
      <div className={styles.toolbar}>
        <h2>Kütüphane salonları</h2>
        <label><Search size={16} aria-hidden /><input aria-label="Salon ara" placeholder="Salon ara"
          type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
      </div>
      {error ? (
        <p role="alert" className={styles.notice} data-tone="error">
          Kütüphane yoklamaları yüklenemedi.
          <button type="button" onClick={() => setAttempt((value) => value + 1)}>Tekrar dene</button>
        </p>
      ) : !rows ? <p role="status">Kütüphane yoklamaları yükleniyor…</p> : (
        <>
          <div className={styles.librarySummary}>
            <span><BookOpen size={16} aria-hidden /> {libraries?.length} aktif salon</span>
            {counts && <span>{counts.open} açık oturum</span>}
            {counts && <span>{counts.closed} kapatılmış oturum</span>}
          </div>
          {rows.length === 0 ? <p>Bu filtreye uygun salon bulunamadı.</p> : (
            <ul className={styles.rows}>
              {rows.map((room) => {
                const summary = room.attendance_summary;
                const open = summary?.open ?? 0;
                const closed = summary?.closed ?? 0;
                return (
                  <li key={room.id}>
                    <div><strong>{room.ad}</strong><small>{room.kod}</small></div>
                    <div className={styles.periods}>
                      {!summary && <small>Oturum bilgisi alınamadı</small>}
                      {summary && !open && !closed && <small>Açılmış oturum yok</small>}
                      {open > 0 && <span>{open} açık</span>}
                      {closed > 0 && <span data-taken="true">{closed} kapatıldı</span>}
                    </div>
                    <button type="button" onClick={() => onOpen(room)}
                      aria-label={`${room.ad} kütüphane yoklamasını aç`}>Yoklamayı aç <span aria-hidden>→</span></button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
