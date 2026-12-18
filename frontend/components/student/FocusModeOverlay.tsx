'use client';

import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Flame,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useStudentPortal } from '@/lib/student-portal-context';
import StudentDialog from '@/components/student/StudentDialog';

const SOUND_STORAGE_KEY = '3k_sp_focus_sound';

function playCompletionChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.36);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    /* ignore autoplay restrictions */
  }
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function FocusModeOverlay() {
  const {
    focusSession,
    toggleFocusRunning,
    setFocusMinimized,
    extendActiveFocus,
    acknowledgeFocusAlert,
    cancelFocus,
    finishFocusAndSave,
    celebrationBadges,
    dismissCelebration,
  } = useStudentPortal();
  const [saving, setSaving] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setSoundEnabled(window.localStorage.getItem(SOUND_STORAGE_KEY) !== '0');
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(SOUND_STORAGE_KEY, next ? '1' : '0');
      }
      return next;
    });
  };

  // Screen Wake Lock while focus timer is actively running
  useEffect(() => {
    if (!focusSession?.running) {
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
      return;
    }

    let disposed = false;
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };

    const acquire = async () => {
      if (disposed || document.visibilityState !== 'visible' || !nav.wakeLock) return;
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
      } catch {
        /* ignore battery saver or unsupported state */
      }
    };

    void acquire();
    const onVis = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    document.addEventListener('visibilitychange', onVis);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVis);
      void wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, [focusSession?.running]);

  // Gentle chime + vibration when Pomodoro hits target
  useEffect(() => {
    if (!focusSession?.completedAlertPending) return;
    if (soundEnabled) {
      playCompletionChime();
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([120, 60, 120]);
      } catch {
        /* ignore */
      }
    }
    acknowledgeFocusAlert();
  }, [focusSession?.completedAlertPending, soundEnabled, acknowledgeFocusAlert]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (celebrationBadges.length > 0) {
        dismissCelebration();
      } else if (focusSession && !focusSession.minimized) {
        setFocusMinimized(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    celebrationBadges.length,
    dismissCelebration,
    focusSession,
    setFocusMinimized,
  ]);

  const handleFinish = async (markDone: boolean) => {
    setSaving(true);
    try {
      await finishFocusAndSave(markDone);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {celebrationBadges.length > 0 ? (
        <StudentDialog
          title="Yeni Başarı Kilidi Açıldı"
          onClose={dismissCelebration}
          className="sp-modal-sheet sp-celebration-sheet"
        >
            <div className="sp-celebration-eyebrow">
              <Sparkles size={14} />
              <span>YENİ BAŞARI KİLİDİ AÇILDI!</span>
            </div>

            <div className="sp-celebration-icons">
              {celebrationBadges.map((b) => (
                <div key={b.id || b.badge_type} className="sp-celebration-medal">
                  {b.icon || '🏅'}
                </div>
              ))}
            </div>

            <h2 style={{ margin: '0 0 8px', fontSize: 22 }}>
              {celebrationBadges.map((b) => b.title).join(' & ')}
            </h2>
            <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--sp-muted)', lineHeight: 1.5 }}>
              {celebrationBadges.map((b) => b.description).filter(Boolean).join(' · ') ||
                'Harika gidiyorsun! Disiplinli çalışman yeni bir rozet kazandırdı.'}
            </p>

            <button
              type="button"
              className="sp-btn sp-btn-primary"
              onClick={dismissCelebration}
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <span>Harika! Çalışmaya Devam Et</span>
            </button>
        </StudentDialog>
      ) : null}

      {focusSession && focusSession.minimized ? (
        <div className="sp-focus-pill">
          <span className="sp-live-dot" />
          <div className="sp-focus-pill-info">
            <strong>
              {focusSession.mode === 'pomodoro'
                ? formatClock(focusSession.targetSeconds - focusSession.elapsedSeconds)
                : formatClock(focusSession.elapsedSeconds)}
            </strong>
            <span>
              {focusSession.block
                ? `${focusSession.block.subject}${focusSession.block.topic ? ` · ${focusSession.block.topic}` : ''}`
                : focusSession.homeworkTask
                  ? `${focusSession.homeworkTask.subject} · ${focusSession.homeworkTask.title}`
                  : focusSession.customTitle || 'Serbest Odak'}
            </span>
          </div>
          <button
            type="button"
            className="sp-icon-btn"
            onClick={toggleFocusRunning}
            title={focusSession.running ? 'Duraklat' : 'Devam Et'}
          >
            {focusSession.running ? <Pause size={16} /> : <Play size={16} />}
          </button>
          <button
            type="button"
            className="sp-icon-btn"
            onClick={() => setFocusMinimized(false)}
            title="Tam Ekran Odak Modu"
          >
            <Maximize2 size={16} />
          </button>
        </div>
      ) : null}

      {focusSession && !focusSession.minimized ? (
        <div className="sp-zen-overlay" role="dialog" aria-modal="true">
          <div className="sp-zen-card">
            <div className="sp-zen-topbar">
              <span className="sp-chip sp-chip-accent">
                <Flame size={14} />
                {focusSession.mode === 'pomodoro' ? 'Pomodoro Odak Modu' : 'Serbest Kronometre'}
              </span>
              <div className="sp-zen-top-actions">
                <button
                  type="button"
                  className="sp-icon-btn"
                  onClick={toggleSound}
                  title={soundEnabled ? 'Bitiş sesini kapat' : 'Bitiş sesini aç'}
                  aria-label={soundEnabled ? 'Bitiş sesini kapat' : 'Bitiş sesini aç'}
                >
                  {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
                </button>
                <button
                  type="button"
                  className="sp-btn sp-btn-ghost sp-btn-sm"
                  onClick={() => setFocusMinimized(true)}
                  title="Küçült ve ders notlarını incelemeye devam et"
                >
                  <Minimize2 size={15} />
                  <span>Küçült (Notlarla Çalış)</span>
                </button>
                <button
                  type="button"
                  className="sp-icon-btn"
                  onClick={cancelFocus}
                  title="Kaydetmeden kapat"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="sp-zen-subject">
              <h2>
                {focusSession.block
                  ? focusSession.block.subject
                  : focusSession.homeworkTask
                    ? `${focusSession.homeworkTask.subject} — ${focusSession.homeworkTask.title}`
                    : focusSession.customTitle || 'Serbest Çalışma Oturumu'}
              </h2>
              {focusSession.block ? (
                <p>
                  {focusSession.block.topic || focusSession.block.task_type_label}
                  {focusSession.block.resource_name
                    ? ` · ${focusSession.block.resource_name}`
                    : ''}
                  {focusSession.block.question_count
                    ? ` · ${focusSession.block.question_count} Soru`
                    : ''}
                </p>
              ) : focusSession.homeworkTask ? (
                <p>
                  {focusSession.homeworkTask.book_name
                    ? `${focusSession.homeworkTask.book_name} · `
                    : ''}
                  {focusSession.homeworkTask.topic_name || focusSession.homeworkTask.task_type_label}
                  {focusSession.homeworkTask.question_count
                    ? ` · ${focusSession.homeworkTask.question_count} Soru`
                    : ''}
                  {focusSession.homeworkTask.k3_mode_label
                    ? ` · 3K: ${focusSession.homeworkTask.k3_mode_label}`
                    : ''}
                </p>
              ) : (
                <p>Dikkat dağıtıcıları kapat, yalnızca önündeki hedefe odaklan.</p>
              )}
            </div>

            <div className="sp-zen-dial">
              <div className="sp-zen-time">
                {focusSession.mode === 'pomodoro'
                  ? formatClock(focusSession.targetSeconds - focusSession.elapsedSeconds)
                  : formatClock(focusSession.elapsedSeconds)}
              </div>
              <div className="sp-zen-subtime">
                <Timer size={14} />
                <span>
                  Geçen süre: {Math.floor(focusSession.elapsedSeconds / 60)} dk{' '}
                  {focusSession.elapsedSeconds % 60} sn
                </span>
              </div>
              {focusSession.mode === 'pomodoro' ? (
                <div className="sp-zen-progress">
                  <div
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (focusSession.elapsedSeconds / focusSession.targetSeconds) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              ) : null}
            </div>

            <div className="sp-zen-controls">
              <button
                type="button"
                className="sp-btn sp-btn-secondary sp-btn-lg"
                onClick={toggleFocusRunning}
              >
                {focusSession.running ? <Pause size={18} /> : <Play size={18} />}
                <span>{focusSession.running ? 'Duraklat' : 'Devam Et'}</span>
              </button>

              {focusSession.mode === 'pomodoro' ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-secondary sp-btn-lg"
                  onClick={() => extendActiveFocus(5)}
                >
                  <Timer size={17} />
                  <span>+5 dk Ekle</span>
                </button>
              ) : null}

              {focusSession.block ? (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary sp-btn-lg"
                  disabled={saving}
                  onClick={() => handleFinish(true)}
                >
                  <CheckCircle2 size={18} />
                  <span>
                    {saving ? 'Kaydediliyor…' : 'Görevi Tamamla & Süreyi Kaydet'}
                  </span>
                </button>
              ) : focusSession.homeworkTask ? (
                <>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary sp-btn-lg"
                    disabled={saving}
                    onClick={() => handleFinish(false)}
                  >
                    <Timer size={17} />
                    <span>Sadece Süreyi Kaydet</span>
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn-primary sp-btn-lg"
                    disabled={saving}
                    onClick={() => handleFinish(true)}
                  >
                    <CheckCircle2 size={18} />
                    <span>
                      {saving ? 'Kaydediliyor…' : 'Testi Çözdüm & Süreyi Kaydet'}
                    </span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="sp-btn sp-btn-primary sp-btn-lg"
                  onClick={cancelFocus}
                >
                  <CheckCircle2 size={18} />
                  <span>Oturumu Bitir</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
