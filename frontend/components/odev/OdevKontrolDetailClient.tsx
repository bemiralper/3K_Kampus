"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Ban, BookOpen, Bookmark, Calendar, CalendarClock, CheckCircle2, ChevronLeft, FileText, FolderOpen, Lock, LockOpen, Send, Trash2, X, XCircle } from "lucide-react";
import {
  fetchAssignmentDetail,
  updateTaskCompletionStatus,
  batchUpdateTaskCompletionStatus,
  resetTaskCompletionStatus,
  resetAllTaskCompletionStatuses,
  updateTaskEvaluationNote,
  postponeAssignment,
  reactivateAssignment,
  openAssignmentForCoach,
  setAssignmentControlDate,
  requestAssignmentUnlock,
  updateAssignmentRiskStatus,
  assignAssignment,
  updateLateNote,
  markAllNotDone,
  deleteAssignment,
  downloadAssignmentServerPdf,
} from "@/lib/resources-api";
import { useOdevKontrolPaths, buildNewAssignmentFromKontrolHref } from "@/components/odev/OdevKontrolPaths";
import AssignmentNotifySendModal, { formatNotifySentToast } from "@/components/odev/AssignmentNotifySendModal";
import { getRiskColor, isOverdue, statusBadgeClass } from "@/components/odev/statusTokens";
import { stripCompletionTitleSuffix } from "@/components/odev/odevCompletionHelpers";
import NoteHtml from "@/components/odev/NoteHtml";
// ─── Types ───
interface AssignmentTask {
  id: number;
  lesson_block: number;
  content: number | null;
  task_type: string;
  task_type_display: string;
  title: string;
  description: string;
  is_required: boolean;
  question_count: number | null;
  remaining_question_count?: number | null;
  quota_kind?: string;
  page_count: number | null;
  estimated_duration_minutes: number | null;
  order: number;
  status: string;
  status_display: string;
  completion_status: string;
  completion_status_display: string;
  task_completion_percent: number;
  completed_question_count: number | null;
  completed_page_count: number | null;
  coach_evaluation_note: string;
  evaluated_at: string | null;
  actual_duration_minutes: number | null;
  completed_at: string | null;
  student_feedback: string | null;
  student_prepared?: boolean;
  is_completion_task: boolean;
  previous_task_completion_percent: number | null;
  previous_assignment_title: string;
  created_at: string;
  updated_at: string;
  content_topic_name: string | null;
}

interface AssignmentLesson {
  id: number;
  assignment: number;
  lesson: number;
  lesson_name: string;
  order: number;
  resource_book: number | null;
  resource_book_name: string | null;
  content_mode: string;
  content_mode_display: string;
  topic_name: string;
  notes: string;
  tasks: AssignmentTask[];
}

interface ReportSummary {
  total_tasks: number;
  done_tasks: number;
  not_done_tasks: number;
  partial_tasks: number;
  pending_tasks: number;
  total_questions: number;
  completed_questions: number;
  remaining_questions: number;
  total_pages: number;
  completed_pages: number;
  remaining_pages: number;
  question_completion_percent: number;
  page_completion_percent: number;
  task_completion_percent: number;
  overall_completion_percent: number;
}

interface AssignmentDetail {
  id: number;
  student: number;
  student_name: string;
  student_info: { id: number; ad: string; soyad: string; profil_foto?: string | null } | null;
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
  completed_date: string | null;
  completion_percent: number;
  postpone_count: number;
  original_due_date: string | null;
  postpone_reason: string;
  max_postpone: number;
  late_submission_note: string;
  is_late_submission: boolean;
  late_days: number;
  non_submission_reason: string;
  non_submission_note: string;
  is_control_locked?: boolean;
  can_override_control_lock?: boolean;
  /** Yönetici kontrol tarihi geçmiş ödevi koça açtıysa true. */
  control_opened_for_coach?: boolean;
  control_opened_at?: string | null;
  control_opened_by_name?: string | null;
  /** Yönetici bu ödevi koça açabilir mi (kontrol tarihi geçmiş + yetki). */
  can_open_for_coach?: boolean;
  /** Koç bu ödeve yeni kontrol tarihi verebilir mi (koça açılmış olmalı). */
  can_set_control_date?: boolean;
  /** Koçun yöneticiye gönderdiği kilit açma talebi. */
  unlock_requested_at?: string | null;
  unlock_request_reason?: string;
  unlock_requested_by_name?: string | null;
  can_request_unlock?: boolean;
  has_been_notified?: boolean;
  deletion_audit?: {
    deleted_at: string;
    deleted_by_name: string | null;
    deletion_reason: string;
    restored_at: string | null;
    restored_by_name: string | null;
  } | null;
  coach_notes: string;
  student_notes: string;
  lessons: AssignmentLesson[];
  report_summary: ReportSummary;
  created_at: string;
  updated_at: string;
}

// ─── Helpers ───
const formatDate = (d: string | null) => {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric" });
};

