'use client';

import { useEffect, useState } from 'react';
import { Bell, BookOpen, Check, ChevronRight, MailCheck, Search } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { fetchLibraries, type Library } from '@/lib/kutuphane-api';
import styles from './Yoklama.module.css';
import ac from './attendance-center.module.css';

export default function LibraryAttendancePanel({ date, onOpen }: { date: string; onOpen: (room: Library) => void }) {
  const [libraries, setLibraries] = useState<Library[] | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [onlyNotifyPending, setOnlyNotifyPending] = useState(false);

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
  const notifyPendingRooms = libraries?.filter((room) => (room.attendance_summary?.notify_pending ?? 0) > 0).length ?? 0;
  const rows = libraries?.filter((room) => {
    if (onlyNotifyPending && (room.attendance_summary?.notify_pending ?? 0) <= 0) return false;
    return `${room.ad} ${room.kod}`.toLocaleLowerCase('tr').includes(q);
  });
  const totalSessions = libraries?.every((room) => room.attendance_summary)
    ? libraries.reduce((total, room) => total + (room.attendance_summary?.open ?? 0) + (room.attendance_summary?.closed ?? 0), 0)
    : null;

  return (
    <section className={`${styles.panel} ${styles.stack}`} aria-label="Kütüphane salonları">
      <div className={ac.libPanelHead}>
        <div>
          <h2>Kütüphane salonları</h2>
          {libraries && (
            <p className={ac.libPanelSub}>
              {libraries.length} aktif salon
              {totalSessions !== null && <> · {totalSessions} oturum</>}
            </p>
          )}
        </div>
        <div className={ac.libHeadActions}>
          {notifyPendingRooms > 0 && (
            <button
              type="button"
              className={ac.notifyFilterChip}
              aria-pressed={onlyNotifyPending}
              onClick={() => setOnlyNotifyPending((prev) => !prev)}
            >
              <Bell size={12} aria-hidden />
              <span>Mesaj bekleyen: {notifyPendingRooms}</span>
            </button>
          )}
          <label className={ac.searchBox}>
            <Search size={15} aria-hidden />
            <input aria-label="Salon ara" placeholder="Salon ara" type="search" value={search}
              onChange={(event) => setSearch(event.target.value)} />
          </label>
        </div>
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
        <div className={ac.cardGrid}>
          {rows.map((room) => {
            const summary = room.attendance_summary;
            const total = (summary?.open ?? 0) + (summary?.closed ?? 0);
            const periodLabels = summary?.period_labels ?? [];
            const cardState = total > 0 ? 'library-done' : 'library';
            return (
              <button
                key={room.id}
                type="button"
                className={ac.entityCard}
                data-state={cardState}
                onClick={() => onOpen(room)}
                aria-label={`${room.ad} kütüphane yoklamasını aç`}
              >
                <div className={ac.entityTop}>
                  <span className={ac.monogram} aria-hidden>
                    <BookOpen size={17} />
                  </span>
                  <div className={ac.entityMeta}>
                    <strong>{room.ad}</strong>
                    <small>{room.kod || 'Çalışma salonu'}</small>
                  </div>
                  <span className={ac.statusChip} data-state={total > 0 ? 'library-done' : undefined}>
                    {total > 0 ? <><Check size={12} aria-hidden /> Alındı</> : 'Bekliyor'}
                  </span>
                  <ChevronRight size={15} className={ac.libChevron} style={{ color: 'var(--ac-mute)', flexShrink: 0 }} aria-hidden />
                </div>
                <div className={ac.entityFoot}>
                  {periodLabels.length > 0 ? (
                    <div className={ac.periodRow}>
                      {periodLabels.map((label) => (
                        <span key={label} className={ac.pPill} data-taken="true">
                          <Check size={11} aria-hidden /> {label}
                        </span>
                      ))}
                    </div>
                  ) : !summary ? (
                    <span className={ac.mutedCaption}>Oturum bilgisi alınamadı</span>
                  ) : total > 0 ? (
                    <span className={ac.pPill} data-taken="true">{total} oturum</span>
                  ) : (
                    <span className={ac.mutedCaption}>Bugün henüz oturum açılmadı</span>
                  )}
                  {summary && (summary.notify_eligible ?? 0) > 0 && (
                    <div className={ac.msgRow} style={{ width: '100%' }}>
                      {(summary.notify_pending ?? 0) > 0 ? (
                        <span className={ac.msgBadge} data-tone="pending">
                          <Bell size={11} aria-hidden />{' '}
                          {(summary.notify_sent ?? 0) > 0
                            ? `${summary.notify_sent}/${summary.notify_eligible} · ${summary.notify_pending} bekliyor`
                            : `${summary.notify_pending} mesaj bekliyor`}
                        </span>
                      ) : (
                        <span className={ac.msgBadge} data-tone="sent">
                          <MailCheck size={11} aria-hidden /> {summary.notify_sent} mesaj gönderildi
                        </span>
                      )}
                    </div>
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
