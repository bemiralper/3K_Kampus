'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bell, Check, ChevronDown, ChevronUp, Loader2, MessageSquare, RotateCw, Send, X } from 'lucide-react';
import {
  previewAttendanceNotify,
  sendAttendanceNotify,
  type AttendanceNotifyEventType,
  type AttendanceNotifyRecipientPreview,
  type AttendanceNotifyStatusResponse,
} from '@/lib/kutuphane-api';
import { trapFocus, useEscape } from '@/components/attendance/AttendanceNotifySheet';
import s from '@/components/attendance/notify-sheet.module.css';

const EVENT_TABS: Array<{ key: AttendanceNotifyEventType; label: string }> = [
  { key: 'ABSENT', label: 'Gelmedi' },
  { key: 'LATE', label: 'Geç kalma' },
  { key: 'EXIT', label: 'Çıkış' },
];

function recipKey(row: AttendanceNotifyRecipientPreview) {
  return `${row.ogrenci_id}:${row.veli_id}`;
}

function initials(name: string) {
  const parts = name.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 1).toLocaleUpperCase('tr-TR');
  return (parts[0][0] + parts[parts.length - 1][0]).toLocaleUpperCase('tr-TR');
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
      <span key={`ln-${lineIdx}`} className={s.waLine}>
        {nodes.length ? nodes : '\u00A0'}
      </span>
    );
  });
}

