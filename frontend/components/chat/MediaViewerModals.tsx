"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import type { MessageAttachmentItem } from "@/lib/communication-api";

import { humanFileSize } from "./chat-utils";

/**
 * PDF'i blob olarak indirip `blob:` adresinden gösterir.
 *
 * Backend medyayı `X-Frame-Options: DENY` ile sunuyor; dosya adresini doğrudan
 * iframe'e verirsek tarayıcı boş bir çerçeve çizer. Blob adresi ağ yanıtı
 * olmadığı için bu başlıktan etkilenmez.
 */
export function usePdfPreview(url: string | null | undefined) {
  const [state, setState] = useState<{ url: string | null; error: boolean }>({
    url: null,
    error: false,
  });

  useEffect(() => {
    if (!url) {
      setState({ url: null, error: false });
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    setState({ url: null, error: false });

    fetch(url, { credentials: "include" })
      .then((res) => {
        if (!res.ok) throw new Error("indirilemedi");
        return res.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        const pdfBlob =
          blob.type === "application/pdf"
            ? blob
            : new Blob([blob], { type: "application/pdf" });
        objectUrl = URL.createObjectURL(pdfBlob);
        setState({ url: objectUrl, error: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url: null, error: true });
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  return state;
}

function withInlineParam(url: string | null | undefined): string | null {
  if (!url) return null;
  if (/^blob:/i.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}inline=1`;
}

/** Tam ekran PDF görüntüleyici lightbox (`PdfViewerModal`). */
export function PdfViewerModal({
  attachment,
  blobUrl,
  error,
  onClose,
}: {
  attachment: MessageAttachmentItem;
  blobUrl: string | null;
  error: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  if (typeof document === "undefined") return null;
  const openUrl = withInlineParam(attachment.file_url);

  return createPortal(
    <div
      className="cw-pdf-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cw-pdf-modal"
        role="dialog"
        aria-modal="true"
        aria-label={attachment.original_name || "PDF önizleme"}
      >
        <header className="cw-pdf-head">
          <div className="cw-pdf-title-wrap">
            <span className="cw-pdf-badge" aria-hidden="true">
              <FileText size={16} />
            </span>
            <div className="cw-pdf-title-meta">
              <strong>{attachment.original_name || "Belge.pdf"}</strong>
              <span>
                PDF belgesi{attachment.file_size ? ` · ${humanFileSize(attachment.file_size)}` : ""}
              </span>
            </div>
          </div>
          <div className="cw-pdf-head-actions">
            {openUrl ? (
              <a
                href={openUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="cw-pdf-btn"
                title="Yeni sekmede aç"
              >
                <ExternalLink size={15} />
                <span>Yeni sekme</span>
              </a>
            ) : null}
            <a
              href={attachment.file_url}
              target="_blank"
              rel="noreferrer"
              download={attachment.original_name || undefined}
              className="cw-pdf-btn is-primary"
              title="İndir"
            >
              <Download size={15} />
              <span>İndir</span>
            </a>
            <button
              type="button"
              className="cw-pdf-close"
              onClick={onClose}
              aria-label="Önizlemeyi kapat"
              title="Kapat (Esc)"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        <div className="cw-pdf-body">
          {error ? (
            <div className="cw-pdf-state">
              <p>PDF önizlemesi yüklenemedi.</p>
              <a
                href={attachment.file_url}
                target="_blank"
                rel="noreferrer"
                download={attachment.original_name || undefined}
                className="cw-pdf-btn is-primary"
              >
                <Download size={15} />
                <span>Dosyayı indir</span>
              </a>
            </div>
          ) : blobUrl ? (
            <iframe
              src={blobUrl}
              title={attachment.original_name || "PDF önizleme"}
              className="cw-pdf-frame"
            />
          ) : (
            <div className="cw-pdf-state">
              <p>Belge hazırlanıyor…</p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Görsel Lightbox — zoom, tekerlek ile yakınlaştırma, sürükle-pan ve klavye (`+`/`-`/`0`/`Esc`). */
export function ImageLightboxModal({
  attachment,
  onClose,
}: {
  attachment: MessageAttachmentItem;
  onClose: () => void;
}) {
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const clampScale = (next: number) => Math.min(4, Math.max(0.5, Number(next.toFixed(2))));

  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setScale((s) => clampScale(s + 0.25));
      } else if (e.key === "-") {
        e.preventDefault();
        setScale((s) => {
          const next = clampScale(s - 0.25);
          if (next <= 1) setOffset({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === "0") {
        e.preventDefault();
        reset();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  if (typeof document === "undefined" || !attachment.file_url) return null;

  return createPortal(
    <div
      className="cw-pdf-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cw-pdf-modal cw-img-modal"
        role="dialog"
        aria-modal="true"
        aria-label={attachment.original_name || "Görsel önizleme"}
      >
        <header className="cw-pdf-head">
          <div className="cw-pdf-title-wrap">
            <span className="cw-pdf-badge is-image" aria-hidden="true">
              <ImageIcon size={16} />
            </span>
            <div className="cw-pdf-title-meta">
              <strong>{attachment.original_name || "Görsel"}</strong>
              <span>
                Görsel{attachment.file_size ? ` · ${humanFileSize(attachment.file_size)}` : ""} · {Math.round(scale * 100)}%
              </span>
            </div>
          </div>
          <div className="cw-pdf-head-actions">
            <button
              type="button"
              className="cw-pdf-close"
              onClick={() => setScale((s) => {
                const next = clampScale(s - 0.25);
                if (next <= 1) setOffset({ x: 0, y: 0 });
                return next;
              })}
              title="Uzaklaştır (-)"
              aria-label="Uzaklaştır"
            >
              <ZoomOut size={17} />
            </button>
            <button
              type="button"
              className="cw-pdf-close"
              onClick={() => setScale((s) => clampScale(s + 0.25))}
              title="Yakınlaştır (+)"
              aria-label="Yakınlaştır"
            >
              <ZoomIn size={17} />
            </button>
            <button
              type="button"
              className="cw-pdf-close"
              onClick={reset}
              title="Sıfırla (0)"
              aria-label="Yakınlaştırmayı sıfırla"
            >
              <RotateCcw size={16} />
            </button>
            <a
              href={withInlineParam(attachment.file_url) || attachment.file_url}
              target="_blank"
              rel="noopener noreferrer"
              className="cw-pdf-btn"
              title="Yeni sekmede aç"
            >
              <ExternalLink size={15} />
              <span>Yeni sekme</span>
            </a>
            <a
              href={attachment.file_url}
              target="_blank"
              rel="noreferrer"
              download={attachment.original_name || undefined}
              className="cw-pdf-btn is-primary"
              title="İndir"
            >
              <Download size={15} />
              <span>İndir</span>
            </a>
            <button
              type="button"
              className="cw-pdf-close"
              onClick={onClose}
              aria-label="Önizlemeyi kapat"
              title="Kapat (Esc)"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        <div
          className={`cw-img-stage${scale > 1 ? " is-pannable" : ""}`}
          onWheel={(e) => {
            e.preventDefault();
            const delta = e.deltaY < 0 ? 0.2 : -0.2;
            setScale((s) => {
              const next = clampScale(s + delta);
              if (next <= 1) setOffset({ x: 0, y: 0 });
              return next;
            });
          }}
          onPointerDown={(e) => {
            if (scale <= 1) return;
            dragRef.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
            (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            setOffset({
              x: dragRef.current.ox + (e.clientX - dragRef.current.x),
              y: dragRef.current.oy + (e.clientY - dragRef.current.y),
            });
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
          onDoubleClick={() => (scale > 1 ? reset() : setScale(2))}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={attachment.file_url}
            alt={attachment.original_name || "Görsel"}
            draggable={false}
            style={{
              transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
            }}
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}
