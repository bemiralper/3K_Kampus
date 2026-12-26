"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  List,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Users,
  X,
  XCircle,
} from "lucide-react";

import { CommConfirmDialog, type CommConfirmState } from "@/components/communication/CommDialog";
import {
  type CampaignDelivery,
  type CampaignItem,
  cancelCampaign,
  campaignStatsLive,
  describeAudienceSummary,
  downloadCampaignDeliveriesExport,
  fetchCampaign,
  fetchCampaignDeliveries,
  processCampaignQueue,
  retryFailedCampaign,
} from "@/lib/communication-api";
import { formatPhone } from "@/lib/phone-format";

import {
  buildErrorHint,
  campaignStatusMeta,
  computeSegments,
  contactRoleLabel,
  formatDateTimeExact,
  formatDateTimeShort,
  lineMeta,
  messageStatusMeta,
} from "./history-utils";

const DELIVERY_PAGE = 40;

const DELIVERY_FILTERS: Array<{ key: string; label: string }> = [
  { key: "", label: "Tümü" },
  { key: "FAILED", label: "Başarısız" },
  { key: "PENDING,SENDING", label: "Bekliyor" },
  { key: "SENT", label: "Gönderildi" },
  { key: "DELIVERED", label: "İletildi" },
  { key: "READ", label: "Okundu" },
  { key: "CANCELLED", label: "İptal" },
];

type TabKey = "overview" | "recipients" | "technical";

interface Props {
  campaignId: string;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onChanged: (c: CampaignItem) => void;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}

