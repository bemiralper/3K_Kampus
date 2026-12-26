"use client";

import { Download, FileSpreadsheet, Upload, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  bulkImportBooksExcel,
  downloadBookImportTemplate,
  type BookBulkImportResult,
} from "@/lib/resources-api";
import { downloadBlob } from "@/lib/download-file";

type Props = {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
};

export default function TopluKitapEkleModal({ open, onClose, onComplete }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<BookBulkImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = useCallback(() => {
    setFile(null);
    setProcessing(false);
    setResult(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !processing) onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, processing, onClose]);

  if (!open) return null;

  const handleDownloadTemplate = async () => {
    try {
      const blob = await downloadBookImportTemplate();
      downloadBlob(blob, "kaynak_kitap_sablonu.xlsx");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Şablon indirilemedi.");
    }
  };

  const handleImport = async () => {
    if (!file) {
      setError("Lütfen bir Excel dosyası seçin.");
      return;
    }
    setProcessing(true);
    setError(null);
    setResult(null);
    try {
      const res = await bulkImportBooksExcel(file);
      if (!res.success || !res.data) {
        setError(res.error || "Yükleme başarısız");
        return;
      }
      setResult(res.data);
      if (res.data.eklenen > 0) onComplete();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Yükleme hatası");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <>
      <div className="kk-modal-backdrop" onClick={() => !processing && onClose()} />
      <div className="kk-modal-card" role="dialog" aria-modal="true" style={{ width: 560, maxWidth: "92vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <FileSpreadsheet size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Toplu Kitap Yükle</h3>
              <p>Excel şablonuyla birden fazla kitabı tek seferde içe aktarın</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={() => !processing && onClose()} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <p className="kk-modal-desc">
          Güncel şablonu indirin. <strong>Kitaplar</strong> sayfasında 2. satırdan itibaren
          doldurun. <strong>Kitap Türü</strong>, <strong>Ders</strong>, <strong>Sınıf</strong> ve{" "}
          <strong>Zorluk</strong> hücrelerinde açılır listeden seçin. Kitap Adı zorunludur;
          Kod boşsa otomatik üretilir. Kaydedip yükleyin.
        </p>

        <button type="button" className="kk-btn kk-btn-ghost" onClick={handleDownloadTemplate} style={{ marginBottom: 14, gap: 6 }}>
          <Download size={14} strokeWidth={2.2} />
          <span>Excel Şablonu İndir</span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls"
          style={{ display: "none" }}
          onChange={(e) => {
            setFile(e.target.files?.[0] || null);
            setResult(null);
            setError(null);
          }}
        />
        <button
          type="button"
          className={`kk-dropzone${file ? " has-file" : ""}`}
          onClick={() => fileInputRef.current?.click()}
          disabled={processing}
        >
          <Upload size={18} strokeWidth={2} aria-hidden />
          <span>{file ? file.name : "Excel dosyası seçmek için tıklayın (.xlsx, .xls)"}</span>
        </button>

        {error && <div className="kk-modal-error" style={{ marginBottom: 12 }}>{error}</div>}

        {result && (
          <div className="kk-result-box">
            <div>
              <strong>{result.eklenen}</strong> eklendi · <strong>{result.atlanan}</strong> atlandı ·{" "}
              <strong>{result.hatali}</strong> hatalı
            </div>
            {result.eklenen === 0 && result.atlanan === 0 && result.hatalar.length === 0 && (
              <p style={{ margin: "8px 0 0", color: "#d97706" }}>
                Hiç satır işlenmedi. Verinin <strong>Kitaplar</strong> sayfasında olduğundan ve
                Kitap Adı / Tür / Ders / Sınıf doldurulduğundan emin olun.
              </p>
            )}
            {result.hatalar.length > 0 && (
              <ul style={{ margin: "8px 0 0", paddingLeft: 18, color: "#e11d48", maxHeight: 160, overflow: "auto" }}>
                {result.hatalar.slice(0, 20).map((h, i) => (
                  <li key={i}>
                    {h.satir ? `Satır ${h.satir}: ` : ""}
                    {h.ad ? `${h.ad} — ` : ""}
                    {h.neden}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={() => !processing && onClose()}>
            {result ? "Kapat" : "İptal"}
          </button>
          {!result && (
            <button
              type="button"
              className="kk-btn kk-btn-primary"
              onClick={handleImport}
              disabled={processing || !file}
            >
              <Upload size={14} strokeWidth={2.2} />
              <span>{processing ? "Yükleniyor…" : "Yükle"}</span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