const formatDatetime = (d: string | null) => {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("tr-TR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const PERCENT_OPTIONS = [10, 20, 30, 40, 50, 60, 70, 80, 90];

const getCompletionBadge = (cs: string) => {
  switch (cs) {
    case "DONE": return { bg: "rgba(16, 185, 129, 0.12)", text: "#047857", label: "Tamam", border: "rgba(16, 185, 129, 0.3)" };
    case "NOT_DONE": return { bg: "rgba(229, 72, 77, 0.1)", text: "#be123c", label: "Çözülmedi", border: "rgba(229, 72, 77, 0.28)" };
    case "PARTIAL": return { bg: "rgba(245, 158, 11, 0.12)", text: "#b45309", label: "Kısmi", border: "rgba(245, 158, 11, 0.32)" };
    default: return { bg: "var(--coach-surface-subtle, #f1f5f9)", text: "var(--coach-muted, #64748b)", label: "Sırada", border: "var(--coach-border, #e2e8f0)" };
  }
};

// ─── Component ───
export default function OdevKontrolDetailClient({
  variant = "admin",
}: {
  variant?: "admin" | "coach";
}) {
  const isCoach = variant === "coach";
  const paths = useOdevKontrolPaths();
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const assignmentId = params.id as string;

  const [assignment, setAssignment] = useState<AssignmentDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<number | null>(null);
  const [expandedLessons, setExpandedLessons] = useState<Set<number>>(new Set());
  const [viewMode, setViewMode] = useState<"detail" | "focus">("detail");
  const [focusSubject, setFocusSubject] = useState<string | null>(null);
  const [taskFilter, setTaskFilter] = useState<"all" | "pending" | "prepared">("all");
  const [focusedTaskId, setFocusedTaskId] = useState<number | null>(null);
  const [pendingExitHref, setPendingExitHref] = useState<string | null>(null);

  useEffect(() => {
    if (variant !== "coach") return;
    try {
      const saved = window.localStorage.getItem("coach-odev-view-mode");
      if (saved === "detail" || saved === "focus") {
        setViewMode(saved);
      }
    } catch {
      /* ignore */
    }
  }, [variant]);

  const changeViewMode = (mode: "detail" | "focus") => {
    setViewMode(mode);
    try {
      window.localStorage.setItem("coach-odev-view-mode", mode);
    } catch {
      /* ignore */
    }
  };
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = useCallback((msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const localDateIso = (d: Date = new Date()) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  // Erteleme modal
  const [showPostponeModal, setShowPostponeModal] = useState(false);
  const [postponeDate, setPostponeDate] = useState("");
  const [postponeReason, setPostponeReason] = useState("");
  const [postponing, setPostponing] = useState(false);

  // Yönetici: kilitli ödevi yeniden aktif et
  const [showReactivateModal, setShowReactivateModal] = useState(false);
  const [reactivateDate, setReactivateDate] = useState("");
  const [reactivateReason, setReactivateReason] = useState("");
  const [reactivating, setReactivating] = useState(false);

  // Yönetici ödevi koça açar → koç yeni kontrol tarihini kendisi belirler
  const [openingForCoach, setOpeningForCoach] = useState(false);
  const [showControlDateModal, setShowControlDateModal] = useState(false);
  const [controlDate, setControlDate] = useState("");
  const [controlDateReason, setControlDateReason] = useState("");
  const [savingControlDate, setSavingControlDate] = useState(false);

  // Koç → yöneticiye kilit açma talebi modalı
  const [showUnlockRequestModal, setShowUnlockRequestModal] = useState(false);
  const [unlockRequestReason, setUnlockRequestReason] = useState("");
  const [sendingUnlockRequest, setSendingUnlockRequest] = useState(false);

  // Eksik % seçimi aktif görev
  const [partialTaskId, setPartialTaskId] = useState<number | null>(null);
  const [partialSolvedCount, setPartialSolvedCount] = useState<string>('');

  // Not ekleme
  const [editingNoteTaskId, setEditingNoteTaskId] = useState<number | null>(null);
  const [noteText, setNoteText] = useState("");

  // Geç teslim notu
  const [editingLateNote, setEditingLateNote] = useState(false);
  const [lateNoteText, setLateNoteText] = useState("");

  // Ödev Getirilmedi modalı
  const [showNotDoneModal, setShowNotDoneModal] = useState(false);
  const [notDoneReason, setNotDoneReason] = useState("NOT_BROUGHT");
  const [notDoneNote, setNotDoneNote] = useState("");

  // Silme modalı
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletionReason, setDeletionReason] = useState("");
  const [deleting, setDeleting] = useState(false);

  const [showSendModal, setShowSendModal] = useState<"plan" | "report" | null>(null);
  const [pdfDownloadBusy, setPdfDownloadBusy] = useState<"plan" | "report" | null>(null);
  /** Kontrol yeni tamamlandığında: ödev ver / WhatsApp / kapat seçenekleri */
  const [showCompletionChooser, setShowCompletionChooser] = useState(false);
  const [bulkSaving, setBulkSaving] = useState(false);
  const [markingNotDone, setMarkingNotDone] = useState(false);

  // Kontrol tamamlandı ama tekrar düzenleme modu
  const [isReEditing, setIsReEditing] = useState(false);

  const initialLoadDone = useRef(false);

  const expandedStorageKey = `odev-kontrol-expanded:${assignmentId}`;
  const completionDismissKey = `odev-kontrol-completion-dismissed:${assignmentId}`;

  const persistExpanded = useCallback((next: Set<number>) => {
    try {
      sessionStorage.setItem(expandedStorageKey, JSON.stringify([...next]));
    } catch { /* ignore */ }
  }, [expandedStorageKey]);

  const openCompletionChooserIfNeeded = useCallback(() => {
    try {
      if (sessionStorage.getItem(completionDismissKey) === "1") return;
    } catch { /* ignore */ }
    setShowCompletionChooser(true);
  }, [completionDismissKey]);

  const dismissCompletionChooser = useCallback(() => {
    try {
      sessionStorage.setItem(completionDismissKey, "1");
    } catch { /* ignore */ }
    setShowCompletionChooser(false);
  }, [completionDismissKey]);

  const activeAssignmentId = useRef(assignmentId);
  activeAssignmentId.current = assignmentId;
  const mutationInFlight = useRef(false);
  const mergeTaskMutation = (tasks: AssignmentTask[], summary?: Partial<AssignmentDetail>) => {
    if (!assignment || assignment.id !== Number(activeAssignmentId.current) || !summary) return null;
    const byId = new Map(tasks.filter(Boolean).map((task) => [task.id, task]));
    const updated: AssignmentDetail = {
      ...assignment, ...summary,
      lessons: assignment.lessons.map((lesson) => ({ ...lesson, tasks: lesson.tasks.map((task) => byId.has(task.id) ? { ...task, ...byId.get(task.id)! } : task) })),
    };
    setAssignment(updated);
    return updated;
  };

  const detailRequest = useRef<AbortController | null>(null);
  const fetchAssignment = useCallback(async (): Promise<AssignmentDetail | null> => {
    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    // Sadece ilk yüklemede loading göster, sonraki refresh'lerde scroll bozulmasın
    if (!initialLoadDone.current) setLoading(true);
    try {
      const result = await fetchAssignmentDetail(Number(assignmentId), { signal: controller.signal });
      if (controller.signal.aborted) return null;
      if (result.success !== false && result.data) {
        const data = result.data as unknown as AssignmentDetail;
        setAssignment(data);
        // Sadece ilk yüklemede expanded durumunu kur (sessionStorage tercih edilir)
        if (!initialLoadDone.current) {
          let restored: Set<number> | null = null;
          try {
            const raw = sessionStorage.getItem(expandedStorageKey);
            if (raw) {
              const ids = (JSON.parse(raw) as unknown[])
                .map((x) => Number(x))
                .filter((n) => Number.isFinite(n));
              restored = new Set(ids);
            }
          } catch { /* ignore */ }

          if (restored) {
            setExpandedLessons(restored);
          } else {
            // İlk ziyaret: yalnızca bekleyen görevli dersleri açık tut
            const pendingIds = new Set<number>(
              (data.lessons || [])
                .filter((l: AssignmentLesson) =>
                  (l.tasks || []).some((t) => t.completion_status === "PENDING"),
                )
                .map((l: AssignmentLesson) => l.id as number),
            );
            setExpandedLessons(pendingIds);
            try {
              sessionStorage.setItem(expandedStorageKey, JSON.stringify([...pendingIds]));
            } catch { /* ignore */ }
          }
        }
        setLoading(false);
        initialLoadDone.current = true;
        return data;
      }
    } catch (e) {
      if (controller.signal.aborted) return null;
      console.error("Yüklenemedi:", e);
      flash("❌ Ödev verileri yüklenemedi");
    }
    setLoading(false);
    initialLoadDone.current = true;
    return null;
  }, [assignmentId, expandedStorageKey]);

  useEffect(() => {
    initialLoadDone.current = false;
    setAssignment(null);
    fetchAssignment();
    return () => detailRequest.current?.abort();
  }, [fetchAssignment]);

  /* Ödev verdikten sonra kontrol rapor WhatsApp'ına dönüş */
  useEffect(() => {
    if (loading || !assignment) return;
    if (searchParams.get("notify") !== "report") return;
    setShowSendModal("report");
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("notify");
      window.history.replaceState({}, "", url.pathname + (url.search || ""));
    } catch { /* ignore */ }
  }, [searchParams, loading, assignment]);

  /* ─── Escape key ile tüm modalları güvenli kapat ─── */
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (showSendModal) setShowSendModal(null);
      else if (showCompletionChooser) dismissCompletionChooser();
      else if (pendingExitHref) setPendingExitHref(null);
      else if (showDeleteModal) {
        if (!deleting) {
          setShowDeleteModal(false);
          setDeletionReason("");
        }
      } else if (showNotDoneModal) {
        if (!markingNotDone) setShowNotDoneModal(false);
      } else if (showPostponeModal) {
        if (!postponing) setShowPostponeModal(false);
      } else if (showReactivateModal) {
        if (!reactivating) setShowReactivateModal(false);
      } else if (showControlDateModal) {
        if (!savingControlDate) setShowControlDateModal(false);
      } else if (showUnlockRequestModal) {
        if (!sendingUnlockRequest) setShowUnlockRequestModal(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [
    showSendModal,
    showCompletionChooser,
    dismissCompletionChooser,
    pendingExitHref,
    showDeleteModal,
    deleting,
    showNotDoneModal,
    markingNotDone,
    showPostponeModal,
    postponing,
    showReactivateModal,
    reactivating,
    showControlDateModal,
    savingControlDate,
    showUnlockRequestModal,
    sendingUnlockRequest,
  ]);

  // ─── Canlı Özet Hesaplama (client-side) ───
  const liveSummary = useMemo(() => {
    if (!assignment) return null;
    const tasks = assignment.lessons.flatMap(l => l.tasks);
    const total = tasks.length;
    const done = tasks.filter(t => t.completion_status === "DONE").length;
    const notDone = tasks.filter(t => t.completion_status === "NOT_DONE").length;
    const partial = tasks.filter(t => t.completion_status === "PARTIAL").length;
    const pending = tasks.filter(t => t.completion_status === "PENDING").length;
    const totalQ = tasks.reduce((s, t) => s + (t.question_count || 0), 0);
    const completedQ = tasks.reduce((s, t) => s + (t.completed_question_count || 0), 0);
    const totalP = tasks.reduce((s, t) => s + (t.page_count || 0), 0);
    const completedP = tasks.reduce((s, t) => s + (t.completed_page_count || 0), 0);
    const preparedTasks = tasks.filter(t => t.student_prepared);
    const pendingPreparedTasks = preparedTasks.filter(t => t.completion_status === "PENDING");
    const totalFocusMinutes = tasks.reduce((s, t) => s + (t.actual_duration_minutes || 0), 0);
    return {
      total, done, notDone, partial, pending,
      totalQ, completedQ, remainingQ: totalQ - completedQ,
      totalP, completedP, remainingP: totalP - completedP,
      preparedCount: preparedTasks.length,
      pendingPreparedTasks,
      totalFocusMinutes,
      questionPct: totalQ > 0 ? Math.round(completedQ / totalQ * 100) : 0,
      pagePct: totalP > 0 ? Math.round(completedP / totalP * 100) : 0,
      taskPct: total > 0 ? Math.round(done / total * 100) : 0,
      overallPct: total > 0 ? Math.round(tasks.reduce((s, t) => s + t.task_completion_percent, 0) / total) : 0,
    };
  }, [assignment]);

  useEffect(() => {
    if (variant !== "coach") return;
    if (!assignment || assignment.is_control_locked || assignment.status === "COMPLETED" || !liveSummary) return;
    const partial = liveSummary.pending > 0 && liveSummary.pending < liveSummary.total;
    if (!partial) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [variant, assignment, liveSummary]);

  useEffect(() => {
    if (variant !== "coach" || !assignment || assignment.is_control_locked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        showPostponeModal ||
        showNotDoneModal ||
        showDeleteModal ||
        showReactivateModal ||
        showControlDateModal ||
        showUnlockRequestModal ||
        showCompletionChooser ||
        showSendModal ||
        pendingExitHref
      ) {
        return;
      }
      const flatTasks = assignment.lessons.flatMap((l) => l.tasks);
      if (flatTasks.length === 0) return;

      const key = e.key.toLowerCase();
      if (key === "arrowdown" || key === "j") {
        e.preventDefault();
        const idx = focusedTaskId == null ? -1 : flatTasks.findIndex((t) => t.id === focusedTaskId);
        const next = flatTasks[Math.min(flatTasks.length - 1, idx + 1)];
        if (next) {
          setFocusedTaskId(next.id);
          document.querySelector(`[data-task-id="${next.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        return;
      }
      if (key === "arrowup" || key === "k") {
        e.preventDefault();
        const idx = focusedTaskId == null ? flatTasks.length : flatTasks.findIndex((t) => t.id === focusedTaskId);
        const prev = flatTasks[Math.max(0, idx - 1)];
        if (prev) {
          setFocusedTaskId(prev.id);
          document.querySelector(`[data-task-id="${prev.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
        return;
      }
      if (focusedTaskId == null) return;
      const current = flatTasks.find((t) => t.id === focusedTaskId);
      if (!current) return;

      if (key === "y") {
        e.preventDefault();
        void handleUpdateTaskStatus(current.id, "DONE");
        const idx = flatTasks.findIndex((t) => t.id === current.id);
        const next = flatTasks[idx + 1];
        if (next) setFocusedTaskId(next.id);
      } else if (key === "n") {
        e.preventDefault();
        void handleUpdateTaskStatus(current.id, "NOT_DONE");
        const idx = flatTasks.findIndex((t) => t.id === current.id);
        const next = flatTasks[idx + 1];
        if (next) setFocusedTaskId(next.id);
      } else if (key === "e") {
        e.preventDefault();
        void handleUpdateTaskStatus(current.id, "PARTIAL");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [variant, assignment, focusedTaskId, showPostponeModal, showNotDoneModal, showDeleteModal, showReactivateModal, showControlDateModal, showUnlockRequestModal, showCompletionChooser, showSendModal, pendingExitHref]);

  // ─── Actions ───
  const collapseFullyControlledLessons = useCallback((data: AssignmentDetail | null) => {
    if (!data) return;
    setExpandedLessons((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const lesson of data.lessons || []) {
        const tasks = lesson.tasks || [];
        const controlled =
          tasks.length > 0 && tasks.every((t) => t.completion_status !== "PENDING");
        if (controlled && next.has(lesson.id)) {
          next.delete(lesson.id);
          changed = true;
        }
      }
      if (changed) {
        try {
          sessionStorage.setItem(expandedStorageKey, JSON.stringify([...next]));
        } catch { /* ignore */ }
        return next;
      }
      return prev;
    });
  }, [expandedStorageKey]);

  const handleUpdateTaskStatus = async (
    taskId: number,
    completionStatus: string,
    pct?: number,
    solvedCount?: number,
  ) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setSaving(taskId);
    const wasCompleted = assignment?.status === "COMPLETED";
    try {
      const body: {
        completion_status: string;
        task_completion_percent?: number;
        completed_question_count?: number;
      } = { completion_status: completionStatus };
      if (completionStatus === "PARTIAL" && solvedCount !== undefined) {
        body.completed_question_count = solvedCount;
      } else if (completionStatus === "PARTIAL" && pct !== undefined) {
        body.task_completion_percent = pct;
      }
      const result = await updateTaskCompletionStatus(taskId, body);
      if (result.success) {
        const partialLabel = solvedCount !== undefined
          ? `⚠️ Eksik: ${solvedCount} soru`
          : `⚠️ Eksik: %${pct}`;
        flash(completionStatus === "DONE" ? "Tamam olarak işaretlendi" : completionStatus === "NOT_DONE" ? "Çözülmedi olarak işaretlendi" : partialLabel);
        const updated = result.assignment_summary
          ? mergeTaskMutation([result.data as unknown as AssignmentTask], result.assignment_summary as Partial<AssignmentDetail>)
          : await fetchAssignment();
        setPartialTaskId(null);
        collapseFullyControlledLessons(updated);
        if (!wasCompleted && updated?.status === "COMPLETED") {
          openCompletionChooserIfNeeded();
        }
      } else {
        flash("❌ " + (result.error || "İşlem başarısız"));
      }
    } catch { flash("❌ Bağlantı hatası"); }
    mutationInFlight.current = false;
    setSaving(null);
  };

  const handleBulkUpdateTasks = async (
    tasks: AssignmentTask[],
    completionStatus: "DONE" | "NOT_DONE",
  ) => {
    if (!assignment || !tasks.length || bulkSaving || mutationInFlight.current) return;
    const locked =
      !assignment.can_override_control_lock && (
        !!assignment.non_submission_reason ||
        !!assignment.is_control_locked ||
        (assignment.status === "COMPLETED" && !isReEditing)
      );
    if (locked) return;
    const targets = tasks.filter((t) => t.completion_status !== completionStatus);
    if (!targets.length) {
      flash(completionStatus === "DONE" ? "Hepsi zaten yaptı" : "Hepsi zaten yapmadı");
      return;
    }
    mutationInFlight.current = true;
    setBulkSaving(true);
    const wasCompleted = assignment.status === "COMPLETED";
    try {
      const result = await batchUpdateTaskCompletionStatus(targets.map((task) => task.id), completionStatus);
      if (result.success && result.data) {
        const updated = mergeTaskMutation(result.data.tasks as unknown as AssignmentTask[], result.data.assignment_summary as Partial<AssignmentDetail>);
        flash(`${targets.length} görev güncellendi`);
        collapseFullyControlledLessons(updated);
        if (!wasCompleted && updated?.status === "COMPLETED") openCompletionChooserIfNeeded();
      } else {
        flash("❌ " + (result.error || "Toplu işaretleme başarısız"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
    mutationInFlight.current = false;
    setBulkSaving(false);
  };

  const handleSaveNote = async (taskId: number) => {
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setSaving(taskId);
    try {
      const result = await updateTaskEvaluationNote(taskId, noteText);
      if (result.success) {
        flash("✅ Not kaydedildi");
        mergeTaskMutation([result.data as unknown as AssignmentTask], {});
        setEditingNoteTaskId(null);
        setNoteText("");
      } else {
        flash("❌ " + (result.error || "Not kaydedilemedi"));
      }
    } catch { flash("❌ Not kaydedilemedi"); }
    finally { mutationInFlight.current = false; setSaving(null); }
  };

  const handleDeleteNote = async (taskId: number) => {
    if (!confirm("Bu görev notunu silmek istiyor musunuz?")) return;
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setSaving(taskId);
    try {
      const result = await updateTaskEvaluationNote(taskId, "");
      if (result.success) {
        flash("Not silindi");
        mergeTaskMutation([result.data as unknown as AssignmentTask], {});
        setEditingNoteTaskId(null);
        setNoteText("");
      } else {
        flash("❌ " + (result.error || "Not silinemedi"));
      }
    } catch {
      flash("❌ Not silinemedi");
    } finally { mutationInFlight.current = false; setSaving(null); }
  };

  const handlePostpone = async () => {
    if (!postponeDate || !assignment || postponing) return;
    setPostponing(true);
    try {
      const result = await postponeAssignment(assignment.id, {
        new_due_date: postponeDate + "T23:59:00",
        reason: postponeReason,
      });
      if (result.success) {
        flash("✅ " + (result.message || "Ödev ertelendi"));
        await fetchAssignment();
        setShowPostponeModal(false);
        setPostponeDate("");
        setPostponeReason("");
      } else {
        flash("❌ " + (result.error || "Erteleme başarısız"));
      }
    } catch { flash("❌ Bağlantı hatası"); }
    setPostponing(false);
  };

  const defaultReactivateDate = () => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const openReactivateModal = () => {
    setReactivateDate(defaultReactivateDate());
    setReactivateReason("");
    setShowReactivateModal(true);
  };

  const handleReactivate = async () => {
    if (!reactivateDate || !assignment || reactivating) return;
    setReactivating(true);
    try {
      const result = await reactivateAssignment(assignment.id, {
        new_due_date: reactivateDate + "T23:59:00",
        reason: reactivateReason,
      });
      if (result.success) {
        flash("✅ " + (result.message || "Ödev yeniden aktif edildi"));
        setIsReEditing(true);
        await fetchAssignment();
        setShowReactivateModal(false);
        setReactivateDate("");
        setReactivateReason("");
      } else {
        flash("❌ " + (result.error || "Yeniden aktif etme başarısız"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
    setReactivating(false);
  };

  /** Yönetici: kontrol tarihi geçmiş ödevi koça açar. Tarihi koç seçecek. */
  const handleOpenForCoach = async () => {
    if (!assignment || openingForCoach) return;
    setOpeningForCoach(true);
    try {
      const result = await openAssignmentForCoach(assignment.id);
      if (result.success) {
        flash("✅ " + (result.message || "Ödev koça açıldı"));
        await fetchAssignment();
      } else {
        flash("❌ " + (result.error || "Koça açma başarısız"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
    setOpeningForCoach(false);
  };

  const openControlDateModal = () => {
    setControlDate(defaultReactivateDate());
    setControlDateReason("");
    setShowControlDateModal(true);
  };

  /** Koç: koça açılmış ödeve yeni kontrol tarihi verir. Erteleme hakkı tüketilmez. */
  const handleSetControlDate = async () => {
    if (!controlDate || !assignment || savingControlDate) return;
    setSavingControlDate(true);
    try {
      const result = await setAssignmentControlDate(assignment.id, {
        new_due_date: controlDate + "T23:59:00",
        reason: controlDateReason,
      });
      if (result.success) {
        flash("✅ " + (result.message || "Yeni kontrol tarihi kaydedildi"));
        await fetchAssignment();
        setShowControlDateModal(false);
        setControlDate("");
        setControlDateReason("");
      } else {
        flash("❌ " + (result.error || "Kontrol tarihi kaydedilemedi"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
    setSavingControlDate(false);
  };

  /** Koç: kilitli ödev için yöneticiye kilit açma talebi gönderir. */
  const handleSendUnlockRequest = async () => {
    if (!assignment || sendingUnlockRequest) return;
    setSendingUnlockRequest(true);
    try {
      const result = await requestAssignmentUnlock(assignment.id, unlockRequestReason.trim());
      if (result.success) {
        flash(result.message || "Açma talebi yöneticiye gönderildi");
        await fetchAssignment();
        setShowUnlockRequestModal(false);
        setUnlockRequestReason("");
      } else {
        flash(result.error || "Talep gönderilemedi");
      }
    } catch {
      flash("Bağlantı hatası");
    }
    setSendingUnlockRequest(false);
  };

  const handleUpdateRisk = async (riskStatus: string) => {
    if (!assignment) return;
    try {
      const result = await updateAssignmentRiskStatus(assignment.id, riskStatus);
      if (result.success) { flash("✅ Risk durumu güncellendi"); await fetchAssignment(); }
      else flash("❌ " + (result.error || "Risk durumu güncellenemedi"));
    } catch { flash("❌ Hata"); }
  };

  const [assigningDraft, setAssigningDraft] = useState(false);

  const handleAssignDraft = async () => {
    if (!assignment || assigningDraft) return;
    setAssigningDraft(true);
    try {
      const result = await assignAssignment(assignment.id);
      if (result.success) { flash("✅ Ödev atandı"); await fetchAssignment(); }
      else flash("❌ " + (result.error || "Atama başarısız"));
    } catch { flash("❌ Hata"); }
    setAssigningDraft(false);
  };

  const handleSaveLateNote = async () => {
    if (!assignment) return;
    try {
      const result = await updateLateNote(assignment.id, lateNoteText);
      if (result.success) {
        flash("✅ Geç teslim notu kaydedildi");
        await fetchAssignment();
        setEditingLateNote(false);
      } else {
        flash("❌ " + (result.error || "İşlem başarısız"));
      }
    } catch { flash("❌ Bağlantı hatası"); }
  };

  const handleMarkAllNotDone = async () => {
    if (!assignment || markingNotDone) return;
    const wasCompleted = assignment.status === "COMPLETED";
    setMarkingNotDone(true);
    try {
      const result = await markAllNotDone(assignment.id, {
        reason: notDoneReason,
        note: notDoneNote,
      });
      if (result.success) {
        flash("✅ " + (result.message || "Tüm görevler yapmadı olarak işaretlendi"));
        const updated = await fetchAssignment();
        setShowNotDoneModal(false);
        setNotDoneReason("NOT_BROUGHT");
        setNotDoneNote("");
        if (!wasCompleted && updated?.status === "COMPLETED") {
          openCompletionChooserIfNeeded();
        }
      } else {
        flash("❌ " + (result.error || "İşlem başarısız"));
      }
    } catch { flash("❌ Bağlantı hatası"); }
    setMarkingNotDone(false);
  };

  const handleResetTask = async (taskId: number) => {
    if (!confirm("Bu görevin değerlendirmesini sıfırlamak istiyor musunuz?")) return;
    if (mutationInFlight.current) return;
    mutationInFlight.current = true;
    setSaving(taskId);
    try {
      const result = await resetTaskCompletionStatus(taskId);
      if (result.success) {
        flash("Görev değerlendirmesi sıfırlandı");
        if (result.assignment_summary) mergeTaskMutation([result.data as unknown as AssignmentTask], result.assignment_summary as Partial<AssignmentDetail>);
        else await fetchAssignment();
        setPartialTaskId(null);
      } else {
        flash("❌ " + (result.error || "Sıfırlama başarısız"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
    mutationInFlight.current = false;
    setSaving(null);
  };

  const handleResetAllTasks = async () => {
    if (!assignment) return;
    if (!confirm("Tüm değerlendirilmiş görevleri sıfırlamak istiyor musunuz?")) return;
    try {
      const result = await resetAllTaskCompletionStatuses(assignment.id);
      if (result.success) {
        flash(`✅ ${result.reset_count ?? 0} görev sıfırlandı`);
        await fetchAssignment();
        setIsReEditing(true);
        setPartialTaskId(null);
      } else {
        flash("❌ " + (result.error || "Sıfırlama başarısız"));
      }
    } catch {
      flash("❌ Bağlantı hatası");
    }
  };

  const handleDelete = async () => {
    if (!assignment || deleting) return;
    const reason = deletionReason.trim();
    if (reason.length < 10) {
      flash("Silme sebebi en az 10 karakter olmalıdır");
      return;
    }
    setDeleting(true);
    try {
      const result = await deleteAssignment(assignment.id, { deletion_reason: reason });
      if (result.success) {
        flash("Ödev başarıyla silindi");
        router.push(paths.list);
      } else {
        flash("❌ " + (result.error || "Silme işlemi başarısız oldu"));
        setDeleting(false);
      }
    } catch {
      flash("❌ Bağlantı hatası — silme yapılamadı");
      setDeleting(false);
    }
  };

  const toggleLesson = (id: number) => {
    setExpandedLessons(prev => {
      const s = new Set(prev);
      s.has(id) ? s.delete(id) : s.add(id);
      persistExpanded(s);
      return s;
    });
  };

  // ─── Loading / Error ───
  if (loading) return <PageLoadingCard label="Ödev detayı yükleniyor…" />;
  if (!assignment) return (
    <div className="ok-empty" style={{ padding: 48, textAlign: "center" }}>
      <h2 style={{ margin: "0 0 10px" }}>Ödev bulunamadı</h2>
      <Link href={paths.list} className="ok-btn-primary" style={{ textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}>
        <ChevronLeft size={15} strokeWidth={2.2} aria-hidden />
        <span>Listeye Dön</span>
      </Link>
    </div>
  );

  const overdue = isOverdue(assignment.due_date, assignment.status);
  const isNonSubmission = !!assignment.non_submission_reason;
  const isPastControlLock = !!assignment.is_control_locked;
  const canOverrideLock = !!assignment.can_override_control_lock;
  const isControlLocked = isPastControlLock && !canOverrideLock;
  const canReactivate = isPastControlLock && (canOverrideLock || !isCoach);
  const isCompleted = assignment.status === "COMPLETED";
  const isLocked = canOverrideLock
    ? false
    : isNonSubmission || isControlLocked || (isCompleted && !isReEditing);
  const evaluatedTaskCount = liveSummary ? liveSummary.total - liveSummary.pending : 0;
  /** Getirilmedi sonrası görevler kilitli kalır; sıfırlama kontrol kilidi yoksa açık kalmalı. */
  const canResetEvaluation = evaluatedTaskCount > 0 && !isControlLocked;
  const assignHomeworkHref =
    isCompleted && paths.newAssignment
      ? buildNewAssignmentFromKontrolHref(paths.newAssignment, {
          studentId: assignment.student,
          returnPath: paths.detail(assignment.id),
          lessonId: assignment.lessons.find((l) => l.lesson)?.lesson ?? null,
          bookId: assignment.lessons.find((l) => l.resource_book)?.resource_book ?? null,
          kontrolAssignmentId: assignment.id,
          kontrolDone: true,
        })
      : null;

  /** Ders grubu kontrolü bittiğinde (tüm görevler değerlendirildi) Ödev Ver linki */
  const lessonAssignHref = (lessonId: number, bookId: number | null) =>
    paths.newAssignment && assignment.status !== "DRAFT"
      ? buildNewAssignmentFromKontrolHref(paths.newAssignment, {
          studentId: assignment.student,
          returnPath: paths.detail(assignment.id),
          lessonId,
          bookId,
          kontrolAssignmentId: assignment.id,
          kontrolDone: isCompleted,
        })
      : null;

  return (
    <div className={`ok-root${isCoach ? " ok-coach" : ""}`} style={isCoach ? undefined : { maxWidth: 1400, margin: "0 auto" }}>

      {toast && <div className="ok-toast">{toast}</div>}

      {/* Compact Modern Hero Header */}
      <div style={{ marginBottom: 12 }}>
        <div className="ok-detail-header">
          <div className="ok-hero-lead">
            <Link
              href={paths.list}
              className="ok-hero-back-icon"
              title="Ödev Kontrol Listesine Dön"
              aria-label="Ödev Kontrol Listesine Dön"
              onClick={(e) => {
                if (
                  variant === "coach" &&
                  !isLocked &&
                  assignment.status !== "COMPLETED" &&
                  liveSummary &&
                  liveSummary.pending > 0 &&
                  liveSummary.pending < liveSummary.total
                ) {
                  e.preventDefault();
                  setPendingExitHref(paths.list);
                }
              }}
            >
              <ChevronLeft size={18} strokeWidth={2.2} aria-hidden />
            </Link>
            <div className="ok-hero-left">
              <h1>{stripCompletionTitleSuffix(assignment.title) || "İsimsiz Ödev"}</h1>
              <div className="ok-detail-header-meta">
                <Link
                  href={paths.studentProfile(assignment.student)}
                  style={{ color: "var(--coach-text, #0f172a)", fontWeight: 600, textDecoration: "none" }}
                >
                  {assignment.student_name}
                </Link>
                {assignment.coach_name && <span>· Koç: {assignment.coach_name}</span>}
                <span className="ok-hero-dates">
                  <Calendar size={12} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                  {formatDate(assignment.assigned_date)} →{" "}
                  <strong style={{ color: overdue ? "#ef4444" : "var(--coach-text, #334155)" }}>
                    {formatDate(assignment.due_date)}
                  </strong>
                  {overdue ? " · Gecikti" : ""}
                </span>
                {assignment.completed_date && (
                  <span style={{ color: "var(--coach-good, #16a34a)", fontWeight: 600 }}>
                    <CheckCircle2 size={12} style={{ verticalAlign: "-1px", marginRight: 3 }} />
                    {formatDate(assignment.completed_date)}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="ok-hero-right">
            <div className="ok-hero-badges">
              <span className={`ok-badge ${statusBadgeClass(assignment.status)}`}>{assignment.status_display}</span>
              <span className="ok-badge">{assignment.risk_status_display}</span>
              <span className="ok-badge">{assignment.priority_display} Öncelik</span>
              {assignment.postpone_count > 0 && (
                <span className="ok-badge is-warning">{assignment.postpone_count}x Ertelendi</span>
              )}
            </div>
            <div className="ok-detail-actions">
              <button
                type="button"
                className="ok-btn-secondary"
                onClick={() => setShowPostponeModal(true)}
                disabled={isLocked || assignment.status === "COMPLETED" || assignment.postpone_count >= assignment.max_postpone}
              >
                Ertele ({assignment.postpone_count}/{assignment.max_postpone})
              </button>
              {canReactivate && (
                <button
                  type="button"
                  className="ok-btn-secondary"
                  onClick={openReactivateModal}
                >
                  Aktif hale getir
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="ok-detail-layout">

        {/* LEFT: Görev Kontrol Alanı */}
        <div className="ok-detail-main">
          {variant !== "coach" && (
            <div style={{ background: "white", borderRadius: 14, padding: "16px 22px", marginBottom: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.05)", border: "1px solid #f1f5f9", display: "flex", gap: 24, flexWrap: "wrap", fontSize: 13 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ color: "#94a3b8", fontSize: 12 }}>Atanma:</span><strong style={{ color: "#334155" }}>{formatDate(assignment.assigned_date)}</strong></div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ color: "#94a3b8", fontSize: 12 }}>Teslim:</span><strong style={{ color: overdue ? "#ef4444" : "#334155" }}>{formatDate(assignment.due_date)}{overdue ? " GECİKTİ" : ""}</strong></div>
              {assignment.original_due_date && <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ color: "#94a3b8", fontSize: 12 }}>Orijinal:</span><strong style={{ textDecoration: "line-through", color: "#cbd5e1" }}>{formatDate(assignment.original_due_date)}</strong></div>}
              {assignment.completed_date && <div style={{ display: "flex", alignItems: "center", gap: 6 }}><span style={{ color: "#94a3b8", fontSize: 12 }}>Tamamlanma:</span><strong style={{ color: "#16a34a" }}>{formatDate(assignment.completed_date)}</strong></div>}
            </div>
          )}

          {variant === "coach" && (assignment.description || assignment.coach_notes || assignment.student_notes) && (
            <details className="ok-notes-top">
              <summary>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <FileText size={14} />
                  Açıklama & Notlar
                </span>
              </summary>
              <div className="ok-notes-top-body">
                {assignment.description && (
                  <div>
                    <div className="ok-notes-top-label">Açıklama</div>
                    <p><NoteHtml html={assignment.description} /></p>
                  </div>
                )}
                {assignment.coach_notes && (
                  <div>
                    <div className="ok-notes-top-label">Koç Notları</div>
                    <p>{assignment.coach_notes}</p>
                  </div>
                )}
                {assignment.student_notes && (
                  <div>
                    <div className="ok-notes-top-label">Öğrenci Notları</div>
                    <p>{assignment.student_notes}</p>
                  </div>
                )}
              </div>
            </details>
          )}

          {/* Geç Teslim / Erteleme Uyarı Kutusu — Kompakt Cam Şerit (kilit banner ile çiftlenmez) */}
          {(assignment.is_late_submission || assignment.postpone_count > 0 || (overdue && !(isPastControlLock && !assignment.control_opened_for_coach))) && (
            <div className="ok-alert-card">
              {(assignment.is_late_submission || (overdue && !(isPastControlLock && !assignment.control_opened_for_coach))) && (
                <div className="ok-late-banner">
                  <div className="ok-late-top">
                    <div className="ok-late-lead">
                      <span className="ok-late-icon" aria-hidden>
                        <AlertTriangle size={15} strokeWidth={2.2} />
                      </span>
                      <div className="ok-late-copy">
                        <strong>
                          {assignment.is_late_submission
                            ? `Geç Teslim — ${assignment.late_days} gün gecikme`
                            : "Teslim Tarihi Geçti"}
                        </strong>
                        {assignment.is_late_submission && (
                          <span>
                            Son teslim: {formatDate(assignment.original_due_date || assignment.due_date)} · Tamamlanma: {formatDate(assignment.completed_date)}
                          </span>
                        )}
                      </div>
                    </div>

                    {!editingLateNote && (
                      <button
                        type="button"
                        className="ok-late-btn"
                        onClick={() => { setEditingLateNote(true); setLateNoteText(assignment.late_submission_note || ""); }}
                      >
                        <FileText size={13} strokeWidth={2} aria-hidden />
                        <span>{assignment.late_submission_note ? "Notu Düzenle" : "Geç Teslim Notu Ekle"}</span>
                      </button>
                    )}
                  </div>

                  {assignment.late_submission_note && !editingLateNote && (
                    <div className="ok-late-note">
                      <strong>Not:</strong> {assignment.late_submission_note}
                    </div>
                  )}

                  {editingLateNote && (
                    <div className="ok-late-editor">
                      <textarea
                        value={lateNoteText}
                        onChange={(e) => setLateNoteText(e.target.value)}
                        placeholder="Geç teslim sebebini yazın... (örn: hastalık, mazeret)"
                        className="ok-postpone-input ok-postpone-textarea"
                      />
                      <div className="ok-late-editor-actions">
                        <button type="button" className="ok-postpone-cancel" onClick={() => setEditingLateNote(false)}>
                          İptal
                        </button>
                        <button type="button" className="ok-late-save" onClick={handleSaveLateNote}>
                          Notu Kaydet
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {assignment.postpone_count > 0 && (
                <div className="ok-postpone-banner">
                  <div className="ok-late-lead">
                    <span className="ok-postpone-banner-icon" aria-hidden>
                      <CalendarClock size={15} strokeWidth={2} />
                    </span>
                    <div className="ok-late-copy">
                      <strong>
                        {assignment.postpone_count} kez ertelendi ({assignment.postpone_count}/{assignment.max_postpone})
                      </strong>
                      <span>
                        {assignment.original_due_date ? `İlk teslim: ${formatDate(assignment.original_due_date)} · ` : ""}
                        Yeni teslim: {formatDate(assignment.due_date)}
                        {assignment.postpone_reason ? ` · ${assignment.postpone_reason}` : ""}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Actions Bar — kilitli ve tamamlanmış ödevde boş şerit gösterme */}
          {(!isLocked || !isControlLocked) && (
          <div style={{ background: "var(--coach-card, white)", borderRadius: 14, padding: "14px 22px", marginBottom: 14, boxShadow: "0 1px 4px rgba(0,0,0,0.05)", border: "1px solid var(--coach-border, #f1f5f9)", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
            {assignment.status === "DRAFT" && !isLocked && (
              <button
                type="button"
                onClick={handleAssignDraft}
                disabled={assigningDraft}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  padding: "9px 18px",
                  background: assigningDraft ? "#94a3b8" : "#0262a7",
                  color: "white",
                  border: "none",
                  borderRadius: 10,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: assigningDraft ? "default" : "pointer",
                  boxShadow: assigningDraft ? "none" : "0 2px 8px rgba(2,98,167,0.28)",
                }}
              >
                <Send size={14} strokeWidth={2.2} aria-hidden />
                <span>{assigningDraft ? "Atanıyor…" : "Öğrenciye Ata"}</span>
              </button>
            )}
            {assignment.status !== "COMPLETED" && assignment.status !== "DRAFT" && !isLocked && (
              <>
                <button onClick={() => setShowNotDoneModal(true)} className="ok-act-danger-btn">
                  <Ban size={14} />
                  Ödev Getirilmedi
                </button>
                <div style={{ width: 1, height: 22, background: "var(--coach-border, #e2e8f0)" }} />
                <span style={{ fontSize: 12, color: "var(--coach-muted, #94a3b8)", fontWeight: 600 }}>Risk:</span>
                {[
                  { key: "ON_TRACK", label: "Yolunda", dot: "#16a34a" },
                  { key: "DELAYED", label: "Geride", dot: "#d97706" },
                  { key: "AT_RISK", label: "Riskli", dot: "#dc2626" },
                ].map(r => {
                  const selected = assignment.risk_status === r.key;
                  return (
                    <button
                      key={r.key}
                      type="button"
                      onClick={() => handleUpdateRisk(r.key)}
                      className={`ok-risk-pill${selected ? " is-active" : ""}`}
                      style={
                        selected
                          ? { borderColor: getRiskColor(r.key).text, background: getRiskColor(r.key).bg, color: getRiskColor(r.key).text }
                          : undefined
                      }
                    >
                      <span className="ok-risk-dot" style={{ background: r.dot }} />
                      {r.label}
                    </button>
                  );
                })}
              </>
            )}
            <button
              type="button"
              className="ok-btn-danger"
              style={{ marginLeft: "auto", opacity: isControlLocked ? 0.45 : 1 }}
              onClick={() => !isControlLocked && setShowDeleteModal(true)}
              disabled={isControlLocked}
              title={isControlLocked ? "Kontrol günü geçtiği için silinemez" : undefined}
            >
              <Trash2 size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
              Sil
            </button>
          </div>
          )}

          {/* Ödev Getirilmedi Bilgi Kutusu */}
          {assignment.non_submission_reason && (
            <div style={{ background: "linear-gradient(135deg, #fef2f2, #fee2e2)", borderRadius: 14, padding: "16px 22px", marginBottom: 14, border: "1px solid #fecaca", boxShadow: "0 2px 8px rgba(239,68,68,0.08)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <span style={{ fontSize: 18 }}>🚫</span>
                <span style={{ fontSize: 15, fontWeight: 700, color: "#dc2626" }}>Ödev Getirilmedi</span>
              </div>
              <div style={{ fontSize: 13, color: "#991b1b", fontWeight: 600, marginBottom: 4 }}>
                Sebep: {assignment.non_submission_reason === "NOT_BROUGHT" ? "Öğrenci ödevi getirmedi" : assignment.non_submission_reason === "NOT_DONE" ? "Öğrenci ödevi yapmamış" : assignment.non_submission_reason === "CONTROL_NOT_POSSIBLE" ? "Ödev kontrolü yapılamadı" : "Diğer"}
              </div>
              {assignment.non_submission_note && (
                <div style={{ fontSize: 12, color: "#7f1d1d", background: "rgba(255,255,255,0.6)", borderRadius: 8, padding: "8px 12px", marginTop: 6 }}>
                  📝 {assignment.non_submission_note}
                </div>
              )}
            </div>
          )}

          {/* Silme/Geri Yükleme Audit Bilgisi — geçmişte silinip geri yüklenmiş ödevlerde görünür */}
          {assignment.deletion_audit && assignment.deletion_audit.restored_at && (
            <div style={{
              background: "linear-gradient(135deg, #fefce8 0%, #fef9c3 100%)",
              border: "1px solid #fde047", borderRadius: 14, padding: "14px 22px",
              marginBottom: 14, fontSize: 12, color: "#713f12",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                <span style={{ fontSize: 16 }}>↩️</span>
                <strong>Bu ödev daha önce silinmiş ve geri yüklenmiş</strong>
              </div>
              <div style={{ lineHeight: 1.6 }}>
                {formatDatetime(assignment.deletion_audit.deleted_at)}
                {assignment.deletion_audit.deleted_by_name && ` · ${assignment.deletion_audit.deleted_by_name} tarafından silindi`}
                {assignment.deletion_audit.deletion_reason && ` (${assignment.deletion_audit.deletion_reason})`}
                {" — "}
                {formatDatetime(assignment.deletion_audit.restored_at)}
                {assignment.deletion_audit.restored_by_name && ` · ${assignment.deletion_audit.restored_by_name} tarafından geri yüklendi`}
              </div>
            </div>
          )}

          {/* Kontrol günü kilidi */}
          {isPastControlLock && !assignment.control_opened_for_coach && (
            <div className={`ok-control-lock-banner${canReactivate ? " is-unlockable" : ""}`}>
              <Lock size={18} strokeWidth={2.2} style={{ flexShrink: 0 }} />
              <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                <strong>Kontrol günü sona erdi</strong>
                <div style={{ fontSize: 12, marginTop: 2, opacity: 0.9 }}>
                  {assignment.can_open_for_coach
                    ? "Ödev kilitli. Yeni kontrol gününü kendiniz verebilir ya da koça açıp tarihi ona bırakabilirsiniz."
                    : canReactivate
                      ? "Ödev kilitli görünüyor. Yönetici olarak düzenleyebilir veya yeni kontrol günü vererek yeniden aktif edebilirsiniz."
                      : assignment.unlock_requested_at
                        ? `Açma talebi yöneticiye iletildi${assignment.unlock_request_reason ? ` · "${assignment.unlock_request_reason}"` : ""}. Onaylandığında yeni kontrol günü seçebilirsiniz.`
                        : "Kontrol günü geçtiği için bu ödev kilitlidir. Kontrol yapabilmek için yöneticiden kilit açma talebi gönderin."}
                </div>
                {assignment.unlock_requested_at && assignment.can_open_for_coach && (
                  <div style={{ fontSize: 11.5, marginTop: 5, fontWeight: 600, color: "#0262a7" }}>
                    Koç açma talebi gönderdi
                    {assignment.unlock_requested_by_name ? ` (${assignment.unlock_requested_by_name})` : ""}
                    {assignment.unlock_request_reason ? `: "${assignment.unlock_request_reason}"` : ""}
                  </div>
                )}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", flexShrink: 0, alignItems: "center" }}>
                {assignment.can_request_unlock && (
                  <button
                    type="button"
                    className="ok-unlock-req-btn"
                    onClick={() => { setUnlockRequestReason(""); setShowUnlockRequestModal(true); }}
                  >
                    <Send size={13} strokeWidth={2.2} />
                    Açma talebi gönder
                  </button>
                )}
                {!assignment.can_open_for_coach && assignment.unlock_requested_at && (
                  <span style={{ fontSize: 12, fontWeight: 600, padding: "5px 10px", borderRadius: 999, background: "rgba(2,98,167,0.12)", color: "#0262a7", whiteSpace: "nowrap" }}>
                    Talep gönderildi
                  </span>
                )}
                {assignment.can_open_for_coach && (
                  <button
                    type="button"
                    className="ok-btn-secondary"
                    onClick={handleOpenForCoach}
                    disabled={openingForCoach}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    {openingForCoach ? "Açılıyor…" : "Koça aç"}
                  </button>
                )}
                {canReactivate && (
                  <button
                    type="button"
                    className="ok-btn-secondary"
                    onClick={openReactivateModal}
                    style={{ whiteSpace: "nowrap" }}
                  >
                    Aktif hale getir
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Yönetici koça açtı — koç yeni kontrol tarihini belirleyecek */}
          {assignment.control_opened_for_coach && (
            <div className="ok-control-open-banner">
              <LockOpen size={18} strokeWidth={2.2} style={{ flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <strong>Koça açıldı — yeni kontrol tarihi bekleniyor</strong>
                <div style={{ fontSize: 12, marginTop: 2, opacity: 0.9 }}>
                  {assignment.can_set_control_date
                    ? "Bu ödeve yeni bir kontrol günü seçin; erteleme hakkınız tüketilmez. Tarih kaydedilince kontrol yeniden açılır."
                    : "Koç yeni kontrol gününü seçtiğinde ödev tekrar kontrol edilebilir hâle gelecek."}
                  {assignment.control_opened_by_name && (
                    <> {" · "}{assignment.control_opened_by_name} açtı</>
                  )}
                  {assignment.control_opened_at && (
                    <> {" · "}{formatDatetime(assignment.control_opened_at)}</>
                  )}
                </div>
              </div>
              {assignment.can_set_control_date && (
                <button
                  type="button"
                  className="ok-btn-primary"
                  onClick={openControlDateModal}
                  style={{ whiteSpace: "nowrap", flexShrink: 0 }}
                >
                  Kontrol tarihi ayarla
                </button>
              )}
            </div>
          )}

          {/* Kontrol Tamamlandı Banner */}
          {isCompleted && !isNonSubmission && !isControlLocked && (
            <div style={{
              background: "linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%)",
              borderRadius: 14, padding: "16px 22px", marginBottom: 14,
              border: "1.5px solid #86efac",
              boxShadow: "0 2px 8px rgba(34,197,94,0.1)",
              display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap",
            }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 22 }}>✅</span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#15803d" }}>Kontrol Tamamlandı</div>
                  <div style={{ fontSize: 12, color: "#16a34a", marginTop: 2 }}>
                    Tüm görevler değerlendirildi{assignment.completed_date ? ` · ${formatDatetime(assignment.completed_date)}` : ""}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {assignHomeworkHref && (
                  <Link
                    href={assignHomeworkHref}
                    onClick={dismissCompletionChooser}
                    style={{
                      padding: "9px 18px",
                      background: "linear-gradient(135deg, #0262a7 0%, #014e87 100%)",
                      color: "white", border: "none",
                      borderRadius: 999, fontSize: 12.5, fontWeight: 600,
                      cursor: "pointer", textDecoration: "none",
                      boxShadow: "0 8px 18px -10px rgba(2,98,167,0.6)",
                    }}
                  >
                    Yeni Ödev Ver
                  </Link>
                )}
                {assignment.has_been_notified === false && (
                  <button
                    type="button"
                    onClick={() => {
                      dismissCompletionChooser();
                      setShowSendModal("report");
                    }}
                    style={{
                      padding: "9px 18px", background: "white",
                      color: "#047857", border: "1.5px solid #6ee7b7",
                      borderRadius: 10, fontSize: 12, fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    WhatsApp Gönder
                  </button>
                )}
                {!isReEditing ? (
                  <button
                    onClick={() => setIsReEditing(true)}
                    style={{
                      padding: "9px 18px", background: "white",
                      color: "#15803d", border: "1.5px solid #86efac",
                      borderRadius: 10, fontSize: 12, fontWeight: 700,
                      cursor: "pointer", transition: "all 0.2s",
                    }}
                  >
                    ✏️ Yeniden Düzenle
                  </button>
                ) : (
                  <button
                    onClick={() => setIsReEditing(false)}
                    style={{
                      padding: "9px 18px",
                      background: "linear-gradient(135deg, #16a34a, #15803d)",
                      color: "white", border: "none",
                      borderRadius: 10, fontSize: 12, fontWeight: 700,
                      cursor: "pointer", boxShadow: "0 2px 8px rgba(22,163,74,0.3)",
                    }}
                  >
                    🔒 Düzenlemeyi Bitir
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Öğrencinin Portal Üzerinden Bıraktığı Genel Ödev Notu (Salt Okunur) */}
          {assignment.student_notes && (
            <div style={{
              background: "#f0f9ff",
              border: "1px solid #bae6fd",
              borderRadius: 12,
              padding: "12px 16px",
              marginBottom: 14,
              fontSize: 13,
              color: "#0c4a6e",
              display: "flex",
              alignItems: "flex-start",
              gap: 10,
            }}>
              <span style={{ fontSize: 16, lineHeight: 1.2 }}>💬</span>
              <div>
                <div style={{ fontWeight: 700, fontSize: 12, marginBottom: 2 }}>Öğrencinin Ödev Notu</div>
                <div style={{ whiteSpace: "pre-wrap" }}>{assignment.student_notes}</div>
              </div>
            </div>
          )}

          {/* Ders & Görev Listesi */}
          {variant === "coach" && assignment.lessons.length > 0 && (
            <div className="ok-viewbar" aria-label="Görünüm modu">
              <div className="ok-view-switch" role="tablist" aria-label="Kontrol modu">
                {(
                  [
                    ["detail", "Detaylı"],
                    ["focus", "Odak"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={viewMode === id}
                    className={`ok-view-btn${viewMode === id ? " is-active" : ""}`}
                    onClick={() => changeViewMode(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="ok-view-actions">
                <div className="ok-task-filter" role="tablist" aria-label="Görev filtresi">
                  {(
                    [
                      ["all", "Tümü"],
                      ["pending", `Bekleyen (${liveSummary?.pending ?? 0})`],
                      ...(liveSummary && liveSummary.preparedCount > 0
                        ? ([["prepared", `Öğrenci (${liveSummary.preparedCount})`]] as const)
                        : ([] as const)),
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={taskFilter === id}
                      className={`ok-task-filter-btn${taskFilter === id ? " is-active" : ""}`}
                      onClick={() => setTaskFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="ok-view-mini-btn"
                  onClick={() => {
                    const allIds = assignment.lessons.map((l) => l.id);
                    const allOpen = allIds.every((id) => expandedLessons.has(id));
                    setExpandedLessons(allOpen ? new Set() : new Set(allIds));
                  }}
                >
                  {assignment.lessons.every((l) => expandedLessons.has(l.id))
                    ? "Tümünü daralt"
                    : "Tümünü aç"}
                </button>
              </div>
            </div>
          )}

          {variant === "coach" && assignment.lessons.length > 0 && !isLocked && (
            <div className="ok-kb-hint">
              Klavye: <kbd>↑</kbd><kbd>↓</kbd> Gezin · <kbd>Y</kbd> Tamam · <kbd>N</kbd> Çözülmedi · <kbd>E</kbd> Kısmi
            </div>
          )}

          <div
            className={`ok-lessons-wrap${variant === "coach" && viewMode === "focus" ? " ok-mode-focus" : ""}`}
            style={{ display: "flex", flexDirection: "column", gap: 14 }}
          >
            {assignment.lessons.length === 0 ? (
              <div style={{ background: "var(--coach-card, white)", borderRadius: 16, padding: 48, textAlign: "center", color: "var(--coach-muted, #94a3b8)", border: "2px dashed var(--coach-border, #e2e8f0)" }}>Henüz ders/görev eklenmemiş.</div>
            ) : (
              (() => {
                // Aynı derse ait lesson'ları grupla
                const grouped = new Map<string, AssignmentLesson[]>();
                assignment.lessons.forEach(lesson => {
                  const key = lesson.lesson_name || "Ders";
                  if (!grouped.has(key)) grouped.set(key, []);
                  grouped.get(key)!.push(lesson);
                });
                const entries = Array.from(grouped.entries());
                const activeSubjectKey =
                  variant === "coach" && viewMode === "focus"
                    ? focusSubject && grouped.has(focusSubject)
                      ? focusSubject
                      : entries[0]?.[0] ?? null
                    : null;
                const activeIndex = activeSubjectKey
                  ? entries.findIndex(([k]) => k === activeSubjectKey)
                  : -1;
                const visibleEntries =
                  variant === "coach" && viewMode === "focus" && activeSubjectKey
                    ? entries.filter(([k]) => k === activeSubjectKey)
                    : entries;

                return (
                  <>
                    {variant === "coach" && viewMode === "focus" && entries.length > 1 && (
                      <div className="ok-focus-tabs" role="tablist" aria-label="Ders seçimi">
                        {entries.map(([sName, sLessons]) => {
                          const sTasks = sLessons.flatMap((l) => l.tasks);
                          const sDone = sTasks.filter((t) => t.completion_status === "DONE").length;
                          const sSelected = sName === activeSubjectKey;
                          return (
                            <button
                              key={sName}
                              type="button"
                              role="tab"
                              aria-selected={sSelected}
                              className={`ok-focus-tab${sSelected ? " is-active" : ""}${sTasks.length > 0 && sDone === sTasks.length ? " is-done" : ""}`}
                              onClick={() => setFocusSubject(sName)}
                            >
                              <span>{sName}</span>
                              <strong>
                                {sDone}/{sTasks.length}
                              </strong>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {visibleEntries.map(([subjectName, lessons]) => {
                  const allTasks = lessons.flatMap(l => l.tasks);
                  const groupDone = allTasks.filter(t => t.completion_status === "DONE").length;
                  const groupTotal = allTasks.length;
                  const groupPct = groupTotal > 0 ? Math.round(groupDone / groupTotal * 100) : 0;
                  // Bu dersin kontrolü bitti = bekleyen (PENDING) görev kalmadı
                  const groupControlled =
                    groupTotal > 0 && allTasks.every((t) => t.completion_status !== "PENDING");
                  return (
                    <div key={subjectName} className="ok-subject-card" style={{ background: "var(--coach-card, white)", borderRadius: 16, overflow: "hidden", boxShadow: "0 2px 8px rgba(0,0,0,0.04)", border: "1px solid var(--coach-border, #e8ecf1)" }}>
                      {/* Ders Grup Header */}
                      <div className={`ok-subject-head${groupControlled ? " is-done" : ""}`} style={{ padding: "16px 22px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, background: groupControlled ? "var(--coach-good-soft, linear-gradient(135deg, #f0fdf4 0%, #dcfce7 100%))" : "var(--coach-primary-soft, rgba(2, 98, 167, 0.08))", borderBottom: "1px solid var(--coach-border, #e2e8f0)" }}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 15.5, fontWeight: 700, color: "var(--coach-text, #1e293b)", display: "flex", alignItems: "center", gap: 7 }}>
                            <BookOpen size={15} style={{ color: "var(--coach-primary, #0262a7)" }} />
                            {subjectName}
                            {groupDone === groupTotal && groupTotal > 0 && (
                              <CheckCircle2 size={15} style={{ color: "var(--coach-good, #10b981)" }} />
                            )}
                          </div>
                          <div style={{ fontSize: 12, color: "var(--coach-muted, #64748b)", marginTop: 2 }}>{lessons.length} kaynak · {groupTotal} görev</div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
                          {groupControlled && (() => {
                            const seed = lessons.find((l) => l.resource_book) || lessons[0];
                            const href = seed ? lessonAssignHref(seed.lesson, seed.resource_book) : null;
                            return href ? (
                              <Link
                                href={href}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  dismissCompletionChooser();
                                }}
                                style={{
                                  padding: "7px 14px",
                                  borderRadius: 999,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  textDecoration: "none",
                                  background: "var(--coach-primary-soft, rgba(2, 98, 167, 0.09))",
                                  border: "1px solid var(--coach-border-strong, rgba(2, 98, 167, 0.28))",
                                  color: "var(--coach-primary, #0262a7)",
                                  whiteSpace: "nowrap",
                                }}
                              >
                                Bu dersten ödev ver
                              </Link>
                            ) : null;
                          })()}
                          <div style={{ textAlign: "right" }}>
                            <div style={{ fontSize: 15, fontWeight: 700, color: groupDone === groupTotal && groupTotal > 0 ? "#10b981" : "var(--coach-primary, #0262a7)" }}>{groupDone}/{groupTotal}</div>
                            <div style={{ width: 100, height: 7, background: "var(--coach-surface-hover, #e2e8f0)", borderRadius: 3.5, overflow: "hidden", marginTop: 4 }}>
                              <div style={{ height: "100%", width: `${groupPct}%`, background: groupDone === groupTotal && groupTotal > 0 ? "linear-gradient(90deg, #10b981, #059669)" : "var(--coach-primary, #0262a7)", borderRadius: 3.5, transition: "width 0.5s" }} />
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Alt Kaynaklar (Kitaplar) */}
                      {lessons.map(lesson => {
                const isExpanded = expandedLessons.has(lesson.id);
                const done = lesson.tasks.filter(t => t.completion_status === "DONE").length;
                const total = lesson.tasks.length;
                const pct = total > 0 ? Math.round(done / total * 100) : 0;
                return (
                  <div key={lesson.id} style={{ borderBottom: "1px solid var(--coach-border-subtle, #f1f5f9)" }}>
                    {/* Kaynak/Kitap Header */}
                    <div className="ok-resource-head" onClick={() => toggleLesson(lesson.id)} style={{ padding: "14px 22px 14px 34px", display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer", background: "var(--coach-surface-subtle, #f8fafc)", borderBottom: isExpanded ? "1px solid var(--coach-border-subtle, #f1f5f9)" : "none", marginLeft: 8 }}>
                      <div>
                        {lesson.resource_book_name && (
                          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--coach-text, #334155)", display: "flex", alignItems: "center", gap: 7 }}>
                            <BookOpen size={15} strokeWidth={2} style={{ color: "var(--coach-primary, #0262a7)", flexShrink: 0 }} aria-hidden />
                            <span>{lesson.resource_book_name}</span>
                            {pct === 100 && <CheckCircle2 size={15} strokeWidth={2.2} style={{ color: "#10b981", flexShrink: 0 }} aria-hidden />}
                          </div>
                        )}
                        {!lesson.resource_book_name && (
                          <div style={{ fontSize: 14, fontWeight: 600, color: "var(--coach-muted, #94a3b8)", display: "flex", alignItems: "center", gap: 7 }}>
                            <FileText size={15} strokeWidth={1.9} style={{ flexShrink: 0 }} aria-hidden />
                            <span>Kaynak belirtilmemiş</span>
                            {pct === 100 && <CheckCircle2 size={15} strokeWidth={2.2} style={{ color: "#10b981", flexShrink: 0 }} aria-hidden />}
                          </div>
                        )}
                        {lesson.topic_name && (
                          <div style={{ fontSize: 12, color: "var(--coach-muted, #64748b)", marginTop: 3, display: "flex", alignItems: "center", gap: 5 }}>
                            <Bookmark size={12} strokeWidth={2} style={{ opacity: 0.75, flexShrink: 0 }} aria-hidden />
                            <span>{lesson.topic_name}</span>
                          </div>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        {!isLocked && lesson.tasks.length > 0 && (
                          <div
                            style={{ display: "flex", gap: 6 }}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              className="ok-bulk-btn is-done"
                              disabled={bulkSaving}
                              onClick={() => handleBulkUpdateTasks(lesson.tasks, "DONE")}
                              style={{ cursor: bulkSaving ? "wait" : "pointer" }}
                            >
                              Tümü Tamam
                            </button>
                            <button
                              type="button"
                              className="ok-bulk-btn is-not-done"
                              disabled={bulkSaving}
                              onClick={() => handleBulkUpdateTasks(lesson.tasks, "NOT_DONE")}
                              style={{ cursor: bulkSaving ? "wait" : "pointer" }}
                            >
                              Tümü Çözülmedi
                            </button>
                          </div>
                        )}
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontSize: 13, fontWeight: 700, color: pct === 100 ? "#10b981" : "var(--coach-primary, #0262a7)" }}>{done}/{total}</div>
                          <div style={{ width: 80, height: 5, background: "var(--coach-surface-hover, #e2e8f0)", borderRadius: 2.5, overflow: "hidden", marginTop: 3 }}>
                            <div style={{ height: "100%", width: `${pct}%`, background: pct === 100 ? "linear-gradient(90deg, #10b981, #059669)" : "var(--coach-primary, #0262a7)", borderRadius: 2.5, transition: "width 0.5s" }} />
                          </div>
                        </div>
                        <span style={{ fontSize: 16, color: "#94a3b8", transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)", transition: "transform 0.3s ease", display: "flex" }}>▾</span>
                      </div>
                    </div>

                    {/* Görevler */}
                    {isExpanded && (
                      <div>
                        {(() => {
                          // Task'ları content_topic_name'e göre alt-grupla (filtre uygulanmış)
                          const topicGroupMap = new Map<string, AssignmentTask[]>();
                          lesson.tasks
                            .filter((task) => {
                              if (variant !== "coach" || taskFilter === "all") return true;
                              if (taskFilter === "pending") return task.completion_status === "PENDING";
                              return Boolean(task.student_prepared);
                            })
                            .forEach(task => {
                              const tKey = task.content_topic_name || lesson.topic_name || "__default__";
                              if (!topicGroupMap.has(tKey)) topicGroupMap.set(tKey, []);
                              topicGroupMap.get(tKey)!.push(task);
                            });
                          const topicEntries = Array.from(topicGroupMap.entries());
                          const hasMultipleTopics = topicEntries.length > 1;

                          return topicEntries.map(([topicKey, tasks], tIdx) => (
                            <div key={topicKey}>
                              {/* Birden fazla content topic varsa alt-başlık göster */}
                              {hasMultipleTopics && topicKey !== "__default__" && (
                                <div style={{ padding: "8px 22px 6px 42px", background: "var(--coach-primary-soft, rgba(2, 98, 167, 0.06))", borderTop: tIdx > 0 ? "1px solid var(--coach-border, rgba(2, 98, 167, 0.14))" : "none", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                                  <FolderOpen size={14} strokeWidth={2} style={{ color: "var(--coach-primary, #0262a7)", flexShrink: 0 }} aria-hidden />
                                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--coach-primary, #4338ca)" }}>{topicKey}</span>
                                  <span style={{ fontSize: 10, color: "var(--coach-muted, #818cf8)", fontWeight: 500 }}>({tasks.length} görev)</span>
                                  {!isLocked && (
                                    <div style={{ display: "flex", gap: 6, marginLeft: "auto" }}>
                                      <button
                                        type="button"
                                        className="ok-bulk-btn is-done"
                                        disabled={bulkSaving}
                                        onClick={() => handleBulkUpdateTasks(tasks, "DONE")}
                                        style={{ cursor: bulkSaving ? "wait" : "pointer" }}
                                      >
                                        Tümü Tamam
                                      </button>
                                      <button
                                        type="button"
                                        className="ok-bulk-btn is-not-done"
                                        disabled={bulkSaving}
                                        onClick={() => handleBulkUpdateTasks(tasks, "NOT_DONE")}
                                        style={{ cursor: bulkSaving ? "wait" : "pointer" }}
                                      >
                                        Tümü Çözülmedi
                                      </button>
                                    </div>
                                  )}
                                </div>
                              )}
                              {tasks.map(task => {
                          const badge = getCompletionBadge(task.completion_status);
                          const isPartialOpen = partialTaskId === task.id;
                          const isSaving = saving !== null || bulkSaving;
                          const isEditingNote = editingNoteTaskId === task.id;
                          const showExtra = isPartialOpen || isEditingNote || !!task.student_feedback || (!!task.coach_evaluation_note && !isEditingNote);
                          const compactClass =
                            task.completion_status === "DONE" ? " is-done"
                              : task.completion_status === "NOT_DONE" ? " is-not-done"
                              : task.completion_status === "PARTIAL" ? " is-partial"
                              : "";
                          const metaBits: string[] = [];
                          if (task.quota_kind && task.question_count != null) {
                            const solved = task.completed_question_count ?? 0;
                            const remaining = task.remaining_question_count
                              ?? Math.max(0, task.question_count - solved);
                            if (task.completion_status === 'PARTIAL') {
                              metaBits.push(`${solved} / ${task.question_count} (kalan ${remaining})`);
                            } else {
                              metaBits.push(`${task.question_count} soru`);
                            }
                          } else if (task.question_count != null && task.question_count > 0) {
                            metaBits.push(`${task.question_count} soru`);
                          }
                          if (task.page_count != null && task.page_count > 0) metaBits.push(`${task.page_count} sf`);
                          return (
                            <div key={task.id}>
                              <div
                                data-task-id={task.id}
                                className={`ok-task-compact${compactClass}${variant === "coach" && focusedTaskId === task.id ? " is-kb-focus" : ""}`}
                                onClick={() => variant === "coach" && setFocusedTaskId(task.id)}
                              >
                                <div className="ok-task-compact-main" title={task.description || undefined}>
                                  <div className="ok-task-compact-title">{task.title}</div>
                                  <div className="ok-task-compact-meta">
                                    <span style={{
                                      padding: "1px 7px", borderRadius: 10, fontSize: 10, fontWeight: 700,
                                      background: badge.bg, color: badge.text, border: `1px solid ${badge.border}`,
                                    }}>
                                      {badge.label}{task.completion_status === "PARTIAL" ? ` %${task.task_completion_percent}` : ""}
                                    </span>
                                    {metaBits.map((m) => <span key={m}>{m}</span>)}
                                    {task.student_prepared && (
                                      <span
                                        style={{
                                          padding: "1px 7px",
                                          borderRadius: 10,
                                          fontSize: 10,
                                          fontWeight: 700,
                                          background: "var(--coach-primary-soft, #eff6ff)",
                                          color: "var(--coach-primary, #1d4ed8)",
                                          border: "1px solid var(--coach-primary, #bfdbfe)",
                                        }}
                                        title="Öğrenci portal üzerinden bu görevi çözdüğünü işaretledi (resmi kontrol yerine geçmez)"
                                      >
                                        ✓ Öğrenci çözdüm işaretledi
                                      </span>
                                    )}
                                    {task.actual_duration_minutes != null && task.actual_duration_minutes > 0 && (
                                      <span
                                        style={{
                                          padding: "1px 7px",
                                          borderRadius: 10,
                                          fontSize: 10,
                                          fontWeight: 700,
                                          background: "rgba(139, 92, 246, 0.16)",
                                          color: "var(--coach-text, #6d28d9)",
                                          border: "1px solid rgba(139, 92, 246, 0.35)",
                                        }}
                                        title="Öğrencinin portal odak sayacıyla bu görevde çalıştığı süre"
                                      >
                                        ⏱ {task.actual_duration_minutes} dk odaklandı
                                      </span>
                                    )}
                                    {task.description && (
                                      <span className="ok-task-compact-desc">
                                        <NoteHtml html={task.description} />
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {isLocked ? (
                                  <span style={{ fontSize: 11, color: "#94a3b8", flexShrink: 0 }}>Kilitli</span>
                                ) : (
                                  <div className="ok-task-compact-actions">
                                    <div className="ok-segment">
                                      <button
                                        type="button"
                                        className={`ok-segment-btn${task.completion_status === "DONE" ? " is-active-done" : ""}`}
                                        onClick={() => handleUpdateTaskStatus(task.id, "DONE")}
                                        disabled={isSaving}
                                      >
                                        Tamam
                                      </button>
                                      <button
                                        type="button"
                                        className={`ok-segment-btn${task.completion_status === "NOT_DONE" ? " is-active-not-done" : ""}`}
                                        onClick={() => handleUpdateTaskStatus(task.id, "NOT_DONE")}
                                        disabled={isSaving}
                                      >
                                        Çözülmedi
                                      </button>
                                      <button
                                        type="button"
                                        className={`ok-segment-btn${task.completion_status === "PARTIAL" || isPartialOpen ? " is-active-partial" : ""}`}
                                        onClick={() => {
                                          if (isPartialOpen) {
                                            setPartialTaskId(null);
                                          } else {
                                            setPartialTaskId(task.id);
                                            setPartialSolvedCount(
                                              task.completed_question_count != null
                                                ? String(task.completed_question_count)
                                                : '',
                                            );
                                          }
                                        }}
                                        disabled={isSaving}
                                      >
                                        Kısmi
                                      </button>
                                    </div>
                                    {task.completion_status !== "PENDING" && (
                                      <button
                                        type="button"
                                        className="ok-btn-reset"
                                        onClick={() => handleResetTask(task.id)}
                                        disabled={isSaving}
                                        title="Sıfırla"
                                      >
                                        ↺
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="ok-btn-ghost"
                                      onClick={() => { setEditingNoteTaskId(isEditingNote ? null : task.id); setNoteText(task.coach_evaluation_note || ""); }}
                                      title={task.coach_evaluation_note ? "Notu düzenle" : "Not ekle"}
                                    >
                                      {task.coach_evaluation_note ? "📝" : "＋"}
                                    </button>
                                  </div>
                                )}
                              </div>

                              {showExtra && (
                                <div className="ok-task-compact-extra" style={{
                                  borderLeftColor:
                                    task.completion_status === "DONE" ? "#16a34a"
                                      : task.completion_status === "NOT_DONE" ? "#dc2626"
                                      : task.completion_status === "PARTIAL" ? "#d97706"
                                      : "#e2e8f0",
                                }}>
                                  {isPartialOpen && task.quota_kind && (
                                    <div className="ok-partial-panel" style={{ marginTop: 8 }}>
                                      <div style={{ fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 8 }}>
                                        Çözülen soru sayısı
                                      </div>
                                      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                                        <input
                                          type="number"
                                          min={0}
                                          max={task.question_count || undefined}
                                          value={partialSolvedCount}
                                          onChange={(e) => setPartialSolvedCount(e.target.value)}
                                          style={{
                                            width: 96, padding: "8px 10px", border: "1px solid #e2e8f0",
                                            borderRadius: 8, fontSize: 13,
                                          }}
                                        />
                                        <span style={{ fontSize: 12, color: "#64748b" }}>
                                          / {task.question_count ?? "?"}
                                          {task.question_count != null && partialSolvedCount !== "" && (
                                            <> · kalan {Math.max(0, task.question_count - (parseInt(partialSolvedCount, 10) || 0))}</>
                                          )}
                                        </span>
                                        <button
                                          type="button"
                                          className="ok-segment-btn is-active-partial"
                                          disabled={isSaving || partialSolvedCount === ""}
                                          onClick={() => handleUpdateTaskStatus(
                                            task.id,
                                            "PARTIAL",
                                            undefined,
                                            parseInt(partialSolvedCount, 10),
                                          )}
                                        >
                                          Kaydet
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                  {isPartialOpen && !task.quota_kind && (
                                    <div className="ok-partial-panel" style={{ marginTop: 8 }}>
                                      <div style={{ fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 8 }}>Tamamlanma yüzdesi seçin:</div>
                                      <div className="ok-partial-grid">
                                        {PERCENT_OPTIONS.map(pct => {
                                          const qCalc = task.question_count ? Math.round(task.question_count * pct / 100) : null;
                                          const pCalc = task.page_count ? Math.round(task.page_count * pct / 100) : null;
                                          const isActive = task.task_completion_percent === pct && task.completion_status === "PARTIAL";
                                          return (
                                            <button
                                              key={pct}
                                              type="button"
                                              className={`ok-partial-btn${isActive ? " is-active" : ""}`}
                                              onClick={() => handleUpdateTaskStatus(task.id, "PARTIAL", pct)}
                                            >
                                              <div style={{ fontWeight: 700 }}>%{pct}</div>
                                              {qCalc != null && <div style={{ fontSize: 10, marginTop: 2 }}>{qCalc}/{task.question_count} soru</div>}
                                              {pCalc != null && <div style={{ fontSize: 10 }}>{pCalc}/{task.page_count} sf</div>}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  )}

                                  {isEditingNote && (
                                    <div className="ok-partial-panel" style={{ marginTop: 8 }}>
                                      <textarea
                                        className="ok-textarea"
                                        value={noteText}
                                        onChange={(e) => setNoteText(e.target.value)}
                                        placeholder="Koç değerlendirme notu..."
                                      />
                                      <div className="ok-modal-footer" style={{ padding: "10px 0 0", border: "none", justifyContent: "flex-end" }}>
                                        <button type="button" className="ok-btn-ghost" onClick={() => setEditingNoteTaskId(null)}>İptal</button>
                                        {task.coach_evaluation_note && (
                                          <button type="button" className="ok-btn-danger" onClick={() => handleDeleteNote(task.id)}>Sil</button>
                                        )}
                                        <button type="button" className="ok-btn-primary" style={{ padding: "8px 16px" }} onClick={() => handleSaveNote(task.id)}>Kaydet</button>
                                      </div>
                                    </div>
                                  )}

                                  {task.student_feedback && (
                                    <div className="ok-student-feedback-box">
                                      <strong>Öğrenci:</strong> {task.student_feedback}
                                    </div>
                                  )}

                                  {task.coach_evaluation_note && !isEditingNote && (
                                    <div className="ok-note-box" style={{ marginTop: 8, marginBottom: 0 }}>
                                      <span>{task.coach_evaluation_note}</span>
                                      {!isLocked && (
                                        <div className="ok-note-actions">
                                          <button
                                            type="button"
                                            className="ok-btn-ghost"
                                            onClick={() => { setEditingNoteTaskId(task.id); setNoteText(task.coach_evaluation_note || ""); }}
                                          >
                                            Düzenle
                                          </button>
                                          <button
                                            type="button"
                                            className="ok-btn-danger"
                                            onClick={() => handleDeleteNote(task.id)}
                                          >
                                            Sil
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                            </div>
                          ));
                        })()}
                        {lesson.notes && <div className="ok-lesson-note-box"><NoteHtml html={lesson.notes} /></div>}
                      </div>
                    )}
                  </div>
                );
              })}
              {/* /Alt Kaynaklar end */}
                    </div>
                  );
                })}

                    {variant === "coach" && viewMode === "focus" && entries.length > 1 && (
                      <div className="ok-focus-pager">
                        <button
                          type="button"
                          className="ok-view-mini-btn"
                          disabled={activeIndex <= 0}
                          onClick={() => setFocusSubject(entries[Math.max(0, activeIndex - 1)][0])}
                        >
                          ← Önceki ders
                        </button>
                        <span className="ok-focus-pager-count">
                          {activeIndex + 1} / {entries.length}
                        </span>
                        <button
                          type="button"
                          className="ok-view-mini-btn is-primary"
                          disabled={activeIndex >= entries.length - 1}
                          onClick={() =>
                            setFocusSubject(entries[Math.min(entries.length - 1, activeIndex + 1)][0])
                          }
                        >
                          Sonraki ders →
                        </button>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </div>

          {/* Notlar (admin için altta; koçta üst şeritte) */}
          {variant !== "coach" && (assignment.coach_notes || assignment.student_notes || assignment.description) && (
            <div style={{ background: "var(--coach-card, white)", borderRadius: 16, padding: 24, marginTop: 16, boxShadow: "0 2px 8px rgba(0,0,0,0.04)", border: "1px solid var(--coach-border, #f1f5f9)" }}>
              {assignment.description && <div style={{ marginBottom: 16 }}><div style={{ fontSize: 12, color: "var(--coach-muted, #94a3b8)", marginBottom: 6, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>📋 Açıklama</div><p style={{ margin: 0, fontSize: 13, color: "var(--coach-text, #334155)", lineHeight: 1.7, background: "var(--coach-surface-subtle, #f8fafc)", padding: "10px 14px", borderRadius: 10, border: "1px solid var(--coach-border, #f1f5f9)" }}><NoteHtml html={assignment.description} /></p></div>}
              {assignment.coach_notes && <div style={{ marginBottom: 16 }}><div style={{ fontSize: 12, color: "var(--coach-muted, #94a3b8)", marginBottom: 6, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>🎓 Koç Notları</div><p style={{ margin: 0, fontSize: 13, color: "var(--coach-text, #334155)", lineHeight: 1.7, background: "var(--coach-primary-soft, #f5f3ff)", padding: "10px 14px", borderRadius: 10, border: "1px solid var(--coach-border, #ede9fe)" }}>{assignment.coach_notes}</p></div>}
              {assignment.student_notes && <div><div style={{ fontSize: 12, color: "var(--coach-muted, #94a3b8)", marginBottom: 6, fontWeight: 600, display: "flex", alignItems: "center", gap: 4 }}>📝 Öğrenci Notları</div><p style={{ margin: 0, fontSize: 13, color: "var(--coach-text, #334155)", lineHeight: 1.7, background: "var(--coach-good-soft, #f0fdf4)", padding: "10px 14px", borderRadius: 10, border: "1px solid var(--coach-border, #dcfce7)" }}>{assignment.student_notes}</p></div>}
            </div>
          )}
        </div>

        {/* RIGHT: Canlı Özet Paneli */}
        <div className="ok-detail-aside">
          {liveSummary && (
            <div className="ok-summary-panel">
              <div className="ok-summary-header">
                <h3>Canlı Özet</h3>
              </div>
              <div className="ok-summary-body">
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Genel İlerleme</span>
                  <span style={{ fontSize: 18, fontWeight: 700, color: "#0262a7" }}>%{liveSummary.overallPct}</span>
                </div>
                <div className="ok-progress" style={{ marginBottom: 16 }}>
                  <div className={`ok-progress-fill${liveSummary.overallPct >= 100 ? " is-complete" : ""}`} style={{ width: `${liveSummary.overallPct}%` }} />
                </div>
                <div className="ok-stat-grid" style={{ padding: 0 }}>
                  {[
                    { label: "Tamam", value: liveSummary.done, dot: "#10b981", color: "#059669" },
                    { label: "Çözülmedi", value: liveSummary.notDone, dot: "#e11d48", color: "#be123c" },
                    { label: "Kısmi", value: liveSummary.partial, dot: "#f59e0b", color: "#b45309" },
                    { label: "Sırada", value: liveSummary.pending, dot: "#94a3b8", color: "#64748b" },
                  ].map((s) => (
                    <div key={s.label} className="ok-stat-item">
                      <div className="ok-stat-value" style={{ color: s.value > 0 ? s.color : "var(--coach-muted)" }}>
                        {s.value}
                      </div>
                      <div className="ok-stat-label" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5 }}>
                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: s.dot, opacity: s.value > 0 ? 1 : 0.45 }} />
                        <span>{s.label}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 10, fontSize: 12, color: "#94a3b8", textAlign: "center" }}>Toplam: {liveSummary.total} görev</div>
                {canResetEvaluation && (
                  <button
                    type="button"
                    className="ok-btn-reset-all"
                    onClick={handleResetAllTasks}
                  >
                    Tüm İşaretleri Sıfırla ({evaluatedTaskCount})
                  </button>
                )}
              </div>

              {/* Öğrenci Portal Beyanı & Tek Tık Onay */}
              {(liveSummary.preparedCount > 0 || liveSummary.totalFocusMinutes > 0) && (
                <div style={{ padding: "14px 20px", borderBottom: "1px solid var(--coach-border-subtle, #f1f5f9)", background: "var(--coach-primary-soft, #f0f9ff)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginBottom: liveSummary.pendingPreparedTasks.length > 0 && !isLocked ? 10 : 0 }}>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--coach-primary, #0369a1)" }}>
                        Öğrenci Portal Beyanı
                      </div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: "var(--coach-text, #0f172a)", marginTop: 2 }}>
                        {liveSummary.preparedCount}/{liveSummary.total} görev işaretledi
                        {liveSummary.totalFocusMinutes > 0 && (
                          <span style={{ fontWeight: 600, color: "var(--coach-muted, #64748b)", marginLeft: 8 }}>
                            · ⏱ {liveSummary.totalFocusMinutes} dk
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {liveSummary.pendingPreparedTasks.length > 0 && !isLocked && (
                    <button
                      type="button"
                      disabled={bulkSaving}
                      onClick={() => handleBulkUpdateTasks(liveSummary.pendingPreparedTasks, "DONE")}
                      style={{
                        width: "100%",
                        padding: "9px 12px",
                        borderRadius: 10,
                        border: "none",
                        background: "var(--coach-primary, #0262a7)",
                        color: "#fff",
                        fontSize: 12.5,
                        fontWeight: 700,
                        cursor: bulkSaving ? "wait" : "pointer",
                      }}
                    >
                      {bulkSaving
                        ? "Onaylanıyor…"
                        : `✓ Beyanları Onayla (${liveSummary.pendingPreparedTasks.length})`}
                    </button>
                  )}
                </div>
              )}

              {/* Soru İstatistikleri */}
              {liveSummary.totalQ > 0 && (
                <div style={{ padding: "16px 24px", borderBottom: "1px solid #f1f5f9" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>Soru İstatistikleri</span>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--coach-primary, #0262a7)" }}>%{liveSummary.questionPct}</span>
                  </div>
                  <div style={{ height: 8, background: "var(--coach-surface-hover, #e2e8f0)", borderRadius: 4, overflow: "hidden", marginBottom: 8 }}>
                    <div style={{ height: "100%", width: `${liveSummary.questionPct}%`, background: "#10b981", borderRadius: 4, transition: "width 0.5s" }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                    <span style={{ color: "#059669", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden />
                      {liveSummary.completedQ} çözüldü
                    </span>
                    <span style={{ color: "#e11d48", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <XCircle size={13} strokeWidth={2.2} aria-hidden />
                      {liveSummary.remainingQ} kaldı
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>Toplam: {liveSummary.totalQ} soru</div>
                </div>
              )}

              {/* Sayfa İstatistikleri */}
              {liveSummary.totalP > 0 && (
                <div style={{ padding: "16px 24px", borderBottom: "1px solid #f1f5f9" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>📄 Sayfa İstatistikleri</span>
                    <span style={{ fontSize: 13, fontWeight: 700, color: "var(--coach-primary, #0262a7)" }}>%{liveSummary.pagePct}</span>
                  </div>
                  <div style={{ height: 8, background: "var(--coach-surface-hover, #e2e8f0)", borderRadius: 4, overflow: "hidden", marginBottom: 8 }}>
                    <div style={{ height: "100%", width: `${liveSummary.pagePct}%`, background: "var(--coach-primary, #0262a7)", borderRadius: 4, transition: "width 0.5s" }} />
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                    <span style={{ color: "var(--coach-primary, #0262a7)", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <CheckCircle2 size={13} strokeWidth={2.2} aria-hidden />
                      {liveSummary.completedP} tamamlandı
                    </span>
                    <span style={{ color: "#e11d48", display: "inline-flex", alignItems: "center", gap: 4 }}>
                      <XCircle size={13} strokeWidth={2.2} aria-hidden />
                      {liveSummary.remainingP} kaldı
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "#94a3b8", marginTop: 4 }}>Toplam: {liveSummary.totalP} sayfa</div>
                </div>
              )}

              <div className="ok-summary-report">
                <Link href={paths.report(assignmentId)} className="ok-btn-primary ok-summary-report-btn">
                  Rapor &amp; PDF / Gönder
                </Link>
                <p className="ok-summary-report-hint">Önizle, indir, yazdır veya WhatsApp ile paylaş</p>
                {assignment.status === "COMPLETED" && assignment.has_been_notified === false && (
                  <div
                    style={{
                      marginTop: 8, padding: "8px 10px", borderRadius: 8,
                      background: "var(--coach-warn-soft, #fffbeb)", border: "1px solid var(--coach-warn-border, #fde68a)",
                      color: "var(--coach-warn-text, #92400e)", fontSize: 12, fontWeight: 600,
                    }}
                  >
                    <AlertTriangle size={14} strokeWidth={2.2} style={{ flexShrink: 0, verticalAlign: "middle", marginRight: 6 }} aria-hidden />
                    Bu ödev tamamlandı ama veli/öğrenciye henüz WhatsApp bildirimi gönderilmedi.
                  </div>
                )}
                {assignHomeworkHref && (
                  <Link
                    href={assignHomeworkHref}
                    className="ok-btn-secondary ok-btn-assign"
                    style={{
                      marginTop: 8, width: "100%", display: "block", textAlign: "center",
                      textDecoration: "none", boxSizing: "border-box",
                    }}
                  >
                    Yeni Ödev Ver
                  </Link>
                )}
                {assignment.status !== "DRAFT" && (
                  <div style={{ display: "flex", justifyContent: "center", marginTop: 10 }}>
                    <button
                      type="button"
                      disabled={pdfDownloadBusy === "plan"}
                      onClick={async () => {
                        setPdfDownloadBusy("plan");
                        try {
                          await downloadAssignmentServerPdf(assignment.id, "plan");
                          flash("Plan PDF indirildi");
                        } catch (e) {
                          flash(e instanceof Error ? e.message : "PDF indirilemedi");
                        } finally {
                          setPdfDownloadBusy(null);
                        }
                      }}
                      style={{
                        border: 0,
                        background: "transparent",
                        color: "var(--coach-muted, #64748b)",
                        fontSize: 11.5,
                        fontWeight: 600,
                        cursor: pdfDownloadBusy === "plan" ? "wait" : "pointer",
                        textDecoration: "underline",
                        padding: "2px 6px",
                      }}
                    >
                      {pdfDownloadBusy === "plan" ? "Plan PDF hazırlanıyor…" : "Plan PDF İndir"}
                    </button>
                  </div>
                )}
              </div>

            </div>
          )}
        </div>
      </div>

      {/* Erteleme Modalı */}
      {showPostponeModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => !postponing && setShowPostponeModal(false)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" aria-labelledby="ok-postpone-title">
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon" aria-hidden>
                  <CalendarClock size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2 id="ok-postpone-title">Ödev Ertele</h2>
                  <p>
                    Mevcut teslim: <strong>{formatDate(assignment.due_date)}</strong>
                    {assignment.postpone_count > 0 && (
                      <span> · {assignment.postpone_count}/{assignment.max_postpone} kullanıldı</span>
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className="ok-postpone-close"
                disabled={postponing}
                onClick={() => setShowPostponeModal(false)}
                aria-label="Kapat"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <div className="ok-postpone-label-row">
                  <label htmlFor="ok-postpone-date">Yeni Teslim Tarihi *</label>
                  <div className="ok-postpone-quick">
                    {[
                      { label: "+1 gün", days: 1 },
                      { label: "+3 gün", days: 3 },
                      { label: "+1 hafta", days: 7 },
                    ].map((opt) => {
                      const d = new Date();
                      d.setDate(d.getDate() + opt.days);
                      const iso = localDateIso(d);
                      return (
                        <button
                          key={opt.days}
                          type="button"
                          className={`ok-postpone-chip${postponeDate === iso ? " is-active" : ""}`}
                          onClick={() => setPostponeDate(iso)}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <input
                  id="ok-postpone-date"
                  type="date"
                  className="ok-postpone-input"
                  value={postponeDate}
                  min={localDateIso(new Date(Date.now() + 86400000))}
                  onChange={(e) => setPostponeDate(e.target.value)}
                />
              </div>

              <div className="ok-postpone-field">
                <label htmlFor="ok-postpone-reason">Erteleme Sebebi</label>
                <textarea
                  id="ok-postpone-reason"
                  className="ok-postpone-input ok-postpone-textarea"
                  value={postponeReason}
                  onChange={(e) => setPostponeReason(e.target.value)}
                  placeholder="İsteğe bağlı — neden erteleniyor?"
                />
              </div>
            </div>

            <div className="ok-postpone-foot">
              <button
                type="button"
                className="ok-postpone-cancel"
                onClick={() => setShowPostponeModal(false)}
              >
                İptal
              </button>
              <button
                type="button"
                className="ok-postpone-submit"
                onClick={handlePostpone}
                disabled={!postponeDate || postponing}
              >
                <CalendarClock size={14} strokeWidth={2} aria-hidden />
                <span>{postponing ? "Erteleniyor…" : "Ertele"}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {showReactivateModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => !reactivating && setShowReactivateModal(false)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" aria-labelledby="ok-reactivate-title">
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon is-good" aria-hidden>
                  <Calendar size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2 id="ok-reactivate-title">Ödevi Aktif Hale Getir</h2>
                  <p>Mevcut teslim: <strong>{formatDate(assignment.due_date)}</strong> · Erteleme hakkı kullanılmaz.</p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={() => setShowReactivateModal(false)} disabled={reactivating} aria-label="Kapat">
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <label htmlFor="ok-reactivate-date">Yeni kontrol günü *</label>
                <input
                  id="ok-reactivate-date"
                  type="date"
                  className="ok-postpone-input"
                  value={reactivateDate}
                  min={localDateIso()}
                  onChange={(e) => setReactivateDate(e.target.value)}
                />
              </div>
              <div className="ok-postpone-field">
                <label htmlFor="ok-reactivate-reason">Sebep (isteğe bağlı)</label>
                <textarea
                  id="ok-reactivate-reason"
                  className="ok-postpone-input ok-postpone-textarea"
                  value={reactivateReason}
                  onChange={(e) => setReactivateReason(e.target.value)}
                  placeholder="Neden yeniden aktif ediliyor..."
                />
              </div>
            </div>
            <div className="ok-postpone-foot">
              <button type="button" className="ok-postpone-cancel" onClick={() => setShowReactivateModal(false)} disabled={reactivating}>İptal</button>
              <button type="button" className="ok-postpone-submit" onClick={handleReactivate} disabled={!reactivateDate || reactivating}>
                {reactivating ? "Kaydediliyor…" : "Aktif hale getir"}
              </button>
            </div>
          </div>
        </>
      )}

      {showControlDateModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => !savingControlDate && setShowControlDateModal(false)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" aria-labelledby="ok-control-date-title">
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon is-good" aria-hidden>
                  <Calendar size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2 id="ok-control-date-title">Yeni Kontrol Tarihi</h2>
                  <p>Eski kontrol günü: <strong>{formatDate(assignment.due_date)}</strong></p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={() => setShowControlDateModal(false)} disabled={savingControlDate} aria-label="Kapat">
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <label htmlFor="ok-control-date-field">Kontrol günü *</label>
                <input
                  id="ok-control-date-field"
                  type="date"
                  className="ok-postpone-input"
                  value={controlDate}
                  min={localDateIso()}
                  onChange={(e) => setControlDate(e.target.value)}
                />
              </div>
              <div className="ok-postpone-field">
                <label htmlFor="ok-control-date-note">Not (isteğe bağlı)</label>
                <textarea
                  id="ok-control-date-note"
                  className="ok-postpone-input ok-postpone-textarea"
                  value={controlDateReason}
                  onChange={(e) => setControlDateReason(e.target.value)}
                  placeholder="Tarihi neden bu güne aldınız..."
                />
              </div>
            </div>
            <div className="ok-postpone-foot">
              <button type="button" className="ok-postpone-cancel" onClick={() => setShowControlDateModal(false)} disabled={savingControlDate}>İptal</button>
              <button type="button" className="ok-postpone-submit" onClick={handleSetControlDate} disabled={!controlDate || savingControlDate}>
                {savingControlDate ? "Kaydediliyor…" : "Kaydet"}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Kilit Açma Talebi Modalı */}
      {showUnlockRequestModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => !sendingUnlockRequest && setShowUnlockRequestModal(false)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" aria-labelledby="ok-unlock-req-title">
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <div className="ok-postpone-icon">
                  <Send size={18} strokeWidth={2.2} />
                </div>
                <div>
                  <h2 id="ok-unlock-req-title">Yöneticiye açma talebi gönder</h2>
                  <p>Yönetici onayladığında bu ödeve yeni bir kontrol günü seçebilirsiniz.</p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={() => setShowUnlockRequestModal(false)} disabled={sendingUnlockRequest} aria-label="Kapat">
                <X size={16} strokeWidth={2.2} />
              </button>
            </div>
            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <label htmlFor="ok-unlock-req-reason">Açıklama (isteğe bağlı)</label>
                <textarea
                  id="ok-unlock-req-reason"
                  className="ok-postpone-input ok-postpone-textarea"
                  value={unlockRequestReason}
                  onChange={(e) => setUnlockRequestReason(e.target.value)}
                  placeholder="Örn: Öğrenci raporlu olduğu için kontrol ertelenmedi, kontrolü bugün yapacağım..."
                  maxLength={500}
                />
              </div>
            </div>
            <div className="ok-postpone-foot">
              <button type="button" className="ok-postpone-cancel" onClick={() => setShowUnlockRequestModal(false)} disabled={sendingUnlockRequest}>İptal</button>
              <button type="button" className="ok-postpone-submit" onClick={handleSendUnlockRequest} disabled={sendingUnlockRequest}>
                {sendingUnlockRequest ? "Gönderiliyor…" : "Talebi gönder"}
              </button>
            </div>
          </div>
        </>
      )}

      {/* Ödev Getirilmedi Modalı */}
      {showNotDoneModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => setShowNotDoneModal(false)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" style={{ width: "min(480px, calc(100vw - 28px))" }}>
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon is-danger" aria-hidden>
                  <Ban size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2>Ödev Getirilmedi</h2>
                  <p>Tüm görevler <strong>Çözülmedi</strong> olarak işaretlenecek.</p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={() => setShowNotDoneModal(false)} aria-label="Kapat">
                <X size={16} strokeWidth={2} />
              </button>
            </div>

            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <label>Sebep Seçin *</label>
                <div className="ok-reason-list">
                  {[
                    { key: "NOT_BROUGHT", label: "Öğrenci ödevi getirmedi" },
                    { key: "NOT_DONE", label: "Öğrenci ödevi yapmamış" },
                    { key: "CONTROL_NOT_POSSIBLE", label: "Ödev kontrolü yapılamadı" },
                    { key: "OTHER", label: "Diğer" },
                  ].map((r) => (
                    <button
                      key={r.key}
                      type="button"
                      className={`ok-reason-item${notDoneReason === r.key ? " is-active" : ""}`}
                      onClick={() => setNotDoneReason(r.key)}
                    >
                      <span className="ok-reason-radio" aria-hidden />
                      <span>{r.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ok-postpone-field">
                <label>Not (isteğe bağlı)</label>
                <textarea
                  className="ok-postpone-input ok-postpone-textarea"
                  value={notDoneNote}
                  onChange={(e) => setNotDoneNote(e.target.value)}
                  placeholder="Ek açıklama ekleyin…"
                />
              </div>
            </div>

            <div className="ok-postpone-foot">
              <button
                type="button"
                className="ok-postpone-cancel"
                onClick={() => { setShowNotDoneModal(false); setNotDoneReason("NOT_BROUGHT"); setNotDoneNote(""); }}
              >
                İptal
              </button>
              <button
                type="button"
                className="ok-postpone-submit is-danger"
                onClick={handleMarkAllNotDone}
                disabled={markingNotDone}
              >
                <Ban size={14} strokeWidth={2} aria-hidden />
                <span>{markingNotDone ? "İşaretleniyor…" : "Tümünü Çözülmedi İşaretle"}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {showCompletionChooser && assignment && (
        <>
          <div className="ok-modal-backdrop" onClick={dismissCompletionChooser} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" style={{ width: "min(440px, calc(100vw - 28px))" }}>
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon is-good" aria-hidden>
                  <CheckCircle2 size={18} strokeWidth={2.2} />
                </span>
                <div>
                  <h2>Kontrol Tamamlandı</h2>
                  <p>İsterseniz önce yeni ödev verin veya doğrudan rapor gönderin.</p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={dismissCompletionChooser} aria-label="Kapat">
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="ok-postpone-body" style={{ gap: 10 }}>
              {assignHomeworkHref && (
                <Link
                  href={assignHomeworkHref}
                  onClick={dismissCompletionChooser}
                  className="ok-postpone-submit"
                  style={{ justifyContent: "center", textDecoration: "none" }}
                >
                  <FileText size={14} strokeWidth={2} aria-hidden />
                  <span>Önce yeni ödev ver</span>
                </Link>
              )}
              <button
                type="button"
                className="ok-btn-secondary ok-btn-whatsapp"
                style={{ width: "100%", height: 38, borderRadius: 11 }}
                onClick={() => {
                  dismissCompletionChooser();
                  setShowSendModal("report");
                }}
              >
                WhatsApp ile kontrol raporu gönder
              </button>
              <button type="button" className="ok-postpone-cancel" style={{ width: "100%" }} onClick={dismissCompletionChooser}>
                Sonra / Kapat
              </button>
            </div>
          </div>
        </>
      )}

      {showSendModal && assignment && (
        <AssignmentNotifySendModal
          assignmentId={assignment.id}
          notifyType={showSendModal}
          studentName={assignment.student_name}
          onClose={() => setShowSendModal(null)}
          onSent={(sent, details) => flash(formatNotifySentToast(sent, details))}
          assignHomeworkHref={showSendModal === "report" ? assignHomeworkHref : null}
        />
      )}

      {pendingExitHref && (
        <>
          <div className="ok-modal-backdrop" onClick={() => setPendingExitHref(null)} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" style={{ width: "min(420px, calc(100vw - 28px))" }}>
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon" aria-hidden>
                  <AlertTriangle size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2>Kontrol henüz bitmedi</h2>
                  <p>İşaretleriniz otomatik kaydedildi.</p>
                </div>
              </div>
              <button type="button" className="ok-postpone-close" onClick={() => setPendingExitHref(null)} aria-label="Kapat">
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="ok-postpone-body">
              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "var(--coach-muted)" }}>
                Bu ödevde <strong style={{ color: "var(--coach-text)" }}>{liveSummary?.pending ?? 0}</strong> görev hâlâ kontrol edilmedi. Yine de çıkmak istiyor musunuz?
              </p>
            </div>
            <div className="ok-postpone-foot">
              <button type="button" className="ok-postpone-cancel" onClick={() => setPendingExitHref(null)}>
                Kontrole devam et
              </button>
              <button
                type="button"
                className="ok-postpone-submit"
                onClick={() => {
                  const dest = pendingExitHref;
                  setPendingExitHref(null);
                  router.push(dest);
                }}
              >
                Yine de çık
              </button>
            </div>
          </div>
        </>
      )}

      {showDeleteModal && (
        <>
          <div className="ok-modal-backdrop" onClick={() => { if (!deleting) { setShowDeleteModal(false); setDeletionReason(""); } }} />
          <div className="ok-postpone-modal" role="dialog" aria-modal="true" aria-labelledby="ok-delete-title" style={{ width: "min(440px, calc(100vw - 28px))" }}>
            <div className="ok-postpone-head">
              <div className="ok-postpone-title-wrap">
                <span className="ok-postpone-icon is-danger" aria-hidden>
                  <Trash2 size={18} strokeWidth={2} />
                </span>
                <div>
                  <h2 id="ok-delete-title">Ödevi Sil</h2>
                  <p>Bu ödev arşive alınacaktır.</p>
                </div>
              </div>
              <button
                type="button"
                className="ok-postpone-close"
                disabled={deleting}
                onClick={() => { setShowDeleteModal(false); setDeletionReason(""); }}
                aria-label="Kapat"
              >
                <X size={16} strokeWidth={2} />
              </button>
            </div>
            <div className="ok-postpone-body">
              <div className="ok-postpone-field">
                <label htmlFor="ok-delete-reason">Silme Sebebi *</label>
                <textarea
                  id="ok-delete-reason"
                  className="ok-postpone-input ok-postpone-textarea"
                  value={deletionReason}
                  onChange={(e) => setDeletionReason(e.target.value)}
                  placeholder="Silme sebebini açıklayın (en az 10 karakter)…"
                />
                <span style={{ fontSize: 11.5, fontWeight: 600, color: deletionReason.trim().length >= 10 ? "#10b981" : "var(--coach-muted)" }}>
                  {deletionReason.trim().length}/10 karakter minimum
                </span>
              </div>
            </div>
            <div className="ok-postpone-foot">
              <button
                type="button"
                className="ok-postpone-cancel"
                onClick={() => { setShowDeleteModal(false); setDeletionReason(""); }}
              >
                İptal
              </button>
              <button
                type="button"
                className="ok-postpone-submit is-danger"
                onClick={handleDelete}
                disabled={deletionReason.trim().length < 10 || deleting}
              >
                <Trash2 size={14} strokeWidth={2} aria-hidden />
                <span>{deleting ? "Siliniyor…" : "Sil"}</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

