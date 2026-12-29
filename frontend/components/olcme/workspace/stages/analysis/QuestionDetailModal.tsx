'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { X } from 'lucide-react';
import { useModalScrollLock } from '@/hooks/useModalScrollLock';
import type { QuestionAnalysis } from '../../../types';
import { fmt, fmtPct } from '../../../../../app/admin/olcme-degerlendirme/[examId]/analysis-utils';
import q from './questionsStudio.module.css';

interface Props {
  question: QuestionAnalysis;
  bookletLabel?: string;
  onClose: () => void;
}

const CHOICES = ['A', 'B', 'C', 'D', 'E'] as const;

export default function QuestionDetailModal({ question, bookletLabel, onClose }: Props) {
  useModalScrollLock(true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const answered = question.answered_count ?? Object.values(question.choices).reduce<number>((sum, n) => sum + Number(n || 0), 0);
  const data = [
    ...CHOICES.map(ch => {
      const count = question.choices[ch] ?? 0;
      return {
        label: ch,
        count,
        pct: answered > 0 ? Math.round((count / answered) * 100) : 0,
        role: ch === question.correct_answer ? 'correct' : ch === question.top_distractor ? 'distractor' : 'other',
      };
    }),
    {
      label: 'Boş',
      count: question.choices.EMPTY ?? 0,
      pct: answered > 0 ? Math.round(((question.choices.EMPTY ?? 0) / answered) * 100) : 0,
      role: 'empty',
    },
  ];

  const discLabel = question.discrimination == null
    ? (question.is_cancelled ? 'İptal soru' : `Yetersiz veri (n=${answered})`)
    : question.discrimination >= 0.3
      ? 'Güçlü ayırt edici'
      : question.discrimination >= 0.15
        ? 'Orta ayırt edici'
        : 'Zayıf ayırt edici';

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className={q.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={q.modal} role="dialog" aria-modal="true" aria-labelledby="qd-title" onClick={e => e.stopPropagation()}>
        <header className={q.mHead}>
          <div>
            <h3 id="qd-title" className={q.mHeadTitle}>
              Soru {question.question_number} · {question.section_name}
            </h3>
            <p className={q.mHeadSub}>
              {bookletLabel ? `${bookletLabel} kitapçığı · ` : ''}{answered} öğrenci yanıtladı
            </p>
          </div>
          <button type="button" className={q.closeBtn} onClick={onClose} aria-label="Kapat">
            <X size={16} />
          </button>
        </header>

        <div className={q.mBody}>
          <div className={q.mStatRow}>
            <div className={q.mStat}>
              <span className={q.mStatLabel}>Doğru Cevap</span>
              <span className={q.mStatVal}>{question.is_cancelled ? 'İptal' : question.correct_answer}</span>
            </div>
            <div className={q.mStat}>
              <span className={q.mStatLabel}>Doğru</span>
              <span className={`${q.mStatVal} ${q.good}`}>{fmtPct(question.correct_pct)}</span>
            </div>
            <div className={q.mStat}>
              <span className={q.mStatLabel}>Yanlış</span>
              <span className={`${q.mStatVal} ${q.bad}`}>{fmtPct(question.wrong_pct)}</span>
            </div>
            <div className={q.mStat}>
              <span className={q.mStatLabel}>Ayırt.</span>
              <span className={q.mStatVal}>{question.discrimination != null ? fmt(question.discrimination) : '—'}</span>
            </div>
          </div>

          <div className={q.mChartBox}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 16, left: -12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#cbd5e1" opacity={0.35} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fontWeight: 700 }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const row = payload[0].payload as typeof data[number];
                    return (
                      <div className={q.mTip}>
                        <strong>{row.label}</strong>: {row.count} öğrenci (%{row.pct})
                      </div>
                    );
                  }}
                />
                <Bar dataKey="count" radius={[6, 6, 0, 0]} barSize={34} isAnimationActive={false}>
                  {data.map(item => (
                    <Cell
                      key={item.label}
                      fill={
                        item.role === 'correct'
                          ? '#16a34a'
                          : item.role === 'distractor'
                            ? '#dc2626'
                            : item.role === 'empty'
                              ? '#94a3b8'
                              : '#0262a7'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className={q.mGroupBox}>
            <div className={q.mHeadSub} style={{ margin: 0 }}>
              <strong>Üst %27 vs Alt %27 Doğru Oranı</strong> · {discLabel}
            </div>
            {question.top_group_pct != null && question.bottom_group_pct != null ? (
              <>
                <div className={q.mGroupRow}>
                  <span>Üst %27</span>
                  <span className={q.kpiTrack}>
                    <span className={`${q.kpiFill} ${q.fillGood}`} style={{ width: `${Math.max(2, question.top_group_pct)}%` }} />
                  </span>
                  <span className={q.num}>{fmtPct(question.top_group_pct)}</span>
                </div>
                <div className={q.mGroupRow}>
                  <span>Alt %27</span>
                  <span className={q.kpiTrack}>
                    <span className={`${q.kpiFill} ${q.fillBad}`} style={{ width: `${Math.max(2, question.bottom_group_pct)}%` }} />
                  </span>
                  <span className={q.num}>{fmtPct(question.bottom_group_pct)}</span>
                </div>
              </>
            ) : (
              <span className={q.dim}>{discLabel} — anlamlı karşılaştırma için en az 4 öğrenci yanıtı gerekir.</span>
            )}
          </div>

          {(question.outcome_code || question.outcome_text) && (
            <div className={q.mOutcome}>
              <strong>Kazanım:</strong>{' '}
              {question.outcome_code ? `${question.outcome_code} — ` : ''}
              {question.outcome_text || question.outcome_code}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
