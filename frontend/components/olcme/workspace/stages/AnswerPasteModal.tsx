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
  currentAnswers,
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
  currentAnswers?: Map<number, AnswerChoice>;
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

  /* Canlı Önizleme: Bölüm bazlı değişen / yeni / eksik cevap özeti */
  const previewGroups = useMemo(() => {
    if (!draft.trim()) return [];
    const targetSet = new Set(targetQuestions);
    const parsedByQ = new Map<number, string>();
    targetQuestions.forEach((q, i) => {
      if (parsed[i]) parsedByQ.set(q, parsed[i]);
    });
    const scopedSecs = scope === 'all' ? sections : sections.filter(s => s.id === scope);
    return scopedSecs.map(sec => {
      const items: { q: number; next: string; prev: string; kind: 'same' | 'new' | 'changed' | 'missing' }[] = [];
      for (let q = sec.question_start; q <= sec.question_end; q += 1) {
        if (!targetSet.has(q)) continue;
        const next = parsedByQ.get(q) || '';
        const prev = currentAnswers?.get(q) || '';
        const kind = !next ? 'missing' : !prev ? 'new' : prev === next ? 'same' : 'changed';
        items.push({ q, next, prev, kind });
      }
      const changed = items.filter(i => i.kind === 'changed').length;
      const missing = items.filter(i => i.kind === 'missing').length;
      return { sec, items, changed, missing };
    }).filter(g => g.items.length > 0);
  }, [draft, parsed, targetQuestions, sections, scope, currentAnswers]);

  const changedTotal = useMemo(
    () => previewGroups.reduce((sum, g) => sum + g.changed, 0),
    [previewGroups],
  );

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
      <div className={a.modal} style={{ width: 'min(640px, calc(100vw - 24px))' }} role="dialog" aria-modal="true" aria-label="Toplu cevap yapıştır">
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
            style={{ minHeight: 136 }}
            value={draft}
            onChange={e => setDraft(e.target.value)}
            placeholder={'ABCDEABCDE...\nveya\n1-A\n2-C'}
            autoFocus
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span
              className={
                readCount === targetQuestions.length && targetQuestions.length > 0 && extraCount === 0
                  ? a.pasteCountOk
                  : a.pasteCountWarn
              }
            >
              {draft.trim()
                ? `${readCount} cevap okundu / ${targetQuestions.length} soru${changedTotal ? ` · ${changedTotal} değişiklik` : ''}${extraCount ? ` · ${extraCount} fazla` : ''}`
                : `${targetQuestions.length} soru bekleniyor · İptal için İPTAL veya X`}
            </span>
          </div>

          {previewGroups.length > 0 && (
            <div className={a.previewWrap} aria-label="Yapıştırma önizlemesi">
              <div className={a.previewLegend}>
                <span><i className={`${a.pvDot} ${a.pvDotNew}`} /> Yeni</span>
                <span><i className={`${a.pvDot} ${a.pvDotChanged}`} /> Değişecek</span>
                <span><i className={`${a.pvDot} ${a.pvDotMissing}`} /> Eksik</span>
              </div>
              {previewGroups.map(({ sec, items, changed, missing }) => (
                <div key={sec.id} className={a.previewSec}>
                  <div className={a.previewSecHead}>
                    <strong>{sec.name} ({sec.question_start}–{sec.question_end})</strong>
                    <span>
                      {changed > 0 && <b className={a.pvTextWarn}>{changed} değişir</b>}
                      {changed > 0 && missing > 0 && ' · '}
                      {missing > 0 && <b className={a.pvTextBad}>{missing} eksik</b>}
                      {changed === 0 && missing === 0 && <b className={a.pvTextOk}>Tam</b>}
                    </span>
                  </div>
                  <div className={a.previewChips}>
                    {items.map(it => {
                      const label = it.next === 'INVALID' ? 'İ' : it.next === 'EMPTY' ? 'B' : (it.next || '?');
                      const prevLabel = it.prev === 'INVALID' ? 'İ' : it.prev === 'EMPTY' ? 'B' : it.prev;
                      const cls = it.kind === 'changed'
                        ? a.pvChipChanged
                        : it.kind === 'new'
                          ? a.pvChipNew
                          : it.kind === 'missing'
                            ? a.pvChipMissing
                            : '';
                      return (
                        <span
                          key={it.q}
                          className={`${a.pvChip} ${cls}`}
                          title={
                            it.kind === 'changed'
                              ? `Soru ${it.q}: ${prevLabel} → ${label}`
                              : it.kind === 'missing'
                                ? `Soru ${it.q}: cevap bulunamadı`
                                : `Soru ${it.q}: ${label}`
                          }
                        >
                          <small>{it.q}</small>
                          <b>{label}</b>
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={a.modalFoot}>
          <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={onClose}>
            Vazgeç
          </button>
          <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={!draft.trim()} onClick={handleApply}>
            {changedTotal > 0 ? `Uygula (${changedTotal} değişiklik)` : 'Uygula'}
          </button>
        </div>
      </div>
    </div>
  );
}
