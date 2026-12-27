"use client";

import React, { useEffect } from "react";

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Onayla",
  cancelLabel = "Vazgeç",
  danger = false,
  busy = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div
      className="ka-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="ka-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="ka-modal-head">
          <h3>{title}</h3>
          <button
            type="button"
            className="kk-btn kk-btn-on-light"
            aria-label="Kapat"
            disabled={busy}
            onClick={onCancel}
            style={{ padding: "4px 10px" }}
          >
            ×
          </button>
        </div>
        <div className="ka-modal-body">
          <p>{message}</p>
        </div>
        <div className="ka-modal-foot">
          <button type="button" className="kk-btn kk-btn-on-light" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`kk-btn ${danger ? "ka-btn-danger" : "kk-btn-active-on-light"}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "İşleniyor…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
