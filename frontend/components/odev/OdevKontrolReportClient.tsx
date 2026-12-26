"use client";

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { AlertTriangle, Award, Ban, BarChart3, BookOpen, CalendarClock, ChevronLeft, FileText, FolderOpen, MessageSquare, ThumbsUp, XCircle } from "lucide-react";
import { useVectorPrint } from "@/lib/useVectorPrint";
import { downloadAssignmentServerPdf, fetchAssignmentReport } from "@/lib/resources-api";
import AssignmentNotifySendModal, { formatNotifySentToast } from "@/components/odev/AssignmentNotifySendModal";
import { useOdevKontrolPaths, buildNewAssignmentFromKontrolHref } from "@/components/odev/OdevKontrolPaths";
import { MetaCol, assignmentTypeLabel } from "@/components/odev/odevPdfMeta";
import { displayTestLabel, quotaBookIcon, quotaKindLabel, splitColumnMajor } from "@/components/odev/odevPlanTypes";
import { stripCompletionTitleSuffix } from "@/components/odev/odevCompletionHelpers";
import NoteHtml from "@/components/odev/NoteHtml";

/** Backend completion_utils ile aynı mantık */
function effectiveTaskCompletionPercent(task: {
  completion_status: string;
  task_completion_percent: number;
}): number {
  const status = task.completion_status;
  if (status === "PENDING" || status === "NOT_DONE") return 0;
  if (status === "DONE") return 100;
  if (status === "PARTIAL") {
    const pct = task.task_completion_percent || 0;
    return Math.min(90, Math.max(10, pct));
  }
  return Math.max(0, Math.min(100, task.task_completion_percent || 0));
}

function weightedTaskAvg(tasks: { completion_status: string; task_completion_percent: number }[]): number {
  if (tasks.length === 0) return 0;
  const total = tasks.reduce((s, t) => s + effectiveTaskCompletionPercent(t), 0);
  return Math.round(total / tasks.length);
}

// ─── Types ───
interface AssignmentTask {
  id: number;
  task_type: string;
  task_type_display: string;
  title: string;
  description: string;
  question_count: number | null;
  page_count: number | null;
  completion_status: string;
  completion_status_display: string;
  task_completion_percent: number;
  completed_question_count: number | null;
  completed_page_count: number | null;
  coach_evaluation_note: string;
  student_feedback?: string | null;
  evaluated_at: string | null;
  is_completion_task: boolean;
  previous_task_completion_percent: number | null;
  previous_assignment_title: string;
  content_topic_name?: string | null;
  content_topic_id?: number | null;
  content_unit_name?: string | null;
  content_unit_id?: number | null;
  content_sira?: number | null;
  quota_kind?: string;
  order?: number;
}

interface AssignmentLesson {
  id: number;
  lesson?: number | null;
  lesson_name: string;
  resource_book?: number | null;
  resource_book_name: string | null;
  content_mode: string;
  topic_name: string;
  page_start: number | null;
  page_end: number | null;
  test_number: string;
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

interface OverallStats {
  total_assignments: number;
  completed_assignments: number;
  in_progress_assignments: number;
  overdue_assignments: number;
  full_assignments: number;
  partial_assignments: number;
  not_brought_assignments: number;
  not_done_assignments: number;
  other_non_submission_assignments: number;
  pending_evaluations: number;
  evaluated_assignments: number;
  assignment_success_percent: number;
  total_tasks_all: number;
  done_tasks_all: number;
  partial_tasks_all: number;
  not_done_tasks_all: number;
  pending_tasks_all: number;
  total_questions_all: number;
  completed_questions_all: number;
  total_pages_all: number;
  completed_pages_all: number;
  overall_completion_percent: number;
  assignment_completion_percent: number;
  question_completion_percent_all: number;
}

interface TopicCumulative {
  lesson_id: number;
  lesson_name: string;
  topic_name: string;
  resource_book_name: string;
  current_total_questions: number;
  current_completed_questions: number;
  current_total_pages: number;
  current_completed_pages: number;
  cumulative_total_questions: number;
  cumulative_completed_questions: number;
  cumulative_total_pages: number;
  cumulative_completed_pages: number;
  cumulative_task_count: number;
  cumulative_done_task_count: number;
  cumulative_assignment_count: number;
  cumulative_completion_percent: number;
}

interface BookCumulative {
  resource_book: number;
  resource_book_name: string;
  quota_kind: string;
  current_total_questions: number;
  current_completed_questions: number;
  cumulative_total_questions: number;
  cumulative_completed_questions: number;
  cumulative_assignment_count: number;
}

interface ReportData {
  id: number;
  student_name: string;
  student_info: { id: number; ad: string; soyad: string; tc_kimlik_no?: string; profil_foto?: string | null } | null;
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
  late_submission_note: string;
  is_late_submission: boolean;
  late_days: number;
  non_submission_reason: string;
  non_submission_note: string;
  lessons: AssignmentLesson[];
  report_summary: ReportSummary;
}

interface FullReportData {
  data: ReportData;
  overall_stats: OverallStats;
  topic_cumulative: TopicCumulative[];
  book_cumulative: BookCumulative[];
}

// ─── Helpers ───
const formatDate = (d: string | null) => {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
};

const getGrade = (pct: number): { label: string; color: string; bg: string; kind: "excellent" | "good" | "mid" | "warn" | "low" } => {
  if (pct >= 90) return { label: "Mükemmel", color: "#059669", bg: "rgba(16, 185, 129, 0.12)", kind: "excellent" };
  if (pct >= 75) return { label: "İyi", color: "#0262a7", bg: "rgba(2, 98, 167, 0.12)", kind: "good" };
  if (pct >= 60) return { label: "Orta", color: "#b45309", bg: "rgba(245, 158, 11, 0.12)", kind: "mid" };
  if (pct >= 40) return { label: "Geliştirilmeli", color: "#c2410c", bg: "rgba(234, 88, 12, 0.12)", kind: "warn" };
  return { label: "Yetersiz", color: "#be123c", bg: "rgba(225, 29, 72, 0.1)", kind: "low" };
};

function GradeIcon({ kind, color }: { kind: "excellent" | "good" | "mid" | "warn" | "low"; color: string }) {
  const props = { size: 22, strokeWidth: 2, style: { color } };
  if (kind === "excellent") return <Award {...props} />;
  if (kind === "good") return <ThumbsUp {...props} />;
  if (kind === "mid") return <BarChart3 {...props} />;
  if (kind === "warn") return <AlertTriangle {...props} />;
  return <XCircle {...props} />;
}

const getCompletionBadge = (cs: string) => {
  switch (cs) {
    case "DONE": return { bg: "rgba(16, 185, 129, 0.12)", text: "#047857", label: "Tamam" };
    case "NOT_DONE": return { bg: "rgba(225, 29, 72, 0.1)", text: "#be123c", label: "Çözülmedi" };
    case "PARTIAL": return { bg: "rgba(245, 158, 11, 0.12)", text: "#b45309", label: "Kısmi" };
    default: return { bg: "#f1f5f9", text: "#94a3b8", label: "Beklemede" };
  }
};

function pctColor(pct: number): string {
  if (pct >= 75) return "#16a34a";
  if (pct >= 50) return "#d97706";
  return "#dc2626";
}

/** Plan PDF ile aynı hiyerarşi: Kitap → Ünite → Konu → Test (+ değerlendirme) */
function ReportTaskRow({ task, topicName }: { task: AssignmentTask; topicName: string }) {
  const badge = getCompletionBadge(task.completion_status);
  const effPct = effectiveTaskCompletionPercent(task);
  const label = displayTestLabel(task.title, topicName);
  const typeKey = task.task_type || "";
  const qText = task.question_count
    ? `${task.completed_question_count ?? 0}/${task.question_count} Soru`
    : task.page_count
      ? `${task.completed_page_count ?? 0}/${task.page_count} Sayfa`
      : "";

  return (
    <div style={{
      display: "flex",
      alignItems: "flex-start",
      gap: 8,
      padding: "6px 10px",
      minHeight: 34,
      borderBottom: "1px solid #f0f2f5",
      fontSize: 11,
      color: "#172b4c",
      background: "#fff",
    }}>
      <span style={{
        display: "inline-flex",
        width: 12,
        height: 12,
        marginTop: 2,
        borderRadius: 3,
        flexShrink: 0,
        background: task.completion_status === "DONE" ? "#16a34a"
          : task.completion_status === "PARTIAL" ? "#d97706"
            : task.completion_status === "NOT_DONE" ? "#dc2626" : "#e2e8f0",
        border: task.completion_status === "PENDING" || !task.completion_status
          ? "1.5px solid #cbd5e1" : "none",
      }} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{
          fontWeight: 500,
          lineHeight: 1.3,
          wordBreak: "break-word",
          overflowWrap: "anywhere",
          whiteSpace: "normal",
        }}>
          {label}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center", marginTop: 3 }}>
          <span style={{
            padding: "1px 7px", borderRadius: 10, fontSize: 9, fontWeight: 600,
            background: badge.bg, color: badge.text,
          }}>
            {badge.label}
          </span>
          <span style={{ fontSize: 10, fontWeight: 700, color: pctColor(effPct) }}>
            %{effPct}
          </span>
          {task.quota_kind && (
            <span style={{
              fontSize: 8, fontWeight: 700,
              color: task.quota_kind === "PROBLEM" ? "#b45309" : "#0369a1",
            }}>
              {quotaBookIcon(task.quota_kind)} {quotaKindLabel(task.quota_kind)}
            </span>
          )}
          {typeKey && typeKey !== "SOLVE_TEST" && typeKey !== "TEST_SET" && typeKey !== "QUOTA" && !task.quota_kind && (
            <span style={{ fontSize: 8, color: "#94a3b8" }}>{assignmentTypeLabel(typeKey)}</span>
          )}
        </div>
        {task.coach_evaluation_note && (
          <div style={{
            fontSize: 9, color: "#6d28d9", fontStyle: "italic", marginTop: 2, lineHeight: 1.2,
            wordBreak: "break-word",
          }}>
            <MessageSquare size={10} strokeWidth={2} style={{ display: "inline", verticalAlign: "-1px", marginRight: 4, opacity: 0.7 }} aria-hidden />
            {task.coach_evaluation_note}
          </div>
        )}
        {task.student_feedback && (
          <div style={{
            fontSize: 9, color: "#0369a1", fontStyle: "italic", marginTop: 2, lineHeight: 1.2,
            wordBreak: "break-word",
          }}>
            🗣️ Öğrenci: {task.student_feedback}
          </div>
        )}
      </div>
      <div style={{
        flexShrink: 0,
        textAlign: "right",
        fontSize: 10,
        fontWeight: 600,
        color: "#475569",
        whiteSpace: "nowrap",
        paddingTop: 1,
        minWidth: 64,
      }}>
        {qText}
      </div>
    </div>
  );
}

