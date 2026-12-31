'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  Bell, CalendarClock, Check, ChevronDown, ChevronUp, Loader2,
  MessageSquare, RotateCw, Send, UserCheck, Users, X,
} from 'lucide-react';
import {
  periodAttendanceNotificationPlan,
  previewClassAttendanceNotify,
  sendClassAttendanceNotify,
  type ClassAttendanceNotifyRecipient,
  type PeriodAttendanceNotificationPlan,
} from '@/lib/academic-api';
import AppDatePicker from '@/components/ui/AppDatePicker';
import TimeStepper from './TimeStepper';
import { istanbulToday, shiftISO } from './attendance-utils';
import s from './notify-sheet.module.css';

export function useEscape(onClose: () => void, enabled = true) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

export function useRestoreFocus() {
  useEffect(() => {
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      prev?.focus?.();
    };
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

function addMinutesIstanbul(minutesFromNow: number): { date: string; time: string } {
  const target = new Date(Date.now() + minutesFromNow * 60000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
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

function deliveryTone(status?: string): 'brand' | 'warn' | 'danger' | undefined {
  if (!status) return undefined;
  if (status === 'Okundu' || status === 'İletildi') return undefined;
  if (status.includes('Okunmadı')) return 'warn';
  if (status === 'Başarısız') return 'danger';
  return 'brand';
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
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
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

  const previewSeq = useRef(0);
  const refreshPreview = async () => {
    const seq = ++previewSeq.current;
    if (!types.length) {
      setRecipients([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await previewClassAttendanceNotify({ source_type: 'PERIOD', source_id: sourceId, recipient_types: types });
      if (seq !== previewSeq.current) return;
      const rows = res.recipients || [];
      setOturumAd(res.oturum_ad || '');
      setRecipients(rows);
      setExcludedKeys(new Set());
      const firstReady = rows.find((row) => !row.skip_reason && row.recipient_id && row.body);
      setExpandedKeys(firstReady ? new Set([recipientKey(firstReady)]) : new Set());
    } catch (reason) {
      if (seq !== previewSeq.current) return;
      setError(reason instanceof Error ? reason.message : 'Önizleme yüklenemedi');
      setRecipients([]);
    } finally {
      if (seq === previewSeq.current) setLoading(false);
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
  const allSelected = pending.length > 0 && selectedPending.length === pending.length;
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

  const toggleAll = () => {
    if (allSelected) setExcludedKeys(new Set(pending.map(recipientKey)));
    else setExcludedKeys(new Set());
  };

  const togglePreview = (key: string) => {
    setExpandedKeys((prev) => {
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
      if (res.sent === 0) {
        setError(res.errors?.[0] || 'Hiçbir alıcıya gönderilemedi.');
        return;
      }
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
    : pending.length
      ? `${selectedPending.length} / ${pending.length} alıcı seçili${skipped.length ? ` · ${skipped.length} atlandı` : ''}`
      : skipped.length
        ? `${skipped.length} kayıt atlandı`
        : oturumAd || 'Bildirim önizlemesi';

  const renderRow = (row: ClassAttendanceNotifyRecipient, index: number, isSkipped: boolean) => {
    const key = recipientKey(row);
    const isAlreadySent = Boolean(row.skip_reason?.startsWith('Daha önce gönderildi'));
    const isExcluded = !isSkipped && excludedKeys.has(key);
    const isOpen = expandedKeys.has(key);
    const name = row.ogrenci_ad.replace(/\s+/g, ' ').trim();
    const roleLabel = row.recipient_type === 'VELI' ? 'Veli' : 'Öğrenci';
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
              <span>{roleLabel}</span>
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
          <div className={s.segmented} role="tablist" aria-label="Gönderim seçeneği">
            <button
              type="button"
              role="tab"
              className={s.segBtn}
              aria-selected={mode === 'now'}
              onClick={() => setMode('now')}
            >
              <Send size={13} aria-hidden />
              <span>Şimdi gönder</span>
            </button>
            <button
              type="button"
              role="tab"
              className={s.segBtn}
              aria-selected={mode === 'schedule'}
              onClick={() => setMode('schedule')}
            >
              <CalendarClock size={13} aria-hidden />
              <span>Planla</span>
            </button>
          </div>

          {mode === 'now' && (
            <div className={s.filterLine}>
              <div className={s.chipGroup} role="group" aria-label="Alıcı türleri">
                <button type="button" className={s.chipToggle} aria-pressed={sendVeli}
                  onClick={() => setSendVeli((v) => !v)}>
                  {sendVeli ? <Check size={12} aria-hidden /> : <Users size={12} aria-hidden />} Veli
                </button>
                <button type="button" className={s.chipToggle} aria-pressed={sendOgrenci}
                  onClick={() => setSendOgrenci((v) => !v)}>
                  {sendOgrenci ? <Check size={12} aria-hidden /> : <UserCheck size={12} aria-hidden />} Öğrenci
                </button>
              </div>
              {!loading && pending.length > 0 && (
                <button type="button" className={s.bulkBtn} onClick={toggleAll}>
                  {allSelected ? 'Tümünü kaldır' : 'Tümünü seç'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className={s.body}>
          {mode === 'now' ? (
            <section aria-label="Anında gönderim" className={s.list}>
              {error && <p role="alert" className={s.errorBanner}>{error}</p>}
              {loading ? (
                <div className={s.emptyState} role="status">
                  <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto' }} aria-hidden />
                  <p>Alıcı listesi hazırlanıyor…</p>
                </div>
              ) : !types.length ? (
                <div className={s.emptyState}><p>En az bir alıcı türü seçin.</p></div>
              ) : !recipients.length && !error ? (
                <div className={s.emptyState}><p>Bildirim gidecek gelmedi veya geç kaydı yok.</p></div>
              ) : (
                <>
                  {pending.map((row, idx) => renderRow(row, idx, false))}
                  {skipped.length > 0 && (
                    <>
                      <div className={s.sectionLabel}>
                        <span>Atlanan / gönderilmiş ({skipped.length})</span>
                      </div>
                      {skipped.map((row, idx) => renderRow(row, idx, true))}
                    </>
                  )}
                </>
              )}
            </section>
          ) : (
            <fieldset className={s.planBox}>
              <div className={s.planCard}>
                <p className={s.planLead}>Devamsızlık bildirimi otomatik olarak yalnızca devamsız kayıtlı velilere gönderilir.</p>
                <div className={s.planRecipientChip}>
                  {absentVeliPreview.length > 0 ? (
                    <>
                      <strong>{absentVeliPreview.length} veli dahil:</strong>{' '}
                      <span>{absentVeliPreview.map((r) => r.ogrenci_ad.replace(/\s+/g, ' ').trim()).join(', ')}</span>
                    </>
                  ) : (
                    <span>Şu an planlanacak yeni devamsız veli bulunmuyor.</span>
                  )}
                </div>
                {plan && (
                  <p role="status" className={s.planStatus}>
                    {new Date(plan.scheduled_for).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })}
                    {' · '}{plan.finished
                      ? `${plan.queued} kuyruğa alındı, ${plan.skipped} atlandı`
                      : `${plan.recipient_count} veli için planlandı`}
                  </p>
                )}
                {plan?.errors.map((message) => <p key={message} className={s.errorBanner}>{message}</p>)}
                {planError && <p role="alert" className={s.errorBanner}>{planError}</p>}
              </div>

              <div className={s.planCard}>
                <div>
                  <span className={s.schedLabel}>Hızlı seçim</span>
                  <div className={s.presetRow}>
                    <button type="button" className={s.presetChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(15))}>+15 dk</button>
                    <button type="button" className={s.presetChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(30))}>+30 dk</button>
                    <button type="button" className={s.presetChip} onClick={() => applyQuickSchedule(addMinutesIstanbul(60))}>+1 saat</button>
                    <button type="button" className={s.presetChip} onClick={() => applyQuickSchedule({ date: today, time: '18:00' })}>Bugün 18:00</button>
                    <button type="button" className={s.presetChip} onClick={() => applyQuickSchedule({ date: tomorrow, time: '09:00' })}>Yarın 09:00</button>
                  </div>
                </div>

                <div>
                  <span className={s.schedLabel}>Gün</span>
                  <div className={s.dayRow}>
                    <button type="button" className={s.dayBtn} aria-pressed={planDate === today} onClick={() => setPlanDate(today)}>
                      Bugün
                    </button>
                    <button type="button" className={s.dayBtn} aria-pressed={planDate === tomorrow} onClick={() => setPlanDate(tomorrow)}>
                      Yarın
                    </button>
                    <AppDatePicker
                      size="small"
                      ariaLabel="Plan tarihi"
                      allowClear={false}
                      minDate={today}
                      value={planDate}
                      onChange={(iso) => { if (iso) setPlanDate(iso); }}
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
                  <div className={s.schedSummary}>
                    <CalendarClock size={14} aria-hidden />
                    <span>Planlanacak: <strong>{formatPlanDateLabel(planDate)} · {planTime}</strong> (İstanbul)</span>
                  </div>
                )}

                <div className={s.planActions}>
                  <button
                    type="button"
                    className={s.btnPrimary}
                    disabled={!scheduledFor || planBusy || sending}
                    onClick={() => void updatePlan({ scheduledFor })}
                  >
                    {plan && !plan.finished ? 'Planı güncelle' : 'Gönderimi planla'}
                  </button>
                  {plan && !plan.finished && (
                    <button
                      type="button"
                      className={s.btn}
                      disabled={planBusy || sending}
                      onClick={() => void updatePlan('cancel')}
                    >
                      Planı iptal et
                    </button>
                  )}
                </div>
              </div>
            </fieldset>
          )}
        </div>

        {mode === 'now' && (
          <footer className={s.foot}>
            <span className={s.footInfo}>
              <strong>{selectedPending.length}</strong> alıcı seçili
            </span>
            <div className={s.footActions}>
              <button type="button" className={s.btn} onClick={onClose}>Kapat</button>
              <button
                type="button"
                className={s.btnPrimary}
                disabled={!selectedPending.length || sending || planBusy}
                onClick={() => void sendSelected()}
              >
                <Send size={14} aria-hidden />
                {sending ? 'Gönderiliyor…' : `Gönder (${selectedPending.length})`}
              </button>
            </div>
          </footer>
        )}
      </div>
    </>
  );
}
