'use client';

/**
 * Tek global portal-tabanlı Modal/Drawer katmanı:
 * - LIFO Escape stack (çift Escape çakışması imkânsız!)
 * - role="dialog" + aria-modal="true"
 * - native window.alert / confirm yerine uygulama içi toast & onay modalı
 */
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const escapeStack: Array<{ id: string; onClose: () => void }> = [];
let keyBound = false;

function handleGlobalEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  const top = escapeStack[escapeStack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopPropagation();
  top.onClose();
}

export function EtutOverlay({
  open,
  title,
  onClose,
  variant = 'modal',
  initialFocusSelector,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  variant?: 'modal' | 'drawer';
  initialFocusSelector?: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    escapeStack.push({ id, onClose });
    if (!keyBound) {
      window.addEventListener('keydown', handleGlobalEscape, true);
      keyBound = true;
    }
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const root = dialogRef.current;
      if (!root) return;
      const target =
        (initialFocusSelector ? root.querySelector<HTMLElement>(initialFocusSelector) : null) ||
        root.querySelector<HTMLElement>('[data-autofocus="true"]') ||
        root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      target?.focus();
    }, 0);

    const handleTabTrap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const top = escapeStack[escapeStack.length - 1];
      if (!top || top.id !== id) return;
      const root = dialogRef.current;
      if (!root) return;
      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null,
      );
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleTabTrap);

    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleTabTrap);
      const idx = escapeStack.findIndex((item) => item.id === id);
      if (idx !== -1) escapeStack.splice(idx, 1);
      if (escapeStack.length === 0 && keyBound) {
        window.removeEventListener('keydown', handleGlobalEscape, true);
        keyBound = false;
      }
      document.body.style.overflow = prevOverflow;
      if (prevFocused && typeof prevFocused.focus === 'function') {
        prevFocused.focus();
      }
    };
  }, [open, id, onClose, initialFocusSelector]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`etut-overlay ${variant === 'drawer' ? 'is-drawer' : ''}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`etut-dialog ${variant === 'drawer' ? 'is-drawer' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="etut-dialog-head">
          <h3 id={titleId} style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{title}</h3>
          <button type="button" className="etut-btn is-sm" onClick={onClose} aria-label="Kapat">
            <X size={16} />
          </button>
        </div>
        <div className="etut-dialog-body">{children}</div>
        {footer && <div className="etut-dialog-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function EtutConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Onayla',
  danger = false,
  loading = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <EtutOverlay
      open={open}
      title={title}
      onClose={onCancel}
      initialFocusSelector={danger ? '[data-autofocus="true"]' : undefined}
      footer={
        <>
          <button type="button" className="etut-btn" data-autofocus="true" onClick={onCancel} disabled={loading}>
            Vazgeç
          </button>
          <button
            type="button"
            className={`etut-btn ${danger ? 'is-danger' : 'is-primary'}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'İşleniyor…' : confirmLabel}
          </button>
        </>
      }
    >
      <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>{message}</p>
    </EtutOverlay>
  );
}

export function EtutToast({
  toast,
}: {
  toast: { type: 'success' | 'error'; message: string } | null;
}) {
  if (!toast || typeof document === 'undefined') return null;
  return createPortal(
    <div className={`etut-toast ${toast.type === 'success' ? 'is-success' : 'is-error'}`} role="status">
      {toast.message}
    </div>,
    document.body,
  );
}
