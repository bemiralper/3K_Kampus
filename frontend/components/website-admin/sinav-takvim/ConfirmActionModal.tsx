'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle } from 'lucide-react';
import s from '@/components/olcme/deneme/denemeTakvim.module.css';

export type ConfirmActionModalProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export default function ConfirmActionModal({
  open,
  title,
  description,
  confirmLabel = 'Onayla',
  cancelLabel = 'Vazgeç',
  loading = false,
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmActionModalProps) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, [open, loading, onCancel]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={s.backdrop}
      style={{ zIndex: 1250 }}
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className={s.confirm}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="dt-confirm-title"
        aria-describedby="dt-confirm-desc"
        onClick={e => e.stopPropagation()}
      >
        <div className={s.confirmHead}>
          <span className={`${s.confirmIcon} ${danger ? s.confirmIconDanger : ''}`} aria-hidden="true">
            <AlertTriangle size={18} />
          </span>
          <div>
            <h3 id="dt-confirm-title">{title}</h3>
            <p id="dt-confirm-desc">{description}</p>
          </div>
        </div>
        <div className={s.confirmActions}>
          <button ref={cancelRef} type="button" className={s.ghost} onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? s.dangerSolid : s.primary}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'İşleniyor…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
