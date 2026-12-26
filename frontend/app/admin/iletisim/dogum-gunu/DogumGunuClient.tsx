"use client";

import Link from "next/link";
import { DragEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ImagePlus, Maximize2, Power, Trash2, UploadCloud, X } from "lucide-react";
import {
  CommConfirmDialog,
  type CommConfirmState,
} from "@/components/communication";
import { useHubActionsSlot } from "@/components/communication/useHubActionsSlot";
import { useSheetChrome } from "@/components/communication/useSheetChrome";
import "@/components/communication/communication.css";
import "@/components/communication/templates-hub-modern.css";
import "@/components/communication/templates-studio.css";
import {
  BirthdayMediaAsset,
  deleteBirthdayMedia,
  fetchBirthdayMedia,
  updateBirthdayMedia,
  uploadBirthdayMedia,
} from "@/lib/communication-api";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

type StatusFilter = "all" | "active" | "passive";

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export default function DogumGunuClient() {
  const [assets, setAssets] = useState<BirthdayMediaAsset[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<CommConfirmState | null>(null);
  const [previewAsset, setPreviewAsset] = useState<BirthdayMediaAsset | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const reqSeqRef = useRef(0);
  const hubActionsSlot = useHubActionsSlot();
  useSheetChrome(Boolean(previewAsset?.url), () => setPreviewAsset(null));

  const load = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    try {
      const res = await fetchBirthdayMedia();
      if (seq !== reqSeqRef.current) return;
      setAssets(res.assets || []);
      setError(null);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Görseller yüklenemedi");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const stats = useMemo(() => {
    const active = assets.filter((a) => a.is_active).length;
    return { total: assets.length, active, passive: assets.length - active };
  }, [assets]);

  const visibleAssets = useMemo(() => {
    if (statusFilter === "active") return assets.filter((a) => a.is_active);
    if (statusFilter === "passive") return assets.filter((a) => !a.is_active);
    return assets;
  }, [assets, statusFilter]);

  const onUpload = async (file: File | null) => {
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type)) {
      setMessage(null);
      setError("Yalnızca PNG, JPEG veya WEBP görsel yüklenebilir.");
      return;
    }
    if (file.size <= 0) {
      setMessage(null);
      setError("Boş dosya yüklenemez.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setMessage(null);
      setError("Görsel boyutu en fazla 5 MB olabilir.");
      return;
    }
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      await uploadBirthdayMedia(file);
      setMessage("Görsel havuza eklendi.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Yükleme başarısız");
    } finally {
      setUploading(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0] || null;
    void onUpload(file);
  };

  const toggleActive = async (asset: BirthdayMediaAsset) => {
    setBusyId(asset.id);
    setError(null);
    setMessage(null);
    try {
      await updateBirthdayMedia(asset.id, { is_active: !asset.is_active });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Güncellenemedi");
    } finally {
      setBusyId(null);
    }
  };

  const askDelete = (asset: BirthdayMediaAsset) => {
    setConfirm({
      title: "Görseli sil",
      description: `“${asset.original_name}” havuzdan kaldırılacak. Bu işlem geri alınamaz.`,
      confirmLabel: "Sil",
      danger: true,
      onConfirm: async () => {
        setBusyId(asset.id);
        setError(null);
        setMessage(null);
        try {
          await deleteBirthdayMedia(asset.id);
          setMessage("Görsel silindi.");
          await load();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Silinemedi");
        } finally {
          setBusyId(null);
        }
      },
    });
  };

  const uploadAction = (
    <div className="bday-actions">
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        disabled={uploading}
        onChange={(e) => {
          const f = e.target.files?.[0] || null;
          e.target.value = "";
          void onUpload(f);
        }}
      />
      <button
        type="button"
        className="ts-btn is-primary"
        disabled={uploading}
        onClick={() => fileRef.current?.click()}
      >
        <ImagePlus size={15} strokeWidth={2.2} aria-hidden="true" />
        <span>{uploading ? "Yükleniyor…" : "Görsel ekle"}</span>
      </button>
    </div>
  );

  return (
    <div className="ts-body">
      {hubActionsSlot ? createPortal(uploadAction, hubActionsSlot) : (
        <div className="ts-topbar-actions" style={{ paddingBottom: 0 }}>
          {uploadAction}
        </div>
      )}

      <div className="bday-modern">
        {error && (
          <div className="ts-alert is-danger" role="alert">
            <span>{error}</span>
            <button type="button" className="ts-alert-x" aria-label="Kapat" onClick={() => setError(null)}>
              <X size={14} />
            </button>
          </div>
        )}
        {message && (
          <div className="ts-alert is-success" role="status">
            <span>{message}</span>
            <button type="button" className="ts-alert-x" aria-label="Kapat" onClick={() => setMessage(null)}>
              <X size={14} />
            </button>
          </div>
        )}

        {/* Compact Status KPI Strip + Helper Link */}
        <div className="bday-toolbar">
          <div className="ts-kpi-items" role="group" aria-label="Görsel durum filtresi">
            <button
              type="button"
              className={`ts-kpi-item${statusFilter === "all" ? " is-active" : ""}`}
              onClick={() => setStatusFilter("all")}
            >
              <strong>{stats.total}</strong>
              <span>Tümü</span>
            </button>
            <span className="ts-kpi-sep" aria-hidden="true" />
            <button
              type="button"
              className={`ts-kpi-item is-ok${statusFilter === "active" ? " is-active" : ""}`}
              onClick={() => setStatusFilter("active")}
            >
              <strong>{stats.active}</strong>
              <span>Aktif</span>
            </button>
            <span className="ts-kpi-sep" aria-hidden="true" />
            <button
              type="button"
              className={`ts-kpi-item${statusFilter === "passive" ? " is-active" : ""}`}
              onClick={() => setStatusFilter("passive")}
            >
              <strong>{stats.passive}</strong>
              <span>Pasif</span>
            </button>
          </div>

          <p className="bday-helper">
            Aktif görseller,{" "}
            <Link href="/admin/iletisim/sablonlar?tab=auto" className="bday-link">
              Otomatik Bildirimler
            </Link>{" "}
            kutlamasında rastgele seçilir.
          </p>
        </div>

        {/* Modern Drag & Drop Zone */}
        <div
          className={`bday-dropzone${dragOver ? " is-dragover" : ""}`}
          role="button"
          tabIndex={0}
          aria-label="Görsel yüklemek için tıklayın veya sürükleyip bırakın"
          onClick={() => !uploading && fileRef.current?.click()}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && !uploading) {
              e.preventDefault();
              fileRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            if (!dragOver) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
        >
          <span className="bday-drop-icon" aria-hidden="true">
            <UploadCloud size={18} strokeWidth={2} />
          </span>
          <div className="bday-drop-text">
            <strong>{uploading ? "Görsel yükleniyor…" : "Görsel sürükleyin veya seçmek için dokunun"}</strong>
            <span>PNG, JPEG veya WEBP · En fazla 5 MB</span>
          </div>
        </div>

        {loading ? (
          <div className="bday-grid" aria-busy="true" aria-label="Görseller yükleniyor">
            {[0, 1, 2, 3].map((i) => <div key={i} className="bday-skel" />)}
          </div>
        ) : visibleAssets.length === 0 ? (
          <div className="bday-empty">
            {assets.length === 0
              ? "Henüz görsel yok. Doğum günü mesajları için yukarıdan en az bir aktif görsel ekleyin."
              : "Seçili filtreye uygun görsel bulunamadı."}
          </div>
        ) : (
          <div className="bday-grid">
            {visibleAssets.map((a) => (
              <article key={a.id} className={`bday-card${a.is_active ? "" : " is-passive"}`}>
                <button
                  type="button"
                  className="bday-thumb"
                  disabled={!a.url}
                  aria-label={`${a.original_name} görselini büyüt`}
                  onClick={() => a.url && setPreviewAsset(a)}
                >
                  {a.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={a.url} alt={a.original_name} loading="lazy" />
                  ) : null}
                  <span className={`bday-status ${a.is_active ? "is-on" : "is-off"}`}>
                    {a.is_active ? "Aktif" : "Pasif"}
                  </span>
                  <span className="bday-zoom-cue" aria-hidden="true">
                    <Maximize2 size={14} strokeWidth={2} />
                  </span>
                </button>
                <div className="bday-meta">
                  <strong className="bday-name" title={a.original_name}>
                    {a.original_name}
                  </strong>
                  <span className="bday-size">{formatBytes(a.file_size)}</span>
                </div>
                <div className="bday-card-foot">
                  <button
                    type="button"
                    className={`bday-btn${a.is_active ? "" : " is-activate"}`}
                    disabled={busyId === a.id}
                    aria-label={`${a.original_name} ${a.is_active ? "pasifleştir" : "aktifleştir"}`}
                    onClick={() => void toggleActive(a)}
                  >
                    <Power size={13} strokeWidth={2} aria-hidden="true" />
                    <span>{a.is_active ? "Pasif" : "Aktif"}</span>
                  </button>
                  <button
                    type="button"
                    className="bday-btn is-danger"
                    disabled={busyId === a.id}
                    aria-label={`${a.original_name} sil`}
                    title="Sil"
                    onClick={() => askDelete(a)}
                  >
                    <Trash2 size={14} strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {previewAsset?.url && (
        <div
          className="bday-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={previewAsset.original_name}
          onClick={() => setPreviewAsset(null)}
        >
          <div className="bday-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="bday-lightbox-head">
              <span className="bday-lightbox-title">{previewAsset.original_name}</span>
              <button
                type="button"
                className="bday-btn"
                aria-label="Kapat"
                onClick={() => setPreviewAsset(null)}
              >
                <X size={16} />
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewAsset.url} alt={previewAsset.original_name} />
          </div>
        </div>
      )}

      <CommConfirmDialog
        state={confirm}
        busy={Boolean(busyId)}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
