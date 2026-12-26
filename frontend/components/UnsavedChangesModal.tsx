"use client";

import { useEffect, useState } from "react";
import ReactDOM from "react-dom";
import { AlertTriangle } from "lucide-react";

interface UnsavedChangesModalProps {
  open: boolean;
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Portal + inline stiller: styled-jsx portal'da bazen uygulanmaz;
 * görünmez overlay tüm tıklamaları yutar (menü “kilitlenir”).
 *
 * open=false iken body overflow mutlaka geri alınır; unmount'ta da temizlenir.
 */
export default function UnsavedChangesModal({
  open,
  title = "Sayfadan Ayrıl",
  message,
  confirmLabel = "Ayrıl",
  cancelLabel = "Sayfada Kal",
  onConfirm,
  onCancel,
}: UnsavedChangesModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      document.body.style.overflow = "";
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow || "";
      document.removeEventListener("keydown", onKey);
    };
  }, [open, onCancel]);

  useEffect(() => {
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  if (!open || !mounted) return null;

  return ReactDOM.createPortal(
    <div
      data-unsaved-modal
      className="unsaved-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="unsaved-modal-title"
        aria-describedby="unsaved-modal-desc"
        className="unsaved-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="unsaved-body">
          <div className="unsaved-icon" aria-hidden>
            <AlertTriangle size={18} strokeWidth={2.2} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 id="unsaved-modal-title" className="unsaved-title">
              {title}
            </h3>
            <p id="unsaved-modal-desc" className="unsaved-desc">
              {message}
            </p>
          </div>
        </div>
        <div className="unsaved-actions">
          <button type="button" onClick={onCancel} className="unsaved-btn-cancel">
            {cancelLabel}
          </button>
          <button type="button" onClick={onConfirm} className="unsaved-btn-confirm">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
