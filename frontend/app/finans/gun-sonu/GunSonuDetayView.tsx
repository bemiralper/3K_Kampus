"use client";

import React, { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { GunSonuDetayRapor } from "../types/para-hareketi-types";
import { fmtTL } from "@/components/finans/FinansFilterBar";

interface Props {
  detay: GunSonuDetayRapor;
}

const CHART_COLORS = ["#1F3C88", "#0262a7", "#059669", "#d97706", "#7c3aed", "#0891b2", "#dc2626"];

function fmtSignedTL(amount: number): string {
  if (amount > 0) return `+${fmtTL(amount)}`;
  return fmtTL(amount);
}

function dedupeBrandLine(kurum?: string, sube?: string): string {
  const k = (kurum || "").trim();
  const s = (sube || "").trim();
  if (!k) return s;
  if (!s || s === "Tüm Şubeler" || k.toLocaleLowerCase("tr-TR") === s.toLocaleLowerCase("tr-TR")) {
    return k;
  }
  return `${k} · ${s}`;
}

/* ─── Ortak yapı taşları ─────────────────────────────────────── */

function Accordion({
  badge,
  title,
  count,
  children,
  defaultOpen = false,
  forceOpen,
}: {
  badge?: string;
  title: string;
  count?: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean | null;
}) {
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    if (forceOpen !== null && forceOpen !== undefined) {
      setOpen(forceOpen);
    }
  }, [forceOpen]);

  return (
    <div className={`gs-accordion ${open ? "gs-accordion--open" : ""}`}>
      <button type="button" className="gs-accordion__trigger" onClick={() => setOpen((v) => !v)}>
        <span className="gs-accordion__title-wrap">
          {badge && <span className="gs-accordion__badge">{badge}</span>}
          <span className="gs-accordion__title">{title}</span>
        </span>
        <span className="gs-accordion__meta">
          {count !== undefined && (
            <span className={`gs-accordion__count ${count > 0 ? "gs-accordion__count--active" : ""}`}>
              {count} kayıt
            </span>
          )}
          <svg className={`gs-accordion__chevron ${open ? "open" : ""}`} width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </span>
      </button>
      {open && <div className="gs-accordion__body">{children}</div>}
    </div>
  );
}

function YonPill({ value }: { value: string }) {
  const low = (value || "").toLocaleLowerCase("tr-TR");
  if (low.includes("giriş") || low.includes("giris")) {
    return <span className="gs-pill gs-pill--in">▲ {value}</span>;
  }
  if (low.includes("çıkış") || low.includes("cikis")) {
    return <span className="gs-pill gs-pill--out">▼ {value}</span>;
  }
  return <span className="gs-pill">{value}</span>;
}

