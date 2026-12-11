"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useOgrenciPath } from "@/components/ogrenci/OgrenciPathProvider";
import { calendarDaysBeforeToday } from "@/lib/calendar-date";
import { textMatches } from "../lib/filterTahsilatlar";
import { DashboardOzet, Taksit, OgrenciRiskSkoru, Sozlesme } from "../types";
import { formatCurrency, formatDate } from "../helpers";

interface Props {
  dashboard: DashboardOzet | null;
  vadesiGecenler: Taksit[];
  riskSkorlari: OgrenciRiskSkoru[];
  sozlesmeler?: Sozlesme[];
  onSelectSozlesme?: (sozlesmeId: number) => void;
}

const riskSeviyeMap: Record<string, { label: string; color: string; bg: string }> = {
  dusuk: { label: "Düşük Risk", color: "#059669", bg: "#ecfdf5" },
  orta: { label: "Orta Risk", color: "#d97706", bg: "#fffbeb" },
  yuksek: { label: "Yüksek Risk", color: "#dc2626", bg: "#fef2f2" },
  kritik: { label: "Kritik", color: "#991b1b", bg: "#fecaca" },
};

export default function RaporlarTab({
  dashboard,
  vadesiGecenler,
  riskSkorlari,
  sozlesmeler = [],
  onSelectSozlesme,
}: Props) {
  const { href: ogrenciHref } = useOgrenciPath();
  const [riskSearch, setRiskSearch] = useState("");
  const [riskLevel, setRiskLevel] = useState<string>("");

  // Sözleşme no -> id eşlemesi (vadesi geçen satırdan doğrudan sözleşmeye gitmek için)
  const sozlesmeIdByNo = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sozlesmeler) {
      if (s.sozlesme_no) map.set(s.sozlesme_no, s.id);
    }
    return map;
  }, [sozlesmeler]);

  // Tahsilat oranı
  const tahsilatOrani = dashboard && dashboard.toplam_hacim > 0
    ? Math.round((dashboard.toplam_tahsilat / dashboard.toplam_hacim) * 100)
    : 0;

  // Genel risk skoru
  const genelRisk = dashboard ? (() => {
    if (!dashboard.toplam_hacim || dashboard.toplam_hacim === 0) {
      return { skor: 0, label: "Veri Yok", color: "#94a3b8" };
    }
    const gecikmeOrani = (dashboard.geciken_tutar / dashboard.toplam_hacim) * 100;
    if (gecikmeOrani === 0) return { skor: 100, label: "Mükemmel", color: "#059669" };
    if (gecikmeOrani < 5) return { skor: 85, label: "İyi", color: "#059669" };
    if (gecikmeOrani < 15) return { skor: 60, label: "Orta", color: "#d97706" };
    if (gecikmeOrani < 30) return { skor: 35, label: "Riskli", color: "#dc2626" };
    return { skor: 10, label: "Kritik", color: "#991b1b" };
  })() : null;

  const riskCounts = useMemo(() => {
    const counts = { all: riskSkorlari.length, kritik: 0, yuksek: 0, orta: 0, dusuk: 0 };
    for (const r of riskSkorlari) {
      if (r.risk_seviye in counts) {
        counts[r.risk_seviye as keyof typeof counts] += 1;
      }
    }
    return counts;
  }, [riskSkorlari]);

  const filteredRisk = useMemo(() => {
    return riskSkorlari.filter((r) => {
      if (riskLevel && r.risk_seviye !== riskLevel) return false;
      if (riskSearch.trim()) {
        return (
          textMatches(r.ogrenci_adi || "", riskSearch) ||
          textMatches(r.ogrenci_no || "", riskSearch)
        );
      }
      return true;
    });
  }, [riskSkorlari, riskLevel, riskSearch]);

  return (
    <div className="ot-list-wrap">
      {dashboard && (
        <>
          <div className="ot-section-head">
            <div>
              <h3 className="ot-section-title">Finans Özeti</h3>
              <p className="ot-section-sub">Kurum genelindeki sözleşme hacmi, tahsilat ve gecikme göstergeleri</p>
            </div>
            <Link href="/finans/gecikmis-odemeler" className="ot-ghost">
              Gecikmiş Ödemeler Takibi →
            </Link>
          </div>

          {/* 6'lı Akışkan Finans Özeti */}
          <div className="ot-report-kpi-grid">
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Brüt Toplam</div>
              <div className="ot-kpi-value" style={{ color: "#0061a6" }}>{formatCurrency(dashboard.brut_toplam)}</div>
            </div>
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Toplam İndirim</div>
              <div className="ot-kpi-value" style={{ color: "#b91c1c" }}>-{formatCurrency(dashboard.toplam_indirim)}</div>
            </div>
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Net Hacim</div>
              <div className="ot-kpi-value">{formatCurrency(dashboard.toplam_hacim)}</div>
            </div>
            <div className="ot-kpi-card is-success">
              <div className="ot-kpi-label">Tahsil Edilen</div>
              <div className="ot-kpi-value">{formatCurrency(dashboard.toplam_tahsilat)}</div>
            </div>
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Açık Alacak</div>
              <div className="ot-kpi-value" style={{ color: "#b45309" }}>{formatCurrency(dashboard.acik_alacak)}</div>
            </div>
            <div className={`ot-kpi-card${dashboard.geciken_tutar > 0 ? " is-danger" : " is-success"}`}>
              <div className="ot-kpi-label">Gecikmiş Tutar</div>
              <div className="ot-kpi-value">{formatCurrency(dashboard.geciken_tutar)}</div>
              <div className="ot-kpi-sub">{dashboard.geciken_taksit_sayisi} taksit</div>
            </div>
          </div>

          {/* 4'lü Performans & Risk Kartları */}
          <div className="ot-list-kpi-grid">
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Tahsilat Oranı</div>
              <div
                className="ot-kpi-value"
                style={{ color: tahsilatOrani >= 80 ? "#059669" : tahsilatOrani >= 50 ? "#b45309" : "#b91c1c" }}
              >
                %{tahsilatOrani}
              </div>
              <div className="ot-kpi-progress">
                <div className="ot-kpi-progress-track">
                  <div
                    className="ot-kpi-progress-fill"
                    style={{
                      width: `${Math.min(tahsilatOrani, 100)}%`,
                      background: tahsilatOrani >= 80 ? "#059669" : tahsilatOrani >= 50 ? "#d97706" : "#dc2626",
                    }}
                  />
                </div>
              </div>
            </div>
            <div className="ot-kpi-card is-success">
              <div className="ot-kpi-label">Bu Ay Tahsilat</div>
              <div className="ot-kpi-value">{formatCurrency(dashboard.bu_ay_tahsilat)}</div>
              <div className="ot-kpi-sub">Cari ay girişleri</div>
            </div>
            <div className="ot-kpi-card">
              <div className="ot-kpi-label">Ortalama Tahsil Süresi</div>
              <div
                className="ot-kpi-value"
                style={{ color: dashboard.ort_tahsil_suresi <= 0 ? "#059669" : dashboard.ort_tahsil_suresi <= 7 ? "#b45309" : "#b91c1c" }}
              >
                {dashboard.ort_tahsil_suresi} <span style={{ fontSize: 13, fontWeight: 600 }}>gün</span>
              </div>
              <div className="ot-kpi-sub">
                {dashboard.ort_tahsil_suresi <= 0
                  ? "Vadeden önce ödeniyor"
                  : dashboard.ort_tahsil_suresi <= 7
                    ? "Normal aralık"
                    : "Gecikme eğilimi var"}
              </div>
            </div>
            {genelRisk && (
              <div className="ot-kpi-card">
                <div className="ot-kpi-label">Genel Risk Skoru</div>
                <div className="ot-kpi-value" style={{ color: genelRisk.color }}>
                  {genelRisk.skor} <span style={{ fontSize: 13, fontWeight: 600 }}>{genelRisk.label}</span>
                </div>
                <div className="ot-kpi-progress">
                  <div className="ot-kpi-progress-track">
                    <div
                      className="ot-kpi-progress-fill"
                      style={{ width: `${genelRisk.skor}%`, background: genelRisk.color }}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* ──── ÖĞRENCİ BAZLI RİSK SKORU TABLOSU ──── */}
      <section className="card-modern ot-sozlesme-panel">
        <div className="ot-list-toolbar">
          <div className="ot-list-toolbar-top">
            <div>
              <h3 className="ot-section-title" style={{ margin: 0 }}>Öğrenci Bazlı Risk</h3>
              <p className="ot-section-sub" style={{ margin: "2px 0 0" }}>
                Öğrenciye tıklayarak finans profilini açabilirsiniz
              </p>
            </div>
            {riskSkorlari.length > 0 && (
              <div className="search-modern" style={{ maxWidth: 280 }}>
                <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                <input
                  type="search"
                  aria-label="Risk tablosunda öğrenci ara"
                  placeholder="Öğrenci ara..."
                  value={riskSearch}
                  onChange={(e) => setRiskSearch(e.target.value)}
                />
              </div>
            )}
          </div>
          {riskSkorlari.length > 0 && (
            <div className="ot-filter-chips" role="group" aria-label="Risk seviyesi filtresi">
              {[
                { key: "", label: "Tümü", count: riskCounts.all },
                { key: "kritik", label: "Kritik", count: riskCounts.kritik },
                { key: "yuksek", label: "Yüksek", count: riskCounts.yuksek },
                { key: "orta", label: "Orta", count: riskCounts.orta },
                { key: "dusuk", label: "Düşük", count: riskCounts.dusuk },
              ].map((c) => (
                <button
                  key={c.key || "all"}
                  type="button"
                  className={`ot-filter-chip${riskLevel === c.key ? " is-active" : ""}`}
                  onClick={() => setRiskLevel(c.key)}
                >
                  <span>{c.label}</span>
                  <em>{c.count}</em>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="card-modern-body">
          {filteredRisk.length === 0 ? (
            <div className="ot-modern-empty is-compact" style={{ margin: 16 }}>
              <h4>{riskSkorlari.length === 0 ? "Risk verisi yok" : "Eşleşen öğrenci yok"}</h4>
              <p>
                {riskSkorlari.length === 0
                  ? "Risk verisi hesaplamak için yeterli sözleşme veya taksit bulunamadı."
                  : "Seçilen risk seviyesi veya aramaya uygun kayıt bulunamadı."}
              </p>
            </div>
          ) : (
            <div className="ot-scroll">
              <table className="table-modern">
                <thead>
                  <tr>
                    <th>Öğrenci</th>
                    <th style={{ textAlign: "center" }}>Risk Skoru</th>
                    <th style={{ textAlign: "center" }}>Seviye</th>
                    <th style={{ textAlign: "center" }}>Gecikme</th>
                    <th style={{ textAlign: "center" }}>Ort. Gün</th>
                    <th style={{ textAlign: "center" }}>Kısmi %</th>
                    <th style={{ textAlign: "center" }}>Vade Uyumu</th>
                    <th style={{ textAlign: "center" }}>Tahsilat</th>
                    <th style={{ textAlign: "right" }}>Kalan Borç</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRisk.map((r) => {
                    const seviye = riskSeviyeMap[r.risk_seviye] || riskSeviyeMap.orta;
                    return (
                      <tr key={r.ogrenci_id}>
                        <td>
                          <div className="cell-info">
                            <Link
                              href={`${ogrenciHref(String(r.ogrenci_id))}?tab=finans`}
                              className="ot-link-btn"
                            >
                              {r.ogrenci_adi}
                            </Link>
                            {r.ogrenci_no && <span className="cell-secondary">{r.ogrenci_no}</span>}
                          </div>
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <div style={{ width: 44, height: 6, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                              <div style={{ height: "100%", borderRadius: 999, background: seviye.color, width: `${r.risk_skoru}%` }} />
                            </div>
                            <span style={{ fontWeight: 700, color: seviye.color, fontSize: 13, fontVariantNumeric: "tabular-nums" }}>
                              {r.risk_skoru}
                            </span>
                          </div>
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <span style={{ padding: "3px 10px", borderRadius: 999, fontSize: 11, fontWeight: 600, color: seviye.color, background: seviye.bg }}>
                            {seviye.label}
                          </span>
                        </td>
                        <td style={{ textAlign: "center", fontWeight: 600, color: r.gecikme_sayisi > 0 ? "#dc2626" : "#059669" }}>
                          {r.gecikme_sayisi} / {r.toplam_taksit}
                        </td>
                        <td style={{ textAlign: "center", color: r.ort_gecikme_gun > 15 ? "#dc2626" : "#64748b" }}>
                          {r.ort_gecikme_gun} gün
                        </td>
                        <td style={{ textAlign: "center", color: r.kismi_oran > 20 ? "#d97706" : "#64748b" }}>
                          %{r.kismi_oran}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <div style={{ width: 44, height: 5, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                              <div style={{
                                height: "100%", borderRadius: 999,
                                background: (r.vade_uyum_orani ?? 100) >= 100 ? "#059669" : (r.vade_uyum_orani ?? 0) >= 80 ? "#d97706" : "#dc2626",
                                width: `${Math.min(r.vade_uyum_orani ?? 100, 100)}%`,
                              }} />
                            </div>
                            <span style={{ fontWeight: 600, fontSize: 12, color: "#334155" }}>%{r.vade_uyum_orani ?? 100}</span>
                          </div>
                          {(r.vadesi_gelen_sayisi ?? 0) === 0 && (
                            <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 2 }}>Vadesi gelen yok</div>
                          )}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            <div style={{ width: 44, height: 5, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
                              <div style={{
                                height: "100%", borderRadius: 999,
                                background: r.odeme_orani >= 80 ? "#059669" : r.odeme_orani >= 50 ? "#d97706" : "#64748b",
                                width: `${Math.min(r.odeme_orani, 100)}%`,
                              }} />
                            </div>
                            <span style={{ fontSize: 12, color: "#64748b" }}>%{r.odeme_orani}</span>
                          </div>
                        </td>
                        <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: r.kalan_borc > 0 ? "#dc2626" : "#059669" }}>
                          {formatCurrency(r.kalan_borc)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* ──── VADESİ GEÇEN TAKSİTLER ──── */}
      <section className="card-modern ot-sozlesme-panel">
        <div className="ot-list-toolbar">
          <div className="ot-list-toolbar-top">
            <div>
              <h3 className="ot-section-title" style={{ margin: 0 }}>
                Vadesi Geçen Taksitler {vadesiGecenler.length > 0 && <span className="ot-pill-tab-count is-warn" style={{ marginLeft: 6 }}>{vadesiGecenler.length}</span>}
              </h3>
              <p className="ot-section-sub" style={{ margin: "2px 0 0" }}>
                Satıra tıklayarak ilgili sözleşmenin detayına geçebilirsiniz
              </p>
            </div>
          </div>
        </div>

        <div className="card-modern-body">
          {vadesiGecenler.length === 0 ? (
            <div className="ot-modern-empty is-compact" style={{ margin: 16 }}>
              <h4>Vadesi geçmiş taksit yok</h4>
              <p>Tüm aktif taksitler vade gününde veya ödenmiş durumda.</p>
            </div>
          ) : (
            <div className="ot-scroll">
              <table className="table-modern">
                <thead>
                  <tr>
                    <th>Sözleşme</th>
                    <th>Öğrenci</th>
                    <th style={{ textAlign: "center" }}>Taksit #</th>
                    <th>Vade</th>
                    <th style={{ textAlign: "center" }}>Gecikme</th>
                    <th style={{ textAlign: "right" }}>Kalan</th>
                  </tr>
                </thead>
                <tbody>
                  {vadesiGecenler.map((t) => {
                    const gecikmeGun = calendarDaysBeforeToday(t.vade_tarihi);
                    const matchedId = t.sozlesme_no ? sozlesmeIdByNo.get(t.sozlesme_no) : undefined;
                    const canOpen = Boolean(onSelectSozlesme && matchedId);
                    return (
                      <tr
                        key={t.id}
                        className={canOpen ? "ot-sozlesme-row" : undefined}
                        onClick={canOpen && matchedId ? () => onSelectSozlesme?.(matchedId) : undefined}
                      >
                        <td>
                          {canOpen && matchedId ? (
                            <button
                              type="button"
                              className="ot-link-btn"
                              onClick={(e) => { e.stopPropagation(); onSelectSozlesme?.(matchedId); }}
                            >
                              {t.sozlesme_no}
                            </button>
                          ) : (
                            <span style={{ fontWeight: 600, color: "#0061a6" }}>{t.sozlesme_no}</span>
                          )}
                        </td>
                        <td style={{ fontWeight: 600, color: "#0f172a" }}>{t.ogrenci_adi}</td>
                        <td style={{ textAlign: "center", color: "#475569" }}>#{t.taksit_no}</td>
                        <td style={{ color: "#dc2626", whiteSpace: "nowrap" }}>{formatDate(t.vade_tarihi)}</td>
                        <td style={{ textAlign: "center" }}>
                          <span style={{
                            padding: "3px 10px", borderRadius: 999, fontSize: 11, fontWeight: 600,
                            color: gecikmeGun > 30 ? "#991b1b" : "#dc2626",
                            background: gecikmeGun > 30 ? "#fecaca" : "#fef2f2",
                          }}>
                            {gecikmeGun} gün
                          </span>
                        </td>
                        <td style={{ textAlign: "right", fontWeight: 700, fontVariantNumeric: "tabular-nums", color: "#dc2626" }}>
                          {formatCurrency(t.kalan_tutar)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
