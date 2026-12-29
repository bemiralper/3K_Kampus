"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Calendar, Clock, FileText, Pencil, Plus, Save, Search, Tag, Trash2, X } from "lucide-react";
import AppDatePicker from "@/components/ui/AppDatePicker";
import "../../ogrenci-drawers-aura.css";
import {
  DEFAULT_NOT_KATEGORILER,
  NOT_KATEGORI_COLORS,
  createOgrenciNot,
  deleteOgrenciNot,
  fetchOgrenciNotGecmis,
  fetchOgrenciNotlar,
  updateOgrenciNot,
  type OgrenciNotAuditItem,
  type OgrenciNotItem,
  type OgrenciNotKategori,
  type OgrenciNotPayload,
} from "@/lib/ogrenci-notlar-api";
import ConfirmModal from "../ConfirmModal";

interface NotlarTabProps {
  ogrenciId: number;
}

type FormState = {
  baslik: string;
  icerik: string;
  kategori: string;
  tarih: string;
  saat: string;
};

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function toLocalParts(iso: string | null | undefined): { tarih: string; saat: string } {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return {
      tarih: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
      saat: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    };
  }
  return {
    tarih: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
    saat: `${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
  };
}

function partsToIso(tarih: string, saat: string): string {
  const t = saat && saat.length === 5 ? `${saat}:00` : saat || "00:00:00";
  return `${tarih}T${t}`;
}

function formatDayHeader(iso: string | null): string {
  if (!iso) return "Tarihsiz";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Tarihsiz";
  return d.toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dayKey(iso: string | null): string {
  if (!iso) return "unknown";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function emptyForm(kategori = "genel"): FormState {
  const parts = toLocalParts(null);
  return {
    baslik: "",
    icerik: "",
    kategori,
    tarih: parts.tarih,
    saat: parts.saat,
  };
}

export default function NotlarTab({ ogrenciId }: NotlarTabProps) {
  const [notes, setNotes] = useState<OgrenciNotItem[]>([]);
  const [kategoriler, setKategoriler] = useState<OgrenciNotKategori[]>(DEFAULT_NOT_KATEGORILER);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeKategori, setActiveKategori] = useState("");
  const [qDraft, setQDraft] = useState("");
  const [q, setQ] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<OgrenciNotItem | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<OgrenciNotItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [historyNote, setHistoryNote] = useState<OgrenciNotItem | null>(null);
  const [history, setHistory] = useState<OgrenciNotAuditItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const dateRef = useRef<HTMLDivElement | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const initialFormRef = useRef<string>("");

  const hasDateFilter = Boolean(dateFrom || dateTo);

  useEffect(() => {
    if (!dateOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.(".adp-popover")) return;
      if (dateRef.current && !dateRef.current.contains(target as Node)) setDateOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [dateOpen]);

  const drawerOpen = formOpen || Boolean(historyNote);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchOgrenciNotlar(ogrenciId, {
      kategori: activeKategori || undefined,
      q: q || undefined,
      date_from: dateFrom || undefined,
      date_to: dateTo || undefined,
    });
    if (res.success && res.data) {
      setNotes(res.data.notlar || []);
      if (res.data.kategoriler?.length) setKategoriler(res.data.kategoriler);
    } else {
      setError(res.error || "Notlar yüklenemedi.");
    }
    setLoading(false);
  }, [ogrenciId, activeKategori, q, dateFrom, dateTo]);

  useEffect(() => {
    const trimmed = qDraft.trim();
    if (trimmed === q) return;
    const timer = window.setTimeout(() => setQ(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [qDraft, q]);

  useEffect(() => {
    load();
  }, [load]);

  const closeForm = useCallback(() => {
    if (saving) return;
    if (initialFormRef.current && JSON.stringify(form) !== initialFormRef.current) {
      setConfirmDiscardOpen(true);
      return;
    }
    setFormOpen(false);
    setEditing(null);
    setFormError(null);
  }, [saving, form]);

  const closeHistory = useCallback(() => {
    setHistoryNote(null);
    setHistory([]);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteTarget) {
        if (!deleting) setDeleteTarget(null);
        return;
      }
      if (formOpen) closeForm();
      else if (historyNote) closeHistory();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteTarget, deleting, formOpen, historyNote, closeForm, closeHistory]);

  useEffect(() => {
    if (drawerOpen || deleteTarget) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen, deleteTarget]);

  const grouped = useMemo(() => {
    const map = new Map<string, OgrenciNotItem[]>();
    for (const note of notes) {
      const key = dayKey(note.not_zamani);
      const list = map.get(key) || [];
      list.push(note);
      map.set(key, list);
    }
    return Array.from(map.entries());
  }, [notes]);

  const openCreate = () => {
    const next = emptyForm(activeKategori && activeKategori !== "sozlesme" ? activeKategori : "genel");
    setHistoryNote(null);
    setEditing(null);
    setForm(next);
    initialFormRef.current = JSON.stringify(next);
    setFormError(null);
    setFormOpen(true);
  };

  const openEdit = (note: OgrenciNotItem) => {
    if (!note.editable) return;
    setHistoryNote(null);
    const parts = toLocalParts(note.not_zamani);
    const next = {
      baslik: note.baslik,
      icerik: note.icerik,
      kategori: note.kategori,
      tarih: parts.tarih,
      saat: parts.saat,
    };
    setEditing(note);
    setForm(next);
    initialFormRef.current = JSON.stringify(next);
    setFormError(null);
    setFormOpen(true);
  };

  const submitForm = async () => {
    setSaving(true);
    setFormError(null);
    if (!form.baslik.trim() || !form.icerik.trim()) {
      setFormError("Başlık ve içerik zorunludur.");
      setSaving(false);
      return;
    }
    if (!form.tarih) {
      setFormError("Tarih seçimi zorunludur.");
      setSaving(false);
      return;
    }
    const payload: OgrenciNotPayload = {
      baslik: form.baslik.trim(),
      icerik: form.icerik.trim(),
      kategori: form.kategori,
      not_zamani: partsToIso(form.tarih, form.saat),
    };
    const res = editing
      ? await updateOgrenciNot(ogrenciId, editing.id, payload)
      : await createOgrenciNot(ogrenciId, payload);
    if (!res.success) {
      setFormError(res.error || "Kayıt başarısız.");
      setSaving(false);
      return;
    }
    setSaving(false);
    setFormOpen(false);
    setEditing(null);
    await load();
  };

  const confirmDelete = async () => {
    if (!deleteTarget?.editable) return;
    setDeleting(true);
    const res = await deleteOgrenciNot(ogrenciId, deleteTarget.id);
    setDeleting(false);
    if (!res.success) {
      setDeleteTarget(null);
      setError(res.error || "Silme başarısız.");
      return;
    }
    setDeleteTarget(null);
    await load();
  };

  const openHistory = async (note: OgrenciNotItem) => {
    if (note.source !== "manual" || typeof note.id !== "number") return;
    setFormOpen(false);
    setHistoryNote(note);
    setHistory([]);
    setHistoryLoading(true);
    const res = await fetchOgrenciNotGecmis(ogrenciId, note.id);
    if (res.success && res.data) setHistory(res.data.gecmis || []);
    setHistoryLoading(false);
  };

  if (loading) {
    return (
      <section className="ogd-state-card">
        <div className="ogd-spinner" />
        <p style={{ color: "var(--ogd-text-3)", margin: 0, fontSize: 13.5 }}>Notlar yükleniyor…</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="ogd-state-card">
        <AlertCircle size={34} color="var(--ogd-danger)" strokeWidth={1.7} />
        <p style={{ color: "var(--ogd-danger)", margin: 0, fontSize: 14, fontWeight: 600 }}>{error}</p>
        <button type="button" className="ogd-btn ogd-btn-sm" onClick={load}>
          Tekrar dene
        </button>
      </section>
    );
  }

  const selectedKategoriColor = NOT_KATEGORI_COLORS[form.kategori] || "#64748b";

  return (
    <div className="tab-panel notlar-tab">
      <section className="ogd-panel-card" aria-label="Öğrenci notları">
        <div className="ogd-panel-head">
          <div className="ogd-panel-title-wrap">
            <span className="ogd-panel-icon">
              <FileText size={18} strokeWidth={2.1} />
            </span>
            <div>
              <h3 className="ogd-panel-title">
                Notlar
                <span className="ogd-count-badge">{notes.length}</span>
              </h3>
              <p className="ogd-panel-sub">Zaman çizelgesi, kategori filtreleri ve işlem geçmişi</p>
            </div>
          </div>
          <button type="button" className="ogd-btn ogd-btn-primary" onClick={openCreate}>
            <Plus size={15} strokeWidth={2.4} />
            Not Ekle
          </button>
        </div>

        <div className="ogd-panel-body">
          {/* Single-row Toolbar: Pill Search + Compact Date Popover */}
          <div className="ogd-not-toolbar">
            <div className="ogd-search-pill">
              <Search size={16} strokeWidth={2.1} />
              <input
                type="search"
                aria-label="Notlarda ara"
                placeholder="Notlarda ara…"
                value={qDraft}
                onChange={(e) => setQDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setQ(qDraft.trim());
                }}
              />
              {qDraft && (
                <button
                  type="button"
                  onClick={() => { setQDraft(""); setQ(""); }}
                  aria-label="Aramayı temizle"
                  style={{ border: 0, background: "transparent", color: "var(--ogd-text-3)", cursor: "pointer", display: "inline-flex", padding: 2 }}
                >
                  <X size={14} strokeWidth={2.2} />
                </button>
              )}
            </div>

            <div className="ogd-date-popover-wrap" ref={dateRef}>
              <button
                type="button"
                className="ogd-btn"
                onClick={() => setDateOpen((prev) => !prev)}
                style={hasDateFilter ? { borderColor: "var(--ogd-brand)", color: "var(--ogd-brand)", background: "var(--ogd-brand-soft)" } : undefined}
              >
                <Calendar size={15} strokeWidth={2.1} />
                {hasDateFilter ? "Tarih Seçili" : "Tarih"}
              </button>
              {dateOpen && (
                <div className="ogd-date-popover" role="dialog" aria-label="Tarih aralığı filtresi">
                  <label>
                    Başlangıç Tarihi
                    <AppDatePicker size="small" value={dateFrom} onChange={setDateFrom} />
                  </label>
                  <label>
                    Bitiş Tarihi
                    <AppDatePicker size="small" value={dateTo} onChange={setDateTo} />
                  </label>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <button
                      type="button"
                      className="ogd-btn ogd-btn-sm"
                      onClick={() => { setDateFrom(""); setDateTo(""); setDateOpen(false); }}
                    >
                      Temizle
                    </button>
                    <button
                      type="button"
                      className="ogd-btn ogd-btn-primary ogd-btn-sm"
                      onClick={() => setDateOpen(false)}
                    >
                      Uygula
                    </button>
                  </div>
                </div>
              )}
            </div>

            {(hasDateFilter || q || activeKategori) && (
              <button
                type="button"
                className="ogd-btn ogd-btn-sm"
                onClick={() => { setActiveKategori(""); setQDraft(""); setQ(""); setDateFrom(""); setDateTo(""); }}
              >
                <X size={13} strokeWidth={2.3} />
                Sıfırla
              </button>
            )}
          </div>

          {/* Single-row horizontally scrollable category filter rail */}
          <div className="ogd-chip-rail" role="tablist" aria-label="Not kategorileri">
            <button
              type="button"
              className={`ogd-filter-chip${activeKategori === "" ? " is-active" : ""}`}
              onClick={() => setActiveKategori("")}
            >
              Tümü
            </button>
            {kategoriler.map((k) => {
              const color = NOT_KATEGORI_COLORS[k.code] || "#64748b";
              const isAct = activeKategori === k.code;
              return (
                <button
                  key={k.code}
                  type="button"
                  className={`ogd-filter-chip${isAct ? " is-active" : ""}`}
                  style={isAct ? { background: color, borderColor: color, color: "#fff" } : undefined}
                  onClick={() => setActiveKategori(k.code)}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: "50%",
                      background: isAct ? "#fff" : color,
                      flexShrink: 0,
                    }}
                  />
                  {k.label}
                </button>
              );
            })}
          </div>

          {notes.length === 0 ? (
            <div className="empty-state">
              <span className="ogd-panel-icon" style={{ width: 52, height: 52, borderRadius: 18 }}>
                <FileText size={22} strokeWidth={1.8} />
              </span>
              <h4>Bu öğrenci için not bulunmuyor</h4>
              <p style={{ margin: 0, fontSize: 13.5 }}>Arama/filtre kriterlerini temizleyin veya yeni bir not ekleyin.</p>
              <button type="button" className="ogd-btn ogd-btn-primary" onClick={openCreate}>
                <Plus size={15} strokeWidth={2.4} />
                İlk Notu Ekle
              </button>
            </div>
          ) : (
            <div className="notlar-timeline">
              {grouped.map(([key, dayNotes]) => (
                <div key={key} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div className="ogd-kv-label" style={{ fontSize: 12, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.05em" }}>
                    {formatDayHeader(dayNotes[0]?.not_zamani)}
                  </div>
                  {dayNotes.map((note) => {
                    const color = NOT_KATEGORI_COLORS[note.kategori] || "#64748b";
                    const isContract = note.source === "sozlesme";
                    const author = note.created_by_name || "Sistem";
                    const initials = author.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "S";
                    return (
                      <article
                        key={String(note.id)}
                        className="ogd-note-card"
                        style={{ ["--note-accent" as string]: color }}
                      >
                        <div className="ogd-note-head">
                          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                            <span
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: 5,
                                padding: "3px 10px",
                                borderRadius: 999,
                                fontSize: 11.5,
                                fontWeight: 700,
                                color,
                                background: `${color}18`,
                              }}
                            >
                              {note.kategori_label || note.kategori}
                            </span>
                            {isContract && (
                              <span className="ogd-role-pill">Sözleşme{note.sozlesme_no ? ` · ${note.sozlesme_no}` : ""}</span>
                            )}
                          </div>
                          <span className="ogd-conv-time ogd-mono">{formatTime(note.not_zamani)}</span>
                        </div>

                        <h4 className="ogd-note-title">{note.baslik}</h4>
                        <p className="ogd-note-body">{note.icerik}</p>

                        <div className="ogd-note-foot">
                          <span className="ogd-author-chip">
                            <span className="ogd-author-dot">{initials}</span>
                            <span>{author}</span>
                            {note.created_at ? <span className="ogd-mono" style={{ opacity: 0.72 }}>· {formatDateTime(note.created_at)}</span> : null}
                          </span>

                          {!isContract && (
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              <button type="button" className="ogd-circle-icon" onClick={() => openHistory(note)} title="Geçmiş" aria-label="İşlem geçmişi">
                                <Clock size={14} strokeWidth={2.1} />
                              </button>
                              <button type="button" className="ogd-circle-icon" onClick={() => openEdit(note)} title="Düzenle" aria-label="Notu düzenle">
                                <Pencil size={14} strokeWidth={2.1} />
                              </button>
                              <button type="button" className="ogd-circle-icon is-danger" onClick={() => setDeleteTarget(note)} title="Sil" aria-label="Notu sil">
                                <Trash2 size={14} strokeWidth={2.1} />
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Floating Aura Glass Form Drawer */}
      {formOpen && typeof document !== "undefined" && createPortal(
        <div className="ogd-drw-portal">
          <div className="ogd-drw-backdrop" onClick={closeForm} />
          <div className="ogd-drw-panel is-narrow" role="dialog" aria-modal="true" aria-label={editing ? "Notu Düzenle" : "Yeni Not Ekle"}>
            <div className="ogd-drw-head">
              <div className="ogd-drw-head-left">
                <span className="ogd-drw-badge" style={{ background: selectedKategoriColor }}>
                  <FileText size={20} strokeWidth={2.2} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <h2 className="ogd-drw-title">{editing ? "Notu Düzenle" : "Yeni Not Ekle"}</h2>
                  <p className="ogd-drw-sub">
                    <span>{editing ? "Mevcut not kaydını güncelle" : "Öğrenci zaman çizelgesine ekle"}</span>
                  </p>
                </div>
              </div>
              <button type="button" className="ogd-drw-close" onClick={closeForm} aria-label="Kapat">
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="ogd-drw-body">
              {formError && (
                <div className="ogd-drw-alert is-err" role="alert">
                  <AlertCircle size={17} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{formError}</span>
                </div>
              )}

              <div className="ogd-fcard">
                <h3 className="ogd-fcard-title">
                  <span className="ogd-fcard-icon"><Tag size={14} strokeWidth={2.2} /></span>
                  Kategori
                </h3>
                <div className="ogd-pill-grid">
                  {kategoriler.map((k) => {
                    const color = NOT_KATEGORI_COLORS[k.code] || "#64748b";
                    const selected = form.kategori === k.code;
                    return (
                      <button
                        key={k.code}
                        type="button"
                        className={`ogd-pick-pill${selected ? " is-active" : ""}`}
                        style={selected ? { background: color, borderColor: color, color: "#fff" } : undefined}
                        onClick={() => setForm((f) => ({ ...f, kategori: k.code }))}
                      >
                        <span
                          style={{
                            width: 7,
                            height: 7,
                            borderRadius: "50%",
                            background: selected ? "#fff" : color,
                            flexShrink: 0,
                          }}
                        />
                        {k.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="ogd-fcard">
                <h3 className="ogd-fcard-title">
                  <span className="ogd-fcard-icon"><FileText size={14} strokeWidth={2.2} /></span>
                  Not İçeriği
                </h3>
                <div className="ogd-field">
                  <label className="ogd-label" htmlFor="not-baslik">Başlık *</label>
                  <input
                    id="not-baslik"
                    type="text"
                    className="ogd-input"
                    value={form.baslik}
                    onChange={(e) => setForm((f) => ({ ...f, baslik: e.target.value }))}
                    maxLength={255}
                    placeholder="Örn. Ödeme planı görüşmesi"
                    autoFocus
                  />
                </div>
                <div className="ogd-field">
                  <div className="ogd-label-row">
                    <label className="ogd-label" htmlFor="not-icerik">İçerik *</label>
                    <span className="ogd-label-hint">{form.icerik.length} karakter</span>
                  </div>
                  <textarea
                    id="not-icerik"
                    className="ogd-textarea"
                    rows={5}
                    value={form.icerik}
                    onChange={(e) => setForm((f) => ({ ...f, icerik: e.target.value }))}
                    placeholder="Görüşme, olay veya kayıt detayını yazın…"
                  />
                </div>
              </div>

              <div className="ogd-fcard">
                <h3 className="ogd-fcard-title">
                  <span className="ogd-fcard-icon"><Calendar size={14} strokeWidth={2.2} /></span>
                  Olay Zamanı
                </h3>
                <div className="ogd-fgrid-2">
                  <div className="ogd-field">
                    <label className="ogd-label" htmlFor="not-tarih">Tarih</label>
                    <AppDatePicker
                      id="not-tarih"
                      value={form.tarih}
                      allowClear={false}
                      onChange={(iso) => setForm((f) => ({ ...f, tarih: iso }))}
                    />
                  </div>
                  <div className="ogd-field">
                    <label className="ogd-label" htmlFor="not-saat">Saat</label>
                    <input
                      id="not-saat"
                      type="time"
                      className="ogd-input"
                      value={form.saat}
                      onChange={(e) => setForm((f) => ({ ...f, saat: e.target.value }))}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="ogd-drw-foot">
              <button type="button" className="ogd-drw-btn" disabled={saving} onClick={closeForm}>
                İptal
              </button>
              <button type="button" className="ogd-drw-btn is-primary" disabled={saving} onClick={submitForm}>
                <Save size={16} strokeWidth={2.2} />
                {saving ? "Kaydediliyor…" : editing ? "Kaydet" : "Notu Kaydet"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Floating Aura Glass History Drawer */}
      {historyNote && !formOpen && typeof document !== "undefined" && createPortal(
        <div className="ogd-drw-portal">
          <div className="ogd-drw-backdrop" onClick={closeHistory} />
          <div className="ogd-drw-panel is-narrow" role="dialog" aria-modal="true" aria-label="İşlem Geçmişi">
            <div className="ogd-drw-head">
              <div className="ogd-drw-head-left">
                <span className="ogd-drw-badge">
                  <Clock size={20} strokeWidth={2.2} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <h2 className="ogd-drw-title">İşlem Geçmişi</h2>
                  <p className="ogd-drw-sub">
                    <span>{historyNote.baslik}</span>
                    <span className="ogd-drw-sub-pill">{historyNote.kategori_label}</span>
                  </p>
                </div>
              </div>
              <button type="button" className="ogd-drw-close" onClick={closeHistory} aria-label="Kapat">
                <X size={18} strokeWidth={2.2} />
              </button>
            </div>

            <div className="ogd-drw-body">
              {historyLoading ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "40px 16px", gap: 10 }}>
                  <div className="ogd-spinner" />
                  <span style={{ color: "var(--drw-text-3)", fontSize: 13 }}>Geçmiş yükleniyor…</span>
                </div>
              ) : history.length === 0 ? (
                <div className="ogd-fcard" style={{ textAlign: "center", padding: "32px 18px" }}>
                  <p className="ogd-field-help">Bu nota ait kayıtlı değişiklik bulunmuyor.</p>
                </div>
              ) : (
                <ul className="ogd-hist-list">
                  {history.map((h) => (
                    <li key={h.id} className="ogd-hist-item">
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 12.5, color: "var(--drw-text)" }} className="ogd-mono">
                          {formatDateTime(h.performed_at)}
                        </strong>
                        <span className="ogd-drw-sub-pill">{h.action_label}</span>
                      </div>
                      <p style={{ margin: 0, fontSize: 13, color: "var(--drw-text-2)", lineHeight: 1.5 }}>
                        {h.description || h.action_label}
                      </p>
                      {h.performed_by_name && (
                        <span style={{ fontSize: 11.5, color: "var(--drw-text-3)", fontWeight: 600 }}>
                          {h.performed_by_name}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="ogd-drw-foot" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="ogd-drw-btn" onClick={closeHistory}>
                Kapat
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Silme onayı */}
      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Notu sil"
        description={deleteTarget ? `“${deleteTarget.baslik}” başlıklı not silinecek. Devam etmek istiyor musunuz?` : ""}
        confirmLabel="Evet, Sil"
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => !deleting && setDeleteTarget(null)}
      />

      <ConfirmModal
        open={confirmDiscardOpen}
        title="Kaydedilmemiş değişiklikler"
        description="Not üzerinde yaptığınız değişiklikler kaydedilmedi. Kapatırsanız kaybolacak."
        confirmLabel="Kaydetmeden Kapat"
        danger
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          setFormOpen(false);
          setEditing(null);
          setFormError(null);
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />

      <style jsx>{`
        .notlar-tab { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
        .notlar-timeline { display: flex; flex-direction: column; gap: 22px; }
      `}</style>
    </div>
  );
}
