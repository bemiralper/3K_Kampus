'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Pencil } from 'lucide-react';
import t from './tanimlar.module.css';

export function TanimConfirmModal({
  open,
  title,
  description,
  confirmLabel = 'Onayla',
  cancelLabel = 'Vazgeç',
  danger = true,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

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
      className={t.modalBackdrop}
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <div
        className={t.modalCard}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onClick={e => e.stopPropagation()}
      >
        <div className={t.modalHead}>
          <span className={`${t.modalIcon} ${danger ? t.modalIconDanger : ''}`} aria-hidden="true">
            <AlertTriangle size={18} />
          </span>
          <div style={{ minWidth: 0 }}>
            <h3 id={titleId} className={t.modalTitle}>{title}</h3>
            <p id={descId} className={t.modalDesc}>{description}</p>
          </div>
        </div>
        <div className={t.modalFoot}>
          <button ref={cancelRef} type="button" className={t.btnGhost} onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? t.btnDangerSolid : t.btnPrimary}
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

export function TanimPromptModal({
  open,
  title,
  label,
  initialValue = '',
  placeholder = '',
  confirmLabel = 'Kaydet',
  loading = false,
  onSubmit,
  onCancel,
}: {
  open: boolean;
  title: string;
  label: string;
  initialValue?: string;
  placeholder?: string;
  confirmLabel?: string;
  loading?: boolean;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const onCancelRef = useRef(onCancel);
  const loadingRef = useRef(loading);
  const titleId = useId();
  const inputId = useId();

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  useEffect(() => {
    if (open) setValue(initialValue);
  }, [open, initialValue]);

  useEffect(() => {
    if (!open) return undefined;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const id = window.setTimeout(() => inputRef.current?.select(), 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loadingRef.current) {
        e.stopPropagation();
        onCancelRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      prevFocus?.focus();
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={t.modalBackdrop}
      onClick={() => {
        if (!loading) onCancel();
      }}
    >
      <form
        className={t.modalCard}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={e => e.stopPropagation()}
        onSubmit={e => {
          e.preventDefault();
          const trimmed = value.trim();
          if (trimmed) onSubmit(trimmed);
        }}
      >
        <div className={t.modalHead}>
          <span className={t.modalIcon} aria-hidden="true">
            <Pencil size={17} />
          </span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 id={titleId} className={t.modalTitle}>{title}</h3>
          </div>
        </div>
        <div className={t.field} style={{ marginTop: 14 }}>
          <label htmlFor={inputId}>{label}</label>
          <input
            ref={inputRef}
            id={inputId}
            className={t.input}
            value={value}
            placeholder={placeholder}
            onChange={e => setValue(e.target.value)}
          />
        </div>
        <div className={t.modalFoot}>
          <button type="button" className={t.btnGhost} onClick={onCancel} disabled={loading}>
            Vazgeç
          </button>
          <button type="submit" className={t.btnPrimary} disabled={loading || !value.trim()}>
            {loading ? 'Kaydediliyor…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
