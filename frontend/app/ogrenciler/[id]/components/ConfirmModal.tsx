"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Onayla",
  cancelLabel = "Vazgeç",
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    cancelBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) {
        onCancel();
        return;
      }
      if (e.key === "Tab" && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [open, loading, onCancel]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="ogd-modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="ogd-confirm-title"
      aria-describedby="ogd-confirm-desc"
      onClick={() => !loading && onCancel()}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(11, 14, 19, 0.56)",
        backdropFilter: "blur(6px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
        zIndex: 2600,
      }}
    >
      <div
        ref={modalRef}
        className="ogd-modal"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%",
          maxWidth: 440,
          background: "var(--ogd-surface-solid, #ffffff)",
          border: "1px solid var(--ogd-border, #dde3ee)",
          borderRadius: 20,
          padding: "22px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          color: "var(--ogd-text, #191c20)",
          boxShadow: "0 20px 50px -12px rgba(15, 23, 42, 0.28)",
        }}
      >
        <h3 id="ogd-confirm-title" style={{ margin: 0, fontSize: 17, fontWeight: 800, color: "var(--ogd-text, #191c20)" }}>
          {title}
        </h3>
        <p id="ogd-confirm-desc" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55, color: "var(--ogd-text-2, #414751)" }}>
          {description}
        </p>
        <div className="ogd-modal-footer" style={{ display: "flex", justifyContent: "flex-end", gap: 10, marginTop: 6 }}>
          <button
            ref={cancelBtnRef}
            type="button"
            className="ogd-btn"
            onClick={onCancel}
            disabled={loading}
            style={{
              height: 38,
              padding: "0 16px",
              borderRadius: 999,
              border: "1px solid var(--ogd-border, #dde3ee)",
              background: "var(--ogd-surface-solid, #ffffff)",
              color: "var(--ogd-text-2, #414751)",
              fontSize: 13,
              fontWeight: 600,
              cursor: loading ? "not-allowed" : "pointer",
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`ogd-btn ${danger ? "ogd-btn-danger-ghost" : "ogd-btn-primary"}`}
            onClick={onConfirm}
            disabled={loading}
            style={{
              height: 38,
              padding: "0 16px",
              borderRadius: 999,
              border: `1px solid ${danger ? "var(--ogd-danger-border, #fecaca)" : "var(--ogd-brand, #0262a7)"}`,
              background: danger ? "var(--ogd-danger-soft, #fef2f2)" : "var(--ogd-brand, #0262a7)",
              color: danger ? "var(--ogd-danger, #b91c1c)" : "#ffffff",
              fontSize: 13,
              fontWeight: 700,
              cursor: loading ? "not-allowed" : "pointer",
            }}
          >
            {loading ? "İşleniyor…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
