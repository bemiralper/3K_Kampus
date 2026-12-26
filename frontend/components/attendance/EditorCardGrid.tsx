'use client';

import { MessageSquareText } from 'lucide-react';
import type { AttendanceRosterRow, LiveLessonInfo } from '@/lib/academic-api';
import { STATUS_LABEL, initials } from './attendance-utils';
import styles from './Yoklama.module.css';

export function cleanStudentName(name: string) {
  return name.replace(/\s+/g, ' ').trim();
}

export function liveLessonLine(info?: LiveLessonInfo | null) {
  if (!info?.derste) return '';
  return [info.ders_turu_label, info.ders_adi, info.saat].filter(Boolean).join(' · ');
}

export default function EditorCardGrid({
  rows,
  activeId,
  invalidIds,
  isChangedRow,
  onSelect,
}: {
  rows: AttendanceRosterRow[];
  activeId: number | null;
  invalidIds: Set<number>;
  isChangedRow: (row: AttendanceRosterRow) => boolean;
  onSelect: (studentId: number) => void;
}) {
  return (
    <div className={styles.ckGrid}>
      {rows.map((row) => {
        const selected = activeId === row.student_id;
        const changedRow = isChangedRow(row);
        const invalid = invalidIds.has(row.student_id);
        const live = liveLessonLine(row.canli_ders);
        const name = cleanStudentName(row.student_name);
        return (
          <button
            key={row.student_id}
            id={`yk-card-${row.student_id}`}
            type="button"
            className={styles.ckCard}
            data-status={row.status}
            data-selected={selected || undefined}
            data-invalid={invalid || undefined}
            onClick={() => onSelect(row.student_id)}
          >
            <div className={styles.ckCardTop}>
              <span className={styles.ckAvatar}>
                {row.profil_foto ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src={row.profil_foto} alt="" />
                ) : initials(name)}
              </span>
              <span className={styles.ckStatusBadge} data-status={row.status}>
                {STATUS_LABEL[row.status]}
                {row.status === 'LATE' && row.late_time ? ` · ${row.late_time}` : ''}
              </span>
            </div>
            <strong className={styles.ckCardName}>{name}</strong>
            <div className={styles.ckCardMeta}>
              {row.exit_time && <span className={styles.ckMiniTag}>Çıkış {row.exit_time}</span>}
              {row.izinli_mi && <span className={`${styles.ckMiniTag} ${styles.tagIzin}`}>İzinli</span>}
              {live && <span className={`${styles.ckMiniTag} ${styles.tagLive}`}>Derste</span>}
              {row.note && <span className={styles.ckMiniTag}><MessageSquareText size={11} aria-hidden /> Not</span>}
              {changedRow && <span className={`${styles.ckMiniTag} ${styles.tagChanged}`}>Değişti</span>}
              {!row.exit_time && !row.izinli_mi && !live && !row.note && !changedRow && (
                <span className={styles.ckMutedMeta}>{row.veli_ad || 'Kayıt hazır'}</span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}
