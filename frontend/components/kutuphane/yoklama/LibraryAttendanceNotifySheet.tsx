'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bell, ChevronDown, ChevronUp, MessageSquare, RotateCw, Send, X } from 'lucide-react';
import {
  previewAttendanceNotify,
  sendAttendanceNotify,
  type AttendanceNotifyEventType,
  type AttendanceNotifyRecipientPreview,
  type AttendanceNotifyStatusResponse,
} from '@/lib/kutuphane-api';
import { trapFocus, useEscape } from '@/components/attendance/AttendanceNotifySheet';
import styles from '@/components/attendance/Yoklama.module.css';

const EVENT_TABS: Array<{ key: AttendanceNotifyEventType; label: string }> = [
  { key: 'ABSENT', label: 'Gelmedi' },
  { key: 'LATE', label: 'Geç kalma' },
  { key: 'EXIT', label: 'Çıkış' },
];

function recipKey(row: AttendanceNotifyRecipientPreview) {
  return `${row.ogrenci_id}:${row.veli_id}`;
}

function renderWaPreview(text: string): ReactNode[] {
  return text.split('\n').map((line, lineIdx) => {
    const nodes: ReactNode[] = [];
    const regex = /\*\*([^*]+?)\*\*|\*([^*]+?)\*/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(line)) !== null) {
      if (match.index > last) nodes.push(line.slice(last, match.index));
      const inner = match[1] !== undefined ? match[1] : match[2];
      const lead = /^\s+/.exec(inner)?.[0] || '';
      const trail = /\s+$/.exec(inner)?.[0] || '';
      const trimmed = inner.trim();
      if (lead) nodes.push(lead);
      if (trimmed) {
        nodes.push(
          match[1] !== undefined
            ? <strong key={`${lineIdx}-b-${match.index}`}>{trimmed}</strong>
            : <em key={`${lineIdx}-i-${match.index}`}>{trimmed}</em>,
        );
      }
      if (trail) nodes.push(trail);
      last = match.index + match[0].length;
    }
    if (last < line.length) nodes.push(line.slice(last));
    return (
      <span key={`ln-${lineIdx}`} className={styles.waLine}>
        {nodes.length ? nodes : '\u00A0'}
      </span>
    );
  });
}

function statusTone(status?: string): string {
  if (!status) return '';
  if (status === 'Okundu') return 'read';
  if (status.includes('Okunmadı')) return 'unread';
  if (status === 'Başarısız') return 'failed';
  return 'queued';
}

