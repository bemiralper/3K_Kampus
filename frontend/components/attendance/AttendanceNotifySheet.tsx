'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Bell, CalendarClock, Check, ChevronDown, ChevronUp, MessageSquare, RotateCw, Send, UserCheck, Users, X } from 'lucide-react';
import {
  periodAttendanceNotificationPlan,
  previewClassAttendanceNotify,
  sendClassAttendanceNotify,
  type ClassAttendanceNotifyRecipient,
  type PeriodAttendanceNotificationPlan,
} from '@/lib/academic-api';
import TimeStepper from './TimeStepper';
import { istanbulToday, shiftISO } from './attendance-utils';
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

function recipientKey(row: ClassAttendanceNotifyRecipient) {
  return `${row.recipient_type}:${row.ogrenci_id}:${row.recipient_id}`;
}

/** WhatsApp biçim işaretlerini (**kalın**, *vurgu*) boşlukları koruyarak güvenli React düğümlerine çevirir. */
function renderWaPreview(text: string): ReactNode[] {
  const lines = text.split('\n');
  return lines.map((line, lineIdx) => {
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

function addMinutesIstanbul(minutesFromNow: number): { date: string; time: string } {
  const target = new Date(Date.now() + minutesFromNow * 60000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(target);
  const pick = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  return {
    date: `${pick('year')}-${pick('month')}-${pick('day')}`,
    time: `${pick('hour')}:${pick('minute')}`,
  };
}

function formatPlanDateLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });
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
  const dialogRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'now' | 'schedule'>('now');
  const [sendVeli, setSendVeli] = useState(true);
  const [sendOgrenci, setSendOgrenci] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [resendingKey, setResendingKey] = useState('');
  const [error, setError] = useState('');
  const [oturumAd, setOturumAd] = useState('');
  const [recipients, setRecipients] = useState<ClassAttendanceNotifyRecipient[]>([]);
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(new Set());
  const [expandedSkipped, setExpandedSkipped] = useState<Set<string>>(new Set());
  const [plan, setPlan] = useState<PeriodAttendanceNotificationPlan | null>(null);
  const [planDate, setPlanDate] = useState(() => addMinutesIstanbul(30).date);
  const [planTime, setPlanTime] = useState(() => addMinutesIstanbul(30).time);
  const [planBusy, setPlanBusy] = useState(true);
  const [planError, setPlanError] = useState('');
  useEscape(onClose);

  const today = istanbulToday();
  const tomorrow = shiftISO(today, 1);

  useEffect(() => {
    const previous = document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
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

  const refreshPreview = async () => {
    if (!types.length) {
      setRecipients([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await previewClassAttendanceNotify({ source_type: 'PERIOD', source_id: sourceId, recipient_types: types });
      setOturumAd(res.oturum_ad || '');
      setRecipients(res.recipients || []);
      setExcludedKeys(new Set());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi');
      setRecipients([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, types]);

  async function updatePlan(action: { scheduledFor: string } | 'cancel') {
    setPlanBusy(true);
    setPlanError('');
    try {
      setPlan(await periodAttendanceNotificationPlan(sourceId, action));
    } catch (reason) {
      setPlanError(reason instanceof Error ? reason.message : 'Gönderim planı güncellenemedi.');
    } finally {
      setPlanBusy(false);
    }
  }

  const pending = recipients.filter((row) => !row.skip_reason && row.recipient_id);
  const selectedPending = pending.filter((row) => !excludedKeys.has(recipientKey(row)));
  const skipped = recipients.filter((row) => row.skip_reason || !row.recipient_id);
  const listed = [...pending, ...skipped];
  const scheduledFor = planDate && /^\d{2}:\d{2}$/.test(planTime) ? `${planDate}T${planTime}` : '';

  const absentVeliPreview = useMemo(
    () => recipients.filter((row) => row.recipient_type === 'VELI' && row.status === 'ABSENT' && !row.skip_reason && row.recipient_id),
    [recipients],
  );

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

  async function sendSelected() {
    if (!types.length || !selectedPending.length) return;
    setSending(true);
    setError('');
    try {
      const res = await sendClassAttendanceNotify({
        source_type: 'PERIOD',
        source_id: sourceId,
        recipient_types: types,
        recipient_keys: selectedPending.map(recipientKey),
      });
      onSent(res.sent);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Gönderim başarısız');
    } finally {
      setSending(false);
    }
  }

  async function resendOne(row: ClassAttendanceNotifyRecipient) {
    const key = recipientKey(row);
    setResendingKey(key);
    setError('');
    try {
      const res = await sendClassAttendanceNotify({
        source_type: 'PERIOD',
        source_id: sourceId,
        recipient_types: [row.recipient_type],
        force_resend: true,
        recipient_keys: [key],
      });
      if (res.sent > 0) await refreshPreview();
      else setError(res.errors?.[0] || 'Mesaj tekrar gönderilemedi.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Mesaj tekrar gönderilemedi.');
    } finally {
      setResendingKey('');
    }
  }

  const applyQuickSchedule = (next: { date: string; time: string }) => {
    setPlanDate(next.date);
    setPlanTime(next.time);
  };

  const subtitle = loading
    ? 'Alıcılar hazırlanıyor…'
    : recipients.length
      ? `${selectedPending.length} / ${pending.length} gönderime hazır${skipped.length ? ` · ${skipped.length} atlandı` : ''}`
      : oturumAd || 'Bildirim önizlemesi';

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
          <button type="button" className={styles.sheetCloseBtn} onClick={onClose}
            aria-label="Bildirim penceresini kapat">
            <X size={17} aria-hidden />
          </button>
        </header>

        <div className={styles.sheetBody}>
          <div className={styles.sheetModeBar}>
            <div className={styles.edPeriods} role="tablist" aria-label="Gönderim seçeneği">
              <button type="button" role="tab" className={styles.edPeriod} aria-selected={mode === 'now'}
                onClick={() => setMode('now')}>
                <Send size={13} aria-hidden /> Şimdi gönder
              </button>
              <button type="button" role="tab" className={styles.edPeriod} aria-selected={mode === 'schedule'}
                onClick={() => setMode('schedule')}>
                <CalendarClock size={13} aria-hidden /> Planla
              </button>
            </div>
            {mode === 'now' && (
              <div className={styles.recipToggleGroup} role="group" aria-label="Alıcı türleri">
                <button type="button" className={styles.recipToggle} aria-pressed={sendVeli}
                  onClick={() => setSendVeli((v) => !v)}>
                  {sendVeli ? <Check size={13} aria-hidden /> : <Users size={13} aria-hidden />} Veli
                </button>
                <button type="button" className={styles.recipToggle} aria-pressed={sendOgrenci}
                  onClick={() => setSendOgrenci((v) => !v)}>
                  {sendOgrenci ? <Check size={13} aria-hidden /> : <UserCheck size={13} aria-hidden />} Öğrenci
                </button>
              </div>
            )}
          </div>

          {mode === 'now' ? (
            <section aria-label="Anında gönderim" className={styles.stack}>
              {error && <p role="alert" className={styles.errorText}>{error}</p>}
              {loading && <p className={styles.sub}>Önizleme yükleniyor…</p>}
              <div className={styles.recip}>
                {listed.map((row, index) => {
                  const key = recipientKey(row);
                  const isSkipped = Boolean(row.skip_reason || !row.recipient_id);
                  const isAlreadySent = Boolean(row.skip_reason?.startsWith('Daha önce gönderildi'));
                  const isExcluded = !isSkipped && excludedKeys.has(key);
                  const showBody = !isSkipped || expandedSkipped.has(key);
                  const name = row.ogrenci_ad.replace(/\s+/g, ' ').trim();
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
                            <strong>{name} · {row.recipient_type === 'VELI' ? 'Veli' : 'Öğrenci'}</strong>
                            <small>{row.telefon || 'Telefon kayıtlı değil'}</small>
                          </div>
                        </div>
                        <div className={styles.recipBadges}>
                          {row.delivery_status && (
                            <span
                              className={styles.deliveryBadge}
                              data-tone={
                                row.delivery_status === 'Okundu'
                                  ? 'read'
                                  : row.delivery_status.includes('Okunmadı')
                                    ? 'unread'
                                    : row.delivery_status === 'Başarısız'
                                      ? 'failed'
                                      : 'queued'
                              }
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
                {!loading && types.length > 0 && recipients.length === 0 && (
                  <p className={styles.sub}>Bildirim gidecek gelmedi veya geç kaydı yok.</p>
                )}
                {!types.length && <p className={styles.sub}>En az bir alıcı türü seçin.</p>}
              </div>
            </section>
          ) : (
            <fieldset className={styles.planBox}>
              <legend>Veli devamsızlık mesajını planla</legend>
              <p className={styles.sub}>Sadece devamsız kayıtlı velilere gider.</p>
              <div className={styles.planRecipientPreview} data-empty={!absentVeliPreview.length || undefined}>
                {absentVeliPreview.length > 0 ? (
                  <>
                    <strong>{absentVeliPreview.length} veli bu plana dahil:</strong>{' '}
                    <span>{absentVeliPreview.map((r) => r.ogrenci_ad.replace(/\s+/g, ' ').trim()).join(', ')}</span>
                  </>
                ) : (
                  <span>Şu an bu oturumda planlanacak yeni devamsız veli yok.</span>
                )}
              </div>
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

              <div className={styles.schedBlock}>
                <span className={styles.schedLabel}>Hızlı seçim</span>
                <div className={styles.schedPresets}>
                  <button type="button" className={styles.schedChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(15))}>15 dk sonra</button>
                  <button type="button" className={styles.schedChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(30))}>30 dk sonra</button>
                  <button type="button" className={styles.schedChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(60))}>1 saat sonra</button>
                  <button type="button" className={styles.schedChip} onClick={() => applyQuickSchedule({ date: today, time: '18:00' })}>Bugün 18:00</button>
                  <button type="button" className={styles.schedChip} onClick={() => applyQuickSchedule({ date: tomorrow, time: '09:00' })}>Yarın 09:00</button>
                </div>
              </div>

              <div className={styles.schedBlock}>
                <span className={styles.schedLabel}>Gün</span>
                <div className={styles.schedDayRow}>
                  <button type="button" className={styles.schedDayBtn} aria-pressed={planDate === today} onClick={() => setPlanDate(today)}>
                    Bugün
                  </button>
                  <button type="button" className={styles.schedDayBtn} aria-pressed={planDate === tomorrow} onClick={() => setPlanDate(tomorrow)}>
                    Yarın
                  </button>
                  <input
                    type="date"
                    className={styles.schedDateInput}
                    aria-label="Plan tarihi"
                    min={today}
                    value={planDate}
                    onChange={(e) => { if (e.target.value) setPlanDate(e.target.value); }}
                  />
                </div>
              </div>

              <TimeStepper
                label="Saat (İstanbul)"
                value={planTime}
                presets={['09:00', '12:00', '15:00', '18:00', '20:00']}
                onChange={setPlanTime}
              />

              {scheduledFor && (
                <div className={styles.schedSummary}>
                  <CalendarClock size={14} aria-hidden />
                  <span>Planlanacak: <strong>{formatPlanDateLabel(planDate)} · {planTime}</strong> (İstanbul)</span>
                </div>
              )}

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
            <button type="button" className={styles.btnPrimary} disabled={!selectedPending.length || sending || planBusy}
              onClick={() => void sendSelected()}>
              <Send size={14} aria-hidden />
              {sending ? 'Gönderiliyor…' : `Gönder (${selectedPending.length})`}
            </button>
          </footer>
        )}
      </div>
    </>
  );
}
