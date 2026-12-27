// ========== Drawer (Book/Unit/Topic/Content Forms) ==========
"use client";
import React, { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { BookCover } from "@/components/resources/BookCover";
import CmsCoverCropper, { type CoverAspectPreset } from "@/components/cms/CmsCoverCropper";
import "@/components/cms/cms.css";
import { toTitleCaseTr } from "@/lib/text-format";
import PortalSelect from "@/components/ui/PortalSelect";
import type { BookFormData, UnitFormData, TopicFormData, ContentFormData, Ders, SinifSeviyesi, BookType } from "../types";
import PublisherPicker from "./PublisherPicker";

const CURRENT_YEAR = new Date().getFullYear();

const BOOK_KAPAK_ASPECTS: CoverAspectPreset[] = [
  { id: "1:1", label: "1:1", hint: "Kitap kapağı", width: 600, height: 600 },
];

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  mode: "book" | "unit" | "topic" | "content";
  editingId: number | null;
  loading: boolean;
  error: string | null;
  onSave: () => void;
  bookForm: BookFormData;
  setBookForm: (f: BookFormData) => void;
  unitForm: UnitFormData;
  setUnitForm: (f: UnitFormData) => void;
  topicForm: TopicFormData;
  setTopicForm: (f: TopicFormData) => void;
  contentForm: ContentFormData;
  setContentForm: (f: ContentFormData) => void;
  dersler: Ders[];
  sinifSeviyeleri: SinifSeviyesi[];
  bookTypes: BookType[];
  onUploadKapak?: (file: File) => Promise<string | null>;
  onDeleteKapak?: () => Promise<boolean>;
  onPendingKapakChange?: (file: File | null) => void;
}

