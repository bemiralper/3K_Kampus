'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import {
  periodAttendanceNotificationPlan,
  previewClassAttendanceNotify,
  sendClassAttendanceNotify,
  type ClassAttendanceNotifyRecipient,
  type PeriodAttendanceNotificationPlan,
} from '@/lib/academic-api';
import styles from './Yoklama.module.css';

export function useEscape(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

export function trapFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return;
  const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]',
  ));
  const first = controls[0];
  const last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first && last) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last && first) {
    event.preventDefault();
    first.focus();
  }
}

export default function AttendanceNotifySheet({
  sourceId,
  title,
  onClose,
  onSent,
}: {
  sourceId: number;
  title: string;
  onClose: () => void;
  onSent: (sent: number) => void;
}) {
  const closeButton = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [sendVeli, setSendVeli] = useState(true);
  const [sendOgrenci, setSendOgrenci] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [oturumAd, setOturumAd] = useState('');
  const [recipients, setRecipients] = useState<ClassAttendanceNotifyRecipient[]>([]);
  const [plan, setPlan] = useState<PeriodAttendanceNotificationPlan | null>(null);
  const [scheduledFor, setScheduledFor] = useState('');
  const [planBusy, setPlanBusy] = useState(true);
  const [planError, setPlanError] = useState('');
  useEscape(onClose);

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);

  useEffect(() => {
    let active = true;
    setPlanBusy(true);
    setPlanError('');
    periodAttendanceNotificationPlan(sourceId).then((value) => {
      if (active) setPlan(value);
    }).catch(() => {
      if (active) setPlanError('Gönderim planı yüklenemedi. Pencereyi yeniden açıp deneyin.');
    }).finally(() => {
      if (active) setPlanBusy(false);
    });
    return () => { active = false; };
  }, [sourceId]);

  const types = useMemo(() => {
    const value: Array<'VELI' | 'OGRENCI'> = [];
    if (sendVeli) value.push('VELI');
    if (sendOgrenci) value.push('OGRENCI');
    return value;
  }, [sendOgrenci, sendVeli]);

  useEffect(() => {
    if (!types.length) {
      setRecipients([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    previewClassAttendanceNotify({ source_type: 'PERIOD', source_id: sourceId, recipient_types: types })
      .then((res) => {
        if (cancelled) return;
        setOturumAd(res.oturum_ad || '');
        setRecipients(res.recipients || []);
      })
      .catch((reason) => {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi');
        setRecipients([]);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [sourceId, types]);

  async function updatePlan(action: { scheduledFor: string } | 'cancel') {
    setPlanBusy(true);
    setPlanError('');
    try {
      setPlan(await periodAttendanceNotificationPlan(sourceId, action));
      setScheduledFor('');
    } catch (reason) {
      setPlanError(reason instanceof Error ? reason.message : 'Gönderim planı güncellenemedi.');
    } finally {
      setPlanBusy(false);
    }
  }

  const pending = recipients.filter((row) => !row.skip_reason && row.recipient_id);
  const listed = [...pending, ...recipients.filter((row) => row.skip_reason || !row.recipient_id)];

  async function send() {
    if (!types.length || !pending.length) return;
    setSending(true);
    setError('');
    try {
      const res = await sendClassAttendanceNotify({ source_type: 'PERIOD', source_id: sourceId, recipient_types: types });
      onSent(res.sent);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Gönderim başarısız');
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label="Kapat" tabIndex={-1} onClick={onClose} />
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={title}
        onKeyDown={trapFocus}>
        <header className={styles.sheetHead}>
          <div>
            <h3>{title}</h3>
            {oturumAd && <p>{oturumAd}</p>}
          </div>
          <button ref={closeButton} type="button" className={styles.iconBtn} onClick={onClose}
            aria-label="Bildirim penceresini kapat"><X size={18} aria-hidden /></button>
        </header>
        <div className={styles.sheetBody}>
          <div className={styles.tabs} role="tablist" aria-label="Gönderim seçeneği">
            <button type="button" role="tab" className={styles.tab} aria-selected={mode === 'now'}
              onClick={() => setMode('now')}>Şimdi gönder</button>
            <button type="button" role="tab" className={styles.tab} aria-selected={mode === 'schedule'}
              onClick={() => setMode('schedule')}>Planla</button>
          </div>
          {mode === 'now' ? (
            <section aria-label="Anında gönderim" className={styles.stack}>
              <div className={styles.checks}>
                <label><input type="checkbox" checked={sendVeli} onChange={(e) => setSendVeli(e.target.checked)} /> Veli</label>
                <label><input type="checkbox" checked={sendOgrenci} onChange={(e) => setSendOgrenci(e.target.checked)} /> Öğrenci</label>
              </div>
              {error && <p role="alert" className={styles.errorText}>{error}</p>}
              {loading && <p className={styles.sub}>Önizleme yükleniyor…</p>}
              <div className={styles.recip}>
                {listed.map((row, index) => (
                  <div key={`${row.recipient_type}-${row.recipient_id}-${index}`} className={styles.recipItem}
                    data-skip={Boolean(row.skip_reason || !row.recipient_id)}>
                    <strong>{row.ogrenci_ad} · {row.recipient_type === 'VELI' ? 'Veli' : 'Öğrenci'}</strong>
                    <small>{row.telefon || 'Telefon yok'}{row.skip_reason ? ` · ${row.skip_reason}` : ''}</small>
                    {row.body && <p>{row.body}</p>}
                  </div>
                ))}
                {!loading && types.length > 0 && recipients.length === 0 && (
                  <p className={styles.sub}>Bildirim gidecek gelmedi veya geç kaydı yok.</p>
                )}
                {!types.length && <p className={styles.sub}>En az bir alıcı türü seçin.</p>}
              </div>
            </section>
          ) : (
            <fieldset className={styles.planBox}>
              <legend>Veli devamsızlık mesajını planla</legend>
              <p className={styles.sub}>Plan, uygun velilere yalnızca devamsızlık mesajı gönderir.</p>
              {plan && (
                <p role="status" className={styles.planStatus}>
                  {new Date(plan.scheduled_for).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}
                  {' · '}{plan.finished
                    ? `${plan.queued} kuyruğa alındı, ${plan.skipped} atlandı`
                    : `${plan.recipient_count} veli için planlandı`}
                </p>
              )}
              {plan?.errors.map((message) => <p key={message} className={styles.errorText}>{message}</p>)}
              {planError && <p role="alert" className={styles.errorText}>{planError}</p>}
              <label className={styles.field}>
                Tarih ve saat (İstanbul)
                <input type="datetime-local" value={scheduledFor} onChange={(event) => setScheduledFor(event.target.value)} />
              </label>
              <div className={styles.filters}>
                <button type="button" className={styles.btnPrimary} disabled={!scheduledFor || planBusy || sending}
                  onClick={() => void updatePlan({ scheduledFor })}>
                  {plan && !plan.finished ? 'Planı güncelle' : 'Gönderimi planla'}
                </button>
                {plan && !plan.finished && (
                  <button type="button" className={styles.btn} disabled={planBusy || sending}
                    onClick={() => void updatePlan('cancel')}>Planı iptal et</button>
                )}
              </div>
            </fieldset>
          )}
        </div>
        {mode === 'now' && (
          <footer className={styles.sheetFoot}>
            <button type="button" className={styles.btn} onClick={onClose}>Kapat</button>
            <button type="button" className={styles.btnPrimary} disabled={!pending.length || sending || planBusy}
              onClick={() => void send()}>
              {sending ? 'Gönderiliyor…' : `Gönder (${pending.length})`}
            </button>
          </footer>
        )}
      </div>
    </>
  );
}
