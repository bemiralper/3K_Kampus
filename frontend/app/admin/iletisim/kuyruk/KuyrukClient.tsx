"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ListTodo } from "lucide-react";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import {
  CommConfirmDialog,
  CommToast,
  CommunicationPageShell,
  useCommToast,
  type CommConfirmState,
} from "@/components/communication";
import "@/components/communication/communication.css";
import "../panel/iletisim-panel.css";
import "./kuyruk.css";
import { createCoalescedRefresh } from "@/lib/coalesced-refresh";
import { useAuth } from "@/lib/contexts/AuthContext";
import { formatPhone } from "@/lib/phone-format";
import {
  archiveOldQueueFailures,
  bulkQueueAction,
  cancelQueueItem,
  communicationPortalPaths,
  fetchAccessibleWhatsAppAccounts,
  fetchOutboundQueue,
  formatMessageStatus,
  messageStatusBadgeClass,
  OutboundQueueItem,
  OutboundQueueScope,
  retryQueueItem,
  WhatsAppAccount,
  type InboxPortal,
} from "@/lib/communication-api";

const PAGE_SIZE = 40;
const REFRESH_MS = 15_000;
const CONTEXT_STORAGE_KEYS = new Set([
  "3k_active_kurum",
  "3k_active_sube",
  "3k_active_egitim_yili",
]);

const STATUS_OPTIONS = [
  { value: "", label: "Tüm durumlar" },
  { value: "PENDING", label: "Bekliyor" },
  { value: "SENDING", label: "Gönderiliyor" },
  { value: "FAILED", label: "Başarısız" },
];
const VALID_STATUS_VALUES = new Set(STATUS_OPTIONS.map((opt) => opt.value));

function parseInitialStatus(raw: string | null): string {
  const normalized = (raw || "").toUpperCase();
  return VALID_STATUS_VALUES.has(normalized) ? normalized : "";
}

function parseInitialScope(raw: string | null): OutboundQueueScope {
  if (raw === "archive" || raw === "all" || raw === "live") return raw;
  return "live";
}

