"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileText,
  Receipt,
  TrendingUp,
} from "lucide-react";
import { apiGet } from "@/lib/api";
import { getOdemeTakipBasePath } from "@/lib/muhasebe-routes";
import AuraSelect from "../AuraSelect";

interface TaksitItem {
  id: number;
  taksit_no: number;
  vade_tarihi: string | null;
  tutar: number;
  odenen_tutar: number;
  kalan_tutar: number;
  durum: string;
}

interface TahsilatItem {
  id: number;
  tutar: number;
  tahsilat_tarihi: string | null;
  taksit_no: number | null;
  tahsilat_turu: string;
  odeme_yontemi_ad: string;
  durum: string;
  referans_no: string;
  aciklama: string;
  dagitim?: { taksit_no: number; tutar: number }[];
}

interface FesihInfo {
  fesih_tarihi: string;
  fesih_nedeni: string;
  iade_tutari: number;
  iade_yapildi_mi: boolean;
}

interface SozlesmeItem {
  id: number;
  sozlesme_no: string;
  durum: string;
  paket_adi: string;
  paket_turu: string;
  deneme_kaydi?: boolean;
  egitim_turu: string;
  brut_tutar: number;
  kdv_orani: number;
  kdv_tutari: number;
  kdv_dahil_tutar: number;
  toplam_indirim_tutari: number;
  net_tutar: number;
  odeme_turu: string;
  taksit_sayisi: number;
  baslangic_tarihi: string | null;
  bitis_tarihi: string | null;
  toplam_odenen: number;
  kalan_borc: number;
  odeme_yuzdesi: number;
  egitim_yili: string;
  veli_adi: string;
  odeme_yontemi_ad: string;
  vadesi_gecen_toplam: number;
  vadesi_gecen_sayisi: number;
  taksitler: TaksitItem[];
  tahsilatlar: TahsilatItem[];
  fesih?: FesihInfo;
}

interface FinansOzet {
  toplam_sozlesme: number;
  toplam_net_tutar: number;
  toplam_odenen: number;
  toplam_kalan: number;
  odeme_yuzdesi: number;
  vadesi_gecen_toplam: number;
  vadesi_gecen_sayisi: number;
}

interface FinansOzetResponse {
  sozlesmeler: SozlesmeItem[];
  ozet: FinansOzet;
}

