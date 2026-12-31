"use client";

import { useEffect, useRef, useState } from "react";
import { Printer } from "lucide-react";

const API_BASE = "/api/personel/api/sozlesmeler";

interface Props {
  sozlesmeId: number;
  printToken: string;
}

/**
 * Tek kanonik belge görüntüleyici:
 * Sunucu PDF motorunun (`contract_pdf_html.py`) ürettiği HTML'i birebir
 * script-izole iframe içinde gösterir; yazdırma ve PDF çıktısı %100 aynıdır.
 */
export default function PersonelSozlesmeBelgesi({ sozlesmeId, printToken }: Props) {
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const frameRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setHtml("");
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/${sozlesmeId}/print-html/`, {
          credentials: "include",
          cache: "no-store",
          headers: { "X-Print-Token": printToken },
          signal: controller.signal,
        });
        if (!res.ok) {
          const msg = await res.text();
          if (!controller.signal.aborted) setError(msg || "Sözleşme belgesi yüklenemedi.");
          return;
        }
        const doc = await res.text();
        if (!controller.signal.aborted) setHtml(doc);
      } catch {
        if (!controller.signal.aborted) setError("Bağlantı hatası.");
      }
    })();
    return () => controller.abort();
  }, [sozlesmeId, printToken, attempt]);

  if (error) {
    return (
      <div style={{ padding: 40, fontFamily: "system-ui", color: "#b91c1c" }} role="alert">
        <p style={{ margin: "0 0 12px" }}>{error}</p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          style={{
            padding: "8px 14px",
            borderRadius: 8,
            border: "1px solid #cbd5e1",
            background: "#fff",
            color: "#0f172a",
            cursor: "pointer",
            fontWeight: 600,
          }}
        >
          Tekrar dene
        </button>
      </div>
    );
  }

  if (!html) {
    return (
      <div style={{ padding: 40, fontFamily: "system-ui", color: "#64748b" }} role="status">
        Sözleşme belgesi hazırlanıyor…
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "#f1f5f9" }}>
      <div
        className="print-hide"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 8,
          padding: "10px 16px",
          background: "#fff",
          borderBottom: "1px solid #e2e8f0",
        }}
      >
        <button
          type="button"
          onClick={() => frameRef.current?.contentWindow?.print()}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            minHeight: 36,
            padding: "0 14px",
            borderRadius: 999,
            border: 0,
            background: "#0061a6",
            color: "#fff",
            fontWeight: 600,
            fontSize: 13,
            cursor: "pointer",
          }}
        >
          <Printer size={15} aria-hidden />
          Yazdır
        </button>
      </div>
      <iframe
        ref={frameRef}
        title="Sözleşme belgesi"
        srcDoc={html}
        sandbox="allow-modals allow-same-origin"
        style={{ flex: 1, width: "100%", border: 0, background: "#fff" }}
      />
      <style>{`@media print { .print-hide { display: none !important; } }`}</style>
    </div>
  );
}
