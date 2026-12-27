"use client";

import { useEffect, useId, useRef, useState } from "react";
import ReactDOM from "react-dom";
import { AlertCircle, X } from "lucide-react";
import "./unsaved-changes-modal.css";

interface UnsavedChangesModalProps {
  open: boolean;
  title?: string;
  message: string;
  /** İsteğe bağlı tek satır bağlam özeti (ör. "Adım 1/3 · Kimlik"). */
  meta?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Portal + sade Aura Soft Glass tasarım dili (Admin & Koç Portal light/dark).
 * open=false iken body overflow mutlaka geri alınır; unmount'ta da temizlenir.
 */
export default function UnsavedChangesModal({
  open,
  title = "Sayfadan Ayrıl",
  message,
  meta,
  confirmLabel = "Ayrıl",
  cancelLabel = "Sayfada Kal",
  onConfirm,
  onCancel,
}: UnsavedChangesModalProps) {
  const [mounted, setMounted] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) {
      document.body.style.overflow = "";
      return;
    }

    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const raf = window.requestAnimationFrame(() => {
      cancelRef.current?.focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
        return;
      }

      if (e.key === "Tab" && cardRef.current) {
        const nodes = Array.from(
          cardRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => el.offsetParent !== null);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !cardRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !cardRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKey, true);
    return () => {
      window.cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow || "";
      document.removeEventListener("keydown", onKey, true);
      prevFocus?.focus?.();
    };
  }, [open, onCancel]);

  useEffect(() => {
    return () => {
      document.body.style.overflow = "";
    };
  }, []);

  if (!open || !mounted) return null;

  const trimmedMeta = meta?.trim();

  return ReactDOM.createPortal(
    <div
      data-unsaved-modal
      className="ucm-backdrop"
      role="presentation"
      onClick={onCancel}
    >
      <div
        ref={cardRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="ucm-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ucm-header">
          <div className="ucm-head-icon" aria-hidden="true">
            <AlertCircle size={19} strokeWidth={2} />
          </div>

          <div className="ucm-head-copy">
            <h3 id={titleId} className="ucm-title">
              {title}
            </h3>
            <p id={descId} className="ucm-desc">
              {message}
            </p>
            {trimmedMeta && <div className="ucm-meta">{trimmedMeta}</div>}
          </div>

          <button
            type="button"
            className="ucm-close"
            onClick={onCancel}
            aria-label="Kapat"
          >
            <X size={16} strokeWidth={2} />
          </button>
        </div>

        <div className="ucm-footer">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="ucm-btn ucm-btn-cancel"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="ucm-btn ucm-btn-confirm"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