function YearStepper({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const year = parseInt(value, 10) || CURRENT_YEAR;
  return (
    <div className="kk-year-stepper">
      <button type="button" aria-label="Önceki yıl" onClick={() => onChange(String(year - 1))}>−</button>
      <span>{year}</span>
      <button type="button" aria-label="Sonraki yıl" onClick={() => onChange(String(year + 1))}>+</button>
    </div>
  );
}

export function ResourceDrawer(props: DrawerProps) {
  const {
    open, onClose, mode, editingId, loading, error, onSave,
    bookForm, setBookForm, unitForm, setUnitForm,
    topicForm, setTopicForm, contentForm, setContentForm,
    dersler, sinifSeviyeleri, bookTypes,
    onUploadKapak, onDeleteKapak, onPendingKapakChange,
  } = props;

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [kapakBusy, setKapakBusy] = useState(false);
  const [pendingPreview, setPendingPreview] = useState<string | null>(null);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const pendingPreviewRef = useRef<string | null>(null);
  const cropSrcRef = useRef<string | null>(null);
  pendingPreviewRef.current = pendingPreview;
  cropSrcRef.current = cropSrc;

  useEffect(() => () => {
    if (pendingPreviewRef.current) URL.revokeObjectURL(pendingPreviewRef.current);
    if (cropSrcRef.current) URL.revokeObjectURL(cropSrcRef.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (cropSrc) {
          if (cropSrcRef.current) URL.revokeObjectURL(cropSrcRef.current);
          setCropSrc(null);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose, cropSrc]);

  useEffect(() => {
    if (!open) {
      if (pendingPreviewRef.current) URL.revokeObjectURL(pendingPreviewRef.current);
      if (cropSrcRef.current) URL.revokeObjectURL(cropSrcRef.current);
      setPendingPreview(null);
      setKapakBusy(false);
      setCropSrc(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [open, editingId]);

  if (!open) return null;

  const coverSrc = pendingPreview || bookForm.kapak_url || "";

  const handleKapakPick = (file: File | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    const localUrl = URL.createObjectURL(file);
    setCropSrc(localUrl);
  };

  const handleCropComplete = async (file: File) => {
    setKapakBusy(true);
    try {
      if (editingId && onUploadKapak) {
        const url = await onUploadKapak(file);
        if (url != null) {
          setBookForm({ ...bookForm, kapak_url: url });
          setPendingPreview(null);
          onPendingKapakChange?.(null);
        }
      } else {
        if (pendingPreview) URL.revokeObjectURL(pendingPreview);
        const previewUrl = URL.createObjectURL(file);
        setPendingPreview(previewUrl);
        onPendingKapakChange?.(file);
      }
      if (cropSrc) URL.revokeObjectURL(cropSrc);
      setCropSrc(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    } finally {
      setKapakBusy(false);
    }
  };

  const handleCropCancel = () => {
    if (cropSrc) URL.revokeObjectURL(cropSrc);
    setCropSrc(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleKapakRemove = async () => {
    if (editingId && onDeleteKapak) {
      setKapakBusy(true);
      try {
        const ok = await onDeleteKapak();
        if (ok) setBookForm({ ...bookForm, kapak_url: "" });
      } finally {
        setKapakBusy(false);
      }
    }
    if (pendingPreview) URL.revokeObjectURL(pendingPreview);
    setPendingPreview(null);
    onPendingKapakChange?.(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const title = {
    book: editingId ? "Kitap Düzenle" : "Yeni Kitap",
    unit: unitForm.id ? "Ünite Düzenle" : "Yeni Ünite",
    topic: topicForm.id ? "Konu Düzenle" : "Yeni Konu",
    content: contentForm.id ? "İçerik Düzenle" : "Yeni İçerik",
  }[mode];

  const toggleSinif = (id: number) => {
    const selected = bookForm.sinif_seviyeleri.includes(id);
    const next = selected
      ? bookForm.sinif_seviyeleri.filter((x) => x !== id)
      : [...bookForm.sinif_seviyeleri, id];
    setBookForm({ ...bookForm, sinif_seviyeleri: next });
  };

  return (
    <>
      <div className="kk-drawer-backdrop" onClick={onClose} />
      <div className="kk-drawer" role="dialog" aria-modal="true" aria-label={title}>
        <div className="kk-drawer-header">
          <h3>{title}</h3>
          <button type="button" onClick={onClose} className="kk-drawer-close" aria-label="Kapat">
            <X size={16} />
          </button>
        </div>

        <div className="kk-drawer-body">
          {error && <div className="kk-error">{error}</div>}

          {mode === "book" && (
            <div className="kk-form-stack">
              <div className="kk-form-grid">
                <div className="kk-field" style={{ gridColumn: editingId ? undefined : "1 / -1" }}>
                  <label className="kk-label">Kitap Adı *</label>
                  <input type="text" className="kk-input" value={bookForm.ad} onChange={(e) => setBookForm({ ...bookForm, ad: e.target.value })} />
                </div>
                {editingId && (
                  <div className="kk-field">
                    <label className="kk-label">Kod <span className="kk-hint">(otomatik, değiştirilemez)</span></label>
                    <input type="text" className="kk-input" value={bookForm.kod} disabled readOnly style={{ opacity: 0.7 }} />
                  </div>
                )}
              </div>

              <div className="kk-form-grid">
                <div className="kk-field">
                  <label className="kk-label">Kitap Türü *</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Kitap türü"
                    value={bookForm.book_type}
                    onChange={(val) => setBookForm({ ...bookForm, book_type: val })}
                    options={[
                      { value: "", label: "Seçiniz" },
                      ...bookTypes.map((bt) => ({ value: String(bt.id), label: bt.ad })),
                    ]}
                  />
                </div>
                <div className="kk-field">
                  <label className="kk-label">Ders *</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="Ders"
                    value={bookForm.ders}
                    onChange={(val) => setBookForm({ ...bookForm, ders: val })}
                    options={[
                      { value: "", label: "Seçiniz" },
                      ...dersler.map((d) => ({ value: String(d.id), label: d.ad })),
                    ]}
                  />
                </div>
              </div>

              <div className="kk-field">
                <label className="kk-label">Sınıf Seviyesi * <span className="kk-hint">(birden fazla seçilebilir)</span></label>
                <div className="kk-chip-grid">
                  {sinifSeviyeleri.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className={`kk-chip${bookForm.sinif_seviyeleri.includes(s.id) ? " is-selected" : ""}`}
                      onClick={() => toggleSinif(s.id)}
                    >
                      {s.ad}
                    </button>
                  ))}
                </div>
              </div>

              <div className="kk-form-grid">
                <PublisherPicker
                  value={bookForm.publisher}
                  label={bookForm.yayinevi}
                  onChange={(publisherId, publisherAd) =>
                    setBookForm({ ...bookForm, publisher: publisherId, yayinevi: publisherAd })
                  }
                />
                <div className="kk-field">
                  <label className="kk-label">Yazar</label>
                  <input type="text" className="kk-input" value={bookForm.yazar} onChange={(e) => setBookForm({ ...bookForm, yazar: e.target.value })} />
                </div>
              </div>

              <div className="kk-form-grid">
                <div className="kk-field">
                  <label className="kk-label">Yayın Yılı</label>
                  <YearStepper
                    value={bookForm.yayin_yili || String(CURRENT_YEAR)}
                    onChange={(y) => setBookForm({ ...bookForm, yayin_yili: y })}
                  />
                </div>
                <div className="kk-field">
                  <label className="kk-label">Toplam Sayfa</label>
                  <input type="number" className="kk-input" value={bookForm.toplam_sayfa} onChange={(e) => setBookForm({ ...bookForm, toplam_sayfa: e.target.value })} />
                </div>
              </div>

              <div className="kk-field">
                <label className="kk-label">ISBN</label>
                <input
                  type="text"
                  className="kk-input"
                  value={bookForm.isbn}
                  onChange={(e) => setBookForm({ ...bookForm, isbn: e.target.value })}
                  placeholder="978-..."
                />
              </div>

              <div className="kk-difficulty-box">
                <label className="kk-label">Zorluk Seviyesi (0-10)</label>
                <div className="kk-form-grid">
                  <div className="kk-field">
                    <label className="kk-hint">Minimum</label>
                    <input type="number" min={0} max={10} className="kk-input" value={bookForm.zorluk_min} onChange={(e) => setBookForm({ ...bookForm, zorluk_min: e.target.value })} placeholder="0" />
                  </div>
                  <div className="kk-field">
                    <label className="kk-hint">Maksimum</label>
                    <input type="number" min={0} max={10} className="kk-input" value={bookForm.zorluk_max} onChange={(e) => setBookForm({ ...bookForm, zorluk_max: e.target.value })} placeholder="10" />
                  </div>
                </div>
              </div>

              <div className="kk-field">
                <label className="kk-label">Kapak Görseli</label>
                <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
                  <BookCover src={coverSrc} alt={bookForm.ad || "Kapak"} size="lg" zoomable={!!coverSrc} />
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 200 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      style={{ display: "none" }}
                      onChange={(e) => handleKapakPick(e.target.files?.[0] || null)}
                    />
                    <button
                      type="button"
                      className="kk-btn kk-btn-secondary"
                      disabled={kapakBusy || loading}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {kapakBusy ? "Yükleniyor…" : coverSrc ? "Kapak Değiştir" : "Kapak Görseli Ekle"}
                    </button>
                    {coverSrc && (
                      <button
                        type="button"
                        className="kk-btn kk-btn-danger-soft"
                        disabled={kapakBusy || loading}
                        onClick={handleKapakRemove}
                      >
                        Kapağı Kaldır
                      </button>
                    )}
                    <span className="kk-hint">
                      Varsayılan çıktı 600×600. Kırpma, büyütme ve küçültme ekranda manuel yapılır.
                      {!editingId ? " Kitap kaydedilince kapak yüklenir." : ""}
                    </span>
                  </div>
                </div>
              </div>

              <div className="kk-field">
                <label className="kk-label">Açıklama</label>
                <textarea className="kk-input" value={bookForm.aciklama} onChange={(e) => setBookForm({ ...bookForm, aciklama: e.target.value })} rows={3} style={{ resize: "vertical" }} />
              </div>

              <div className="kk-field">
                <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={bookForm.icerik_tamamlandi_mi}
                    onChange={(e) => setBookForm({ ...bookForm, icerik_tamamlandi_mi: e.target.checked })}
                    style={{ marginTop: 3 }}
                  />
                  <span>
                    <strong>İçerik tamamlandı</strong>
                    <span className="kk-hint" style={{ display: "block", marginTop: 4 }}>
                      Ünite/konu/içerik girişi bitti; kitap ödev havuzunda kullanıma hazır.
                    </span>
                  </span>
                </label>
              </div>

              {editingId && (
                <div className="kk-field">
                  <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={bookForm.aktif_mi}
                      onChange={(e) => setBookForm({ ...bookForm, aktif_mi: e.target.checked })}
                      style={{ marginTop: 3 }}
                    />
                    <span>
                      <strong>Aktif</strong>
                      <span className="kk-hint" style={{ display: "block", marginTop: 4 }}>
                        Pasife alınan kaynak yeni atama ve arama listelerinde görünmez; mevcut öğrenci
                        atamaları ve geçmiş kayıtlar korunur (kaynağı silmek yerine önerilen yöntem).
                      </span>
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          {mode === "unit" && (
            <div className="kk-form-stack">
              <div className="kk-form-grid">
                <div className="kk-field" style={{ gridColumn: "1 / -1" }}>
                  <label className="kk-label">Ünite Adı *</label>
                  <input
                    type="text"
                    className="kk-input"
                    value={unitForm.ad}
                    onChange={(e) => setUnitForm({ ...unitForm, ad: e.target.value })}
                    onBlur={() => {
                      const titled = toTitleCaseTr(unitForm.ad);
                      if (titled !== unitForm.ad) setUnitForm({ ...unitForm, ad: titled });
                    }}
                  />
                </div>
                <div className="kk-field">
                  <label className="kk-label">Sıra</label>
                  <input type="number" className="kk-input" value={unitForm.sira} onChange={(e) => setUnitForm({ ...unitForm, sira: parseInt(e.target.value) || 0 })} />
                </div>
              </div>
              <div className="kk-field">
                <label className="kk-label">Açıklama</label>
                <textarea className="kk-input" value={unitForm.aciklama} onChange={(e) => setUnitForm({ ...unitForm, aciklama: e.target.value })} rows={3} style={{ resize: "vertical" }} />
              </div>
            </div>
          )}

          {mode === "topic" && (
            <div className="kk-form-stack">
              <div className="kk-form-grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 110px" }}>
                <div className="kk-field">
                  <label className="kk-label">Konu Adı *</label>
                  <input
                    type="text"
                    className="kk-input"
                    value={topicForm.ad}
                    onChange={(e) => setTopicForm({ ...topicForm, ad: e.target.value })}
                    onBlur={() => {
                      const titled = toTitleCaseTr(topicForm.ad);
                      if (titled !== topicForm.ad) setTopicForm({ ...topicForm, ad: titled });
                    }}
                  />
                </div>
                <div className="kk-field">
                  <label className="kk-label">Sıra</label>
                  <input type="number" className="kk-input" value={topicForm.sira} onChange={(e) => setTopicForm({ ...topicForm, sira: parseInt(e.target.value) || 0 })} />
                </div>
              </div>
              <div className="kk-field">
                <label className="kk-label">Açıklama</label>
                <textarea className="kk-input" value={topicForm.aciklama} onChange={(e) => setTopicForm({ ...topicForm, aciklama: e.target.value })} rows={3} style={{ resize: "vertical" }} />
              </div>
            </div>
          )}

          {mode === "content" && (
            <div className="kk-form-stack">
              <div className="kk-field">
                <label className="kk-label">İçerik Adı *</label>
                <input type="text" className="kk-input" value={contentForm.ad} onChange={(e) => setContentForm({ ...contentForm, ad: e.target.value })} />
              </div>
              <div className="kk-form-grid">
                <div className="kk-field">
                  <label className="kk-label">İçerik Türü *</label>
                  <PortalSelect
                    fullWidth
                    ariaLabel="İçerik türü"
                    value={contentForm.content_type}
                    onChange={(val) => setContentForm({ ...contentForm, content_type: val })}
                    options={[
                      { value: "CUSTOM", label: "Özel İçerik" },
                      { value: "TEST_SET", label: "Test Seti" },
                      { value: "SUBJECT_SECTION", label: "Konu Anlatımı" },
                      { value: "PAGE_RANGE", label: "Sayfa Aralığı" },
                      { value: "EXERCISE", label: "Alıştırma" },
                      { value: "VIDEO", label: "Video" },
                    ]}
                  />
                </div>
                <div className="kk-field">
                  <label className="kk-label">Sıra</label>
                  <input type="number" className="kk-input" value={contentForm.sira} onChange={(e) => setContentForm({ ...contentForm, sira: parseInt(e.target.value) || 0 })} />
                </div>
              </div>
              {contentForm.content_type === "TEST_SET" && (
                <div className="kk-form-grid">
                  <div className="kk-field">
                    <label className="kk-label">Soru Sayısı *</label>
                    <input type="number" className="kk-input" value={contentForm.question_count} onChange={(e) => setContentForm({ ...contentForm, question_count: e.target.value })} />
                  </div>
                  <div className="kk-field">
                    <label className="kk-label">Zorluk</label>
                    <PortalSelect
                      fullWidth
                      ariaLabel="Zorluk"
                      value={contentForm.difficulty}
                      onChange={(val) => setContentForm({ ...contentForm, difficulty: val })}
                      options={[
                        { value: "EASY", label: "Kolay" },
                        { value: "MEDIUM", label: "Orta" },
                        { value: "HARD", label: "Zor" },
                        { value: "MIXED", label: "Karışık" },
                      ]}
                    />
                  </div>
                </div>
              )}
              {contentForm.content_type === "PAGE_RANGE" && (
                <div className="kk-form-grid">
                  <div className="kk-field">
                    <label className="kk-label">Başlangıç Sayfa</label>
                    <input type="number" className="kk-input" value={contentForm.page_start} onChange={(e) => setContentForm({ ...contentForm, page_start: e.target.value })} />
                  </div>
                  <div className="kk-field">
                    <label className="kk-label">Bitiş Sayfa</label>
                    <input type="number" className="kk-input" value={contentForm.page_end} onChange={(e) => setContentForm({ ...contentForm, page_end: e.target.value })} />
                  </div>
                </div>
              )}
              {contentForm.content_type === "SUBJECT_SECTION" && (
                <div className="kk-field">
                  <label className="kk-label">Tahmini Süre (dk)</label>
                  <input type="number" className="kk-input" value={contentForm.estimated_minutes} onChange={(e) => setContentForm({ ...contentForm, estimated_minutes: e.target.value })} />
                </div>
              )}
              {contentForm.content_type === "VIDEO" && (
                <div className="kk-field">
                  <label className="kk-label">Video URL *</label>
                  <input type="url" className="kk-input" value={contentForm.video_url} onChange={(e) => setContentForm({ ...contentForm, video_url: e.target.value })} placeholder="https://..." />
                </div>
              )}
              <div className="kk-field">
                <label className="kk-label">Açıklama</label>
                <textarea className="kk-input" value={contentForm.aciklama} onChange={(e) => setContentForm({ ...contentForm, aciklama: e.target.value })} rows={3} style={{ resize: "vertical" }} />
              </div>
            </div>
          )}
        </div>

        <div className="kk-drawer-footer">
          <button type="button" className="kk-btn kk-btn-secondary" onClick={onClose}>İptal</button>
          <button type="button" className="kk-btn kk-btn-primary" onClick={onSave} disabled={loading}>
            {loading ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </div>

      {cropSrc && (
        <CmsCoverCropper
          imageSrc={cropSrc}
          onCancel={handleCropCancel}
          onComplete={handleCropComplete}
          busy={kapakBusy}
          initialAspect="1:1"
          aspects={BOOK_KAPAK_ASPECTS}
          hideAspectPicker
          title="Kapak görselini ayarla"
          subtitle="Sürükleyin; +/- veya kaydırıcı ile büyütün/küçültün. Varsayılan çıktı: 600×600"
          confirmLabel="Kırp ve uygula"
        />
      )}
    </>
  );
}