export default function LibraryAttendanceNotifySheet({
  libraryId,
  sessionId,
  title,
  initialEvent,
  initialOgrenciIds,
  notifyStatus,
  onClose,
  onSent,
}: {
  libraryId: string;
  sessionId: string;
  title: string;
  initialEvent?: AttendanceNotifyEventType;
  initialOgrenciIds?: number[];
  notifyStatus: AttendanceNotifyStatusResponse | null;
  onClose: () => void;
  onSent: (sent: number, errors?: string[]) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const pickInitialTab = (): AttendanceNotifyEventType => {
    if (initialEvent) return initialEvent;
    for (const tab of EVENT_TABS) {
      if ((notifyStatus?.summary?.[tab.key]?.pending ?? 0) > 0) return tab.key;
    }
    for (const tab of EVENT_TABS) {
      if ((notifyStatus?.summary?.[tab.key]?.eligible ?? 0) > 0) return tab.key;
    }
    return 'ABSENT';
  };

  const [eventType, setEventType] = useState<AttendanceNotifyEventType>(pickInitialTab);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [resendingKey, setResendingKey] = useState('');
  const [error, setError] = useState('');
  const [recipients, setRecipients] = useState<AttendanceNotifyRecipientPreview[]>([]);
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(new Set());
  const [expandedSkipped, setExpandedSkipped] = useState<Set<string>>(new Set());
  const filterKey = initialEvent === eventType ? (initialOgrenciIds || []).join(',') : '';
  useEscape(onClose);

  useEffect(() => {
    const previous = document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);

  const loadPreview = async () => {
    setLoading(true);
    setError('');
    try {
      const ids = filterKey
        ? filterKey.split(',').map((id) => Number(id)).filter((id) => id > 0)
        : undefined;
      const res = await previewAttendanceNotify(libraryId, sessionId, eventType, ids);
      if (!res.success || !res.data) {
        setRecipients([]);
        setError((res as { error?: string }).error || 'Önizleme yüklenemedi');
        return;
      }
      setRecipients(res.data.recipients || []);
      setExcludedKeys(new Set());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi');
      setRecipients([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryId, sessionId, eventType, filterKey]);

  const pending = useMemo(
    () => recipients.filter((row) => !row.skip_reason && row.veli_id),
    [recipients],
  );
  const selectedPending = useMemo(
    () => pending.filter((row) => !excludedKeys.has(recipKey(row))),
    [excludedKeys, pending],
  );
  const skipped = useMemo(
    () => recipients.filter((row) => row.skip_reason || !row.veli_id),
    [recipients],
  );
  const listed = [...pending, ...skipped];

  const toggleExclude = (key: string) => {
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleExpandSkipped = (key: string) => {
    setExpandedSkipped((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const sendSelected = async () => {
    if (!selectedPending.length || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await sendAttendanceNotify(libraryId, sessionId, {
        event_type: eventType,
        ogrenci_ids: filterKey ? initialOgrenciIds : undefined,
        recipient_keys: selectedPending.map(recipKey),
      });
      if (!res.success) {
        setError((res as { error?: string }).error || 'Gönderim başarısız');
        return;
      }
      const sent = res.data?.sent ?? 0;
      const errors = res.data?.errors ?? [];
      if (sent === 0) {
        setError(errors[0] || 'Mesaj gönderilemedi. WhatsApp hattını veya şablonu kontrol edin.');
        return;
      }
      onSent(sent, errors);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Gönderim başarısız');
    } finally {
      setSending(false);
    }
  };

  const resendOne = async (row: AttendanceNotifyRecipientPreview) => {
    const key = recipKey(row);
    setResendingKey(key);
    setError('');
    try {
      const res = await sendAttendanceNotify(libraryId, sessionId, {
        event_type: eventType,
        ogrenci_ids: [row.ogrenci_id],
        force_resend: true,
        recipient_keys: [key],
      });
      if (res.success && (res.data?.sent ?? 0) > 0) {
        await loadPreview();
      } else {
        setError(res.data?.errors?.[0] || (res as { error?: string }).error || 'Mesaj tekrar gönderilemedi.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Mesaj tekrar gönderilemedi.');
    } finally {
      setResendingKey('');
    }
  };

  const subtitle = loading
    ? 'Alıcılar hazırlanıyor…'
    : recipients.length
      ? `${selectedPending.length} / ${pending.length} gönderime hazır${skipped.length ? ` · ${skipped.length} atlandı` : ''}`
      : 'Bu kategoride bildirim kaydı yok';

  return (
    <>
      <button type="button" className={styles.sheetBackdrop} aria-label="Kapat" tabIndex={-1} onClick={onClose} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={styles.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={trapFocus}
      >
        <header className={styles.sheetHead}>
          <div className={styles.sheetHeadMain}>
            <span className={styles.sheetHeadIcon} aria-hidden><Bell size={18} /></span>
            <div>
              <h3>{title}</h3>
              <p>{subtitle}</p>
            </div>
          </div>
          <button type="button" className={styles.sheetCloseBtn} onClick={onClose} aria-label="Bildirim penceresini kapat">
            <X size={17} aria-hidden />
          </button>
        </header>

        <div className={styles.sheetBody}>
          <div className={styles.sheetModeBar}>
            <div className={styles.edPeriods} role="tablist" aria-label="Bildirim türü">
              {EVENT_TABS.map((tab) => {
                const pendingN = notifyStatus?.summary?.[tab.key]?.pending ?? 0;
                const sentN = notifyStatus?.summary?.[tab.key]?.sent ?? 0;
                const count = pendingN > 0 ? pendingN : sentN;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    className={styles.edPeriod}
                    aria-selected={eventType === tab.key}
                    onClick={() => setEventType(tab.key)}
                  >
                    {tab.label}{count > 0 ? ` (${count})` : ''}
                  </button>
                );
              })}
            </div>
          </div>

          <section aria-label="Veli bildirimi alıcıları" className={styles.stack}>
            {error && <p role="alert" className={styles.errorText}>{error}</p>}
            {loading && <p className={styles.sub}>Önizleme yükleniyor…</p>}
            {!loading && (
              <div className={styles.recip}>
                {listed.map((row, index) => {
                  const key = recipKey(row);
                  const isSkipped = Boolean(row.skip_reason || !row.veli_id);
                  const isAlreadySent = Boolean(row.skip_reason?.startsWith('Daha önce gönderildi'));
                  const isExcluded = !isSkipped && excludedKeys.has(key);
                  const showBody = !isSkipped || expandedSkipped.has(key);
                  const name = row.ogrenci_ad.replace(/\s+/g, ' ').trim();
                  const parent = (row.veli_ad || '').replace(/\s+/g, ' ').trim();
                  const tone = statusTone(row.delivery_status);
                  return (
                    <article
                      key={`${key}-${index}`}
                      className={styles.recipCard}
                      data-skip={isSkipped || undefined}
                      data-excluded={isExcluded || undefined}
                    >
                      <header className={styles.recipCardHead}>
                        <div className={styles.recipCardLeft}>
                          {!isSkipped && (
                            <input
                              type="checkbox"
                              className={styles.recipCheck}
                              checked={!isExcluded}
                              aria-label={`${name} bildirimini dahil et`}
                              onChange={() => toggleExclude(key)}
                            />
                          )}
                          <div className={styles.recipCardWho}>
                            <strong>{name} · {parent || 'Veli'}</strong>
                            <small>{row.telefon || 'Telefon kayıtlı değil'}</small>
                          </div>
                        </div>
                        <div className={styles.recipBadges}>
                          {row.delivery_status && (
                            <span
                              className={styles.deliveryBadge}
                              data-tone={tone}
                              data-status={row.delivery_status}
                            >
                              {row.delivery_status}
                            </span>
                          )}
                          <span className={styles.recipBadge} data-skip={isSkipped || isExcluded || undefined}>
                            {isSkipped ? (row.skip_reason || 'Atlandı') : isExcluded ? 'Hariç tutuldu' : 'Gönderilecek'}
                          </span>
                        </div>
                      </header>
                      {isSkipped && (
                        <div className={styles.recipSkipActions}>
                          {row.body && (
                            <button type="button" className={styles.recipLinkBtn} onClick={() => toggleExpandSkipped(key)}>
                              {showBody ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
                              {showBody ? 'Mesajı gizle' : 'Mesajı göster'}
                            </button>
                          )}
                          {isAlreadySent && (
                            <button
                              type="button"
                              className={styles.resendBtn}
                              disabled={Boolean(resendingKey) || sending}
                              onClick={() => void resendOne(row)}
                            >
                              <RotateCw size={12} aria-hidden />
                              {resendingKey === key ? 'Gönderiliyor…' : 'Tekrar gönder'}
                            </button>
                          )}
                        </div>
                      )}
                      {row.body && showBody && (
                        <div className={styles.waBubble}>
                          <MessageSquare size={12} className={styles.waBubbleIcon} aria-hidden />
                          <div className={styles.waBubbleText}>{renderWaPreview(row.body)}</div>
                        </div>
                      )}
                    </article>
                  );
                })}
                {!recipients.length && !error && (
                  <p className={styles.sub}>Bu kategoride bildirilecek öğrenci kaydı yok.</p>
                )}
              </div>
            )}
          </section>
        </div>

        <footer className={styles.sheetFoot}>
          <button type="button" className={styles.btn} onClick={onClose}>Kapat</button>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={!selectedPending.length || sending || loading}
            onClick={() => void sendSelected()}
          >
            <Send size={14} aria-hidden />
            {sending ? 'Gönderiliyor…' : `Gönder (${selectedPending.length})`}
          </button>
        </footer>
      </div>
    </>
  );
}
