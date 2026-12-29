'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  BadgeCheck,
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  Pause,
  Phone,
  Play,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Square,
  User,
  UserX,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { examApi } from '../api';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import './sinav-roster-notify.css';

type Preview = Awaited<ReturnType<typeof examApi.hatirlatmaPreview>>;
type SpeedKey = 'safe' | 'balanced' | 'fast';
type Stage = 'setup' | 'sending' | 'paused' | 'done' | 'cancelled';

type DispatchJob = {
  participant_id: number;
  student_id: number;
  student_name: string;
  kind: 'veli' | 'ogrenci';
  person_id: number;
  display_name: string;
};

type LogEntry = {
  key: string;
  name: string;
  studentName: string;
  kind: 'veli' | 'ogrenci';
  status: 'sent' | 'failed';
  reason?: string;
};

const SPEED_PROFILES: Record<
  SpeedKey,
  {
    label: string;
    desc: string;
    batchSize: number;
    minDelayMs: number;
    maxDelayMs: number;
  }
> = {
  safe: {
    label: 'Güvenli',
    desc: '5’li paket · 3–5 sn rastgele ara',
    batchSize: 5,
    minDelayMs: 3000,
    maxDelayMs: 5000,
  },
  balanced: {
    label: 'Dengeli',
    desc: '10’lu paket · 1.5–3 sn ara',
    batchSize: 10,
    minDelayMs: 1500,
    maxDelayMs: 3000,
  },
  fast: {
    label: 'Hızlı',
    desc: '20’li paket · 0.5–1 sn ara',
    batchSize: 20,
    minDelayMs: 500,
    maxDelayMs: 1000,
  },
};

function fmtPhone(phone?: string | null) {
  if (!phone) return '';
  const t = phone.trim();
  if (t.startsWith('(') && !t.includes(')')) return t.slice(1);
  return t;
}

function initials(name?: string | null) {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return ((parts[0][0] || '') + (parts[1]?.[0] || '')).toLocaleUpperCase('tr');
}

function fmtDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} sn`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return rem ? `${m} dk ${rem} sn` : `${m} dk`;
}

function estimateSeconds(count: number, speed: SpeedKey) {
  if (count <= 0) return 0;
  const cfg = SPEED_PROFILES[speed];
  const chunks = Math.ceil(count / cfg.batchSize);
  const avgDelay = (cfg.minDelayMs + cfg.maxDelayMs) / 2000;
  const sendTime = count * 0.28;
  return Math.max(1, Math.round(sendTime + Math.max(0, chunks - 1) * avgDelay));
}

function nowClock() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Güvenli WhatsApp metin biçimlendirme (*kalın*, _italik_, ~üstü çizili~, satır sonu). */
function renderWaInline(line: string, keyPrefix: string) {
  const tokens = line.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g);
  return tokens.map((tok, i) => {
    const key = `${keyPrefix}-${i}`;
    if (tok.length > 2 && tok.startsWith('*') && tok.endsWith('*')) {
      return <strong key={key}>{tok.slice(1, -1)}</strong>;
    }
    if (tok.length > 2 && tok.startsWith('_') && tok.endsWith('_')) {
      return <em key={key}>{tok.slice(1, -1)}</em>;
    }
    if (tok.length > 2 && tok.startsWith('~') && tok.endsWith('~')) {
      return <s key={key}>{tok.slice(1, -1)}</s>;
    }
    return <Fragment key={key}>{tok}</Fragment>;
  });
}

function ModernWaMockup({
  text,
  kurumName,
  roleLabel,
  timeLabel,
}: {
  text: string;
  kurumName: string;
  roleLabel: string;
  timeLabel: string;
}) {
  const lines = (text || 'Önizleme metni bulunamadı.').replace(/\r\n/g, '\n').split('\n');
  return (
    <div className="srn-phone" aria-label="WhatsApp mesaj önizlemesi">
      <div className="srn-phone-top">
        <div className="srn-phone-brand">
          <span className="srn-phone-avatar" aria-hidden>3K</span>
          <div className="srn-phone-meta">
            <span className="srn-phone-name">
              {kurumName}
              <BadgeCheck size={13} className="srn-phone-verified" />
            </span>
            <span className="srn-phone-sub">Resmi işletme hesabı · {roleLabel}</span>
          </div>
        </div>
        <span className="srn-phone-dot" aria-hidden title="Çevrimiçi" />
      </div>

      <div className="srn-phone-chat">
        <span className="srn-phone-date">Bugün</span>
        <div className="srn-bubble">
          <div className="srn-bubble-text">
            {lines.map((line, idx) =>
              line === '' ? (
                <div key={idx} className="srn-bubble-gap" />
              ) : (
                <div key={idx} className="srn-bubble-line">
                  {renderWaInline(line, `l-${idx}`)}
                </div>
              ),
            )}
          </div>
          <div className="srn-bubble-foot">
            <span>{timeLabel}</span>
            <CheckCheck size={13} className="srn-bubble-ticks" />
          </div>
        </div>
      </div>

      <div className="srn-phone-bar" aria-hidden>
        <span className="srn-phone-input">Mesaj yazın…</span>
        <span className="srn-phone-mic">
          <Send size={12} />
        </span>
      </div>
    </div>
  );
}

type Props = {
  examId: number;
  examName: string;
  eventKey: 'sinav.hatirlatma' | 'sinav.yoklama';
  preview: Preview;
  onClose: () => void;
  onSent: (sent: number, errors: string[]) => void;
};

export default function SinavRosterNotifyModal({
  examId,
  examName,
  eventKey,
  preview,
  onClose,
  onSent,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [stage, setStage] = useState<Stage>('setup');
  const [speed, setSpeed] = useState<SpeedKey>('safe');
  const [error, setError] = useState('');
  const [searchQ, setSearchQ] = useState('');
  const [clock] = useState(() => nowClock());

  /* Canlı gönderim durumu */
  const [totalJobs, setTotalJobs] = useState(0);
  const [sentCount, setSentCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [currentChunk, setCurrentChunk] = useState(0);
  const [totalChunks, setTotalChunks] = useState(0);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [activeStatus, setActiveStatus] = useState('');
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [failedJobs, setFailedJobs] = useState<DispatchJob[]>([]);

  const pausedRef = useRef(false);
  const cancelRef = useRef(false);
  const campaignIdRef = useRef<string | null>(null);
  const totalSentRef = useRef(0);
  const totalErrorsRef = useRef<string[]>([]);

  const sendableVeliIds = useMemo(
    () =>
      preview.students.flatMap(st =>
        st.recipients
          .filter(rec => rec.recipient_type === 'veli' && rec.veli_id && !rec.skip_reason)
          .map(rec => rec.veli_id as number),
      ),
    [preview.students],
  );
  const sendableStudentIds = useMemo(
    () =>
      preview.students
        .filter(st => st.recipients.some(rec => rec.recipient_type === 'ogrenci' && !rec.skip_reason))
        .map(st => st.student_id),
    [preview.students],
  );
  const skippedCount = useMemo(
    () =>
      preview.students.reduce(
        (acc, st) => acc + st.recipients.filter(rec => Boolean(rec.skip_reason)).length,
        0,
      ),
    [preview.students],
  );

  const [waVeli, setWaVeli] = useState<number[]>(sendableVeliIds);
  const [waStudents, setWaStudents] = useState<number[]>(sendableStudentIds);
  const [previewRole, setPreviewRole] = useState<'veli' | 'ogrenci'>('veli');

  useEffect(() => {
    setMounted(true);
    return () => {
      cancelRef.current = true;
    };
  }, []);
  useModalScrollLock(mounted);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage !== 'sending' && stage !== 'paused') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, stage]);

  const shownStudents = useMemo(() => {
    const q = searchQ.trim().toLocaleLowerCase('tr');
    if (!q) return preview.students;
    return preview.students.filter(st =>
      [st.full_name, st.salon_ad, st.sira != null ? String(st.sira) : '']
        .join(' ')
        .toLocaleLowerCase('tr')
        .includes(q),
    );
  }, [preview.students, searchQ]);

  const allVelis = sendableVeliIds.length > 0 && sendableVeliIds.every(id => waVeli.includes(id));
  const allStudents = sendableStudentIds.length > 0 && sendableStudentIds.every(id => waStudents.includes(id));
  const sendable = waVeli.length + waStudents.filter(id => sendableStudentIds.includes(id)).length;
  const isSingle = preview.students.length === 1;
  const isYoklama = eventKey === 'sinav.yoklama';

  const toggleIds = (current: number[], ids: number[], on: boolean) => (
    on ? Array.from(new Set([...current, ...ids])) : current.filter(id => !ids.includes(id))
  );

  const buildJobs = (): DispatchJob[] => {
    const jobs: DispatchJob[] = [];
    for (const st of preview.students) {
      for (const rec of st.recipients) {
        if (rec.recipient_type === 'veli') {
          if (rec.veli_id && !rec.skip_reason && waVeli.includes(rec.veli_id)) {
            jobs.push({
              participant_id: st.participant_id,
              student_id: st.student_id,
              student_name: st.full_name,
              kind: 'veli',
              person_id: rec.veli_id,
              display_name: rec.display_name || 'Veli',
            });
          }
        } else if (rec.recipient_type === 'ogrenci') {
          if (!rec.skip_reason && waStudents.includes(st.student_id)) {
            jobs.push({
              participant_id: st.participant_id,
              student_id: st.student_id,
              student_name: st.full_name,
              kind: 'ogrenci',
              person_id: st.student_id,
              display_name: rec.display_name || st.full_name,
            });
          }
        }
      }
    }
    return jobs;
  };

  const sleepWithControls = async (ms: number) => {
    let left = ms;
    while (left > 0 && !cancelRef.current) {
      while (pausedRef.current && !cancelRef.current) {
        await new Promise(r => window.setTimeout(r, 150));
      }
      if (cancelRef.current) return;
      setCooldownSec(Number((left / 1000).toFixed(1)));
      const step = Math.min(200, left);
      await new Promise(r => window.setTimeout(r, step));
      left -= step;
    }
    setCooldownSec(0);
  };

  const runQueue = async (jobs: DispatchJob[]) => {
    if (!jobs.length) return;
    const cfg = SPEED_PROFILES[speed];
    const chunks: DispatchJob[][] = [];
    for (let i = 0; i < jobs.length; i += cfg.batchSize) {
      chunks.push(jobs.slice(i, i + cfg.batchSize));
    }

    cancelRef.current = false;
    pausedRef.current = false;
    campaignIdRef.current = null;
    totalSentRef.current = 0;
    totalErrorsRef.current = [];

    setError('');
    setTotalJobs(jobs.length);
    setSentCount(0);
    setFailedCount(0);
    setCurrentChunk(0);
    setTotalChunks(chunks.length);
    setCooldownSec(0);
    setLogs([]);
    setFailedJobs([]);
    setStage('sending');

    const failedAccum: DispatchJob[] = [];

    for (let idx = 0; idx < chunks.length; idx += 1) {
      if (cancelRef.current) break;
      while (pausedRef.current && !cancelRef.current) {
        await new Promise(r => window.setTimeout(r, 150));
      }
      if (cancelRef.current) break;

      const batch = chunks[idx];
      setCurrentChunk(idx + 1);
      setActiveStatus(`Paket ${idx + 1}/${chunks.length} gönderiliyor (${batch.length} mesaj)…`);

      const pIds = [...new Set(batch.map(j => j.participant_id))];
      const vIds = [...new Set(batch.filter(j => j.kind === 'veli').map(j => j.person_id))];
      const sIds = [...new Set(batch.filter(j => j.kind === 'ogrenci').map(j => j.person_id))];

      try {
        const res = await examApi.hatirlatmaSend(examId, {
          participant_ids: pIds,
          veli_ids: vIds,
          student_ids: sIds,
          targets: batch.map(j => ({
            participant_id: j.participant_id,
            kind: j.kind,
            person_id: j.person_id,
          })),
          event_key: eventKey,
          campaign_id: campaignIdRef.current,
        });
        if (res.campaign_id) campaignIdRef.current = res.campaign_id;

        const batchSent = res.sent || 0;
        const batchFailed = res.skipped || 0;
        totalSentRef.current += batchSent;
        if (res.errors?.length) totalErrorsRef.current.push(...res.errors);
        setSentCount(prev => prev + batchSent);
        setFailedCount(prev => prev + batchFailed);

        if (res.results?.length) {
          const newLogs: LogEntry[] = res.results.map((r, rIdx) => ({
            key: `${idx}-${rIdx}-${r.participant_id}-${r.kind}-${r.person_id}`,
            name: r.name,
            studentName: r.student_name,
            kind: r.kind,
            status: r.status,
            reason: r.reason,
          }));
          setLogs(prev => [...newLogs, ...prev].slice(0, 120));

          const failedKeySet = new Set(
            res.results
              .filter(r => r.status === 'failed')
              .map(r => `${r.participant_id}-${r.kind}-${r.person_id}`),
          );
          for (const j of batch) {
            if (failedKeySet.has(`${j.participant_id}-${j.kind}-${j.person_id}`)) {
              failedAccum.push(j);
            }
          }
        } else if (batchFailed > 0) {
          failedAccum.push(...batch);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Paket gönderilemedi.';
        totalErrorsRef.current.push(msg);
        setFailedCount(prev => prev + batch.length);
        failedAccum.push(...batch);
        const failLogs: LogEntry[] = batch.map((j, jIdx) => ({
          key: `err-${idx}-${jIdx}-${j.participant_id}-${j.kind}`,
          name: j.display_name,
          studentName: j.student_name,
          kind: j.kind,
          status: 'failed',
          reason: msg,
        }));
        setLogs(prev => [...failLogs, ...prev].slice(0, 120));
      }

      if (idx < chunks.length - 1 && !cancelRef.current) {
        const delayMs = Math.round(cfg.minDelayMs + Math.random() * (cfg.maxDelayMs - cfg.minDelayMs));
        setActiveStatus('Spam koruması: sonraki paket öncesi bekleniyor…');
        await sleepWithControls(delayMs);
      }
    }

    setFailedJobs(failedAccum);
    setCooldownSec(0);
    setActiveStatus(cancelRef.current ? 'Gönderim kullanıcı tarafından durduruldu.' : 'Gönderim tamamlandı.');
    setStage(cancelRef.current ? 'cancelled' : 'done');
    onSent(totalSentRef.current, totalErrorsRef.current);
  };

  if (!mounted) return null;

  const title = isYoklama ? 'Yoklama Bildirimi' : 'Sınav Bilgilendirmesi';
  const subtitle = isYoklama
    ? 'Gelmedi işaretlenen öğrencilerin veli ve kendisine devamsızlık mesajı gönderilir.'
    : 'Salon, sıra, tarih ve saat bilgisi seçili alıcılara güvenle iletilir.';

  const processed = sentCount + failedCount;
  const remaining = Math.max(0, totalJobs - processed);
  const pct = totalJobs > 0 ? Math.min(100, Math.round((processed / totalJobs) * 100)) : 0;
  const estTotalSec = estimateSeconds(sendable, speed);
  const estRemainingSec = estimateSeconds(remaining, speed);
  const ringCirc = 2 * Math.PI * 38;
  const ringOffset = ringCirc * (1 - pct / 100);
  const isBusy = stage === 'sending' || stage === 'paused';

  const previewText = previewRole === 'ogrenci'
    ? (preview.preview_body_ogrenci || '')
    : (preview.preview_body_veli || preview.preview_body || '');

  return createPortal(
    <div
      className="srn-overlay"
      onClick={e => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        className={`srn-modal${stage !== 'setup' ? ' srn-modal--progress' : isSingle ? ' srn-modal--compact' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="srn-title"
      >
        <div className="srn-header">
          <div className="srn-head-left">
            <span
              className={`srn-icon-tile${stage === 'done' ? ' is-good' : isYoklama ? ' is-bad' : ''}`}
              aria-hidden
            >
              {stage === 'done' ? (
                <CheckCircle2 size={19} />
              ) : isYoklama ? (
                <UserX size={18} />
              ) : (
                <Send size={17} />
              )}
            </span>
            <div className="srn-title-block">
              <div className="srn-title-row">
                <h3 id="srn-title">{stage === 'setup' ? title : `${title} · İlerleme`}</h3>
                <span className={`srn-count-pill${isYoklama ? ' is-bad' : ''}`}>
                  {stage === 'setup' ? `${preview.students.length} öğrenci` : `${totalJobs} mesaj`}
                </span>
                {stage === 'setup' && isYoklama && (
                  <span className="srn-bad-tag">Devamsızlık</span>
                )}
                {stage === 'setup' && skippedCount > 0 && (
                  <span className="srn-warn-pill">
                    {skippedCount} eksik tel/izin
                  </span>
                )}
              </div>
              <p>{stage === 'setup' ? subtitle : `${examName} · Anti-spam kontrollü gönderim`}</p>
            </div>
          </div>
          {!isBusy && (
            <button type="button" className="srn-close-btn" onClick={onClose} aria-label="Kapat">
              <X size={16} />
            </button>
          )}
        </div>

        {error && (
          <div className="srn-error" role="alert">
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {stage === 'setup' ? (
          <>
            <div className="srn-body">
              <div className="srn-list-pane">
                <div className="srn-bulk">
                  <div className="srn-bulk-toggles">
                    <button
                      type="button"
                      className={`srn-toggle-pill${allVelis ? ' is-on' : ''}`}
                      disabled={sendableVeliIds.length === 0}
                      onClick={() => setWaVeli(toggleIds(waVeli, sendableVeliIds, !allVelis))}
                    >
                      <Users size={12.5} />
                      Veliler ({waVeli.length}/{sendableVeliIds.length})
                    </button>
                    <button
                      type="button"
                      className={`srn-toggle-pill${allStudents ? ' is-on' : ''}`}
                      disabled={sendableStudentIds.length === 0}
                      onClick={() => setWaStudents(toggleIds(waStudents, sendableStudentIds, !allStudents))}
                    >
                      <User size={12.5} />
                      Öğrenciler ({waStudents.filter(id => sendableStudentIds.includes(id)).length}/{sendableStudentIds.length})
                    </button>
                  </div>
                  {preview.students.length > 2 && (
                    <div className="srn-search-wrap">
                      <Search size={13.5} className="srn-search-icon" />
                      <input
                        type="search"
                        className="srn-search"
                        placeholder="Öğrenci veya salon ara…"
                        value={searchQ}
                        onChange={e => setSearchQ(e.target.value)}
                        aria-label="Alıcı listesinde ara"
                      />
                    </div>
                  )}
                </div>

                <div className="srn-list">
                  {shownStudents.length === 0 ? (
                    <div className="srn-empty">
                      {preview.students.length === 0 ? 'Gönderilecek katılımcı yok.' : 'Aramayla eşleşen öğrenci yok.'}
                    </div>
                  ) : (
                    shownStudents.map(st => (
                      <div key={st.participant_id} className="srn-student-card">
                        <div className="srn-student-head">
                          <span className={`srn-avatar${isYoklama ? ' is-bad' : ''}`} aria-hidden>
                            {initials(st.full_name)}
                          </span>
                          <div className="srn-student-info">
                            <strong>{st.full_name}</strong>
                            <span className="srn-seat-pill">
                              {st.salon_ad || 'Salonsuz'}{st.sira != null ? ` · Sıra ${st.sira}` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="srn-recs">
                          {st.recipients.filter(rec => rec.recipient_type === 'veli').map(rec => {
                            const disabled = !rec.veli_id || !!rec.skip_reason;
                            const checked = !!rec.veli_id && waVeli.includes(rec.veli_id);
                            return (
                              <button
                                key={`${st.participant_id}-v-${rec.veli_id || 'none'}`}
                                type="button"
                                className={`srn-rec-card${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
                                disabled={disabled}
                                onClick={() => {
                                  if (!rec.veli_id) return;
                                  setWaVeli(p => (
                                    p.includes(rec.veli_id!)
                                      ? p.filter(x => x !== rec.veli_id)
                                      : [...p, rec.veli_id!]
                                  ));
                                }}
                              >
                                <span className={`srn-check${checked ? ' is-on' : ''}`} aria-hidden>
                                  {checked && <Check size={11} strokeWidth={3} />}
                                </span>
                                <span className="srn-rec-body">
                                  <span className="srn-rec-name">
                                    {rec.display_name || 'Veli'}
                                    <span className="srn-role-tag">Veli</span>
                                  </span>
                                  <span className="srn-rec-sub">
                                    {rec.telefon && (
                                      <>
                                        <Phone size={10.5} />
                                        {fmtPhone(rec.telefon)}
                                      </>
                                    )}
                                    {rec.skip_reason && <span className="srn-skip">{rec.skip_reason}</span>}
                                  </span>
                                </span>
                              </button>
                            );
                          })}

                          {st.recipients.filter(rec => rec.recipient_type === 'ogrenci').map(rec => {
                            const disabled = !!rec.skip_reason;
                            const checked = !disabled && waStudents.includes(st.student_id);
                            return (
                              <button
                                key={`${st.participant_id}-o`}
                                type="button"
                                className={`srn-rec-card${checked ? ' is-checked' : ''}${disabled ? ' is-disabled' : ''}`}
                                disabled={disabled}
                                onClick={() => {
                                  setWaStudents(prev => (
                                    prev.includes(st.student_id)
                                      ? prev.filter(id => id !== st.student_id)
                                      : [...prev, st.student_id]
                                  ));
                                }}
                              >
                                <span className={`srn-check${checked ? ' is-on' : ''}`} aria-hidden>
                                  {checked && <Check size={11} strokeWidth={3} />}
                                </span>
                                <span className="srn-rec-body">
                                  <span className="srn-rec-name">
                                    {rec.display_name || st.full_name}
                                    <span className="srn-role-tag srn-role-student">Öğrenci</span>
                                  </span>
                                  <span className="srn-rec-sub">
                                    {rec.telefon && (
                                      <>
                                        <Phone size={10.5} />
                                        {fmtPhone(rec.telefon)}
                                      </>
                                    )}
                                    {rec.skip_reason && <span className="srn-skip">{rec.skip_reason}</span>}
                                  </span>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}

                  {isSingle && (
                    <div className="srn-single-note">
                      <Info size={13.5} style={{ flexShrink: 0, marginTop: 1 }} />
                      <span>
                        Metin şablonu <strong>İletişim → Bildirim şablonları</strong> alanından yönetilir.
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="srn-preview">
                <div className="srn-preview-head">
                  {preview.supports_ogrenci !== false ? (
                    <div className="srn-preview-tabs" role="tablist" aria-label="Önizleme alıcısı">
                      <button
                        type="button"
                        role="tab"
                        className={previewRole === 'veli' ? 'srn-preview-tab is-active' : 'srn-preview-tab'}
                        aria-selected={previewRole === 'veli'}
                        onClick={() => setPreviewRole('veli')}
                      >
                        <Users size={12.5} />
                        Veli önizleme
                      </button>
                      <button
                        type="button"
                        role="tab"
                        className={previewRole === 'ogrenci' ? 'srn-preview-tab is-active' : 'srn-preview-tab'}
                        aria-selected={previewRole === 'ogrenci'}
                        onClick={() => setPreviewRole('ogrenci')}
                      >
                        <User size={12.5} />
                        Öğrenci önizleme
                      </button>
                    </div>
                  ) : (
                    <span className="srn-preview-caption">Mesaj önizlemesi</span>
                  )}
                </div>

                <ModernWaMockup
                  text={previewText}
                  kurumName="3K Kampüs"
                  roleLabel={previewRole === 'ogrenci' ? 'Öğrenci' : 'Veli'}
                  timeLabel={clock}
                />
              </div>
            </div>

            {sendable > 5 && (
              <div className="srn-speed-bar">
                <div className="srn-speed-label">
                  <ShieldCheck size={15} className="srn-shield-icon" />
                  <span>Anti-spam gönderim hızı</span>
                  <span className="srn-est">~{fmtDuration(estTotalSec)}</span>
                </div>
                <div className="srn-speed-pills" role="radiogroup" aria-label="Gönderim hızı">
                  {(['safe', 'balanced', 'fast'] as SpeedKey[]).map(key => {
                    const cfg = SPEED_PROFILES[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={speed === key}
                        className={`srn-speed-pill${speed === key ? ' is-on' : ''}`}
                        onClick={() => setSpeed(key)}
                      >
                        <strong>
                          {key === 'safe' && <ShieldCheck size={12} />}
                          {key === 'fast' && <Zap size={12} />}
                          {cfg.label}
                        </strong>
                        <small>{cfg.desc}</small>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="srn-footer">
              <div className="srn-foot-meta">
                <span className="srn-selected-pill">
                  <strong>{sendable}</strong> alıcı seçili
                </span>
              </div>
              <div className="srn-foot-actions">
                <button type="button" className="srn-btn" onClick={onClose}>
                  Vazgeç
                </button>
                <button
                  type="button"
                  className="srn-btn srn-btn-primary"
                  onClick={() => void runQueue(buildJobs())}
                  disabled={sendable === 0}
                >
                  <Send size={13.5} />
                  {sendable > 0 ? `Gönderimi Başlat (${sendable})` : 'Gönder'}
                </button>
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="srn-prog-body">
              <div className="srn-prog-hero">
                <div className="srn-ring-wrap">
                  <svg className="srn-ring-svg" viewBox="0 0 92 92">
                    <circle className="srn-ring-track" cx={46} cy={46} r={38} />
                    <circle
                      className={`srn-ring-fill${stage === 'done' && failedCount === 0 ? ' is-good' : stage === 'cancelled' ? ' is-warn' : ''}`}
                      cx={46}
                      cy={46}
                      r={38}
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <span className="srn-ring-label">%{pct}</span>
                </div>

                <div className="srn-prog-summary">
                  <h4>
                    {stage === 'done'
                      ? failedCount > 0
                        ? 'Gönderim kısmen tamamlandı'
                        : 'Tüm mesajlar başarıyla kuyruğa alındı'
                      : stage === 'cancelled'
                        ? 'Gönderim durduruldu'
                        : stage === 'paused'
                          ? 'Gönderim duraklatıldı'
                          : 'Mesajlar güvenle gönderiliyor…'}
                  </h4>
                  <p>{activeStatus}</p>

                  <div className="srn-prog-bar">
                    <div
                      className={`srn-prog-fill${stage === 'done' && failedCount === 0 ? ' is-good' : ''}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="srn-shield-live">
                    <ShieldCheck size={14} className="srn-shield-icon" />
                    <span>
                      {SPEED_PROFILES[speed].label} tempo · Paket {currentChunk}/{totalChunks}
                      {cooldownSec > 0 ? ` · Sonraki pakete ${cooldownSec.toFixed(1)} sn` : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="srn-kpis">
                <div className="srn-kpi is-good">
                  <b>{sentCount}</b>
                  <span>Gönderildi</span>
                </div>
                <div className="srn-kpi is-blue">
                  <b>{remaining}</b>
                  <span>Kalan</span>
                </div>
                <div className={`srn-kpi${failedCount > 0 ? ' is-bad' : ''}`}>
                  <b>{failedCount}</b>
                  <span>Hata / Atlanan</span>
                </div>
                <div className="srn-kpi">
                  <b>{isBusy ? fmtDuration(estRemainingSec) : 'Bitti'}</b>
                  <span>{isBusy ? 'Tahmini Kalan' : 'Durum'}</span>
                </div>
              </div>

              <div className="srn-log-box">
                <div className="srn-log-head">
                  <span>Canlı gönderim akışı</span>
                  <span>{logs.length} kayıt</span>
                </div>
                <div className="srn-log-list">
                  {logs.length === 0 ? (
                    <div className="srn-log-empty">
                      <Loader2 size={14} className="animate-spin" />
                      İlk paket gönderiliyor…
                    </div>
                  ) : (
                    logs.map(item => (
                      <div key={item.key} className={`srn-log-row is-${item.status}`}>
                        <span className="srn-log-icon">
                          {item.status === 'sent' ? <Check size={12} strokeWidth={2.8} /> : <AlertTriangle size={12} />}
                        </span>
                        <span className="srn-log-name">
                          <strong>{item.name}</strong>
                          <small>
                            {item.kind === 'veli' ? 'Veli' : 'Öğrenci'}
                            {item.studentName && item.studentName !== item.name ? ` · ${item.studentName}` : ''}
                            {item.reason ? ` — ${item.reason}` : ''}
                          </small>
                        </span>
                        <span className="srn-log-tag">
                          {item.status === 'sent' ? 'Gönderildi' : 'Hata'}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="srn-footer">
              <div className="srn-foot-meta">
                <span className="srn-selected-pill">
                  <Clock size={12.5} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  {processed} / {totalJobs} işlendi
                </span>
              </div>
              <div className="srn-foot-actions">
                {isBusy ? (
                  <>
                    <button
                      type="button"
                      className="srn-btn"
                      onClick={() => {
                        pausedRef.current = !pausedRef.current;
                        setStage(pausedRef.current ? 'paused' : 'sending');
                      }}
                    >
                      {stage === 'paused' ? <Play size={13.5} /> : <Pause size={13.5} />}
                      {stage === 'paused' ? 'Devam et' : 'Duraklat'}
                    </button>
                    <button
                      type="button"
                      className="srn-btn srn-btn-danger"
                      onClick={() => {
                        cancelRef.current = true;
                        pausedRef.current = false;
                      }}
                    >
                      <Square size={12} />
                      Durdur
                    </button>
                  </>
                ) : (
                  <>
                    {failedJobs.length > 0 && (
                      <button
                        type="button"
                        className="srn-btn"
                        onClick={() => void runQueue(failedJobs)}
                      >
                        <RotateCcw size={13.5} />
                        Hatalıları tekrar dene ({failedJobs.length})
                      </button>
                    )}
                    <button type="button" className="srn-btn srn-btn-primary" onClick={onClose}>
                      Kapat
                    </button>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
