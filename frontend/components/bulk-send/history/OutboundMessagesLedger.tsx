"use client";

import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronRight,
  Clock,
  Copy,
  MessageSquare,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";

import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import { AppDatePicker } from "@/components/ui";
import {
  type OutboundMessageItem,
  type OutboundMessagesSummary,
  type OutboundModuleFacet,
  type WhatsAppAccount,
  communicationPortalPaths,
  fetchOutboundMessages,
} from "@/lib/communication-api";
import { formatPhone } from "@/lib/phone-format";

import type { BulkSendMode } from "../useBulkSendDraft";
import {
  buildErrorHint,
  contactRoleLabel,
  formatDateTimeExact,
  formatDateTimeShort,
  formatRelativeTr,
  lineMeta,
  messageStatusMeta,
  sourceModuleLabel,
} from "./history-utils";

const PAGE_SIZE_OPTIONS = [
  { value: "25", label: "25" },
  { value: "50", label: "50" },
  { value: "100", label: "100" },
];

const MSG_STATUS_FILTERS: Array<{ key: string; label: string; statuses: string[] }> = [
  { key: "all", label: "Tümü", statuses: [] },
  { key: "read", label: "Okundu", statuses: ["READ"] },
  { key: "delivered", label: "İletildi", statuses: ["DELIVERED"] },
  { key: "sent", label: "Gönderildi", statuses: ["SENT"] },
  { key: "pending", label: "Bekliyor", statuses: ["PENDING", "SENDING"] },
  { key: "failed", label: "Başarısız", statuses: ["FAILED"] },
];

interface Props {
  mode: BulkSendMode;
  accounts: WhatsAppAccount[];
  refreshTick: number;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
  onLoadingChange?: (busy: boolean) => void;
}