function SimpleTable({
  headers,
  rows,
  moneyCols,
  yonCols,
}: {
  headers: string[];
  rows: (string | number)[][];
  /** 0-tabanlı sütun indeksleri: yalnız bu sütunlardaki sayılar ₺ olarak biçimlenir. */
  moneyCols?: number[];
  /** Yön rozeti basılacak 0-tabanlı sütun indeksleri */
  yonCols?: number[];
}) {
  if (rows.length === 0) {
    return <p className="gs-table-empty">Seçilen gün için bu bölümde kayıt bulunmamaktadır.</p>;
  }
  const isMoneyCol = (j: number) => (moneyCols ? moneyCols.includes(j) : true);
  const isYonCol = (j: number) => Boolean(yonCols?.includes(j));
  return (
    <div className="gs-table-wrap">
      <table className="gs-table">
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={h} className={i > 0 && typeof rows[0][i] === "number" ? "gs-num" : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={typeof cell === "number" ? "gs-num" : undefined}
                  style={typeof cell === "number" && isMoneyCol(j) ? { fontWeight: 700 } : undefined}
                >
                  {typeof cell === "number"
                    ? isMoneyCol(j)
                      ? fmtTL(cell)
                      : cell.toLocaleString("tr-TR")
                    : isYonCol(j)
                      ? <YonPill value={String(cell)} />
                      : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MiniChart({ title, data, dataKey = "tutar" }: { title: string; data: { label: string; tutar: number }[]; dataKey?: string }) {
  if (!data.length) return null;
  return (
    <div className="gs-chart-card">
      <p className="gs-chart-card__title">{title}</p>
      <ResponsiveContainer width="100%" height={155}>
        <BarChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
          <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#64748b" }} interval={0} angle={-20} textAnchor="end" height={48} />
          <YAxis tick={{ fontSize: 10, fill: "#64748b" }} width={44} tickFormatter={(v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}b` : `${v}`)} />
          <Tooltip formatter={(v) => (typeof v === "number" ? fmtTL(v) : String(v ?? ""))} />
          <Bar dataKey={dataKey} fill="#1F3C88" radius={[6, 6, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function PieMini({ title, data }: { title: string; data: { label: string; tutar: number }[] }) {
  if (!data.length) return null;
  return (
    <div className="gs-chart-card">
      <p className="gs-chart-card__title">{title}</p>
      <ResponsiveContainer width="100%" height={155}>
        <PieChart>
          <Pie
            data={data}
            dataKey="tutar"
            nameKey="label"
            cx="50%"
            cy="50%"
            innerRadius={28}
            outerRadius={54}
            paddingAngle={2}
            label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`}
            labelLine={false}
          >
            {data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
          </Pie>
          <Tooltip formatter={(v) => (typeof v === "number" ? fmtTL(v) : String(v ?? ""))} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}

function GroupHead({ title, desc, action }: { title: string; desc?: string; action?: React.ReactNode }) {
  return (
    <div className="gs-group__head-row">
      <div className="gs-group__head">
        <span className="gs-group__title">{title}</span>
        {desc && <span className="gs-group__desc">{desc}</span>}
      </div>
      {action}
    </div>
  );
}

/* ─── Ana bileşen ────────────────────────────────────────────── */

export default function GunSonuDetayView({ detay }: Props) {
  const [expandAll, setExpandAll] = useState<boolean | null>(null);

  const ozet = detay.ozet;
  const yo = detay.yonetici_ozeti;
  const kasa = detay.kasa_ozeti;
  const grafik = detay.grafikler;
  const banka = detay.banka_hareketleri;

  // Tek doğruluk kaynağı: toplam_alinan zaten sözleşme + serbest gelir + cari tahsilatını kapsar.
  const sozlesmeTahsilat = ozet.toplam_tahsilat ?? 0;
  const digerGelir = ozet.toplam_gelir ?? 0;
  const giren = ozet.toplam_alinan ?? (sozlesmeTahsilat + digerGelir);
  const bagimsizCari = Math.max(0, giren - sozlesmeTahsilat - digerGelir);
  const cikan = (ozet.toplam_gider ?? 0) + (ozet.toplam_iade ?? 0);
  const netSonuc = ozet.net_gunluk_finansal_sonuc ?? (giren - cikan);
  const kasaNet = ozet.net_nakit_girisi ?? (kasa.gunluk_giris - kasa.gunluk_cikis);

  const brandLine = dedupeBrandLine(detay.kapak.kurum_ad, detay.kapak.sube);
  const kasadanBankaya = banka?.kasadan_bankaya ?? banka?.eft ?? 0;
  const bankadanKasaya = banka?.bankadan_kasaya ?? banka?.havale ?? 0;
  const bankaNet = banka ? (banka.banka_net ?? (banka.banka_girisleri - banka.banka_cikislari)) : 0;

  return (
    <div className="gs-page">
      {/* ── Prestijli Yönetici Kapağı & Günün Özeti ───────── */}
      <div className="gs-exec-card">
        <div className="gs-exec-banner">
          <div className="gs-exec-banner__left">
            <span className="gs-exec-banner__kicker">3K KAMPÜS · FİNANS &amp; MUHASEBE DENETİM BELGESİ</span>
            <h2 className="gs-exec-banner__title">{detay.kapak.baslik}</h2>
            <p className="gs-exec-banner__brand">
              {brandLine} · Hazırlayan: <strong>{detay.kapak.hazirlayan}</strong> · Oluşturulma: {detay.sistem.olusturulma_tarihi}
            </p>
          </div>
          <div className="gs-exec-banner__date">
            <span>RAPOR İŞ GÜNÜ</span>
            <strong>{detay.kapak.tarih}</strong>
            <small>{detay.kapak.sube}</small>
          </div>
        </div>

        <div className="gs-exec-body">
          {detay.uyarilar && detay.uyarilar.length > 0 && (
            <div className="gs-alerts-wrap">
              {detay.uyarilar.map((u, i) => (
                <div key={i} className={`gs-alert gs-alert--${u.seviye}`}>{u.mesaj}</div>
              ))}
            </div>
          )}

          <div className="gs-hero-grid">
            <div className="gs-hero gs-hero--in">
              <span className="gs-hero__label">1 · Toplam Giren (Tüm Kanallar)</span>
              <span className="gs-hero__value">{fmtTL(giren)}</span>
              <span className="gs-hero__hint">
                Sözleşme: {fmtTL(sozlesmeTahsilat)} · Diğer Gelir: {fmtTL(digerGelir)}
                {bagimsizCari > 0 ? ` · Cari: ${fmtTL(bagimsizCari)}` : ""}
              </span>
            </div>
            <div className="gs-hero gs-hero--out">
              <span className="gs-hero__label">2 · Toplam Çıkan (Gider + İade)</span>
              <span className="gs-hero__value">{fmtTL(cikan)}</span>
              <span className="gs-hero__hint">
                Gider Ödemesi: {fmtTL(ozet.toplam_gider)} · Öğrenci İadesi: {fmtTL(ozet.toplam_iade)}
              </span>
            </div>
            <div className={`gs-hero ${netSonuc >= 0 ? "gs-hero--net" : "gs-hero--out"}`}>
              <span className="gs-hero__label">3 · Gün Sonu Net Sonuç (Giren − Çıkan)</span>
              <span className="gs-hero__value">{fmtSignedTL(netSonuc)}</span>
              <span className="gs-hero__hint">
                Tüm ödeme yöntemleri dahil günlük net fark
              </span>
            </div>
            <div className="gs-hero gs-hero--info">
              <span className="gs-hero__label">4 · Fiziksel Kasa Değişimi (Nakit)</span>
              <span className="gs-hero__value">{fmtSignedTL(kasaNet)}</span>
              <span className="gs-hero__hint">
                Devreden: {fmtTL(kasa.acilis_kasa)} · Giriş: +{fmtTL(kasa.gunluk_giris)} · Çıkış: −{fmtTL(kasa.gunluk_cikis)} → Beklenen: {fmtTL(kasa.beklenen_kasa)}
              </span>
            </div>
          </div>

          <div className="gs-guide-box">
            <strong>Okuma Rehberi:</strong>{" "}
            <strong>Gün Sonu Net Sonuç ({fmtSignedTL(netSonuc)})</strong>; nakit, POS/kredi kartı ve banka havalesi dahil tüm kanallardan giren tahsilatlardan ({fmtTL(giren)}) gider ve iade çıkışlarının ({fmtTL(cikan)}) düşülmesiyle bulunur.{" "}
            <strong>Fiziksel Kasa Değişimi ({fmtSignedTL(kasaNet)})</strong> ise yalnızca nakit kasa çekmecesine giren ve çıkan fiziki nakit farkıdır.
          </div>

          <div className="gs-split-summary">
            <div className="gs-subpanel">
              <div className="gs-subpanel__head">
                <h4>Fiziksel Kasa Akışı (Nakit Mutabakat)</h4>
                <span>{kasa.sayim_yapildi ? `Sayılan: ${fmtTL(kasa.sayilan_kasa ?? 0)}` : "Sistem bakiye hesabı"}</span>
              </div>
              <div className="gs-flow">
                <div className="gs-flow__step">
                  <div className="gs-flow__label">Güne Devreden</div>
                  <div className="gs-flow__value">{fmtTL(kasa.acilis_kasa)}</div>
                </div>
                <div className="gs-flow__op">+</div>
                <div className="gs-flow__step gs-flow__step--in">
                  <div className="gs-flow__label">Nakit Giriş</div>
                  <div className="gs-flow__value">{fmtTL(kasa.gunluk_giris)}</div>
                </div>
                <div className="gs-flow__op">−</div>
                <div className="gs-flow__step gs-flow__step--out">
                  <div className="gs-flow__label">Nakit Çıkış</div>
                  <div className="gs-flow__value">{fmtTL(kasa.gunluk_cikis)}</div>
                </div>
                <div className="gs-flow__op">=</div>
                <div className="gs-flow__step gs-flow__step--result">
                  <div className="gs-flow__label">Kasada Beklenen</div>
                  <div className="gs-flow__value">{fmtTL(kasa.beklenen_kasa)}</div>
                </div>
              </div>
              {kasa.not && <p className="gs-subpanel__note">{kasa.not}</p>}
            </div>

            {banka && (
              <div className="gs-subpanel">
                <div className="gs-subpanel__head">
                  <h4>Banka Hesapları Özeti</h4>
                  <span>Net: {fmtSignedTL(bankaNet)}</span>
                </div>
                <div className="gs-stat-grid">
                  <div className="gs-stat"><div className="gs-stat__label">Banka Girişleri</div><div className="gs-stat__value" style={{ color: "#059669" }}>{fmtTL(banka.banka_girisleri)}</div></div>
                  <div className="gs-stat"><div className="gs-stat__label">Banka Çıkışları</div><div className="gs-stat__value" style={{ color: "#dc2626" }}>{fmtTL(banka.banka_cikislari)}</div></div>
                  <div className="gs-stat"><div className="gs-stat__label">Kasadan Bankaya Yatırılan</div><div className="gs-stat__value">{fmtTL(kasadanBankaya)}</div></div>
                  <div className="gs-stat"><div className="gs-stat__label">Bankadan Kasaya Çekilen</div><div className="gs-stat__value">{fmtTL(bankadanKasaya)}</div></div>
                </div>
                {banka.banka_bazli_toplamlar.length > 0 && (
                  <div style={{ marginTop: 10 }}>
                    <SimpleTable
                      headers={["Banka Hesabı", "Giriş", "Çıkış", "Net Değişim"]}
                      rows={banka.banka_bazli_toplamlar.map((r) => [r.banka, r.giris, r.cikis, r.net])}
                      moneyCols={[1, 2, 3]}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {yo && (
            <div className="gs-op-strip">
              <div className="gs-op-strip__head">Yönetici Operasyon Özeti</div>
              <div className="gs-stat-grid">
                <div className="gs-stat"><div className="gs-stat__label">Yeni Öğrenci</div><div className="gs-stat__value">{yo.yeni_ogrenci}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Yeni Sözleşme</div><div className="gs-stat__value">{yo.yeni_sozlesme}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Sözleşme Tahsilatı</div><div className="gs-stat__value">{fmtTL(yo.sozlesme_tahsilat ?? sozlesmeTahsilat)}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Diğer Gelir</div><div className="gs-stat__value">{fmtTL(yo.gelir)}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Gider Ödemesi</div><div className="gs-stat__value">{fmtTL(yo.gider)}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Öğrenci İadesi</div><div className="gs-stat__value">{fmtTL(yo.iade)}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">İptal Edilen İşlem</div><div className="gs-stat__value">{yo.iptal}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Gecikmeye Düşen Taksit</div><div className="gs-stat__value">{yo.gecikmeye_dusen_yeni_taksit}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Bugün Vadeli Bekleyen</div><div className="gs-stat__value">{fmtTL(yo.bekleyen_tahsilatlar)}</div></div>
                <div className="gs-stat"><div className="gs-stat__label">Kesilen Gelir Belgesi</div><div className="gs-stat__value">{yo.kesilen_fatura}</div></div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Grafikler ─────────────────────────────────────── */}
      {grafik && (
        <div className="gs-chart-grid">
          <PieMini title="Ödeme Yöntemi Dağılımı" data={grafik.odeme_turu_dagilimi} />
          <MiniChart title="Saatlik Tahsilat Yoğunluğu" data={grafik.saatlik_tahsilat.map((r) => ({ label: r.saat, tutar: r.tutar }))} />
          <MiniChart title="Kategori Bazlı Gelir Dağılımı" data={grafik.gelir_dagilimi} />
          <MiniChart title="Kategori Bazlı Gider Dağılımı" data={grafik.gider_dagilimi} />
        </div>
      )}

      {/* ── Grup: Gelir & Tahsilat ─────────────────────────── */}
      <div className="gs-group">
        <GroupHead
          title="Tahsilat ve Gelir Dökümleri"
          desc="Sözleşme taksit tahsilatları, ödeme yöntemleri ve diğer gelir hareketleri"
          action={
            <button
              type="button"
              className="gs-btn gs-btn--sm"
              onClick={() => setExpandAll((prev) => (prev ? false : true))}
            >
              {expandAll ? "Tüm Bölümleri Daralt" : "Tüm Bölümleri Aç"}
            </button>
          }
        />

        <Accordion
          badge="01"
          title="Ödeme Yöntemi Dağılımı (Kanal Özeti)"
          count={(detay.tahsilat_ozeti || detay.odeme_turu_dagilimi.ozet).filter((r) => !("is_total" in r && r.is_total)).length}
          defaultOpen
          forceOpen={expandAll}
        >
          <SimpleTable
            headers={["Ödeme Yöntemi", "İşlem Adedi", "Toplam Tutar", "Pay (%)"]}
            rows={(detay.tahsilat_ozeti || detay.odeme_turu_dagilimi.ozet).map((r) => [
              r.label,
              r.adet ?? "—",
              r.tutar,
              r.yuzde !== undefined ? `%${r.yuzde}` : "—",
            ])}
            moneyCols={[2]}
          />
        </Accordion>

        <Accordion badge="02" title="Sözleşme Tahsilat Listesi (Öğrenci / Veli)" count={detay.tahsilat_listesi.length} defaultOpen forceOpen={expandAll}>
          <SimpleTable
            headers={["Saat", "Sözleşme No", "Makbuz No", "Öğrenci", "Veli", "Taksit", "Dönem", "Ödeme Yöntemi", "Tutar", "İşlemi Yapan", "Açıklama"]}
            rows={detay.tahsilat_listesi.map((r) => [
              r.saat, r.sozlesme_no ?? "—", r.makbuz, r.ogrenci, r.veli,
              r.taksit_no ?? "—", r.odeme_donemi ?? "—", r.odeme_turu, r.tutar, r.personel, r.aciklama ?? "—",
            ])}
            moneyCols={[8]}
          />
        </Accordion>

        <Accordion badge="03" title="Diğer Gelir Tahsilat Hareketleri" count={detay.gelir_hareketleri.length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Saat", "Gelir Kodu", "Kategori", "Mali Hesap", "Ödeme Yöntemi", "Belge No", "Açıklama", "Tutar", "İşlemi Yapan"]}
            rows={detay.gelir_hareketleri.map((r) => [
              r.saat, r.gelir_kodu, r.kategori, r.kasa ?? "—", r.odeme_turu ?? "—",
              r.belge_no ?? "—", r.aciklama, r.tutar, r.personel,
            ])}
            moneyCols={[7]}
          />
        </Accordion>

        <Accordion badge="04" title="Kategori Bazlı Gelirler" count={detay.kategori_gelirler.filter((r) => !r.is_total).length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Gelir Kategorisi", "Toplam Tutar"]}
            rows={detay.kategori_gelirler.filter((r) => !r.is_total).map((r) => [r.kategori, r.tutar])}
            moneyCols={[1]}
          />
        </Accordion>
      </div>

      {/* ── Grup: Gider ────────────────────────────────────── */}
      <div className="gs-group">
        <GroupHead title="Gider Ödeme Dökümleri" desc="Bugün ödemesi gerçekleşen giderler ve kategori analizi" />

        <Accordion badge="05" title="Gider Ödeme Hareketleri" count={detay.gider_hareketleri.length} defaultOpen={detay.gider_hareketleri.length > 0} forceOpen={expandAll}>
          <SimpleTable
            headers={["Saat", "Gider Kodu", "Kategori", "Tedarikçi / Cari", "Ödeme Yöntemi", "Mali Hesap", "Açıklama", "Onaylayan", "Tutar", "İşlemi Yapan"]}
            rows={detay.gider_hareketleri.map((r) => [
              r.saat, r.gider_kodu, r.kategori, r.cari ?? "—", r.odeme_turu ?? "—",
              r.kasa ?? "—", r.aciklama, r.onaylayan ?? "—", r.tutar, r.personel,
            ])}
            moneyCols={[8]}
          />
        </Accordion>

        <Accordion badge="06" title="Kategori Bazlı Giderler" count={detay.kategori_giderler.filter((r) => !r.is_total).length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Gider Kategorisi", "Toplam Tutar"]}
            rows={detay.kategori_giderler.filter((r) => !r.is_total).map((r) => [r.kategori, r.tutar])}
            moneyCols={[1]}
          />
        </Accordion>
      </div>

      {/* ── Grup: Kasa, Banka ve POS ──────────────────────── */}
      <div className="gs-group">
        <GroupHead title="Nakit Kasa, Banka ve POS Mutabakatı" desc="Fiziksel kasa kalemleri, banka hareketleri ve POS çekimleri" />

        {detay.gunluk_finans_ozeti && (
          <Accordion badge="07" title="Günlük Finansal Bilanço Özeti" defaultOpen forceOpen={expandAll}>
            <SimpleTable
              headers={["Finansal Kalem", "Tutar"]}
              rows={[
                ["Bugün Düzenlenen Sözleşme Tutarı (Net)", detay.gunluk_finans_ozeti.toplam_sozlesme_tutari],
                ["Uygulanan Sözleşme İskontosu", detay.gunluk_finans_ozeti.gunluk_iskonto],
                ["Sözleşme Tahsilatı (Öğrenci)", detay.gunluk_finans_ozeti.gunluk_tahsilat],
                ["Diğer Gelir Tahsilatı", detay.gunluk_finans_ozeti.gunluk_gelir],
                ...(bagimsizCari > 0 ? [["Bağımsız Cari Tahsilatı", bagimsizCari] as [string, number]] : []),
                ["Gider Ödemeleri", detay.gunluk_finans_ozeti.gunluk_gider],
                ["Öğrenci İade Ödemeleri", detay.gunluk_finans_ozeti.gunluk_iade],
                ["Bugün Vadeli Bekleyen Tahsilatlar", detay.gunluk_finans_ozeti.bekleyen_tahsilatlar],
                ["Gün Sonu Net Finansal Sonuç (Giren − Çıkan)", detay.gunluk_finans_ozeti.net_gunluk_finansal_sonuc],
              ]}
              moneyCols={[1]}
            />
          </Accordion>
        )}

        <Accordion badge="08" title="Fiziksel Kasa Mutabakat Tablosu" forceOpen={expandAll}>
          <SimpleTable
            headers={["Kasa Kalemi", "Tutar"]}
            rows={[
              ["Güne Devreden Açılış Kasası", kasa.acilis_kasa],
              ["Nakit Sözleşme Tahsilatları (+)", kasa.nakit_tahsilatlar ?? 0],
              ["Nakit Diğer Gelir Tahsilatları (+)", kasa.nakit_gelirler ?? 0],
              ["Nakit Gider Ödemeleri (−)", kasa.nakit_giderler ?? 0],
              ["Nakit Öğrenci İadeleri (−)", kasa.nakit_iadeler ?? 0],
              ["Manuel Kasa Girişi (+)", kasa.kasaya_para_girisi ?? 0],
              ["Manuel Kasa Çıkışı (−)", kasa.kasadan_para_cikisi ?? 0],
              ["Kasadan Bankaya Nakit Yatırılan (−)", kasa.bankaya_aktarim ?? 0],
              ["Bankadan Kasaya Nakit Çekilen (+)", kasa.bankadan_kasaya_aktarim ?? 0],
              ["Kasada Beklenen Gün Sonu Bakiyesi", kasa.beklenen_kasa],
              ["Fiziksel Sayılan Kasa Tutarı", kasa.sayilan_kasa ?? "Sayım Girilmedi"],
              ["Kasa Sayım Farkı", kasa.sayim_yapildi ? kasa.kasa_farki : "—"],
            ]}
            moneyCols={[1]}
          />
          {kasa.kasa_farki !== 0 && kasa.sayim_yapildi && (
            <p style={{ fontSize: 13, fontWeight: 700, color: "#dc2626", marginTop: 10 }}>
              ⚠ Fiziksel kasa sayım farkı: {fmtSignedTL(kasa.kasa_farki)}
            </p>
          )}
          {kasa.not && <p style={{ fontSize: 11.5, color: "#64748b", marginTop: 8, fontStyle: "italic" }}>{kasa.not}</p>}
        </Accordion>

        {detay.kasa_hareketleri && (
          <Accordion badge="09" title="Kasa Bakiye Hareketleri" count={detay.kasa_hareketleri.length} forceOpen={expandAll}>
            <SimpleTable
              headers={["Saat", "Kasa Hesabı", "Yön", "İşlem Kaynağı", "Tutar", "Açıklama", "İşlemi Yapan"]}
              rows={detay.kasa_hareketleri.map((r) => [r.saat, r.kasa, r.yon, r.kaynak, r.tutar, r.aciklama, r.personel])}
              moneyCols={[4]}
              yonCols={[2]}
            />
          </Accordion>
        )}

        {banka && (
          <Accordion badge="10" title="Banka Hesap Hareketleri" count={banka.detay.length} forceOpen={expandAll}>
            <SimpleTable
              headers={["Saat", "Banka Hesabı", "Yön", "Kaynak", "Tutar", "Açıklama"]}
              rows={banka.detay.map((r) => [r.saat, r.banka, r.yon, r.tur, r.tutar, r.aciklama])}
              moneyCols={[4]}
              yonCols={[2]}
            />
          </Accordion>
        )}

        {detay.pos_hareketleri && (
          <Accordion badge="11" title="POS Cihazı / Kart Tahsilatları" count={detay.pos_hareketleri.length} forceOpen={expandAll}>
            <SimpleTable
              headers={["POS / Sanal POS Hesabı", "Banka", "Kanal", "Toplam Tutar", "İşlem Sayısı"]}
              rows={detay.pos_hareketleri.map((r) => [r.pos_cihazi, r.banka, r.kart_turu, r.tutar, r.islem_sayisi])}
              moneyCols={[3]}
            />
          </Accordion>
        )}
      </div>

      {/* ── Grup: Cari ve Öğrenci Hareketleri ─────────────── */}
      <div className="gs-group">
        <GroupHead title="Cari Hesap ve Öğrenci Hareketleri" desc="Tedarikçi/müşteri cari bakiyeleri ve öğrenci kayıt değişimleri" />

        <Accordion badge="12" title="Bugün Hareket Gören Cari Hesaplar" count={detay.cari_hareketleri.length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Cari Ünvanı", "Günlük Borç", "Günlük Alacak", "Net Bakiye (Borç − Alacak)"]}
            rows={detay.cari_hareketleri.map((r) => [r.cari, r.borc, r.alacak, r.bakiye])}
            moneyCols={[1, 2, 3]}
          />
        </Accordion>

        {detay.ogrenci_hareketleri && (
          <Accordion badge="13" title="Günlük Öğrenci ve Sözleşme Hareketleri" forceOpen={expandAll}>
            <p style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", marginBottom: 6 }}>Yeni Ön Kayıt ({detay.ogrenci_hareketleri.yeni_on_kayit.length})</p>
            <SimpleTable headers={["Öğrenci", "Tarih"]} rows={detay.ogrenci_hareketleri.yeni_on_kayit.map((r) => [r.ogrenci, r.tarih])} />
            <p style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", margin: "14px 0 6px" }}>Yeni Kesin Kayıt ({detay.ogrenci_hareketleri.yeni_kesin_kayit.length})</p>
            <SimpleTable headers={["Öğrenci", "Giriş Türü", "Tarih"]} rows={detay.ogrenci_hareketleri.yeni_kesin_kayit.map((r) => [r.ogrenci, r.giris_turu ?? "—", r.tarih])} />
            <p style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", margin: "14px 0 6px" }}>Kayıt İptalleri ({detay.ogrenci_hareketleri.kayit_iptalleri.length})</p>
            <SimpleTable headers={["Öğrenci", "Açıklama"]} rows={detay.ogrenci_hareketleri.kayit_iptalleri.map((r) => [r.ogrenci, r.aciklama])} />
            <p style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", margin: "14px 0 6px" }}>Nakil İşlemleri ({detay.ogrenci_hareketleri.nakil_islemleri.length})</p>
            <SimpleTable headers={["Öğrenci", "Açıklama"]} rows={detay.ogrenci_hareketleri.nakil_islemleri.map((r) => [r.ogrenci, r.aciklama])} />
            <p style={{ fontSize: 11.5, fontWeight: 700, color: "#475569", margin: "14px 0 6px" }}>Sözleşme Feshi / Ayrılan ({detay.ogrenci_hareketleri.ayrilan_ogrenciler.length})</p>
            <SimpleTable headers={["Öğrenci", "Açıklama"]} rows={detay.ogrenci_hareketleri.ayrilan_ogrenciler.map((r) => [r.ogrenci, r.aciklama])} />
          </Accordion>
        )}
      </div>

      {/* ── Grup: İstisnalar (iptal / iade) ───────────────── */}
      <div className="gs-group">
        <GroupHead title="İptal ve İade İşlemleri" desc="Denetim gerektiren iptal kayıtları ve öğrenci geri ödemeleri" />

        <Accordion badge="14" title="İptal Edilen İşlemler" count={detay.iptal_islemleri.length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Saat", "İşlem / Belge No", "İşlem Türü", "Tutar", "Durum", "İptal Nedeni", "İşlemi Yapan"]}
            rows={detay.iptal_islemleri.map((r) => [
              r.saat, r.islem_no, r.islem_turu ?? r.tur, r.eski_tutar ?? r.tutar ?? "—",
              r.yeni_durum ?? "İptal", r.sebep, r.kullanici,
            ])}
            moneyCols={[3]}
          />
        </Accordion>

        <Accordion badge="15" title="Öğrenci İade İşlemleri" count={detay.iade_islemleri.length} forceOpen={expandAll}>
          <SimpleTable
            headers={["Saat", "Öğrenci", "İade Açıklaması", "İade Tutarı", "Tarih", "İşlemi Yapan"]}
            rows={detay.iade_islemleri.map((r) => [
              r.saat, r.ogrenci, r.iade_nedeni ?? r.aciklama, r.tutar,
              r.iade_tarihi ?? "—", r.kullanici ?? r.onaylayan ?? "—",
            ])}
            moneyCols={[3]}
          />
        </Accordion>
      </div>

      {/* ── Grup: Personel ─────────────────────────────────── */}
      <div className="gs-group">
        <GroupHead title="Personel Performansı ve Kullanıcı Dökümü" desc="İşlemi kaydeden personel bazında günlük işlem özeti" />

        {detay.personel_performans && (
          <Accordion badge="16" title="Personel Performans Özeti" count={detay.personel_performans.length} forceOpen={expandAll}>
            <SimpleTable
              headers={["Personel", "Sözleşme Tahsilat Adedi", "Sözleşme Tahsilat Tutarı", "Gelir İşlemi", "Gider İşlemi", "İade", "İptal", "Toplam İşlem"]}
              rows={detay.personel_performans.map((r) => [
                r.personel, r.tahsilat_sayisi, r.tahsilat_tutari, r.gelir_sayisi,
                r.gider_sayisi, r.iade_sayisi, r.iptal_sayisi, r.toplam_islem,
              ])}
              moneyCols={[2]}
            />
          </Accordion>
        )}

        <Accordion badge="17" title="Kullanıcı Bazlı İşlem Detayı" count={detay.kullanici_islem_detayi.length} forceOpen={expandAll}>
          {detay.kullanici_islem_detayi.length === 0 ? (
            <p className="gs-table-empty">Seçilen gün için kullanıcı bazlı işlem kaydı bulunmamaktadır.</p>
          ) : (
            detay.kullanici_islem_detayi.map((block) => (
              <div key={block.personel} style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 12.5, fontWeight: 800, color: "#1F3C88", marginBottom: 6 }}>
                  {block.personel} — {block.adet} işlem
                  {block.giren_toplam !== undefined || block.cikan_toplam !== undefined
                    ? ` · Giren: ${fmtTL(block.giren_toplam ?? 0)} · Çıkan: ${fmtTL(block.cikan_toplam ?? 0)}`
                    : ` · İşlem Hacmi: ${fmtTL(block.toplam)}`}
                </p>
                <SimpleTable
                  headers={["Saat", "İşlem Türü", "Açıklama / Belge", "Tutar"]}
                  rows={block.islemler.map((i) => [i.saat, i.tur, i.aciklama, i.tutar])}
                  moneyCols={[3]}
                />
              </div>
            ))
          )}
        </Accordion>
      </div>

      {/* ── Rapor Kimlik Bilgileri & Notlar ────────────────── */}
      <div className="gs-panel">
        <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Rapor Kimlik Bilgileri ve Gün Sonu Notları</h3></div>
        <div className="gs-panel__body">
          {detay.notlar && (
            <div className="gs-alert gs-alert--uyari" style={{ marginBottom: 12 }}>
              <strong>Gün Sonu Notu:</strong>&nbsp;{detay.notlar}
            </div>
          )}
          <SimpleTable
            headers={["Bilgi Alanı", "Değer"]}
            rows={[
              ["Kurum", detay.kapak.kurum_ad || "—"],
              ["Şube Kapsamı", detay.sistem.sube],
              ["Rapor İş Günü", detay.sistem.tarih],
              ["Raporu Hazırlayan", detay.sistem.raporu_olusturan],
              ["Oluşturulma Tarihi ve Saati", detay.sistem.olusturulma_tarihi],
            ]}
          />
        </div>
      </div>
    </div>
  );
}
