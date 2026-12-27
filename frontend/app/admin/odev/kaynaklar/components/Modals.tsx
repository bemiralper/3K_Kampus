// ========== Modal Components (BookType, BulkTest, BulkUnit, BulkTopic, Import, Duplicate) ==========
"use client";
import React, { useEffect } from "react";
import PortalSelect from "@/components/ui/PortalSelect";
import {
  ArrowRightLeft,
  BookOpen,
  Copy,
  FilePlus2,
  FolderPlus,
  Layers,
  PenLine,
  Plus,
  Settings,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toTitleCaseTr } from "@/lib/text-format";
import type { BookType, BookTypeFormData, BulkTestFormState, BulkTestItemRow, BulkUnitRow, BulkTopicRow, ResourceBook } from "../types";

const COLOR_LABELS: Record<string, string> = {
  primary: "Lacivert",
  success: "Yeşil",
  warning: "Turuncu",
  danger: "Kırmızı",
  info: "Mavi",
  secondary: "Gri",
};

// ───── Shared modal backdrop ─────
function ModalBackdrop({ onClose, ariaLabel, children }: { onClose: () => void; ariaLabel?: string; children: React.ReactNode }) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  return (
    <>
      <div className="kk-modal-backdrop" onClick={onClose} />
      <div className="kk-modal-card" role="dialog" aria-modal="true" aria-label={ariaLabel} style={{ maxHeight: "84vh" }}>
        {children}
      </div>
    </>
  );
}

