"use client";

import { Download, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useKurum } from "@/lib/contexts/KurumContext";
import { brandingFromKurum, getAppLogo } from "@/lib/kurum-branding";
import { downloadBlob } from "@/lib/download-file";
import {
  BOOK_EXPORT_COLUMNS,
  DEFAULT_BOOK_EXPORT_KEYS,
  downloadBookExportCsv,
  downloadBookExportXlsx,
  fetchBookExportRows,
  type BookExportFilters,
} from "@/lib/resources-api";
import { exportOgrenciListPdf, type PdfOrientation } from "@/app/ogrenciler/lib/ogrenciListPdfExport";

type ExportFormat = "csv" | "xlsx" | "pdf";

type Props = {
  open: boolean;
  onClose: () => void;
  filters: BookExportFilters;
};

const FORMAT_OPTIONS: { id: ExportFormat; label: string; desc: string }[] = [
  { id: "csv", label: "CSV", desc: "Excel uyumlu" },
  { id: "xlsx", label: "Excel", desc: "XLSX dosyası" },
  { id: "pdf", label: "PDF", desc: "Yazdırılabilir" },
];

export default function KaynakExportModal({ open, onClose, filters }: Props) {
  const { activeKurum, activeSube } = useKurum();
  const branding = useMemo(
    () => (activeKurum ? brandingFromKurum(activeKurum) : null),
    [activeKurum],
  );
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  const [orientation, setOrientation] = useState<PdfOrientation>("landscape");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSelectedKeys([...DEFAULT_BOOK_EXPORT_KEYS]);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, loading, onClose]);

  const columnOrderMap = useMemo(() => {
    const map = new Map<string, number>();
    selectedKeys.forEach((key, index) => map.set(key, index + 1));
    return map;
  }, [selectedKeys]);

  if (!open) return null;

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleExport = async () => {
    if (selectedKeys.length === 0) {
      setError("En az bir sütun seçin");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (format === "csv") {
        const blob = await downloadBookExportCsv(filters, selectedKeys);
        downloadBlob(blob, "kaynak_kitaplar.csv");
      } else if (format === "xlsx") {
        const blob = await downloadBookExportXlsx(filters, selectedKeys);
        downloadBlob(blob, "kaynak_kitaplar.xlsx");
      } else {
        const { rows } = await fetchBookExportRows(filters, selectedKeys);
        if (rows.length === 0) throw new Error("Dışa aktarılacak kayıt bulunamadı");
        await exportOgrenciListPdf({
            rows,
            columnKeys: selectedKeys,
            columnLabels: selectedKeys.map(
              (k) => BOOK_EXPORT_COLUMNS.find((c) => c.key === k)?.label || k,
            ),
            orientation,
            documentTitle: "Kaynak Kitap Listesi",
            fileName: "kaynak_kitaplar.pdf",
            filterSummary: "Kaynak kitap listesi",
            branding: {
              kurumAd: activeKurum?.ad || "Kurum",
              subeAd: activeSube?.ad,
              logoUrl: branding ? getAppLogo(branding) : "/img/3k-logo.png",
              temaRengi: branding?.tema_rengi,
            },
          });
      }
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Dışa aktarma hatası");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <div className="kk-modal-backdrop" onClick={() => !loading && onClose()} />
      <div className="kk-modal-card" role="dialog" aria-modal="true" aria-label="Kitap Listesini Dışa Aktar" style={{ width: 640, maxWidth: "94vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Download size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Kitap Listesini Dışa Aktar</h3>
              <p>Sütunları tıklama sırasına göre seçin · aktif filtreler uygulanır</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <h4 className="kk-modal-label">Dosya formatı</h4>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {FORMAT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`kk-format-card${format === opt.id ? " is-active" : ""}`}
              onClick={() => setFormat(opt.id)}
            >
              <div className="kk-format-title">{opt.label}</div>
              <div className="kk-format-desc">{opt.desc}</div>
            </button>
          ))}
        </div>

        {format === "pdf" && (
          <>
            <h4 className="kk-modal-label">Sayfa yönü</h4>
            <div style={{ display: "flex", gap: 8 }}>
              {(
                [
                  { id: "portrait" as const, label: "Dikey" },
                  { id: "landscape" as const, label: "Yatay" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`kk-format-card${orientation === opt.id ? " is-active" : ""}`}
                  style={{ textAlign: "center", fontWeight: 600 }}
                  onClick={() => setOrientation(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 16 }}>
          <h4 className="kk-modal-label" style={{ margin: 0 }}>
            Sütunlar <span style={{ fontWeight: 400, opacity: 0.8 }}>(tıklama sırası = dosya sırası)</span>
          </h4>
          <div style={{ display: "flex", gap: 10 }}>
            <button type="button" className="kk-link-btn" onClick={() => setSelectedKeys(BOOK_EXPORT_COLUMNS.map((c) => c.key))}>
              Tümü
            </button>
            <button type="button" className="kk-link-btn is-muted" onClick={() => setSelectedKeys([])}>
              Temizle
            </button>
          </div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginTop: 10 }}>
          {BOOK_EXPORT_COLUMNS.map((col) => {
            const order = columnOrderMap.get(col.key);
            const active = order != null;
            return (
              <button
                key={col.key}
                type="button"
                className={`kk-col-chip${active ? " is-active" : ""}`}
                onClick={() => toggleKey(col.key)}
              >
                {active ? `${order}. ` : ""}
                {col.label}
              </button>
            );
          })}
        </div>

        {error && <div className="kk-modal-error">{error}</div>}

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>
            İptal
          </button>
          <button
            type="button"
            className="kk-btn kk-btn-primary"
            onClick={handleExport}
            disabled={loading}
          >
            <Download size={14} strokeWidth={2.2} />
            <span>{loading ? "Hazırlanıyor…" : "İndir"}</span>
          </button>
        </div>
      </div>
    </>
  );
}
