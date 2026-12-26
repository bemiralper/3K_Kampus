"use client";

import { ReactNode, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * İletişim sayfaları için onay / bilgi penceresi.
 * `components/chat/ChatDialog` ile aynı davranış (portal, Escape, backdrop);
 * `chat-*` değişkenleri yalnız `.chat-workspace` içinde tanımlı olduğu için
 * burada `comm-*` sınıfları kullanılır.
 */
interface CommDialogProps {
  open: boolean;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  width?: number;
  disableDismiss?: boolean;
  onClose: () => void;
}

export function CommDialog({
  open,
  title,
  description,
  children,
  footer,
  width = 440,
  disableDismiss = false,
  onClose,
}: CommDialogProps) {
  const titleId = useId();
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (!disableDismiss) onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      prevFocusRef.current?.focus?.();
    };
  }, [open, disableDismiss, onClose]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="comm-dialog-backdrop"
      onMouseDown={() => { if (!disableDismiss) onClose(); }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="comm-dialog"
        style={{ maxWidth: width }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="comm-dialog-head">
          <div>
            <h3 id={titleId}>{title}</h3>
            {description ? <p>{description}</p> : null}
          </div>
          <button
            type="button"
            className="comm-dialog-close"
            disabled={disableDismiss}
            onClick={() => { if (!disableDismiss) onClose(); }}
            aria-label="Kapat"
          >
            ×
          </button>
        </div>
        {children ? <div className="comm-dialog-body">{children}</div> : null}
        {footer ? <div className="comm-dialog-foot">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export interface CommConfirmState {
  title: string;
  description?: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

/** Geri alınamayan işlemler için onay penceresi (Vazgeç / Onayla). */
export function CommConfirmDialog({
  state,
  busy = false,
  onClose,
}: {
  state: CommConfirmState | null;
  busy?: boolean;
  onClose: () => void;
}) {
  return (
    <CommDialog
      open={!!state}
      title={state?.title ?? ""}
      description={state?.description}
      disableDismiss={busy}
      onClose={onClose}
      width={400}
      footer={
        <>
          <button type="button" className="comm-btn-secondary" onClick={onClose} disabled={busy}>
            Vazgeç
          </button>
          <button
            type="button"
            className={state?.danger ? "comm-btn-secondary comm-btn-danger" : "comm-btn-primary"}
            disabled={busy}
            onClick={async () => {
              try {
                await state?.onConfirm();
              } finally {
                onClose();
              }
            }}
          >
            {busy ? "…" : state?.confirmLabel ?? "Onayla"}
          </button>
        </>
      }
    />
  );
}