export default function OutboundMessagesLedger({
  mode,
  accounts,
  refreshTick,
  onToast,
  onLoadingChange,
}: Props) {
  const paths = communicationPortalPaths(mode);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const statusKey = params.get("m_status") || "all";
  const sourceModule = params.get("m_mod") || "";
  const accountId = params.get("m_acc") || "";
  const dateFrom = params.get("m_from") || "";
  const dateTo = params.get("m_to") || "";
  const urlQ = params.get("m_q") || "";
  const page = Math.max(0, Number(params.get("m_page") || "1") - 1);
  const rawSize = Number(params.get("m_size") || "25");
  const pageSize = rawSize === 50 || rawSize === 100 ? rawSize : 25;

  const [qInput, setQInput] = useState(urlQ);
  const [items, setItems] = useState<OutboundMessageItem[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<OutboundMessagesSummary>({
    total: 0, sent: 0, delivered: 0, read: 0, failed: 0, pending: 0,
    delivery_rate: 0, read_rate: 0, fail_rate: 0,
  });
  const [modules, setModules] = useState<OutboundModuleFacet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<OutboundMessageItem | null>(null);
  const [dateOpen, setDateOpen] = useState(false);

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

  // URL arama parametresini input ile senkron tut
  useEffect(() => {
    setQInput(urlQ);
  }, [urlQ]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const trimmed = qInput.trim();
      if (trimmed !== urlQ) {
        updateParams({ m_q: trimmed || null, m_page: null });
      }
    }, 300);
    return () => window.clearTimeout(id);
  }, [qInput, urlQ, updateParams]);

  useEffect(() => {
    if (!dateOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setDateOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDateOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [dateOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (selected) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const statuses = useMemo(
    () => MSG_STATUS_FILTERS.find((f) => f.key === statusKey)?.statuses ?? [],
    [statusKey],
  );

  const load = useCallback(async () => {
    const mySeq = ++seq.current;
    setLoading(true);
    onLoadingChange?.(true);
    setError(null);
    try {
      const res = await fetchOutboundMessages({
        limit: pageSize,
        offset: page * pageSize,
        status: statuses.length ? statuses : undefined,
        source_module: sourceModule || undefined,
        channel_config_id: accountId || undefined,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        q: urlQ || undefined,
      });
      if (mySeq !== seq.current) return;
      setItems(res.messages);
      setTotal(res.total);
      setSummary(res.summary);
      setModules(res.source_modules);
    } catch (err) {
      if (mySeq === seq.current) {
        setError(err instanceof Error ? err.message : "Otomatik ve tekil mesajlar yüklenemedi.");
      }
    } finally {
      if (mySeq === seq.current) {
        setLoading(false);
        onLoadingChange?.(false);
      }
    }
  }, [page, pageSize, statuses, sourceModule, accountId, dateFrom, dateTo, urlQ, onLoadingChange]);

  useEffect(() => {
    void load();
  }, [load, refreshTick]);

  const moduleOptions = useMemo(
    () => [
      { value: "", label: "Tüm modüller" },
      ...modules.map((m) => ({
        value: m.key,
        label: `${sourceModuleLabel(m.key)} (${m.count.toLocaleString("tr-TR")})`,
      })),
    ],
    [modules],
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

  const activeDateCount = [dateFrom, dateTo].filter(Boolean).length;
  const hasAnyFilter = Boolean(
    statusKey !== "all" || sourceModule || accountId || dateFrom || dateTo || urlQ,
  );
  const resetFilters = () => {
    setQInput("");
    updateParams({
      m_status: null, m_mod: null, m_acc: null, m_from: null, m_to: null, m_q: null, m_page: null,
    });
  };

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rangeStart = total === 0 ? 0 : page * pageSize + 1;
  const rangeEnd = Math.min(total, page * pageSize + items.length);

  return (
    <>
      <section className="cdl-telemetry" aria-label="Otomatik ve tekil mesaj özeti">
        <div className="cdl-metric">
          <span className="cdl-metric-label">Toplam mesaj</span>
          <span className="cdl-metric-val">{summary.total.toLocaleString("tr-TR")}</span>
          <span className="cdl-metric-sub">{hasAnyFilter ? "Filtreli toplam" : "Kampanya dışı"}</span>
        </div>
        <div className="cdl-metric is-ok">
          <span className="cdl-metric-label">İletim oranı</span>
          <span className="cdl-metric-val">{summary.sent > 0 ? `%${summary.delivery_rate}` : "—"}</span>
          <span className="cdl-metric-sub">
            {summary.delivered.toLocaleString("tr-TR")} / {summary.sent.toLocaleString("tr-TR")}
          </span>
        </div>
        <div className="cdl-metric is-read">
          <span className="cdl-metric-label">Okunma oranı</span>
          <span className="cdl-metric-val">{summary.sent > 0 ? `%${summary.read_rate}` : "—"}</span>
          <span className="cdl-metric-sub">{summary.read.toLocaleString("tr-TR")} okundu</span>
        </div>
        <div className="cdl-metric">
          <span className="cdl-metric-label">Bekleyen</span>
          <span className="cdl-metric-val">{summary.pending.toLocaleString("tr-TR")}</span>
          <span className="cdl-metric-sub">Kuyrukta / gönderiliyor</span>
        </div>
        <button
          type="button"
          className={`cdl-metric cdl-metric-span${summary.failed > 0 ? " is-warn" : ""}`}
          onClick={() =>
            updateParams({ m_status: statusKey === "failed" ? null : "failed", m_page: null })
          }
          title="Başarısız mesajları filtrele"
        >
          <span className="cdl-metric-label">Başarısız</span>
          <span className="cdl-metric-val">{summary.failed.toLocaleString("tr-TR")}</span>
          <span className="cdl-metric-sub">
            {summary.total > 0 ? `%${summary.fail_rate}` : "Hata yok"}
          </span>
        </button>
      </section>

      <section className="cdl-shell" aria-label="Otomatik ve tekil mesajlar">
        <div className="cdl-toolbar">
          <div className="cdl-toolbar-row">
            <div className="cdl-search-wrap">
              <Search size={15} className="cdl-search-icon" aria-hidden="true" />
              <input
                ref={searchRef}
                className="cdl-search"
                placeholder="Alıcı, telefon veya mesaj içeriğinde ara…"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                aria-label="Mesaj ara"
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
              {modules.length > 0 ? (
                <div style={{ minWidth: 190 }}>
                  <AuraSelect
                    value={sourceModule}
                    options={moduleOptions}
                    onChange={(v) => updateParams({ m_mod: v || null, m_page: null })}
                    size="sm"
                    placeholder="Tüm modüller"
                    ariaLabel="Kaynak modül filtresi"
                  />
                </div>
              ) : null}

              {accounts.length > 1 ? (
                <div style={{ minWidth: 165 }}>
                  <AuraSelect
                    value={accountId}
                    options={accountOptions}
                    onChange={(v) => updateParams({ m_acc: v || null, m_page: null })}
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
                  onClick={() => setDateOpen((v) => !v)}
                  aria-expanded={dateOpen}
                >
                  <SlidersHorizontal size={13} />
                  Tarih
                  {activeDateCount > 0 ? <span className="cdl-filter-dot">{activeDateCount}</span> : null}
                </button>
                {dateOpen ? (
                  <div className="cdl-filter-popover" role="dialog" aria-label="Tarih aralığı">
                    <label>
                      Başlangıç tarihi
                      <AppDatePicker
                        value={dateFrom || null}
                        onChange={(iso) => updateParams({ m_from: iso || null, m_page: null })}
                        placeholder="GG.AA.YYYY"
                        size="small"
                      />
                    </label>
                    <label>
                      Bitiş tarihi
                      <AppDatePicker
                        value={dateTo || null}
                        onChange={(iso) => updateParams({ m_to: iso || null, m_page: null })}
                        placeholder="GG.AA.YYYY"
                        size="small"
                      />
                    </label>
                    <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 4 }}>
                      <button
                        type="button"
                        className="cdl-clear-all"
                        onClick={() => updateParams({ m_from: null, m_to: null, m_page: null })}
                      >
                        Tarihi temizle
                      </button>
                      <button
                        type="button"
                        className="cdl-btn cdl-btn-primary cdl-btn-sm"
                        onClick={() => setDateOpen(false)}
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
              <div className="cdl-seg-tabs" role="tablist" aria-label="Mesaj durum filtresi">
                {MSG_STATUS_FILTERS.map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={statusKey === f.key}
                    className={`cdl-seg-tab${statusKey === f.key ? " is-on" : ""}`}
                    onClick={() =>
                      updateParams({ m_status: f.key === "all" ? null : f.key, m_page: null })
                    }
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {hasAnyFilter ? (
              <div className="cdl-active-chips">
                {sourceModule ? (
                  <span className="cdl-active-chip">
                    {sourceModuleLabel(sourceModule)}
                    <button
                      type="button"
                      onClick={() => updateParams({ m_mod: null, m_page: null })}
                      aria-label="Modül filtresini kaldır"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ) : null}
                {dateFrom ? (
                  <span className="cdl-active-chip">
                    <Calendar size={11} /> {dateFrom} sonrası
                    <button type="button" onClick={() => updateParams({ m_from: null, m_page: null })}>
                      <X size={11} />
                    </button>
                  </span>
                ) : null}
                {dateTo ? (
                  <span className="cdl-active-chip">
                    <Calendar size={11} /> {dateTo} öncesi
                    <button type="button" onClick={() => updateParams({ m_to: null, m_page: null })}>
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

        {error ? (
          <div style={{ padding: 14 }}>
            <div className="cdl-alert tone-bad">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          </div>
        ) : null}

        {loading && items.length === 0 ? (
          <div className="cdl-skel-rows">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="cdl-skeleton" style={{ height: 48, borderRadius: 10 }} />
            ))}
          </div>
        ) : !loading && items.length === 0 ? (
          <div className="cdl-state-box">
            <div className="cdl-state-icon"><MessageSquare size={20} /></div>
            <strong>Mesaj bulunamadı</strong>
            <span>Filtre veya arama ölçütlerini genişleterek yeniden deneyin.</span>
            {hasAnyFilter ? (
              <button type="button" className="cdl-btn cdl-btn-sm" onClick={resetFilters}>
                Filtreleri sıfırla
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="cdl-table-wrap">
              <table className="cdl-table">
                <thead>
                  <tr>
                    <th scope="col">Alıcı &amp; Özet</th>
                    <th scope="col">Kaynak &amp; Hat</th>
                    <th scope="col">Durum</th>
                    <th scope="col" className="cdl-col-creator">Gönderen</th>
                    <th scope="col" className="num">Tarih</th>
                    <th scope="col" aria-label="Detay" />
                  </tr>
                </thead>
                <tbody>
                  {items.map((m) => {
                    const mst = messageStatusMeta(m.status);
                    const line = lineMeta(m.channel_config_name);
                    return (
                      <tr
                        key={m.id}
                        className={`cdl-row${selected?.id === m.id ? " is-selected" : ""}`}
                        onClick={() => setSelected(m)}
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelected(m);
                          }
                        }}
                      >
                        <td className="cdl-col-title">
                          <div className="cdl-row-title">
                            {m.contact_name || (m.phone ? formatPhone(m.phone) : "İsimsiz")}
                            {m.student_name && m.student_name !== m.contact_name ? (
                              <span style={{ fontWeight: 400, color: "var(--cdl-muted)", marginLeft: 6, fontSize: 12 }}>
                                ({m.student_name})
                              </span>
                            ) : null}
                          </div>
                          <div className="cdl-row-sub">
                            <span className="cdl-msg-snippet">
                              {m.status === "FAILED" && m.failed_reason_short
                                ? m.failed_reason_short
                                : (m.body || "—").replace(/\s+/g, " ")}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="cdl-line-cell">
                            <span className="cdl-mod-tag" style={{ alignSelf: "flex-start" }}>
                              {sourceModuleLabel(m.source_module)}
                            </span>
                            {line ? (
                              <span className="cdl-line-chip" style={{ fontSize: 11.5 }}>
                                <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                                {line.label}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <span className={`cdl-badge tone-${mst.tone}${mst.live ? " is-live" : ""}`}>
                            {mst.label}
                          </span>
                        </td>
                        <td className="cdl-col-creator">
                          <span style={{ fontSize: 12.5, color: "var(--cdl-ink-soft)" }}>
                            {m.sender_name || "Otomatik"}
                          </span>
                        </td>
                        <td className="num" title={formatDateTimeExact(m.created_at)}>
                          <div className="cdl-date-main">{formatRelativeTr(m.created_at)}</div>
                          <div className="cdl-date-sub">{formatDateTimeShort(m.created_at)}</div>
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

            <div className="cdl-mobile-list">
              {items.map((m) => {
                const mst = messageStatusMeta(m.status);
                const line = lineMeta(m.channel_config_name);
                return (
                  <button
                    key={m.id}
                    type="button"
                    className={`cdl-mcard${selected?.id === m.id ? " is-selected" : ""}`}
                    onClick={() => setSelected(m)}
                  >
                    <div className="cdl-mcard-top">
                      <span className="cdl-mcard-title">
                        {m.contact_name || (m.phone ? formatPhone(m.phone) : "İsimsiz")}
                      </span>
                      <span className={`cdl-badge tone-${mst.tone}${mst.live ? " is-live" : ""}`}>
                        {mst.label}
                      </span>
                    </div>
                    <span className="cdl-msg-snippet" style={{ maxWidth: "100%" }}>
                      {m.status === "FAILED" && m.failed_reason_short
                        ? m.failed_reason_short
                        : (m.body || "—").replace(/\s+/g, " ")}
                    </span>
                    <div className="cdl-mcard-meta">
                      <span className="cdl-mod-tag">{sourceModuleLabel(m.source_module)}</span>
                      {line ? (
                        <span className="cdl-line-chip">
                          <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                          {line.label}
                        </span>
                      ) : null}
                      <span>{formatRelativeTr(m.created_at)}</span>
                    </div>
                  </button>
                );
              })}
            </div>

            <footer className="cdl-pager">
              <span>
                {rangeStart.toLocaleString("tr-TR")}–{rangeEnd.toLocaleString("tr-TR")} /{" "}
                {total.toLocaleString("tr-TR")} mesaj
              </span>
              <div className="cdl-pager-right">
                <div className="cdl-pager-size">
                  <span>Sayfa</span>
                  <div style={{ width: 72 }}>
                    <AuraSelect
                      value={String(pageSize)}
                      options={PAGE_SIZE_OPTIONS}
                      onChange={(v) => updateParams({ m_size: v === "25" ? null : v, m_page: null })}
                      size="sm"
                      ariaLabel="Sayfa başına mesaj"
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
                    onClick={() => updateParams({ m_page: page <= 1 ? null : String(page) })}
                  >
                    Önceki
                  </button>
                  <button
                    type="button"
                    className="cdl-btn cdl-btn-sm"
                    disabled={page + 1 >= totalPages || loading}
                    onClick={() => updateParams({ m_page: String(page + 2) })}
                  >
                    Sonraki
                  </button>
                </div>
              </div>
            </footer>
          </>
        )}
      </section>

      {selected ? (
        <OutboundMessageDrawer
          item={selected}
          chatsHref={paths.chats}
          onClose={() => setSelected(null)}
          onToast={onToast}
        />
      ) : null}
    </>
  );
}

function OutboundMessageDrawer({
  item,
  chatsHref,
  onClose,
  onToast,
}: {
  item: OutboundMessageItem;
  chatsHref: string;
  onClose: () => void;
  onToast: (msg: string, tone?: "success" | "error" | "info") => void;
}) {
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
        acquireScrollLock();
    return () => {
      window.removeEventListener("keydown", onKey);
      releaseScrollLock();
    };
  }, [onClose]);

  const copyText = (val: string, key: string, label: string) => {
    if (!val || !navigator?.clipboard) return;
    void navigator.clipboard.writeText(val).then(() => {
      setCopied(key);
      onToast(`${label} kopyalandı.`, "info");
      window.setTimeout(() => setCopied(null), 1500);
    });
  };

  const mst = messageStatusMeta(item.status);
  const line = lineMeta(item.channel_config_name);
  const hint = item.status === "FAILED" ? buildErrorHint(item.failed_reason) : null;
  const events =
    item.status_events && item.status_events.length > 0
      ? item.status_events
      : [
          item.created_at ? { status: "QUEUED", occurred_at: item.created_at } : null,
          item.sent_at ? { status: "SENT", occurred_at: item.sent_at } : null,
          item.delivered_at ? { status: "DELIVERED", occurred_at: item.delivered_at } : null,
          item.read_at ? { status: "READ", occurred_at: item.read_at } : null,
        ].filter((x): x is { status: string; occurred_at: string } => x !== null);

  return createPortal(
    <div className="cdl-drawer-root" role="dialog" aria-modal="true" aria-labelledby="cdl-msg-title">
      <div className="cdl-backdrop" onClick={onClose} aria-hidden="true" />
      <aside className="cdl-drawer">
        <header className="cdl-drawer-head">
          <div className="cdl-drawer-topbar">
            <span className="cdl-mod-tag">{sourceModuleLabel(item.source_module)}</span>
            <button
              type="button"
              className="cdl-btn cdl-btn-icon cdl-btn-sm"
              onClick={onClose}
              aria-label="Kapat"
            >
              <X size={16} />
            </button>
          </div>
          <h2 id="cdl-msg-title" className="cdl-drawer-title">
            {item.contact_name || (item.phone ? formatPhone(item.phone) : "İsimsiz alıcı")}
          </h2>
          <div className="cdl-drawer-meta">
            <span className={`cdl-badge tone-${mst.tone}${mst.live ? " is-live" : ""}`}>
              {mst.label}
            </span>
            {line ? (
              <span className="cdl-line-chip">
                <span className={`cdl-line-dot is-${line.tone}`}>{line.code}</span>
                {line.label}
              </span>
            ) : null}
            <span>{formatDateTimeExact(item.created_at)}</span>
          </div>
          {item.conversation_id ? (
            <div className="cdl-drawer-actions">
              <Link
                href={`${chatsHref}?conversation=${encodeURIComponent(item.conversation_id)}`}
                className="cdl-btn cdl-btn-primary cdl-btn-sm"
              >
                <MessageSquare size={13} />
                Sohbette aç
              </Link>
            </div>
          ) : null}
        </header>

        <div className="cdl-drawer-body">
          {item.status === "FAILED" && item.failed_reason ? (
            <div className="cdl-rec-err">
              <strong>{item.failed_reason_short || item.failed_reason}</strong>
              {item.failed_reason !== item.failed_reason_short ? (
                <span className="cdl-rec-err-hint">{item.failed_reason}</span>
              ) : null}
              {hint ? <span className="cdl-rec-err-hint">{hint}</span> : null}
            </div>
          ) : null}

          <section className="cdl-section">
            <div className="cdl-section-head">
              <h3>Mesaj içeriği</h3>
              <span>{item.message_type || "TEXT"}</span>
            </div>
            <div className="cdl-msg-preview">{item.body || "—"}</div>
          </section>

          {events.length > 0 ? (
            <section className="cdl-section">
              <div className="cdl-section-head">
                <h3>Teslimat zaman çizelgesi</h3>
                <span><Clock size={12} style={{ verticalAlign: "-2px", marginRight: 3 }} />{events.length} olay</span>
              </div>
              <ul className="cdl-timeline" style={{ margin: 0 }}>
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
            </section>
          ) : null}

          <section className="cdl-section">
            <div className="cdl-section-head">
              <h3>Kayıt detayları</h3>
            </div>
            <dl className="cdl-kv-grid">
              <div>
                <dt>Alıcı türü</dt>
                <dd>{contactRoleLabel(item.contact_type)}</dd>
              </div>
              <div>
                <dt>Öğrenci</dt>
                <dd>{item.student_name || "—"}</dd>
              </div>
              <div>
                <dt>Telefon</dt>
                <dd style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <span>{item.phone ? formatPhone(item.phone) : "—"}</span>
                  {item.phone ? (
                    <button
                      type="button"
                      className="cdl-copy-inline"
                      onClick={() => copyText(item.phone, "ph", "Telefon")}
                      aria-label="Telefonu kopyala"
                    >
                      {copied === "ph" ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Gönderen</dt>
                <dd>{item.sender_name || "Otomatik modül"}</dd>
              </div>
              {item.attempt_count > 0 ? (
                <div>
                  <dt>Deneme sayısı</dt>
                  <dd>{item.attempt_count}</dd>
                </div>
              ) : null}
              {item.provider_message_id ? (
                <div style={{ gridColumn: "1 / -1" }}>
                  <dt>WhatsApp Message ID</dt>
                  <dd style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className="cdl-mono" style={{ wordBreak: "break-all" }}>
                      {item.provider_message_id}
                    </span>
                    <button
                      type="button"
                      className="cdl-copy-inline"
                      onClick={() => copyText(item.provider_message_id, "wid", "Message ID")}
                      aria-label="Message ID kopyala"
                    >
                      {copied === "wid" ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>
        </div>
      </aside>
    </div>,
    document.body,
  );
}
