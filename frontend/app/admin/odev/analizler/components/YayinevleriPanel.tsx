"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Search } from "lucide-react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import {
  clearPublisherLogo,
  createPublisher,
  deletePublisher,
  fetchPublishers,
  updatePublisher,
  uploadPublisherLogo,
  type ResourcePublisher,
} from "@/lib/resources-api";
import { notifyResourcesChanged } from "@/lib/resources-events";
import { resolveMediaUrl } from "@/lib/resolve-media-url";
import ConfirmDialog from "./ConfirmDialog";
import SortableTable from "./SortableTable";

type FormState = {
  id: number | null;
  ad: string;
  kisa_ad: string;
  aciklama: string;
  eslesme_anahtarlari: string;
  aktif_mi: boolean;
  logo_url: string;
};

const EMPTY: FormState = {
  id: null,
  ad: "",
  kisa_ad: "",
  aciklama: "",
  eslesme_anahtarlari: "",
  aktif_mi: true,
  logo_url: "",
};

function PublisherLogoField({
  inputRef,
  previewUrl,
  savedUrl,
  onPick,
  onRemove,
}: {
  inputRef: React.RefObject<HTMLInputElement>;
  previewUrl: string | null;
  savedUrl: string;
  onPick: (file: File) => void;
  onRemove: () => void;
}) {
  const src = previewUrl || resolveMediaUrl(savedUrl);
  return (
    <div className="kk-field">
      <label className="kk-label">Logo</label>
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt="Yayınevi logosu"
            width={64}
            height={64}
            style={{
              width: 64,
              height: 64,
              borderRadius: 12,
              objectFit: "contain",
              border: "1px solid #e2e8f0",
              background: "#fff",
              flexShrink: 0,
            }}
          />
        ) : (
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 12,
              border: "1px dashed var(--ka-border)",
              background: "var(--ka-subtle)",
              color: "var(--ka-muted)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 12,
              flexShrink: 0,
            }}
          >
            Logo yok
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start" }}>
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPick(file);
            }}
          />
          <button type="button" className="kk-btn kk-btn-on-light" onClick={() => inputRef.current?.click()}>
            {src ? "Logoyu değiştir" : "Logo ekle"}
          </button>
          {src && (
            <button type="button" className="kk-btn kk-btn-on-light" onClick={onRemove}>
              Logoyu kaldır
            </button>
          )}
          <span className="ka-muted" style={{ fontSize: 12 }}>
            PNG, JPG veya WebP. Kayıttan sonra listedeki logo da güncellenir.
          </span>
        </div>
      </div>
    </div>
  );
}

function unwrapList(data: unknown): ResourcePublisher[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === "object" && Array.isArray((data as any).results)) {
    return (data as any).results;
  }
  return [];
}

