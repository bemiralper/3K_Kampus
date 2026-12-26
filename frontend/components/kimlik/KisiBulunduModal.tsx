"use client";

import { useEffect, useState, type ReactNode } from "react";
import ReactDOM from "react-dom";
import { AlertTriangle, ShieldAlert, UserCheck, X } from "lucide-react";
import type { KimlikResolveResponse } from "@/lib/kimlik-api";
import { KIMLIK_APPLY_LABELS, formatKimlikPhone } from "@/lib/kimlik-form-utils";
import "./kisi-bulundu-modal.css";

type KisiBulunduModalProps = {
  open: boolean;
  result: KimlikResolveResponse | null;
  context: "personel" | "ogrenci" | "veli";
  loading?: boolean;
  applyDisabled?: boolean;
  applyLabel?: string;
  /** Varsayılan eşleşme türüne göre: "Numarayı değiştir" / "TC'yi değiştir" */
  changeNumberLabel?: string;
  hideApply?: boolean;
  extraContent?: ReactNode;
  onApply: () => void;
  /** Sadece çakışan alanı temizle */
  onChangeNumber: () => void;
  /** X / arka plan — formu değiştirmeden kapat */
  onClose?: () => void;
};

const ROL_LABEL: Record<string, string> = {
  personel: "Personel",
  ogrenci: "Öğrenci",
  veli: "Veli",
};

