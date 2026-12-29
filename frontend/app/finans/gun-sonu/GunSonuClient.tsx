"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { useKurum } from "@/lib/contexts/KurumContext";
import ExportDropdown, { type ExportFormat } from "@/components/finans/ExportDropdown";
import GunSonuWhatsappModal from "@/components/finans/GunSonuWhatsappModal";
import GunSonuDetayView from "./GunSonuDetayView";
import GGProvider from "../gelir-gider-v2/GGProvider";
import { gunSonuService } from "../services/para-hareketi-api";
import type { GunSonuDetayRapor, GunSonuOzet, GunSonuOzetRapor } from "../types/para-hareketi-types";
import { fmtTL } from "@/components/finans/FinansFilterBar";
import { todayIsoLocal } from "@/lib/date-utils";
import "./gun-sonu.css";

function todayIso() { return todayIsoLocal(); }

function yesterdayIso() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

type ViewTab = "rapor" | "detay" | "canli";

const VIEW_TABS: { value: ViewTab; label: string }[] = [
  { value: "rapor", label: "Özet Rapor" },
  { value: "detay", label: "Detay Rapor" },
  { value: "canli", label: "Canlı Özet" },
];

function GunSonuInner({ embedded = false }: { embedded?: boolean }) {
  const { activeKurum, activeSube } = useKurum();

  const [gun, setGun] = useState(todayIso());
  const [notlar, setNotlar] = useState("");
  const notlarRef = useRef(notlar);
  notlarRef.current = notlar;
  const [viewTab, setViewTab] = useState<ViewTab>("rapor");
  const [ozet, setOzet] = useState<GunSonuOzet | null>(null);
  const [detay, setDetay] = useState<GunSonuDetayRapor | null>(null);
  const [loading, setLoading] = useState(true);
  const [detayLoading, setDetayLoading] = useState(false);
  const [detayError, setDetayError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [whatsappOpen, setWhatsappOpen] = useState(false);
  const [whatsappAuto, setWhatsappAuto] = useState<{
    enabled: boolean;
    sendTime: string;
    reportKinds: "ozet" | "detay" | "ikisi";
  }>({
    enabled: false,
    sendTime: "18:00",
    reportKinds: "ozet",
  });

  const load = useCallback(async () => {
    if (!activeKurum?.id) { setLoading(false); return; }
    setLoading(true);
    setError(null);
    try {
      const data = await gunSonuService.ozetRapor({
        kurum_id: activeKurum.id,
        gun,
        sube_id: activeSube?.id,
        notlar: notlarRef.current,
      });
      setOzet(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gün sonu özeti yüklenemedi");
    } finally {
      setLoading(false);
    }
  }, [activeKurum?.id, activeSube?.id, gun]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => { setDetay(null); setDetayError(null); }, [gun, activeSube?.id]);

  const loadDetay = useCallback(async () => {
    if (!activeKurum?.id) return;
    setDetayLoading(true);
    setDetayError(null);
    try {
      const data = await gunSonuService.detayRapor({
        kurum_id: activeKurum.id,
        gun,
        sube_id: activeSube?.id,
        notlar: notlarRef.current,
      });
      if (!data?.detay_rapor) throw new Error("Detay rapor verisi alınamadı");
      setDetay(data.detay_rapor);
    } catch (e) {
      setDetay(null);
      setDetayError(e instanceof Error ? e.message : "Detay rapor yüklenemedi");
    } finally {
      setDetayLoading(false);
    }
  }, [activeKurum?.id, activeSube?.id, gun]);

  useEffect(() => { if (viewTab === "detay") loadDetay(); }, [viewTab, loadDetay]);

  useEffect(() => {
    if (!activeKurum?.id) return;
    let cancelled = false;
    gunSonuService.whatsappPreview({ kurum_id: activeKurum.id }).then((res) => {
      if (cancelled) return;
      setWhatsappAuto({
        enabled: Boolean(res.auto_enabled),
        sendTime: res.send_time || "18:00",
        reportKinds: res.report_kinds || "ozet",
      });
    }).catch(() => {
      if (!cancelled) {
        setWhatsappAuto({ enabled: false, sendTime: "18:00", reportKinds: "ozet" });
      }
    });
    return () => { cancelled = true; };
  }, [activeKurum?.id, activeSube?.id]);

  const rapor = ozet?.ozet_rapor;

  const buildExportPath = useCallback(
    (format: ExportFormat, orientation: "portrait" | "landscape") =>
      gunSonuService.exportPath({
        kurum_id: activeKurum!.id,
        gun,
        sube_id: activeSube?.id,
        notlar,
        format,
        orientation,
        rapor: viewTab === "detay" ? "detay" : "ozet",
      }),
    [activeKurum, activeSube?.id, gun, notlar, viewTab],
  );

  const filenamePrefix = useMemo(
    () => (viewTab === "detay" ? `gun-sonu-detay-${gun}` : `gun-sonu-ozet-${gun}`),
    [gun, viewTab],
  );

  const isToday = gun === todayIso();
  const isYesterday = gun === yesterdayIso();
  const currentRapor: "ozet" | "detay" = viewTab === "detay" ? "detay" : "ozet";
  const autoBlocksThis =
    whatsappAuto.enabled &&
    (whatsappAuto.reportKinds === "ikisi" || whatsappAuto.reportKinds === currentRapor);
  const showWhatsapp = viewTab === "rapor" || viewTab === "detay";

  if (!activeKurum) {
    return (
      <div className="gs-state">
        <p>Gün sonu özetini görmek için üst menüden bir kurum seçin.</p>
      </div>
    );
  }

  return (
    <div className="gs-page">
      {!embedded && (
        <div className="gs-head">
          <h1>Gün Sonu Finans Raporu</h1>
          <p>Seçilen günün tahsilat, gider ve nakit hareketlerini tek bakışta görün; özet halinde inceleyin veya detaylı dökün.</p>
        </div>
      )}

      <div className="gs-toolbar">
        <div className="gs-toolbar__group">
          <span className="gs-toolbar__label">Tarih</span>
          <input
            type="date"
            value={gun}
            max={todayIso()}
            onChange={(e) => e.target.value && setGun(e.target.value)}
          />
          <button type="button" className={`gs-btn ${isYesterday ? "gs-btn--active" : ""}`} onClick={() => setGun(yesterdayIso())}>
            Dün
          </button>
          <button type="button" className={`gs-btn ${isToday ? "gs-btn--active" : ""}`} onClick={() => setGun(todayIso())}>
            Bugün
          </button>
          {activeSube?.ad && <span className="gs-chip">🏢 {activeSube.ad}</span>}
        </div>
        <div className="gs-toolbar__group">
          <ExportDropdown
            buildPath={buildExportPath}
            filenamePrefix={filenamePrefix}
            disabled={loading || (viewTab === "detay" ? detayLoading || !detay : !ozet)}
            label={viewTab === "detay" ? "Detay Rapor İndir" : "Rapor İndir"}
          />
          {showWhatsapp && (
          <button
            type="button"
            className="gs-btn gs-btn--whatsapp"
            disabled={
              loading
              || (viewTab === "detay" ? detayLoading || !detay : !ozet)
              || autoBlocksThis
            }
            title={
              autoBlocksThis
                ? `Bu rapor otomatik gidiyor (${whatsappAuto.sendTime}). Bildirim Şablonları’ndan kapatabilirsiniz.`
                : viewTab === "detay"
                  ? "Seçili yetkililere gün sonu detay PDF’i gönder"
                  : "Seçili yetkililere gün sonu PDF’i gönder"
            }
            onClick={() => {
              if (autoBlocksThis) return;
              setWhatsappOpen(true);
            }}
          >
            {autoBlocksThis
              ? `💬 Otomatik ${whatsappAuto.sendTime}`
              : "💬 WhatsApp Gönder"}
          </button>
          )}
        </div>
      </div>

      <div className="gs-tabs">
        {VIEW_TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            className={viewTab === t.value ? "active" : ""}
            onClick={() => setViewTab(t.value)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <PageLoadingCard label="Gün sonu raporu yükleniyor…" />
      ) : error ? (
        <div className="gs-state">
          <p className="gs-state__error">{error}</p>
          <button type="button" className="gs-btn gs-btn--danger" onClick={load}>Tekrar Dene</button>
        </div>
      ) : ozet && viewTab === "rapor" ? (
        rapor ? (
          <OzetRaporView rapor={rapor} notlar={notlar} onNotlarChange={setNotlar} onNotlarBlur={load} />
        ) : (
          <div className="gs-state"><p>Rapor verisi alınamadı. Lütfen tekrar deneyin.</p></div>
        )
      ) : viewTab === "detay" ? (
        detayLoading ? (
          <PageLoadingCard label="Detay rapor yükleniyor…" />
        ) : detay ? (
          <GunSonuDetayView detay={detay} />
        ) : (
          <div className="gs-state">
            <p className="gs-state__error">{detayError || "Detay rapor yüklenemedi."}</p>
            <button type="button" className="gs-btn gs-btn--danger" onClick={loadDetay}>Tekrar Dene</button>
          </div>
        )
      ) : ozet ? (
        <CanliOzetView ozet={ozet} />
      ) : null}

      {whatsappOpen && activeKurum && (
        <GunSonuWhatsappModal
          kurumId={activeKurum.id}
          gun={gun}
          notlar={notlar}
          raporTipi={currentRapor}
          meta={rapor?.meta}
          gunlukOzet={rapor?.gunluk_ozet}
          onClose={() => setWhatsappOpen(false)}
        />
      )}
    </div>
  );
}

/* ─── Özet Rapor ─────────────────────────────────────────────── */

function OzetRaporView({
  rapor, notlar, onNotlarChange, onNotlarBlur,
}: {
  rapor: GunSonuOzetRapor;
  notlar: string;
  onNotlarChange: (v: string) => void;
  onNotlarBlur: () => void;
}) {
  const { meta, gunluk_ozet, tahsilat_dagilimi, islem_sayilari, kullanici_ozeti } = rapor;

  const sozlesmeTahsilat = gunluk_ozet.toplam_tahsilat ?? 0;
  const digerGelir = gunluk_ozet.toplam_gelir ?? 0;
  const toplamAlinan = gunluk_ozet.toplam_alinan ?? (sozlesmeTahsilat + digerGelir);
  const toplamCikan = (gunluk_ozet.toplam_gider ?? 0) + (gunluk_ozet.toplam_iade ?? 0);
  const netSonuc = gunluk_ozet.net_gunluk_finansal_sonuc ?? (toplamAlinan - toplamCikan);
  // `tahsilat_dagilimi` son satırda zaten bir "Toplam" satırı içerir (tip === "toplam").
  const dagilimSatirlari = tahsilat_dagilimi.filter((r) => r.tip !== "toplam");
  const dagilimToplamSatiri = tahsilat_dagilimi.find((r) => r.tip === "toplam");
  const dagilimToplam = dagilimToplamSatiri?.tutar ?? dagilimSatirlari.reduce((s, r) => s + (r.tutar || 0), 0);
  const dagilimPaydasi = dagilimToplam || 1;

  return (
    <div className="gs-page">
      <div className="gs-meta">
        <div className="gs-meta__item"><span className="gs-meta__label">Kurum</span><span className="gs-meta__value">{meta.kurum_ad || meta.marka}</span></div>
        <div className="gs-meta__item"><span className="gs-meta__label">Şube Kapsamı</span><span className="gs-meta__value">{meta.sube}</span></div>
        <div className="gs-meta__item"><span className="gs-meta__label">İş Günü</span><span className="gs-meta__value">{meta.tarih}</span></div>
        <div className="gs-meta__item"><span className="gs-meta__label">Raporu Hazırlayan</span><span className="gs-meta__value">{meta.hazirlayan}</span></div>
        <div className="gs-meta__item"><span className="gs-meta__label">Oluşturulma</span><span className="gs-meta__value">{meta.olusturulma}</span></div>
      </div>

      <div className="gs-hero-grid">
        <div className="gs-hero gs-hero--in">
          <span className="gs-hero__label">1 · Toplam Giren (Tüm Kanallar)</span>
          <span className="gs-hero__value">{fmtTL(toplamAlinan)}</span>
          <span className="gs-hero__hint">Sözleşme: {fmtTL(sozlesmeTahsilat)} · Diğer Gelir: {fmtTL(digerGelir)}</span>
        </div>
        <div className="gs-hero gs-hero--out">
          <span className="gs-hero__label">2 · Toplam Çıkan (Gider + İade)</span>
          <span className="gs-hero__value">{fmtTL(toplamCikan)}</span>
          <span className="gs-hero__hint">Gider Ödemesi: {fmtTL(gunluk_ozet.toplam_gider)} · Öğrenci İadesi: {fmtTL(gunluk_ozet.toplam_iade)}</span>
        </div>
        <div className={`gs-hero ${netSonuc >= 0 ? "gs-hero--net" : "gs-hero--out"}`}>
          <span className="gs-hero__label">3 · Gün Sonu Net Sonuç</span>
          <span className="gs-hero__value">{fmtTL(netSonuc)}</span>
          <span className="gs-hero__hint">Tüm ödeme kanalları dahil (Giren − Çıkan)</span>
        </div>
        <div className="gs-hero gs-hero--info">
          <span className="gs-hero__label">4 · Fiziksel Kasa Değişimi (Nakit)</span>
          <span className="gs-hero__value">{fmtTL(gunluk_ozet.net_nakit_girisi)}</span>
          <span className="gs-hero__hint">Yalnızca nakit kasa giriş − çıkış farkı</span>
        </div>
      </div>

      <div className="gs-panel">
        <div className="gs-panel__head">
          <h3><span className="gs-panel__head-icon" />Tahsilat Dağılımı</h3>
          <span style={{ fontSize: 11, color: "#94a3b8" }}>Ödeme türüne göre</span>
        </div>
        <div className="gs-panel__body">
          {dagilimSatirlari.length === 0 ? (
            <p className="gs-table-empty">Bugün tahsilat kaydı yok.</p>
          ) : (
            <div className="gs-bars">
              {dagilimSatirlari.map((r) => (
                <div className="gs-bar-row" key={r.label}>
                  <div className="gs-bar-row__top">
                    <span className="gs-bar-row__label">{r.label}{r.adet != null && <span className="gs-bar-row__sub"> · {r.adet} işlem</span>}</span>
                    <span className="gs-bar-row__value">{fmtTL(r.tutar)}</span>
                  </div>
                  <div className="gs-bar-track">
                    <div className="gs-bar-fill" style={{ width: `${Math.min(100, (r.tutar / dagilimPaydasi) * 100)}%` }} />
                  </div>
                </div>
              ))}
              <div className="gs-bar-total">
                <span>Toplam</span>
                <strong>{fmtTL(dagilimToplam)}</strong>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="gs-panel">
        <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />İşlem Sayıları</h3></div>
        <div className="gs-panel__body">
          <div className="gs-stat-grid">
            <div className="gs-stat"><div className="gs-stat__label">Tahsilat</div><div className="gs-stat__value">{islem_sayilari.tahsilat}</div></div>
            <div className="gs-stat"><div className="gs-stat__label">Gelir Kaydı</div><div className="gs-stat__value">{islem_sayilari.gelir_kaydi}</div></div>
            <div className="gs-stat"><div className="gs-stat__label">Gider Kaydı</div><div className="gs-stat__value">{islem_sayilari.gider_kaydi}</div></div>
            <div className="gs-stat"><div className="gs-stat__label">İade</div><div className="gs-stat__value">{islem_sayilari.iade}</div></div>
            <div className="gs-stat"><div className="gs-stat__label">İptal</div><div className="gs-stat__value">{islem_sayilari.iptal}</div></div>
          </div>
        </div>
      </div>

      <div className="gs-panel">
        <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Kullanıcı Bazlı İşlem Özeti</h3></div>
        <div className="gs-panel__body" style={{ padding: kullanici_ozeti.length === 0 ? 16 : 0 }}>
          {kullanici_ozeti.length === 0 ? (
            <p className="gs-table-empty">Bugün personel bazlı işlem yok.</p>
          ) : (
            <div className="gs-table-wrap">
              <table className="gs-table">
                <thead>
                  <tr>
                    <th>Personel</th>
                    <th className="gs-num">Tahsilat</th>
                    <th className="gs-num">Gelir</th>
                    <th className="gs-num">Gider</th>
                  </tr>
                </thead>
                <tbody>
                  {kullanici_ozeti.map((k) => (
                    <tr key={k.personel}>
                      <td>{k.personel}</td>
                      <td className="gs-num">{fmtTL(k.tahsilat)}</td>
                      <td className="gs-num">{fmtTL(k.gelir)}</td>
                      <td className="gs-num">{fmtTL(k.gider)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="gs-panel">
        <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Notlar</h3></div>
        <div className="gs-panel__body gs-notes">
          <textarea
            value={notlar}
            onChange={(e) => onNotlarChange(e.target.value)}
            onBlur={onNotlarBlur}
            placeholder="Gün sonu notlarınızı buraya yazın…"
          />
          <p className="gs-notes__hint">Notlar, PDF/Excel çıktısına ve WhatsApp gönderimine dahil edilir.</p>
        </div>
      </div>
    </div>
  );
}

/* ─── Canlı Özet ─────────────────────────────────────────────── */

function CanliOzetView({ ozet }: { ozet: GunSonuOzet }) {
  return (
    <div className="gs-page">
      <div className="gs-hero-grid">
        <div className="gs-hero gs-hero--in">
          <span className="gs-hero__label">Toplam Tahsilat</span>
          <span className="gs-hero__value">{fmtTL(ozet.tahsilatlar.toplam)}</span>
          <span className="gs-hero__hint">{ozet.tahsilatlar.adet} işlem</span>
        </div>
        <div className="gs-hero gs-hero--out">
          <span className="gs-hero__label">Toplam Ödeme</span>
          <span className="gs-hero__value">{fmtTL(ozet.odemeler.toplam)}</span>
          <span className="gs-hero__hint">{ozet.odemeler.adet} işlem</span>
        </div>
        <div className="gs-hero gs-hero--info">
          <span className="gs-hero__label">İade</span>
          <span className="gs-hero__value">{fmtTL(ozet.iade_toplam)}</span>
        </div>
        <div className={`gs-hero ${ozet.net >= 0 ? "gs-hero--in" : "gs-hero--out"}`}>
          <span className="gs-hero__label">Net</span>
          <span className="gs-hero__value">{fmtTL(ozet.net)}</span>
        </div>
      </div>

      <div className="gs-chart-grid">
        <div className="gs-panel">
          <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Tahsilatlar</h3></div>
          <div className="gs-panel__body">
            {ozet.tahsilatlar.kirilim.length === 0 ? (
              <p className="gs-table-empty">Bugün tahsilat yok.</p>
            ) : (
              <div className="gs-bars">
                {ozet.tahsilatlar.kirilim.map((k) => (
                  <div className="gs-bar-row" key={k.tip}>
                    <div className="gs-bar-row__top">
                      <span className="gs-bar-row__label">{k.label} <span className="gs-bar-row__sub">· {k.adet} işlem</span></span>
                      <span className="gs-bar-row__value">{fmtTL(k.toplam)}</span>
                    </div>
                  </div>
                ))}
                <div className="gs-bar-total"><span>Toplam</span><strong>{fmtTL(ozet.tahsilatlar.toplam)}</strong></div>
              </div>
            )}
          </div>
        </div>
        <div className="gs-panel">
          <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Ödemeler</h3></div>
          <div className="gs-panel__body">
            {ozet.odemeler.kirilim.length === 0 ? (
              <p className="gs-table-empty">Bugün ödeme yok.</p>
            ) : (
              <div className="gs-bars">
                {ozet.odemeler.kirilim.map((k) => (
                  <div className="gs-bar-row" key={k.tip}>
                    <div className="gs-bar-row__top">
                      <span className="gs-bar-row__label">{k.label} <span className="gs-bar-row__sub">· {k.adet} işlem</span></span>
                      <span className="gs-bar-row__value">{fmtTL(k.toplam)}</span>
                    </div>
                  </div>
                ))}
                <div className="gs-bar-total"><span>Toplam</span><strong>{fmtTL(ozet.odemeler.toplam)}</strong></div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="gs-stat-grid">
        <div className="gs-stat"><div className="gs-stat__label">Kasada Beklenen</div><div className="gs-stat__value">{fmtTL(ozet.kasada_beklenen)}</div></div>
        <div className="gs-stat"><div className="gs-stat__label">Banka Bakiye</div><div className="gs-stat__value">{fmtTL(ozet.banka_bakiye)}</div></div>
        <div className="gs-stat"><div className="gs-stat__label">Kart Bekleyen (POS)</div><div className="gs-stat__value">{fmtTL(ozet.kart_bekleyen)}</div></div>
      </div>

      <div className="gs-panel">
        <div className="gs-panel__head"><h3><span className="gs-panel__head-icon" />Hesap Bakiyeleri (Anlık)</h3></div>
        <div className="gs-panel__body" style={{ padding: ozet.hesap_bakiyeleri.length === 0 ? 16 : 0 }}>
          {ozet.hesap_bakiyeleri.length === 0 ? (
            <p className="gs-table-empty">Tanımlı mali hesap yok.</p>
          ) : (
            <div className="gs-table-wrap">
              <table className="gs-table">
                <thead>
                  <tr><th>Hesap</th><th>Tip</th><th>Şube</th><th className="gs-num">Bakiye</th></tr>
                </thead>
                <tbody>
                  {ozet.hesap_bakiyeleri.map((h) => (
                    <tr key={h.id}>
                      <td style={{ fontWeight: 700, color: "#0f172a" }}>{h.ad}</td>
                      <td>{h.tip_label || "—"}</td>
                      <td>{h.sube_ad || "—"}</td>
                      <td className="gs-num" style={{ fontWeight: 700 }}>{fmtTL(h.bakiye)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function GunSonuClient({ embedded = false }: { embedded?: boolean }) {
  return (
    <GGProvider>
      <GunSonuInner embedded={embedded} />
    </GGProvider>
  );
}
