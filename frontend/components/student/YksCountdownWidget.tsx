'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, EyeOff, Hourglass, Settings } from 'lucide-react';
import { useStudentPortal } from '@/lib/student-portal-context';

export interface CountdownBreakdown {
  days: number;
  hours: number;
  minutes: number;
  passed: boolean;
}

export interface YksCountdownSnapshot {
  examYear: number;
  tyt: CountdownBreakdown;
  ayt: CountdownBreakdown;
}

function breakdownDiff(targetMs: number, nowMs: number): CountdownBreakdown {
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) {
    return { days: 0, hours: 0, minutes: 0, passed: true };
  }
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  return { days, hours, minutes, passed: false };
}

export function computeYksCountdown(now: Date = new Date()): YksCountdownSnapshot {
  const nowMs = now.getTime();
  // 19 Haziran 10:15 (TYT) ve 20 Haziran 10:15 (AYT) — Türkiye saati (+03:00)
  let year = now.getFullYear();
  const aytEndThisYear = Date.parse(`${year}-06-20T13:15:00+03:00`);
  if (nowMs >= aytEndThisYear) {
    year += 1;
  }
  const tytTargetMs = Date.parse(`${year}-06-19T10:15:00+03:00`);
  const aytTargetMs = Date.parse(`${year}-06-20T10:15:00+03:00`);

  return {
    examYear: year,
    tyt: breakdownDiff(tytTargetMs, nowMs),
    ayt: breakdownDiff(aytTargetMs, nowMs),
  };
}

export function useYksCountdown(enabled: boolean): YksCountdownSnapshot | null {
  const [snap, setSnap] = useState<YksCountdownSnapshot | null>(null);

  useEffect(() => {
    if (!enabled) {
      setSnap(null);
      return;
    }
    const update = () => setSnap(computeYksCountdown());
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, [enabled]);

  return snap;
}

export default function YksCountdownWidget({
  variant = 'topbar',
}: {
  variant?: 'topbar' | 'mobile-card';
}) {
  const { showExamCountdown, setShowExamCountdown } = useStudentPortal();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const snap = useYksCountdown(showExamCountdown);

  useEffect(() => {
    if (!popoverOpen) return;
    const onDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setPopoverOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPopoverOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [popoverOpen]);

  if (!showExamCountdown || !snap) return null;

  const activeSession = !snap.tyt.passed
    ? { label: 'TYT', data: snap.tyt }
    : { label: 'AYT', data: snap.ayt };

  if (variant === 'mobile-card') {
    return (
      <section className="sp-card sp-yks-countdown-mobile" aria-label="TYT ve AYT geri sayımı">
        <div className="sp-yks-cd-head">
          <span className="sp-yks-cd-title">
            <Hourglass size={14} />
            <span>YKS {snap.examYear} Geri Sayım</span>
          </span>
          <Link href="/ogrenci/profil" className="sp-yks-cd-settings" title="Profilde gizle">
            <Settings size={13} />
          </Link>
        </div>

        <div className="sp-yks-cd-pair">
          <div className="sp-yks-cd-session">
            <span className="sp-yks-cd-tag">TYT · 19 Haziran</span>
            <strong>
              {snap.tyt.passed
                ? 'Sınav Başladı'
                : `${snap.tyt.days} Gün ${snap.tyt.hours} Saat`}
            </strong>
          </div>
          <div className="sp-yks-cd-session">
            <span className="sp-yks-cd-tag">AYT · 20 Haziran</span>
            <strong>
              {snap.ayt.passed
                ? 'Sınav Başladı'
                : `${snap.ayt.days} Gün ${snap.ayt.hours} Saat`}
            </strong>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div ref={wrapRef} className="sp-yks-cd-wrap">
      <button
        type="button"
        className="sp-yks-cd-pill"
        aria-expanded={popoverOpen}
        aria-haspopup="dialog"
        onClick={() => setPopoverOpen((v) => !v)}
        title="TYT (19 Haziran) & AYT (20 Haziran) Geri Sayım"
      >
        <Hourglass size={13} className="sp-yks-cd-pill-ic" />
        <span className="sp-yks-cd-pill-label">{activeSession.label}</span>
        <strong className="sp-yks-cd-pill-val">
          {activeSession.data.days}g {activeSession.data.hours}s
        </strong>
      </button>

      {popoverOpen ? (
        <div
          className="sp-yks-cd-popover"
          role="dialog"
          aria-label={`YKS ${snap.examYear} geri sayım detayları`}
        >
          <div className="sp-yks-cd-pop-head">
            <span className="sp-eyebrow">YKS {snap.examYear} Hedef Takvimi</span>
            <strong>Büyük Gün Yaklaşıyor</strong>
          </div>

          <div className="sp-yks-cd-pop-list">
            <div className="sp-yks-cd-pop-row" data-tone="tyt">
              <div className="sp-yks-cd-pop-meta">
                <strong>TYT Oturumu</strong>
                <span>
                  <CalendarDays size={11} /> 19 Haziran {snap.examYear} · 10:15
                </span>
              </div>
              <div className="sp-yks-cd-pop-nums">
                {snap.tyt.passed ? (
                  <span className="sp-chip sp-chip-emerald">Sınav Günü</span>
                ) : (
                  <>
                    <span>
                      <strong>{snap.tyt.days}</strong> gün
                    </span>
                    <span>
                      <strong>{snap.tyt.hours}</strong> sa
                    </span>
                    <span>
                      <strong>{snap.tyt.minutes}</strong> dk
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="sp-yks-cd-pop-row" data-tone="ayt">
              <div className="sp-yks-cd-pop-meta">
                <strong>AYT Oturumu</strong>
                <span>
                  <CalendarDays size={11} /> 20 Haziran {snap.examYear} · 10:15
                </span>
              </div>
              <div className="sp-yks-cd-pop-nums">
                {snap.ayt.passed ? (
                  <span className="sp-chip sp-chip-emerald">Sınav Günü</span>
                ) : (
                  <>
                    <span>
                      <strong>{snap.ayt.days}</strong> gün
                    </span>
                    <span>
                      <strong>{snap.ayt.hours}</strong> sa
                    </span>
                    <span>
                      <strong>{snap.ayt.minutes}</strong> dk
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="sp-yks-cd-pop-foot">
            <button
              type="button"
              className="sp-yks-cd-hide-btn"
              onClick={() => {
                setPopoverOpen(false);
                void setShowExamCountdown(false);
              }}
            >
              <EyeOff size={12} />
              <span>Sayacı Gizle</span>
            </button>
            <Link
              href="/ogrenci/profil"
              className="sp-yks-cd-prof-link"
              onClick={() => setPopoverOpen(false)}
            >
              Profil ayarları →
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
