'use client';

import { useEffect } from 'react';
import u from './upload.module.css';

export interface StageConfirmState {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void | Promise<void>;
}

export default function StageConfirmModal({
  state,
  busy = false,
  onClose,
}: {
  state: StageConfirmState | null;
  busy?: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, busy, onClose]);

  if (!state) return null;

  return (
    <div
      className={u.modal}
      role="alertdialog"
      aria-modal="true"
      aria-label={state.title}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className={u.sheet} style={{ width: 'min(440px, 100%)' }} onClick={e => e.stopPropagation()}>
        <header className={u.sheetHead}>
          <h3>{state.title}</h3>
          <button type="button" className={u.x} disabled={busy} onClick={onClose} aria-label="Kapat">×</button>
        </header>
        <div className={u.sheetBody}>
          <p className={u.confirmMsg}>{state.message}</p>
        </div>
        <footer className={u.sheetFoot}>
          <button type="button" className={u.btnGhost} disabled={busy} onClick={onClose}>
            {state.cancelLabel ?? 'Vazgeç'}
          </button>
          <button
            type="button"
            className={state.tone === 'danger' ? u.btnDangerSolid : u.btnPrimary}
            disabled={busy}
            onClick={() => {
              const fn = state.onConfirm;
              onClose();
              void fn();
            }}
          >
            {state.confirmLabel ?? 'Onayla'}
          </button>
        </footer>
      </div>
    </div>
  );
}