function formatMoney(val: string | number | null | undefined): string {
  const num = typeof val === "string" ? parseFloat(val) : Number(val ?? 0);
  if (!Number.isFinite(num)) return "0,00 ₺";
  return `${num.toLocaleString("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;
}

function formatDate(d: string | null): string {
  if (!d) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  const date = new Date(d);
  if (Number.isNaN(date.getTime())) return d;
  return date.toLocaleDateString("tr-TR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function durumLabel(durum: string): string {
  const map: Record<string, string> = {
    AKTIF: "Aktif",
    TASLAK: "Taslak",
    IPTAL: "İptal",
    DONDURULMUS: "Dondurulmuş",
    FESHEDILMIS: "Feshedilmiş",
    TAMAMLANDI: "Tamamlandı",
    BEKLEMEDE: "Beklemede",
    KISMI_ODENDI: "Kısmi Ödendi",
    ODENDI: "Ödendi",
    GECIKTI: "Gecikti",
    AKTIF_TAHSILAT: "Aktif",
    IPTAL_EDILDI: "İptal Edildi",
  };
  return map[(durum || "").toUpperCase()] || durum;
}

function durumTone(durum: string): "good" | "danger" | "warn" | "info" | "neutral" {
  switch ((durum || "").toUpperCase()) {
    case "AKTIF":
    case "ODENDI":
    case "AKTIF_TAHSILAT":
    case "TAMAMLANDI":
      return "good";
    case "GECIKTI":
    case "FESHEDILMIS":
    case "IPTAL":
    case "IPTAL_EDILDI":
      return "danger";
    case "DONDURULMUS":
      return "warn";
    case "KISMI_ODENDI":
      return "info";
    default:
      return "neutral";
  }
}

function tonePillStyle(tone: ReturnType<typeof durumTone>): React.CSSProperties {
  if (tone === "good") return { background: "var(--ogd-good-soft)", color: "var(--ogd-good)", border: "1px solid var(--ogd-good-border)" };
  if (tone === "danger") return { background: "var(--ogd-danger-soft)", color: "var(--ogd-danger)", border: "1px solid var(--ogd-danger-border)" };
  if (tone === "warn") return { background: "var(--ogd-warn-soft)", color: "var(--ogd-warn-text)", border: "1px solid var(--ogd-warn-border)" };
  if (tone === "info") return { background: "var(--ogd-brand-soft)", color: "var(--ogd-brand)", border: "1px solid var(--ogd-brand-ring)" };
  return { background: "var(--ogd-tile-soft)", color: "var(--ogd-text-2)", border: "1px solid var(--ogd-border)" };
}

export default function FinansTab({ ogrenciId }: { ogrenciId: number }) {
  const pathname = usePathname();
  const [data, setData] = useState<FinansOzetResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSozlesmeIdx, setSelectedSozlesmeIdx] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiGet<FinansOzetResponse>(`/ogrenciler/api/${ogrenciId}/finans-ozet/`)
      .then((res) => {
        if (!cancelled) {
          if (res.success && res.data) {
            setData(res.data);
          } else {
            setError(res.error || "Finans bilgileri yüklenemedi.");
          }
          setSelectedSozlesmeIdx(0);
        }
      })
      .catch((err) => {
        if (!cancelled) setError(err?.message || "Finans bilgileri yüklenemedi.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ogrenciId]);

  if (loading) {
    return (
      <section className="ogd-state-card">
        <div className="ogd-spinner" />
        <p style={{ color: "var(--ogd-text-3)", margin: 0, fontSize: 13.5 }}>Finansal bilgiler yükleniyor...</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="ogd-state-card">
        <AlertCircle size={36} color="var(--ogd-danger)" strokeWidth={1.7} />
        <p style={{ color: "var(--ogd-danger)", margin: 0, fontSize: 14, fontWeight: 600 }}>{error}</p>
      </section>
    );
  }

  if (!data || data.sozlesmeler.length === 0) {
    const newContractHref = `${getOdemeTakipBasePath(pathname)}/sozlesme-olustur?ogrenci_id=${ogrenciId}`;
    return (
      <section className="ogd-panel-card">
        <div className="empty-state">
          <span className="ogd-panel-icon" style={{ width: 52, height: 52, borderRadius: 18 }}>
            <CreditCard size={24} strokeWidth={1.8} />
          </span>
          <h4>Finansal kayıt bulunamadı</h4>
          <p style={{ margin: 0, maxWidth: 360, fontSize: 13.5 }}>Bu öğrenciye ait aktif sözleşme veya ödeme planı yok.</p>
          <Link href={newContractHref} className="ogd-btn ogd-btn-primary" style={{ marginTop: 6 }}>
            + Yeni Sözleşme Oluştur
          </Link>
        </div>
      </section>
    );
  }

  const { sozlesmeler, ozet } = data;
  const aktifSozlesme = sozlesmeler[selectedSozlesmeIdx] || sozlesmeler[0];
  const isAktifClosed = ["FESHEDILMIS", "IPTAL"].includes((aktifSozlesme.durum || "").toUpperCase());
  const odemeBasePath = getOdemeTakipBasePath(pathname);
  const odemeTakipHref = `${odemeBasePath}?sozlesme=${aktifSozlesme.id}&sub=odeme-plani`;
  const sozlesmeDetayHref = `${odemeBasePath}?sozlesme=${aktifSozlesme.id}`;

  const uyarilar: { tone: "danger" | "warn" | "good" | "info"; text: string }[] = [];
  if (ozet.vadesi_gecen_sayisi > 0) {
    uyarilar.push({ tone: "danger", text: `${ozet.vadesi_gecen_sayisi} taksit gecikmiş — ${formatMoney(ozet.vadesi_gecen_toplam)}` });
  }
  sozlesmeler.forEach((s) => {
    if ((s.durum || "").toUpperCase() === "DONDURULMUS") {
      uyarilar.push({ tone: "warn", text: `Sözleşme dondurulmuş (${s.sozlesme_no})` });
    }
    if (s.fesih) {
      uyarilar.push({
        tone: "info",
        text: `Fesih: ${s.sozlesme_no} · İade ${formatMoney(s.fesih.iade_tutari)} (${s.fesih.iade_yapildi_mi ? "Yapıldı" : "Bekliyor"})`,
      });
    }
  });
  if (ozet.toplam_kalan <= 0 && ozet.toplam_odenen > 0 && ozet.vadesi_gecen_sayisi === 0) {
    uyarilar.push({ tone: "good", text: "Tüm ödemeler tamamlandı." });
  }

  const pct = Math.max(0, Math.min(100, ozet.odeme_yuzdesi || 0));
  const ringR = 20;
  const ringCirc = 2 * Math.PI * ringR;
  const ringDash = (pct / 100) * ringCirc;

  return (
    <div className="ogd-fin-wrap">
      {uyarilar.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {uyarilar.map((u, idx) => (
            <div key={idx} className={`ogd-alert-banner is-${u.tone}`}>
              {u.tone === "good" ? <CheckCircle2 size={17} strokeWidth={2.2} /> : <AlertCircle size={17} strokeWidth={2.2} />}
              <span>{u.text}</span>
            </div>
          ))}
        </div>
      )}

      {/* 1. Top 4 Fintech KPI Cards + Radial Ring */}
      <div className="ogd-fin-kpis">
        <div className="ogd-fin-kpi">
          <div style={{ minWidth: 0 }}>
            <div className="ogd-fin-kpi-label">Sözleşme Tutarı</div>
            <div className="ogd-fin-kpi-val">{formatMoney(ozet.toplam_net_tutar)}</div>
          </div>
          <span className="ogd-fin-kpi-icon">
            <CreditCard size={20} strokeWidth={2} />
          </span>
        </div>

        <div className="ogd-fin-kpi">
          <div style={{ minWidth: 0 }}>
            <div className="ogd-fin-kpi-label">Toplam Ödenen</div>
            <div className="ogd-fin-kpi-val is-good">{formatMoney(ozet.toplam_odenen)}</div>
          </div>
          <span className="ogd-fin-kpi-icon is-good">
            <TrendingUp size={20} strokeWidth={2} />
          </span>
        </div>

        <div className="ogd-fin-kpi">
          <div style={{ minWidth: 0 }}>
            <div className="ogd-fin-kpi-label">Kalan Borç</div>
            <div className="ogd-fin-kpi-val is-danger">{formatMoney(ozet.toplam_kalan)}</div>
          </div>
          <span className="ogd-fin-kpi-icon is-danger">
            <AlertCircle size={20} strokeWidth={2} />
          </span>
        </div>

        <div className="ogd-fin-kpi">
          <div style={{ minWidth: 0 }}>
            <div className="ogd-fin-kpi-label">Ödeme Oranı</div>
            <div className="ogd-fin-kpi-val is-brand">%{pct.toFixed(1).replace(".", ",")}</div>
          </div>
          <svg width="50" height="50" viewBox="0 0 50 50" aria-hidden style={{ flexShrink: 0 }}>
            <circle cx="25" cy="25" r={ringR} fill="none" stroke="var(--ogd-border-strong)" strokeWidth="4.5" />
            <circle
              cx="25"
              cy="25"
              r={ringR}
              fill="none"
              stroke="var(--ogd-brand)"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeDasharray={`${ringDash} ${ringCirc}`}
              transform="rotate(-90 25 25)"
            />
            <text x="25" y="29" textAnchor="middle" fontSize="11" fontWeight="800" fill="var(--ogd-brand)">
              %{Math.round(pct)}
            </text>
          </svg>
        </div>
      </div>

      {/* Contract selector if > 1 */}
      {sozlesmeler.length > 1 && (
        <div
          className="ogd-panel-card"
          style={{ padding: "12px 18px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}
        >
          <span className="ogd-kv-label" style={{ fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Sözleşme Seçin
          </span>
          <div style={{ flex: "1 1 260px", maxWidth: 460 }}>
            <AuraSelect
              ariaLabel="Sözleşme seçin"
              value={String(selectedSozlesmeIdx)}
              options={sozlesmeler.map((s, i) => ({
                value: String(i),
                label: `${s.sozlesme_no} — ${s.paket_adi} (${durumLabel(s.durum)})`,
              }))}
              onChange={(val) => setSelectedSozlesmeIdx(Number(val))}
            />
          </div>
        </div>
      )}

      {/* 2. Contract Banner */}
      <section className="ogd-panel-card ogd-fin-contract-banner">
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div className="ogd-panel-title-wrap">
            <span className="ogd-panel-icon">
              <FileText size={18} strokeWidth={2.1} />
            </span>
            <div>
              <h3 className="ogd-panel-title">
                <span className="ogd-mono">{aktifSozlesme.sozlesme_no}</span>
                <span
                  style={{
                    ...tonePillStyle(durumTone(aktifSozlesme.durum)),
                    padding: "2px 10px",
                    borderRadius: 999,
                    fontSize: 11.5,
                    fontWeight: 700,
                  }}
                >
                  {durumLabel(aktifSozlesme.durum)}
                </span>
              </h3>
              <p className="ogd-panel-sub">
                {aktifSozlesme.deneme_kaydi
                  ? aktifSozlesme.paket_adi.replace(/^Deneme ücreti —\s*/, "") || "Deneme"
                  : aktifSozlesme.paket_adi || "Eğitim Paketi"}
                {aktifSozlesme.egitim_yili ? ` · ${aktifSozlesme.egitim_yili}` : ""}
                {aktifSozlesme.veli_adi ? ` · Veli: ${aktifSozlesme.veli_adi}` : ""}
              </p>
            </div>
          </div>

          {!aktifSozlesme.deneme_kaydi && (
            <Link href={sozlesmeDetayHref} className="ogd-btn ogd-btn-sm">
              Sözleşme Detayı
              <ArrowRight size={14} strokeWidth={2.2} />
            </Link>
          )}
        </div>

        <div className="ogd-fin-meta-strip">
          <div className="ogd-fin-stat-tile">
            <div className="ogd-kv-label">Brüt Tutar</div>
            <div className="ogd-kv-value ogd-mono">{formatMoney(aktifSozlesme.brut_tutar)}</div>
          </div>
          {aktifSozlesme.kdv_tutari > 0 && (
            <div className="ogd-fin-stat-tile">
              <div className="ogd-kv-label">KDV {aktifSozlesme.kdv_orani > 0 ? `(%${aktifSozlesme.kdv_orani})` : ""}</div>
              <div className="ogd-kv-value ogd-mono">{formatMoney(aktifSozlesme.kdv_tutari)}</div>
            </div>
          )}
          {aktifSozlesme.toplam_indirim_tutari > 0 && (
            <div className="ogd-fin-stat-tile">
              <div className="ogd-kv-label">İndirim</div>
              <div className="ogd-kv-value ogd-mono" style={{ color: "var(--ogd-good)" }}>
                -{formatMoney(aktifSozlesme.toplam_indirim_tutari)}
              </div>
            </div>
          )}
          <div className="ogd-fin-stat-tile">
            <div className="ogd-kv-label">Net Tutar</div>
            <div className="ogd-kv-value ogd-mono">{formatMoney(aktifSozlesme.net_tutar)}</div>
          </div>
          <div className="ogd-fin-stat-tile">
            <div className="ogd-kv-label">Ödeme / Yöntem</div>
            <div className="ogd-kv-value">{aktifSozlesme.odeme_yontemi_ad || aktifSozlesme.odeme_turu || "—"}</div>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5, color: "var(--ogd-text-3)" }}>
            <span>Ödenen: <strong className="ogd-mono" style={{ color: "var(--ogd-text)" }}>{formatMoney(aktifSozlesme.toplam_odenen)}</strong></span>
            <span>
              {isAktifClosed
                ? `${durumLabel(aktifSozlesme.durum)} (Açık alacak yok)`
                : <>Kalan: <strong className="ogd-mono" style={{ color: "var(--ogd-text)" }}>{formatMoney(aktifSozlesme.kalan_borc)}</strong></>}
            </span>
          </div>
          <div className="ogd-progress-track">
            <div
              className="ogd-progress-fill"
              style={{
                width: `${Math.min(Math.max(0, aktifSozlesme.odeme_yuzdesi || 0), 100)}%`,
                background: isAktifClosed ? "var(--ogd-text-4)" : undefined,
              }}
            />
          </div>
        </div>
      </section>

      {/* 3. Asymmetric 8 : 4 Bottom Bento */}
      <div className="ogd-fin-bento">
        <section className="ogd-panel-card">
          <div className="ogd-panel-head">
            <div className="ogd-panel-title-wrap">
              <span className="ogd-panel-icon">
                <CalendarClock size={18} strokeWidth={2.1} />
              </span>
              <div>
                <h3 className="ogd-panel-title">
                  Taksit Planı
                  <span className="ogd-count-badge">{aktifSozlesme.taksitler.length}</span>
                </h3>
              </div>
            </div>
            {!aktifSozlesme.deneme_kaydi && (
              <Link href={odemeTakipHref} className="ogd-btn ogd-btn-primary ogd-btn-sm">
                Ödeme Planı
                <ArrowRight size={14} strokeWidth={2.2} />
              </Link>
            )}
          </div>

          {aktifSozlesme.taksitler.length === 0 ? (
            <div className="empty-state" style={{ padding: "32px 20px" }}>
              <p style={{ margin: 0 }}>Taksit kaydı bulunmamaktadır.</p>
            </div>
          ) : (
            <div className="ogd-table-wrap">
              <table className="ogd-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Vade</th>
                    <th style={{ textAlign: "right" }}>Tutar</th>
                    <th style={{ textAlign: "right" }}>Ödenen</th>
                    <th style={{ textAlign: "right" }}>Kalan</th>
                    <th style={{ textAlign: "center" }}>Durum</th>
                  </tr>
                </thead>
                <tbody>
                  {aktifSozlesme.taksitler.map((t) => {
                    const isOverdue = (t.durum || "").toUpperCase() === "GECIKTI";
                    const isIptal = (t.durum || "").toUpperCase() === "IPTAL";
                    return (
                      <tr key={t.id} className={isOverdue ? "is-overdue" : undefined} style={isIptal ? { opacity: 0.58 } : undefined}>
                        <td style={{ fontWeight: 700 }}>{t.taksit_no}</td>
                        <td>{formatDate(t.vade_tarihi)}</td>
                        <td style={{ textAlign: "right", fontWeight: 700, color: "var(--ogd-text)" }}>{formatMoney(t.tutar)}</td>
                        <td style={{ textAlign: "right", color: "var(--ogd-good)", fontWeight: 600 }}>{formatMoney(t.odenen_tutar)}</td>
                        <td style={{ textAlign: "right", color: t.kalan_tutar > 0 && !isIptal ? "var(--ogd-danger)" : "var(--ogd-text-3)", fontWeight: 600 }}>
                          {isIptal ? "—" : formatMoney(t.kalan_tutar)}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <span
                            style={{
                              ...tonePillStyle(durumTone(t.durum)),
                              display: "inline-flex",
                              padding: "3px 10px",
                              borderRadius: 999,
                              fontSize: 11.5,
                              fontWeight: 700,
                            }}
                          >
                            {durumLabel(t.durum)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="ogd-panel-card">
          <div className="ogd-panel-head">
            <div className="ogd-panel-title-wrap">
              <span className="ogd-panel-icon is-good" style={{ background: "var(--ogd-good-soft)", color: "var(--ogd-good)" }}>
                <Banknote size={18} strokeWidth={2.1} />
              </span>
              <div>
                <h3 className="ogd-panel-title">Son Tahsilatlar</h3>
                <p className="ogd-panel-sub">{aktifSozlesme.tahsilatlar.length} işlem</p>
              </div>
            </div>
          </div>

          <div className="ogd-panel-body">
            {aktifSozlesme.tahsilatlar.length === 0 ? (
              <div className="empty-state" style={{ padding: "26px 12px" }}>
                <span className="ogd-tile-icon" style={{ width: 46, height: 46, borderRadius: 15 }}>
                  <Receipt size={20} strokeWidth={1.8} />
                </span>
                <p style={{ margin: 0, fontSize: 13 }}>Henüz tahsilat kaydı bulunmuyor.</p>
              </div>
            ) : (
              <div className="ogd-pay-timeline">
                {aktifSozlesme.tahsilatlar.map((th) => {
                  const taksitTag =
                    th.dagitim && th.dagitim.length > 0
                      ? th.dagitim.map((d) => `#${d.taksit_no}`).join(", ")
                      : th.taksit_no
                        ? `#${th.taksit_no}`
                        : null;
                  return (
                    <div key={th.id} className="ogd-pay-row">
                      <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                        <strong className="ogd-mono" style={{ color: "var(--ogd-good)", fontSize: 14 }}>
                          {formatMoney(th.tutar)}
                        </strong>
                        <span style={{ fontSize: 12, color: "var(--ogd-text-3)" }}>
                          {formatDate(th.tahsilat_tarihi)}
                          {th.odeme_yontemi_ad ? ` · ${th.odeme_yontemi_ad}` : ""}
                          {taksitTag ? ` · Taksit ${taksitTag}` : ""}
                        </span>
                      </div>
                      <span
                        style={{
                          ...tonePillStyle(durumTone(th.durum)),
                          padding: "2px 9px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          flexShrink: 0,
                        }}
                      >
                        {durumLabel(th.durum)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