function stripWhatsAppMarkdown(text: string): string {
  return text
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~([^~\n]+)~/g, "$1")
    .replace(/```([^`]+)```/g, "$1")
    .replace(/(^|\s)[*~]+(?=\S)/g, "$1")
    .replace(/(?<=\S)[*~]+(?=\s|$|[.,!?:;…])/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("tr-TR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function formatClock(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleTimeString("tr-TR", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

function nextAttemptLabel(iso: string | null, status: string | null): string {
  if (!iso || status !== "PENDING") return "—";
  const at = new Date(iso).getTime();
  const diff = at - Date.now();
  if (Number.isNaN(at)) return "—";
  if (diff <= 0) return "Sırada";
  const min = Math.round(diff / 60000);
  if (min < 60) return `${min} dk sonra`;
  return formatWhen(iso);
}

function studentProfileHref(portal: InboxPortal, studentId: number): string | null {
  if (portal === "muhasebe") return `/muhasebe/ogrenci/liste/${studentId}`;
  if (portal === "admin") return `/ogrenciler/${studentId}`;
  return null;
}

export default function KuyrukClient({
  portal = "admin",
  embedded = false,
  onToast,
}: {
  portal?: InboxPortal;
  embedded?: boolean;
  onToast?: (message: string, tone?: "success" | "error" | "info") => void;
}) {
  const paths = communicationPortalPaths(portal);
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const permissions = user?.permissions;
  const canArchive =
    !!user?.is_superuser
    || !permissions
    || permissions.includes("communication.manage")
    || permissions.includes("sistem.admin");

  const initialScope = parseInitialScope(searchParams.get("scope"));
  const initialStatusRaw = parseInitialStatus(searchParams.get("status"));
  const initialStatus =
    initialScope === "archive" && initialStatusRaw && initialStatusRaw !== "FAILED"
      ? "FAILED"
      : initialStatusRaw;

  const [items, setItems] = useState<OutboundQueueItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [scope, setScope] = useState<OutboundQueueScope>(initialScope);
  const [statusFilter, setStatusFilter] = useState(initialStatus);
  const [accountFilter, setAccountFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [query, setQuery] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [errorKey, setErrorKey] = useState("");
  const [accounts, setAccounts] = useState<WhatsAppAccount[]>([]);
  const [sourceOptions, setSourceOptions] = useState<Array<{ value: string; label: string; count: number }>>([]);
  const [statusCounts, setStatusCounts] = useState({
    pending: 0,
    sending: 0,
    failed: 0,
    failed_live: 0,
    failed_archive: 0,
    retrying: 0,
  });
  const [errorGroups, setErrorGroups] = useState<Array<{ key: string; label: string; short_label?: string; count: number }>>([]);
  const [oldestWait, setOldestWait] = useState<number | null>(null);
  const [generatedAt, setGeneratedAt] = useState("");
  const [liveDays, setLiveDays] = useState(14);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [confirm, setConfirm] = useState<CommConfirmState | null>(null);
  const { toast, show: showInnerToast } = useCommToast();
  const notify = useCallback(
    (message: string, tone: "success" | "error" | "info" = "success") => {
      if (onToast) onToast(message, tone);
      else showInnerToast(message, tone);
    },
    [onToast, showInnerToast],
  );

  useEffect(() => {
    const nextScope = parseInitialScope(searchParams.get("scope"));
    const nextStatusRaw = parseInitialStatus(searchParams.get("status"));
    const nextStatus =
      nextScope === "archive" && nextStatusRaw && nextStatusRaw !== "FAILED"
        ? "FAILED"
        : nextStatusRaw;
    setScope((prev) => (prev === nextScope ? prev : nextScope));
    setStatusFilter((prev) => (prev === nextStatus ? prev : nextStatus));
    setPage(1);
    setErrorKey("");
    setSelectedIds(new Set());
  }, [searchParams]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === debouncedQ) return;
    const id = window.setTimeout(() => {
      setDebouncedQ(trimmed);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [query, debouncedQ]);

  const reqSeqRef = useRef(0);

  const loadAccounts = useCallback(() => {
    let cancelled = false;
    fetchAccessibleWhatsAppAccounts()
      .then((res) => {
        if (!cancelled) setAccounts(res.accounts || []);
      })
      .catch(() => {
        if (!cancelled) setAccounts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    async (silent = false) => {
      const seq = ++reqSeqRef.current;
      if (!silent) setRefreshing(true);
      try {
        if (!silent) setError(null);
        const data = await fetchOutboundQueue({
          status: statusFilter || undefined,
          channel_config_id: accountFilter || undefined,
          source: sourceFilter || undefined,
          scope,
          q: debouncedQ || undefined,
          error: errorKey || undefined,
          page,
          page_size: PAGE_SIZE,
        });
        if (seq !== reqSeqRef.current) return;
        const nextItems = data.items || [];
        setItems(nextItems);
        setTotal(data.total || 0);
        setStatusCounts({
          pending: data.status_counts?.pending || 0,
          sending: data.status_counts?.sending || 0,
          failed: data.status_counts?.failed || 0,
          failed_live: data.status_counts?.failed_live || 0,
          failed_archive: data.status_counts?.failed_archive || 0,
          retrying: data.status_counts?.retrying || 0,
        });
        setErrorGroups(data.error_groups || []);
        setSourceOptions(data.source_options || []);
        setOldestWait(data.oldest_wait_minutes ?? null);
        setGeneratedAt(data.generated_at || "");
        if (data.live_days) setLiveDays(data.live_days);
        const visibleIds = new Set(nextItems.map((it) => it.id));
        setSelectedIds((prev) => {
          if (!prev.size) return prev;
          const next = new Set<string>();
          prev.forEach((id) => {
            if (visibleIds.has(id)) next.add(id);
          });
          return next.size === prev.size ? prev : next;
        });
      } catch (err) {
        if (seq !== reqSeqRef.current) return;
        if (!silent) {
          setError(err instanceof Error ? err.message : "Kuyruk yüklenemedi");
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
          if (!silent) setRefreshing(false);
        }
      }
    },
    [statusFilter, accountFilter, sourceFilter, page, scope, debouncedQ, errorKey],
  );

  useEffect(() => loadAccounts(), [loadAccounts]);

  // Mevcut tekil SSE kanalından gelen `lms:notifications-refresh` olayı + yedek 15 sn yoklama
  useEffect(() => {
    void load();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, REFRESH_MS);
    const onSseRefresh = createCoalescedRefresh(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 1800);
    window.addEventListener("lms:notifications-refresh", onSseRefresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("lms:notifications-refresh", onSseRefresh);
      onSseRefresh.cancel();
    };
  }, [load]);

  useEffect(() => {
    let cancelAccounts: (() => void) | undefined;
    const refreshContext = () => {
      cancelAccounts?.();
      cancelAccounts = loadAccounts();
      setPage(1);
      setSelectedIds(new Set());
      void load(true);
    };
    const onStorage = (event: StorageEvent) => {
      if (!event.key || CONTEXT_STORAGE_KEYS.has(event.key)) {
        refreshContext();
      }
    };
    window.addEventListener("3k-context-changed", refreshContext);
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAccounts?.();
      window.removeEventListener("3k-context-changed", refreshContext);
      window.removeEventListener("storage", onStorage);
    };
  }, [load, loadAccounts]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const waitHint = useMemo(() => {
    if (oldestWait == null) return "Bekleyen yok";
    if (oldestWait < 60) return `En eski bekleyen ${oldestWait} dk`;
    return `En eski bekleyen ${Math.round(oldestWait / 60)} sa`;
  }, [oldestWait]);

  const statusSelectOptions = useMemo(() => {
    if (scope === "archive") {
      return [
        { value: "", label: "Tüm arşiv" },
        { value: "FAILED", label: "Başarısız" },
      ];
    }
    return STATUS_OPTIONS;
  }, [scope]);

  const accountSelectOptions = useMemo(
    () => [
      { value: "", label: "Tüm hatlar" },
      ...accounts.map((acc) => ({
        value: acc.id,
        label: acc.name || (acc.display_phone ? formatPhone(acc.display_phone) : "Hat"),
      })),
    ],
    [accounts],
  );

  const sourceSelectOptions = useMemo(
    () => [
      { value: "", label: "Tüm kaynaklar" },
      ...sourceOptions.map((opt) => ({
        value: opt.value,
        label: `${opt.label} (${opt.count.toLocaleString("tr-TR")})`,
      })),
    ],
    [sourceOptions],
  );

  const activeErrorGroup = useMemo(
    () => errorGroups.find((g) => g.key === errorKey) || null,
    [errorGroups, errorKey],
  );

  const selectableItems = useMemo(
    () => items.filter((it) => it.can_retry || it.can_cancel),
    [items],
  );
  const allSelectableChecked =
    selectableItems.length > 0 && selectableItems.every((it) => selectedIds.has(it.id));
  const selectedRetryCount = useMemo(
    () => items.filter((it) => selectedIds.has(it.id) && it.can_retry).length,
    [items, selectedIds],
  );
  const selectedCancelCount = useMemo(
    () => items.filter((it) => selectedIds.has(it.id) && it.can_cancel).length,
    [items, selectedIds],
  );

  const toggleSelectAll = () => {
    if (allSelectableChecked) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(selectableItems.map((it) => it.id)));
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const changeScope = (next: OutboundQueueScope) => {
    setScope(next);
    setPage(1);
    setErrorKey("");
    setSelectedIds(new Set());
    if (next === "archive" && statusFilter && statusFilter !== "FAILED") {
      setStatusFilter("FAILED");
    }
  };

  const resetFilters = () => {
    setScope("live");
    setStatusFilter("");
    setAccountFilter("");
    setSourceFilter("");
    setQuery("");
    setDebouncedQ("");
    setErrorKey("");
    setSelectedIds(new Set());
    setPage(1);
  };

  const runAction = async (
    id: string,
    fn: (id: string) => Promise<{ success?: boolean; error?: string }>,
    successText: string,
  ) => {
    setBusyId(id);
    try {
      const res = await fn(id);
      if (res && res.success === false && res.error) throw new Error(res.error);
      setError(null);
      notify(successText, "success");
      await load(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "İşlem başarısız";
      setError(message);
      notify(message, "error");
    } finally {
      setBusyId(null);
    }
  };

  const runBulkAction = async (action: "retry" | "cancel") => {
    const targetIds = items
      .filter((it) => selectedIds.has(it.id) && (action === "retry" ? it.can_retry : it.can_cancel))
      .map((it) => it.id);
    if (!targetIds.length) return;
    setBulkBusy(true);
    try {
      const res = await bulkQueueAction(targetIds, action);
      setError(null);
      setSelectedIds(new Set());
      const actionText = action === "retry" ? "yeniden kuyruğa alındı" : "iptal edildi";
      if (res.skipped > 0) {
        notify(
          `${res.succeeded} kayıt ${actionText}, ${res.skipped} kayıt atlandı.`,
          res.succeeded > 0 ? "info" : "error",
        );
      } else {
        notify(`${res.succeeded} kayıt ${actionText}.`, "success");
      }
      await load(true);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Toplu işlem başarısız";
      setError(message);
      notify(message, "error");
    } finally {
      setBulkBusy(false);
    }
  };

  const askBulkRetry = () => {
    setConfirm({
      title: "Seçili mesajları tekrar dene",
      description: `${selectedRetryCount} başarısız kayıt yeniden kuyruğa alınacak. Belirsiz veya kilitli kayıtlar otomatik atlanır.`,
      confirmLabel: `Tekrar dene (${selectedRetryCount})`,
      onConfirm: () => runBulkAction("retry"),
    });
  };

  const askBulkCancel = () => {
    setConfirm({
      title: "Seçili mesajları iptal et",
      description: `${selectedCancelCount} bekleyen kayıt iptal edilecek. Bu işlem geri alınamaz.`,
      confirmLabel: `İptal et (${selectedCancelCount})`,
      danger: true,
      onConfirm: () => runBulkAction("cancel"),
    });
  };

  const askRetry = (item: OutboundQueueItem) => {
    const label = item.contact_name || formatPhone(item.contact_phone) || "Bu alıcı";
    setConfirm({
      title: "Mesajı tekrar dene",
      description: `${label} için mesaj yeniden kuyruğa alınacak.`,
      confirmLabel: "Tekrar dene",
      onConfirm: () => runAction(item.id, retryQueueItem, "Mesaj yeniden kuyruğa alındı."),
    });
  };

  const askCancel = (item: OutboundQueueItem) => {
    const label = item.contact_name || formatPhone(item.contact_phone) || "Bu alıcı";
    setConfirm({
      title: "Mesajı iptal et",
      description: `${label} için bekleyen mesaj gönderilmeyecek. Bu işlem geri alınamaz.`,
      confirmLabel: "İptal et",
      danger: true,
      onConfirm: () => runAction(item.id, cancelQueueItem, "Mesaj iptal edildi."),
    });
  };

  const archiveOld = async () => {
    setArchiving(true);
    try {
      const res = await archiveOldQueueFailures(liveDays);
      setError(null);
      setSelectedIds(new Set());
      await load();
      if (res.deleted === 0) notify("Arşivlenecek eski hata yok.", "info");
      else notify(`${res.deleted} eski hata kaydı temizlendi.`, "success");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Arşivlenemedi";
      setError(message);
      notify(message, "error");
    } finally {
      setArchiving(false);
    }
  };

  const askArchiveOld = () => {
    setConfirm({
      title: "Eski hataları temizle",
      description: `${liveDays} günden eski başarısız kuyruk kayıtları listeden silinecek. Mesaj geçmişi sohbette kalır.`,
      confirmLabel: `Temizle (${statusCounts.failed_archive})`,
      danger: true,
      onConfirm: () => archiveOld(),
    });
  };

  const isAllActive =
    scope === "live"
    && statusFilter === ""
    && !errorKey
    && !accountFilter
    && !sourceFilter
    && !debouncedQ;

  const content = (
    <>
      <div className="qpage ipanel">
        {embedded && (
          <div className="comm-dash-refresh qpage-head-bar">
            <span className="ipanel-live">
              <i aria-hidden="true" className={`ipanel-dot${refreshing ? " is-busy" : ""}`} />
              {generatedAt ? `Canlı · ${formatClock(generatedAt)}` : "15 sn"}
            </span>
            <button
              type="button"
              className="comm-btn-secondary"
              onClick={() => void load()}
              disabled={refreshing}
            >
              Yenile
            </button>
          </div>
        )}

        {error && (
          <div className="comm-alert comm-alert-danger" role="alert">
            {error}
          </div>
        )}

        <div className="qpage-kpis">
          <button
            type="button"
            className={`ipanel-kpi qpage-kpi qpage-kpi-accent-amber${scope === "live" && statusFilter === "PENDING" ? " is-active" : ""}`}
            aria-pressed={scope === "live" && statusFilter === "PENDING"}
            onClick={() => {
              setScope("live");
              setStatusFilter("PENDING");
              setErrorKey("");
              setSelectedIds(new Set());
              setPage(1);
            }}
          >
            <div className="ipanel-kpi-label">Bekliyor</div>
            <div className="ipanel-kpi-value">{statusCounts.pending.toLocaleString("tr-TR")}</div>
            <div className="ipanel-kpi-meta">{waitHint}</div>
          </button>

          <button
            type="button"
            className={`ipanel-kpi qpage-kpi qpage-kpi-accent-sky${scope === "live" && statusFilter === "SENDING" ? " is-active" : ""}`}
            aria-pressed={scope === "live" && statusFilter === "SENDING"}
            onClick={() => {
              setScope("live");
              setStatusFilter("SENDING");
              setErrorKey("");
              setSelectedIds(new Set());
              setPage(1);
            }}
          >
            <div className="ipanel-kpi-label">Gönderiliyor</div>
            <div className="ipanel-kpi-value">{statusCounts.sending.toLocaleString("tr-TR")}</div>
            <div className="ipanel-kpi-meta">{statusCounts.retrying.toLocaleString("tr-TR")} yeniden deneme</div>
          </button>

          <button
            type="button"
            className={`ipanel-kpi qpage-kpi qpage-kpi-accent-rose${scope === "live" && statusFilter === "FAILED" ? " is-active" : ""}`}
            aria-pressed={scope === "live" && statusFilter === "FAILED"}
            onClick={() => {
              setScope("live");
              setStatusFilter("FAILED");
              setErrorKey("");
              setSelectedIds(new Set());
              setPage(1);
            }}
          >
            <div className="ipanel-kpi-label">Son {liveDays} gün hata</div>
            <div className="ipanel-kpi-value">{statusCounts.failed_live.toLocaleString("tr-TR")}</div>
            <div className="ipanel-kpi-meta">Operasyon listesi</div>
          </button>

          <button
            type="button"
            className={`ipanel-kpi qpage-kpi qpage-kpi-accent-slate${scope === "archive" ? " is-active" : ""}`}
            aria-pressed={scope === "archive"}
            onClick={() => changeScope("archive")}
          >
            <div className="ipanel-kpi-label">Eski hatalar</div>
            <div className="ipanel-kpi-value">{statusCounts.failed_archive.toLocaleString("tr-TR")}</div>
            <div className="ipanel-kpi-meta">{liveDays}+ gün, arşiv</div>
          </button>

          <button
            type="button"
            className={`ipanel-kpi qpage-kpi qpage-kpi-accent-blue${isAllActive ? " is-active" : ""}`}
            aria-pressed={isAllActive}
            onClick={resetFilters}
          >
            <div className="ipanel-kpi-label">Toplam kuyruk</div>
            <div className="ipanel-kpi-value">
              {(statusCounts.pending + statusCounts.sending + statusCounts.failed).toLocaleString("tr-TR")}
            </div>
            <div className="ipanel-kpi-meta">Filtreleri sıfırla</div>
          </button>
        </div>

        <div className="qpage-tabs" role="tablist" aria-label="Kuyruk görünümü">
          <button
            type="button"
            role="tab"
            aria-selected={scope === "live"}
            className={`qpage-tab${scope === "live" ? " is-on" : ""}`}
            onClick={() => changeScope("live")}
          >
            Aktif kuyruk
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === "archive"}
            className={`qpage-tab${scope === "archive" ? " is-on" : ""}`}
            onClick={() => changeScope("archive")}
          >
            Eski hatalar ({statusCounts.failed_archive.toLocaleString("tr-TR")})
          </button>
        </div>

        {scope === "archive" && (
          <div className="comm-alert qpage-archive-banner">
            <span>
              {liveDays} günden eski başarısız kayıtlar operasyonu şişirmesin diye burada durur.
              Mesaj geçmişi sohbette kalır
              {canArchive ? "; isterseniz kuyruk satırlarını temizleyebilirsiniz." : "."}
            </span>
            {canArchive && (
              <button
                type="button"
                className="comm-btn-secondary"
                onClick={askArchiveOld}
                disabled={archiving || !statusCounts.failed_archive}
              >
                {archiving ? "Temizleniyor…" : `Eski hataları temizle (${statusCounts.failed_archive})`}
              </button>
            )}
          </div>
        )}

        {errorGroups.length > 0 && (
          <>
            <div className="qpage-groups" role="group" aria-label="Hata türü filtreleri">
              {errorGroups.map((group) => (
                <button
                  key={group.key}
                  type="button"
                  title={group.label}
                  aria-pressed={errorKey === group.key}
                  className={`qpage-group${errorKey === group.key ? " is-on" : ""}`}
                  onClick={() => {
                    setErrorKey((prev) => (prev === group.key ? "" : group.key));
                    setSelectedIds(new Set());
                    setPage(1);
                  }}
                >
                  {group.short_label || group.label} · {group.count.toLocaleString("tr-TR")}
                </button>
              ))}
            </div>
            {activeErrorGroup && (
              <div className="qpage-group-detail" role="note">
                <strong>Seçili hata detayı:</strong> {activeErrorGroup.label}
              </div>
            )}
          </>
        )}

        <div className="qpage-toolbar">
          <div className="qpage-filters">
            <input
              type="search"
              aria-label="Telefon, ad veya hata ara"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Telefon, ad veya hata ara"
            />
            <div className="qpage-select-wrap">
              <AuraSelect
                value={statusFilter}
                options={statusSelectOptions}
                ariaLabel="Durum filtresi"
                size="sm"
                onChange={(val) => {
                  setStatusFilter(val);
                  setSelectedIds(new Set());
                  setPage(1);
                }}
              />
            </div>
            <div className="qpage-select-wrap">
              <AuraSelect
                value={accountFilter}
                options={accountSelectOptions}
                ariaLabel="Hat filtresi"
                size="sm"
                onChange={(val) => {
                  setAccountFilter(val);
                  setSelectedIds(new Set());
                  setPage(1);
                }}
              />
            </div>
            {sourceOptions.length > 0 && (
              <div className="qpage-select-wrap">
                <AuraSelect
                  value={sourceFilter}
                  options={sourceSelectOptions}
                  ariaLabel="Kaynak filtresi"
                  size="sm"
                  onChange={(val) => {
                    setSourceFilter(val);
                    setSelectedIds(new Set());
                    setPage(1);
                  }}
                />
              </div>
            )}
          </div>
        </div>

        {selectedIds.size > 0 && (
          <div className="qpage-bulk-bar" role="region" aria-label="Toplu kuyruk işlemleri">
            <strong>{selectedIds.size.toLocaleString("tr-TR")} kayıt seçildi</strong>
            <div className="qpage-bulk-actions">
              {selectedRetryCount > 0 && (
                <button
                  type="button"
                  className="comm-btn-primary"
                  disabled={bulkBusy}
                  onClick={askBulkRetry}
                >
                  Tekrar dene ({selectedRetryCount})
                </button>
              )}
              {selectedCancelCount > 0 && (
                <button
                  type="button"
                  className="comm-btn-secondary comm-btn-danger"
                  disabled={bulkBusy}
                  onClick={askBulkCancel}
                >
                  İptal et ({selectedCancelCount})
                </button>
              )}
              <button
                type="button"
                className="comm-btn-secondary"
                disabled={bulkBusy}
                onClick={() => setSelectedIds(new Set())}
              >
                Seçimi temizle
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="qpage-kpis" role="status" aria-busy="true" aria-label="Kuyruk yükleniyor">
            {[0, 1, 2].map((i) => <div key={i} className="ipanel-skel" />)}
          </div>
        ) : items.length === 0 ? (
          <div className="ipanel-card qpage-empty-card">
            <div className="ipanel-empty">
              {scope === "archive" ? "Eski hata arşivi boş." : "Aktif kuyrukta mesaj yok."}
            </div>
          </div>
        ) : (
          <div className="ipanel-card qpage-card-flush">
            <div className="comm-table-wrap qpage-table-wrap">
              <table className="qpage-table" aria-label="Mesaj kuyruğu tablosu">
                <thead>
                  <tr>
                    <th scope="col" className="qpage-col-check">
                      <input
                        type="checkbox"
                        className="qpage-check"
                        aria-label="Bu sayfadaki uygun kayıtların tümünü seç"
                        checked={allSelectableChecked}
                        disabled={!selectableItems.length}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th scope="col">Durum</th>
                    <th scope="col">Kişi</th>
                    <th scope="col" className="qpage-col-source">Kaynak</th>
                    <th scope="col" className="qpage-col-account">Hat</th>
                    <th scope="col">Mesaj</th>
                    <th scope="col">Deneme</th>
                    <th scope="col">Hata / sıradaki</th>
                    <th scope="col">İşlemler</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => {
                    const formattedPhone = item.contact_phone ? formatPhone(item.contact_phone) : "";
                    const cleanPreview = item.body_preview ? stripWhatsAppMarkdown(item.body_preview) : "";
                    const selectable = Boolean(item.can_retry || item.can_cancel);
                    const profileId = item.ogrenci_id || item.linked_ogrenci_id || null;
                    const profileHref = profileId ? studentProfileHref(portal, profileId) : null;
                    return (
                      <tr key={item.id}>
                        <td data-label="" className="qpage-cell-check">
                          <input
                            type="checkbox"
                            className="qpage-check"
                            aria-label={`${item.contact_name || formattedPhone || "Kayıt"} seç`}
                            checked={selectedIds.has(item.id)}
                            disabled={!selectable}
                            onChange={() => toggleSelectRow(item.id)}
                          />
                        </td>
                        <td data-label="Durum" className="qpage-cell-status">
                          <span className={`comm-status-badge ${messageStatusBadgeClass(item.status)}`}>
                            {formatMessageStatus(item.status)}
                          </span>
                          <div className="qpage-when-sub">{formatWhen(item.created_at)}</div>
                        </td>
                        <td data-label="Kişi" className="qpage-cell-primary">
                          <div className="qpage-who">
                            <strong>{item.contact_name || formattedPhone || "—"}</strong>
                            <span>{item.contact_name ? formattedPhone : ""}</span>
                          </div>
                        </td>
                        <td data-label="Kaynak" className="qpage-col-source">
                          <div>{item.source_label || "Manuel"}</div>
                          {item.campaign_id && (
                            <Link href={paths.campaign(item.campaign_id)} className="ipanel-link">
                              {item.campaign_title || "Kampanya"}
                            </Link>
                          )}
                        </td>
                        <td data-label="Hat" className="qpage-col-account">
                          {item.channel_config_name || "—"}
                        </td>
                        <td data-label="Mesaj" className="qpage-cell-body qpage-body-cell">
                          {cleanPreview || "—"}
                        </td>
                        <td data-label="Deneme">
                          {item.attempt_count}/{item.max_attempts || 5}
                        </td>
                        <td data-label="Hata / sıradaki">
                          {item.last_error ? (
                            <div className="qpage-err">{item.last_error}</div>
                          ) : (
                            <span className="qpage-next-label">
                              {nextAttemptLabel(item.next_attempt_at, item.status)}
                            </span>
                          )}
                        </td>
                        <td data-label="" className="qpage-cell-actions">
                          <div className="qpage-actions">
                            {item.can_retry && (
                              <button
                                type="button"
                                className="retry"
                                disabled={busyId === item.id || bulkBusy}
                                onClick={() => askRetry(item)}
                              >
                                {busyId === item.id ? "…" : "Tekrar dene"}
                              </button>
                            )}
                            {item.can_cancel && (
                              <button
                                type="button"
                                className="cancel"
                                disabled={busyId === item.id || bulkBusy}
                                onClick={() => askCancel(item)}
                              >
                                İptal
                              </button>
                            )}
                            {item.conversation_id && (
                              <Link
                                href={`${paths.chats}?conversation=${item.conversation_id}`}
                                className="ipanel-link"
                              >
                                Sohbet
                              </Link>
                            )}
                            {profileHref && (
                              <Link href={profileHref} className="ipanel-link" title="Öğrenci 360° profili">
                                360°
                              </Link>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="comm-pagination">
              <span>
                {scope === "archive" ? "Arşiv" : "Aktif"} · {total.toLocaleString("tr-TR")} kayıt — Sayfa {page}/{totalPages}
              </span>
              <div className="qpage-pager-btns">
                <button
                  type="button"
                  className="comm-btn-secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Önceki
                </button>
                <button
                  type="button"
                  className="comm-btn-secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Sonraki
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <CommConfirmDialog
        state={confirm}
        busy={Boolean(busyId) || bulkBusy || archiving}
        onClose={() => setConfirm(null)}
      />
      {!onToast && <CommToast toast={toast} />}
    </>
  );

  if (embedded) return content;

  return (
    <CommunicationPageShell
      title="Mesaj Kuyruğu"
      subtitle="Bekleyen gönderimler, son hatalar ve eski hata arşivi"
      icon={<ListTodo size={20} strokeWidth={2} />}
      maxWidth="full"
      breadcrumbs={[
        { label: portal === "muhasebe" ? "WhatsApp" : "İletişim", href: paths.home },
        { label: "Mesaj Kuyruğu" },
      ]}
      actions={
        <div className="comm-dash-refresh">
          <span className="ipanel-live">
            <i aria-hidden="true" className={`ipanel-dot${refreshing ? " is-busy" : ""}`} />
            {generatedAt ? `Canlı · ${formatClock(generatedAt)}` : "15 sn"}
          </span>
          <button
            type="button"
            className="comm-btn-secondary"
            onClick={() => void load()}
            disabled={refreshing}
          >
            Yenile
          </button>
        </div>
      }
    >
      {content}
    </CommunicationPageShell>
  );
}
