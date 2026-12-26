'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Info,
  KeyRound,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import type { ExamReadiness, StageKey } from '../hooks/useExamReadiness';
import w from '../theme.module.css';

const RING_RADIUS = 30;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export default function ExamMomentumBar({
  readiness,
  activeStage,
  onSelectStage,
}: {
  readiness: ExamReadiness;
  activeStage: StageKey;
  onSelectStage: (stage: StageKey) => void;
}) {
  const dashOffset = RING_CIRCUMFERENCE * (1 - readiness.percent / 100);
  const complete = readiness.percent >= 100 && readiness.unmatched === 0;
  const isAlert = readiness.unmatched > 0 || readiness.label === 'Kurulum eksik';
  const stepperRef = useRef<HTMLElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const currentStage = readiness.stages.find(s => s.key === activeStage) ?? readiness.stages[0];

  useEffect(() => {
    if (!infoOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (infoRef.current && !infoRef.current.contains(e.target as Node)) setInfoOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInfoOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [infoOpen]);

  useEffect(() => {
    setInfoOpen(false);
  }, [activeStage, readiness.message]);

  useEffect(() => {
    const nav = stepperRef.current;
    if (!nav || nav.scrollWidth <= nav.clientWidth + 1) return;
    const activeEl = nav.querySelector<HTMLElement>('[aria-current="step"]');
    if (!activeEl) return;
    activeEl.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [activeStage]);

  return (
    <>
      <section className={w.momentum} aria-label="Sınav hazırlık özeti">
        {/* Sol: Bugün tarzı SVG dairesel ilerleme halkası */}
        <div className={w.momHero}>
          <div className={w.ringWrap} aria-label={`Hazırlık: yüzde ${readiness.percent}`}>
            <svg viewBox="0 0 72 72" className={w.ring}>
              <circle cx="36" cy="36" r={RING_RADIUS} className={w.ringTrack} />
              <circle
                cx="36"
                cy="36"
                r={RING_RADIUS}
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={dashOffset}
                className={`${w.ringFill} ${complete ? w.ringFillDone : ''}`}
              />
            </svg>
            <div className={w.ringCenter}>
              <strong>%{readiness.percent}</strong>
            </div>
          </div>

          <div className={w.momCopy}>
            <span className={w.momEyebrow}>
              <span className={w.momEyebrowTitle}>
                <Sparkles size={13} style={{ flexShrink: 0 }} />
                Sınav İlerlemesi
              </span>
              <span className={w.momPillGroup}>
                <span className={`${w.momPill} ${isAlert ? w.momPillWarn : ''}`}>{readiness.label}</span>
                {!isAlert && (
                  <div ref={infoRef} className={w.infoWrap}>
                    <button
                      type="button"
                      className={w.infoBtn}
                      aria-label="Aşama açıklaması"
                      aria-expanded={infoOpen}
                      title={readiness.message}
                      onClick={() => setInfoOpen(v => !v)}
                    >
                      <Info size={13} />
                    </button>
                    {infoOpen && (
                      <div className={w.infoPopover} role="tooltip">
                        {readiness.message}
                      </div>
                    )}
                  </div>
                )}
              </span>
            </span>
            {isAlert && <p className={w.momMsgWarn}>{readiness.message}</p>}
          </div>
        </div>

        {/* Orta: 3 tıklanabilir kompakt istatistik */}
        <div className={w.momStats}>
          <button type="button" className={w.mStat} onClick={() => onSelectStage('katilim')}>
            <span className={w.mStatHead}>
              <Users size={12} />
              Katılımcı
            </span>
            <span className={w.mStatVal}>{readiness.participants}</span>
            <span className={w.mStatSub}>
              {readiness.participants > 0 ? 'Oturma hazır' : 'Kitle seçilmedi'}
            </span>
          </button>

          <button type="button" className={w.mStat} onClick={() => onSelectStage('anahtar')}>
            <span className={w.mStatHead}>
              <KeyRound size={12} style={{ flexShrink: 0 }} />
              <span className={w.mStatLabelFull}>Soru &amp; Anahtar</span>
              <span className={w.mStatLabelShort}>Soru</span>
            </span>
            <span className={w.mStatVal}>
              {readiness.questions}
              {readiness.optionalQuestions > 0 && (
                <small style={{ fontSize: 12, fontWeight: 600, color: 'var(--ws-muted)', marginLeft: 4 }}>
                  +{readiness.optionalQuestions} seç.
                </small>
              )}
            </span>
            <span className={w.mStatSub}>
              {readiness.sections} bölüm
              {readiness.keyItemCount > 0 && (
                <span className={w.mStatLabelFull}>
                  {` · Kazanım %${Math.round((readiness.outcomeCount / readiness.keyItemCount) * 100)}`}
                </span>
              )}
            </span>
          </button>

          <button type="button" className={w.mStat} onClick={() => onSelectStage('sonuc')}>
            <span className={w.mStatHead}>
              <Upload size={12} />
              Sonuçlar
            </span>
            <span className={`${w.mStatVal} ${readiness.unmatched > 0 ? w.mStatWarn : readiness.matched > 0 ? w.mStatGood : ''}`}>
              {readiness.answers > 0 ? `${readiness.matched}/${readiness.answers}` : '—'}
            </span>
            <span className={`${w.mStatSub} ${readiness.unmatched > 0 ? w.mStatWarn : ''}`}>
              {readiness.unmatched > 0
                ? `${readiness.unmatched} eşleşmedi`
                : readiness.answers > 0
                  ? 'Tümü eşleşti'
                  : 'Bekleniyor'}
            </span>
          </button>
        </div>

        {/* Sağ: Tek net sıradaki adım CTA */}
        <div className={w.momCta}>
          <button
            type="button"
            className={w.btnPrimary}
            onClick={() => onSelectStage(readiness.ctaStage)}
          >
            {readiness.ctaLabel}
            <ArrowRight size={15} />
          </button>
        </div>
      </section>

      {/* 5 Aşamalı Süreç Çubuğu */}
      <div className={w.stepperShell}>
        <nav ref={stepperRef} className={w.stepper} aria-label="Sınav aşamaları">
          {readiness.stages.map(st => {
            const isActive = activeStage === st.key;
            const isWarn = st.state === 'warn';
            const isDone = st.state === 'done';
            return (
              <button
                key={st.key}
                type="button"
                aria-current={isActive ? 'step' : undefined}
                aria-label={`${st.order}. ${st.title} — ${st.meta}`}
                className={`${w.step} ${isActive ? w.stepActive : ''} ${isWarn ? w.stepWarn : isDone ? w.stepDone : ''}`}
                onClick={() => onSelectStage(st.key)}
              >
                <span className={w.stepNum}>
                  {isWarn ? (
                    <AlertTriangle size={13} />
                  ) : isDone && !isActive ? (
                    <Check size={13} strokeWidth={2.6} />
                  ) : (
                    st.order
                  )}
                </span>
                <span className={w.stepText}>
                  <span className={w.stepTitle}>{st.title}</span>
                  <span className={w.stepMeta}>{st.meta}</span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Mobil (<= 720px): Kırpılmayan aktif aşama başlığı & alt bilgisi */}
        {currentStage && (
          <div className={w.stepMobileCaption} aria-live="polite">
            <span className={w.stepMobileTitle}>
              {currentStage.order}. {currentStage.title}
            </span>
            <span className={w.stepMobileMeta}>{currentStage.meta}</span>
          </div>
        )}
      </div>
    </>
  );
}
