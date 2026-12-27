'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, Loader2, Trash2, X } from 'lucide-react';
import '@/app/personel/personel-aura.css';

export type PersonelConfirmVariant = 'primary' | 'danger' | 'warning';

export interface PersonelConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: PersonelConfirmVariant;
  loading?: boolean;
  error?: string | null;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export default function PersonelConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Onayla',
  cancelLabel = 'Vazgeç',
  variant = 'primary',
  loading = false,
  error = null,
  onConfirm,
  onCancel,
}: PersonelConfirmModalProps) {
  const [mounted, setMounted] = useState(false);
  const titleId = useId();
  const descId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const prevActive = document.activeElement as HTMLElement | null;
    requestAnimationFrame(() => cancelBtnRef.current?.focus());

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
      prevActive?.focus?.();
    };
  }, [open, loading, onCancel]);

  if (!open || !mounted) return null;

  const Icon =
    variant === 'danger' ? Trash2 : variant === 'warning' ? AlertTriangle : Info;

  return createPortal(
    <div
      className="prs-confirm-backdrop"
      role="presentation"
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="prs-confirm-card"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="prs-confirm-close"
          onClick={onCancel}
          disabled={loading}
          aria-label="Kapat"
        >
          <X size={16} />
        </button>

        <div className="prs-confirm-head">
          <div className={`prs-confirm-icon is-${variant}`} aria-hidden="true">
            {variant === 'primary' ? <CheckCircle2 size={20} /> : <Icon size={20} />}
          </div>
          <div className="prs-confirm-copy">
            <h3 id={titleId} className="prs-confirm-title">
              {title}
            </h3>
            <p id={descId} className="prs-confirm-desc">
              {description}
            </p>
          </div>
        </div>

        {error ? (
          <div className="prs-alert is-error" role="alert">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="prs-confirm-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="prs-btn prs-btn-ghost"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`prs-btn ${
              variant === 'danger'
                ? 'prs-btn-danger'
                : variant === 'warning'
                  ? 'prs-btn-warning'
                  : 'prs-btn-primary'
            }`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? <Loader2 size={16} className="prs-spin" /> : null}
            <span>{loading ? 'İşleniyor…' : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
