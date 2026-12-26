"use client";

import { useState } from "react";
import { DenemePaketiInfo, EkHizmetInfo, PackageInfo, WizardData, YayinPaketiInfo } from "../types";
import { useStudentPackageSelection } from "../hooks/useStudentPackageSelection";
import { trIncludes } from "@/lib/text-format";

interface PaketStepProps {
  data: WizardData;
  errors: Record<string, string>;
  onChange: (data: WizardData) => void;
  packages: PackageInfo[];
  ekHizmetler: EkHizmetInfo[];
  denemePaketleri: DenemePaketiInfo[];
  yayinPaketleri: YayinPaketiInfo[];
  loadingPackages: boolean;
  packageLoadError?: string | null;
}

function formatPrice(fiyat: number) {
  return new Intl.NumberFormat("tr-TR", {
    style: "currency",
    currency: "TRY",
    maximumFractionDigits: 0,
  }).format(fiyat);
}

function displayPrice(item: { fiyat?: number; kdv_dahil_fiyat?: number }) {
  return item.kdv_dahil_fiyat ?? item.fiyat;
}

function SelectRow({
  label,
  sub,
  price,
  selected,
  disabled,
  dahil,
  onClick,
}: {
  label: string;
  sub?: string;
  price?: number;
  selected: boolean;
  disabled?: boolean;
  dahil?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled || dahil}
      onClick={() => !disabled && !dahil && onClick()}
      className={`oyk-pkg-row${dahil ? " is-included" : selected ? " is-selected" : ""}`}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="oyk-pkg-row-title">{label}</div>
        {sub && <div className="oyk-pkg-row-sub">{sub}</div>}
      </div>
      {dahil ? (
        <span className="oyk-pkg-free">Ücretsiz (Dahil)</span>
      ) : price != null ? (
        <span className="oyk-pkg-price">{formatPrice(price)}</span>
      ) : null}
      {selected && !dahil && (
        <span className="oyk-pkg-check" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        </span>
      )}
    </button>
  );
}

