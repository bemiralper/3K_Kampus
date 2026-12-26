"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Archive,
  Calendar,
  ChevronRight,
  Clock,
  Layers,
  ListTodo,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  X,
} from "lucide-react";

import KuyrukClient from "@/app/admin/iletisim/kuyruk/KuyrukClient";
import IletisimPanelClient from "@/app/admin/iletisim/panel/IletisimPanelClient";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { CommToast, useCommToast } from "@/components/communication/CommToast";
import { AppDatePicker } from "@/components/ui";
import {
  type CampaignCreatorOption,
  type CampaignItem,
  type CampaignSummary,
  type WhatsAppAccount,
  campaignStatsLive,
  communicationPortalPaths,
  describeAudienceSummary,
  fetchAccessibleWhatsAppAccounts,
  fetchCampaigns,
} from "@/lib/communication-api";

import CampaignInspector from "./history/CampaignInspector";
import OutboundMessagesLedger from "./history/OutboundMessagesLedger";
import {
  campaignStatusMeta,
  computeLoadedSummary,
  computeSegments,
  formatDateTimeExact,
  formatDateTimeShort,
  formatRelativeTr,
  getInitials,
  lineMeta,
} from "./history/history-utils";
import type { BulkSendMode } from "./useBulkSendDraft";
import "./history/campaign-history-v2.css";

const PAGE_SIZE_OPTIONS = [
  { value: "25", label: "25" },
  { value: "50", label: "50" },
  { value: "100", label: "100" },
];

const STATUS_FILTERS: Array<{ key: string; label: string; statuses: string[] }> = [
  { key: "all", label: "Tümü", statuses: [] },
  { key: "active", label: "Devam eden", statuses: ["CONFIRMED", "QUEUED", "PROCESSING"] },
  { key: "partial", label: "Kısmi", statuses: ["PARTIAL"] },
  { key: "failed", label: "Başarısız", statuses: ["FAILED"] },
  { key: "done", label: "Tamamlanan", statuses: ["COMPLETED"] },
  { key: "scheduled", label: "Zamanlanmış", statuses: [] },
  { key: "cancelled", label: "İptal", statuses: ["CANCELLED"] },
];

interface Props {
  mode?: BulkSendMode;
}

/**
 * Gönderim Geçmişi v3 — 3K Dispatch Ledger.
 * - Toplu Gönderimler (`OutboundCampaign`) + Otomatik & Tekil (`Message` kampanya dışı)
 * - Tüm filtreler URL ile senkron (paylaşılabilir / yenilemeye dayanıklı)
 * - Sunucu taraflı özet şeridi, Gönderen filtresi, Webhook timeline, CSV/Excel export
 */
