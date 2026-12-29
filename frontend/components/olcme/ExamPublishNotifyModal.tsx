'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Search, Send, Users, X } from 'lucide-react';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import { fetchCampaign, isCampaignActive, type CampaignItem } from '@/lib/communication-api';
import { analysisApi, examApi, type KarneBulkProgress } from './api';
import type { ExamPublishPreview, ExamRecipientOptions } from './types';
import LiveSendProgress from './LiveSendProgress';
import s from './publishStudio.module.css';

type Props = {
  examId: number;
  examName: string;
  kind: 'karne' | 'answer_key';
  kindLabel: string;
  initialSelection?: ExamRecipientOptions;
  onSelectionSave?: (options: ExamRecipientOptions) => void;
  onClose: () => void;
  onSent: (sent: number, campaignId?: string | null) => void;
};

type ViewFilter = 'all' | 'ready' | 'blocked';

function rowKey(answerId: number | null, studentId: number | null) {
  return `${answerId ?? 'a'}:${studentId ?? 's'}`;
}

export default function ExamPublishNotifyModal({
  examId,
  examName,
  kind,
  kindLabel,
  initialSelection,
  onSelectionSave,
  onClose,
  onSent,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<ExamPublishPreview | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [excludedStudents, setExcludedStudents] = useState<Set<number>>(new Set(initialSelection?.excluded_student_ids || []));
  const [excludedVelis, setExcludedVelis] = useState<Set<number>>(new Set(initialSelection?.excluded_veli_ids || []));
  const [search, setSearch] = useState('');
  const [view, setView] = useState<ViewFilter>('all');
  const [includeVeli, setIncludeVeli] = useState(initialSelection?.include_veli ?? true);
  const [includeStudent, setIncludeStudent] = useState(initialSelection?.include_student ?? true);
  const [campaignId, setCampaignId] = useState<string | null>(null);
  const [isQueuedKarne, setIsQueuedKarne] = useState(false);
  const [queueProgress, setQueueProgress] = useState<KarneBulkProgress | null>(null);
  const [sentCount, setSentCount] = useState(0);
  const [live, setLive] = useState<CampaignItem | null>(null);

  useEffect(() => { setMounted(true); }, []);
  useModalScrollLock(mounted);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const data = await examApi.publishPreview(examId, kind);
        if (!cancelled) {
          setPreview(data);
          setExcluded(new Set());
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Alıcı listesi yüklenemedi');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [examId, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sending, onClose]);

  useEffect(() => {
    if (!campaignId) return;
    let stop = false;
    const tick = async () => {
      try {
        const [row, progRes] = await Promise.all([
          fetchCampaign(campaignId),
          isQueuedKarne
            ? analysisApi.karneNotifyBulkProgress(examId).catch(() => null)
            : Promise.resolve(null),
        ]);
        if (!stop) setLive(row);
        const prog = progRes?.success ? progRes.data ?? null : null;
        if (!stop && prog) setQueueProgress(prog);
        const queueRunning = Boolean(isQueuedKarne && prog?.state === 'running');
        if (isQueuedKarne && prog?.state === 'error' && !isCampaignActive(row.status)) {
          return false;
        }
        return queueRunning || isCampaignActive(row.status);
      } catch {
        return true;
      }
    };
    let timer = 0;
    tick().then(again => {
      if (stop || !again) return;
      timer = window.setInterval(async () => {
        const more = await tick();
        if (!more) window.clearInterval(timer);
      }, 2000);
    });
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [campaignId, examId, isQueuedKarne]);

  const students = useMemo(() => preview?.students ?? [], [preview]);

  const selectedStudents = useMemo(
    () => students.filter(st => !excluded.has(rowKey(st.answer_id, st.student_id))),
    [students, excluded],
  );

  const selectedVeliIds = useMemo(() => {
    if (!includeVeli) return [];
    const ids: number[] = [];
    for (const st of selectedStudents) {
      for (const rec of st.recipients) {
        if (rec.recipient_type === 'veli' && rec.veli_id && !rec.skip_reason && !excludedVelis.has(rec.veli_id)) {
          ids.push(rec.veli_id);
        }
      }
    }
    return ids;
  }, [selectedStudents, includeVeli, excludedVelis]);

  const selectedStudentRecipientCount = useMemo(() => {
    if (!includeStudent) return 0;
    return selectedStudents.filter(st =>
      !excludedStudents.has(st.student_id || 0)
      && st.recipients.some(r => r.recipient_type === 'ogrenci' && !r.skip_reason),
    ).length;
  }, [selectedStudents, includeStudent, excludedStudents]);

  const sendable = selectedVeliIds.length + selectedStudentRecipientCount;

  const readyCount = useMemo(
    () => students.filter(st => st.recipients.some(r => !r.skip_reason)).length,
    [students],
  );
  const blockedCount = students.length - readyCount;

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase('tr-TR');
    return students.filter(st => {
      const blocked = st.recipients.every(r => r.skip_reason);
      if (view === 'ready' && blocked) return false;
      if (view === 'blocked' && !blocked) return false;
      if (!q) return true;
      const hay = `${st.full_name} ${st.recipients.map(r => `${r.display_name} ${r.telefon}`).join(' ')}`.toLocaleLowerCase('tr-TR');
      return hay.includes(q);
    });
  }, [students, search, view]);

  const toggleStudent = (key: string) => {
    setExcluded(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleRecipient = (id: number, type: string) => {
    const setter = type === 'veli' ? setExcludedVelis : setExcludedStudents;
    setter(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selection = (): ExamRecipientOptions => {
    const stSet = new Set(excludedStudents);
    const vSet = new Set(excludedVelis);
    for (const st of students) {
      if (!excluded.has(rowKey(st.answer_id, st.student_id))) continue;
      if (st.student_id) stSet.add(st.student_id);
      for (const rec of st.recipients) if (rec.veli_id) vSet.add(rec.veli_id);
    }
    return {
      include_veli: includeVeli,
      include_student: includeStudent,
      excluded_student_ids: [...stSet],
      excluded_veli_ids: [...vSet],
    };
  };

  const send = async () => {
    if (!preview || (!includeVeli && !includeStudent) || sendable === 0) return;
    setSending(true);
    setError('');
    try {
      const res = await examApi.publishSendNow(examId, kind, {
        ...selection(),
        veli_ids: includeVeli ? selectedVeliIds : [],
        student_ids: selectedStudents.map(st => st.student_id).filter((id): id is number => typeof id === 'number'),
        answer_ids: selectedStudents.map(st => st.answer_id).filter((id): id is number => typeof id === 'number'),
        background: kind === 'karne',
        expected_recipients: sendable,
      });
      if (!res.ok && res.error) {
        setError(res.error);
        return;
      }
      if (res.async) {
        if (res.already && !res.campaign_id) {
          setError('Bu sınav için karne gönderimi zaten devam ediyor.');
          return;
        }
        setIsQueuedKarne(true);
        setSentCount(sendable);
        setCampaignId(res.campaign_id || null);
        onSent(res.queued || sendable, res.campaign_id);
        return;
      }
      if (!res.sent) {
        setError(res.errors?.[0] || 'Gönderilemedi. WhatsApp hattı veya şablon bağını kontrol edin.');
        return;
      }
      setIsQueuedKarne(false);
      setSentCount(res.sent);
      setCampaignId(res.campaign_id || null);
      onSent(res.sent, res.campaign_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gönderilemedi');
    } finally {
      setSending(false);
    }
  };

  if (!mounted) return null;

  const isSelectionOnly = Boolean(onSelectionSave);

  return createPortal(
    <div className={s.overlay} onClick={e => { if (e.target === e.currentTarget && !sending) onClose(); }}>
      <div className={s.modal} role="dialog" aria-modal="true" aria-labelledby="epn-title" onClick={e => e.stopPropagation()}>
        <header className={s.head}>
          <div className={s.headLeft}>
            <span className={s.iconTile}>{isSelectionOnly ? <Users size={17} /> : <Send size={17} />}</span>
            <div>
              <h3 id="epn-title" className={s.title}>
                {kindLabel} — {isSelectionOnly ? 'Alıcı Seçimi' : 'Toplu WhatsApp Gönder'}
              </h3>
              <p className={s.subtitle}>
                {examName}{!loading ? ` · ${sendable} alıcı seçili` : ''}
              </p>
            </div>
          </div>
          <button type="button" className={s.closeBtn} onClick={onClose} disabled={sending} aria-label="Kapat">
            <X size={16} />
          </button>
        </header>

        {campaignId ? (
          <LiveSendProgress
            title={
              isQueuedKarne && queueProgress?.state === 'error'
                ? 'Gönderim durdu'
                : isQueuedKarne && queueProgress?.state === 'running'
                  ? `${kindLabel} hazırlanıyor ve gönderiliyor (${queueProgress.students_done}/${queueProgress.students_total || '?'})`
                  : !live || isCampaignActive(live.status)
                    ? `${kindLabel} gönderiliyor`
                    : (live.failed_count ?? 0) > 0
                      ? 'Gönderim kısmen tamamlandı'
                      : 'Gönderim tamamlandı'
            }
            subtitle={examName}
            total={live?.total_recipients ?? sentCount}
            queued={sentCount}
            sent={live?.sent_count ?? 0}
            delivered={live?.delivered_count ?? 0}
            read={live?.read_count ?? 0}
            failed={live?.failed_count ?? 0}
            active={
              isQueuedKarne
                ? (queueProgress?.state === 'running' || !live || isCampaignActive(live.status))
                : (!live || isCampaignActive(live.status))
            }
            errorText={
              isQueuedKarne && queueProgress?.state === 'error'
                ? (queueProgress.error || 'Karne gönderimi tamamlanamadı.')
                : undefined
            }
            campaignId={campaignId}
            note="Gönderim WhatsApp hız sınırlarına uygun olarak arka planda sürer. Pencereyi kapatsanız bile işlem devam eder."
            onClose={onClose}
          />
        ) : loading ? (
          <div className={s.state}>
            <Loader2 size={22} />
            <span>Alıcı listesi hazırlanıyor…</span>
          </div>
        ) : (
          <>
            {error && <div className={s.error} role="alert">{error}</div>}
            <div className={s.controls}>
              <div className={s.segment} role="group" aria-label="Alıcı türü">
                {([
                  { label: 'Her ikisi', student: true, veli: true },
                  { label: 'Yalnız Veli', student: false, veli: true },
                  { label: 'Yalnız Öğrenci', student: true, veli: false },
                ]).map(mode => {
                  const active = includeStudent === mode.student && includeVeli === mode.veli;
                  return (
                    <button
                      key={mode.label}
                      type="button"
                      aria-pressed={active}
                      className={`${s.segBtn} ${active ? s.segOn : ''}`}
                      disabled={sending}
                      onClick={() => { setIncludeStudent(mode.student); setIncludeVeli(mode.veli); }}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>

              <div className={s.searchBox}>
                <Search size={14} />
                <input
                  type="text"
                  role="searchbox"
                  placeholder="Öğrenci veya veli ara…"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  aria-label="Alıcılarda ara"
                />
                {search && (
                  <button type="button" className={s.clearBtn} onClick={() => setSearch('')} aria-label="Temizle">
                    <X size={11} />
                  </button>
                )}
              </div>

              <div className={s.chips}>
                <button type="button" className={`${s.chip} ${view === 'all' ? s.chipOn : ''}`} onClick={() => setView('all')}>
                  Tümü {students.length}
                </button>
                <button type="button" className={`${s.chip} ${view === 'ready' ? s.chipOn : ''}`} onClick={() => setView('ready')}>
                  Hazır {readyCount}
                </button>
                {blockedCount > 0 && (
                  <button type="button" className={`${s.chip} ${view === 'blocked' ? s.chipOn : ''}`} onClick={() => setView('blocked')}>
                    Eksik {blockedCount}
                  </button>
                )}
              </div>
            </div>

            <div className={`${s.body} ${isSelectionOnly ? s.bodyFull : ''}`}>
              <div className={s.listPane}>
                {filtered.length === 0 && (
                  <div className={s.state}>
                    {students.length === 0 ? 'Gönderilecek öğrenci yok.' : 'Aramaya uyan alıcı bulunamadı.'}
                  </div>
                )}
                {filtered.map(st => {
                  const key = rowKey(st.answer_id, st.student_id);
                  const blocked = st.recipients.every(r => r.skip_reason);
                  const checked = !blocked && !excluded.has(key);
                  return (
                    <div key={key} className={`${s.groupCard} ${blocked ? s.groupBlocked : ''}`}>
                      <label className={s.groupHead}>
                        <span className={s.groupHeadLeft}>
                          <input
                            type="checkbox"
                            className={s.checkbox}
                            disabled={blocked || sending}
                            checked={checked}
                            onChange={() => toggleStudent(key)}
                          />
                          <span>{st.full_name}</span>
                        </span>
                        <span className={s.groupHint}>Grubu dahil et</span>
                      </label>
                      <div className={s.recRows}>
                        {st.recipients.map((rec, idx) => {
                          const isVeli = rec.recipient_type === 'veli';
                          const id = isVeli ? rec.veli_id : st.student_id;
                          const included = isVeli ? includeVeli : includeStudent;
                          const removed = isVeli ? excludedVelis : excludedStudents;
                          const disabled = !id || Boolean(rec.skip_reason) || sending || !checked || !included;
                          const recChecked = Boolean(id) && included && checked && !rec.skip_reason && !removed.has(id as number);
                          return (
                            <label key={`${key}-${rec.recipient_type}-${id}-${idx}`} className={`${s.recRow} ${disabled ? s.recDisabled : ''}`}>
                              <input
                                type="checkbox"
                                className={s.checkbox}
                                disabled={disabled}
                                checked={recChecked}
                                onChange={() => { if (id) toggleRecipient(id, rec.recipient_type); }}
                              />
                              <span className={`${s.rolePill} ${isVeli ? s.roleVeli : s.roleStudent}`}>
                                {isVeli ? 'Veli' : 'Öğrenci'}
                              </span>
                              <span className={s.recMain}>
                                <span className={s.recName}>{rec.display_name || st.full_name}</span>
                                {rec.telefon && <span className={s.recPhone}>{rec.telefon}</span>}
                                {rec.skip_reason && <span className={s.skipReason}>· {rec.skip_reason}</span>}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {!isSelectionOnly && (
                <aside className={s.previewPane}>
                  <span className={s.paneLabel}>Mesaj Önizleme</span>
                  <div className={s.waPhone}>
                    <div className={s.waHead}>{examName || '3K Kampüs'}</div>
                    <div className={s.waCanvas}>
                      <div className={s.waBubble}>
                        <div className={s.waDoc}>
                          <span className={s.waPdf}>PDF</span>
                          <span>{kindLabel}</span>
                        </div>
                        {preview?.preview_body || `${examName} ${kindLabel.toLocaleLowerCase('tr-TR')} ektedir.`}
                      </div>
                    </div>
                  </div>

                  <div className={s.statBox}>
                    <div className={s.statLine}><span>Veli mesajı</span><strong>{selectedVeliIds.length}</strong></div>
                    <div className={s.statLine}><span>Öğrenci mesajı</span><strong>{selectedStudentRecipientCount}</strong></div>
                    <div className={s.statLine}><span>Toplam gönderim</span><strong>{sendable}</strong></div>
                  </div>

                  <div className={s.spamHint}>
                    Kuyruk sistemi WhatsApp spama düşmemek için mesajları güvenli hızda sırayla iletir; gönderim başladıktan sonra canlı ilerlemeyi görebilirsiniz.
                  </div>
                </aside>
              )}
            </div>

            <footer className={s.foot}>
              <span className={s.footMeta}>{sendable} alıcı seçili</span>
              <div className={s.footActions}>
                <button type="button" className={s.btnGhost} onClick={onClose} disabled={sending}>Vazgeç</button>
                <button
                  type="button"
                  className={s.btnPrimary}
                  onClick={isSelectionOnly ? () => { onSelectionSave?.(selection()); onClose(); } : send}
                  disabled={sending || (!isSelectionOnly && sendable === 0) || (!includeVeli && !includeStudent)}
                >
                  {isSelectionOnly ? 'Seçimi uygula' : sending ? 'Kuyruğa alınıyor…' : `${sendable} alıcıya gönder`}
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
