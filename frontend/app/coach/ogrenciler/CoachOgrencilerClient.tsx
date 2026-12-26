"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import PortalSelect from "@/components/ui/PortalSelect";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Check,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  LayoutGrid,
  List,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import {
  downloadCoachStudentsExport,
  fetchCoachStudents,
  type CoachPortalStudent,
  type RiskSeviyesi,
} from "@/lib/coach-api";
import { fetchAssignments, type ManualAssignment } from "@/lib/resources-api";
import { downloadBlob } from "@/lib/download-file";
import {
  areRemindersSnoozed,
  getPinnedStudentIds,
  pruneCoachPrefsToStudentIds,
  snoozeReminders,
  togglePinnedStudent,
} from "@/lib/coach-students-prefs";
import BulkGorusmeDrawer from "@/components/coach/BulkGorusmeDrawer";
import GorusmeEkleDrawer from "@/components/coach/GorusmeEkleDrawer";
import RiskBildirDrawer from "@/components/coach/RiskBildirDrawer";
import CoachStudentAvatar from "@/components/coach/students/CoachStudentAvatar";
import CoachStudentQuickActions from "@/components/coach/students/CoachStudentQuickActions";
import StudentCallModal from "@/components/coach/students/StudentCallModal";
import "./students-redesign.css";

type FilterId = "all" | "pinned" | "today_meeting" | "risk" | "overdue" | "needs_meeting";
type SortId = "priority" | "risk" | "overdue" | "meeting" | "name";
type ViewMode = "list" | "gallery";
type SignalTone = "is-urgent" | "is-followup" | "is-today" | "is-ok";

type DrawerState =
  | { type: "call"; student: CoachPortalStudent }
  | { type: "gorusme"; student: CoachPortalStudent }
  | { type: "risk"; student: CoachPortalStudent }
  | { type: "bulk"; students: CoachPortalStudent[] }
  | null;

const FILTER_OPTIONS: { id: FilterId; label: string; icon: ReactNode }[] = [
  { id: "all", label: "Tümü", icon: <Users size={14} strokeWidth={2} /> },
  { id: "pinned", label: "Sabitlenen", icon: <Pin size={14} strokeWidth={2} /> },
  { id: "today_meeting", label: "Bugün", icon: <Calendar size={14} strokeWidth={2} /> },
  { id: "overdue", label: "Geciken", icon: <ClipboardList size={14} strokeWidth={2} /> },
  { id: "needs_meeting", label: "Takip", icon: <MessageSquare size={14} strokeWidth={2} /> },
  { id: "risk", label: "Kritik Risk", icon: <AlertTriangle size={14} strokeWidth={2} /> },
];

const VALID_FILTERS = new Set<FilterId>(FILTER_OPTIONS.map((f) => f.id));

function filterFromSearchParam(raw: string | null): FilterId {
  if (raw && VALID_FILTERS.has(raw as FilterId)) return raw as FilterId;
  return "all";
}

const SORT_OPTIONS: { id: SortId; label: string }[] = [
  { id: "priority", label: "Öncelik sırası" },
  { id: "overdue", label: "Geciken ödev" },
  { id: "meeting", label: "En eski görüşme" },
  { id: "risk", label: "Risk skoru" },
  { id: "name", label: "Ada göre (A→Z)" },
];

const RISK_ORDER: Record<RiskSeviyesi, number> = { high: 3, medium: 2, low: 1 };

function formatShortDate(d: string | null | undefined): string {
  if (!d) return "Yok";
  return new Date(d).toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "short",
  });
}

function studentGroupLabel(s: CoachPortalStudent, fallback = "Sınıf yok"): string {
  if (s.sinif && s.sinif.trim()) return s.sinif.trim();
  if (s.kutuphane && s.kutuphane.trim()) return s.kutuphane.trim();
  return fallback;
}

function daysSince(d: string | null | undefined): number | null {
  if (!d) return null;
  return Math.floor((Date.now() - new Date(d).getTime()) / (1000 * 60 * 60 * 24));
}

/** Modern aksiyon sinyali — klasik "yapıldı/gecikti/takip bekliyor" yerine sade nabız göstergesi */
function getPrioritySignal(s: CoachPortalStudent): {
  tone: SignalTone;
  label: string;
  weight: number;
} {
  const overdue = s.overdue_homework_count ?? 0;
  const todayCount = s.meeting_today_count ?? 0;
  if (overdue > 0) return { tone: "is-urgent", label: `${overdue} eksik`, weight: 4 };
  if (todayCount > 0) return { tone: "is-today", label: `Bugün · ${todayCount}`, weight: 3 };
  if (s.risk_seviyesi === "high") return { tone: "is-urgent", label: "Dikkat", weight: 2.5 };
  if (s.needs_meeting) return { tone: "is-followup", label: "Planla", weight: 2 };
  return { tone: "is-ok", label: "Akışta", weight: 1 };
}

