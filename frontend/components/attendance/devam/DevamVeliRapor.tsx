'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { sendAttendanceParentReport, type ParentReportRow } from '@/lib/coaching-api';
import { formatDay } from './devamUtils';
import styles from './devam.module.css';

const PREVIEW_LIMIT = 500;
const SEND_CHUNK = 5;

type Totals = { queued: number; skipped: number; failed: number; already: number };

export default function DevamVeliRapor({
  studentIds,
  start,
  end,
  onClose,
  onSent,
}: {
  studentIds: number[];
  start: string;
  end: string;
  onClose: () => void;
  onSent: (message: string) => void;
}) {
  const [includeStudent, setIncludeStudent] = useState(false);
  const [rows, setRows] = useState<ParentReportRow[] | null>(null);
  const [alreadySent, setAlreadySent] = useState(0);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Totals | null>(null);
  const [error, setError] = useState('');
  const sending = progress !== null && result === null;
  const ids = useMemo(() => studentIds.slice(0, PREVIEW_LIMIT), [studentIds]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, sending]);

  useEffect(() => {
    if (!ids.length) {
      setRows([]);
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setError('');
    sendAttendanceParentReport({ start_date: start, end_date: end, student_ids: ids, include_student: includeStudent, dry_run: true })
      .then((res) => {
        if (!current) return;
        if (!res.success || !res.data) throw new Error(res.error || 'Önizleme yüklenemedi.');
        const list = res.data.students || [];
        setRows(list);
        setAlreadySent(res.data.already_sent || 0);
        setPicked(new Set(list.filter((r) => r.recipients > 0).map((r) => r.student_id)));
      })
      .catch((err) => { if (current) setError(err instanceof Error ? err.message : 'Önizleme yüklenemedi.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [end, ids, includeStudent, start]);

  const toggle = (id: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const send = useCallback(async () => {
    const queue = (rows || []).filter((r) => picked.has(r.student_id)).map((r) => r.student_id);
    if (!queue.length) return;
    const totals: Totals = { queued: 0, skipped: 0, failed: 0, already: 0 };
    setError('');
    setProgress({ done: 0, total: queue.length });
    for (let i = 0; i < queue.length; i += SEND_CHUNK) {
      const chunk = queue.slice(i, i + SEND_CHUNK);
      try {
        const res = await sendAttendanceParentReport({
          start_date: start, end_date: end, student_ids: chunk, include_student: includeStudent, dry_run: false,
        });
        if (!res.success || !res.data) throw new Error(res.error || 'Gönderilemedi.');
        totals.queued += res.data.queued || 0;
        totals.skipped += res.data.skipped || 0;
        totals.failed += res.data.failed || 0;
        totals.already += res.data.already_sent || 0;
      } catch (err) {
        totals.failed += chunk.length;
        setError(err instanceof Error ? err.message : 'Bazı öğrencilere gönderilemedi.');
      }
      setProgress({ done: Math.min(i + SEND_CHUNK, queue.length), total: queue.length });
    }
    setResult(totals);
    onSent(`Devam raporu: ${totals.queued} mesaj kuyruğa alındı${totals.failed ? `, ${totals.failed} hatalı` : ''}.`);
  }, [end, includeStudent, onSent, picked, rows, start]);

  const range = start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`;
  const sendable = (rows || []).filter((r) => r.recipients > 0);
  const pickedCount = (rows || []).filter((r) => picked.has(r.student_id)).length;

  return (
    <div className={styles.modalBackdrop} role="presentation" onClick={() => !sending && onClose()}>
      <div
        className={`${styles.modal} ${styles.modalWide}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="devam-veli-rapor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.modalHead}>
          <h2 id="devam-veli-rapor-title">Velilere devam raporu</h2>
          <button type="button" className={styles.iconButton} onClick={onClose} aria-label="Kapat" disabled={sending}>
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className={styles.modalBody}>
          <p className={styles.hint}>
            <strong>{range}</strong> devamsızlık takvimi PDF olarak WhatsApp’tan gider. Yalnız bu aralıkta gelmeyen,
            geç gelen veya çıkış yapan öğrenciler listelenir. Aynı aralığın raporu daha önce gönderildiyse tekrar gitmez.
          </p>
          {studentIds.length > PREVIEW_LIMIT ? (
            <p className={styles.error}>Tek seferde {PREVIEW_LIMIT} öğrenci gösterilir; listeyi sınıf veya koçla daraltın.</p>
          ) : null}
          <label className={styles.toggle}>
            <input type="checkbox" checked={includeStudent} disabled={loading || sending || Boolean(result)}
              onChange={(e) => setIncludeStudent(e.target.checked)} />
            Öğrenciye de gönder
          </label>

          {loading ? <p className={styles.muted} role="status">Önizleme hazırlanıyor…</p> : null}
          {!loading && rows ? (
            <>
              <p className={styles.muted} role="status">
                {rows.length} öğrenci · {sendable.length} gönderime uygun
                {alreadySent ? ` · ${alreadySent} öğrencinin raporu daha önce gönderilmiş` : ''}
              </p>
              {rows.length ? (
                <ul className={styles.reportList} aria-label="Rapor gidecek öğrenciler">
                  {rows.map((r) => (
                    <li key={r.student_id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={picked.has(r.student_id)}
                          disabled={!r.recipients || sending || Boolean(result)}
                          onChange={() => toggle(r.student_id)}
                        />
                        <span>
                          <strong>{r.student}</strong>
                          <small>{r.absent} gün gelmedi · {r.late} gün geç</small>
                        </span>
                      </label>
                      <small className={r.blocked ? styles.blocked : undefined}>
                        {r.blocked || `${r.recipients} alıcı`}
                      </small>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={styles.muted}>Bu aralıkta rapor gidecek öğrenci yok.</p>
              )}
            </>
          ) : null}

          {progress ? (
            <p role="status">
              {result
                ? `Tamamlandı: ${result.queued} mesaj kuyruğa alındı${result.skipped ? `, ${result.skipped} atlandı` : ''}${result.already ? `, ${result.already} daha önce gönderilmiş` : ''}${result.failed ? `, ${result.failed} hatalı` : ''}.`
                : `Gönderiliyor… ${progress.done} / ${progress.total} öğrenci`}
            </p>
          ) : null}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
        </div>

        <footer className={styles.modalFoot}>
          {result ? (
            <button type="button" className={styles.primary} onClick={onClose}>Kapat</button>
          ) : (
            <>
              <button type="button" className={styles.secondary} onClick={onClose} disabled={sending}>Vazgeç</button>
              <button type="button" className={styles.primary} onClick={() => void send()} disabled={loading || sending || !pickedCount}>
                {sending ? 'Gönderiliyor…' : `${pickedCount} öğrencinin velisine gönder`}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