export default function YayinevleriPanel({ refreshKey = 0 }: { refreshKey?: number }) {
  const [items, setItems] = useState<ResourcePublisher[]>([]);
  const [loading, setLoading] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [deleteBlock, setDeleteBlock] = useState<{
    message: string;
    books: Array<{ id: number; ad: string; kod?: string }>;
    book_count: number;
  } | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<ResourcePublisher | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetchPublishers(search ? { search } : undefined);
    if (!res.success) {
      setError(res.error || "Yayınevleri yüklenemedi");
      setItems([]);
    } else {
      setItems(unwrapList(res.data));
    }
    setLoading(false);
  }, [search]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    if (!drawerOpen && !deleteBlock) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (deleteBlock) setDeleteBlock(null);
      else if (drawerOpen) setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, deleteBlock]);

  useEffect(() => {
    if (!logoFile) {
      setLogoPreview(null);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  const resetLogoDraft = () => {
    setLogoFile(null);
    setRemoveLogo(false);
    if (logoInputRef.current) logoInputRef.current.value = "";
  };

  const openCreate = () => {
    setForm(EMPTY);
    resetLogoDraft();
    setError(null);
    setDrawerOpen(true);
  };

  const openEdit = (p: ResourcePublisher) => {
    setForm({
      id: p.id,
      ad: p.ad,
      kisa_ad: p.kisa_ad || "",
      aciklama: p.aciklama || "",
      eslesme_anahtarlari: p.eslesme_anahtarlari || "",
      aktif_mi: p.aktif_mi,
      logo_url: p.logo_url || "",
    });
    resetLogoDraft();
    setError(null);
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    if (!form.ad.trim()) {
      setError("Yayınevi adı zorunlu");
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      ad: form.ad.trim(),
      kisa_ad: form.kisa_ad.trim() || form.ad.trim(),
      aciklama: form.aciklama,
      eslesme_anahtarlari: form.eslesme_anahtarlari,
      aktif_mi: form.aktif_mi,
    };
    const res = form.id
      ? await updatePublisher(form.id, payload)
      : await createPublisher(payload);
    if (!res.success) {
      setSaving(false);
      setError(res.error || "Kaydedilemedi");
      return;
    }
    const savedId = form.id || res.data?.id;
    if (savedId && logoFile) {
      const up = await uploadPublisherLogo(savedId, logoFile);
      if (!up.success) {
        setSaving(false);
        setForm((prev) => ({ ...prev, id: savedId }));
        setError(up.error || "Yayınevi kaydedildi, logo yüklenemedi");
        return;
      }
    } else if (savedId && removeLogo) {
      const up = await clearPublisherLogo(savedId);
      if (!up.success) {
        setSaving(false);
        setForm((prev) => ({ ...prev, id: savedId }));
        setError(up.error || "Yayınevi kaydedildi, logo kaldırılamadı");
        return;
      }
    }
    setSaving(false);
    setDrawerOpen(false);
    resetLogoDraft();
    notifyResourcesChanged({ type: logoFile || removeLogo ? "publisher-logo" : "publisher" });
    load();
  };

  const executeDelete = async () => {
    if (!confirmDeleteTarget) return;
    const p = confirmDeleteTarget;
    setDeleting(true);
    const res = await deletePublisher(p.id);
    setDeleting(false);
    setConfirmDeleteTarget(null);
    if (!res.success) {
      const data = res.data as {
        books?: Array<{ id: number; ad: string; kod?: string }>;
        book_count?: number;
      } | undefined;
      setDeleteBlock({
        message: res.error || "Silinemedi",
        books: data?.books || [],
        book_count: data?.book_count || 0,
      });
      return;
    }
    notifyResourcesChanged({ type: "publisher" });
    load();
  };

  const handleLogo = async (id: number, file: File) => {
    setError(null);
    const res = await uploadPublisherLogo(id, file);
    if (!res.success) {
      setError(res.error || "Logo yüklenemedi");
      return;
    }
    notifyResourcesChanged({ type: "publisher-logo" });
    await load();
  };

  return (
    <div>
      <div className="ka-toolbar-card">
        <div className="ka-search-wrap" style={{ maxWidth: 340 }}>
          <Search size={15} className="ka-search-icon" aria-hidden />
          <input
            className="ka-search-input"
            placeholder="Yayınevi ara…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <button type="button" className="ka-pill-btn is-primary" onClick={openCreate}>
          <Plus size={15} aria-hidden />
          <span>Yayınevi Ekle</span>
        </button>
      </div>
      {error && !drawerOpen && (
        <div className="ka-alert-error" role="alert">
          <span>{error}</span>
          <button
            type="button"
            style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", textDecoration: "underline", fontWeight: 600 }}
            onClick={() => setError(null)}
          >
            Kapat
          </button>
        </div>
      )}

      {loading ? (
        <PageLoadingCard label="Yayınevleri yükleniyor…" />
      ) : (
        <div className="ka-card ka-card-flush">
        <SortableTable
          rows={items}
          rowKey={(r) => r.id}
          columns={[
            {
              key: "ad",
              label: "Yayınevi",
              type: "text",
              render: (p) => {
                const logoSrc = resolveMediaUrl(p.logo_url || (p as any).logo || null);
                return (
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    {logoSrc ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={logoSrc}
                        alt=""
                        width={36}
                        height={36}
                        style={{
                          borderRadius: 8,
                          objectFit: "cover",
                          border: "1px solid #e2e8f0",
                          background: "#fff",
                          flexShrink: 0,
                        }}
                      />
                    ) : (
                      <div
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          background: "var(--ka-subtle)",
                          border: "1px solid var(--ka-border-subtle)",
                          flexShrink: 0,
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: 12,
                          fontWeight: 700,
                          color: "var(--ka-muted)",
                        }}
                      >
                        {(p.ad || "?").slice(0, 1).toLocaleUpperCase("tr")}
                      </div>
                    )}
                    <div>
                      <div style={{ fontWeight: 700 }}>{p.ad}</div>
                      {p.kisa_ad && <div className="ka-muted" style={{ fontSize: 12 }}>{p.kisa_ad}</div>}
                    </div>
                  </div>
                );
              },
            },
            { key: "book_count", label: "Kitap", type: "number", render: (p) => p.book_count ?? 0 },
            {
              key: "student_usage_count",
              label: "Havuzdaki öğrenci",
              hint: "Bu yayınevinin kitaplarını kaynak havuzunda tutan atama sayısı",
              type: "number",
              render: (p) => p.student_usage_count ?? 0,
            },
            {
              key: "aktif_mi",
              label: "Durum",
              type: "text",
              render: (p) => (
                <span className={`ka-badge ${p.aktif_mi ? "is-good" : "is-muted"}`}>
                  {p.aktif_mi ? "Aktif" : "Pasif"}
                </span>
              ),
            },
            {
              key: "id",
              label: "İşlem",
              sortable: false,
              type: "text",
              render: (p) => (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <label className="ka-pill-btn is-sm" style={{ cursor: "pointer" }}>
                    {p.logo_url ? "Logoyu değiştir" : "Logo"}
                    <input
                      key={`${p.id}-${p.logo_url || "none"}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) handleLogo(p.id, f);
                      }}
                    />
                  </label>
                  <button type="button" className="ka-pill-btn is-sm" onClick={() => openEdit(p)}>Düzenle</button>
                  <button type="button" className="ka-pill-btn is-sm is-danger-soft" onClick={() => setConfirmDeleteTarget(p)}>Sil</button>
                </div>
              ),
            },
          ]}
        />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title="Yayınevi Sil"
        message={`“${confirmDeleteTarget?.ad || ""}” yayınevini silmek istediğinize emin misiniz?`}
        confirmLabel="Sil"
        danger
        busy={deleting}
        onCancel={() => setConfirmDeleteTarget(null)}
        onConfirm={() => void executeDelete()}
      />

      {deleteBlock && (
        <>
          <div className="kk-drawer-backdrop" onClick={() => setDeleteBlock(null)} />
          <div className="kk-drawer" role="dialog" aria-modal="true" aria-label="Silinemedi">
            <div className="kk-drawer-header">
              <h2>Silinemedi</h2>
              <button type="button" aria-label="Kapat" onClick={() => setDeleteBlock(null)}>×</button>
            </div>
            <div className="kk-drawer-body">
              <p style={{ color: "#b91c1c", fontWeight: 600 }}>{deleteBlock.message}</p>
              <p className="ka-muted">
                Bağlı kitaplar ({deleteBlock.book_count}):
              </p>
              <ol style={{ paddingLeft: 20 }}>
                {deleteBlock.books.map((b, i) => (
                  <li key={b.id}>{i + 1}. {b.ad}{b.kod ? ` (${b.kod})` : ""}</li>
                ))}
              </ol>
              {deleteBlock.book_count > deleteBlock.books.length && (
                <p className="ka-muted" style={{ fontSize: 13 }}>
                  … ve {deleteBlock.book_count - deleteBlock.books.length} kitap daha
                </p>
              )}
            </div>
            <div className="kk-drawer-footer">
              <button type="button" className="kk-btn kk-btn-active-on-light" onClick={() => setDeleteBlock(null)}>
                Tamam
              </button>
            </div>
          </div>
        </>
      )}

      {drawerOpen && (
        <>
          <div className="kk-drawer-backdrop" onClick={() => setDrawerOpen(false)} />
          <div className="kk-drawer" role="dialog" aria-modal="true" aria-label={form.id ? "Yayınevi Düzenle" : "Yeni Yayınevi"}>
            <div className="kk-drawer-header">
              <h2>{form.id ? "Yayınevi Düzenle" : "Yeni Yayınevi"}</h2>
              <button type="button" aria-label="Kapat" onClick={() => setDrawerOpen(false)}>×</button>
            </div>
            <div className="kk-drawer-body">
              <PublisherLogoField
                inputRef={logoInputRef}
                previewUrl={logoPreview}
                savedUrl={removeLogo ? "" : form.logo_url}
                onPick={(file) => {
                  setLogoFile(file);
                  setRemoveLogo(false);
                }}
                onRemove={() => {
                  setLogoFile(null);
                  setRemoveLogo(true);
                  if (logoInputRef.current) logoInputRef.current.value = "";
                }}
              />
              <div className="kk-field">
                <label className="kk-label">Yayınevi Adı *</label>
                <input className="kk-input" value={form.ad} onChange={(e) => setForm({ ...form, ad: e.target.value })} />
              </div>
              <div className="kk-field">
                <label className="kk-label">Kısa Ad</label>
                <input className="kk-input" value={form.kisa_ad} onChange={(e) => setForm({ ...form, kisa_ad: e.target.value })} />
              </div>
              <div className="kk-field">
                <label className="kk-label">Eşleşme Anahtarları</label>
                <input
                  className="kk-input"
                  placeholder="virgülle: 3D, 3d yay, …"
                  value={form.eslesme_anahtarlari}
                  onChange={(e) => setForm({ ...form, eslesme_anahtarlari: e.target.value })}
                />
              </div>
              <div className="kk-field">
                <label className="kk-label">Açıklama</label>
                <textarea className="kk-input" rows={3} value={form.aciklama} onChange={(e) => setForm({ ...form, aciklama: e.target.value })} />
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <input type="checkbox" checked={form.aktif_mi} onChange={(e) => setForm({ ...form, aktif_mi: e.target.checked })} />
                Aktif
              </label>
              {error && <div style={{ color: "#b91c1c", marginTop: 12 }}>{error}</div>}
            </div>
            <div className="kk-drawer-footer">
              <button type="button" className="kk-btn kk-btn-on-light" onClick={() => setDrawerOpen(false)}>İptal</button>
              <button type="button" className="kk-btn kk-btn-active-on-light" disabled={saving} onClick={handleSave}>
                {saving ? "Kaydediliyor…" : "Kaydet"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
