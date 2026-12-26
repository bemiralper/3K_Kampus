'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Edit3,
  Loader2,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import { uploadApi } from '../../../api';
import type { BookletSuspect, StudentOpticalSheet } from '../../../types';
import { WsAvatar } from '../../controls/WsControls';
import w from '../../theme.module.css';
import u from './uploadStudio.module.css';

interface Props {
  examId: number;
  answerId: number | null;
  bookletChoices: string[];
  suspect?: BookletSuspect | null;
  onClose: () => void;
  onSaved: (sheet: StudentOpticalSheet, sectionNets: Record<string, number>) => void;
}

const CHOICES = ['A', 'B', 'C', 'D', 'E'] as const;

function fmtNet(v: number) {
  return v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export default function OpticalSheetModal({
  examId,
  answerId,
  bookletChoices,
  suspect,
  onClose,
  onSaved,
}: Props) {
  const [sheet, setSheet] = useState<StudentOpticalSheet | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string>>({});
  const [draftBooklet, setDraftBooklet] = useState('');
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!answerId) return;
    let alive = true;
    setLoading(true);
    setError('');
    setEditMode(false);
    setDraftAnswers({});
    uploadApi.studentSheet(examId, answerId)
      .then(data => {
        if (!alive) return;
        setSheet(data);
        setDraftBooklet(data.booklet || '');
      })
      .catch(err => {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Sanal optik form yüklenemedi.');
      })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [examId, answerId]);

  useEffect(() => {
    if (!answerId) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [answerId, onClose]);

  const dirtyCount = useMemo(() => {
    if (!sheet) return 0;
    const bookletChanged = draftBooklet && draftBooklet !== (sheet.booklet || '');
    return Object.keys(draftAnswers).length + (bookletChanged ? 1 : 0);
  }, [sheet, draftAnswers, draftBooklet]);

  if (!answerId || typeof document === 'undefined') return null;

  const setBubble = (qNo: number, currentOriginal: string, val: string) => {
    const next = val === (draftAnswers[String(qNo)] ?? currentOriginal) ? '' : val;
    setDraftAnswers(prev => {
      const copy = { ...prev };
      if (next === currentOriginal) delete copy[String(qNo)];
      else copy[String(qNo)] = next;
      return copy;
    });
  };

  const handleSave = async (overrideBooklet?: string) => {
    if (!sheet) return;
    setSaving(true);
    setError('');
    try {
      const payload: { answers?: Record<string, string>; booklet?: string } = {};
      if (Object.keys(draftAnswers).length > 0) payload.answers = draftAnswers;
      const targetBooklet = overrideBooklet ?? (draftBooklet !== sheet.booklet ? draftBooklet : undefined);
      if (targetBooklet) payload.booklet = targetBooklet;
      const res = await uploadApi.updateStudentAnswers(examId, sheet.id, payload);
      setSheet(res.sheet);
      setDraftAnswers({});
      setDraftBooklet(res.sheet.booklet || '');
      setEditMode(false);
      onSaved(res.sheet, res.section_nets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Değişiklikler kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const copyRawIdentity = () => {
    if (!sheet) return;
    const txt = [sheet.raw_student_id, sheet.raw_tc_kimlik, sheet.raw_student_name].filter(Boolean).join(' | ');
    void navigator.clipboard?.writeText(txt).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  const titleName = sheet?.matched_student_name || sheet?.raw_student_name || 'Sanal Optik Form';

  return createPortal(
    <div
      className={`${w.wsTokens} ${u.modalBackdrop}`}
      role="dialog"
      aria-modal="true"
      aria-label="Sanal optik form"
      onMouseDown={onClose}
    >
      <div className={`${u.modal} ${u.modalWide}`} onMouseDown={e => e.stopPropagation()}>
        <header className={u.modalHead}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
            <WsAvatar name={titleName} size={38} />
            <div style={{ minWidth: 0 }}>
              <h3 className={u.modalTitle}>{titleName}</h3>
              <span className={u.modalSub}>
                {sheet ? (
                  <>
                    {[
                      sheet.raw_student_id ? `No ${sheet.raw_student_id}` : '',
                      sheet.raw_tc_kimlik ? `TC ${sheet.raw_tc_kimlik}` : '',
                      sheet.booklet ? `${sheet.booklet} kitapçığı` : '',
                    ].filter(Boolean).join(' · ')}
                  </>
                ) : 'Yükleniyor…'}
              </span>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {sheet && !sheet.is_dual_dat && (
              <button
                type="button"
                className={`${w.btn} ${w.btnSm}`}
                onClick={() => {
                  if (editMode) {
                    setEditMode(false);
                    setDraftAnswers({});
                    setDraftBooklet(sheet.booklet || '');
                  } else {
                    setEditMode(true);
                  }
                }}
              >
                {editMode ? <RotateCcw size={13} /> : <Edit3 size={13} />}
                <span>{editMode ? 'Vazgeç' : 'Düzenle'}</span>
              </button>
            )}
            <button type="button" className={w.btnGhostIcon} onClick={onClose} aria-label="Kapat">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className={u.modalBody}>
          {loading ? (
            <div className={u.emptySessions}>
              <Loader2 size={20} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
              <span>Optik cevap kâğıdı hazırlanıyor…</span>
            </div>
          ) : error ? (
            <div className={`${u.banner} ${u.bannerBad}`}>
              <span className={u.bannerText}>{error}</span>
            </div>
          ) : sheet && (
            <>
              {/* Canlı özet şeridi */}
              <div className={u.sheetSummary}>
                <div className={u.sheetStats}>
                  <span className={u.sheetStat}><em className={u.dotOk} /> <strong>{sheet.total_correct}</strong> Doğru</span>
                  <span className={u.sheetStat}><em className={u.dotBad} /> <strong>{sheet.total_wrong}</strong> Yanlış</span>
                  <span className={u.sheetStat}><em className={u.dotMuted} /> <strong>{sheet.total_empty}</strong> Boş</span>
                  <span className={`${u.sheetStat} ${u.sheetStatNet}`}><strong>{fmtNet(sheet.total_net)}</strong> Net</span>
                </div>
                <button type="button" className={u.auditActionBtn} onClick={copyRawIdentity} title="Ham kimlik bilgisini kopyala">
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copied ? 'Kopyalandı' : 'Ham bilgi'}</span>
                </button>
              </div>

              {/* Kitapçık uyuşmazlık uyarısı */}
              {suspect && !sheet.is_dual_dat && (
                <div className={`${u.banner} ${u.bannerWarn}`} style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className={u.bannerText}>
                    Bu öğrenci <strong>{suspect.current_booklet}</strong> kitapçığıyla <strong>{fmtNet(suspect.current_net)}</strong> net alıyor;
                    <strong> {suspect.suggested_booklet}</strong> ile <strong>{fmtNet(suspect.suggested_net)}</strong> net (<strong>+{fmtNet(suspect.diff)}</strong>).
                  </span>
                  <button
                    type="button"
                    className={`${w.btnPrimary} ${w.btnSm}`}
                    disabled={saving}
                    onClick={() => void handleSave(suspect.suggested_booklet)}
                  >
                    {suspect.suggested_booklet}&apos;ye çevir
                  </button>
                </div>
              )}

              {/* Düzenleme modunda kitapçık seçici */}
              {editMode && bookletChoices.length > 0 && !sheet.is_dual_dat && (
                <div className={u.sheetBookletRow}>
                  <span className={u.cardMeta}>Kitapçık:</span>
                  {bookletChoices.map(b => (
                    <button
                      key={b}
                      type="button"
                      className={`${u.chip} ${(draftBooklet || sheet.booklet) === b ? u.chipOn : ''}`}
                      onClick={() => setDraftBooklet(b)}
                    >
                      {b}
                    </button>
                  ))}
                  <span className={u.cardMeta} style={{ marginLeft: 'auto' }}>
                    Düzeltmek için baloncuklara tıklayın (aynı şıkka tekrar tıklamak boşaltır).
                  </span>
                </div>
              )}

              {/* Bölüm bazlı baloncuk ızgarası */}
              <div className={u.sheetSections}>
                {sheet.sections.map(sec => (
                  <div key={sec.id} className={u.sheetSection}>
                    <div className={u.sheetSecHead}>
                      <span className={u.sheetSecTitle}>
                        {sec.name} <small>({sec.question_start}–{sec.question_end})</small>
                      </span>
                      <span className={u.sheetSecMeta}>
                        {sec.correct}D · {sec.wrong}Y · {sec.empty}B · <strong>{fmtNet(sec.net)} net</strong>
                      </span>
                    </div>
                    <div className={u.sheetGrid}>
                      {sec.items.map(item => {
                        const edited = String(item.q) in draftAnswers;
                        const shown = edited ? draftAnswers[String(item.q)] : item.given;
                        const cls = edited
                          ? u.qRowEdited
                          : item.result === 'correct'
                            ? u.qRowOk
                            : item.result === 'wrong'
                              ? u.qRowBad
                              : item.result === 'cancelled'
                                ? u.qRowCancel
                                : u.qRowEmpty;
                        return (
                          <div key={item.q} className={`${u.qRow} ${cls}`}>
                            <span className={u.qNum}>{item.local_q}</span>
                            <div className={u.bubbles}>
                              {CHOICES.map(ch => {
                                const isGiven = shown === ch;
                                const isKey = !editMode && item.result === 'wrong' && item.correct === ch;
                                return (
                                  <button
                                    key={ch}
                                    type="button"
                                    disabled={!editMode || saving}
                                    className={`${u.bubble} ${
                                      isGiven
                                        ? (edited
                                            ? u.bubbleEdited
                                            : item.result === 'correct'
                                              ? u.bubbleOk
                                              : item.result === 'wrong'
                                                ? u.bubbleBad
                                                : u.bubbleFill)
                                        : isKey
                                          ? u.bubbleKey
                                          : ''
                                    }`}
                                    onClick={() => setBubble(item.q, item.given, ch)}
                                    title={`Soru ${item.q}${item.correct ? ` · Doğru: ${item.correct}` : ''}`}
                                  >
                                    {ch}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <footer className={u.modalFoot}>
          <div className={u.sheetLegend}>
            <span><em className={u.dotOk} /> Doğru</span>
            <span><em className={u.dotBad} /> Yanlış</span>
            <span><em className={u.dotKey} /> Anahtar</span>
            <span><em className={u.dotMuted} /> Boş</span>
          </div>
          <div className={u.modalFootRight}>
            <button type="button" className={w.btn} onClick={onClose}>Kapat</button>
            {editMode && (
              <button
                type="button"
                className={w.btnPrimary}
                disabled={saving || dirtyCount === 0}
                onClick={() => void handleSave()}
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                <span>Kaydet ve skorla{dirtyCount > 0 ? ` (${dirtyCount})` : ''}</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
