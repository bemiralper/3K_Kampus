'use client';

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useOlcmePermissions } from './useOlcmePath';
import { examApi } from './api';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import type { ExamPublishDispatch, ExamPublishStatus, ExamRecipientOptions } from './types';
import ExamPublishNotifyModal from './ExamPublishNotifyModal';
import { WsDatePicker, WsSwitch } from './workspace/controls/WsControls';
import p from './examPublish.module.css';

function fmtWhen(iso: string | null) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toLocalInput(dateOrIso: Date | string | null) {
  if (!dateOrIso) return '';
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function badgeMeta(row: ExamPublishDispatch) {
  if (row.status === 'sent') return { cls: p.badgeSent, label: `Gönderildi (${row.sent_count})`, Icon: CheckCircle2 };
  if (row.status === 'overdue_unread') return { cls: p.badgeWarn, label: 'Gecikti', Icon: AlertTriangle };
  if (row.is_enabled && row.scheduled_at) return { cls: p.badgePlan, label: 'Planlı', Icon: CalendarClock };
  if (row.scheduled_at) return { cls: p.badgeIdle, label: 'Saat kayıtlı', Icon: CalendarClock };
  return { cls: p.badgeIdle, label: 'Planlanmadı', Icon: CalendarClock };
}

function presetDate(kind: 'plus1h' | 'today18' | 'tomorrow09' | 'tomorrow18'): string {
  const now = new Date();
  if (kind === 'plus1h') {
    const d = new Date(now.getTime() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    return toLocalInput(d);
  }
  const d = new Date(now);
  d.setSeconds(0, 0);
  if (kind === 'today18') {
    d.setHours(18, 0);
    if (d <= now) d.setDate(d.getDate() + 1);
    return toLocalInput(d);
  }
  d.setDate(d.getDate() + 1);
  d.setHours(kind === 'tomorrow09' ? 9 : 18, 0);
  return toLocalInput(d);
}

const DEFAULT_RECIPIENTS: ExamRecipientOptions = {
  include_veli: true,
  include_student: true,
  excluded_student_ids: [],
  excluded_veli_ids: [],
};

function PublishSlot({
  examId,
  examName,
  label,
  kindLabel,
  dateLabel,
  row,
  icon,
  onChanged,
}: {
  examId: number;
  examName: string;
  label: string;
  kindLabel: string;
  dateLabel: string;
  row: ExamPublishDispatch;
  icon: 'karne' | 'key';
  onChanged: (next: ExamPublishStatus) => void;
}) {
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const { canWrite } = useOlcmePermissions();
  const [error, setError] = useState('');
  const [when, setWhen] = useState(toLocalInput(row.scheduled_at));
  const [auto, setAuto] = useState(row.is_enabled);
  const [recipients, setRecipients] = useState<ExamRecipientOptions>(row.recipient_options || DEFAULT_RECIPIENTS);

  useModalScrollLock(scheduleOpen);

  const openSchedule = () => {
    setWhen(toLocalInput(row.scheduled_at));
    setAuto(row.is_enabled);
    setRecipients(row.recipient_options || DEFAULT_RECIPIENTS);
    setConfirmClear(false);
    setError('');
    setScheduleOpen(true);
  };

  useEffect(() => {
    if (!scheduleOpen || customPickerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setScheduleOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [scheduleOpen, customPickerOpen, busy]);

  const saveSchedule = async (enabled: boolean, at: string) => {
    if (enabled && !at) {
      setError('Otomatik gönderim için tarih ve saat seçin.');
      return;
    }
    setBusy('save');
    setError('');
    try {
      onChanged(await examApi.publishReschedule(examId, row.kind, at || null, enabled, recipients));
      setScheduleOpen(false);
      setConfirmClear(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kaydedilemedi.');
    } finally {
      setBusy('');
    }
  };

  const sent = row.status === 'sent';
  const bm = badgeMeta(row);
  const excludedCount =
    (recipients.excluded_student_ids?.length || 0) +
    (recipients.excluded_veli_ids?.length || 0);
  const recMode = recipients.include_student
    ? recipients.include_veli
      ? 'both'
      : 'student'
    : 'veli';
  const subParts: string[] = [];
  if (row.status === 'sent' && row.sent_at) subParts.push(fmtWhen(row.sent_at));
  else if (row.scheduled_at) subParts.push(fmtWhen(row.scheduled_at));
  else subParts.push('Zamanlama yok');

  const metaRec =
    row.recipient_options?.include_student !== false
      ? row.recipient_options?.include_veli !== false
        ? 'Öğrenci + Veli'
        : 'Öğrenci'
      : 'Veli';
  subParts.push(metaRec);

  return (
    <div className={p.slot}>
      <div className={p.slotLeft}>
        <span className={p.iconBox}>
          {icon === 'karne' ? <FileCheck2 size={16} /> : <KeyRound size={16} />}
        </span>
        <div className={p.slotText}>
          <div className={p.titleRow}>
            <span className={p.title}>{label}</span>
            <span className={`${p.badge} ${bm.cls}`}>
              <bm.Icon size={11} />
              {bm.label}
            </span>
          </div>
          <div className={p.meta}>
            <span>{subParts.join(' · ')}</span>
            {row.campaign_id && (
              <Link
                href={`/admin/iletisim/kampanyalar?campaign=${row.campaign_id}`}
                className={p.histLink}
              >
                Geçmiş <ExternalLink size={10} />
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className={p.slotActions}>
        <button
          type="button"
          className={p.btnSecondary}
          disabled={!canWrite}
          onClick={openSchedule}
          title={canWrite ? `${label} gönderim planı` : 'Salt okunur yetki'}
        >
          <CalendarClock size={13} />
          Planla
        </button>
        <button
          type="button"
          className={p.btnPrimary}
          disabled={!row.ready || !canWrite}
          title={!canWrite ? 'Salt okunur yetki' : row.ready ? `${label} WhatsApp ile gönder` : (row.kind === 'karne' ? 'Önce sonuçları yükleyip eşleştirin' : 'Önce cevap anahtarını kaydedin')}
          onClick={() => setSendOpen(true)}
        >
          <Send size={13} />
          Gönder
        </button>
      </div>

      {scheduleOpen && typeof document !== 'undefined' && createPortal(
        <div
          className={p.overlay}
          onClick={e => { if (e.target === e.currentTarget && !busy) setScheduleOpen(false); }}
        >
          <div className={p.modal} role="dialog" aria-modal="true" aria-labelledby={`sched-${row.kind}`}>
            <header className={p.modalHead}>
              <div className={p.modalHeadLeft}>
                <span className={p.iconBox}><CalendarClock size={17} /></span>
                <div>
                  <h3 id={`sched-${row.kind}`} className={p.modalTitle}>{label} — Gönderim Planı</h3>
                  <p className={p.modalSub}>{examName}</p>
                </div>
              </div>
              <button
                type="button"
                className={p.closeBtn}
                onClick={() => setScheduleOpen(false)}
                disabled={Boolean(busy)}
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </header>

            <div className={p.modalBody}>
              {error && <div className={p.error} role="alert">{error}</div>}

              <div className={p.field}>
                <span className={p.label}>Alıcı Grubu</span>
                <div className={p.segment} role="radiogroup" aria-label="Alıcı grubu">
                  {([
                    ['both', 'Öğrenci ve Veli'],
                    ['veli', 'Yalnız Veli'],
                    ['student', 'Yalnız Öğrenci'],
                  ] as const).map(([key, text]) => (
                    <button
                      key={key}
                      type="button"
                      role="radio"
                      aria-checked={recMode === key}
                      className={`${p.segBtn} ${recMode === key ? p.segOn : ''}`}
                      onClick={() => setRecipients(prev => ({
                        ...prev,
                        include_student: key !== 'veli',
                        include_veli: key !== 'student',
                      }))}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              </div>

              <div className={p.field}>
                <span className={p.label}>Yayın Tarih ve Saati</span>
                <div className={p.presets}>
                  <button type="button" className={p.presetBtn} onClick={() => setWhen(presetDate('plus1h'))}>+1 Saat</button>
                  <button type="button" className={p.presetBtn} onClick={() => setWhen(presetDate('today18'))}>Bugün 18:00</button>
                  <button type="button" className={p.presetBtn} onClick={() => setWhen(presetDate('tomorrow09'))}>Yarın 09:00</button>
                  <button type="button" className={p.presetBtn} onClick={() => setWhen(presetDate('tomorrow18'))}>Yarın 18:00</button>
                </div>
                <WsDatePicker
                  ariaLabel={`${label} tarih ve saat`}
                  withTime
                  value={when}
                  placeholder="Tarih ve saat seçin"
                  onChange={setWhen}
                />
              </div>

              <button
                type="button"
                className={p.btnSecondary}
                style={{ width: '100%', height: 36 }}
                disabled={Boolean(busy)}
                onClick={() => setCustomPickerOpen(true)}
              >
                <Users size={14} />
                Alıcıları özelleştir ({excludedCount} hariç)
              </button>

              <div className={p.switchCard}>
                <WsSwitch
                  checked={auto && !sent}
                  disabled={sent || Boolean(busy)}
                  onChange={setAuto}
                  label="Saat gelince otomatik gönder"
                  hint={sent ? 'Bu gönderim daha önce tamamlandı; yeni saat otomatik açılmaz.' : 'Belirlenen saatte kuyruk otomatik çalışır.'}
                />
              </div>
            </div>

            <footer className={p.modalFoot}>
              {row.scheduled_at && (
                confirmClear ? (
                  <div className={p.confirmInline}>
                    <span>{dateLabel} silinsin mi?</span>
                    <button
                      type="button"
                      className={p.confirmYes}
                      disabled={Boolean(busy)}
                      onClick={() => saveSchedule(false, '')}
                    >
                      Sil
                    </button>
                    <button
                      type="button"
                      className={p.btnSecondary}
                      disabled={Boolean(busy)}
                      onClick={() => setConfirmClear(false)}
                    >
                      İptal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className={p.btnDanger}
                    disabled={Boolean(busy)}
                    onClick={() => setConfirmClear(true)}
                  >
                    <Trash2 size={13} />
                    Planı sil
                  </button>
                )
              )}
              <div className={p.footRight}>
                <button
                  type="button"
                  className={p.btnSecondary}
                  disabled={Boolean(busy)}
                  onClick={() => setScheduleOpen(false)}
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  className={p.btnPrimary}
                  disabled={Boolean(busy)}
                  onClick={() => saveSchedule(sent ? false : auto, when)}
                >
                  {busy === 'save' ? 'Kaydediliyor…' : 'Kaydet'}
                </button>
              </div>
            </footer>
          </div>
        </div>,
        document.body,
      )}

      {(sendOpen || customPickerOpen) && (
        <ExamPublishNotifyModal
          examId={examId}
          examName={examName}
          kind={row.kind}
          kindLabel={kindLabel}
          initialSelection={recipients}
          onSelectionSave={customPickerOpen ? setRecipients : undefined}
          onClose={() => { setSendOpen(false); setCustomPickerOpen(false); }}
          onSent={async () => {
            try {
              onChanged(await examApi.publishDispatch(examId));
            } catch {
              /* yeniden açılışta güncellenir */
            }
          }}
        />
      )}
    </div>
  );
}

export default function ExamPublishBanner({
  examId,
  examName,
  refreshKey,
  onExamDatesChanged,
}: {
  examId: number;
  examName?: string;
  refreshKey?: string | number;
  onExamDatesChanged?: () => void;
}) {
  const [data, setData] = useState<ExamPublishStatus | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await examApi.publishDispatch(examId));
    } catch {
      setData(null);
    }
  }, [examId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  if (!data) return null;
  const rows = [
    data.karne
      ? { label: 'Karne PDF', kindLabel: 'Karne PDF', dateLabel: 'Plan', icon: 'karne' as const, row: data.karne }
      : null,
    data.answer_key
      ? { label: 'Cevap Anahtarı', kindLabel: 'Cevap anahtarı PDF', dateLabel: 'Plan', icon: 'key' as const, row: data.answer_key }
      : null,
  ].filter(Boolean) as {
    label: string;
    kindLabel: string;
    dateLabel: string;
    icon: 'karne' | 'key';
    row: ExamPublishDispatch;
  }[];
  if (!rows.length) return null;

  return (
    <section className={p.ribbon} aria-label="Karne ve cevap anahtarı yayın şeridi">
      {rows.map(item => (
        <PublishSlot
          key={item.row.kind}
          examId={examId}
          examName={examName || ''}
          label={item.label}
          kindLabel={item.kindLabel}
          dateLabel={item.dateLabel}
          icon={item.icon}
          row={item.row}
          onChanged={next => {
            setData(next);
            onExamDatesChanged?.();
          }}
        />
      ))}
    </section>
  );
}
