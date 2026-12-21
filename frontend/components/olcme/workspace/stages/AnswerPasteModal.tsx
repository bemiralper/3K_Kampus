'use client';

import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { AnswerChoice, ExamSection } from '../../types';
import { parsePastedAnswers } from '../../booklet-choice-audit';
import { WsSelect } from '../controls/WsControls';
import w from '../theme.module.css';
import a from './answerStudio.module.css';

export default function AnswerPasteModal({
  bookletLabel,
  scope,
  sections,
  order,
  questionNumbersBySection,
  onScopeChange,
  onApply,
  onClose,
  onError,
}: {
  bookletLabel: 'A' | 'B' | 'C' | 'D';
  scope: number | 'all';
  sections: ExamSection[];
  order: number[];
  questionNumbersBySection: (secId: number) => number[];
  onScopeChange: (next: number | 'all') => void;
  onApply: (qToAns: Map<number, AnswerChoice>, label: string) => void;
  onClose: () => void;
  onError: (msg: string) => void;
}) {
  const [draft, setDraft] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const targetQuestions = useMemo(() => {
    if (scope === 'all') return order;
    return questionNumbersBySection(scope);
  }, [scope, order, questionNumbersBySection]);

  const parsed = useMemo(() => {
    if (!draft.trim()) return [];
    const direct = parsePastedAnswers(draft, targetQuestions);
    // Tek bölümde (ör. Tarih-1: 25–34) numaralı 1-A, 2-B yapıştırıldıysa bölüm içi 1..N eşle.
    if (
      scope !== 'all'
      && targetQuestions.length > 0
      && targetQuestions[0] > 1
      && direct.filter(Boolean).length === 0
    ) {
      return parsePastedAnswers(draft, targetQuestions.map((_, i) => i + 1));
    }
    return direct;
  }, [draft, scope, targetQuestions]);

  const readCount = parsed.filter(Boolean).length;
  const extraCount = Math.max(0, parsed.length - targetQuestions.length);

  const handleApply = () => {
    if (!readCount) {
      onError('Tanınan cevap yok. A–E, İPTAL veya BOŞ yazın.');
      return;
    }
    const qToAns = new Map<number, AnswerChoice>();
    targetQuestions.forEach((q, i) => {
      const ans = parsed[i];
      if (ans) qToAns.set(q, ans as AnswerChoice);
    });
    const label = scope === 'all'
      ? `${bookletLabel} kitapçığına`
      : `${sections.find(s => s.id === scope)?.name ?? ''} (${bookletLabel})`;
    onApply(qToAns, label);
    onClose();
  };

  return (
    <div
      className={a.modalBackdrop}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className={a.modal} role="dialog" aria-modal="true" aria-label="Toplu cevap yapıştır">
        <div className={a.modalHead}>
          <div className={a.modalHeadTitle}>
            <strong>{bookletLabel} Kitapçığı · Toplu Cevap Yapıştır</strong>
            <small>
              {targetQuestions.length} soru · Boşluksuz (ABCDE), Excel sütunu veya numaralı (1-A)
            </small>
          </div>
          <button type="button" className={w.btnGhostIcon} onClick={onClose} aria-label="Kapat">
            <X size={15} />
          </button>
        </div>

        <div className={a.modalBody}>
          <div className={w.field}>
            <span className={w.label}>Kapsam</span>
            <WsSelect
              ariaLabel="Cevap yapıştırma kapsamı"
              value={scope === 'all' ? 'all' : String(scope)}
              options={[
                { value: 'all', label: `Tüm sınav · ${order.length} soru` },
                ...sections.map(sec => ({
                  value: String(sec.id),
                  label: `${sec.name} · ${sec.question_start}–${sec.question_end}`,
                })),
              ]}
              onChange={v => onScopeChange(v === 'all' ? 'all' : Number(v))}
            />
          </div>

          <textarea
            className={a.pasteArea}
            style={{ minHeight: 190 }}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder={'ABCDEABCDE...\nveya\n1-A\n2-C'}
            autoFocus
          />

          <span
            className={
              readCount === targetQuestions.length && targetQuestions.length > 0 && extraCount === 0
                ? a.pasteCountOk
                : a.pasteCountWarn
            }
          >
            {draft.trim()
              ? `${readCount} cevap okundu / ${targetQuestions.length} soru${extraCount ? ` · ${extraCount} fazla` : ''}`
              : `${targetQuestions.length} soru bekleniyor · İptal için İPTAL veya X`}
          </span>
        </div>

        <div className={a.modalFoot}>
          <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={onClose}>
            Vazgeç
          </button>
          <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={!draft.trim()} onClick={handleApply}>
            Uygula
          </button>
        </div>
      </div>
    </div>
  );
}