function homeworkStatusPill(hw: ManualAssignment): { label: string; cls: SignalTone } {
  if (hw.status === "COMPLETED") return { label: "Tamam", cls: "is-ok" };
  if (hw.status === "OVERDUE") return { label: "Eksik", cls: "is-urgent" };
  if (hw.status === "IN_PROGRESS") return { label: "Sürüyor", cls: "is-today" };
  return { label: "Sırada", cls: "is-followup" };
}

function applyFilter(
  students: CoachPortalStudent[],
  filter: FilterId,
  pinnedIds: number[],
): CoachPortalStudent[] {
  switch (filter) {
    case "pinned":
      return students.filter((s) => pinnedIds.includes(s.student_id));
    case "today_meeting":
      return students.filter((s) => (s.meeting_today_count ?? 0) > 0);
    case "risk":
      return students.filter((s) => s.risk_seviyesi === "high");
    case "overdue":
      return students.filter((s) => (s.overdue_homework_count ?? 0) > 0);
    case "needs_meeting":
      return students.filter((s) => s.needs_meeting);
    default:
      return students;
  }
}

function applySort(
  students: CoachPortalStudent[],
  sort: SortId,
  pinnedIds: number[],
): CoachPortalStudent[] {
  const copy = [...students];
  const pinRank = (id: number) => (pinnedIds.includes(id) ? 0 : 1);

  copy.sort((a, b) => {
    const pinDiff = pinRank(a.student_id) - pinRank(b.student_id);
    if (pinDiff !== 0) return pinDiff;

    switch (sort) {
      case "priority": {
        const pa = getPrioritySignal(a).weight;
        const pb = getPrioritySignal(b).weight;
        if (pb !== pa) return pb - pa;
        return (b.overdue_homework_count ?? 0) - (a.overdue_homework_count ?? 0) || a.tam_ad.localeCompare(b.tam_ad, "tr");
      }
      case "risk": {
        const ra = a.risk_seviyesi ? RISK_ORDER[a.risk_seviyesi] : 0;
        const rb = b.risk_seviyesi ? RISK_ORDER[b.risk_seviyesi] : 0;
        if (rb !== ra) return rb - ra;
        return (b.risk_score ?? 0) - (a.risk_score ?? 0) || a.tam_ad.localeCompare(b.tam_ad, "tr");
      }
      case "meeting": {
        const da = daysSince(a.son_gorusme_tarihi) ?? 9999;
        const db = daysSince(b.son_gorusme_tarihi) ?? 9999;
        return db - da || a.tam_ad.localeCompare(b.tam_ad, "tr");
      }
      case "overdue":
        return (
          (b.overdue_homework_count ?? 0) - (a.overdue_homework_count ?? 0) ||
          a.tam_ad.localeCompare(b.tam_ad, "tr")
        );
      default:
        return a.tam_ad.localeCompare(b.tam_ad, "tr");
    }
  });

  return copy;
}

