"use client";

import { useState, useEffect, useCallback, useRef, type KeyboardEvent as ReactKeyboardEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowUpDown,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Filter,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import CoachActionSheet from "@/components/coach/CoachActionSheet";
import {
  fetchAssignments,
  fetchAssignmentsStats,
  assignAssignment,
  openAssignmentForCoach,
  setAssignmentControlDate,
  bulkOpenAssignmentsForCoach,
  bulkSetAssignmentsControlDate,
  getAssignmentControlLockSettings,
  updateAssignmentControlLockSettings,
  type AssignmentListStats,
} from "@/lib/resources-api";
import { useOdevKontrolPaths } from "@/components/odev/OdevKontrolPaths";
import {
  isOverdue,
  isDueToday,
  statusBadgeClass,
  NON_SUBMISSION_LABELS,
} from "@/components/odev/statusTokens";
import { stripCompletionTitleSuffix } from "@/components/odev/odevCompletionHelpers";

interface Assignment {
  id: number;
  student: number;
  student_name: string;
  student_photo_url?: string | null;
  student_classroom_label?: string | null;
  student_prepared_count?: number;
  coach: number | null;
  coach_name: string | null;
  title: string;
  description: string;
  status: string;
  status_display: string;
  risk_status: string;
  risk_status_display: string;
  priority: string;
  priority_display: string;
  assigned_date: string | null;
  due_date: string | null;
  completion_percent: number;
  lesson_count: number;
  task_count: number;
  pending_task_count?: number;
  evaluated_task_count?: number;
  postpone_count?: number;
  non_submission_reason?: string;
  non_submission_reason_display?: string | null;
  is_overdue?: boolean;
  is_due_today?: boolean;
  is_control_locked?: boolean;
  /** Yönetici kontrol tarihi geçmiş ödevi koça açtıysa true. */
  control_opened_for_coach?: boolean;
  /** Yönetici bu ödevi koça açabilir mi (kontrol tarihi geçmiş + yetki). */
  can_open_for_coach?: boolean;
  /** Koç bu ödeve yeni kontrol tarihi verebilir mi (koça açılmış olmalı). */
  can_set_control_date?: boolean;
  /** Koç yöneticiye kilit açma talebi gönderdiyse dolu. */
  unlock_requested_at?: string | null;
  unlock_request_reason?: string;
  unlock_requested_by_name?: string | null;
  can_request_unlock?: boolean;
  created_at: string;
}

type FilterStatus = "all" | "DRAFT" | "ASSIGNED" | "IN_PROGRESS" | "COMPLETED" | "OVERDUE";
type FilterRisk = "all" | "ON_TRACK" | "AT_RISK" | "DELAYED" | "PENDING_START" | "CRITICAL";
type DueRange = "none" | "today" | "tomorrow" | "next_7_days";
type SortField = "created" | "due_date" | "progress" | "student";
type SortDir = "asc" | "desc";

const VALID_STATUS_FILTERS = new Set<string>([
  "all", "DRAFT", "ASSIGNED", "IN_PROGRESS", "COMPLETED", "OVERDUE",
]);
const VALID_RISK_FILTERS = new Set<string>([
  "all", "ON_TRACK", "AT_RISK", "DELAYED", "PENDING_START", "CRITICAL",
]);
const VALID_DUE_RANGES = new Set<string>(["today", "tomorrow", "next_7_days"]);
const VALID_SORT_FIELDS = new Set<string>(["created", "due_date", "progress", "student"]);

const STATUS_CHIP_LABELS: { filter: FilterStatus; label: string }[] = [
  { filter: "all", label: "Tümü" },
  { filter: "ASSIGNED", label: "Atanmış" },
  { filter: "IN_PROGRESS", label: "Devam" },
  { filter: "COMPLETED", label: "Tamam" },
  { filter: "DRAFT", label: "Taslak" },
];

type OkSelectOption = { value: string; label: string };

const LOCK_GRACE_OPTIONS: OkSelectOption[] = [
  { value: "0", label: "0 gün (Anında)" },
  { value: "1", label: "1 gün" },
  { value: "2", label: "2 gün" },
  { value: "3", label: "3 gün" },
  { value: "7", label: "7 gün" },
];

const RISK_OPTIONS: OkSelectOption[] = [
  { value: "all", label: "Tüm riskler" },
  { value: "ON_TRACK", label: "Yolunda" },
  { value: "AT_RISK", label: "Riskli" },
  { value: "DELAYED", label: "Gecikmiş" },
  { value: "CRITICAL", label: "Kritik" },
  { value: "PENDING_START", label: "Başlamadı" },
];

const SORT_OPTIONS: OkSelectOption[] = [
  { value: "created-desc", label: "En yeni" },
  { value: "created-asc", label: "En eski" },
  { value: "due_date-asc", label: "Kontrol yakın" },
  { value: "due_date-desc", label: "Kontrol uzak" },
  { value: "progress-desc", label: "İlerleme (yüksek)" },
  { value: "student-asc", label: "Öğrenci A–Z" },
];

function OkSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  icon,
  compact = false,
  alignRight = false,
}: {
  value: string;
  options: OkSelectOption[];
  onChange: (nextValue: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  icon?: "sort" | "filter";
  compact?: boolean;
  alignRight?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value),
  );
  const selectedLabel = options[selectedIndex]?.label ?? options[0]?.label ?? "";

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  const openMenu = () => {
    if (disabled) return;
    setActiveIdx(selectedIndex);
    setOpen(true);
  };

  const commit = (idx: number) => {
    const opt = options[idx];
    if (!opt) return;
    onChange(opt.value);
    setOpen(false);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIdx((i) => (i + 1) % options.length);
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        openMenu();
      } else {
        setActiveIdx((i) => (i - 1 + options.length) % options.length);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!open) {
        openMenu();
      } else if (activeIdx >= 0) {
        commit(activeIdx);
      }
    } else if (e.key === "Tab" && open) {
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      className={`ok-select-custom${open ? " is-open" : ""}${compact ? " is-compact" : ""}${alignRight ? " is-align-right" : ""}`}
    >
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        className="ok-select-trigger"
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
      >
        {icon === "sort" && <ArrowUpDown className="ok-select-lead-icon" size={14} strokeWidth={2.1} aria-hidden="true" />}
        {icon === "filter" && <Filter className="ok-select-lead-icon" size={14} strokeWidth={2.1} aria-hidden="true" />}
        <span className="ok-select-value">{selectedLabel}</span>
        <ChevronDown className="ok-select-chevron" size={15} strokeWidth={2.1} aria-hidden="true" />
      </button>
      {open && (
        <ul className="ok-select-menu" role="listbox" aria-label={ariaLabel}>
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === activeIdx;
            return (
              <li key={opt.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  className={`ok-select-opt${isSelected ? " is-selected" : ""}${isHighlighted ? " is-highlighted" : ""}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => commit(idx)}
                >
                  <span>{opt.label}</span>
                  {isSelected && <Check size={14} strokeWidth={2.5} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function localDateIso(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseCalendarDate(iso: string | null): Date | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

const formatDate = (date: string | null) => {
  const d = parseCalendarDate(date);
  if (!d) return "—";
  return d.toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
};

function studentInitials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Ö";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function resolveMediaUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://") || url.startsWith("/")) {
    return url;
  }
  return `/${url}`;
}

function assignmentIsOverdue(a: Assignment): boolean {
  return a.is_overdue ?? isOverdue(a.due_date, a.status);
}

function assignmentIsDueToday(a: Assignment): boolean {
  return a.is_due_today ?? isDueToday(a.due_date, a.status);
}

function assignmentTitle(a: Assignment): string {
  return stripCompletionTitleSuffix(a.title) || "İsimsiz ödev";
}

/** Kontrol günü = due_date’in takvim günü. Bugüne göre kalan/geçen gün (saat dilimi kaymasız). */
function daysUntilControlDay(dueDate: string | null): number | null {
  const due = parseCalendarDate(dueDate);
  if (!due) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

function formatControlCountdown(days: number): string {
  if (days === 0) return "bugün";
  if (days === 1) return "yarın";
  if (days > 1) return `${days} gün`;
  if (days === -1) return "1g geçti";
  return `${Math.abs(days)}g geçti`;
}

function controlCountdownClass(days: number): string {
  if (days < 0) return "ok-days-until is-late";
  if (days === 0) return "ok-days-until is-today";
  return "ok-days-until";
}

function buildPageItems(current: number, totalPages: number): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages, current, current - 1, current + 1]);
  if (current <= 3) {
    pages.add(2);
    pages.add(3);
    pages.add(4);
  }
  if (current >= totalPages - 2) {
    pages.add(totalPages - 1);
    pages.add(totalPages - 2);
    pages.add(totalPages - 3);
  }
  const sorted = [...pages].filter((p) => p >= 1 && p <= totalPages).sort((a, b) => a - b);
  const out: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) out.push("ellipsis");
    out.push(sorted[i]);
  }
  return out;
}

type OdevKontrolListClientProps = {
  variant?: "admin" | "coach";
};

export default function OdevKontrolListClient({ variant = "admin" }: OdevKontrolListClientProps) {
  const paths = useOdevKontrolPaths();
  const router = useRouter();
  const searchParams = useSearchParams();
  const isCoach = variant === "coach";

  const initialStatusRaw = searchParams.get("status");
  const hasStatusInUrl = Boolean(initialStatusRaw && VALID_STATUS_FILTERS.has(initialStatusRaw));
  const initialFilter: FilterStatus = hasStatusInUrl
    ? (initialStatusRaw as FilterStatus)
    : "all";

  const initialRiskRaw = searchParams.get("risk");
  const initialRisk: FilterRisk =
    initialRiskRaw && VALID_RISK_FILTERS.has(initialRiskRaw)
      ? (initialRiskRaw as FilterRisk)
      : "all";

  const initialOpened =
    searchParams.get("opened") === "1" || searchParams.get("opened_for_coach") === "1";

  const initialUnlockRequested = searchParams.get("unlock_requested") === "1";

  const rawDueRange = (searchParams.get("due_range") || "").toLowerCase();
  const rawDueToday = searchParams.get("due_today");
  let initialDueRange: DueRange = "none";
  if (VALID_DUE_RANGES.has(rawDueRange)) {
    initialDueRange = rawDueRange as DueRange;
  } else if (rawDueToday === "1" || rawDueToday === "true") {
    initialDueRange = "today";
  } else if (
    isCoach
    && !hasStatusInUrl
    && !initialOpened
    && !initialUnlockRequested
    && rawDueToday !== "0"
    && rawDueRange !== "none"
    && !searchParams.get("q")
  ) {
    // Koç varsayılanı: kontrol günü bugün (URL'de başka filtre yoksa)
    initialDueRange = "today";
  }

  const initialQ = (searchParams.get("q") || "").trim();
  const rawSort = searchParams.get("sort") || "";
  const initialSortBy: SortField = VALID_SORT_FIELDS.has(rawSort)
    ? (rawSort as SortField)
    : "created";
  const initialSortOrder: SortDir = searchParams.get("dir") === "asc" ? "asc" : "desc";
  const rawPage = Number(searchParams.get("page") || "1");
  const initialPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;

  const PAGE_SIZE = isCoach ? 20 : 50;

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [stats, setStats] = useState<AssignmentListStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(initialPage);
  const [totalCount, setTotalCount] = useState(0);
  const [filterStatus, setFilterStatus] = useState<FilterStatus>(initialFilter);
  const [filterRisk, setFilterRisk] = useState<FilterRisk>(initialRisk);
  const [filterDueRange, setFilterDueRange] = useState<DueRange>(initialDueRange);
  const [searchQuery, setSearchQuery] = useState(initialQ);
  const [debouncedSearch, setDebouncedSearch] = useState(initialQ);
  const [sortBy, setSortBy] = useState<SortField>(initialSortBy);
  const [sortOrder, setSortOrder] = useState<SortDir>(initialSortOrder);
  const [filterOpenedForCoach, setFilterOpenedForCoach] = useState(initialOpened);
  const [filterUnlockRequested, setFilterUnlockRequested] = useState(initialUnlockRequested);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [bulkOpening, setBulkOpening] = useState(false);
  const [showBulkDateModal, setShowBulkDateModal] = useState(false);
  const [bulkDate, setBulkDate] = useState("");
  const [bulkDateReason, setBulkDateReason] = useState("");
  const [savingBulkDate, setSavingBulkDate] = useState(false);
  const [lockGraceDays, setLockGraceDays] = useState<number>(0);
  const [canEditLockSettings, setCanEditLockSettings] = useState(false);
  const [savingLockGrace, setSavingLockGrace] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "info" | "success" | "error" } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [assigningId, setAssigningId] = useState<number | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  // Koç yeni kontrol tarihi verirken açılan modal; null ise kapalı.
  const [controlDateTarget, setControlDateTarget] = useState<Assignment | null>(null);
  const [controlDate, setControlDate] = useState("");
  const [savingControlDate, setSavingControlDate] = useState(false);

  const flash = useCallback((msg: string, type: "info" | "success" | "error" = "success") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 320);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Filtre ve sayfa durumunu URL ile eşitle — detaydan Geri dönünce konum korunur.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams();
    if (filterDueRange !== "none") {
      params.set("due_range", filterDueRange);
    } else if (isCoach) {
      params.set("due_range", "none");
    }
    if (filterStatus !== "all") params.set("status", filterStatus);
    if (!isCoach && filterRisk !== "all") params.set("risk", filterRisk);
    if (filterOpenedForCoach) params.set("opened", "1");
    if (filterUnlockRequested) params.set("unlock_requested", "1");
    if (debouncedSearch) params.set("q", debouncedSearch);
    if (sortBy !== "created") params.set("sort", sortBy);
    if (sortOrder !== "desc") params.set("dir", sortOrder);
    if (page > 1) params.set("page", String(page));

    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [
    filterDueRange,
    filterStatus,
    filterRisk,
    filterOpenedForCoach,
    filterUnlockRequested,
    debouncedSearch,
    sortBy,
    sortOrder,
    page,
    isCoach,
  ]);

  const loadStats = useCallback(async () => {
    try {
      const result = await fetchAssignmentsStats();
      if (result.success && result.data) setStats(result.data);
    } catch {
      /* çipler olmadan da liste çalışabilir */
    }
  }, []);

  const requestSeq = useRef(0);
  const initialMountRef = useRef(true);

  const loadAssignments = useCallback(async (targetPage: number) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const result = await fetchAssignments({
        status: filterStatus !== "all" ? filterStatus : undefined,
        risk_status: filterRisk !== "all" ? filterRisk : undefined,
        due_range: filterDueRange !== "none" ? filterDueRange : undefined,
        opened_for_coach: filterOpenedForCoach || undefined,
        unlock_requested: filterUnlockRequested || undefined,
        q: debouncedSearch || undefined,
        page: targetPage,
        page_size: PAGE_SIZE,
        sort: sortBy,
        direction: sortOrder,
      });
      if (seq !== requestSeq.current) return;
      if (result.success !== false) {
        const data = result.data || [];
        const list = (Array.isArray(data) ? data : []) as unknown as Assignment[];
        setAssignments(list);
        setSelectedIds([]);
        setTotalCount(typeof result.count === "number" ? result.count : list.length);
        setPage(targetPage);
      } else {
        flash(result.error || "Ödevler yüklenemedi", "error");
      }
    } catch (error) {
      console.error("Ödevler yüklenemedi:", error);
      flash("Ödevler yüklenemedi", "error");
    }
    if (seq === requestSeq.current) setLoading(false);
  }, [
    filterStatus,
    filterRisk,
    filterDueRange,
    filterOpenedForCoach,
    filterUnlockRequested,
    debouncedSearch,
    PAGE_SIZE,
    sortBy,
    sortOrder,
  ]);

  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      loadAssignments(initialPage);
      return;
    }
    loadAssignments(1);
  }, [loadAssignments, initialPage]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (isCoach) return;
    getAssignmentControlLockSettings()
      .then((res) => {
        if (res.success && res.data) {
          setLockGraceDays(res.data.grace_days ?? 0);
          setCanEditLockSettings(!!res.data.can_edit);
        }
      })
      .catch(() => {});
  }, [isCoach]);

  const handleChangeLockGraceDays = async (nextDays: number) => {
    if (savingLockGrace) return;
    setSavingLockGrace(true);
    try {
      const res = await updateAssignmentControlLockSettings(nextDays);
      if (res.success && res.data) {
        setLockGraceDays(res.data.grace_days);
        flash(`Kilit toleransı ${res.data.grace_days} gün olarak kaydedildi`);
        refreshAll();
      } else {
        flash(res.error || "Tolerans ayarı kaydedilemedi", "error");
      }
    } catch {
      flash("Bağlantı hatası", "error");
    }
    setSavingLockGrace(false);
  };

  const toggleSelectAssignment = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBulkOpenForCoach = async () => {
    if (!selectedIds.length || bulkOpening) return;
    setBulkOpening(true);
    try {
      const res = await bulkOpenAssignmentsForCoach(selectedIds);
      if (res.success) {
        flash(res.message || `${res.data?.updated_count ?? 0} ödev koça açıldı`);
        setSelectedIds([]);
        refreshAll();
      } else {
        flash(res.error || "Toplu açma başarısız", "error");
      }
    } catch {
      flash("Bağlantı hatası", "error");
    }
    setBulkOpening(false);
  };

  const handleBulkSetControlDate = async () => {
    if (!selectedIds.length || !bulkDate || savingBulkDate) return;
    setSavingBulkDate(true);
    try {
      const res = await bulkSetAssignmentsControlDate({
        ids: selectedIds,
        new_due_date: `${bulkDate}T23:59:00`,
        reason: bulkDateReason.trim(),
      });
      if (res.success) {
        flash(res.message || `${res.data?.updated_count ?? 0} ödevin kontrol tarihi güncellendi`);
        setShowBulkDateModal(false);
        setBulkDate("");
        setBulkDateReason("");
        setSelectedIds([]);
        refreshAll();
      } else {
        flash(res.error || "Toplu tarih güncelleme başarısız", "error");
      }
    } catch {
      flash("Bağlantı hatası", "error");
    }
    setSavingBulkDate(false);
  };

  const refreshAll = useCallback(() => {
    loadAssignments(page);
    loadStats();
  }, [loadAssignments, loadStats, page]);

  const goToPage = (target: number) => {
    const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    const next = Math.min(Math.max(1, target), totalPages);
    if (next === page && !loading) return;
    loadAssignments(next);
  };

  const handleAssignDraft = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (assigningId) return;
    setAssigningId(id);
    try {
      const result = await assignAssignment(id);
      if (result.success) {
        flash("Ödev atandı");
        refreshAll();
      } else {
        flash(result.error || "Atama başarısız", "error");
      }
    } catch {
      flash("Atama başarısız", "error");
    }
    setAssigningId(null);
  };

  /** Yönetici: kontrol tarihi geçmiş ödevi koça açar; tarihi koç seçer. */
  const handleOpenForCoach = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    if (openingId) return;
    setOpeningId(id);
    try {
      const result = await openAssignmentForCoach(id);
      if (result.success) {
        flash("Ödev koça açıldı");
        refreshAll();
      } else {
        flash(result.error || "Koça açma başarısız", "error");
      }
    } catch {
      flash("Koça açma başarısız", "error");
    }
    setOpeningId(null);
  };

  const openControlDateModal = (e: React.MouseEvent, a: Assignment) => {
    e.stopPropagation();
    setControlDate(localDateIso());
    setControlDateTarget(a);
  };

  /** Koç: koça açılmış ödeve yeni kontrol tarihi verir. Erteleme hakkı tüketilmez. */
  const handleSetControlDate = async () => {
    if (!controlDateTarget || !controlDate || savingControlDate) return;
    setSavingControlDate(true);
    try {
      const result = await setAssignmentControlDate(controlDateTarget.id, {
        new_due_date: controlDate + "T23:59:00",
      });
      if (result.success) {
        flash("Yeni kontrol tarihi kaydedildi");
        setControlDateTarget(null);
        refreshAll();
      } else {
        flash(result.error || "Kontrol tarihi kaydedilemedi", "error");
      }
    } catch {
      flash("Kontrol tarihi kaydedilemedi", "error");
    }
    setSavingControlDate(false);
  };

  const goDetail = (id: number) => router.push(paths.detail(id));

  const sortedAssignments = assignments;

  const dueTodayStat = stats?.due_today ?? 0;
  const dueTomorrowStat = stats?.due_tomorrow ?? 0;
  const dueNext7Stat = stats?.due_next_7_days ?? 0;
  const overdueStat = stats?.overdue ?? 0;
  const openedForCoachStat = stats?.opened_for_coach ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE) || 1);

  const selectStatusFilter = (next: FilterStatus) => {
    setFilterStatus(next);
    setFilterRisk("all");
    setFilterDueRange("none");
    setFilterOpenedForCoach(false);
    setFilterUnlockRequested(false);
  };

  const selectDueRangeFilter = (range: DueRange) => {
    setFilterDueRange(range);
    setFilterStatus("all");
    setFilterRisk("all");
    setFilterOpenedForCoach(false);
    setFilterUnlockRequested(false);
  };

  const selectOpenedForCoachFilter = () => {
    setFilterOpenedForCoach(true);
    setFilterStatus("all");
    setFilterRisk("all");
    setFilterDueRange("none");
    setFilterUnlockRequested(false);
  };

  const selectUnlockRequestedFilter = () => {
    setFilterUnlockRequested((prev) => !prev);
    setFilterStatus("all");
    setFilterRisk("all");
    setFilterDueRange("none");
    setFilterOpenedForCoach(false);
  };

  const resetAllFilters = () => {
    setFilterStatus("all");
    setFilterRisk("all");
    setFilterDueRange("none");
    setFilterOpenedForCoach(false);
    setFilterUnlockRequested(false);
    setSearchQuery("");
    setDebouncedSearch("");
  };

  const hasActiveFilter =
    filterStatus !== "all"
    || filterRisk !== "all"
    || filterDueRange !== "none"
    || filterOpenedForCoach
    || filterUnlockRequested
    || Boolean(searchQuery.trim());

  const rangeStart = totalCount === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, totalCount);
  const pageItems = buildPageItems(page, totalPages);

  // Yalnızca Bugün görünümünde tüm satırları sarı boyama — temiz beyaz/koyu kartlar korunsun;
  // Tümü / 7 Gün görünümünde ise bugünkü satırlara ince vurgu uygula.
  const highlightDueTodayRows = filterDueRange !== "today";

  const renderRowMeta = (a: Assignment) => {
    const overdue = assignmentIsOverdue(a);
    const dueToday = assignmentIsDueToday(a);
    const nonSubmissionLabel =
      a.non_submission_reason_display ||
      (a.non_submission_reason ? NON_SUBMISSION_LABELS[a.non_submission_reason] : null);
    return { overdue, dueToday, nonSubmissionLabel, isDraft: a.status === "DRAFT" };
  };

  const renderHeaderSubtitle = () => {
    if (filterDueRange === "today") return "Bugün kontrol günü olan ödevler";
    if (filterDueRange === "tomorrow") return "Yarın kontrol günü olan ödevler";
    if (filterDueRange === "next_7_days") return "Önümüzdeki 7 gün içinde kontrol edilecek ödevler";
    if (filterOpenedForCoach) return "Yönetici tarafından koç kontrolüne açılan ödevler";
    if (filterUnlockRequested) return "Kilit açma talebi gönderilmiş ödevler";
    if (filterStatus === "OVERDUE") return "Kontrol tarihi geçmiş, aksiyon bekleyen ödevler";
    if (filterStatus === "COMPLETED") return "Kontrolü tamamlanmış ödev geçmişi";
    return isCoach
      ? "Öğrencilerinizin tüm ödevlerini arayın, filtreleyin ve kontrol edin"
      : "Atanan ödevleri filtreleyin, kontrol edin ve takip edin";
  };

  const renderPager = (position: "top" | "bottom") => {
    if (totalCount <= PAGE_SIZE) {
      // Tek sayfada yalnızca üstte hafif bir sayaç göster; altta tekrarlama.
      if (position === "bottom") return null;
      return (
        <div className="ok-pager ok-pager-compact">
          <span className="ok-pager-meta">{totalCount} ödev listeleniyor</span>
        </div>
      );
    }
    return (
      <div className="ok-pager">
        <span className="ok-pager-meta">
          {rangeStart}–{rangeEnd} / {totalCount} ödev
        </span>
        <div className="ok-pager-controls">
          <button
            type="button"
            className="ok-pager-btn"
            disabled={page <= 1 || loading}
            onClick={() => goToPage(page - 1)}
          >
            <ChevronLeft size={14} strokeWidth={2.2} aria-hidden="true" />
            <span>Önceki</span>
          </button>
          {pageItems.map((item, idx) =>
            item === "ellipsis" ? (
              <span key={`e-${idx}`} className="ok-pager-ellipsis">…</span>
            ) : (
              <button
                key={item}
                type="button"
                className={`ok-pager-btn${page === item ? " is-active" : ""}`}
                disabled={loading}
                aria-current={page === item ? "page" : undefined}
                onClick={() => goToPage(item)}
              >
                {item}
              </button>
            ),
          )}
          <button
            type="button"
            className="ok-pager-btn"
            disabled={page >= totalPages || loading}
            onClick={() => goToPage(page + 1)}
          >
            <span>Sonraki</span>
            <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  };

  const renderControlDay = (a: Assignment, overdue: boolean, dueToday: boolean) => {
    if (!a.due_date) return <span>—</span>;
    const days = daysUntilControlDay(a.due_date);
    const showCountdown =
      days !== null
      && a.status !== "COMPLETED"
      && a.status !== "CANCELLED";
    return (
      <span className={`ok-control-day${dueToday || overdue ? " is-due-today" : ""}`}>
        <span className="ok-control-day-date">{formatDate(a.due_date)}</span>
        {showCountdown && (
          <span className={controlCountdownClass(days!)}>{formatControlCountdown(days!)}</span>
        )}
      </span>
    );
  };

  const renderPreparedHint = (a: Assignment) => {
    const prepared = a.student_prepared_count ?? 0;
    const pending = a.pending_task_count ?? 0;
    if (prepared > 0 && a.status !== "COMPLETED") {
      return (
        <div className="ok-prepared-pill" title="Öğrencinin kendi portalında hazır/yaptım olarak işaretlediği test sayısı">
          ✓ Öğrenci {prepared}/{a.task_count} hazır
        </div>
      );
    }
    if (pending > 0) {
      return <div className="ok-table-sub">{pending} bekliyor</div>;
    }
    return null;
  };

  const renderAssignmentRow = (a: Assignment) => {
    const { overdue, dueToday, nonSubmissionLabel, isDraft } = renderRowMeta(a);
    const photoUrl = resolveMediaUrl(a.student_photo_url);
    return (
      <article
        key={a.id}
        className={`ok-list-row${dueToday && highlightDueTodayRows ? " is-due-today" : ""}`}
        onClick={() => goDetail(a.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter") goDetail(a.id); }}
      >
        <div className="ok-list-row-header">
          <div className="ok-student-cell">
            <span className="ok-student-avatar" aria-hidden="true">
              {photoUrl ? (
                <img src={photoUrl} alt="" />
              ) : (
                studentInitials(a.student_name)
              )}
            </span>
            <div className="ok-list-row-heading">
              <h3 className="ok-list-row-title">{a.student_name}</h3>
              <div className="ok-list-row-sub">
                {assignmentTitle(a)}
                {a.student_classroom_label ? ` · ${a.student_classroom_label}` : ""}
              </div>
            </div>
          </div>
          <span className={`ok-badge ${statusBadgeClass(a.status)}`}>{a.status_display}</span>
        </div>
        <div className="ok-list-row-meta">
          {renderControlDay(a, overdue, dueToday)}
          <span>
            {a.lesson_count > 0 ? `${a.lesson_count} ders · ` : ""}
            {a.task_count} görev · %{a.completion_percent}
          </span>
        </div>
        <div className="ok-progress">
          <div className="ok-progress-fill" style={{ width: `${a.completion_percent}%` }} />
        </div>
        <div className="ok-list-row-footer">
          {renderPreparedHint(a)}
          {(a.postpone_count ?? 0) > 0 && (
            <span className="ok-badge is-warning">{a.postpone_count}x ertelendi</span>
          )}
          {nonSubmissionLabel && (
            <span className="ok-badge is-danger">{nonSubmissionLabel}</span>
          )}
          {a.control_opened_for_coach && (
            <span className="ok-badge is-info">Koça açık</span>
          )}
          {a.can_open_for_coach && (
            <button
              type="button"
              className="ok-btn-secondary"
              style={{ padding: "4px 12px", fontSize: 12 }}
              disabled={openingId === a.id}
              onClick={(e) => handleOpenForCoach(e, a.id)}
            >
              {openingId === a.id ? "Açılıyor…" : "Koça aç"}
            </button>
          )}
          {a.can_set_control_date && !a.can_open_for_coach && (
            <button
              type="button"
              className="ok-btn-primary"
              style={{ padding: "4px 12px", fontSize: 12 }}
              onClick={(e) => openControlDateModal(e, a)}
            >
              Kontrol tarihi ayarla
            </button>
          )}
          {isDraft && (
            <button
              type="button"
              className="ok-btn-primary"
              style={{ padding: "4px 12px", fontSize: 12 }}
              disabled={assigningId === a.id}
              onClick={(e) => handleAssignDraft(e, a.id)}
            >
              {assigningId === a.id ? "Atanıyor…" : "Ata"}
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className={`ok-root${isCoach ? " ok-coach" : ""}`}>
      {toast && (
        <div
          className={`ok-toast${toast.type === "error" ? " is-error" : toast.type === "success" ? " is-success" : ""}`}
          role={toast.type === "error" ? "alert" : "status"}
        >
          {toast.msg}
        </div>
      )}

      {!isCoach && (
        <header className="ok-page-header">
          <div className="ok-page-header-text">
            <h1>Ödev Kontrol</h1>
            <p>{renderHeaderSubtitle()}</p>
          </div>
          <div className="ok-header-actions">
            <Link href="/admin/odev/kontrol/silinen" className="ok-btn-secondary">
              Silinen Ödevler
            </Link>
            {paths.newAssignment && (
              <Link href={paths.newAssignment} className="ok-btn-primary">
                + Yeni Ödev Ver
              </Link>
            )}
          </div>
        </header>
      )}

      {stats && (
        <div className="ok-filter-chips" role="group" aria-label="Ödev filtreleri">
          <button
            type="button"
            className={`ok-filter-chip is-today-chip${filterDueRange === "today" ? " is-active" : ""}${dueTodayStat === 0 ? " is-zero" : ""}`}
            aria-pressed={filterDueRange === "today"}
            onClick={() => selectDueRangeFilter("today")}
          >
            <span>Bugün</span>
            <strong className="ok-chip-count">{dueTodayStat}</strong>
          </button>
          {(!isCoach || dueTomorrowStat > 0 || filterDueRange === "tomorrow") && (
            <button
              type="button"
              className={`ok-filter-chip${filterDueRange === "tomorrow" ? " is-active" : ""}${dueTomorrowStat === 0 ? " is-zero" : ""}`}
              aria-pressed={filterDueRange === "tomorrow"}
              onClick={() => selectDueRangeFilter("tomorrow")}
            >
              <span>Yarın</span>
              <strong className="ok-chip-count">{dueTomorrowStat}</strong>
            </button>
          )}
          <button
            type="button"
            className={`ok-filter-chip${filterDueRange === "next_7_days" ? " is-active" : ""}${dueNext7Stat === 0 ? " is-zero" : ""}`}
            aria-pressed={filterDueRange === "next_7_days"}
            onClick={() => selectDueRangeFilter("next_7_days")}
          >
            <span>7 Gün</span>
            <strong className="ok-chip-count">{dueNext7Stat}</strong>
          </button>
          <button
            type="button"
            className={`ok-filter-chip is-danger-chip${!filterOpenedForCoach && !filterUnlockRequested && filterDueRange === "none" && filterStatus === "OVERDUE" ? " is-active" : ""}${overdueStat === 0 ? " is-zero" : ""}`}
            aria-pressed={!filterOpenedForCoach && !filterUnlockRequested && filterDueRange === "none" && filterStatus === "OVERDUE"}
            onClick={() => selectStatusFilter("OVERDUE")}
          >
            <span>Geciken</span>
            <strong className="ok-chip-count">{overdueStat}</strong>
          </button>
          {openedForCoachStat > 0 && (
            <button
              type="button"
              className={`ok-filter-chip is-info-chip${filterOpenedForCoach ? " is-active" : ""}`}
              aria-pressed={filterOpenedForCoach}
              onClick={selectOpenedForCoachFilter}
            >
              <span>Koça açık</span>
              <strong className="ok-chip-count">{openedForCoachStat}</strong>
            </button>
          )}
          {(stats.unlock_requested ?? 0) > 0 && (
            <button
              type="button"
              className={`ok-filter-chip is-warning-chip${filterUnlockRequested ? " is-active" : ""}`}
              aria-pressed={filterUnlockRequested}
              onClick={selectUnlockRequestedFilter}
            >
              <span>Açma Talebi</span>
              <strong className="ok-chip-count">{stats.unlock_requested ?? 0}</strong>
            </button>
          )}

          <span className="ok-chip-divider" aria-hidden="true" />

          {STATUS_CHIP_LABELS.filter((chip) => {
            if (!isCoach || chip.filter === "all" || chip.filter === "COMPLETED") return true;
            if (filterStatus === chip.filter) return true;
            const val =
              chip.filter === "DRAFT" ? stats.draft
              : chip.filter === "ASSIGNED" ? stats.assigned
              : stats.in_progress;
            return val > 0;
          }).map((chip) => {
            const value =
              chip.filter === "all" ? stats.total
              : chip.filter === "DRAFT" ? stats.draft
              : chip.filter === "ASSIGNED" ? stats.assigned
              : chip.filter === "IN_PROGRESS" ? stats.in_progress
              : stats.completed;
            const isActive =
              filterDueRange === "none"
              && !filterOpenedForCoach
              && !filterUnlockRequested
              && filterStatus === chip.filter;
            const toneClass = chip.filter === "COMPLETED" ? " is-success-chip" : "";
            return (
              <button
                key={chip.filter}
                type="button"
                className={`ok-filter-chip${toneClass}${isActive ? " is-active" : ""}${value === 0 && chip.filter !== "all" ? " is-zero" : ""}`}
                aria-pressed={isActive}
                onClick={() => selectStatusFilter(chip.filter)}
              >
                <span>{chip.label}</span>
                <strong className="ok-chip-count">{value}</strong>
              </button>
            );
          })}
        </div>
      )}

      <div className="ok-toolbar">
        {!isCoach && canEditLockSettings && (
          <div
            className="ok-lock-grace-wrap"
            title="Kontrol günü bittikten sonra kilitlenmeden önce tanınan tolerans süresi"
          >
            <span className="ok-lock-grace-label">Kilit toleransı:</span>
            <OkSelect
              ariaLabel="Kilit toleransı"
              value={String(lockGraceDays)}
              options={LOCK_GRACE_OPTIONS}
              disabled={savingLockGrace}
              compact
              onChange={(val) => handleChangeLockGraceDays(Number(val))}
            />
          </div>
        )}
        <div className="ok-search-wrap">
          <Search className="ok-search-icon" size={15} strokeWidth={2.1} aria-hidden="true" />
          <input
            type="text"
            className="ok-input"
            placeholder="Öğrenci adı soyadı veya ödev ara..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="ok-search-clear"
              aria-label="Aramayı temizle"
              onClick={() => {
                setSearchQuery("");
                setDebouncedSearch("");
              }}
            >
              <X size={13} strokeWidth={2.4} aria-hidden="true" />
            </button>
          )}
        </div>
        {!isCoach && (
          <OkSelect
            ariaLabel="Risk filtresi"
            value={filterRisk}
            options={RISK_OPTIONS}
            icon="filter"
            onChange={(val) => setFilterRisk(val as FilterRisk)}
          />
        )}
        <OkSelect
          ariaLabel="Sıralama"
          value={`${sortBy}-${sortOrder}`}
          options={SORT_OPTIONS}
          icon="sort"
          alignRight
          onChange={(val) => {
            const [s, o] = val.split("-");
            setSortBy(s as SortField);
            setSortOrder(o as SortDir);
          }}
        />
        {hasActiveFilter && (
          <button
            type="button"
            className="ok-btn-clear"
            onClick={resetAllFilters}
          >
            <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />
            <span>Temizle</span>
          </button>
        )}
        {isCoach && paths.newAssignment && (
          <Link href={paths.newAssignment} className="ok-btn-primary">
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            <span>Yeni Ödev Ver</span>
          </Link>
        )}
      </div>

      {loading ? (
        <div className="ok-skeleton-list" role="status" aria-label="Ödevler yükleniyor">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="ok-skeleton-row">
              <span className="ok-skeleton-circle" />
              <span className="ok-skeleton-line is-lg" />
              <span className="ok-skeleton-line is-md" />
              <span className="ok-skeleton-line is-sm" />
              <span className="ok-skeleton-pill" />
            </div>
          ))}
        </div>
      ) : sortedAssignments.length === 0 ? (
        <div className="ok-empty">
          <h3>
            {filterDueRange === "today"
              ? "Bugün kontrol günü olan ödev yok"
              : filterDueRange === "tomorrow"
                ? "Yarın kontrol günü olan ödev yok"
                : filterDueRange === "next_7_days"
                  ? "Önümüzdeki 7 günde kontrol günü olan ödev yok"
                  : "Ödev bulunamadı"}
          </h3>
          <p>
            {filterDueRange !== "none" && overdueStat > 0
              ? `Bu tarihte bekleyen kayıt yok; kontrol bekleyen ${overdueStat} gecikmiş ödev bulunuyor.`
              : filterDueRange !== "none"
                ? "Diğer ödevleri görmek için “Tümü” sekmesine geçebilirsiniz."
                : hasActiveFilter
                  ? "Seçili filtrelere veya aramaya uygun kayıt bulunamadı."
                  : "Henüz atanmış ödev yok."}
          </p>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, flexWrap: "wrap", marginTop: 14 }}>
            {filterDueRange !== "none" && overdueStat > 0 && (
              <button
                type="button"
                className="ok-btn-primary"
                onClick={() => selectStatusFilter("OVERDUE")}
              >
                Gecikenleri Gör ({overdueStat})
              </button>
            )}
            {hasActiveFilter && (
              <button
                type="button"
                className="ok-btn-secondary"
                onClick={resetAllFilters}
              >
                Tüm ödevleri göster
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {renderPager("top")}

          <div className="ok-list-mobile">
            {sortedAssignments.map((a) => renderAssignmentRow(a))}
          </div>

          {!isCoach && selectedIds.length > 0 && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                padding: "10px 14px",
                marginBottom: 10,
                borderRadius: 12,
                background: "rgba(2, 98, 167, 0.08)",
                border: "1px solid rgba(2, 98, 167, 0.22)",
              }}
            >
              <strong style={{ fontSize: 13, color: "#0262a7" }}>
                {selectedIds.length} ödev seçildi
              </strong>
              <button
                type="button"
                className="ok-btn-secondary ok-row-btn"
                disabled={bulkOpening}
                onClick={handleBulkOpenForCoach}
              >
                {bulkOpening ? "Açılıyor…" : "Seçilenleri Koça Aç"}
              </button>
              <button
                type="button"
                className="ok-btn-primary ok-row-btn"
                onClick={() => {
                  const d = new Date();
                  d.setDate(d.getDate() + 1);
                  setBulkDate(localDateIso(d));
                  setBulkDateReason("");
                  setShowBulkDateModal(true);
                }}
              >
                Yeni Tarih Ver
              </button>
              <button
                type="button"
                className="ok-btn-secondary ok-row-btn"
                style={{ marginLeft: "auto" }}
                onClick={() => setSelectedIds([])}
              >
                Temizle
              </button>
            </div>
          )}

          <div className="ok-list-desktop-wrap">
            <table className="ok-table-list ok-list-desktop">
              <thead>
                <tr>
                  {!isCoach && (
                    <th style={{ width: 34 }}>
                      <input
                        type="checkbox"
                        aria-label="Tüm kilitli ödevleri seç"
                        checked={
                          sortedAssignments.some((x) => x.is_control_locked || x.can_open_for_coach) &&
                          sortedAssignments
                            .filter((x) => x.is_control_locked || x.can_open_for_coach)
                            .every((x) => selectedIds.includes(x.id))
                        }
                        onChange={(e) => {
                          if (e.target.checked) {
                            setSelectedIds(
                              sortedAssignments
                                .filter((x) => x.is_control_locked || x.can_open_for_coach)
                                .map((x) => x.id)
                            );
                          } else {
                            setSelectedIds([]);
                          }
                        }}
                      />
                    </th>
                  )}
                  <th>Öğrenci</th>
                  <th>Ödev</th>
                  <th>Kontrol</th>
                  <th>Durum</th>
                  <th>İlerleme</th>
                  <th aria-label="İşlem"></th>
                </tr>
              </thead>
              <tbody>
                {sortedAssignments.map((a) => {
                  const { overdue, dueToday, nonSubmissionLabel, isDraft } = renderRowMeta(a);
                  const photoUrl = resolveMediaUrl(a.student_photo_url);
                  return (
                    <tr
                      key={a.id}
                      className={dueToday && highlightDueTodayRows ? "is-due-today" : undefined}
                      onClick={() => goDetail(a.id)}
                    >
                      {!isCoach && (
                        <td onClick={(e) => e.stopPropagation()} style={{ width: 34 }}>
                          {(a.is_control_locked || a.can_open_for_coach) && (
                            <input
                              type="checkbox"
                              aria-label={`${a.student_name} seç`}
                              checked={selectedIds.includes(a.id)}
                              onChange={() => toggleSelectAssignment(a.id)}
                            />
                          )}
                        </td>
                      )}
                      <td>
                        <div className="ok-student-cell">
                          <span className="ok-student-avatar" aria-hidden="true">
                            {photoUrl ? (
                              <img src={photoUrl} alt="" />
                            ) : (
                              studentInitials(a.student_name)
                            )}
                          </span>
                          <div className="ok-student-cell-text">
                            <div className="ok-table-title">{a.student_name}</div>
                            {(a.student_classroom_label || (!isCoach && a.coach_name)) && (
                              <div className="ok-table-sub">
                                {[a.student_classroom_label, !isCoach ? a.coach_name : null]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="ok-table-title">{assignmentTitle(a)}</div>
                        <div className="ok-table-sub">
                          {a.lesson_count > 0 ? `${a.lesson_count} ders · ` : ""}
                          {a.task_count} görev
                        </div>
                      </td>
                      <td>
                        {renderControlDay(a, overdue, dueToday)}
                        {(a.postpone_count ?? 0) > 0 && (
                          <div className="ok-table-sub">{a.postpone_count}x ertelendi</div>
                        )}
                      </td>
                      <td>
                        <div className="ok-badge-stack">
                          <span className={`ok-badge ${statusBadgeClass(a.status)}`}>{a.status_display}</span>
                          {nonSubmissionLabel && (
                            <span className="ok-badge is-danger">{nonSubmissionLabel}</span>
                          )}
                          {a.control_opened_for_coach && (
                            <span className="ok-badge is-info">Koça açık</span>
                          )}
                          {a.unlock_requested_at && !a.control_opened_for_coach && (
                            <span className="ok-badge is-warning" title={a.unlock_request_reason || "Koç açma talebi gönderdi"}>
                              Açma Talebi
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div className="ok-table-progress">
                          <div className="ok-progress" style={{ flex: 1, margin: 0 }}>
                            <div
                              className={`ok-progress-fill${a.completion_percent >= 100 ? " is-complete" : ""}`}
                              style={{ width: `${a.completion_percent}%` }}
                            />
                          </div>
                          <span>%{a.completion_percent}</span>
                        </div>
                        {renderPreparedHint(a)}
                      </td>
                      <td className="ok-action-cell" onClick={(e) => e.stopPropagation()}>
                        {a.can_open_for_coach ? (
                          <button
                            type="button"
                            className="ok-btn-secondary ok-row-btn"
                            disabled={openingId === a.id}
                            onClick={(e) => handleOpenForCoach(e, a.id)}
                          >
                            {openingId === a.id ? "Açılıyor…" : "Koça aç"}
                          </button>
                        ) : a.can_set_control_date ? (
                          <button
                            type="button"
                            className="ok-btn-primary ok-row-btn"
                            onClick={(e) => openControlDateModal(e, a)}
                          >
                            Tarih ayarla
                          </button>
                        ) : isDraft ? (
                          <button
                            type="button"
                            className="ok-btn-primary ok-row-btn"
                            disabled={assigningId === a.id}
                            onClick={(e) => handleAssignDraft(e, a.id)}
                          >
                            {assigningId === a.id ? "Atanıyor…" : "Ata"}
                          </button>
                        ) : (
                          <Link href={paths.detail(a.id)} className="ok-row-action-link">
                            <span>Kontrol</span>
                            <ChevronRight size={14} strokeWidth={2.3} aria-hidden="true" />
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {renderPager("bottom")}
        </>
      )}

      {controlDateTarget && (
        isCoach ? (
          <CoachActionSheet
            title="Yeni kontrol tarihi"
            subtitle={`${controlDateTarget.student_name} — ${assignmentTitle(controlDateTarget)}`}
            icon={<CalendarClock size={18} strokeWidth={2.1} />}
            onClose={() => !savingControlDate && setControlDateTarget(null)}
            footer={
              <>
                <button
                  type="button"
                  className="cam-btn-ghost"
                  disabled={savingControlDate}
                  onClick={() => setControlDateTarget(null)}
                >
                  İptal
                </button>
                <button
                  type="button"
                  className="cam-btn-primary"
                  disabled={!controlDate || savingControlDate}
                  onClick={handleSetControlDate}
                >
                  {savingControlDate ? "Kaydediliyor…" : "Kaydet"}
                </button>
              </>
            }
          >
            <div className="cam-stack">
              <div className="cam-note">
                <CalendarClock size={14} />
                <span>Seçtiğiniz günde kontrol tekrar yapılabilir; erteleme hakkınız tüketilmez.</span>
              </div>
              <div className="cam-field">
                <label htmlFor="ok-ctrl-date-input" className="cam-label">Kontrol günü *</label>
                <input
                  id="ok-ctrl-date-input"
                  type="date"
                  className="cam-input"
                  value={controlDate}
                  min={localDateIso()}
                  autoFocus
                  onChange={(e) => setControlDate(e.target.value)}
                />
              </div>
            </div>
          </CoachActionSheet>
        ) : (
          <>
            <div
              className="ok-modal-backdrop"
              onClick={() => !savingControlDate && setControlDateTarget(null)}
            />
            <div className="ok-modal ok-control-date-modal" role="dialog" aria-modal="true" aria-label="Yeni kontrol tarihi">
              <h2 className="ok-control-date-title">Yeni kontrol tarihi</h2>
              <p className="ok-control-date-desc">
                <strong>{controlDateTarget.student_name}</strong> — {assignmentTitle(controlDateTarget)}
                <br />
                Seçtiğiniz günde kontrol tekrar yapılabilir; erteleme hakkınız tüketilmez.
              </p>
              <label htmlFor="ok-ctrl-date-admin" className="ok-control-date-label">Kontrol günü *</label>
              <input
                id="ok-ctrl-date-admin"
                type="date"
                className="ok-input ok-control-date-input"
                value={controlDate}
                min={localDateIso()}
                onChange={(e) => setControlDate(e.target.value)}
              />
              <div className="ok-control-date-actions">
                <button
                  type="button"
                  className="ok-btn-secondary"
                  disabled={savingControlDate}
                  onClick={() => setControlDateTarget(null)}
                >
                  İptal
                </button>
                <button
                  type="button"
                  className="ok-btn-primary"
                  disabled={!controlDate || savingControlDate}
                  onClick={handleSetControlDate}
                >
                  {savingControlDate ? "Kaydediliyor…" : "Kaydet"}
                </button>
              </div>
            </div>
          </>
        )
      )}

      {showBulkDateModal && (
        <>
          <div
            className="ok-modal-backdrop"
            onClick={() => !savingBulkDate && setShowBulkDateModal(false)}
          />
          <div className="ok-modal ok-control-date-modal" role="dialog" aria-modal="true" aria-label="Toplu yeni kontrol tarihi">
            <h2 className="ok-control-date-title">Toplu yeni kontrol tarihi</h2>
            <p className="ok-control-date-desc">
              Seçili <strong>{selectedIds.length}</strong> kilitli ödevin kontrol günü güncellenecek ve bekleyen açma talepleri kapatılacaktır.
            </p>
            <label htmlFor="ok-bulk-date-input" className="ok-control-date-label">Yeni kontrol günü *</label>
            <input
              id="ok-bulk-date-input"
              type="date"
              className="ok-input ok-control-date-input"
              value={bulkDate}
              min={localDateIso()}
              onChange={(e) => setBulkDate(e.target.value)}
            />
            <label htmlFor="ok-bulk-date-reason" className="ok-control-date-label" style={{ marginTop: 10 }}>Açıklama (isteğe bağlı)</label>
            <input
              id="ok-bulk-date-reason"
              type="text"
              className="ok-input ok-control-date-input"
              placeholder="Örn: Haftalık toplu erteleme..."
              value={bulkDateReason}
              onChange={(e) => setBulkDateReason(e.target.value)}
            />
            <div className="ok-control-date-actions">
              <button
                type="button"
                className="ok-btn-secondary"
                disabled={savingBulkDate}
                onClick={() => setShowBulkDateModal(false)}
              >
                İptal
              </button>
              <button
                type="button"
                className="ok-btn-primary"
                disabled={!bulkDate || savingBulkDate}
                onClick={handleBulkSetControlDate}
              >
                {savingBulkDate ? "Kaydediliyor…" : "Tarihleri Güncelle"}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
