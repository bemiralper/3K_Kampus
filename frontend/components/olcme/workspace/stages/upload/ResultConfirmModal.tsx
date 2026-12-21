'use client';

import { useEffect } from 'react';
import { AlertTriangle, ShieldAlert, X } from 'lucide-react';
import w from '../../theme.module.css';
import u from './uploadStudio.module.css';

export interface ConfirmDialogState {
  title: string;
  message?: string;
  items?: string[];
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'warn' | 'danger';
  onConfirm: () => void | Promise<void>;
}

export default function ResultConfirmModal({
  state,
  busy = false,
  onClose,
}: {
  state: ConfirmDialogState | null;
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

  const isDanger = state.tone === 'danger';
  const isWarn = state.tone === 'warn';

  return (
    <div
      className={u.modalBackdrop}
      role="alertdialog"
      aria-modal="true"
      aria-label={state.title}
      onClick={e => { if (e.target === e.currentTarget && !busy) onClose(); }}
    >
      <div className={`${u.modal} ${u.modalSm}`} onClick={e => e.stopPropagation()}>
        <div className={u.modalHead}>
          <div className={u.modalTitleWrap}>
            <span className={`${u.modalIconTile} ${isDanger ? u.modalIconDanger : isWarn ? u.modalIconWarn : ''}`}>
              {isDanger ? <ShieldAlert size={18} /> : <AlertTriangle size={18} />}
            </span>
            <h3 className={u.modalTitle}>{state.title}</h3>
          </div>
          <button type="button" className={w.btnGhostIcon} disabled={busy} onClick={onClose} aria-label="Kapat">
            <X size={15} />
          </button>
        </div>

        <div className={u.modalBody}>
          {state.message && <p className={u.confirmText}>{state.message}</p>}
          {state.items && state.items.length > 0 && (
            <ul className={u.warnList}>
              {state.items.map((item, i) => <li key={i}>{item}</li>)}
            </ul>
          )}
        </div>

        <div className={u.modalFoot}>
          <button type="button" className={`${w.btn} ${w.btnSm}`} disabled={busy} onClick={onClose}>
            {state.cancelLabel ?? 'Vazgeç'}
          </button>
          <button
            type="button"
            className={`${isDanger ? w.confirmYes : w.btnPrimary} ${w.btnSm}`}
            disabled={busy}
            style={isDanger ? { minHeight: 32, padding: '0 14px', borderRadius: 9 } : undefined}
            onClick={() => {
              const fn = state.onConfirm;
              onClose();
              void fn();
            }}
          >
            {state.confirmLabel ?? 'Onayla'}
          </button>
        </div>
      </div>
    </div>
  );
}