export default function CoachOgrencilerClient() {
  const { user } = useAuth();
  const userId = user?.id ?? 0;
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlFilter = filterFromSearchParam(searchParams.get("filter"));

  const [students, setStudents] = useState<CoachPortalStudent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeFilter, setActiveFilter] = useState<FilterId>(urlFilter);
  const [sortBy, setSortBy] = useState<SortId>("priority");
  const [sinifFilter, setSinifFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [pinnedIds, setPinnedIds] = useState<number[]>([]);
  const [focusedId, setFocusedId] = useState<number | null>(null);
  const [reminderHidden, setReminderHidden] = useState(true);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);

  // Canlı ödev önbelleği (Inspector için)
  const hwCacheRef = useRef<Map<number, ManualAssignment[]>>(new Map());
  const [activeHws, setActiveHws] = useState<ManualAssignment[]>([]);
  const [hwLoading, setHwLoading] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [drawer, setDrawer] = useState<DrawerState>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<"csv" | "xlsx" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exportRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Map<number, HTMLDivElement>>(new Map());

  useEffect(() => {
    setActiveFilter(urlFilter);
  }, [urlFilter]);

  useEffect(() => {
    if (!userId) return;
    setPinnedIds(getPinnedStudentIds(userId));
    setReminderHidden(areRemindersSnoozed(userId));
  }, [userId]);

  useEffect(() => {
    if (!exportOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExportOpen(false);
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onEsc);
    };
  }, [exportOpen]);

  const selectFilter = useCallback(
    (next: FilterId) => {
      setActiveFilter(next);
      const params = new URLSearchParams(searchParams.toString());
      if (next === "all") params.delete("filter");
      else params.set("filter", next);
      const qs = params.toString();
      router.replace(qs ? `/coach/ogrenciler?${qs}` : "/coach/ogrenciler", { scroll: false });
    },
    [router, searchParams],
  );

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchCoachStudents(undefined, {
      search: searchQuery || undefined,
      active_only: true,
    });
    if (res.success && res.data) {
      setStudents(res.data);
      if (userId && !searchQuery) {
        const { pinned } = pruneCoachPrefsToStudentIds(
          userId,
          res.data.map((s) => s.student_id),
        );
        setPinnedIds(pinned);
      }
    } else {
      setError(res.error || "Öğrenci listesi yüklenemedi.");
      setStudents([]);
    }
    setLoading(false);
  }, [searchQuery, userId]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setSearchQuery(searchInput.trim()), 280);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchInput]);

  const sinifOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      if (s.sinif) set.add(s.sinif);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, "tr"));
  }, [students]);

  const displayedStudents = useMemo(() => {
    let list = applyFilter(students, activeFilter, pinnedIds);
    if (sinifFilter !== "all") list = list.filter((s) => s.sinif === sinifFilter);
    return applySort(list, sortBy, pinnedIds);
  }, [students, activeFilter, sinifFilter, sortBy, pinnedIds]);

  const filterCounts = useMemo(
    () => ({
      all: students.length,
      pinned: applyFilter(students, "pinned", pinnedIds).length,
      today_meeting: applyFilter(students, "today_meeting", pinnedIds).length,
      risk: applyFilter(students, "risk", pinnedIds).length,
      overdue: applyFilter(students, "overdue", pinnedIds).length,
      needs_meeting: applyFilter(students, "needs_meeting", pinnedIds).length,
    }),
    [students, pinnedIds],
  );

  const activeIndex = useMemo(() => {
    if (displayedStudents.length === 0) return -1;
    const idx = displayedStudents.findIndex((s) => s.student_id === focusedId);
    return idx >= 0 ? idx : 0;
  }, [displayedStudents, focusedId]);

  const activeStudent = activeIndex >= 0 ? displayedStudents[activeIndex] : null;
  const activeSignal = activeStudent ? getPrioritySignal(activeStudent) : null;

  // Seçili öğrencinin son ödevlerini önbellekle yükle
  useEffect(() => {
    if (!activeStudent || viewMode !== "list") return;
    const sid = activeStudent.student_id;
    const cached = hwCacheRef.current.get(sid);
    if (cached) {
      setActiveHws(cached);
      setHwLoading(false);
      return;
    }
    let cancelled = false;
    setHwLoading(true);
    setActiveHws([]);
    fetchAssignments({
      student_id: sid,
      page: 1,
      page_size: 4,
      sort: "due_date",
      direction: "desc",
    })
      .then((res) => {
        if (cancelled) return;
        const list = res.success && res.data ? res.data : [];
        hwCacheRef.current.set(sid, list);
        setActiveHws(list);
      })
      .catch(() => {
        if (!cancelled) setActiveHws([]);
      })
      .finally(() => {
        if (!cancelled) setHwLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeStudent, viewMode]);

  const handleTogglePin = useCallback(
    (studentId: number) => {
      if (!userId) return;
      setPinnedIds(togglePinnedStudent(userId, studentId));
    },
    [userId],
  );

  const handleToggleSelect = (studentId: number) => {
    setSelectedIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId],
    );
  };

  // Klavye gezinmesi (↑/↓, J/K, Enter, P, G)
  useEffect(() => {
    if (viewMode !== "list" || selectMode || drawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if (!displayedStudents.length || !activeStudent) return;

      const key = e.key.toLowerCase();
      if (e.key === "ArrowDown" || key === "j") {
        e.preventDefault();
        const nextIdx = Math.min(displayedStudents.length - 1, activeIndex + 1);
        const nextId = displayedStudents[nextIdx].student_id;
        setFocusedId(nextId);
        rowRefs.current.get(nextId)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp" || key === "k") {
        e.preventDefault();
        const prevIdx = Math.max(0, activeIndex - 1);
        const prevId = displayedStudents[prevIdx].student_id;
        setFocusedId(prevId);
        rowRefs.current.get(prevId)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        router.push(`/coach/ogrenciler/${activeStudent.student_id}`);
      } else if (key === "p") {
        e.preventDefault();
        handleTogglePin(activeStudent.student_id);
      } else if (key === "g") {
        e.preventDefault();
        setDrawer({ type: "gorusme", student: activeStudent });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewMode, selectMode, drawer, displayedStudents, activeIndex, activeStudent, router, handleTogglePin]);

  const selectedStudents = useMemo(
    () => students.filter((s) => selectedIds.includes(s.student_id)),
    [students, selectedIds],
  );

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds([]);
  };

  const resetFilters = () => {
    selectFilter("all");
    setSinifFilter("all");
    setSearchInput("");
  };

  const handleSnoozeReminder = () => {
    if (userId) snoozeReminders(userId, 24);
    setReminderHidden(true);
  };

  const copyPhone = async (phone: string) => {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhone(phone);
      window.setTimeout(() => setCopiedPhone(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const handleExport = async (format: "csv" | "xlsx") => {
    setExportOpen(false);
    if (displayedStudents.length === 0) return;
    setExportingFormat(format);
    setExportError(null);
    try {
      const blob = await downloadCoachStudentsExport(
        format,
        displayedStudents.map((s) => s.student_id),
      );
      downloadBlob(blob, `ogrencilerim.${format}`);
    } catch (e) {
      setExportError(e instanceof Error ? e.message : "Dışa aktarma başarısız.");
    } finally {
      setExportingFormat(null);
    }
  };

  const showReminder =
    !reminderHidden && (filterCounts.needs_meeting > 0 || filterCounts.overdue > 0);

  return (
    <div className="scrm-root">
      {/* ─── 1. Birleşik Komut & Filtre Alanı (Spatial Glass Dock) ─── */}
      <div className="scrm-dock">
        <div className="scrm-cmdbar">
          <div className="scrm-cmd-left">
            <div className="scrm-search-wrap">
              <span className="scrm-search-icon" aria-hidden>
                <Search size={15} strokeWidth={2} />
              </span>
              <input
                type="search"
                className="scrm-search"
                placeholder="Ad, sınıf veya okul no ara…"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                aria-label="Öğrenci ara"
              />
            </div>

            {showReminder && (
              <div className="scrm-reminder-pill" role="status">
                <span className="scrm-reminder-dot" aria-hidden />
                {filterCounts.needs_meeting > 0 && (
                  <button
                    type="button"
                    className="scrm-reminder-link"
                    onClick={() => selectFilter("needs_meeting")}
                  >
                    {filterCounts.needs_meeting} takip
                  </button>
                )}
                {filterCounts.needs_meeting > 0 && filterCounts.overdue > 0 && (
                  <span className="scrm-reminder-sep">·</span>
                )}
                {filterCounts.overdue > 0 && (
                  <button
                    type="button"
                    className="scrm-reminder-link"
                    onClick={() => selectFilter("overdue")}
                  >
                    {filterCounts.overdue} geciken
                  </button>
                )}
                <button
                  type="button"
                  className="scrm-reminder-close"
                  title="24 saat ertele"
                  aria-label="Hatırlatmayı 24 saat ertele"
                  onClick={handleSnoozeReminder}
                >
                  <X size={13} />
                </button>
              </div>
            )}
          </div>

          <div className="scrm-cmd-right">
            <div className="scrm-view-seg" role="group" aria-label="Görünüm modu">
              <button
                type="button"
                className={`scrm-view-btn${viewMode === "list" ? " is-active" : ""}`}
                onClick={() => setViewMode("list")}
                title="Liste + Önizleme"
              >
                <List size={14} />
                <span>Liste</span>
              </button>
              <button
                type="button"
                className={`scrm-view-btn${viewMode === "gallery" ? " is-active" : ""}`}
                onClick={() => setViewMode("gallery")}
                title="Galeri Kartları"
              >
                <LayoutGrid size={14} />
                <span>Galeri</span>
              </button>
            </div>

            <div className="scrm-export-wrap" ref={exportRef}>
              <button
                type="button"
                className="scrm-btn"
                onClick={() => setExportOpen((v) => !v)}
                disabled={displayedStudents.length === 0 || exportingFormat !== null}
              >
                <Download size={14} strokeWidth={2} />
                <span>{exportingFormat ? "…" : "Dışa Aktar"}</span>
              </button>
              {exportOpen && (
                <div className="scrm-export-menu" role="menu">
                  <button type="button" onClick={() => void handleExport("csv")}>
                    <FileText size={14} /> CSV olarak indir
                  </button>
                  <button type="button" onClick={() => void handleExport("xlsx")}>
                    <FileSpreadsheet size={14} /> Excel (.xlsx) indir
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className={`scrm-btn${selectMode ? " is-active" : ""}`}
              onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
            >
              {selectMode ? <X size={14} /> : <CheckSquare size={14} />}
              <span>{selectMode ? "Vazgeç" : "Toplu Seç"}</span>
            </button>
          </div>
        </div>

        <div className="scrm-filter-bar">
          <div className="scrm-tabs" role="tablist" aria-label="Hızlı filtreler">
            {FILTER_OPTIONS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={activeFilter === f.id}
                className={`scrm-tab${activeFilter === f.id ? " is-active" : ""}`}
                onClick={() => selectFilter(f.id)}
              >
                {f.icon}
                <span>{f.label}</span>
                <span className="scrm-tab-cnt">{filterCounts[f.id]}</span>
              </button>
            ))}
          </div>

          <div className="scrm-filter-selects">
            {sinifOptions.length > 1 && (
              <PortalSelect
                value={sinifFilter}
                ariaLabel="Sınıf filtresi"
                onChange={setSinifFilter}
                options={[
                  { value: "all", label: "Tüm sınıflar" },
                  ...sinifOptions.map((s) => ({ value: s, label: s })),
                ]}
              />
            )}

            <PortalSelect
              value={sortBy}
              ariaLabel="Sıralama"
              align="right"
              onChange={(val) => setSortBy(val as SortId)}
              options={SORT_OPTIONS.map((o) => ({ value: o.id, label: o.label }))}
            />
          </div>
        </div>
      </div>

      {exportError && (
        <div className="scrm-empty" style={{ borderColor: "var(--coach-bad-border)" }}>
          {exportError}
        </div>
      )}

      {/* ─── 3. Görünüm İçeriği ─── */}
      {loading ? (
        <div className="scrm-workspace">
          <div className="scrm-feed">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="scrm-skeleton-row" />
            ))}
          </div>
          <div className="scrm-inspector" style={{ height: 420 }}>
            <div className="scrm-skeleton-row" style={{ height: "100%", borderRadius: 22 }} />
          </div>
        </div>
      ) : error ? (
        <div className="scrm-empty">
          <AlertTriangle size={28} strokeWidth={1.7} />
          <h4>Liste yüklenemedi</h4>
          <p>{error}</p>
          <button type="button" className="scrm-btn" onClick={() => void loadStudents()}>
            Tekrar dene
          </button>
        </div>
      ) : displayedStudents.length === 0 ? (
        <div className="scrm-empty">
          <Search size={28} strokeWidth={1.6} />
          <h4>{students.length === 0 ? "Henüz atanmış öğrenci yok" : "Eşleşen öğrenci yok"}</h4>
          <p>
            {students.length === 0
              ? "Size atanmış aktif öğrenci bulunmuyor."
              : "Arama veya filtreleri temizleyerek tekrar deneyin."}
          </p>
          {students.length > 0 && (
            <button type="button" className="scrm-btn" onClick={resetFilters}>
              Filtreleri sıfırla
            </button>
          )}
        </div>
      ) : viewMode === "gallery" ? (
        /* ─── GALERİ (Sıfırdan Tasarlanan Spatial Glass Bento Kartlar) ─── */
        <div className="scrm-gallery">
          {displayedStudents.map((s) => {
            const sig = getPrioritySignal(s);
            const pinned = pinnedIds.includes(s.student_id);
            const isChecked = selectMode && selectedIds.includes(s.student_id);
            const overdue = s.overdue_homework_count ?? 0;
            const riskVal = s.risk_score ? Math.round(s.risk_score) : null;

            return (
              <article
                key={s.student_id}
                className={`scrm-gcard ${sig.tone}${isChecked ? " is-checked" : ""}`}
                onClick={() => {
                  if (selectMode) handleToggleSelect(s.student_id);
                  else router.push(`/coach/ogrenciler/${s.student_id}`);
                }}
              >
                <div className="scrm-gcard-glow" aria-hidden />

                <header className="scrm-gcard-head">
                  <div className="scrm-gcard-identity">
                    {selectMode && (
                      <input
                        type="checkbox"
                        className="scrm-check"
                        checked={isChecked}
                        onChange={() => handleToggleSelect(s.student_id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`${s.tam_ad} seç`}
                      />
                    )}
                    <span className={`scrm-avatar-ring ${sig.tone}`}>
                      <CoachStudentAvatar
                        ad={s.ad}
                        soyad={s.soyad}
                        profilFoto={s.profil_foto}
                        size="md"
                      />
                    </span>
                    <div className="scrm-gcard-meta">
                      <h3 className="scrm-gcard-name">{s.tam_ad}</h3>
                      <p className="scrm-gcard-sub">
                        {studentGroupLabel(s)}
                        {s.okul_no ? ` · ${s.okul_no}` : ""}
                      </p>
                    </div>
                  </div>

                  {!selectMode && (
                    <button
                      type="button"
                      className={`scrm-pin-btn scrm-gcard-pin${pinned ? " is-pinned" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTogglePin(s.student_id);
                      }}
                      title={pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
                      aria-label={pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
                    >
                      <Pin size={14} strokeWidth={2} />
                    </button>
                  )}
                </header>

                <div className="scrm-gcard-stats">
                  <div className={`scrm-gstat${overdue > 0 ? " is-alert" : ""}`}>
                    <strong>{overdue}</strong>
                    <span>Geciken</span>
                  </div>
                  <div className="scrm-gstat">
                    <strong>{formatShortDate(s.son_gorusme_tarihi)}</strong>
                    <span>Görüşme</span>
                  </div>
                  <div className="scrm-gstat">
                    <strong>{riskVal !== null ? riskVal : "—"}</strong>
                    <span>Risk</span>
                  </div>
                </div>

                <footer className="scrm-gcard-foot">
                  <span className={`scrm-pill ${sig.tone}`}>{sig.label}</span>
                  <div className="scrm-gcard-actions">
                    <button
                      type="button"
                      className="scrm-gact-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDrawer({ type: "gorusme", student: s });
                      }}
                      title="Görüşme ekle"
                      aria-label={`${s.tam_ad} görüşme ekle`}
                    >
                      <MessageSquare size={13} strokeWidth={2} />
                      <span>Görüşme</span>
                    </button>
                    <Link
                      href={`/coach/ogrenciler/${s.student_id}`}
                      className="scrm-gact-open"
                      onClick={(e) => e.stopPropagation()}
                      title="Öğrenci 360 aç"
                      aria-label={`${s.tam_ad} profili aç`}
                    >
                      <ArrowUpRight size={14} strokeWidth={2.2} />
                    </Link>
                  </div>
                </footer>
              </article>
            );
          })}
        </div>
      ) : (
        /* ─── LİSTE (Master-Detail + Klavye Gezinmesi + Canlı Inspector) ─── */
        <div className="scrm-workspace">
          <div className="scrm-feed-shell">
            <div className="scrm-feed-head">
              <span className="scrm-feed-title">Öğrenci Listesi</span>
              <span className="scrm-feed-count">{displayedStudents.length} kayıt</span>
            </div>
            <div className="scrm-col-head" aria-hidden="true">
              <span>Öğrenci</span>
              <span className="scrm-col-date">Son Görüşme</span>
              <span className="scrm-col-status">Durum</span>
            </div>
            <div className="scrm-feed" role="list" aria-label="Öğrenci listesi">
              {displayedStudents.map((s) => {
                const pinned = pinnedIds.includes(s.student_id);
                const sig = getPrioritySignal(s);
                const isFocused = !selectMode && activeStudent?.student_id === s.student_id;
                const isChecked = selectMode && selectedIds.includes(s.student_id);
                const meetingDays = daysSince(s.son_gorusme_tarihi);

                return (
                  <div
                    key={s.student_id}
                    ref={(el) => {
                      if (el) rowRefs.current.set(s.student_id, el);
                      else rowRefs.current.delete(s.student_id);
                    }}
                    role="listitem"
                    aria-current={isFocused ? "true" : undefined}
                    className={`scrm-row ${sig.tone}${isFocused ? " is-focused" : ""}${isChecked ? " is-checked" : ""}`}
                    onClick={() => {
                      if (selectMode) {
                        handleToggleSelect(s.student_id);
                      } else if (typeof window !== "undefined" && window.innerWidth < 1160) {
                        router.push(`/coach/ogrenciler/${s.student_id}`);
                      } else {
                        setFocusedId(s.student_id);
                      }
                    }}
                    onDoubleClick={() => {
                      if (!selectMode) router.push(`/coach/ogrenciler/${s.student_id}`);
                    }}
                  >
                    <div className="scrm-row-left">
                      {selectMode && (
                        <input
                          type="checkbox"
                          className="scrm-check"
                          checked={isChecked}
                          onChange={() => handleToggleSelect(s.student_id)}
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`${s.tam_ad} seç`}
                        />
                      )}
                      <span className={`scrm-avatar-ring ${sig.tone}`}>
                        <CoachStudentAvatar
                          ad={s.ad}
                          soyad={s.soyad}
                          profilFoto={s.profil_foto}
                          size="sm"
                        />
                      </span>
                    </div>

                    <div className="scrm-row-main">
                      <div className="scrm-row-title">
                        <strong>{s.tam_ad}</strong>
                        {pinned && <Pin size={12} color="var(--coach-primary)" aria-label="Sabitlendi" />}
                      </div>
                      <div className="scrm-row-sub">
                        <span>{studentGroupLabel(s)}</span>
                        {s.okul_no && <span>No: {s.okul_no}</span>}
                      </div>
                    </div>

                    <div className="scrm-row-meta">
                      <span className="scrm-row-date" title="Son görüşme">
                        {formatShortDate(s.son_gorusme_tarihi)}
                        {meetingDays !== null && meetingDays > 0 ? ` · ${meetingDays}g` : ""}
                      </span>
                    </div>

                    <div className="scrm-row-badges">
                      <span className={`scrm-pill ${sig.tone}`}>{sig.label}</span>
                      {!selectMode && (
                        <div className="scrm-row-actions">
                          <button
                            type="button"
                            className="scrm-row-act-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              setDrawer({ type: "gorusme", student: s });
                            }}
                            title="Görüşme ekle"
                            aria-label={`${s.tam_ad} görüşme ekle`}
                          >
                            <MessageSquare size={13} strokeWidth={2} />
                          </button>
                          <button
                            type="button"
                            className={`scrm-pin-btn${pinned ? " is-pinned" : ""}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTogglePin(s.student_id);
                            }}
                            title={pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
                            aria-label={pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
                          >
                            <Pin size={13} strokeWidth={2} />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="scrm-kbd-hint" aria-hidden>
              <span><kbd>↑</kbd> <kbd>↓</kbd> gezin</span>
              <span><kbd>↵</kbd> 360 aç</span>
              <span><kbd>P</kbd> sabitle</span>
              <span><kbd>G</kbd> görüşme</span>
            </div>
          </div>

          {/* Sağ: Zengin Canlı İnceleme Paneli (Inspector) */}
          {activeStudent && activeSignal && (
            <aside className="scrm-inspector scrm-inspector--compact" aria-label="Seçili öğrenci önizlemesi">
              <div className="scrm-insp-topbar">
                <div className="scrm-insp-top-left">
                  <span className={`scrm-pill ${activeSignal.tone}`}>{activeSignal.label}</span>
                  <button
                    type="button"
                    className={`scrm-pin-btn${pinnedIds.includes(activeStudent.student_id) ? " is-pinned" : ""}`}
                    onClick={() => handleTogglePin(activeStudent.student_id)}
                    title={pinnedIds.includes(activeStudent.student_id) ? "Sabitlemeyi kaldır" : "Sabitle"}
                  >
                    <Pin size={14} strokeWidth={2} />
                  </button>
                </div>
                <div className="scrm-insp-nav">
                  <button
                    type="button"
                    disabled={activeIndex <= 0}
                    onClick={() => setFocusedId(displayedStudents[activeIndex - 1].student_id)}
                    aria-label="Önceki öğrenci"
                  >
                    <ChevronLeft size={13} />
                  </button>
                  <span>
                    {activeIndex + 1}/{displayedStudents.length}
                  </span>
                  <button
                    type="button"
                    disabled={activeIndex >= displayedStudents.length - 1}
                    onClick={() => setFocusedId(displayedStudents[activeIndex + 1].student_id)}
                    aria-label="Sonraki öğrenci"
                  >
                    <ChevronRight size={13} />
                  </button>
                </div>
              </div>

              <div className="scrm-insp-body">
                <div className="scrm-insp-idrow">
                  <div className="scrm-insp-avatar-sm">
                    <CoachStudentAvatar
                      ad={activeStudent.ad}
                      soyad={activeStudent.soyad}
                      profilFoto={activeStudent.profil_foto}
                      size="md"
                    />
                  </div>
                  <div className="scrm-insp-title">
                    <h3>{activeStudent.tam_ad}</h3>
                    <p>
                      {studentGroupLabel(activeStudent, "Sınıf yok")}
                      {activeStudent.okul_no ? ` · No: ${activeStudent.okul_no}` : ""}
                    </p>
                  </div>
                </div>

                <div className="scrm-insp-metrics">
                  <div className="scrm-im">
                    <strong>{formatShortDate(activeStudent.son_gorusme_tarihi)}</strong>
                    <span>Son Görüşme</span>
                  </div>
                  <div className={`scrm-im${(activeStudent.overdue_homework_count ?? 0) > 0 ? " is-alert" : ""}`}>
                    <strong>{activeStudent.overdue_homework_count ?? 0}</strong>
                    <span>Geciken</span>
                  </div>
                  <div className={`scrm-im${activeStudent.risk_seviyesi === "high" ? " is-alert" : ""}`}>
                    <strong>{activeStudent.risk_score ? Math.round(activeStudent.risk_score) : "—"}</strong>
                    <span>Risk</span>
                  </div>
                </div>

                <div className="scrm-insp-actions">
                  <CoachStudentQuickActions
                    ogrenciTelefon={activeStudent.telefon}
                    ogrenciWhatsappUygun={activeStudent.whatsapp_uygun !== false}
                    veliTelefon={activeStudent.veli_telefon}
                    veliId={activeStudent.veli_id ?? undefined}
                    ogrenciId={activeStudent.student_id}
                    ogrenciAd={activeStudent.tam_ad}
                    onCall={() => setDrawer({ type: "call", student: activeStudent })}
                    onGorusme={() => setDrawer({ type: "gorusme", student: activeStudent })}
                    onRisk={() => setDrawer({ type: "risk", student: activeStudent })}
                  />
                </div>

                <div className="scrm-insp-cta-row">
                  <Link href={`/coach/ogrenciler/${activeStudent.student_id}`} className="scrm-insp-cta">
                    <span>Öğrenci 360 Aç</span>
                    <ArrowUpRight size={14} strokeWidth={2.2} />
                  </Link>
                  {(() => {
                    const pendingControlHw =
                      activeHws.find((hw) => hw.status === "OVERDUE") ||
                      activeHws.find((hw) => hw.status !== "COMPLETED");
                    const hasPendingControl =
                      Boolean(pendingControlHw) || (activeStudent.overdue_homework_count ?? 0) > 0;
                    if (hasPendingControl) {
                      return (
                        <Link
                          href={
                            pendingControlHw
                              ? `/coach/odev/kontrol/${pendingControlHw.id}`
                              : "/coach/odev/kontrol"
                          }
                          className="scrm-insp-cta-sec is-control"
                          title="Önce bekleyen ödevi kontrol et"
                        >
                          <ClipboardCheck size={14} strokeWidth={2.2} />
                          <span>Ödev Kontrol</span>
                        </Link>
                      );
                    }
                    return (
                      <Link
                        href={`/coach/odev/ver?student=${activeStudent.student_id}&locked=1&return=${encodeURIComponent("/coach/ogrenciler")}`}
                        className="scrm-insp-cta-sec"
                      >
                        <Plus size={14} strokeWidth={2.2} />
                        <span>Ödev Ver</span>
                      </Link>
                    );
                  })()}
                </div>

                {(activeStudent.telefon || activeStudent.veli_telefon) && (
                  <div className="scrm-phones">
                    {activeStudent.telefon && (
                      <button
                        type="button"
                        className="scrm-phone-chip"
                        onClick={() => void copyPhone(activeStudent.telefon!)}
                        title="Numarayı kopyala"
                      >
                        <div className="scrm-phone-copy">
                          <small>Öğrenci</small>
                          <span>{activeStudent.telefon}</span>
                        </div>
                        {copiedPhone === activeStudent.telefon ? <Check size={12} color="var(--coach-good)" /> : <Copy size={12} />}
                      </button>
                    )}
                    {activeStudent.veli_telefon && (
                      <button
                        type="button"
                        className="scrm-phone-chip"
                        onClick={() => void copyPhone(activeStudent.veli_telefon!)}
                        title={activeStudent.veli_ad ? `${activeStudent.veli_ad} — numarayı kopyala` : "Numarayı kopyala"}
                      >
                        <div className="scrm-phone-copy">
                          <small>{activeStudent.veli_ad ? `Veli · ${activeStudent.veli_ad}` : "Veli"}</small>
                          <span>{activeStudent.veli_telefon}</span>
                        </div>
                        {copiedPhone === activeStudent.veli_telefon ? <Check size={12} color="var(--coach-good)" /> : <Copy size={12} />}
                      </button>
                    )}
                  </div>
                )}

                {/* Canlı Son Ödevler */}
                <div className="scrm-hw-box">
                  <div className="scrm-hw-head">
                    <span>Son Ödevler</span>
                    <Link href={`/coach/ogrenciler/${activeStudent.student_id}?tab=odevler`}>Tümü</Link>
                  </div>
                  {hwLoading ? (
                    <div className="scrm-skeleton-row" style={{ height: 34, borderRadius: 9 }} />
                  ) : activeHws.length === 0 ? (
                    <span style={{ fontSize: 11.5, color: "var(--coach-muted)" }}>
                      Kayıtlı ödev bulunamadı.
                    </span>
                  ) : (
                    <div className="scrm-hw-list">
                      {activeHws.slice(0, 3).map((hw) => {
                        const st = homeworkStatusPill(hw);
                        const pct =
                          hw.total_tasks > 0
                            ? Math.round((hw.completed_tasks / hw.total_tasks) * 100)
                            : 0;
                        return (
                          <Link
                            key={hw.id}
                            href={`/coach/odev/kontrol/${hw.id}`}
                            className="scrm-hw-item"
                          >
                            <div className="scrm-hw-top">
                              <strong>{hw.title || "Ödev"}</strong>
                              <span className={`scrm-pill ${st.cls}`}>{st.label}</span>
                            </div>
                            <div className="scrm-hw-bar" aria-hidden>
                              <span style={{ width: `${pct}%` }} />
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </aside>
          )}
        </div>
      )}

      {/* ─── Yüzen Toplu İşlem Çubuğu ─── */}
      {selectMode && selectedIds.length > 0 && (
        <div className="scrm-bulk-bar" role="status">
          <span>{selectedIds.length} öğrenci seçildi</span>
          <button
            type="button"
            className="scrm-bulk-cta"
            onClick={() => setDrawer({ type: "bulk", students: selectedStudents })}
          >
            <Calendar size={14} />
            <span>Toplu Görüşme</span>
          </button>
          <button
            type="button"
            className="scrm-pin-btn"
            onClick={exitSelectMode}
            aria-label="Seçimi temizle"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {drawer?.type === "call" && (
        <StudentCallModal
          studentId={drawer.student.student_id}
          studentName={drawer.student.tam_ad}
          studentPhone={drawer.student.telefon}
          studentWhatsappOk={drawer.student.whatsapp_uygun !== false}
          parentPhone={drawer.student.veli_telefon}
          parentId={drawer.student.veli_id ?? undefined}
          parentName={drawer.student.veli_ad}
          onClose={() => setDrawer(null)}
        />
      )}
      {drawer?.type === "gorusme" && (
        <GorusmeEkleDrawer
          studentId={drawer.student.student_id}
          studentName={drawer.student.tam_ad}
          onClose={() => setDrawer(null)}
          onSuccess={() => {
            hwCacheRef.current.clear();
            void loadStudents();
          }}
        />
      )}
      {drawer?.type === "risk" && (
        <RiskBildirDrawer
          studentId={drawer.student.student_id}
          studentName={drawer.student.tam_ad}
          onClose={() => setDrawer(null)}
          onSuccess={() => {
            hwCacheRef.current.clear();
            void loadStudents();
          }}
        />
      )}
      {drawer?.type === "bulk" && (
        <BulkGorusmeDrawer
          students={drawer.students.map((s) => ({ id: s.student_id, tam_ad: s.tam_ad }))}
          onClose={() => setDrawer(null)}
          onSuccess={() => {
            hwCacheRef.current.clear();
            void loadStudents();
            exitSelectMode();
          }}
        />
      )}
    </div>
  );
}