export default function KisiBulunduModal({
  open,
  result,
  context,
  loading = false,
  applyDisabled = false,
  applyLabel,
  changeNumberLabel,
  hideApply = false,
  extraContent,
  onApply,
  onChangeNumber,
  onClose,
}: KisiBulunduModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const blocked = applyDisabled || Boolean(result?.engellenen);
  const handleClose = onClose || onChangeNumber;

  useEffect(() => {
    if (!open || !result?.found) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.body.style.overflow = prevOverflow || "";
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, result?.found, handleClose]);

  if (!open || !mounted || !result?.found) return null;

  const kisi = result.kisi;
  const displayName =
    kisi?.tam_ad ||
    result.roller?.[0]?.tam_ad ||
    `${result.roller?.[0]?.ad || ""} ${result.roller?.[0]?.soyad || ""}`.trim();

  const tc = kisi?.tc_kimlik_no || "";
  const telefon = kisi?.telefon || result.roller?.find((r) => r.telefon)?.telefon;
  const email = kisi?.email || result.roller?.find((r) => r.email)?.email;
  const isTcMatch = result.eslesme === "tc";

  const primaryLabel = applyLabel || KIMLIK_APPLY_LABELS[context];
  const resolvedChangeLabel =
    changeNumberLabel || (isTcMatch ? "TC'yi değiştir" : "Numarayı değiştir");

  // Dedupe: engellenen_mesaj zaten kırmızı kutuda gösteriliyor; uyarilar içinde aynı cümleyi tekrarlama.
  const blockedMsgNorm = (result.engellenen_mesaj || "").trim();
  const uniqueWarnings = Array.from(
    new Set(
      (result.uyarilar || [])
        .map((u) => (u || "").trim())
        .filter((u) => u && u !== blockedMsgNorm),
    ),
  );

  const showApply = !hideApply && !blocked;

  const headerTitle = blocked ? "Kayıt Çakışması" : "Kişi Bulundu";
  const headerSubtitle = blocked
    ? isTcMatch
      ? "Bu T.C. Kimlik No sistemde farklı bir rolde kayıtlı."
      : "Bu telefon numarası sistemde farklı bir kayda ait."
    : isTcMatch
      ? "Bu T.C. Kimlik No sistemde kayıtlı. Mevcut kişiyi kullanabilirsiniz."
      : "Bu telefon numarası sistemde kayıtlı. Mevcut kişiyi kullanabilir veya farklı numara girebilirsiniz.";

  return ReactDOM.createPortal(
    <div
      className="kbm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="kisi-bulundu-title"
      onClick={handleClose}
    >
      <div className="kbm-card" onClick={(e) => e.stopPropagation()}>
        <div className="kbm-header">
          <div className={`kbm-head-icon${blocked ? " is-danger" : ""}`} aria-hidden="true">
            {blocked ? <ShieldAlert size={20} strokeWidth={2.2} /> : <UserCheck size={20} strokeWidth={2.2} />}
          </div>
          <div className="kbm-head-copy">
            <div className="kbm-title-row">
              <h3 id="kisi-bulundu-title" className="kbm-title">
                {headerTitle}
              </h3>
              <span className="kbm-match-chip">
                {isTcMatch ? "TC eşleşmesi" : "Telefon eşleşmesi"}
              </span>
            </div>
            <p className="kbm-subtitle">{headerSubtitle}</p>
          </div>
          <button
            type="button"
            className="kbm-close"
            onClick={handleClose}
            aria-label="Kapat"
          >
            <X size={16} strokeWidth={2.2} />
          </button>
        </div>

        <div className="kbm-body">
          <div className="kbm-person-card">
            <div className="kbm-info-wide">
              <div className="kbm-info-label">Ad Soyad</div>
              <div className="kbm-info-value">{displayName || "—"}</div>
            </div>
            <div>
              <div className="kbm-info-label">T.C. Kimlik No</div>
              <div className="kbm-info-value">{tc || "—"}</div>
            </div>
            <div>
              <div className="kbm-info-label">Telefon</div>
              <div className="kbm-info-value">{formatKimlikPhone(telefon)}</div>
            </div>
            <div>
              <div className="kbm-info-label">E-posta</div>
              <div className="kbm-info-value">{email || "—"}</div>
            </div>
            {typeof kisi?.aktif_mi === "boolean" && (
              <div>
                <div className="kbm-info-label">Durum</div>
                <span className={`kbm-badge ${kisi.aktif_mi ? "is-good" : "is-muted"}`}>
                  {kisi.aktif_mi ? "Aktif" : "Pasif"}
                </span>
              </div>
            )}
          </div>

          {result.roller && result.roller.length > 0 && (
            <div>
              <div className="kbm-section-label">Mevcut Roller</div>
              <div className="kbm-roles">
                {result.roller.map((rol) => {
                  const subeler = rol.subeler || [];
                  const showGorevSube =
                    Boolean(rol.gorev_sube) && !subeler.includes(rol.gorev_sube!);
                  return (
                    <div key={`${rol.tip}-${rol.id}`} className="kbm-role-card">
                      <div className="kbm-role-top">
                        <span className="kbm-role-name">{ROL_LABEL[rol.tip] || rol.tip}</span>
                        {typeof rol.aktif_mi === "boolean" && (
                          <span className={`kbm-badge ${rol.aktif_mi ? "is-good" : "is-muted"}`}>
                            {rol.aktif_mi ? "Aktif" : "Pasif"}
                          </span>
                        )}
                      </div>
                      {subeler.length > 0 && (
                        <div className="kbm-role-meta">Şube: {subeler.join(", ")}</div>
                      )}
                      {showGorevSube && (
                        <div className="kbm-role-meta">Görev şubesi: {rol.gorev_sube}</div>
                      )}
                      {rol.egitim_yili && (
                        <div className="kbm-role-meta">Eğitim yılı: {rol.egitim_yili}</div>
                      )}
                      {rol.sinif_seviyesi && (
                        <div className="kbm-role-meta">Sınıf seviyesi: {rol.sinif_seviyesi}</div>
                      )}
                      {rol.bagli_ogrenciler && rol.bagli_ogrenciler.length > 0 && (
                        <div className="kbm-role-meta">
                          Bağlı öğrenciler:{" "}
                          {rol.bagli_ogrenciler.map((o) => `${o.ad} ${o.soyad}`).join(", ")}
                        </div>
                      )}
                      {rol.meslek && <div className="kbm-role-meta">Meslek: {rol.meslek}</div>}
                      {rol.veli_turu_display && (
                        <div className="kbm-role-meta">{rol.veli_turu_display}</div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {result.engellenen && result.engellenen_mesaj && (
            <div className="kbm-alert is-danger" role="alert">
              <ShieldAlert size={17} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{result.engellenen_mesaj}</span>
            </div>
          )}

          {uniqueWarnings.length > 0 && (
            <div className="kbm-alert is-warn">
              <AlertTriangle size={17} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
              <div>
                {uniqueWarnings.map((u) => (
                  <div key={u}>{u}</div>
                ))}
              </div>
            </div>
          )}

          {extraContent}

          {!blocked && (
            <p className="kbm-hint">
              Mevcut kişiyi seçerseniz TC kilitlenir; iletişim bilgilerini formda
              güncelleyebilirsiniz.
            </p>
          )}
        </div>

        <div className="kbm-footer">
          <button
            type="button"
            className={`kbm-btn ${showApply ? "kbm-btn-secondary" : "kbm-btn-primary"}`}
            onClick={onChangeNumber}
          >
            {resolvedChangeLabel}
          </button>
          {showApply && (
            <button
              type="button"
              className="kbm-btn kbm-btn-primary"
              disabled={loading}
              onClick={onApply}
            >
              {loading ? "Yükleniyor…" : primaryLabel}
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