export default function CampaignExplorer({ mode = "admin" }: Props) {
  const paths = communicationPortalPaths(mode);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { toast, show: showToast } = useCommToast();

  // Aktif görünüm + URL senkron filtreler
  const rawView = params.get("view");
  const canSeeOverview = mode === "admin";
  const canSeeQueue = mode === "admin" || mode === "muhasebe";
  const view: "campaigns" | "messages" | "queue" | "overview" =
    rawView === "messages"
      ? "messages"
      : rawView === "queue" && canSeeQueue
        ? "queue"
        : rawView === "overview" && canSeeOverview
          ? "overview"
          : "campaigns";
  const selectedId = params.get("campaign");
  const statusKey = params.get("status") || "all";
  const urlQ = params.get("q") || "";
  const dateFrom = params.get("date_from") || "";
  const dateTo = params.get("date_to") || "";
  const accountId = params.get("account") || "";
  const creatorId = params.get("creator") || "";
  const page = Math.max(0, Number(params.get("page") || "1") - 1);
  const rawSize = Number(params.get("page_size") || "25");
  const pageSize = rawSize === 50 || rawSize === 100 ? rawSize : 25;

  const [qInput, setQInput] = useState(urlQ);
  const [items, setItems] = useState<CampaignItem[]>([]);
  const [total, setTotal] = useState(0);
  const [serverSummary, setServerSummary] = useState<CampaignSummary | null>(null);
  const [creators, setCreators] = useState<CampaignCreatorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [datePopoverOpen, setDatePopoverOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(-1);
  const [msgRefreshTick, setMsgRefreshTick] = useState(0);
  const [msgBusy, setMsgBusy] = useState(false);

  const seq = useRef(0);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      const sp = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) sp.set(k, v);
        else sp.delete(k);
      }
      router.replace(`${pathname}${sp.toString() ? `?${sp}` : ""}`, { scroll: false });
    },
    [params, pathname, router],
  );

  // URL q ↔ input senkronu
  useEffect(() => {
    setQInput(urlQ);
  }, [urlQ]);

  useEffect(() => {
    if (view !== "campaigns") return;
    const id = window.setTimeout(() => {
      const trimmed = qInput.trim();
      if (trimmed !== urlQ) {
        updateParams({ q: trimmed || null, page: null });
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [qInput, urlQ, view, updateParams]);

  // `/` arama odağı ve ok tuşlarıyla satır gezintisi (yalnızca kampanya görünümü)
  useEffect(() => {
    if (view !== "campaigns") return;
    const onKey = (e: KeyboardEvent) => {
      if (selectedId) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "ArrowDown" && !typing && items.length > 0) {
        e.preventDefault();
        setFocusIdx((prev) => Math.min(items.length - 1, prev + 1));
      } else if (e.key === "ArrowUp" && !typing && items.length > 0) {
        e.preventDefault();
        setFocusIdx((prev) => Math.max(0, prev - 1));
      } else if (e.key === "Enter" && !typing && focusIdx >= 0 && items[focusIdx]) {
        e.preventDefault();
        updateParams({ campaign: items[focusIdx].id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, selectedId, items, focusIdx, updateParams]);

  // Tarih popover dış tıklama / Esc kapatma
  useEffect(() => {
    if (!datePopoverOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setDatePopoverOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDatePopoverOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [datePopoverOpen]);

  useEffect(() => {
    fetchAccessibleWhatsAppAccounts()
      .then((r) => setAccounts(r.accounts || []))
      .catch(() => setAccounts([]));
  }, []);

  const statuses = useMemo(
    () => STATUS_FILTERS.find((f) => f.key === statusKey)?.statuses ?? [],
    [statusKey],
  );

  const load = useCallback(
    async (silent = false) => {
      const mySeq = ++seq.current;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setListError(null);
      try {
        const res = await fetchCampaigns({
          limit: pageSize,
          offset: page * pageSize,
          status: statuses.length ? statuses : undefined,
          scheduled: statusKey === "scheduled" ? true : undefined,
          q: urlQ || undefined,
          date_from: dateFrom || undefined,
          date_to: dateTo || undefined,
          channel_config_id: accountId || undefined,
          created_by: creatorId || undefined,
        });
        if (mySeq !== seq.current) return;
        setItems(res.campaigns);
        setTotal(res.total);
        setServerSummary(res.summary ?? null);
        if (res.creators) setCreators(res.creators);
        setFocusIdx(-1);
      } catch (err) {
        if (mySeq === seq.current) {
          setListError(err instanceof Error ? err.message : "Gönderim listesi yüklenemedi.");
        }
      } finally {
        if (mySeq === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [page, pageSize, statuses, statusKey, urlQ, dateFrom, dateTo, accountId, creatorId],
  );

  useEffect(() => {
    if (view !== "campaigns") return;
    void load(false);
  }, [view, load]);

  // Canlı gönderim varsa listeyi sessizce yenile
  const anyLive = useMemo(() => items.some((c) => campaignStatsLive(c)), [items]);
  useEffect(() => {
    if (view !== "campaigns" || !anyLive) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 5000);
    return () => window.clearInterval(id);
  }, [view, anyLive, load]);

  const selectCampaign = (id: string | null) => {
    updateParams({ campaign: id });
  };

  const patchItem = useCallback((c: CampaignItem) => {
    setItems((prev) => prev.map((x) => (x.id === c.id ? { ...x, ...c } : x)));
  }, []);

  const loadedSummary = useMemo(() => computeLoadedSummary(items), [items]);
  const summaryTotal = serverSummary?.total_campaigns ?? total;
  const summaryRecipients = serverSummary?.total_recipients ?? loadedSummary.recipients;
  const summarySent = serverSummary?.sent ?? loadedSummary.sent;
  const summaryDelivered = serverSummary?.delivered ?? loadedSummary.delivered;
  const summaryRead = serverSummary?.read ?? loadedSummary.read;
  const summaryFailed = serverSummary?.failed ?? loadedSummary.failed;
  const summaryDeliveryRate = serverSummary
    ? (summarySent > 0 ? serverSummary.delivery_rate : null)
    : loadedSummary.deliveryRate;
  const summaryReadRate = serverSummary
    ? (summarySent > 0 ? serverSummary.read_rate : null)
    : loadedSummary.readRate;
  const summaryIssues = serverSummary?.issue_campaigns ?? loadedSummary.issueCampaigns;
  const summaryLive = serverSummary?.live_campaigns ?? loadedSummary.liveCampaigns;
  const isServerScope = Boolean(serverSummary);

  const selectedIdx = useMemo(
    () => (selectedId ? items.findIndex((c) => c.id === selectedId) : -1),
    [selectedId, items],
  );

  const accountOptions = useMemo(
    () => [
      { value: "", label: "Tüm hatlar" },
      ...accounts.map((a) => ({
        value: a.id,
        label: a.name || a.display_phone || "WhatsApp Hattı",
      })),
    ],
    [accounts],
  );

  const creatorOptions = useMemo(
    () => [
      { value: "", label: "Tüm gönderenler" },
      ...creators.map((c) => ({ value: String(c.id), label: c.name })),
    ],
    [creators],
  );

  const activeDateCount = [dateFrom, dateTo].filter(Boolean).length;
  const hasAnyFilter = Boolean(
    statusKey !== "all" || urlQ || dateFrom || dateTo || accountId || creatorId,
  );
  const resetFilters = () => {
    setQInput("");
    updateParams({
      status: null, q: null, date_from: null, date_to: null, account: null, creator: null, page: null,
    });
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rangeStart = total === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min(total, page * pageSize + items.length);

  const crumbRoot =
    mode === "coach"
      ? { label: "Koç Paneli", href: "/coach/dashboard" }
      : { label: mode === "muhasebe" ? "WhatsApp" : "İletişim", href: paths.home };

  return (
    <div className="cdl">
      {/* ── Header ── */}
      <header className="cdl-head">
        <div className="cdl-head-left">
          <nav className="cdl-breadcrumb" aria-label="Breadcrumb">
            <Link href={crumbRoot.href}>{crumbRoot.label}</Link>
            <span aria-hidden="true">/</span>
            <span>Gönderim Takibi</span>
          </nav>
          <div className="cdl-title-row">
            <span className="cdl-title-icon" aria-hidden="true">
              <Send size={18} strokeWidth={2.1} />
            </span>
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                {mode === "muhasebe" ? (
                  <h2 className="cdl-title-heading">Gönderim Takibi</h2>
                ) : (
                  <h1>Gönderim Takibi</h1>
                )}
                {view === "campaigns" && summaryLive > 0 ? (
                  <span className="cdl-live-pill">{summaryLive} aktif</span>
                ) : null}
              </div>
              <p className="cdl-subtitle">
                Toplu kampanyalar, otomatik bildirimler, canlı kuyruk ve teslimat özeti
              </p>
            </div>
          </div>
        </div>

        <div className="cdl-head-actions">
          {(view === "campaigns" || view === "messages") && (
            <button
              type="button"
              className="cdl-btn"
              onClick={() => {
                if (view === "campaigns") void load(true);
                else setMsgRefreshTick((t) => t + 1);
              }}
              disabled={view === "campaigns" ? (loading || refreshing) : msgBusy}
              aria-label="Listeyi yenile"
            >
              <RefreshCw
                size={14}
                className={(view === "campaigns" ? refreshing : msgBusy) ? "cdl-spin" : ""}
              />
              Yenile
            </button>
          )}
          <Link href={paths.bulk} className="cdl-btn cdl-btn-primary">
            <Plus size={15} strokeWidth={2.4} />
            Yeni gönderim
          </Link>
        </div>
      </header>

      {/* ── Mode Switcher: Kampanyalar · Otomatik & tekil · Kuyruk · Özet & SLA ── */}
      <nav className="cdl-mode-switch" role="tablist" aria-label="Gönderim görünümü">
        <button
          type="button"
          role="tab"
          aria-selected={view === "campaigns"}
          className={`cdl-mode-btn${view === "campaigns" ? " is-on" : ""}`}
          onClick={() => router.replace(pathname, { scroll: false })}
        >
          <Layers size={14} />
          Toplu gönderimler
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "messages"}
          className={`cdl-mode-btn${view === "messages" ? " is-on" : ""}`}
          onClick={() => router.replace(`${pathname}?view=messages`, { scroll: false })}
        >
          <MessageSquare size={14} />
          Otomatik &amp; tekil
        </button>
        {canSeeQueue && (
          <button
            type="button"
            role="tab"
            aria-selected={view === "queue"}
            className={`cdl-mode-btn${view === "queue" ? " is-on" : ""}`}
            onClick={() => router.replace(`${pathname}?view=queue`, { scroll: false })}
          >
            <ListTodo size={14} />
            Kuyruk
          </button>
        )}
        {canSeeOverview && (
          <button
            type="button"
            role="tab"
            aria-selected={view === "overview"}
            className={`cdl-mode-btn${view === "overview" ? " is-on" : ""}`}
            onClick={() => router.replace(`${pathname}?view=overview`, { scroll: false })}
          >
            <Activity size={14} />
            Özet &amp; SLA
          </button>
        )}
      </nav>

      {view === "queue" ? (
        <KuyrukClient
          portal={mode === "muhasebe" ? "muhasebe" : "admin"}
          embedded
          onToast={showToast}
        />
      ) : view === "overview" ? (
        <IletisimPanelClient embedded />
      ) : view === "messages" ? (
        <OutboundMessagesLedger
          mode={mode}
          accounts={accounts}
          refreshTick={msgRefreshTick}
          onToast={showToast}
          onLoadingChange={setMsgBusy}
        />
      ) : (
        <>
          {/* ── Server-side Summary Telemetry Strip ── */}
          <section className="cdl-telemetry" aria-label="Görünüm özeti">
            <div className="cdl-metric">
              <span className="cdl-metric-label">Toplam gönderim</span>
              <span className="cdl-metric-val">{summaryTotal.toLocaleString("tr-TR")}</span>
              <span className="cdl-metric-sub">
                {hasAnyFilter ? "Filtreli toplam" : "Tüm kayıtlar"}
              </span>
            </div>
            <div className="cdl-metric">
              <span className="cdl-metric-label">
                {isServerScope ? "Toplam alıcı" : "Bu sayfadaki alıcı"}
              </span>
              <span className="cdl-metric-val">{summaryRecipients.toLocaleString("tr-TR")}</span>
              <span className="cdl-metric-sub">
                {isServerScope ? `${summaryTotal.toLocaleString("tr-TR")} gönderimde` : `${loadedSummary.count} gönderimde`}
              </span>
            </div>
            <div className="cdl-metric is-ok">
              <span className="cdl-metric-label">İletim oranı</span>
              <span className="cdl-metric-val">
                {summaryDeliveryRate !== null ? `%${summaryDeliveryRate}` : "—"}
              </span>
              <span className="cdl-metric-sub">
                {summaryDelivered.toLocaleString("tr-TR")} / {summarySent.toLocaleString("tr-TR")}
              </span>
            </div>
            <div className="cdl-metric is-read">
              <span className="cdl-metric-label">Okunma oranı</span>
              <span className="cdl-metric-val">
                {summaryReadRate !== null ? `%${summaryReadRate}` : "—"}
              </span>
              <span className="cdl-metric-sub">
                {summaryRead.toLocaleString("tr-TR")} okundu
              </span>
            </div>
            <button
              type="button"
              className={`cdl-metric cdl-metric-span${summaryIssues > 0 ? " is-warn" : ""}`}
              onClick={() =>
                updateParams({ status: statusKey === "partial" ? null : "partial", page: null })
              }
              title="Kısmi gönderimleri filtrele"
            >
              <span className="cdl-metric-label">
                {isServerScope ? "Sorunlu gönderim" : "Sorunlu (bu sayfa)"}
              </span>
              <span className="cdl-metric-val">{summaryIssues.toLocaleString("tr-TR")}</span>
              <span className="cdl-metric-sub">
                {summaryFailed > 0
                  ? `${summaryFailed.toLocaleString("tr-TR")} başarısız`
                  : "Hata yok"}
              </span>
            </button>
          </section>

          {/* ── Main Ledger Shell ── */}
          <section className="cdl-shell" aria-label="Gönderim listesi">
            <div className="cdl-toolbar">
              <div className="cdl-toolbar-row">
                <div className="cdl-search-wrap">
                  <Search size={15} className="cdl-search-icon" aria-hidden="true" />
                  <input
                    ref={searchRef}
                    className="cdl-search"
                    placeholder="Gönderim başlığında ara…"
                    value={qInput}
                    onChange={(e) => setQInput(e.target.value)}
                    aria-label="Gönderim ara"
                  />
                  {qInput ? (
                    <button
                      type="button"
                      className="cdl-search-clear"
                      onClick={() => setQInput("")}
                      aria-label="Aramayı temizle"
                    >
                      <X size={13} />
                    </button>
                  ) : (
                    <kbd className="cdl-kbd-hint" aria-hidden="true">/</kbd>
                  )}
                </div>

                <div className="cdl-filter-controls">
                  {creators.length > 1 ? (
                    <div style={{ minWidth: 165 }}>
                      <AuraSelect
                        value={creatorId}
                        options={creatorOptions}
                        onChange={(v) => updateParams({ creator: v || null, page: null })}
                        size="sm"
                        placeholder="Tüm gönderenler"
                        ariaLabel="Gönderen filtresi"
                      />
                    </div>
                  ) : null}

                  {accounts.length > 1 ? (
                    <div style={{ minWidth: 165 }}>
                      <AuraSelect
                        value={accountId}
                        options={accountOptions}
                        onChange={(v) => updateParams({ account: v || null, page: null })}
                        size="sm"
                        placeholder="Tüm hatlar"
                        ariaLabel="WhatsApp hattı filtresi"
                      />
                    </div>
                  ) : null}

                  <div className="cdl-filter-popover-wrap" ref={popRef}>
                    <button
                      type="button"
                      className="cdl-btn cdl-btn-sm"
                      style={{ height: 36 }}
                      onClick={() => setDatePopoverOpen((v) => !v)}
                      aria-expanded={datePopoverOpen}
                    >
                      <SlidersHorizontal size={13} />
                      Tarih
                      {activeDateCount > 0 ? (
                        <span className="cdl-filter-dot">{activeDateCount}</span>
                      ) : null}
                    </button>
                    {datePopoverOpen ? (
                      <div className="cdl-filter-popover" role="dialog" aria-label="Tarih aralığı">
                        <label>
                          Başlangıç tarihi
                          <AppDatePicker
                            value={dateFrom || null}
                            onChange={(iso) => updateParams({ date_from: iso || null, page: null })}
                            placeholder="GG.AA.YYYY"
                            size="small"
                          />
                        </label>
                        <label>
                          Bitiş tarihi
                          <AppDatePicker
                            value={dateTo || null}
                            onChange={(iso) => updateParams({ date_to: iso || null, page: null })}
                            placeholder="GG.AA.YYYY"
                            size="small"
                          />
                        </label>
                        <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 4 }}>
                          <button
                            type="button"
                            className="cdl-clear-all"
                            onClick={() => updateParams({ date_from: null, date_to: null, page: null })}
                          >
                            Tarihi temizle
                          </button>
                          <button
                            type="button"
                            className="cdl-btn cdl-btn-primary cdl-btn-sm"
                            onClick={() => setDatePopoverOpen(false)}
                          >
                            Uygula
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="cdl-toolbar-row" style={{ justifyContent: "space-between" }}>
                <div className="cdl-seg-tabs-wrap">
                  <div className="cdl-seg-tabs" role="tablist" aria-label="Durum filtresi">
                    {STATUS_FILTERS.map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        role="tab"
                        aria-selected={statusKey === f.key}
                        className={`cdl-seg-tab${statusKey === f.key ? " is-on" : ""}`}
                        onClick={() =>
                          updateParams({ status: f.key === "all" ? null : f.key, page: null })
                        }
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                {hasAnyFilter ? (
                  <div className="cdl-active-chips">
                    {creatorId ? (
                      <span className="cdl-active-chip">
                        {creators.find((c) => String(c.id) === creatorId)?.name || "Gönderen"}
                        <button type="button" onClick={() => updateParams({ creator: null, page: null })} aria-label="Gönderen filtresini kaldır">
                          <X size={11} />
                        </button>
                      </span>
                    ) : null}
                    {accountId ? (
                      <span className="cdl-active-chip">
                        {accounts.find((a) => a.id === accountId)?.name || "Hat"}
                        <button type="button" onClick={() => updateParams({ account: null, page: null })} aria-label="Hat filtresini kaldır">
                          <X size={11} />
                        </button>
                      </span>
                    ) : null}
                    {dateFrom ? (
                      <span className="cdl-active-chip">
                        <Calendar size={11} /> {dateFrom} sonrası
                        <button type="button" onClick={() => updateParams({ date_from: null, page: null })} aria-label="Başlangıç tarihini kaldır">
                          <X size={11} />
                        </button>
                      </span>
                    ) : null}
                    {dateTo ? (
                      <span className="cdl-active-chip">
                        <Calendar size={11} /> {dateTo} öncesi
                        <button type="button" onClick={() => updateParams({ date_to: null, page: null })} aria-label="Bitiş tarihini kaldır">
                          <X size={11} />
                        </button>
                      </span>
                    ) : null}
                    <button type="button" className="cdl-clear-all" onClick={resetFilters}>
                      Filtreleri temizle
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            {listError ? (
              <div style={{ padding: 14 }}>
                <div className="cdl-alert tone-bad">
                  <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                  <span>{listError}</span>
                </div>
              </div>
            ) : null}

            {loading && items.length === 0 ? (
              <div className="cdl-skel-rows">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="cdl-skeleton" style={{ height: 50, borderRadius: 10 }} />
                ))}
              </div>
            ) : !loading && items.length === 0 ? (
              <div className="cdl-state-box">
                <div className="cdl-state-icon"><Send size={20} /></div>
                <strong>{hasAnyFilter ? "Eşleşen gönderim yok" : "Henüz gönderim yok"}</strong>
                <span>
                  {hasAnyFilter
                    ? "Arama veya filtre ölçütlerini genişleterek yeniden deneyin."
                    : "İlk toplu WhatsApp gönderiminizi başlatmak için Yeni gönderim düğmesini kullanın."}
                </span>
                {hasAnyFilter ? (
                  <button type="button" className="cdl-btn cdl-btn-sm" onClick={resetFilters} style={{ marginTop: 6 }}>
                    Filtreleri sıfırla
                  </button>
                ) : (
                  <Link href={paths.bulk} className="cdl-btn cdl-btn-primary cdl-btn-sm" style={{ marginTop: 6 }}>
                    <Plus size={14} />
                    Yeni gönderim
                  </Link>
                )}
              </div>
            ) : (
              <>
                {/* Desktop Ledger Table */}
                <div className="cdl-table-wrap">
                  <table className="cdl-table">
                    <thead>
                      <tr>
                        <th scope="col">Gönderim</th>
                        <th scope="col">Hat &amp; Kitle</th>
                        <th scope="col">Durum</th>
                        <th scope="col">Teslimat dağılımı</th>
                        <th scope="col" className="cdl-col-creator">Gönderen</th>
                        <th scope="col" className="num">Tarih</th>
                        <th scope="col" aria-label="Detay" />
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((c, idx) => {
                        const seg = computeSegments(c);
                        const st = campaignStatusMeta(c.status);
                        const line = lineMeta(c.channel_config_name);
                        const isSelected = c.id === selectedId || idx === focusIdx;
                        return (
                          <tr
                            key={c.id}
                            className={`cdl-row${isSelected ? " is-selected" : ""}`}
                            onClick={() => selectCampaign(c.id)}
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                selectCampaign(c.id);
                              }
                            }}
                          >
                            <td className="cdl-col-title">
                              <div className="cdl-row-title">
                                {c.title || c.template_name || "Başlıksız gönderim"}
                              </div>
                              <div className="cdl-row-sub">
                                {c.template_name ? <span className="tpl">{c.template_name}</span> : null}
                                {c.scheduled_at ? (
                                  <span className="cdl-micro-tag is-sched">
                                    <Clock size={10} /> Planlı
                                  </span>
                                ) : null}
                                {c.deliveries_archived_at ? (
                                  <span className="cdl-micro-tag">
                                    <Archive size={10} /> Arşiv
                                  </span>
                                ) : null}
                                {c.materialize_error ? (
                                  <span className="cdl-err-flag" title={c.materialize_error}>
                                    <AlertTriangle size={11} /> Hata
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              <div className="cdl-line-cell">
                                {line ? (
                                  <span className="cdl-line-chip">
                                    <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                                    {line.label}
                                  </span>
                                ) : (
                                  <span className="cdl-line-chip" style={{ color: "var(--cdl-muted)" }}>
                                    Varsayılan hat
                                  </span>
                                )}
                                <span className="cdl-aud-sub">
                                  {describeAudienceSummary(c.audience_summary)}
                                </span>
                              </div>
                            </td>
                            <td>
                              <span className={`cdl-badge tone-${st.tone}${st.live ? " is-live" : ""}`}>
                                {st.label}
                              </span>
                            </td>
                            <td className="cdl-dist-cell">
                              <div
                                className="cdl-segbar"
                                role="img"
                                aria-label={`${seg.read} okundu, ${seg.deliveredOnly} iletildi, ${seg.sentOnly} gönderildi, ${seg.failed} başarısız`}
                              >
                                <i className="s-read" style={{ width: `${seg.pct(seg.read)}%` }} />
                                <i className="s-delivered" style={{ width: `${seg.pct(seg.deliveredOnly)}%` }} />
                                <i className="s-sent" style={{ width: `${seg.pct(seg.sentOnly)}%` }} />
                                <i className="s-failed" style={{ width: `${seg.pct(seg.failed)}%` }} />
                                {c.status === "CANCELLED" ? (
                                  <i className="s-cancelled" style={{ width: `${seg.pct(seg.remaining)}%` }} />
                                ) : null}
                              </div>
                              <div className="cdl-dist-nums">
                                <span>
                                  <strong>{c.total_recipients.toLocaleString("tr-TR")}</strong> alıcı ·{" "}
                                  {c.read_count.toLocaleString("tr-TR")} okundu
                                </span>
                                {seg.failed > 0 ? (
                                  <span className="cdl-dist-fail">{seg.failed} hata</span>
                                ) : null}
                              </div>
                            </td>
                            <td className="cdl-col-creator">
                              {c.created_by_name ? (
                                <div className="cdl-creator">
                                  <span className="cdl-avatar" aria-hidden="true">
                                    {getInitials(c.created_by_name)}
                                  </span>
                                  <span>{c.created_by_name}</span>
                                </div>
                              ) : (
                                <span style={{ color: "var(--cdl-muted)" }}>—</span>
                              )}
                            </td>
                            <td className="num" title={formatDateTimeExact(c.created_at)}>
                              <div className="cdl-date-main">{formatRelativeTr(c.created_at)}</div>
                              <div className="cdl-date-sub">{formatDateTimeShort(c.created_at)}</div>
                            </td>
                            <td className="cdl-chevron" aria-hidden="true">
                              <ChevronRight size={16} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Compact Card List */}
                <div className="cdl-mobile-list">
                  {items.map((c) => {
                    const seg = computeSegments(c);
                    const st = campaignStatusMeta(c.status);
                    const line = lineMeta(c.channel_config_name);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        className={`cdl-mcard${c.id === selectedId ? " is-selected" : ""}`}
                        onClick={() => selectCampaign(c.id)}
                      >
                        <div className="cdl-mcard-top">
                          <span className="cdl-mcard-title">
                            {c.title || c.template_name || "Başlıksız gönderim"}
                          </span>
                          <span className={`cdl-badge tone-${st.tone}${st.live ? " is-live" : ""}`}>
                            {st.label}
                          </span>
                        </div>
                        <div className="cdl-segbar">
                          <i className="s-read" style={{ width: `${seg.pct(seg.read)}%` }} />
                          <i className="s-delivered" style={{ width: `${seg.pct(seg.deliveredOnly)}%` }} />
                          <i className="s-sent" style={{ width: `${seg.pct(seg.sentOnly)}%` }} />
                          <i className="s-failed" style={{ width: `${seg.pct(seg.failed)}%` }} />
                          {c.status === "CANCELLED" ? (
                            <i className="s-cancelled" style={{ width: `${seg.pct(seg.remaining)}%` }} />
                          ) : null}
                        </div>
                        <div className="cdl-dist-nums" style={{ marginTop: 0 }}>
                          <span>
                            <strong>{c.total_recipients}</strong> alıcı ·{" "}
                            <strong>{c.read_count}</strong> okundu
                          </span>
                          {seg.failed > 0 ? <span className="cdl-dist-fail">{seg.failed} hata</span> : null}
                        </div>
                        <div className="cdl-mcard-meta">
                          {line ? (
                            <span className="cdl-line-chip">
                              <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                              {line.label}
                            </span>
                          ) : null}
                          <span>{formatRelativeTr(c.created_at)}</span>
                          {c.created_by_name ? <span>{c.created_by_name}</span> : null}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Pagination Footer */}
                <footer className="cdl-pager">
                  <span>
                    {rangeStart.toLocaleString("tr-TR")}–{rangeEnd.toLocaleString("tr-TR")} /{" "}
                    {total.toLocaleString("tr-TR")} gönderim
                  </span>
                  <div className="cdl-pager-right">
                    <div className="cdl-pager-size">
                      <span>Sayfa</span>
                      <div style={{ width: 72 }}>
                        <AuraSelect
                          value={String(pageSize)}
                          options={PAGE_SIZE_OPTIONS}
                          onChange={(v) =>
                            updateParams({ page_size: v === "25" ? null : v, page: null })
                          }
                          size="sm"
                          ariaLabel="Sayfa başına kayıt"
                        />
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ marginRight: 4 }}>
                        {page + 1} / {totalPages}
                      </span>
                      <button
                        type="button"
                        className="cdl-btn cdl-btn-sm"
                        disabled={page === 0 || loading}
                        onClick={() => updateParams({ page: page <= 1 ? null : String(page) })}
                      >
                        Önceki
                      </button>
                      <button
                        type="button"
                        className="cdl-btn cdl-btn-sm"
                        disabled={page + 1 >= totalPages || loading}
                        onClick={() => updateParams({ page: String(page + 2) })}
                      >
                        Sonraki
                      </button>
                    </div>
                  </div>
                </footer>
              </>
            )}
          </section>

          {selectedId ? (
            <CampaignInspector
              campaignId={selectedId}
              canPrev={selectedIdx > 0}
              canNext={selectedIdx >= 0 && selectedIdx < items.length - 1}
              onPrev={() => {
                if (selectedIdx > 0) selectCampaign(items[selectedIdx - 1].id);
              }}
              onNext={() => {
                if (selectedIdx >= 0 && selectedIdx < items.length - 1) {
                  selectCampaign(items[selectedIdx + 1].id);
                }
              }}
              onClose={() => selectCampaign(null)}
              onChanged={patchItem}
              onToast={showToast}
            />
          ) : null}
        </>
      )}

      <CommToast toast={toast} />
    </div>
  );
}