function deliveryTone(status?: string): 'brand' | 'warn' | 'danger' | 'muted' | undefined {
  if (!status) return undefined;
  if (status === 'Okundu' || status === 'İletildi') return undefined;
  if (status.includes('Okunmadı')) return 'warn';
  if (status === 'Başarısız') return 'danger';
  return 'brand';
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
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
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
      const rows = res.data.recipients || [];
      setRecipients(rows);
      setExcludedKeys(new Set());
      const firstReady = rows.find((row) => !row.skip_reason && row.veli_id && row.body);
      setExpandedKeys(firstReady ? new Set([recipKey(firstReady)]) : new Set());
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
  const allSelected = pending.length > 0 && selectedPending.length === pending.length;

  const toggleExclude = (key: string) => {
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setExcludedKeys(new Set(pending.map(recipKey)));
    } else {
      setExcludedKeys(new Set());
    }
  };

  const togglePreview = (key: string) => {
    setExpandedKeys((prev) => {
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
    : pending.length
      ? `${selectedPending.length} / ${pending.length} alıcı seçili${skipped.length ? ` · ${skipped.length} atlandı` : ''}`
      : skipped.length
        ? `${skipped.length} kayıt atlandı`
        : 'Gönderilecek alıcı yok';

  const renderRow = (row: AttendanceNotifyRecipientPreview, index: number, isSkipped: boolean) => {
    const key = recipKey(row);
    const isAlreadySent = Boolean(row.skip_reason?.startsWith('Daha önce gönderildi'));
    const isExcluded = !isSkipped && excludedKeys.has(key);
    const isOpen = expandedKeys.has(key);
    const name = row.ogrenci_ad.replace(/\s+/g, ' ').trim();
    const parent = (row.veli_ad || '').replace(/\s+/g, ' ').trim();
    const tone = deliveryTone(row.delivery_status);

    return (
      <article
        key={`${key}-${index}`}
        className={s.rowCard}
        data-selected={(!isSkipped && !isExcluded) || undefined}
        data-skip={isSkipped || undefined}
        data-excluded={isExcluded || undefined}
      >
        <div className={s.rowMain}>
          {!isSkipped && (
            <button
              type="button"
              className={s.checkBtn}
              aria-pressed={!isExcluded}
              aria-label={`${name} bildirimini ${isExcluded ? 'dahil et' : 'hariç tut'}`}
              onClick={() => toggleExclude(key)}
            >
              <Check size={13} strokeWidth={3} aria-hidden />
            </button>
          )}
          <span className={s.avatar} aria-hidden>{initials(name)}</span>
          <div className={s.who}>
            <strong>{name}</strong>
            <span className={s.whoMeta}>
              <span>{parent || 'Veli'}</span>
              {row.telefon && <><span>·</span><span>{row.telefon}</span></>}
            </span>
          </div>
          <div className={s.rowRight}>
            {row.delivery_status ? (
              <span className={s.statusPill} data-tone={tone}>{row.delivery_status}</span>
            ) : !isSkipped ? (
              <span className={s.statusPill} data-tone={isExcluded ? 'muted' : undefined}>
                {isExcluded ? 'Hariç' : 'Hazır'}
              </span>
            ) : null}
            {row.body && (
              <button
                type="button"
                className={s.previewToggle}
                aria-expanded={isOpen}
                aria-label={`${name} mesaj önizlemesini ${isOpen ? 'gizle' : 'göster'}`}
                title={isOpen ? 'Önizlemeyi gizle' : 'Mesajı önizle'}
                onClick={() => togglePreview(key)}
              >
                {isOpen ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
              </button>
            )}
          </div>
        </div>

        {isSkipped && (
          <div className={s.skipFoot}>
            <span className={s.skipReason}>{row.skip_reason || 'Atlandı'}</span>
            {isAlreadySent && (
              <button
                type="button"
                className={s.resendBtn}
                disabled={Boolean(resendingKey) || sending}
                onClick={() => void resendOne(row)}
              >
                <RotateCw size={11} aria-hidden />
                {resendingKey === key ? 'Gönderiliyor…' : 'Tekrar gönder'}
              </button>
            )}
          </div>
        )}

        {row.body && isOpen && (
          <div className={s.previewWrap}>
            <div className={s.bubble}>
              <div className={s.bubbleHead}>
                <MessageSquare size={11} aria-hidden />
                <span>WhatsApp önizleme</span>
              </div>
              <div className={s.bubbleText}>{renderWaPreview(row.body)}</div>
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <>
      <button type="button" className={s.backdrop} aria-label="Kapat" tabIndex={-1} onClick={onClose} />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={s.sheet}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={trapFocus}
      >
        <div className={s.grab} aria-hidden><i /></div>

        <header className={s.head}>
          <div className={s.headMain}>
            <span className={s.headIcon} aria-hidden><Bell size={18} /></span>
            <div className={s.headText}>
              <h3 className={s.headTitle}>{title}</h3>
              <p className={s.headSub}>{subtitle}</p>
            </div>
          </div>
          <button type="button" className={s.closeBtn} onClick={onClose} aria-label="Bildirim penceresini kapat">
            <X size={16} aria-hidden />
          </button>
        </header>

        <div className={s.controls}>
          <div className={s.segmented} role="tablist" aria-label="Bildirim türü">
            {EVENT_TABS.map((tab) => {
              const pendingN = notifyStatus?.summary?.[tab.key]?.pending ?? 0;
              const sentN = notifyStatus?.summary?.[tab.key]?.sent ?? 0;
              const count = pendingN > 0 ? pendingN : sentN;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  className={s.segBtn}
                  aria-selected={eventType === tab.key}
                  onClick={() => setEventType(tab.key)}
                >
                  <span>{tab.label}</span>
                  {count > 0 && <span className={s.segCount}>{count}</span>}
                </button>
              );
            })}
          </div>
          {!loading && pending.length > 0 && (
            <div className={s.filterLine}>
              <span className={s.sectionLabel} style={{ padding: 0 }}>
                Gönderime hazır ({pending.length})
              </span>
              <button type="button" className={s.bulkBtn} onClick={toggleAll}>
                {allSelected ? 'Tümünü kaldır' : 'Tümünü seç'}
              </button>
            </div>
          )}
        </div>

        <div className={s.body} aria-label="Veli bildirimi alıcıları">
          {error && <p role="alert" className={s.errorBanner}>{error}</p>}
          {loading ? (
            <div className={s.emptyState} role="status">
              <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto' }} aria-hidden />
              <p>Alıcı listesi hazırlanıyor…</p>
            </div>
          ) : !recipients.length && !error ? (
            <div className={s.emptyState}>
              <p>Bu kategoride bildirilecek öğrenci kaydı yok.</p>
            </div>
          ) : (
            <>
              {pending.length > 0 && (
                <div className={s.list}>
                  {pending.map((row, idx) => renderRow(row, idx, false))}
                </div>
              )}
              {skipped.length > 0 && (
                <>
                  <div className={s.sectionLabel}>
                    <span>Atlanan / gönderilmiş ({skipped.length})</span>
                  </div>
                  <div className={s.list}>
                    {skipped.map((row, idx) => renderRow(row, idx, true))}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <footer className={s.foot}>
          <span className={s.footInfo}>
            <strong>{selectedPending.length}</strong> alıcı seçili
          </span>
          <div className={s.footActions}>
            <button type="button" className={s.btn} onClick={onClose}>Kapat</button>
            <button
              type="button"
              className={s.btnPrimary}
              disabled={!selectedPending.length || sending || loading}
              onClick={() => void sendSelected()}
            >
              <Send size={14} aria-hidden />
              {sending ? 'Gönderiliyor…' : `Gönder (${selectedPending.length})`}
            </button>
          </div>
        </footer>
      </div>
    </>
  );
}