export default function CampaignInspector({
  campaignId,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onClose,
  onChanged,
  onToast,
}: Props) {
  const [mounted, setMounted] = useState(false);
  const [tab, setTab] = useState<TabKey>("overview");
  const [campaign, setCampaign] = useState<CampaignItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<CommConfirmState | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Alıcılar state
  const [deliveries, setDeliveries] = useState<CampaignDelivery[]>([]);
  const [dTotal, setDTotal] = useState(0);
  const [dOffset, setDOffset] = useState(0);
  const [dStatus, setDStatus] = useState("");
  const [dQ, setDQ] = useState("");
  const [dDebounced, setDDebounced] = useState("");
  const [dArchived, setDArchived] = useState(false);
  const [dLoading, setDLoading] = useState(false);
  const [dError, setDError] = useState<string | null>(null);
  const [groupMode, setGroupMode] = useState<"grouped" | "flat">("grouped");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedErrIds, setExpandedErrIds] = useState<Set<string>>(new Set());
  const [expandedTlIds, setExpandedTlIds] = useState<Set<string>>(new Set());
  const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const detailSeq = useRef(0);
  const deliverySeq = useRef(0);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => {
    setMounted(true);
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  // Açılışta odak kapatma düğmesine gider; gövde kaydırmasını kilitle
  useEffect(() => {
    closeBtnRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Klavye kısayolları: Esc kapat, ok tuşlarıyla önceki/sonraki kampanya
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (confirm) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (!typing && e.key === "[" && canPrev) {
        e.preventDefault();
        onPrev();
      } else if (!typing && e.key === "]" && canNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm, canPrev, canNext, onClose, onPrev, onNext]);

  // Kampanya değişince alt durumları sıfırla
  useEffect(() => {
    setSelectedIds(new Set());
    setExpandedErrIds(new Set());
    setExpandedTlIds(new Set());
    setDOffset(0);
    setDQ("");
    setDDebounced("");
    setDStatus("");
  }, [campaignId]);

  useEffect(() => {
    const id = window.setTimeout(() => setDDebounced(dQ.trim()), 280);
    return () => window.clearTimeout(id);
  }, [dQ]);

  const loadCampaign = useCallback(async () => {
    const mySeq = ++detailSeq.current;
    try {
      const fresh = await fetchCampaign(campaignId);
      if (mySeq !== detailSeq.current) return;
      setCampaign(fresh);
      onChanged(fresh);
      setError(null);
    } catch (err) {
      if (mySeq !== detailSeq.current) return;
      setError(err instanceof Error ? err.message : "Gönderim detayı yüklenemedi.");
    }
  }, [campaignId, onChanged]);

  useEffect(() => {
    setCampaign(null);
    setError(null);
    void loadCampaign();
  }, [loadCampaign]);

  const statsLive = campaignStatsLive(campaign);
  useEffect(() => {
    if (!statsLive) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadCampaign();
    }, 3500);
    return () => window.clearInterval(id);
  }, [statsLive, loadCampaign]);

  useEffect(() => {
    setDOffset(0);
    setSelectedIds(new Set());
  }, [dStatus, dDebounced]);

  const loadDeliveries = useCallback(async () => {
    const mySeq = ++deliverySeq.current;
    setDLoading(true);
    setDError(null);
    try {
      const res = await fetchCampaignDeliveries(campaignId, {
        limit: DELIVERY_PAGE,
        offset: dOffset,
        status: dStatus || undefined,
        q: dDebounced || undefined,
      });
      if (mySeq !== deliverySeq.current) return;
      setDeliveries(res.deliveries);
      setDTotal(res.total);
      setDArchived(res.archived);
    } catch (err) {
      if (mySeq !== deliverySeq.current) return;
      setDeliveries([]);
      setDError(err instanceof Error ? err.message : "Alıcı listesi yüklenemedi.");
    } finally {
      if (mySeq === deliverySeq.current) setDLoading(false);
    }
  }, [campaignId, dOffset, dStatus, dDebounced]);

  // Alıcıları sekme açıldığında (veya sayaçlar değiştiğinde) yükle
  useEffect(() => {
    if (tab !== "recipients") return;
    void loadDeliveries();
  }, [
    tab,
    loadDeliveries,
    campaign?.sent_count,
    campaign?.delivered_count,
    campaign?.failed_count,
    campaign?.read_count,
  ]);

  const copyText = (text: string, key: string, label: string) => {
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1600);
      onToast(`${label} kopyalandı.`, "info");
    });
  };

  const runAction = async (kind: "cancel" | "retry" | "retry-selected" | "process") => {
    if (!campaign) return;
    setBusy(kind);
    try {
      let fresh: CampaignItem;
      if (kind === "cancel") {
        fresh = await cancelCampaign(campaign.id);
      } else if (kind === "retry") {
        fresh = await retryFailedCampaign(campaign.id);
      } else if (kind === "retry-selected") {
        fresh = await retryFailedCampaign(campaign.id, Array.from(selectedIds));
      } else {
        fresh = await processCampaignQueue(campaign.id);
      }
      setCampaign(fresh);
      onChanged(fresh);
      setSelectedIds(new Set());
      if (tab === "recipients") void loadDeliveries();
      onToast(
        kind === "cancel"
          ? "Bekleyen mesajlar iptal edildi."
          : kind === "retry" || kind === "retry-selected"
            ? `${fresh.retried_count ?? 0} mesaj yeniden kuyruğa alındı.`
            : "Kuyruk işlemesi başlatıldı.",
        "success",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "İşlem tamamlanamadı.", "error");
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  const jumpToFailed = () => {
    setDStatus("FAILED");
    setDOffset(0);
    setTab("recipients");
  };

  const handleExport = async (format: "csv" | "xlsx") => {
    setExporting(format);
    try {
      await downloadCampaignDeliveriesExport(campaignId, {
        format,
        status: dStatus || undefined,
        q: dDebounced || undefined,
      });
      onToast(
        format === "xlsx" ? "Excel dosyası indirildi." : "CSV dosyası indirildi.",
        "success",
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Dışa aktarma başarısız.", "error");
    } finally {
      setExporting(null);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const retryableOnPage = useMemo(
    () =>
      deliveries.filter(
        (d) => d.status === "FAILED" && !d.id.startsWith("skip-"),
      ),
    [deliveries],
  );

  const toggleSelectAllFailed = () => {
    if (retryableOnPage.length === 0) return;
    const allPicked = retryableOnPage.every((d) => selectedIds.has(d.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPicked) {
        retryableOnPage.forEach((d) => next.delete(d.id));
      } else {
        retryableOnPage.forEach((d) => next.add(d.id));
      }
      return next;
    });
  };

  const grouped = useMemo(() => {
    const out: Array<{ key: string; title: string; rows: CampaignDelivery[] }> = [];
    const idx = new Map<string, number>();
    for (const row of deliveries) {
      const key = row.ogrenci_id ? `ogr-${row.ogrenci_id}` : `solo-${row.id}`;
      const title = row.student_name || row.contact_name || "Alıcı";
      const at = idx.get(key);
      if (at == null) {
        idx.set(key, out.length);
        out.push({ key, title, rows: [row] });
      } else {
        out[at].rows.push(row);
      }
    }
    return out;
  }, [deliveries]);

  if (!mounted) return null;

  const seg = campaign ? computeSegments(campaign) : null;
  const st = campaign ? campaignStatusMeta(campaign.status) : null;
  const line = campaign ? lineMeta(campaign.channel_config_name) : null;
  const canCancel = Boolean(
    campaign?.can_manage &&
      !["COMPLETED", "CANCELLED", "FAILED"].includes(campaign.status),
  );
  const canRetry = Boolean(
    campaign?.can_manage &&
      campaign.failed_count > 0 &&
      campaign.status !== "CANCELLED",
  );
  const canProcess = Boolean(
    campaign?.can_manage &&
      seg &&
      (seg.remaining > 0 && campaign.status !== "CANCELLED" ||
        campaign.status === "CONFIRMED"),
  );
  const dPages = Math.max(1, Math.ceil(dTotal / DELIVERY_PAGE));
  const dPage = Math.floor(dOffset / DELIVERY_PAGE) + 1;
  const ctxEntries = Object.entries(campaign?.template_context || {}).filter(
    ([, v]) => v !== undefined && v !== null && String(v).trim() !== "",
  );
  const qs = campaign?.queue_status;

  const content = (
    <div className="cdl-drawer-root" role="dialog" aria-modal="true" aria-labelledby="cdl-drawer-heading">
      <div className="cdl-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="cdl-drawer">
        {/* ── Drawer Header ── */}
        <header className="cdl-drawer-head">
          <div className="cdl-drawer-topbar">
            <div className="cdl-drawer-nav">
              <button
                type="button"
                className="cdl-btn cdl-btn-icon cdl-btn-sm"
                onClick={onPrev}
                disabled={!canPrev}
                title="Önceki gönderim ([)"
                aria-label="Önceki gönderim"
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                className="cdl-btn cdl-btn-icon cdl-btn-sm"
                onClick={onNext}
                disabled={!canNext}
                title="Sonraki gönderim (])"
                aria-label="Sonraki gönderim"
              >
                <ArrowRight size={14} />
              </button>
              {statsLive ? (
                <span className="cdl-live-pill" style={{ marginLeft: 6 }}>
                  Canlı güncelleniyor
                </span>
              ) : null}
            </div>
            <div className="cdl-drawer-nav">
              {campaign ? (
                <button
                  type="button"
                  className="cdl-btn cdl-btn-icon cdl-btn-sm"
                  onClick={() => void loadCampaign()}
                  title="Yenile"
                  aria-label="Detayı yenile"
                >
                  <RefreshCw size={14} />
                </button>
              ) : null}
              <button
                ref={closeBtnRef}
                type="button"
                className="cdl-btn cdl-btn-icon cdl-btn-sm"
                onClick={onClose}
                title="Kapat (Esc)"
                aria-label="Kapat"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {campaign ? (
            <>
              <h2 id="cdl-drawer-heading" className="cdl-drawer-title">
                {campaign.title || campaign.template_name || "Başlıksız gönderim"}
              </h2>
              <div className="cdl-drawer-meta">
                {st ? (
                  <span className={`cdl-badge tone-${st.tone}${st.live ? " is-live" : ""}`}>
                    {st.label}
                  </span>
                ) : null}
                {line ? (
                  <span className="cdl-line-chip">
                    <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                    {line.label}
                  </span>
                ) : null}
                <span>{formatDateTimeExact(campaign.created_at)}</span>
                {campaign.created_by_name ? <span>{campaign.created_by_name}</span> : null}
                {campaign.scheduled_at ? (
                  <span className="cdl-micro-tag is-sched">
                    <Clock size={11} />
                    Planlı: {formatDateTimeShort(campaign.scheduled_at)}
                  </span>
                ) : null}
              </div>

              {(canProcess || canRetry || canCancel) ? (
                <div className="cdl-drawer-actions">
                  {canProcess ? (
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      disabled={!!busy}
                      onClick={() => void runAction("process")}
                    >
                      <Play size={13} />
                      {busy === "process" ? "Başlatılıyor…" : "Kuyruğu işle"}
                    </button>
                  ) : null}
                  {canRetry ? (
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-primary cdl-btn-sm"
                      disabled={!!busy}
                      onClick={() =>
                        setConfirm({
                          title: "Başarısız gönderimleri yeniden dene",
                          description: `${campaign.failed_count} alıcıya mesaj ulaşmadı. Tamamı yeniden kuyruğa alınacak.`,
                          confirmLabel: "Yeniden kuyruğa al",
                          onConfirm: () => runAction("retry"),
                        })
                      }
                    >
                      <RotateCcw size={13} />
                      Gitmeyenlere gönder ({campaign.failed_count})
                    </button>
                  ) : null}
                  {canCancel ? (
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-danger cdl-btn-sm"
                      disabled={!!busy}
                      onClick={() =>
                        setConfirm({
                          title: "Gönderimi iptal et",
                          description:
                            "Yalnızca henüz gönderilmemiş (bekleyen) mesajlar durdurulur. Gönderilmiş mesajlar geri alınamaz.",
                          confirmLabel: "İptal et",
                          danger: true,
                          onConfirm: () => runAction("cancel"),
                        })
                      }
                    >
                      <XCircle size={13} />
                      İptal
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <h2 id="cdl-drawer-heading" className="cdl-drawer-title">
              Gönderim detayı
            </h2>
          )}
        </header>

        {/* ── Tabs ── */}
        <nav className="cdl-drawer-tabs" role="tablist" aria-label="Gönderim detay sekmeleri">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "overview"}
            className={`cdl-dtab${tab === "overview" ? " is-on" : ""}`}
            onClick={() => setTab("overview")}
          >
            Özet
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "recipients"}
            className={`cdl-dtab${tab === "recipients" ? " is-on" : ""}`}
            onClick={() => setTab("recipients")}
          >
            Alıcılar
            {campaign ? (
              <span className="cdl-dtab-count">
                {(campaign.deliveries_total ?? campaign.total_recipients).toLocaleString("tr-TR")}
              </span>
            ) : null}
            {campaign && campaign.failed_count > 0 ? (
              <span className="cdl-dtab-count is-bad" title="Başarısız alıcı sayısı">
                {campaign.failed_count} hata
              </span>
            ) : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "technical"}
            className={`cdl-dtab${tab === "technical" ? " is-on" : ""}`}
            onClick={() => setTab("technical")}
          >
            Teknik
          </button>
        </nav>

        {/* ── Body ── */}
        <div className="cdl-drawer-body">
          {error ? (
            <div className="cdl-alert tone-bad">
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          ) : !campaign || !seg ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div className="cdl-skeleton" style={{ height: 120, borderRadius: 13 }} />
              <div className="cdl-skeleton" style={{ height: 180, borderRadius: 13 }} />
            </div>
          ) : tab === "overview" ? (
            <>
              {campaign.materialize_error ? (
                <div className="cdl-alert tone-bad">
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{campaign.materialize_error}</span>
                </div>
              ) : null}

              {campaign.status === "CONFIRMED" ? (
                <div className="cdl-alert tone-info">
                  <Clock size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>
                    Alıcılar kuyruğa hazırlanıyor:{" "}
                    <strong>
                      {campaign.materialized_count ?? 0} / {campaign.total_recipients}
                    </strong>
                  </span>
                </div>
              ) : null}

              {qs && (qs.waiting > 0 || qs.last_error) ? (
                <div className={`cdl-alert ${qs.last_error ? "tone-warn" : "tone-info"}`}>
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                    <strong>
                      {qs.waiting > 0
                        ? `Kuyrukta ${qs.waiting} mesaj bekliyor (${qs.sending} gönderiliyor)`
                        : "Kuyruk uyarısı"}
                    </strong>
                    {qs.next_attempt_at ? (
                      <span>Sonraki deneme: {formatDateTimeExact(qs.next_attempt_at)}</span>
                    ) : null}
                    {qs.last_error ? <span>Son hata: {qs.last_error}</span> : null}
                  </div>
                </div>
              ) : null}

              {/* Disjoint Distribution */}
              <section className="cdl-section">
                <div className="cdl-section-head">
                  <h3>Aşama dağılımı</h3>
                  <span>Ayrık (toplam {seg.total.toLocaleString("tr-TR")} alıcı)</span>
                </div>
                <div
                  className="cdl-segbar is-lg"
                  role="img"
                  aria-label={`${seg.read} okundu, ${seg.deliveredOnly} iletildi, ${seg.sentOnly} gönderildi, ${seg.failed} başarısız, ${seg.remaining} ${seg.remainingLabel.toLocaleLowerCase("tr-TR")}`}
                >
                  <i className="s-read" style={{ width: `${seg.pct(seg.read)}%` }} />
                  <i className="s-delivered" style={{ width: `${seg.pct(seg.deliveredOnly)}%` }} />
                  <i className="s-sent" style={{ width: `${seg.pct(seg.sentOnly)}%` }} />
                  <i className="s-failed" style={{ width: `${seg.pct(seg.failed)}%` }} />
                  <i
                    className="s-cancelled"
                    style={{
                      width: `${campaign.status === "CANCELLED" ? seg.pct(seg.remaining) : 0}%`,
                    }}
                  />
                </div>
                <div className="cdl-seg-legend">
                  <span><i style={{ background: "var(--cdl-seg-read)" }} />Okundu {seg.read}</span>
                  <span><i style={{ background: "var(--cdl-seg-delivered)" }} />İletildi (okundu yok) {seg.deliveredOnly}</span>
                  <span><i style={{ background: "var(--cdl-seg-sent)" }} />Teslim bekliyor {seg.sentOnly}</span>
                  <span><i style={{ background: "var(--cdl-seg-failed)" }} />Başarısız {seg.failed}</span>
                  <span>
                    <i
                      style={{
                        background:
                          campaign.status === "CANCELLED"
                            ? "var(--cdl-seg-cancelled)"
                            : "var(--cdl-seg-pending)",
                      }}
                    />
                    {seg.remainingLabel} {seg.remaining}
                  </span>
                </div>
                {campaign.failed_count > 0 ? (
                  <div>
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-danger cdl-btn-sm"
                      onClick={jumpToFailed}
                    >
                      <AlertCircle size={13} />
                      {campaign.failed_count} başarısız alıcıyı incele
                    </button>
                  </div>
                ) : null}
              </section>

              {/* Cumulative Funnel */}
              <section className="cdl-section">
                <div className="cdl-section-head">
                  <h3>Teslimat hunisi</h3>
                  <span>Kümülatif sayaçlar</span>
                </div>
                <div className="cdl-funnel">
                  {[
                    {
                      label: "Hedef alıcı",
                      value: campaign.total_recipients || 0,
                      pct: campaign.total_recipients ? 100 : 0,
                      color: "var(--cdl-ink-soft)",
                      rate: "",
                    },
                    {
                      label: "Gönderildi",
                      value: campaign.sent_count || 0,
                      pct: seg.pct(campaign.sent_count || 0),
                      color: "var(--cdl-seg-sent)",
                      rate: campaign.total_recipients
                        ? `%${Math.round(((campaign.sent_count || 0) / campaign.total_recipients) * 1000) / 10}`
                        : "",
                    },
                    {
                      label: "İletildi",
                      value: campaign.delivered_count || 0,
                      pct: seg.pct(campaign.delivered_count || 0),
                      color: "var(--cdl-seg-delivered)",
                      rate: campaign.sent_count
                        ? `%${campaign.analytics?.delivery_rate ?? campaign.delivery_rate ?? 0}`
                        : "",
                    },
                    {
                      label: "Okundu",
                      value: campaign.read_count || 0,
                      pct: seg.pct(campaign.read_count || 0),
                      color: "var(--cdl-seg-read)",
                      rate: campaign.sent_count
                        ? `%${campaign.analytics?.read_rate ?? campaign.read_rate ?? 0}`
                        : "",
                    },
                    {
                      label: "Başarısız",
                      value: campaign.failed_count || 0,
                      pct: seg.pct(campaign.failed_count || 0),
                      color: "var(--cdl-seg-failed)",
                      rate:
                        campaign.total_recipients && campaign.failed_count
                          ? `%${campaign.analytics?.fail_rate ?? Math.round((campaign.failed_count / campaign.total_recipients) * 1000) / 10}`
                          : "",
                    },
                    {
                      label: "Yanıt verdi",
                      value: campaign.replied_count || 0,
                      pct: seg.pct(campaign.replied_count || 0),
                      color: "var(--cdl-brand)",
                      rate:
                        campaign.sent_count && (campaign.replied_count || 0) > 0
                          ? `%${campaign.analytics?.reply_rate ?? Math.round(((campaign.replied_count || 0) / campaign.sent_count) * 1000) / 10}`
                          : "",
                    },
                  ].map((row) => (
                    <div className="cdl-funnel-row" key={row.label}>
                      <span className="cdl-funnel-label">{row.label}</span>
                      <div className="cdl-funnel-track" aria-hidden="true">
                        <div
                          className="cdl-funnel-fill"
                          style={{ width: `${row.pct}%`, background: row.color }}
                        />
                      </div>
                      <span className="cdl-funnel-num">
                        {row.value.toLocaleString("tr-TR")}
                        {row.rate ? <small>{row.rate}</small> : null}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="cdl-footnote">
                  Okundu bilgisi alıcının gizlilik ayarına bağlıdır; kapalı olanlar &quot;İletildi&quot;
                  aşamasında kalır. &quot;Yanıt verdi&quot; sayısı, gönderim sonrası aynı sohbetten gelen
                  mesajları ifade eder.
                </p>
              </section>

              {/* Message Preview */}
              {(campaign.resolved_body || campaign.body_template || campaign.template_name) ? (
                <section className="cdl-section">
                  <div className="cdl-section-head">
                    <h3>Gönderilen mesaj</h3>
                    {campaign.template_name ? (
                      <span className="cdl-mono">
                        {campaign.template_name}
                        {campaign.template_language ? ` · ${campaign.template_language}` : ""}
                      </span>
                    ) : null}
                  </div>
                  <div className="cdl-msg-preview">
                    {campaign.resolved_body || campaign.body_template || "—"}
                  </div>
                  {ctxEntries.length > 0 ? (
                    <dl className="cdl-ctx-list" aria-label="Şablon değişkenleri">
                      {ctxEntries.map(([k, v]) => (
                        <div className="cdl-ctx-chip" key={k}>
                          <dt>{k}</dt>
                          <dd>{String(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </section>
              ) : null}

              {/* Key Facts */}
              <section className="cdl-section">
                <div className="cdl-section-head">
                  <h3>Gönderim özeti</h3>
                </div>
                <dl className="cdl-kv-grid">
                  <div>
                    <dt>Kitle</dt>
                    <dd>{describeAudienceSummary(campaign.audience_summary)}</dd>
                  </div>
                  <div>
                    <dt>WhatsApp hattı</dt>
                    <dd>{campaign.channel_config_name || "Varsayılan hat"}</dd>
                  </div>
                  <div>
                    <dt>Oluşturan</dt>
                    <dd>{campaign.created_by_name || "—"}</dd>
                  </div>
                  <div>
                    <dt>Tahmini maliyet</dt>
                    <dd>
                      {campaign.estimated_cost_usd && Number(campaign.estimated_cost_usd) > 0
                        ? `$${campaign.estimated_cost_usd}`
                        : "—"}
                    </dd>
                  </div>
                </dl>
              </section>
            </>
          ) : tab === "recipients" ? (
            <>
              <div className="cdl-rec-toolbar">
                <div className="cdl-rec-search-row">
                  <div className="cdl-search-wrap">
                    <Search size={14} className="cdl-search-icon" aria-hidden="true" />
                    <input
                      className="cdl-search"
                      placeholder="Ad veya telefon ara…"
                      value={dQ}
                      onChange={(e) => setDQ(e.target.value)}
                      aria-label="Alıcı ara"
                    />
                    {dQ ? (
                      <button
                        type="button"
                        className="cdl-search-clear"
                        onClick={() => setDQ("")}
                        aria-label="Aramayı temizle"
                      >
                        <X size={13} />
                      </button>
                    ) : null}
                  </div>
                  <div className="cdl-export-group" role="group" aria-label="Dışa aktar">
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      disabled={!!exporting || dTotal === 0}
                      onClick={() => void handleExport("csv")}
                      title="Filtrelenmiş alıcıları CSV olarak indir"
                    >
                      <Download size={13} />
                      {exporting === "csv" ? "…" : "CSV"}
                    </button>
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      disabled={!!exporting || dTotal === 0}
                      onClick={() => void handleExport("xlsx")}
                      title="Filtrelenmiş alıcıları Excel olarak indir"
                    >
                      <Download size={13} />
                      {exporting === "xlsx" ? "…" : "Excel"}
                    </button>
                  </div>
                  <div className="cdl-view-toggle" role="group" aria-label="Görünüm biçimi">
                    <button
                      type="button"
                      className={groupMode === "grouped" ? "is-on" : ""}
                      onClick={() => setGroupMode("grouped")}
                      title="Öğrenciye göre grupla"
                      aria-label="Öğrenciye göre grupla"
                      aria-pressed={groupMode === "grouped"}
                    >
                      <Users size={14} />
                    </button>
                    <button
                      type="button"
                      className={groupMode === "flat" ? "is-on" : ""}
                      onClick={() => setGroupMode("flat")}
                      title="Düz liste"
                      aria-label="Düz liste"
                      aria-pressed={groupMode === "flat"}
                    >
                      <List size={14} />
                    </button>
                  </div>
                </div>

                <div className="cdl-seg-tabs" role="group" aria-label="Alıcı durum filtresi">
                  {DELIVERY_FILTERS.map((f) => (
                    <button
                      key={f.key || "all"}
                      type="button"
                      className={`cdl-seg-tab${dStatus === f.key ? " is-on" : ""}`}
                      onClick={() => setDStatus(f.key)}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {campaign.can_manage &&
              campaign.status !== "CANCELLED" &&
              retryableOnPage.length > 0 ? (
                <div className="cdl-retry-bar">
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 7, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      className="cdl-rec-check"
                      style={{ marginTop: 0 }}
                      checked={retryableOnPage.every((d) => selectedIds.has(d.id))}
                      onChange={toggleSelectAllFailed}
                    />
                    <span>
                      {selectedIds.size > 0
                        ? `${selectedIds.size} başarısız alıcı seçili`
                        : `Sayfadaki ${retryableOnPage.length} başarısız alıcıyı seç`}
                    </span>
                  </label>
                  {selectedIds.size > 0 ? (
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-primary cdl-btn-sm"
                      disabled={!!busy}
                      onClick={() =>
                        setConfirm({
                          title: "Seçili alıcılara yeniden gönder",
                          description: `Seçtiğiniz ${selectedIds.size} başarısız alıcı yeniden kuyruğa alınacak.`,
                          confirmLabel: "Yeniden gönder",
                          onConfirm: () => runAction("retry-selected"),
                        })
                      }
                    >
                      <RotateCcw size={12} />
                      Seçilileri gönder ({selectedIds.size})
                    </button>
                  ) : null}
                </div>
              ) : null}

              {dArchived ? (
                <div className="cdl-alert tone-info">
                  Bu gönderim eski olduğu için alıcı kayıtları arşivden görüntüleniyor.
                </div>
              ) : null}

              {dError ? (
                <div className="cdl-alert tone-bad">
                  <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{dError}</span>
                </div>
              ) : dLoading && deliveries.length === 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div className="cdl-skeleton" style={{ height: 58, borderRadius: 11 }} />
                  <div className="cdl-skeleton" style={{ height: 58, borderRadius: 11 }} />
                  <div className="cdl-skeleton" style={{ height: 58, borderRadius: 11 }} />
                </div>
              ) : deliveries.length === 0 ? (
                <div className="cdl-state-box">
                  <div className="cdl-state-icon"><Search size={18} /></div>
                  <strong>Alıcı bulunamadı</strong>
                  <span>Filtreyi veya aramayı değiştirerek tekrar deneyin.</span>
                </div>
              ) : groupMode === "grouped" ? (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {grouped.map((g) => (
                    <section key={g.key} className="cdl-rec-group">
                      <header className="cdl-rec-group-head">
                        <strong>{g.title}</strong>
                        <span>{g.rows.length} alıcı</span>
                      </header>
                      <ul className="cdl-rec-list">
                        {g.rows.map((d) => renderRecipientRow(d))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <section className="cdl-rec-group">
                  <ul className="cdl-rec-list">
                    {deliveries.map((d) => renderRecipientRow(d))}
                  </ul>
                </section>
              )}

              {dPages > 1 ? (
                <div className="cdl-pager" style={{ borderTop: 0, padding: "4px 0 0" }}>
                  <span>
                    {dTotal.toLocaleString("tr-TR")} kayıt · Sayfa {dPage} / {dPages}
                  </span>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      disabled={dOffset === 0 || dLoading}
                      onClick={() => setDOffset(Math.max(0, dOffset - DELIVERY_PAGE))}
                    >
                      Önceki
                    </button>
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      disabled={dOffset + DELIVERY_PAGE >= dTotal || dLoading}
                      onClick={() => setDOffset(dOffset + DELIVERY_PAGE)}
                    >
                      Sonraki
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : (
            /* Technical tab — zero secrets/tokens */
            <>
              <section className="cdl-section">
                <div className="cdl-section-head">
                  <h3>Kayıt kimliği ve tarihçe</h3>
                </div>
                <dl className="cdl-kv-grid">
                  <div style={{ gridColumn: "1 / -1" }}>
                    <dt>Kampanya ID</dt>
                    <dd style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className="cdl-mono">{campaign.id}</span>
                      <button
                        type="button"
                        className="cdl-copy-inline"
                        onClick={() => copyText(campaign.id, "cid", "Kampanya ID")}
                        aria-label="Kampanya ID kopyala"
                      >
                        {copiedKey === "cid" ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    </dd>
                  </div>
                  <div>
                    <dt>Oluşturulma</dt>
                    <dd>{formatDateTimeExact(campaign.created_at)}</dd>
                  </div>
                  <div>
                    <dt>Son güncelleme</dt>
                    <dd>{formatDateTimeExact(campaign.updated_at)}</dd>
                  </div>
                  <div>
                    <dt>Kuyruğa yazılan</dt>
                    <dd>
                      {(campaign.materialized_count ?? 0).toLocaleString("tr-TR")} /{" "}
                      {(campaign.total_recipients || 0).toLocaleString("tr-TR")}
                    </dd>
                  </div>
                  <div>
                    <dt>Kanal</dt>
                    <dd>{campaign.channel || "WHATSAPP"}</dd>
                  </div>
                  <div>
                    <dt>İptal isteği</dt>
                    <dd>{campaign.cancel_requested_at ? formatDateTimeExact(campaign.cancel_requested_at) : "—"}</dd>
                  </div>
                  <div>
                    <dt>Arşivlenme</dt>
                    <dd>{campaign.deliveries_archived_at ? formatDateTimeExact(campaign.deliveries_archived_at) : "Aktif tablo"}</dd>
                  </div>
                  <div>
                    <dt>Şablon adı</dt>
                    <dd className="cdl-mono">{campaign.template_name || "—"}</dd>
                  </div>
                  <div>
                    <dt>Dil</dt>
                    <dd>{campaign.template_language || "—"}</dd>
                  </div>
                </dl>
              </section>

              {qs ? (
                <section className="cdl-section">
                  <div className="cdl-section-head">
                    <h3>Kuyruk anlık görüntüsü</h3>
                  </div>
                  <dl className="cdl-kv-grid">
                    <div><dt>Bekleyen (PENDING)</dt><dd>{qs.pending}</dd></div>
                    <div><dt>Gönderiliyor (SENDING)</dt><dd>{qs.sending}</dd></div>
                    <div><dt>Kuyruk satırı</dt><dd>{qs.queue_items}</dd></div>
                    <div><dt>Sonraki deneme</dt><dd>{qs.next_attempt_at ? formatDateTimeExact(qs.next_attempt_at) : "—"}</dd></div>
                    {qs.last_error ? (
                      <div style={{ gridColumn: "1 / -1" }}>
                        <dt>Son kuyruk hatası</dt>
                        <dd style={{ color: "var(--cdl-bad)" }}>{qs.last_error}</dd>
                      </div>
                    ) : null}
                  </dl>
                </section>
              ) : null}
            </>
          )}
        </div>
      </aside>

      <CommConfirmDialog state={confirm} busy={!!busy} onClose={() => setConfirm(null)} />
    </div>
  );

  function renderRecipientRow(d: CampaignDelivery) {
    const mst = messageStatusMeta(d.status);
    const canPick =
      Boolean(campaign?.can_manage) &&
      campaign?.status !== "CANCELLED" &&
      d.status === "FAILED" &&
      !d.id.startsWith("skip-");
    const isPicked = selectedIds.has(d.id);
    const hasLongErr = Boolean(
      d.failed_reason && d.failed_reason_short && d.failed_reason !== d.failed_reason_short,
    );
    const isErrOpen = expandedErrIds.has(d.id);
    const hint = d.status === "FAILED" ? buildErrorHint(d.failed_reason) : null;
    const formattedPhone = d.phone ? formatPhone(d.phone) : "";

    return (
      <li key={d.id} className={`cdl-rec-item${isPicked ? " is-selected" : ""}`}>
        <div className="cdl-rec-main">
          <div className="cdl-rec-who">
            {canPick ? (
              <input
                type="checkbox"
                className="cdl-rec-check"
                checked={isPicked}
                onChange={() => toggleSelectId(d.id)}
                aria-label={`${d.contact_name || "Alıcı"} seç`}
              />
            ) : null}
            <div style={{ minWidth: 0 }}>
              <div className="cdl-rec-name-line">
                <strong>{d.contact_name || "İsimsiz"}</strong>
                <span className="cdl-micro-tag">{contactRoleLabel(d.contact_type)}</span>
                {d.attempt_count && d.attempt_count > 1 ? (
                  <span className="cdl-micro-tag">{d.attempt_count}. deneme</span>
                ) : null}
              </div>
              {formattedPhone ? (
                <div className="cdl-rec-phone">
                  <span>{formattedPhone}</span>
                  <button
                    type="button"
                    className="cdl-copy-inline"
                    onClick={() => copyText(d.phone, `ph-${d.id}`, "Telefon")}
                    aria-label="Telefon numarasını kopyala"
                  >
                    {copiedKey === `ph-${d.id}` ? <Check size={11} /> : <Copy size={11} />}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
          <div className="cdl-rec-state">
            <span className={`cdl-badge tone-${mst.tone}${mst.live ? " is-live" : ""}`}>
              {mst.label}
            </span>
            <span className="cdl-rec-time">{formatDateTimeShort(d.sent_at)}</span>
          </div>
        </div>

        {d.status === "FAILED" && d.failed_reason ? (
          <div className="cdl-rec-err">
            <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 6 }}>
              <span>{isErrOpen ? d.failed_reason : (d.failed_reason_short || d.failed_reason)}</span>
              {hasLongErr ? (
                <button
                  type="button"
                  className="cdl-copy-inline"
                  style={{ color: "inherit", flexShrink: 0 }}
                  onClick={() =>
                    setExpandedErrIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(d.id)) next.delete(d.id);
                      else next.add(d.id);
                      return next;
                    })
                  }
                  aria-label={isErrOpen ? "Hata detayını gizle" : "Tam hatayı göster"}
                >
                  {isErrOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                </button>
              ) : null}
            </div>
            {hint ? <span className="cdl-rec-err-hint">{hint}</span> : null}
          </div>
        ) : null}

        {(d.queue_note || d.next_attempt_at) ? (
          <p className="cdl-rec-note">
            {d.queue_note ? <span>{d.queue_note}</span> : null}
            {d.next_attempt_at ? (
              <span>Sonraki deneme: {formatDateTimeShort(d.next_attempt_at)}</span>
            ) : null}
          </p>
        ) : null}

        {(() => {
          const events =
            d.status_events && d.status_events.length > 0
              ? d.status_events
              : [
                  d.sent_at ? { status: "SENT", occurred_at: d.sent_at } : null,
                  d.delivered_at ? { status: "DELIVERED", occurred_at: d.delivered_at } : null,
                  d.read_at ? { status: "READ", occurred_at: d.read_at } : null,
                ].filter((x): x is { status: string; occurred_at: string } => x !== null);
          if (events.length === 0) return null;
          const isOpen = expandedTlIds.has(d.id);
          return (
            <>
              <button
                type="button"
                className="cdl-tl-toggle"
                onClick={() =>
                  setExpandedTlIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(d.id)) next.delete(d.id);
                    else next.add(d.id);
                    return next;
                  })
                }
                aria-expanded={isOpen}
              >
                <Clock size={11} />
                {isOpen ? "Durum geçmişini gizle" : `Durum geçmişi (${events.length})`}
              </button>
              {isOpen ? (
                <ul className="cdl-timeline" aria-label="Teslimat zaman çizelgesi">
                  {events.map((ev, i) => {
                    const em = messageStatusMeta(ev.status);
                    return (
                      <li key={`${ev.status}-${i}`} className={`t-${em.tone}`}>
                        <strong>{em.label}</strong>
                        <time>{formatDateTimeExact(ev.occurred_at)}</time>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </>
          );
        })()}
      </li>
    );
  }

  return createPortal(content, document.body);
}