// ────────────── CONFIRM MODAL ──────────────
interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Onayla",
  cancelLabel = "Vazgeç",
  danger = true,
  loading = false,
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  if (!open) return null;
  return (
    <ModalBackdrop onClose={() => !loading && onClose()} ariaLabel={title}>
      <div style={{ width: 440, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden style={danger ? { background: "rgba(220, 38, 38, 0.12)", color: "#dc2626" } : undefined}>
              <Trash2 size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>{title}</h3>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={() => !loading && onClose()} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <p style={{ margin: "0 0 18px", fontSize: 13.5, lineHeight: 1.55, whiteSpace: "pre-line", color: "var(--kk-ink, #334155)" }}>
          {message}
        </p>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className="kk-btn kk-btn-primary"
            style={danger ? { background: "#dc2626", borderColor: "#dc2626", color: "#fff" } : undefined}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? "İşleniyor…" : confirmLabel}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── BOOK TYPE MODAL ──────────────
interface BookTypeModalProps {
  open: boolean;
  onClose: () => void;
  bookTypes: BookType[];
  form: BookTypeFormData;
  setForm: (f: BookTypeFormData) => void;
  loading: boolean;
  onSave: () => void;
  onEdit: (bt: BookType) => void;
  onDelete: (id: number) => void;
  onReset: () => void;
}

export function BookTypeModal({ open, onClose, bookTypes, form, setForm, loading, onSave, onEdit, onDelete, onReset }: BookTypeModalProps) {
  if (!open) return null;
  return (
    <ModalBackdrop onClose={() => { onClose(); onReset(); }} ariaLabel="Kitap Türü Yönetimi">
      <div style={{ width: 600, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Settings size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Kitap Türü Yönetimi</h3>
              <p>Kitap türlerini, kodlarını ve rozet renklerini yönetin</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={() => { onClose(); onReset(); }} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div style={{ marginBottom: 20 }}>
          <h4 className="kk-modal-label" style={{ marginTop: 0 }}>Mevcut Türler</h4>
          <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
            {bookTypes.map(bt => (
              <div
                key={bt.id}
                className={`kk-type-row${form.id === bt.id ? " is-active" : ""}`}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                  <span className="kk-type-icon-box" aria-hidden>
                    <BookOpen size={15} strokeWidth={2} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="kk-type-name">{bt.ad}</div>
                    <div className="kk-type-code">{bt.kod}</div>
                  </div>
                  <span className={`badge badge-${bt.renk}`}>{COLOR_LABELS[bt.renk] || bt.renk}</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                  <button type="button" className="kk-type-btn" onClick={() => onEdit(bt)} title="Düzenle" aria-label="Düzenle">
                    <PenLine size={13} strokeWidth={2.2} />
                  </button>
                  <button type="button" className="kk-type-btn is-danger" onClick={() => onDelete(bt.id)} title="Sil" aria-label="Sil">
                    <Trash2 size={13} strokeWidth={2.2} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="kk-type-form">
          <h4 className="kk-modal-label" style={{ marginTop: 0, display: "flex", alignItems: "center", gap: 6 }}>
            {form.id ? <PenLine size={13} strokeWidth={2.2} /> : <Plus size={13} strokeWidth={2.4} />}
            <span>{form.id ? "Türü Düzenle" : "Yeni Tür Ekle"}</span>
          </h4>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label className="kk-modal-label" style={{ display: "block", margin: "0 0 4px" }}>Kod *</label>
              <input type="text" className="kk-input" style={{ width: "100%" }} value={form.kod} onChange={e => setForm({ ...form, kod: e.target.value.toUpperCase().replace(/\s/g, "_") })} placeholder="VIDEO_BOOK" />
            </div>
            <div>
              <label className="kk-modal-label" style={{ display: "block", margin: "0 0 4px" }}>Ad *</label>
              <input type="text" className="kk-input" style={{ width: "100%" }} value={form.ad} onChange={e => setForm({ ...form, ad: e.target.value })} placeholder="Video Kitabı" />
            </div>
            <div>
              <label className="kk-modal-label" style={{ display: "block", margin: "0 0 4px" }}>Renk</label>
              <PortalSelect
                fullWidth
                ariaLabel="Renk"
                value={form.renk}
                onChange={(val) => setForm({ ...form, renk: val })}
                options={[
                  { value: "primary", label: "Lacivert" },
                  { value: "success", label: "Yeşil" },
                  { value: "warning", label: "Turuncu" },
                  { value: "danger", label: "Kırmızı" },
                  { value: "info", label: "Mavi" },
                  { value: "secondary", label: "Gri" },
                ]}
              />
            </div>
            <div>
              <label className="kk-modal-label" style={{ display: "block", margin: "0 0 4px" }}>Kısa Etiket / İkon</label>
              <input type="text" className="kk-input" style={{ width: "100%" }} value={form.ikon} onChange={e => setForm({ ...form, ikon: e.target.value })} placeholder="Opsiyonel" />
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            {form.id && <button type="button" className="kk-btn kk-btn-ghost" style={{ flex: 1 }} onClick={onReset}>İptal</button>}
            <button type="button" className="kk-btn kk-btn-primary" style={{ flex: 1 }} onClick={onSave} disabled={loading}>
              {loading ? "Kaydediliyor…" : form.id ? "Güncelle" : "Ekle"}
            </button>
          </div>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── BULK TEST MODAL ──────────────
interface BulkTestModalProps {
  open: boolean;
  onClose: () => void;
  topicName: string;
  form: BulkTestFormState;
  setForm: (f: BulkTestFormState, immediate?: boolean) => void;
  rows: BulkTestItemRow[];
  onUpdateRow: (index: number, field: "question_count" | "difficulty", value: string) => void;
  onApplyDefaults: () => void;
  previewLoading: boolean;
  loading: boolean;
  error: string | null;
  onSubmit: () => void;
}

export function BulkTestModal({
  open, onClose, topicName, form, setForm, rows, onUpdateRow, onApplyDefaults,
  previewLoading, loading, error, onSubmit,
}: BulkTestModalProps) {
  if (!open) return null;

  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Toplu Test Ekle">
      <div style={{ width: 580, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <FilePlus2 size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Toplu Test Ekle</h3>
              <p><strong>{topicName}</strong> konusuna birden fazla test oluşturun</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        {error && <div className="kk-m-error">{error}</div>}

        <div style={{ marginBottom: 14 }}>
          <div className="kk-m-label">Adlandırma Türü</div>
          <div className="kk-m-radio-row">
            <label className={`kk-m-mode-btn${form.namingMode === "numbered" ? " is-active" : ""}`}>
              <input
                type="radio"
                checked={form.namingMode === "numbered"}
                onChange={() => setForm({ ...form, namingMode: "numbered", startMode: "auto" }, true)}
                style={{ display: "none" }}
              />
              Otomatik (Test-1, Test-2, …)
            </label>
            <label className={`kk-m-mode-btn${form.namingMode === "series" ? " is-active" : ""}`}>
              <input
                type="radio"
                checked={form.namingMode === "series"}
                onChange={() => setForm({ ...form, namingMode: "series" }, true)}
                style={{ display: "none" }}
              />
              Şablondan Üret
            </label>
          </div>
        </div>

        {form.namingMode === "series" && (
          <div style={{ marginBottom: 14 }}>
            <label className="kk-m-label">Şablon Adı</label>
            <input
              type="text"
              className="kk-input"
              style={{ width: "100%" }}
              value={form.templatePrefix}
              onChange={(e) => setForm({ ...form, templatePrefix: e.target.value })}
              placeholder="ÖSYM Tipi, Yıldızlar Yarışıyor, …"
            />
          </div>
        )}

        <div className="kk-m-grid3">
          <div>
            <label className="kk-m-label">Başlangıç No</label>
            <PortalSelect
              fullWidth
              ariaLabel="Başlangıç No"
              value={form.startMode}
              onChange={(val) => setForm({ ...form, startMode: val as "auto" | "manual" }, true)}
              options={[
                { value: "auto", label: "Otomatik" },
                { value: "manual", label: "Manuel" },
              ]}
            />
          </div>
          <div>
            <label className="kk-m-label">Numara</label>
            <input
              type="number"
              className="kk-input"
              style={{ width: "100%", opacity: form.startMode === "auto" ? 0.55 : 1 }}
              min={1}
              value={form.startNumber}
              disabled={form.startMode === "auto"}
              onChange={(e) => setForm({ ...form, startNumber: e.target.value }, true)}
            />
          </div>
          <div>
            <label className="kk-m-label">Adet</label>
            <input
              type="number"
              className="kk-input"
              style={{ width: "100%" }}
              min={1}
              max={100}
              value={form.count}
              onChange={(e) => setForm({ ...form, count: e.target.value }, true)}
            />
          </div>
        </div>

        <div className="kk-m-defaults">
          <div>
            <label className="kk-m-label">Varsayılan Soru</label>
            <input
              type="number"
              className="kk-input"
              style={{ width: "100%" }}
              min={1}
              max={100}
              value={form.defaultQuestionCount}
              onChange={(e) => setForm({ ...form, defaultQuestionCount: e.target.value })}
            />
          </div>
          <div>
            <label className="kk-m-label">Varsayılan Zorluk</label>
            <PortalSelect
              fullWidth
              ariaLabel="Varsayılan Zorluk"
              value={form.defaultDifficulty}
              onChange={(val) => setForm({ ...form, defaultDifficulty: val })}
              options={[
                { value: "EASY", label: "Kolay" },
                { value: "MEDIUM", label: "Orta" },
                { value: "HARD", label: "Zor" },
                { value: "MIXED", label: "Karma" },
              ]}
            />
          </div>
          <button
            type="button"
            className="kk-btn kk-btn-ghost"
            onClick={onApplyDefaults}
            disabled={!rows.length}
            style={{ height: 38, whiteSpace: "nowrap" }}
          >
            Tümüne uygula
          </button>
        </div>

        <div style={{ marginBottom: 4 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <span className="kk-m-label" style={{ margin: 0 }}>Test Listesi</span>
            {previewLoading && <span className="kk-m-muted">güncelleniyor…</span>}
          </div>
          <div className="kk-m-table-wrap" style={{ opacity: previewLoading && rows.length ? 0.65 : 1 }}>
            <table className="kk-m-table">
              <thead>
                <tr>
                  <th>Test Adı</th>
                  <th style={{ width: 92 }}>Soru</th>
                  <th style={{ width: 118 }}>Zorluk</th>
                </tr>
              </thead>
              <tbody>
                {rows.length ? rows.map((row, i) => (
                  <tr key={`${row.name}-${i}`}>
                    <td>{row.name}</td>
                    <td>
                      <input
                        type="number"
                        className="kk-input kk-m-cell-input"
                        min={1}
                        max={100}
                        value={row.question_count}
                        onChange={(e) => onUpdateRow(i, "question_count", e.target.value)}
                      />
                    </td>
                    <td>
                      <PortalSelect
                        size="sm"
                        fullWidth
                        ariaLabel="Satır zorluğu"
                        value={row.difficulty}
                        onChange={(val) => onUpdateRow(i, "difficulty", val)}
                        options={[
                          { value: "EASY", label: "Kolay" },
                          { value: "MEDIUM", label: "Orta" },
                          { value: "HARD", label: "Zor" },
                          { value: "MIXED", label: "Karma" },
                        ]}
                      />
                    </td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={3} className="kk-m-empty">
                      {form.namingMode === "series" && !form.templatePrefix.trim()
                        ? "Şablon adını yazın"
                        : "Adet ve şablon bilgilerini girin"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button
            type="button"
            className="kk-btn kk-btn-primary"
            onClick={onSubmit}
            disabled={loading || !rows.length}
          >
            {loading ? "Oluşturuluyor…" : `${rows.length || form.count} Test Oluştur`}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── BULK UNIT/TOPIC MODAL (Reusable) ──────────────
interface BulkItemModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle: string;
  rows: BulkUnitRow[] | BulkTopicRow[];
  setRows: (r: BulkUnitRow[]) => void;
  loading: boolean;
  error: string | null;
  onSubmit: () => void;
  color: string;
  placeholder: string;
}

export function BulkItemModal({ open, onClose, title, subtitle, rows, setRows, loading, error, onSubmit, placeholder }: BulkItemModalProps) {
  if (!open) return null;
  const addRow = () => setRows([...rows, { id: String(Date.now()), ad: "", kod: "" }] as BulkUnitRow[]);
  const removeRow = (id: string) => setRows(rows.filter(r => r.id !== id) as BulkUnitRow[]);
  const updateRow = (id: string, field: "ad" | "kod", value: string) => setRows(rows.map(r => r.id === id ? { ...r, [field]: value } : r) as BulkUnitRow[]);
  const validCount = rows.filter(r => r.ad.trim()).length;

  return (
    <ModalBackdrop onClose={onClose} ariaLabel={title}>
      <div style={{ width: 580, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Layers size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>{title}</h3>
              <p>Her satıra bir kayıt girin; toplu olarak eklenir</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info"><strong>{subtitle}</strong></div>
        {error && <div className="kk-m-error">{error}</div>}

        <div className="kk-m-table-wrap" style={{ marginBottom: 12 }}>
          <table className="kk-m-table">
            <thead>
              <tr>
                <th style={{ width: 44 }}>#</th>
                <th>Ad *</th>
                <th style={{ width: 44 }}></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id}>
                  <td className="kk-m-idx">{i + 1}</td>
                  <td>
                    <input
                      type="text"
                      className="kk-input kk-m-cell-input"
                      value={row.ad}
                      onChange={e => updateRow(row.id, "ad", e.target.value)}
                      onBlur={() => {
                        const titled = toTitleCaseTr(row.ad);
                        if (titled !== row.ad) updateRow(row.id, "ad", titled);
                      }}
                      placeholder={placeholder}
                    />
                  </td>
                  <td style={{ textAlign: "center" }}>
                    {rows.length > 1 && (
                      <button type="button" className="kk-m-row-del" onClick={() => removeRow(row.id)} aria-label="Satırı sil">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <button type="button" className="kk-m-add-row" onClick={addRow}>
          <Plus size={14} /> Satır Ekle
        </button>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || validCount === 0}>
            {loading ? "Ekleniyor…" : `${validCount} Ekle`}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── IMPORT MODAL ──────────────
interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  text: string;
  setText: (t: string) => void;
  loading: boolean;
  error: string | null;
  result: { units: number; topics: number; contents: number } | null;
  onSubmit: () => void;
}

export function ImportModal({ open, onClose, text, setText, loading, error, result, onSubmit }: ImportModalProps) {
  if (!open) return null;
  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Yapı İçe Aktarma">
      <div style={{ width: 620, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Upload size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Yapı İçe Aktarma</h3>
              <p>Ünite, konu ve içerik ağacını toplu olarak yapıştırın</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-code">
          <div>Ünite Adı | Ünite Kodu</div>
          <div className="kk-m-code-l2">Konu Adı | Konu Kodu</div>
          <div className="kk-m-code-l3">İçerik Adı | İçerik Kodu | Soru Sayısı</div>
          <div className="kk-m-code-note">
            Tab veya 2 boşluk ile girintileme yapın · Ayraç olarak | veya tab kullanın
          </div>
        </div>

        <div className="kk-m-tip">
          <strong>Excel&apos;den yapıştırma:</strong> Sütunları seçip kopyalayın; tab ile ayrılmış metin otomatik tanınır.
        </div>

        <textarea
          className="kk-input kk-m-textarea"
          value={text}
          onChange={e => setText(e.target.value)}
          placeholder={`1. Ünite | U1\n\tKonu 1 | K1\n\t\tTest 1 | T1 | 40`}
        />

        {error && <div className="kk-m-error" style={{ marginTop: 12 }}>{error}</div>}
        {result && (
          <div className="kk-m-success" style={{ marginTop: 12 }}>
            {result.units} ünite, {result.topics} konu, {result.contents} içerik eklendi.
          </div>
        )}

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !text.trim()}>
            <Upload size={14} /> {loading ? "İçe aktarılıyor…" : "İçe Aktar"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── DUPLICATE MODAL ──────────────
interface DuplicateModalProps {
  open: boolean;
  onClose: () => void;
  selectedBook: ResourceBook | null;
  form: { ad: string; kod: string };
  setForm: (f: { ad: string; kod: string }) => void;
  loading: boolean;
  onSubmit: () => void;
}

export function DuplicateModal({ open, onClose, selectedBook, form, setForm, loading, onSubmit }: DuplicateModalProps) {
  if (!open || !selectedBook) return null;
  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Kitap Kopyala">
      <div style={{ width: 480, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Copy size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Kitap Kopyala</h3>
              <p>Tüm ünite, konu ve içerikler yeni kitaba aktarılır</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info">
          <strong>Kaynak:</strong> {selectedBook.ad}
          <div className="kk-m-info-sub">
            {selectedBook.unit_count} ünite · {selectedBook.topic_count} konu · {selectedBook.content_count} içerik kopyalanacak
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="kk-m-label">Yeni Kitap Adı *</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.ad} onChange={e => setForm({ ...form, ad: e.target.value })} />
          </div>
          <div>
            <label className="kk-m-label">Yeni Kod *</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.kod} onChange={e => setForm({ ...form, kod: e.target.value })} />
          </div>
        </div>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !form.ad.trim() || !form.kod.trim()}>
            <Copy size={14} /> {loading ? "Kopyalanıyor…" : "Kopyala"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── UNIT / TOPIC DUPLICATE MODAL ──────────────
interface StructureDuplicateModalProps {
  open: boolean;
  onClose: () => void;
  kind: "unit" | "topic" | null;
  sourceName: string;
  hint: string;
  form: { ad: string; kod: string };
  setForm: (f: { ad: string; kod: string }) => void;
  loading: boolean;
  onSubmit: () => void;
}

export function StructureDuplicateModal({
  open, onClose, kind, sourceName, hint, form, setForm, loading, onSubmit,
}: StructureDuplicateModalProps) {
  if (!open || !kind) return null;
  const title = kind === "unit" ? "Ünite Kopyala" : "Konu Kopyala";
  const nameLabel = kind === "unit" ? "Yeni Ünite Adı *" : "Yeni Konu Adı *";
  return (
    <ModalBackdrop onClose={onClose} ariaLabel={title}>
      <div style={{ width: 480, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Copy size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>{title}</h3>
              <p>Seçilen öğeyi ve alt içeriğini çoğaltın</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info">
          <strong>Kaynak:</strong> {sourceName}
          <div className="kk-m-info-sub">{hint}</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="kk-m-label">{nameLabel}</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.ad} onChange={(e) => setForm({ ...form, ad: e.target.value })} autoFocus />
          </div>
          <div>
            <label className="kk-m-label">Yeni Kod (opsiyonel)</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.kod} onChange={(e) => setForm({ ...form, kod: e.target.value })} placeholder="Boş bırakılırsa otomatik üretilir" />
          </div>
        </div>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !form.ad.trim()}>
            <Copy size={14} /> {loading ? "Kopyalanıyor…" : "Kopyala"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── GROUP CONTENTS INTO TOPIC MODAL ──────────────
interface GroupContentsModalProps {
  open: boolean;
  onClose: () => void;
  contentCount: number;
  form: { ad: string; kod: string };
  setForm: (f: { ad: string; kod: string }) => void;
  loading: boolean;
  onSubmit: () => void;
}

export function GroupContentsModal({
  open, onClose, contentCount, form, setForm, loading, onSubmit,
}: GroupContentsModalProps) {
  if (!open) return null;
  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Konu Altında Topla">
      <div style={{ width: 480, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <FolderPlus size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Konu Altında Topla</h3>
              <p>Seçili içerikler yeni bir konuya taşınır</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info">
          Seçilen <strong>{contentCount}</strong> içerik yeni konuya taşınacak. Yeni konu, seçimin yapıldığı konunun hemen altına eklenecek.
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <div>
            <label className="kk-m-label">Yeni Konu Adı *</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.ad} onChange={(e) => setForm({ ...form, ad: e.target.value })} autoFocus />
          </div>
          <div>
            <label className="kk-m-label">Kod (opsiyonel)</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={form.kod} onChange={(e) => setForm({ ...form, kod: e.target.value })} placeholder="Boş bırakılırsa otomatik üretilir" />
          </div>
        </div>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !form.ad.trim()}>
            {loading ? "Toplanıyor…" : "Topla"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── PREFIX CONTENT NAMES MODAL ──────────────
interface PrefixNamesModalProps {
  open: boolean;
  onClose: () => void;
  contentCount: number;
  previewNames: string[];
  prefix: string;
  setPrefix: (v: string) => void;
  withNumber: boolean;
  setWithNumber: (v: boolean) => void;
  startNumber: number;
  setStartNumber: (v: number) => void;
  loading: boolean;
  onSubmit: () => void;
}

export function PrefixNamesModal({
  open, onClose, contentCount, previewNames,
  prefix, setPrefix, withNumber, setWithNumber, startNumber, setStartNumber,
  loading, onSubmit,
}: PrefixNamesModalProps) {
  if (!open) return null;
  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Ön Başlık Ekle">
      <div style={{ width: 520, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <Tag size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Ön Başlık Ekle</h3>
              <p>Seçili içerik adlarının başına ortak önek ekleyin</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info">
          Seçilen <strong>{contentCount}</strong> içeriğin adına ön başlık eklenecek. Örnek: <code className="kk-m-inline-code">Cümlede Anlam/Test-13</code>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, marginBottom: 14 }}>
          <div>
            <label className="kk-m-label">Ön Başlık *</label>
            <input type="text" className="kk-input" style={{ width: "100%" }} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Örn. Cümlede Anlam" autoFocus />
          </div>
          <label className="kk-m-check">
            <input type="checkbox" checked={withNumber} onChange={(e) => setWithNumber(e.target.checked)} />
            <span>Numara ekle (Cümlede Anlam 1/Test-13 …)</span>
          </label>
          {withNumber && (
            <div>
              <label className="kk-m-label">Başlangıç Numarası</label>
              <input
                type="number"
                className="kk-input"
                style={{ width: "100%", maxWidth: 160 }}
                min={0}
                value={startNumber}
                onChange={(e) => setStartNumber(parseInt(e.target.value, 10) || 0)}
              />
            </div>
          )}
        </div>

        {previewNames.length > 0 && (
          <div className="kk-m-preview">
            <div className="kk-m-preview-title">Önizleme</div>
            {previewNames.map((n, i) => (
              <div key={i} className="kk-m-preview-item">{n}</div>
            ))}
            {contentCount > previewNames.length && (
              <div className="kk-m-muted" style={{ marginTop: 4 }}>… ve {contentCount - previewNames.length} tane daha</div>
            )}
          </div>
        )}

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !prefix.trim()}>
            {loading ? "Uygulanıyor…" : "Uygula"}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}

// ────────────── MOVE / COPY TOPIC TO UNIT MODAL ──────────────
interface MoveTopicModalProps {
  open: boolean;
  onClose: () => void;
  topicName: string;
  currentUnitId: number | null;
  units: Array<{ id: number; ad: string }>;
  targetUnitId: number | "";
  setTargetUnitId: (id: number | "") => void;
  mode: "move" | "copy";
  setMode: (mode: "move" | "copy") => void;
  loading: boolean;
  onSubmit: () => void;
}

export function MoveTopicModal({
  open, onClose, topicName, currentUnitId, units, targetUnitId, setTargetUnitId,
  mode, setMode, loading, onSubmit,
}: MoveTopicModalProps) {
  if (!open) return null;
  const options = units.filter((u) => u.id !== currentUnitId);
  const isCopy = mode === "copy";
  return (
    <ModalBackdrop onClose={onClose} ariaLabel="Konuyu Üniteye Aktar">
      <div style={{ width: 480, maxWidth: "90vw" }}>
        <div className="kk-modal-head">
          <div className="kk-modal-head-left">
            <span className="kk-modal-icon" aria-hidden>
              <ArrowRightLeft size={18} strokeWidth={2.2} />
            </span>
            <div>
              <h3>Konuyu Üniteye Aktar</h3>
              <p>Taşı veya kopyala olarak başka bir üniteye gönderin</p>
            </div>
          </div>
          <button type="button" className="kk-modal-close" onClick={onClose} aria-label="Kapat">
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kk-m-info">
          <strong>{topicName}</strong> konusu seçtiğiniz üniteye
          {isCopy ? " kopyalanacak" : " taşınacak"}. Altındaki tüm içerikler konuyla birlikte gelir.
          {isCopy ? " Kaynak ünitede konu kalır." : " Kaynak üniteden kalkar."}
        </div>

        <div className="kk-m-radio-row" style={{ marginBottom: 16 }}>
          <button
            type="button"
            className={`kk-m-mode-btn${mode === "move" ? " is-active" : ""}`}
            onClick={() => setMode("move")}
          >
            Taşı
          </button>
          <button
            type="button"
            className={`kk-m-mode-btn${mode === "copy" ? " is-active" : ""}`}
            onClick={() => setMode("copy")}
          >
            Kopyala
          </button>
        </div>

        <div>
          <label className="kk-m-label">Hedef Ünite *</label>
          {options.length === 0 ? (
            <div className="kk-m-error" style={{ margin: 0 }}>Başka ünite yok. Önce yeni ünite ekleyin.</div>
          ) : (
            <PortalSelect
              fullWidth
              ariaLabel="Hedef Ünite"
              value={targetUnitId === "" ? "" : String(targetUnitId)}
              onChange={(val) => setTargetUnitId(val ? Number(val) : "")}
              options={[
                { value: "", label: "Ünite seçin…" },
                ...options.map((u) => ({ value: String(u.id), label: u.ad })),
              ]}
            />
          )}
        </div>

        <div className="kk-modal-foot">
          <button type="button" className="kk-btn kk-btn-ghost" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSubmit} disabled={loading || !targetUnitId || options.length === 0}>
            {loading ? (isCopy ? "Kopyalanıyor…" : "Taşınıyor…") : (isCopy ? "Kopyala" : "Taşı")}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