function BookCumulativeBlock({ bookCum }: { bookCum: BookCumulative }) {
  if (!bookCum || bookCum.cumulative_total_questions <= 0) return null;
  const kindLabel = quotaKindLabel(bookCum.quota_kind) || "Kitap";
  const pct = Math.round((bookCum.cumulative_completed_questions / bookCum.cumulative_total_questions) * 100);
  return (
    <div style={{
      margin: "6px 10px 8px",
      padding: "7px 12px",
      background: "#f8fafc",
      borderRadius: 9,
      border: "1px solid #e2e8f0",
      borderLeft: "3px solid #0262a7",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      flexWrap: "wrap",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0 }}>
        <span style={{
          fontSize: 10.5, fontWeight: 700, color: "#0262a7",
          display: "inline-flex", alignItems: "center", gap: 5, whiteSpace: "nowrap",
        }}>
          <BookOpen size={11} strokeWidth={2.2} aria-hidden />
          {kindLabel} Toplamı
          {bookCum.cumulative_assignment_count > 1 && (
            <span style={{ fontWeight: 500, color: "#64748b" }}>
              ({bookCum.cumulative_assignment_count} ödev)
            </span>
          )}
        </span>
        <span style={{ width: 1, height: 14, background: "#cbd5e1" }} />
        <span style={{ fontSize: 11, color: "#334155", whiteSpace: "nowrap" }}>
          <strong style={{ color: "#0f172a", fontWeight: 700 }}>
            {bookCum.cumulative_completed_questions}/{bookCum.cumulative_total_questions}
          </strong>{" "}soru
          <span style={{ color: "#64748b", fontSize: 10, marginLeft: 5 }}>
            (bu ödev: {bookCum.current_completed_questions}/{bookCum.current_total_questions})
          </span>
        </span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <div style={{ width: 64, height: 5, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
          <div style={{
            height: "100%",
            width: `${Math.max(0, Math.min(100, pct))}%`,
            background: pct >= 75 ? "#10b981" : "#0262a7",
            borderRadius: 999,
          }} />
        </div>
        <span style={{
          fontSize: 11,
          fontWeight: 800,
          color: pct >= 75 ? "#059669" : "#0262a7",
          minWidth: 28,
          textAlign: "right",
        }}>
          %{pct}
        </span>
      </div>
    </div>
  );
}

function TopicCumulativeBlock({ topicCum }: { topicCum: TopicCumulative }) {
  if (!topicCum || (topicCum.cumulative_total_questions <= 0 && topicCum.cumulative_total_pages <= 0)) {
    return null;
  }
  return (
    <div style={{
      margin: "6px 10px 4px",
      padding: "7px 12px",
      background: "#f8fafc",
      borderRadius: 9,
      border: "1px solid #e2e8f0",
      borderLeft: "3px solid #0262a7",
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      flexWrap: "wrap",
    }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", minWidth: 0 }}>
        <span style={{
          fontSize: 10.5, fontWeight: 700, color: "#0262a7",
          display: "inline-flex", alignItems: "center", gap: 5,
          whiteSpace: "nowrap",
        }}>
          <BarChart3 size={11} strokeWidth={2.2} aria-hidden />
          Konu Toplamı
          {topicCum.cumulative_assignment_count > 1 && (
            <span style={{ fontWeight: 500, color: "#64748b" }}>
              ({topicCum.cumulative_assignment_count} ödev)
            </span>
          )}
        </span>
        <span style={{ width: 1, height: 14, background: "#cbd5e1" }} />
        {topicCum.cumulative_total_questions > 0 && (
          <span style={{ fontSize: 11, color: "#334155", whiteSpace: "nowrap" }}>
            <strong style={{ color: "#0f172a", fontWeight: 700 }}>
              {topicCum.cumulative_completed_questions}/{topicCum.cumulative_total_questions}
            </strong>{" "}soru
            <span style={{ color: "#64748b", fontSize: 10, marginLeft: 5 }}>
              (bu ödev: {topicCum.current_completed_questions}/{topicCum.current_total_questions})
            </span>
          </span>
        )}
        {topicCum.cumulative_total_pages > 0 && (
          <span style={{ fontSize: 11, color: "#334155", whiteSpace: "nowrap" }}>
            <strong style={{ color: "#0f172a", fontWeight: 700 }}>
              {topicCum.cumulative_completed_pages}/{topicCum.cumulative_total_pages}
            </strong>{" "}sayfa
            <span style={{ color: "#64748b", fontSize: 10, marginLeft: 5 }}>
              (bu ödev: {topicCum.current_completed_pages}/{topicCum.current_total_pages})
            </span>
          </span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
        <div style={{ width: 64, height: 5, borderRadius: 999, background: "#e2e8f0", overflow: "hidden" }}>
          <div style={{
            height: "100%",
            width: `${Math.max(0, Math.min(100, topicCum.cumulative_completion_percent))}%`,
            background: topicCum.cumulative_completion_percent >= 75 ? "#10b981" : "#0262a7",
            borderRadius: 999,
          }} />
        </div>
        <span style={{
          fontSize: 11,
          fontWeight: 800,
          color: topicCum.cumulative_completion_percent >= 75 ? "#059669" : "#0262a7",
          minWidth: 28,
          textAlign: "right",
        }}>
          %{topicCum.cumulative_completion_percent}
        </span>
      </div>
    </div>
  );
}

// ─── Circular Progress ───
function CircularProgress({ value, size = 120, strokeWidth = 10, color = "#0262a7", label, sublabel }: { value: number; size?: number; strokeWidth?: number; color?: string; label?: string; sublabel?: string }) {
  const radius = (size - strokeWidth) / 2;
  const circumference = radius * 2 * Math.PI;
  const offset = circumference - (value / 100) * circumference;
  return (
    <div style={{ position: "relative", width: size, height: size, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
      <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e2e8f0" strokeWidth={strokeWidth} />
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={color} strokeWidth={strokeWidth} strokeDasharray={circumference} strokeDashoffset={offset} strokeLinecap="round" style={{ transition: "stroke-dashoffset 1s ease-out" }} />
      </svg>
      <div style={{ position: "absolute", textAlign: "center" }}>
        <div style={{ fontSize: size * 0.22, fontWeight: 800, color }}>%{value}</div>
        {label && <div style={{ fontSize: size * 0.1, color: "#94a3b8", fontWeight: 500 }}>{label}</div>}
        {sublabel && <div style={{ fontSize: size * 0.08, color: "#cbd5e1", fontWeight: 400, marginTop: 1 }}>{sublabel}</div>}
      </div>
    </div>
  );
}

// ─── Component ───
export interface OdevKontrolReportClientProps {
  printMode?: boolean;
  printToken?: string;
  assignmentIdOverride?: string;
  initialOrientation?: "portrait" | "landscape";
}

export default function OdevKontrolReportClient({
  printMode = false,
  printToken,
  assignmentIdOverride,
  initialOrientation = "portrait",
}: OdevKontrolReportClientProps = {}) {
  const paths = useOdevKontrolPaths();
  const params = useParams();
  const assignmentId = assignmentIdOverride ?? (params.id as string);
  const printRef = useRef<HTMLDivElement>(null);

  const [fullReport, setFullReport] = useState<FullReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showSendModal, setShowSendModal] = useState(false);
  const [sendToast, setSendToast] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAssignmentReport(assignmentId, {
        printToken: printMode ? printToken : undefined,
      });
      if (result.success && result.data) {
        setFullReport({
          data: result.data as unknown as ReportData,
          overall_stats: (result.overall_stats || {}) as unknown as OverallStats,
          topic_cumulative: (result.topic_cumulative || []) as unknown as TopicCumulative[],
          book_cumulative: (result.book_cumulative || []) as unknown as BookCumulative[],
        });
      } else {
        throw new Error(result.error || "Rapor yüklenemedi");
      }
    } catch (e) {
      console.error("Rapor yüklenemedi:", e);
      setError("Rapor yüklenirken bir hata oluştu. Lütfen sayfayı yenileyin.");
    }
    setLoading(false);
  }, [assignmentId, printMode, printToken]);

  useEffect(() => {
    if (printMode && fullReport && !loading && !error) {
      document.body.setAttribute("data-pdf-ready", "true");
    }
  }, [printMode, fullReport, loading, error]);

  useEffect(() => { fetchReport(); }, [fetchReport]);
  useEffect(() => {
    if (error) document.body.setAttribute("data-pdf-error", "true");
    else document.body.removeAttribute("data-pdf-error");
    return () => {
      document.body.removeAttribute("data-pdf-error");
      document.body.removeAttribute("data-pdf-ready");
    };
  }, [error]);

  // Derse gore soru istatistikleri — aynı ders adına sahip lesson'ları grupla
  const groupedLessonStats = useMemo(() => {
    if (!fullReport) return [];
    const map = new Map<string, {
      subjectName: string;
      items: { lesson: any; totalQ: number; completedQ: number; totalP: number; completedP: number; totalTasks: number; doneTasks: number; avgPct: number; topicCum: any }[];
      totalQ: number; completedQ: number; totalP: number; completedP: number; totalTasks: number; doneTasks: number; avgPct: number;
    }>();
    fullReport.data.lessons.forEach(lesson => {
      const subjectName = lesson.lesson_name || "Ders";
      const totalQ = lesson.tasks.reduce((s: number, t: any) => s + (t.question_count || 0), 0);
      const completedQ = lesson.tasks.reduce((s: number, t: any) => s + (t.completed_question_count || 0), 0);
      const totalP = lesson.tasks.reduce((s: number, t: any) => s + (t.page_count || 0), 0);
      const completedP = lesson.tasks.reduce((s: number, t: any) => s + (t.completed_page_count || 0), 0);
      const totalTasks = lesson.tasks.length;
      const doneTasks = lesson.tasks.filter((t: any) => t.completion_status === "DONE").length;
      const avgPct = weightedTaskAvg(lesson.tasks);
      const topicCum = fullReport.topic_cumulative.find((tc: any) => tc.lesson_id === lesson.id);
      const item = { lesson, totalQ, completedQ, totalP, completedP, totalTasks, doneTasks, avgPct, topicCum };
      if (!map.has(subjectName)) {
        map.set(subjectName, { subjectName, items: [item], totalQ, completedQ, totalP, completedP, totalTasks, doneTasks, avgPct });
      } else {
        const g = map.get(subjectName)!;
        g.items.push(item);
        g.totalQ += totalQ;
        g.completedQ += completedQ;
        g.totalP += totalP;
        g.completedP += completedP;
        g.totalTasks += totalTasks;
        g.doneTasks += doneTasks;
        // avgPct'yi tüm görevlerin ortalaması olarak tekrar hesapla
        const allTasks = g.items.flatMap(i => i.lesson.tasks);
        g.avgPct = weightedTaskAvg(allTasks);
      }
    });
    return Array.from(map.values());
  }, [fullReport]);

  const [orientation, setOrientation] = useState<"portrait" | "landscape">(initialOrientation);

  /* ─── PDF hooks ─── */
  const [pdfBusy, setPdfBusy] = useState(false);

  const { print: printVector } = useVectorPrint({
    title: `Ödev Rapor - ${fullReport?.data.student_name || 'rapor'}`,
    orientation,
    marginMm: "6mm 6mm",
    externalRef: printRef as React.RefObject<HTMLDivElement>,
  });

  const handlePDF = useCallback(async () => {
    setPdfBusy(true);
    try {
      await printVector();
    } finally {
      setPdfBusy(false);
    }
  }, [printVector]);

  const handleDownload = useCallback(async () => {
    const id = Number(assignmentId);
    if (!id) return;
    setPdfBusy(true);
    try {
      await downloadAssignmentServerPdf(id, "report", orientation);
    } catch (e) {
      setSendToast(e instanceof Error ? e.message : "PDF indirilemedi");
      window.setTimeout(() => setSendToast(null), 4000);
    } finally {
      setPdfBusy(false);
    }
  }, [assignmentId, orientation]);

  if (loading) return (
    <div style={{ padding: printMode ? 24 : 60, textAlign: "center", fontFamily: "'Poppins', sans-serif", color: "#64748b" }}>
      {!printMode && <div style={{ fontSize: 32, marginBottom: 12 }}>⏳</div>}
      Rapor yükleniyor...
    </div>
  );

  if (!fullReport) return (
    <div style={{ padding: printMode ? 24 : 60, textAlign: "center", fontFamily: "'Poppins', sans-serif" }}>
      {error ? (
        <>
          {!printMode && <div style={{ fontSize: 32, marginBottom: 12 }}>❌</div>}
          <h2 style={{ color: "#dc2626", marginBottom: 8 }}>Hata</h2>
          <p style={{ color: "#64748b", marginBottom: 16 }}>{error}</p>
          {!printMode && (
            <>
              <button onClick={() => { setError(null); fetchReport(); }} style={{ padding: "10px 20px", background: "#0262a7", color: "white", border: "none", borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: "pointer", marginRight: 12 }}>Tekrar Dene</button>
              <Link href={paths.list} style={{ color: "#0262a7" }}>← Geri Dön</Link>
            </>
          )}
        </>
      ) : (
        <>
          <h2>Rapor bulunamadı</h2>
          {!printMode && <Link href={paths.list} style={{ color: "#0262a7" }}>← Geri Dön</Link>}
        </>
      )}
    </div>
  );

  const report = fullReport.data;
  const summary = report.report_summary;
  const overall = fullReport.overall_stats;
  const grade = getGrade(summary.overall_completion_percent);

  const hasQuestions = summary.total_questions > 0;
  const hasPages = summary.total_pages > 0;

  const headerLogoUrl = "/img/beyaz-logo.png";
  const footerLogoUrl = "/img/3k-logo.png";
  const currentYear = new Date().getFullYear();
  const todayStr = new Date().toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div className={printMode ? undefined : "ok-report-overlay"} style={printMode ? { background: "#fff" } : undefined}>
      <div
        className={printMode ? undefined : "ok-report-shell"}
        style={{
          maxWidth: printMode ? "100%" : (orientation === "landscape" ? 1160 : 900),
          ...(printMode ? { background: "#fff", boxShadow: "none", borderRadius: 0, margin: 0 } : {}),
        }}
      >
        {!printMode && (
        <>
        {/* TOOLBAR */}
        <div className="ok-report-toolbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Link href={paths.detail(assignmentId)} className="ok-btn-secondary">
              <ChevronLeft size={15} strokeWidth={2.2} aria-hidden />
              <span>Geri</span>
            </Link>
            <h3 style={{ fontSize: 15, fontWeight: 600, margin: 0, color: "#1e293b" }}>
              Detaylı Sonuç Raporu
            </h3>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <div className="ok-segment">
              <button
                type="button"
                onClick={() => setOrientation("portrait")}
                className={`ok-segment-btn${orientation === "portrait" ? " is-active-done" : ""}`}
              >Dikey</button>
              <button
                type="button"
                onClick={() => setOrientation("landscape")}
                className={`ok-segment-btn${orientation === "landscape" ? " is-active-done" : ""}`}
              >Yatay</button>
            </div>

            <button type="button" onClick={handlePDF} disabled={pdfBusy} className="ok-btn-primary">
              {pdfBusy ? "Hazırlanıyor..." : "PDF Önizle"}
            </button>
            <button type="button" onClick={handleDownload} disabled={pdfBusy} className="ok-btn-secondary">
              {pdfBusy ? "Hazırlanıyor..." : "PDF İndir"}
            </button>
            <button
              type="button"
              onClick={() => setShowSendModal(true)}
              className="ok-btn-secondary ok-rapor-wa"
              title="Veli ve öğrenciye ödev kontrol raporu PDF'ini WhatsApp ile gönder"
            >
              WhatsApp Gönder (PDF)
            </button>
          </div>
        </div>
        </>
        )}

        {/* A4 CONTENT */}
        <div ref={printRef} id="rapor-print-area" style={{
          padding: orientation === "landscape" ? "12px 14px" : "14px 10px",
          fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
          color: "#0f172a", lineHeight: 1.42,
          letterSpacing: "-0.01em",
          maxWidth: orientation === "landscape" ? 1100 : 860,
          margin: "0 auto",
        }}>
          <style>{`@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');`}</style>
        {/* HEADER — plan PDF ile aynı kompakt dil */}
        <div className="ok-report-header">
          <div style={{ position: "absolute", top: -24, right: -24, width: 80, height: 80, borderRadius: "50%", background: "rgba(255,255,255,0.08)" }} />

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={headerLogoUrl}
                alt="3K"
                crossOrigin="anonymous"
                style={{ width: 36, height: 36, objectFit: "contain", flexShrink: 0 }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 700, letterSpacing: 0.6, lineHeight: 1.2 }}>3K KAMPÜS</div>
                <div style={{
                  marginTop: 3, display: "inline-block", padding: "1px 8px", borderRadius: 10,
                  background: "rgba(255,255,255,0.16)", fontSize: 8, fontWeight: 600,
                  letterSpacing: 1.2, textTransform: "uppercase",
                }}>
                  Ödev Sonuç Raporu
                </div>
              </div>
            </div>
            <div style={{ textAlign: "right", flex: 1, minWidth: 0 }}>
              <div style={{
                fontSize: 15, fontWeight: 700, margin: 0, lineHeight: 1.25,
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
              }}>
                {stripCompletionTitleSuffix(report.title) || "İsimsiz Ödev"}
              </div>
              <div style={{ fontSize: 9, opacity: 0.7, marginTop: 2 }}>
                ÖSR-{assignmentId} · {todayStr}
              </div>
            </div>
          </div>

          <div style={{
            display: "flex", alignItems: "center", gap: 12,
            background: "rgba(255,255,255,0.12)", borderRadius: 8,
            padding: "7px 12px",
          }}>
            {report.student_info?.profil_foto && !avatarFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={report.student_info.profil_foto}
                alt={report.student_name}
                crossOrigin="anonymous"
                onError={() => setAvatarFailed(true)}
                style={{
                  width: 34, height: 34, borderRadius: "50%", objectFit: "cover",
                  border: "1.5px solid rgba(255,255,255,0.5)", flexShrink: 0,
                }}
              />
            ) : (
              <div style={{
                width: 34, height: 34, borderRadius: "50%", flexShrink: 0,
                background: "rgba(255,255,255,0.2)", display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 12, fontWeight: 700,
              }}>
                {report.student_name.split(" ").map(w => w.charAt(0)).join("").substring(0, 2)}
              </div>
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {report.student_name}
              </div>
              <div style={{ fontSize: 9, opacity: 0.75 }}>
                Öğrenci · {report.status_display} · {report.priority_display} öncelik
              </div>
            </div>
            <div style={{ display: "flex", gap: 12, fontSize: 10, opacity: 0.95, flexShrink: 0 }}>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 8, opacity: 0.7, lineHeight: 1.2 }}>Verilme</div>
                <div style={{ fontWeight: 600, lineHeight: 1.2 }}>{formatDate(report.assigned_date)}</div>
              </div>
              <div style={{ width: 1, background: "rgba(255,255,255,0.3)" }} />
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 8, opacity: 0.7, lineHeight: 1.2 }}>Teslim</div>
                <div style={{ fontWeight: 600, color: "#fbbf24", lineHeight: 1.2 }}>{formatDate(report.due_date)}</div>
              </div>
              {report.coach_name && (
                <>
                  <div style={{ width: 1, background: "rgba(255,255,255,0.3)" }} />
                  <div style={{ textAlign: "center", maxWidth: 160 }}>
                    <div style={{ fontSize: 8, opacity: 0.7, lineHeight: 1.2 }}>Koç</div>
                    <div style={{ fontWeight: 600, lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{report.coach_name}</div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Tekrar eden MetaCol şeridi kaldırıldı — yerine pedagojik Öncelikli Tekrar bandı */}
        {(() => {
          const weakTopics = Array.from(
            new Set(
              (report.lessons || [])
                .flatMap((l) =>
                  (l.tasks || [])
                    .filter((t) => t.completion_status === "NOT_DONE" || t.completion_status === "PARTIAL")
                    .map((t) => (t.content_topic_name || l.topic_name || l.lesson_name || "").trim())
                    .filter(Boolean),
                ),
            ),
          ).slice(0, 4);
          if (weakTopics.length === 0) return null;
          return (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                padding: "8px 12px",
                marginBottom: 12,
                borderRadius: 10,
                background: "#f8fafc",
                border: "1px solid #e2e8f0",
                borderLeft: "3.5px solid #b45309",
                fontSize: 11.5,
                color: "#334155",
              }}
            >
              <AlertTriangle size={13} strokeWidth={2.2} style={{ color: "#b45309", flexShrink: 0 }} aria-hidden />
              <strong style={{ color: "#0f172a", fontWeight: 700 }}>Öncelikli Tekrar:</strong>
              <span>{weakTopics.join(" · ")}</span>
            </div>
          );
        })()}

        {/* ====== GEÇ TESLİM / ERTELEME UYARI KUTUSU ====== */}
        {(report.is_late_submission || report.postpone_count > 0) && (
          <div className="page-break-avoid" style={{ borderRadius: 12, overflow: "hidden", marginBottom: 16, border: "1px solid #fecaca", boxShadow: "0 1px 4px rgba(0,0,0,0.06)" }}>
            {/* Geç Teslim */}
            {report.is_late_submission && (
              <div style={{ padding: "14px 20px", background: "linear-gradient(135deg, #fef2f2 0%, #fee2e2 100%)", borderBottom: report.postpone_count > 0 ? "1px solid #fecaca" : "none" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <AlertTriangle size={15} strokeWidth={2.2} style={{ color: "#dc2626", flexShrink: 0 }} aria-hidden />
                  <span style={{ fontSize: 13, fontWeight: 700, color: "#be123c" }}>
                    Geç Teslim — {report.late_days} gün gecikme
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "#991b1b", display: "flex", gap: 16, flexWrap: "wrap" }}>
                  <span>Son teslim: <strong>{formatDate(report.original_due_date || report.due_date)}</strong></span>
                  <span>Tamamlanma: <strong>{formatDate(report.completed_date)}</strong></span>
                </div>
                {report.late_submission_note && (
                  <div style={{ marginTop: 8, padding: "10px 14px", background: "rgba(255,255,255,0.7)", borderRadius: 8, border: "1px solid #fecaca", fontSize: 12, color: "#7f1d1d" }}>
                    <strong>Geç Teslim Notu:</strong> {report.late_submission_note}
                  </div>
                )}
              </div>
            )}
            {/* Erteleme */}
            {report.postpone_count > 0 && (
              <div style={{ padding: "14px 20px", background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <CalendarClock size={15} strokeWidth={2.2} style={{ color: "#b45309", flexShrink: 0 }} aria-hidden />
                  <span style={{ fontSize: 13, fontWeight: 700, color: "#b45309" }}>
                    {report.postpone_count} Kez Ertelendi
                  </span>
                </div>
                <div style={{ fontSize: 12, color: "#92400e", display: "flex", gap: 16, flexWrap: "wrap" }}>
                  {report.original_due_date && (
                    <span>İlk teslim: <strong style={{ textDecoration: "line-through" }}>{formatDate(report.original_due_date)}</strong></span>
                  )}
                  <span>Güncel teslim: <strong>{formatDate(report.due_date)}</strong></span>
                </div>
                {report.postpone_reason && (
                  <div style={{ marginTop: 8, padding: "10px 14px", background: "rgba(255,255,255,0.7)", borderRadius: 8, border: "1px solid #fde68a", fontSize: 12, color: "#78350f" }}>
                    <strong>Erteleme Sebebi:</strong> {report.postpone_reason}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ====== ÖDEV GETİRİLMEDİ UYARI KUTUSU ====== */}
        {report.non_submission_reason && (
          <div className="page-break-avoid" style={{ borderRadius: 12, overflow: "hidden", marginBottom: 16, border: "2px solid #dc2626", boxShadow: "0 2px 8px rgba(220,38,38,0.12)" }}>
            <div style={{ padding: "16px 20px", background: "linear-gradient(135deg, #fef2f2 0%, #fee2e2 100%)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
                <Ban size={16} strokeWidth={2.2} style={{ color: "#be123c", flexShrink: 0 }} aria-hidden />
                <span style={{ fontSize: 14, fontWeight: 800, color: "#be123c" }}>ÖDEV GETİRİLMEDİ</span>
              </div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "#991b1b", marginBottom: 4 }}>
                Sebep: {report.non_submission_reason === "NOT_BROUGHT" ? "Öğrenci ödevi getirmedi" : report.non_submission_reason === "NOT_DONE" ? "Öğrenci ödevi yapmamış" : report.non_submission_reason === "CONTROL_NOT_POSSIBLE" ? "Ödev kontrolü yapılamadı" : "Diğer"}
              </div>
              {report.non_submission_note && (
                <div style={{ marginTop: 8, padding: "10px 14px", background: "rgba(255,255,255,0.7)", borderRadius: 8, border: "1px solid #fecaca", fontSize: 12, color: "#7f1d1d" }}>
                  <strong>Not:</strong> {report.non_submission_note}
                </div>
              )}
            </div>
          </div>
        )}

        {report.description && (
          <div style={{
            padding: "10px 14px", marginBottom: 12,
            background: "#f8fafc", border: "1px solid #e2e8f0", borderLeft: "3.5px solid #0262a7",
            borderRadius: 10, fontSize: 12, color: "#334155", lineHeight: 1.5,
          }}>
            <div style={{ display: "inline-flex", alignItems: "center", gap: 6, fontWeight: 700, color: "#0262a7", marginBottom: 3 }}>
              <FileText size={13} strokeWidth={2.2} aria-hidden />
              <span>Koç Notu</span>
            </div>
            <div><NoteHtml html={report.description} /></div>
          </div>
        )}

        {/* ====== TEK SATIR EXECUTIVE SUMMARY BANDI ====== */}
        {(() => {
          const totalT = Math.max(1, summary.total_tasks || 0);
          const donePct = (summary.done_tasks / totalT) * 100;
          const partialPct = (summary.partial_tasks / totalT) * 100;
          const notDonePct = (summary.not_done_tasks / totalT) * 100;
          const pendingPct = (summary.pending_tasks / totalT) * 100;
          const ringR = 24;
          const ringC = 2 * Math.PI * ringR;
          const ringOffset = ringC - (ringC * Math.max(0, Math.min(100, summary.overall_completion_percent))) / 100;

          return (
            <div
              className="page-break-avoid"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 18,
                flexWrap: "wrap",
                padding: "14px 18px",
                marginBottom: 14,
                borderRadius: 14,
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                boxShadow: "0 2px 10px -6px rgba(15, 23, 42, 0.08)",
              }}
            >
              {/* Sol: SVG Yüzde Halkası + Değerlendirme */}
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
                <div style={{ position: "relative", width: 58, height: 58, flexShrink: 0 }}>
                  <svg width="58" height="58" viewBox="0 0 58 58" style={{ transform: "rotate(-90deg)" }} aria-hidden>
                    <circle cx="29" cy="29" r={ringR} fill="none" stroke="#e2e8f0" strokeWidth="5.5" />
                    <circle
                      cx="29"
                      cy="29"
                      r={ringR}
                      fill="none"
                      stroke={grade.color}
                      strokeWidth="5.5"
                      strokeLinecap="round"
                      strokeDasharray={ringC}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <div
                    style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 13.5,
                      fontWeight: 800,
                      color: "#0f172a",
                    }}
                  >
                    %{summary.overall_completion_percent}
                  </div>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                  <span style={{ fontSize: 15, fontWeight: 800, color: grade.color, lineHeight: 1.15 }}>
                    {grade.label}
                  </span>
                  <span style={{ fontSize: 10.5, fontWeight: 500, color: "#64748b" }}>
                    Genel başarı
                  </span>
                </div>
              </div>

              <div style={{ width: 1, height: 42, background: "#e2e8f0", flexShrink: 0 }} />

              {/* Orta: Yığın Çubuk + Kısa Net Lejant */}
              <div style={{ flex: "1 1 220px", minWidth: 180, display: "flex", flexDirection: "column", gap: 8 }}>
                <div
                  style={{
                    display: "flex",
                    height: 8,
                    borderRadius: 999,
                    overflow: "hidden",
                    background: "#f1f5f9",
                  }}
                >
                  {donePct > 0 && <div style={{ width: `${donePct}%`, background: "#10b981" }} />}
                  {partialPct > 0 && <div style={{ width: `${partialPct}%`, background: "#f59e0b" }} />}
                  {notDonePct > 0 && <div style={{ width: `${notDonePct}%`, background: "#e11d48" }} />}
                  {pendingPct > 0 && <div style={{ width: `${pendingPct}%`, background: "#cbd5e1" }} />}
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    flexWrap: "wrap",
                    fontSize: 11,
                    fontWeight: 600,
                    color: "#334155",
                  }}
                >
                  <span><span style={{ color: "#10b981", marginRight: 4 }}>●</span>{summary.done_tasks} Tamam</span>
                  <span><span style={{ color: "#f59e0b", marginRight: 4 }}>●</span>{summary.partial_tasks} Kısmi</span>
                  <span><span style={{ color: "#e11d48", marginRight: 4 }}>●</span>{summary.not_done_tasks} Çözülmedi</span>
                  <span><span style={{ color: "#94a3b8", marginRight: 4 }}>●</span>{summary.pending_tasks} Sırada</span>
                </div>
              </div>

              <div style={{ width: 1, height: 42, background: "#e2e8f0", flexShrink: 0 }} />

              {/* Sağ: Net Rakamlar (Görev / Soru / Sayfa) */}
              <div style={{ display: "flex", alignItems: "center", gap: 18, flexShrink: 0 }}>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, color: "#64748b", textTransform: "uppercase" }}>Görev</div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: "#0f172a", lineHeight: 1.15 }}>
                    {summary.done_tasks}<span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8" }}>/{summary.total_tasks}</span>
                  </div>
                </div>
                {hasQuestions && (
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, color: "#64748b", textTransform: "uppercase" }}>Soru</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: "#0262a7", lineHeight: 1.15 }}>
                      {summary.completed_questions}<span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8" }}>/{summary.total_questions}</span>
                    </div>
                  </div>
                )}
                {hasPages && (
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, color: "#64748b", textTransform: "uppercase" }}>Sayfa</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: "#0f172a", lineHeight: 1.15 }}>
                      {summary.completed_pages}<span style={{ fontSize: 12, fontWeight: 600, color: "#94a3b8" }}>/{summary.total_pages}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })()}

        {/* ====== BOLUM 4: DERS BAZLI ANALIZ + KUMULATIF ====== */}
        <div className="ok-report-card" style={{ marginBottom: 16, boxShadow: "0 1px 4px rgba(0,0,0,0.05)" }}>
          <div style={{ padding: "14px 20px", borderBottom: "1px solid #e2e8f0", display: "flex", justifyContent: "space-between", alignItems: "center", background: "linear-gradient(90deg, #f8fafc, #fff)" }}>
            <div>
              <h2 className="ok-report-section-title">Ders Bazlı Analiz</h2>
              <div className="ok-report-section-sub">{groupedLessonStats.length} ders · görev ve konu detayları</div>
            </div>
          </div>
          <div style={{ padding: 0 }}>
            {groupedLessonStats.map((group, gIdx) => (
              <div key={group.subjectName} className="ok-report-subject" style={{ borderBottom: gIdx < groupedLessonStats.length - 1 ? "2px solid #e2e8f0" : "none" }}>
                {/* Ders Başlığı — Göz Alıcı Kurumsal Mavi Header (Ara şerit kaldırıldı) */}
                <div style={{
                  padding: "12px 16px",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "linear-gradient(135deg, #0262a7 0%, #0d4b8c 100%)",
                  color: "#fff",
                  gap: 12,
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                    <span style={{
                      width: 28,
                      height: 28,
                      borderRadius: 9,
                      background: "rgba(255,255,255,0.18)",
                      border: "1px solid rgba(255,255,255,0.24)",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 12,
                      fontWeight: 800,
                      flexShrink: 0,
                    }}>
                      {gIdx + 1}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{
                        fontSize: 14.5, fontWeight: 700, lineHeight: 1.25,
                        wordBreak: "break-word", overflowWrap: "anywhere",
                      }}>
                        {group.subjectName}
                      </div>
                      <div style={{ fontSize: 10.5, opacity: 0.86, marginTop: 2 }}>
                        {group.items.length} kaynak · {group.totalTasks} görev
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                    <div style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 12,
                      padding: "5px 11px",
                      borderRadius: 10,
                      background: "rgba(255,255,255,0.12)",
                      border: "1px solid rgba(255,255,255,0.18)",
                    }}>
                      <div style={{ textAlign: "right", lineHeight: 1.15 }}>
                        <div style={{ fontSize: 8.5, opacity: 0.78, textTransform: "uppercase", letterSpacing: 0.4 }}>Görev</div>
                        <div style={{ fontSize: 11.5, fontWeight: 700 }}>{group.doneTasks}/{group.totalTasks}</div>
                      </div>
                      {group.totalQ > 0 && (
                        <>
                          <span style={{ width: 1, height: 22, background: "rgba(255,255,255,0.25)" }} />
                          <div style={{ textAlign: "right", lineHeight: 1.15 }}>
                            <div style={{ fontSize: 8.5, opacity: 0.78, textTransform: "uppercase", letterSpacing: 0.4 }}>Soru</div>
                            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{group.completedQ}/{group.totalQ}</div>
                          </div>
                        </>
                      )}
                      {group.totalP > 0 && (
                        <>
                          <span style={{ width: 1, height: 22, background: "rgba(255,255,255,0.25)" }} />
                          <div style={{ textAlign: "right", lineHeight: 1.15 }}>
                            <div style={{ fontSize: 8.5, opacity: 0.78, textTransform: "uppercase", letterSpacing: 0.4 }}>Sayfa</div>
                            <div style={{ fontSize: 11.5, fontWeight: 700 }}>{group.completedP}/{group.totalP}</div>
                          </div>
                        </>
                      )}
                    </div>
                    <CircularProgress
                      value={group.avgPct}
                      size={40}
                      strokeWidth={4}
                      color={group.avgPct >= 75 ? "#86efac" : group.avgPct >= 50 ? "#fcd34d" : "#fca5a5"}
                    />
                  </div>
                </div>

                {/* Alt Kaynaklar: Kitap → Ünite → Konu → Test (plan PDF ile aynı) */}
                {(() => {
                  type TopicSec = {
                    topicId: number;
                    topicName: string;
                    tasks: AssignmentTask[];
                    topicCum: TopicCumulative | null;
                  };
                  type UnitSec = {
                    unitId: number;
                    unitName: string;
                    topics: TopicSec[];
                  };
                  type BookSec = {
                    bookId: number;
                    bookName: string;
                    units: UnitSec[];
                    totalTasks: number;
                    avgPct: number;
                  };

                  const books: BookSec[] = [];
                  const bookMap = new Map<string, BookSec>();

                  group.items.forEach((ls) => {
                    const bookId = ls.lesson.resource_book ?? 0;
                    const bookName = (ls.lesson.resource_book_name || "").trim() || "Kitap";
                    const bookKey = `${bookId}:${bookName}`;
                    let book = bookMap.get(bookKey);
                    if (!book) {
                      book = {
                        bookId: bookId || books.length + 1,
                        bookName,
                        units: [],
                        totalTasks: 0,
                        avgPct: 0,
                      };
                      bookMap.set(bookKey, book);
                      books.push(book);
                    }

                    (ls.lesson.tasks as AssignmentTask[]).forEach((task) => {
                      book!.totalTasks += 1;
                      const unitName = (task.content_unit_name || "").trim() || "Ünite";
                      const unitId = task.content_unit_id ?? 0;
                      let unit = book!.units.find((u) =>
                        unitId ? u.unitId === unitId : u.unitName === unitName,
                      );
                      if (!unit) {
                        unit = {
                          unitId: unitId || book!.units.length + 1,
                          unitName,
                          topics: [],
                        };
                        book!.units.push(unit);
                      }

                      const topicName = (task.content_topic_name || ls.lesson.topic_name || "Konu").trim() || "Konu";
                      const topicId = task.content_topic_id ?? ls.lesson.id;
                      let topic = unit.topics.find((t) =>
                        topicId ? t.topicId === topicId : t.topicName === topicName,
                      );
                      if (!topic) {
                        topic = {
                          topicId: topicId || unit.topics.length + 1,
                          topicName,
                          tasks: [],
                          topicCum: (ls.topicCum as TopicCumulative) || null,
                        };
                        unit.topics.push(topic);
                      } else if (!topic.topicCum && ls.topicCum) {
                        topic.topicCum = ls.topicCum as TopicCumulative;
                      }
                      topic.tasks.push(task);
                    });
                  });

                  for (const book of books) {
                    const allTasks = book.units.flatMap((u) => u.topics.flatMap((t) => t.tasks));
                    book.avgPct = weightedTaskAvg(allTasks);
                    for (const unit of book.units) {
                      for (const topic of unit.topics) {
                        if (topic.tasks.some((t) => t.content_sira != null)) {
                          topic.tasks.sort((a, b) => {
                            const sa = a.content_sira ?? Number.MAX_SAFE_INTEGER;
                            const sb = b.content_sira ?? Number.MAX_SAFE_INTEGER;
                            if (sa !== sb) return sa - sb;
                            return (a.order ?? a.id) - (b.order ?? b.id);
                          });
                        }
                      }
                    }
                  }

                  return books.map((book) => (
                    <div
                      key={`${book.bookId}-${book.bookName}`}
                      style={{
                        margin: "10px 10px 10px",
                        border: "1px solid #cbd5e1",
                        borderRadius: 10,
                        overflow: "hidden",
                        background: "#ffffff",
                      }}
                    >
                      <div style={{
                        padding: "8px 13px",
                        background: "#f1f5f9",
                        fontSize: 12,
                        fontWeight: 700,
                        color: "#0f172a",
                        borderBottom: "1px solid #e2e8f0",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        wordBreak: "break-word",
                        overflowWrap: "anywhere",
                        lineHeight: 1.3,
                      }}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0 }}>
                          <BookOpen size={13} strokeWidth={2.2} style={{ color: "#0262a7", flexShrink: 0 }} aria-hidden />
                          <span>{book.bookName}</span>
                          <span style={{ fontSize: 10, fontWeight: 500, color: "#64748b" }}>
                            ({book.totalTasks} görev)
                          </span>
                        </span>
                        <span style={{
                          padding: "2px 8px",
                          borderRadius: 999,
                          fontSize: 11,
                          fontWeight: 700,
                          color: pctColor(book.avgPct),
                          background: "#ffffff",
                          border: "1px solid #e2e8f0",
                          flexShrink: 0,
                        }}>
                          %{book.avgPct}
                        </span>
                      </div>

                      {book.units.map((unit) => {
                        const quotaOnly = unit.topics.every((t) => t.tasks.every((task) => task.quota_kind));
                        return (
                        <div key={`${book.bookId}-${unit.unitId}`}>
                          {!quotaOnly && (
                          <div style={{
                            padding: "5px 13px",
                            background: "#ffffff",
                            fontSize: 10,
                            fontWeight: 700,
                            letterSpacing: "0.04em",
                            textTransform: "uppercase",
                            color: "#475569",
                            borderBottom: "1px solid #eef2f6",
                            wordBreak: "break-word",
                            overflowWrap: "anywhere",
                            lineHeight: 1.35,
                            display: "flex",
                            alignItems: "center",
                            gap: 5,
                          }}>
                            <FolderOpen size={11} strokeWidth={2} style={{ color: "#64748b", flexShrink: 0 }} aria-hidden />
                            <span>{unit.unitName}</span>
                          </div>
                          )}

                          {unit.topics.map((topic) => {
                            const topicAvg = weightedTaskAvg(topic.tasks);
                            const topicQ = topic.tasks.reduce((s, t) => s + (t.question_count || 0), 0);
                            const [leftTasks, rightTasks] = splitColumnMajor(topic.tasks);
                            return (
                              <div key={`${unit.unitId}-${topic.topicId}`} className="ok-report-topic">
                                <div style={{
                                  padding: "7px 14px 4px",
                                  background: "#f8fafc",
                                  borderBottom: "1px solid #e4e9f2",
                                  display: "flex",
                                  justifyContent: "space-between",
                                  alignItems: "flex-start",
                                  gap: 8,
                                }}>
                                  <div style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: "#0f172a",
                                    wordBreak: "break-word",
                                    overflowWrap: "anywhere",
                                    whiteSpace: "normal",
                                    lineHeight: 1.35,
                                  }}>
                                    {topic.topicName}
                                    <span style={{ fontSize: 9, fontWeight: 400, color: "#94a3b8", marginLeft: 6 }}>
                                      ({topic.tasks.length} görev{topicQ > 0 ? ` · ${topicQ} soru` : ""})
                                    </span>
                                  </div>
                                  <span style={{
                                    fontSize: 11, fontWeight: 700, color: pctColor(topicAvg), flexShrink: 0,
                                  }}>
                                    %{topicAvg}
                                  </span>
                                </div>

                                <div style={{
                                  display: "grid",
                                  gridTemplateColumns: rightTasks.length > 0 ? "1fr 1fr" : "1fr",
                                  gap: 0,
                                  alignItems: "start",
                                }}>
                                  <div style={{
                                    borderRight: rightTasks.length > 0 ? "1px solid #f0f2f5" : "none",
                                  }}>
                                    {leftTasks.map((task) => (
                                      <ReportTaskRow
                                        key={task.id}
                                        task={task}
                                        topicName={topic.topicName}
                                      />
                                    ))}
                                  </div>
                                  {rightTasks.length > 0 && (
                                    <div>
                                      {rightTasks.map((task) => (
                                        <ReportTaskRow
                                          key={task.id}
                                          task={task}
                                          topicName={topic.topicName}
                                        />
                                      ))}
                                    </div>
                                  )}
                                </div>

                                {topic.tasks.some((task) => task.quota_kind)
                                  ? (() => {
                                      const kind = topic.tasks.find((task) => task.quota_kind)?.quota_kind;
                                      const bookCum = fullReport?.book_cumulative?.find(
                                        (b) => b.resource_book === book.bookId && (!kind || b.quota_kind === kind),
                                      );
                                      return bookCum ? <BookCumulativeBlock bookCum={bookCum} /> : null;
                                    })()
                                  : topic.topicCum && <TopicCumulativeBlock topicCum={topic.topicCum} />}
                              </div>
                            );
                          })}
                        </div>
                        );
                      })}
                    </div>
                  ));
                })()}
              </div>
            ))}
          </div>
        </div>

        {/* ====== ÖDEV PERFORMANS ÖZETİ (Modern Executive Card) ====== */}
        {overall && overall.total_assignments > 0 && (() => {
          const odevPct = overall.assignment_success_percent || 0;
          const gorevPct = overall.total_tasks_all > 0
            ? Math.round((overall.done_tasks_all / overall.total_tasks_all) * 100)
            : 0;
          const soruPct = overall.question_completion_percent_all || 0;
          const performans = overall.overall_completion_percent || 0;
          const fullC = overall.full_assignments || 0;
          const partialC = overall.partial_assignments || 0;
          const notBroughtC = overall.not_brought_assignments || 0;
          const notDoneC = overall.not_done_assignments || 0;
          const distTotal = Math.max(1, fullC + partialC + notBroughtC + notDoneC);

          const pR = 25;
          const pC = 2 * Math.PI * pR;
          const pOffset = pC - (pC * Math.max(0, Math.min(100, performans))) / 100;

          const bars = [
            { label: "Ödev Tamamlama", detail: `${fullC}/${overall.total_assignments} ödev`, pct: odevPct, color: "#059669" },
            { label: "Görev Tamamlama", detail: `${overall.done_tasks_all}/${overall.total_tasks_all} görev`, pct: gorevPct, color: "#0262a7" },
            ...(overall.total_questions_all > 0
              ? [{ label: "Soru Tamamlama", detail: `${overall.completed_questions_all.toLocaleString("tr-TR")}/${overall.total_questions_all.toLocaleString("tr-TR")} soru`, pct: soruPct, color: "#0d9488" }]
              : []),
          ];

          return (
            <div
              className="page-break-avoid"
              style={{
                marginTop: 14,
                marginBottom: 12,
                padding: "16px 20px",
                borderRadius: 14,
                background: "#ffffff",
                border: "1px solid #e2e8f0",
                boxShadow: "0 2px 10px -6px rgba(15, 23, 42, 0.08)",
              }}
            >
              {/* Üst Satır: Başlık + İnce SVG Puan Halkası */}
              <div style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                paddingBottom: 12,
                marginBottom: 14,
                borderBottom: "1px solid #eef2f6",
              }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "#0f172a", lineHeight: 1.2 }}>
                    Ödev Performans Özeti
                  </div>
                  <div style={{ fontSize: 11, color: "#64748b", marginTop: 2 }}>
                    {overall.total_assignments} ödev · koçluk sürecindeki birikimli değerlendirme
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 9.5, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#64748b" }}>
                      Performans
                    </div>
                    <div style={{ fontSize: 11, color: "#0262a7", fontWeight: 600 }}>
                      {performans} / 100
                    </div>
                  </div>
                  <div style={{ position: "relative", width: 58, height: 58 }}>
                    <svg width="58" height="58" viewBox="0 0 58 58" style={{ transform: "rotate(-90deg)" }} aria-hidden>
                      <circle cx="29" cy="29" r={pR} fill="none" stroke="#e2e8f0" strokeWidth="5.5" />
                      <circle
                        cx="29"
                        cy="29"
                        r={pR}
                        fill="none"
                        stroke="#0262a7"
                        strokeWidth="5.5"
                        strokeLinecap="round"
                        strokeDasharray={pC}
                        strokeDashoffset={pOffset}
                      />
                    </svg>
                    <div style={{
                      position: "absolute",
                      inset: 0,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 14,
                      fontWeight: 800,
                      color: "#0f172a",
                    }}>
                      {performans}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2 Kolonlu Sade Bento Gövde */}
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.35fr)", gap: 22, alignItems: "start" }}>
                {/* Sol: Ödev & Görev Dağılımı */}
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#64748b" }}>
                    Ödev Dağılımı
                  </div>
                  <div style={{ display: "flex", height: 9, borderRadius: 999, overflow: "hidden", background: "#f1f5f9" }}>
                    {fullC > 0 && <div style={{ width: `${(fullC / distTotal) * 100}%`, background: "#10b981" }} />}
                    {partialC > 0 && <div style={{ width: `${(partialC / distTotal) * 100}%`, background: "#f59e0b" }} />}
                    {notBroughtC > 0 && <div style={{ width: `${(notBroughtC / distTotal) * 100}%`, background: "#f43f5e" }} />}
                    {notDoneC > 0 && <div style={{ width: `${(notDoneC / distTotal) * 100}%`, background: "#be123c" }} />}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px 10px", fontSize: 11.5, color: "#334155" }}>
                    <span><span style={{ color: "#10b981", marginRight: 5 }}>●</span><strong>{fullC}</strong> Tam</span>
                    <span><span style={{ color: "#f59e0b", marginRight: 5 }}>●</span><strong>{partialC}</strong> Kısmi</span>
                    <span><span style={{ color: "#f43f5e", marginRight: 5 }}>●</span><strong>{notBroughtC}</strong> Getirmedi</span>
                    <span><span style={{ color: "#be123c", marginRight: 5 }}>●</span><strong>{notDoneC}</strong> Çözülmedi</span>
                  </div>
                  <div style={{
                    marginTop: 4,
                    paddingTop: 8,
                    borderTop: "1px solid #eef2f6",
                    fontSize: 10.5,
                    color: "#64748b",
                    display: "flex",
                    gap: 10,
                    flexWrap: "wrap",
                  }}>
                    <span><strong style={{ color: "#059669" }}>{overall.done_tasks_all}</strong> tamam</span>
                    <span><strong style={{ color: "#b45309" }}>{overall.partial_tasks_all}</strong> kısmi</span>
                    <span><strong style={{ color: "#be123c" }}>{overall.not_done_tasks_all}</strong> çözülmedi</span>
                  </div>
                </div>

                {/* Sağ: Hizalı 3 Tamamlama Oranı Çubuğu */}
                <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
                  <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.6, textTransform: "uppercase", color: "#64748b" }}>
                    Tamamlama Oranları
                  </div>
                  {bars.map((b) => (
                    <div key={b.label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: "#0f172a" }}>
                          {b.label}
                          <span style={{ fontSize: 10.5, fontWeight: 500, color: "#64748b", marginLeft: 6 }}>
                            {b.detail}
                          </span>
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 800, color: b.color }}>%{b.pct}</span>
                      </div>
                      <div style={{ height: 6, borderRadius: 999, background: "#f1f5f9", overflow: "hidden" }}>
                        <div style={{ height: "100%", width: `${Math.max(0, Math.min(100, b.pct))}%`, background: b.color, borderRadius: 999 }} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          );
        })()}

        {/* ═══ BOTTOM NOTICE + FOOTER ═══ */}
        <div className="ok-report-footer-block page-break-avoid" style={{ marginTop: 10, paddingBottom: 14 }}>
          <div style={{
            padding: "6px 12px", marginBottom: 8,
            background: "#f0f7ff", borderRadius: 6, border: "1px solid #dbeafe",
            fontSize: 8, color: "#1e40af", lineHeight: 1.6, textAlign: "center",
          }}>
            Bu ödev sonuç raporu{report.coach_name && <>, öğrenci maestro koçu <strong>{report.coach_name}</strong> tarafından</>} hazırlanmıştır. Öğrencinin gelişimi koçluk sürecinde takip edilmektedir.
          </div>

          <div style={{
            paddingTop: 6, borderTop: "2px solid #0061a6",
            display: "flex", justifyContent: "space-between", alignItems: "center",
            fontSize: 7, color: "#8c98a4",
          }}>
            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={footerLogoUrl} alt="3K" crossOrigin="anonymous" style={{ width: 10, height: 10, objectFit: "contain", opacity: 0.5 }} />
              <span style={{ fontWeight: 600 }}>3K Kampüs Koçluk &amp; Danışmanlık Merkezi</span>
            </div>
            <span>© {currentYear} Tüm hakları saklıdır.</span>
          </div>
        </div>
        </div>
      </div>

      {!printMode && sendToast && (
        <div style={{
          position: "fixed", bottom: 24, right: 24, zIndex: 4000,
          background: "#059669", color: "#fff", padding: "10px 16px", borderRadius: 8,
          fontSize: 13, fontWeight: 600, boxShadow: "0 8px 24px rgba(0,0,0,0.15)",
        }}>
          {sendToast}
        </div>
      )}

      {!printMode && showSendModal && (
        <AssignmentNotifySendModal
          assignmentId={Number(assignmentId)}
          notifyType="report"
          studentName={fullReport?.data.student_name}
          reportOrientation={orientation}
          onClose={() => setShowSendModal(false)}
          onSent={(sent, details) => {
            setSendToast(formatNotifySentToast(sent, details));
            setTimeout(() => setSendToast(null), 6000);
          }}
          assignHomeworkHref={
            paths.newAssignment && fullReport?.data.student_info?.id
              ? buildNewAssignmentFromKontrolHref(paths.newAssignment, {
                  studentId: fullReport.data.student_info.id,
                  returnPath: paths.detail(assignmentId),
                })
              : null
          }
        />
      )}

    </div>
  );
}
