"use client";

import { useState, useMemo, useEffect } from "react";
import { TahsilatItem, TahsilatFiltre } from "../types";
import {
  formatCurrency, formatDate, tahsilatTuruLabel, tahsilatDurumLabel,
  DurumBadge,
} from "../helpers";
import Pagination, { paginateList } from "../components/Pagination";
import { FaturaRowButton } from "../components/FaturaModal";
import TahsilatExportModal from "../components/TahsilatExportModal";
import {
  applyTahsilatFilters,
  tahsilatFilterActive,
  tahsilatYontemOptions,
  textMatches,
} from "../lib/filterTahsilatlar";

interface Props {
  tahsilatlar: TahsilatItem[];
  onTahsilatCancel: (tahsilatId: number) => void;
  onMakbuz: (tahsilatId: number) => void;
  onFatura: (tahsilatId: number) => void;
  onSelectSozlesme?: (sozlesmeId: number) => void;
}

export default function TahsilatlarTab({
  tahsilatlar: initialTahsilatlar,
  onTahsilatCancel,
  onMakbuz,
  onFatura,
  onSelectSozlesme,
}: Props) {
  const [showFilters, setShowFilters] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const [filters, setFilters] = useState<TahsilatFiltre>({});
  const yontemOptions = useMemo(
    () => tahsilatYontemOptions(initialTahsilatlar),
    [initialTahsilatlar],
  );

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const selectedYontem = useMemo(
    () => yontemOptions.find((o) => o.key === filters.odeme_yontemi_id) || null,
    [filters.odeme_yontemi_id, yontemOptions],
  );

  const tahsilatlar = useMemo(() => {
    const base = applyTahsilatFilters(
      initialTahsilatlar,
      filters,
      selectedYontem ? { tip: selectedYontem.key, ad: selectedYontem.label } : null,
    );
    if (!quickSearch.trim()) return base;
    return base.filter((th) => (
      textMatches(th.ogrenci_adi || "", quickSearch) ||
      textMatches(th.sozlesme_no || "", quickSearch) ||
      textMatches(th.referans_no || "", quickSearch) ||
      textMatches(th.odeme_yontemi?.ad || "", quickSearch)
    ));
  }, [initialTahsilatlar, filters, selectedYontem, quickSearch]);

  const hasActiveFilters = tahsilatFilterActive(filters) || quickSearch.trim().length > 0;

  useEffect(() => {
    setCurrentPage(1);
  }, [filters, quickSearch, initialTahsilatlar]);

  const handleClearFilters = () => {
    setFilters({});
    setQuickSearch("");
    setCurrentPage(1);
  };

  // Aktif tahsilatlar ile iadeleri ayır
  const summary = useMemo(() => {
    let gelirToplam = 0;
    let gelirAdet = 0;
    let iadeToplam = 0;
    let iadeAdet = 0;
    let iptalAdet = 0;
    const byMethod = new Map<string, number>();

    for (const th of tahsilatlar) {
      if (th.durum !== "aktif") {
        iptalAdet += 1;
        continue;
      }
      const amt = Number(th.tutar || 0);
      if (th.tahsilat_turu === "iade") {
        iadeToplam += amt;
        iadeAdet += 1;
      } else {
        gelirToplam += amt;
        gelirAdet += 1;
        const mLabel = th.odeme_yontemi?.ad || "Diğer";
        byMethod.set(mLabel, (byMethod.get(mLabel) || 0) + amt);
      }
    }

    const topMethods = Array.from(byMethod.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);

    return {
      gelirToplam,
      gelirAdet,
      iadeToplam,
      iadeAdet,
      iptalAdet,
      netToplam: gelirToplam - iadeToplam,
      topMethods,
    };
  }, [tahsilatlar]);

  const pagedTahsilatlar = paginateList(tahsilatlar, currentPage, pageSize);

  const renderTaksitText = (th: TahsilatItem) => {
    if (th.dagitim && th.dagitim.length > 1) {
      return th.dagitim.map((d) => `#${d.taksit_no}`).join(", ");
    }
    if (th.dagitim && th.dagitim.length === 1) {
      return `#${th.dagitim[0].taksit_no}`;
    }
    return th.taksit_no ? `#${th.taksit_no}` : "—";
  };

  return (
    <div className="ot-list-wrap">
      {/* Özet Şeridi */}
      <div className="ot-summary-strip">
        <div className="ot-summary-chip is-success">
          <span>Aktif Tahsilat ({summary.gelirAdet})</span>
          <strong>{formatCurrency(summary.gelirToplam)}</strong>
        </div>
        {summary.iadeAdet > 0 && (
          <div className="ot-summary-chip is-danger">
            <span>İade ({summary.iadeAdet})</span>
            <strong>-{formatCurrency(summary.iadeToplam)}</strong>
          </div>
        )}
        <div className="ot-summary-chip is-accent">
          <span>Net Tahsilat</span>
          <strong>{formatCurrency(summary.netToplam)}</strong>
        </div>
        {summary.topMethods.map(([label, amount]) => (
          <div key={label} className="ot-summary-chip">
            <span>{label}</span>
            <strong>{formatCurrency(amount)}</strong>
          </div>
        ))}
        {summary.iptalAdet > 0 && (
          <div className="ot-summary-chip">
            <span>İptal</span>
            <strong>{summary.iptalAdet} kayıt</strong>
          </div>
        )}
      </div>

      {/* Ana Panel */}
      <div className="card-modern ot-sozlesme-panel">
        <div className="ot-list-toolbar">
          <div className="ot-list-toolbar-top">
            <div className="search-modern">
              <svg width="18" height="18" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search"
                aria-label="Tahsilat ara"
                placeholder="Öğrenci, sözleşme no, referans veya yöntem ara..."
                value={quickSearch}
                onChange={(e) => setQuickSearch(e.target.value)}
              />
            </div>

            <div className="ot-list-toolbar-right">
              <button
                type="button"
                className={`ot-ghost${tahsilatFilterActive(filters) || showFilters ? " is-on" : ""}`}
                aria-expanded={showFilters}
                onClick={() => setShowFilters(!showFilters)}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
                </svg>
                Filtreler{tahsilatFilterActive(filters) ? " · aktif" : ""}
              </button>
              <button
                type="button"
                className="ot-ghost"
                onClick={() => setShowExport(true)}
                disabled={tahsilatlar.length === 0}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
                Dışa aktar
              </button>
            </div>
          </div>

          {showFilters && (
            <div className="ot-filter-panel ot-filter-panel--inline">
              <div className="ot-filters">
                <div>
                  <label className="ot-filter-label">Öğrenci Adı</label>
                  <input
                    type="text"
                    placeholder="Ara..."
                    value={filters.ogrenci_adi || ""}
                    onChange={(e) => setFilters({ ...filters, ogrenci_adi: e.target.value })}
                    className="ot-filter-input"
                  />
                </div>
                <div>
                  <label className="ot-filter-label">Sözleşme No</label>
                  <input
                    type="text"
                    placeholder="Ara..."
                    value={filters.sozlesme_no || ""}
                    onChange={(e) => setFilters({ ...filters, sozlesme_no: e.target.value })}
                    className="ot-filter-input"
                  />
                </div>
                <div>
                  <label className="ot-filter-label">Tarih Başlangıç</label>
                  <input
                    type="date"
                    value={filters.tarih_baslangic || ""}
                    onChange={(e) => setFilters({ ...filters, tarih_baslangic: e.target.value })}
                    className="ot-filter-input"
                  />
                </div>
                <div>
                  <label className="ot-filter-label">Tarih Bitiş</label>
                  <input
                    type="date"
                    value={filters.tarih_bitis || ""}
                    onChange={(e) => setFilters({ ...filters, tarih_bitis: e.target.value })}
                    className="ot-filter-input"
                  />
                </div>
                <div>
                  <label className="ot-filter-label">Durum</label>
                  <select
                    value={filters.durum || ""}
                    onChange={(e) => setFilters({ ...filters, durum: e.target.value })}
                    className="ot-filter-input"
                  >
                    <option value="">Tümü</option>
                    <option value="aktif">Aktif</option>
                    <option value="iptal_edildi">İptal Edildi</option>
                  </select>
                </div>
                <div>
                  <label className="ot-filter-label">Tahsilat Türü</label>
                  <select
                    value={filters.tahsilat_turu || ""}
                    onChange={(e) => setFilters({ ...filters, tahsilat_turu: e.target.value })}
                    className="ot-filter-input"
                  >
                    <option value="">Tümü</option>
                    {Object.entries(tahsilatTuruLabel).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="ot-filter-label">Ödeme Yöntemi</label>
                  <select
                    value={filters.odeme_yontemi_id || ""}
                    onChange={(e) => setFilters({ ...filters, odeme_yontemi_id: e.target.value })}
                    className="ot-filter-input"
                  >
                    <option value="">Tümü</option>
                    {yontemOptions.map((o) => (
                      <option key={o.key} value={o.key}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="ot-filter-actions">
                <button type="button" className="ot-ghost" onClick={handleClearFilters}>
                  Temizle
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="card-modern-body">
          {tahsilatlar.length === 0 ? (
            <div className="ot-modern-empty" style={{ margin: 16 }}>
              <div className="ot-modern-empty-icon">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <h4>{hasActiveFilters ? "Kayıt bulunamadı" : "Henüz tahsilat yok"}</h4>
              <p>
                {hasActiveFilters
                  ? "Arama veya filtrelere uygun tahsilat kaydı bulunamadı."
                  : "Sözleşme üzerinden tahsilat alındığında kayıtlar burada listelenir."}
              </p>
              {hasActiveFilters && (
                <button type="button" className="ot-ghost" style={{ marginTop: 12 }} onClick={handleClearFilters}>
                  Filtreleri temizle
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="ot-sozlesme-list">
                {/* Masaüstü / Geniş Ekran Tablosu */}
                <div className="ot-scroll ot-sozlesme-table">
                  <table className="table-modern">
                    <thead>
                      <tr>
                        <th>Tarih</th>
                        <th>Öğrenci / Sözleşme</th>
                        <th style={{ textAlign: "center" }}>Taksit</th>
                        <th style={{ textAlign: "right" }}>Tutar</th>
                        <th>Ödeme Yöntemi</th>
                        <th style={{ textAlign: "center" }}>Tür</th>
                        <th style={{ textAlign: "center" }}>Durum</th>
                        <th>Referans</th>
                        <th style={{ textAlign: "right" }}>İşlem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedTahsilatlar.map((th) => {
                        const isIade = th.tahsilat_turu === "iade";
                        const isCancelled = th.durum === "iptal_edildi";
                        return (
                          <tr key={th.id} className={isCancelled ? "ot-row-cancelled" : undefined}>
                            <td style={{ whiteSpace: "nowrap", color: "#475569" }}>
                              {formatDate(th.tahsilat_tarihi)}
                            </td>
                            <td>
                              <div className="cell-info">
                                {onSelectSozlesme && th.sozlesme_id ? (
                                  <button
                                    type="button"
                                    className="ot-link-btn"
                                    onClick={() => onSelectSozlesme(th.sozlesme_id)}
                                  >
                                    {th.ogrenci_adi || "-"}
                                  </button>
                                ) : (
                                  <span className="cell-primary">{th.ogrenci_adi || "-"}</span>
                                )}
                                <span className="cell-secondary">{th.sozlesme_no}</span>
                              </div>
                            </td>
                            <td style={{ textAlign: "center", fontWeight: 600, color: "#475569" }}>
                              {renderTaksitText(th)}
                            </td>
                            <td
                              style={{
                                textAlign: "right",
                                fontWeight: 700,
                                fontVariantNumeric: "tabular-nums",
                                color: isCancelled ? "#94a3b8" : isIade ? "#dc2626" : "#059669",
                              }}
                            >
                              {isIade ? "-" : ""}{formatCurrency(th.tutar)}
                            </td>
                            <td>{th.odeme_yontemi?.ad || "—"}</td>
                            <td style={{ textAlign: "center" }}>
                              <span className={`ot-type-pill${isIade ? " is-danger" : ""}`}>
                                {tahsilatTuruLabel[th.tahsilat_turu] || th.tahsilat_turu}
                              </span>
                            </td>
                            <td style={{ textAlign: "center" }}>
                              <DurumBadge durum={th.durum} map={tahsilatDurumLabel} />
                            </td>
                            <td style={{ fontSize: 12, color: "#64748b" }}>{th.referans_no || "—"}</td>
                            <td style={{ textAlign: "right" }}>
                              <div className="ot-row-actions">
                                {th.durum === "aktif" && !isIade && (
                                  <FaturaRowButton
                                    taslak={th.e_belge?.durum === "uyumsoft_taslak"}
                                    onClick={() => onFatura(th.id)}
                                  />
                                )}
                                <button
                                  type="button"
                                  className="ot-mini-btn"
                                  onClick={() => onMakbuz(th.id)}
                                >
                                  Makbuz
                                </button>
                                {th.durum === "aktif" && (
                                  <button
                                    type="button"
                                    className="ot-mini-btn is-danger"
                                    onClick={() => onTahsilatCancel(th.id)}
                                  >
                                    İptal
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobil / Dar Ekran Kartları */}
                <div className="ot-sozlesme-cards">
                  {pagedTahsilatlar.map((th) => {
                    const isIade = th.tahsilat_turu === "iade";
                    const isCancelled = th.durum === "iptal_edildi";
                    return (
                      <div key={th.id} className={`ot-tahsilat-card${isCancelled ? " is-closed" : ""}`}>
                        <div className="ot-tahsilat-card-top">
                          <div className="ot-sozlesme-card-id">
                            {onSelectSozlesme && th.sozlesme_id ? (
                              <button
                                type="button"
                                className="ot-link-btn"
                                onClick={() => onSelectSozlesme(th.sozlesme_id)}
                              >
                                {th.ogrenci_adi || "-"}
                              </button>
                            ) : (
                              <span className="cell-primary">{th.ogrenci_adi || "-"}</span>
                            )}
                            <span className="cell-secondary">
                              {th.sozlesme_no} · {formatDate(th.tahsilat_tarihi)}
                            </span>
                          </div>
                          <strong
                            className={`ot-tahsilat-card-amt${isIade ? " is-neg" : " is-pos"}`}
                          >
                            {isIade ? "-" : ""}{formatCurrency(th.tutar)}
                          </strong>
                        </div>
                        <div className="ot-tahsilat-card-meta">
                          <span>{th.odeme_yontemi?.ad || "—"}</span>
                          <span>Taksit {renderTaksitText(th)}</span>
                          <DurumBadge durum={th.durum} map={tahsilatDurumLabel} />
                        </div>
                        <div className="ot-tahsilat-card-actions">
                          {th.durum === "aktif" && !isIade && (
                            <FaturaRowButton
                              taslak={th.e_belge?.durum === "uyumsoft_taslak"}
                              onClick={() => onFatura(th.id)}
                            />
                          )}
                          <button type="button" className="ot-mini-btn" onClick={() => onMakbuz(th.id)}>
                            Makbuz
                          </button>
                          {th.durum === "aktif" && (
                            <button
                              type="button"
                              className="ot-mini-btn is-danger"
                              onClick={() => onTahsilatCancel(th.id)}
                            >
                              İptal
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="ot-pager">
                <Pagination
                  currentPage={currentPage}
                  totalItems={tahsilatlar.length}
                  pageSize={pageSize}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={setPageSize}
                />
              </div>
            </>
          )}
        </div>
      </div>

      <TahsilatExportModal
        open={showExport}
        onClose={() => setShowExport(false)}
        rows={tahsilatlar}
        filterSummary={hasActiveFilters ? `${tahsilatlar.length} kayıt (filtrelenmiş)` : undefined}
      />
    </div>
  );
}