export default function PaketStep({
  data,
  errors,
  onChange,
  packages,
  ekHizmetler,
  denemePaketleri,
  yayinPaketleri,
  loadingPackages,
  packageLoadError,
}: PaketStepProps) {
  const [searchTerm, setSearchTerm] = useState("");

  const sel = useStudentPackageSelection(
    data.package,
    (pkg) => onChange({ ...data, package: pkg }),
    { packages, ekHizmetler, denemePaketleri, yayinPaketleri },
  );

  const filterText = (text: string) => !searchTerm.trim() || trIncludes(text, searchTerm.trim());

  const grupPaketleri = packages.filter((p) => p.kategori === "grup_dersleri" && filterText(p.ad || ""));
  const premiumPaketleri = packages.filter((p) => p.kategori === "premium_paketler" && filterText(p.ad || ""));
  const ozelDersPaketleri = packages.filter((p) => p.kategori === "ozel_dersler" && filterText(p.ad || ""));
  const filteredEkHizmetler = ekHizmetler.filter(
    (h) => h.hizmet_turu !== "deneme" && filterText(`${h.ad || ""} ${h.hizmet_turu_display || h.hizmet_turu || ""}`),
  );
  const filteredDenemeler = denemePaketleri.filter((d) => filterText(d.ad || ""));
  const filteredYayinlar = yayinPaketleri.filter((y) => filterText(y.ad || ""));

  const hasSelections =
    (data.package.paketler || []).length > 0 ||
    (data.package.ek_hizmet_ids || []).length > 0 ||
    data.package.deneme_paketi_id != null ||
    (data.package.yayin_paketi_ids || []).length > 0;

  if (loadingPackages) {
    return (
      <div className="wizard-step-content">
        <div className="step-header">
          <div className="step-icon blue">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
              <line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
          </div>
          <div>
            <h3>Eğitim Paketleri</h3>
            <p>Öğrencinin kayıt olacağı paket ve hizmetleri seçin</p>
          </div>
        </div>
        <div className="oyk-pkg-loading">Paketler yükleniyor...</div>
      </div>
    );
  }

  if (packageLoadError) {
    return (
      <div className="wizard-step-content">
        <div className="step-header">
          <div className="step-icon blue">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
              <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
              <line x1="12" y1="22.08" x2="12" y2="12" />
            </svg>
          </div>
          <div>
            <h3>Eğitim Paketleri</h3>
            <p>Öğrencinin kayıt olacağı paket ve hizmetleri seçin</p>
          </div>
        </div>
        <div className="oyk-banner is-danger">{packageLoadError}</div>
      </div>
    );
  }

  return (
    <div className="wizard-step-content">
      <div className="step-header">
        <div className="step-icon blue">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
            <line x1="12" y1="22.08" x2="12" y2="12" />
          </svg>
        </div>
        <div>
          <h3>Eğitim Paketleri</h3>
          <p>Öğrencinin kayıt olacağı paket ve ek hizmetleri seçin</p>
        </div>
      </div>

      <div className="oyk-banner">
        Grup dersi veya premium paketten yalnızca birini seçebilirsiniz. Grup dersi ile özel ders birlikte alınabilir;
        premium seçilirse özel ders alınamaz. Pakete tanımlı ücretsiz hizmetler otomatik işaretlenir. Denemeden en fazla bir tane seçilir.
        Kütüphane, koçluk veya yayın paketini grup/premium olmadan da tek başına seçebilirsiniz.
      </div>

      {errors.paket && (
        <div className="oyk-banner is-danger">{errors.paket}</div>
      )}

      <div className="oyk-search-wrap">
        <svg className="oyk-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
          <circle cx="11" cy="11" r="8" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
        <input
          type="text"
          className="wizard-input oyk-search-input"
          placeholder="Paket, ek hizmet, deneme veya yayın ara..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        {searchTerm && (
          <button
            type="button"
            className="oyk-search-clear"
            aria-label="Aramayı temizle"
            onClick={() => setSearchTerm("")}
          >
            ×
          </button>
        )}
      </div>

      {/* Grup Dersleri */}
      <div className={`oyk-pkg-card${sel.hasPremiumSelected ? " is-disabled" : ""}`}>
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Grup Dersleri</h4>
            <p className="oyk-pkg-head-sub">En fazla 1 paket</p>
          </div>
          {sel.hasPremiumSelected && <span className="oyk-pkg-lock-tag">Premium seçili</span>}
        </div>
        <div className="oyk-pkg-body">
          {grupPaketleri.length === 0 ? (
            <p className="oyk-pkg-empty">Uygun grup dersi bulunamadı</p>
          ) : (
            grupPaketleri.map((p) => (
              <SelectRow
                key={p.id}
                label={p.ad || ""}
                sub={p.aciklama}
                price={displayPrice(p)}
                selected={sel.isParentSelected("grup_dersleri", p.db_id || 0)}
                onClick={() => sel.toggleGrup(p.db_id || 0)}
              />
            ))
          )}
        </div>
      </div>

      {/* Premium */}
      <div className={`oyk-pkg-card${sel.hasGrupSelected ? " is-disabled" : ""}`}>
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Premium Paketler</h4>
            <p className="oyk-pkg-head-sub">En fazla 1 paket — özel ders ile birlikte alınamaz</p>
          </div>
          {sel.hasGrupSelected && <span className="oyk-pkg-lock-tag">Grup dersi seçili</span>}
        </div>
        <div className="oyk-pkg-body">
          {premiumPaketleri.length === 0 ? (
            <p className="oyk-pkg-empty">Uygun premium paket bulunamadı</p>
          ) : (
            premiumPaketleri.map((p) => (
              <SelectRow
                key={p.id}
                label={p.ad || ""}
                sub={p.aciklama}
                price={displayPrice(p)}
                selected={sel.isParentSelected("premium_paketler", p.db_id || 0)}
                onClick={() => sel.togglePremium(p.db_id || 0)}
              />
            ))
          )}
        </div>
      </div>

      {/* Özel Ders */}
      <div className={`oyk-pkg-card${sel.hasPremiumSelected ? " is-disabled" : ""}`}>
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Özel Dersler</h4>
            <p className="oyk-pkg-head-sub">Birden fazla seçilebilir</p>
          </div>
          {sel.hasPremiumSelected && <span className="oyk-pkg-lock-tag">Premium seçili</span>}
        </div>
        <div className="oyk-pkg-body">
          {ozelDersPaketleri.length === 0 ? (
            <p className="oyk-pkg-empty">Uygun özel ders bulunamadı</p>
          ) : (
            ozelDersPaketleri.map((p) => (
              <SelectRow
                key={p.id}
                label={p.ad || ""}
                sub={p.aciklama}
                price={displayPrice(p)}
                selected={sel.isOzelDersSelected(p.db_id || 0)}
                onClick={() => sel.toggleOzelDers(p.db_id || 0)}
              />
            ))
          )}
        </div>
      </div>

      {/* Dahil ücretsiz */}
      {(sel.included.ekHizmetler.length > 0 || sel.included.denemeler.length > 0 || sel.included.yayinlar.length > 0) && (
        <div className="oyk-included-box">
          <strong>Pakete Dahil (Ücretsiz)</strong>
          <div className="oyk-included-tags">
            {sel.included.ekHizmetler.map((h) => (
              <span key={`ek-${h.id}`} className="oyk-included-tag">{h.ad}</span>
            ))}
            {sel.included.denemeler.map((d) => (
              <span key={`dn-${d.id}`} className="oyk-included-tag">{d.ad}</span>
            ))}
            {sel.included.yayinlar.map((y) => (
              <span key={`yp-${y.id}`} className="oyk-included-tag">{y.ad}</span>
            ))}
          </div>
        </div>
      )}

      {/* Ek Hizmetler */}
      <div className="oyk-pkg-card">
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Ek Hizmetler (Kütüphane, Koçluk)</h4>
            <p className="oyk-pkg-head-sub">Tek başına veya paketle birlikte seçilebilir</p>
          </div>
        </div>
        <div className="oyk-pkg-body">
          {filteredEkHizmetler.length === 0 ? (
            <p className="oyk-pkg-empty">
              {searchTerm.trim()
                ? "Aramayla eşleşen ek hizmet bulunamadı"
                : "Tanımlı ek hizmet bulunamadı (Eğitim Paketleri → Ek Hizmetler)"}
            </p>
          ) : (
            filteredEkHizmetler.map((h) => (
              <SelectRow
                key={h.id}
                label={h.ad}
                sub={h.hizmet_turu_display || h.hizmet_turu}
                price={displayPrice(h)}
                selected={sel.isEkHizmetSelected(h.id)}
                dahil={sel.isEkHizmetDahil(h.id)}
                onClick={() => sel.toggleEkHizmet(h.id)}
              />
            ))
          )}
        </div>
      </div>

      {/* Deneme */}
      <div className="oyk-pkg-card">
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Deneme Paketleri</h4>
            <p className="oyk-pkg-head-sub">En fazla 1 tane</p>
          </div>
        </div>
        <div className="oyk-pkg-body">
          {filteredDenemeler.length === 0 ? (
            <p className="oyk-pkg-empty">
              {searchTerm.trim() ? "Aramayla eşleşen deneme paketi bulunamadı" : "Tanımlı deneme paketi bulunamadı"}
            </p>
          ) : (
            filteredDenemeler.map((d) => (
              <SelectRow
                key={d.id}
                label={d.ad}
                sub={d.deneme_sayisi ? `${d.deneme_sayisi} Deneme` : undefined}
                price={displayPrice(d)}
                selected={sel.isDenemeSelected(d.id)}
                dahil={sel.isDenemeDahil(d.id)}
                onClick={() => sel.toggleDeneme(d.id)}
              />
            ))
          )}
        </div>
      </div>

      {/* Yayın */}
      <div className="oyk-pkg-card">
        <div className="oyk-pkg-head">
          <div>
            <h4 className="oyk-pkg-head-title">Yayın Paketleri</h4>
            <p className="oyk-pkg-head-sub">Tek başına veya paketle birlikte seçilebilir</p>
          </div>
        </div>
        <div className="oyk-pkg-body">
          {filteredYayinlar.length === 0 ? (
            <p className="oyk-pkg-empty">
              {searchTerm.trim()
                ? "Aramayla eşleşen yayın paketi bulunamadı"
                : "Tanımlı yayın paketi bulunamadı (Eğitim Paketleri → Yayın Paketleri)"}
            </p>
          ) : (
            filteredYayinlar.map((y) => (
              <SelectRow
                key={y.id}
                label={y.ad}
                price={displayPrice(y)}
                selected={sel.isYayinSelected(y.id)}
                dahil={sel.isYayinDahil(y.id)}
                onClick={() => sel.toggleYayin(y.id)}
              />
            ))
          )}
        </div>
      </div>

      {hasSelections && (
        <button type="button" onClick={sel.clearAll} className="oyk-clear-btn" style={{ alignSelf: "flex-start" }}>
          Tüm seçimleri temizle
        </button>
      )}
    </div>
  );
}
