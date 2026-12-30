"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Download,
  Flame,
  Gift,
  MessageSquare,
  Plus,
  Sparkles,
  Target,
  TrendingUp,
  Users,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import PortalSelect from "@/components/ui/PortalSelect";
import {
  downloadHaftalikProgramPdf,
  fetchHaftalikProgram,
  type HaftalikProgram,
  type HaftalikProgramItem,
} from "@/lib/coaching-api";
import { fetchAssignments, fetchKontrolBadge, type ManualAssignment } from "@/lib/resources-api";
import { fetchGorevDashboardOzet, type GorevDashboardOzet } from "@/lib/gorev-api";
import {
  fetchCoachBirthdays,
  fetchCoachStudents,
  type CoachBirthdayItem,
  type CoachPortalStudent,
} from "@/lib/coach-api";
import { fetchCoachMeStats, type CoachSelfStats } from "@/lib/coach-profile-api";
import { useCoachNavBadges } from "@/hooks/useCoachNavBadges";
import CoachMiniCalendar from "@/components/coach/dashboard/CoachMiniCalendar";
import CoachQuickNotes from "@/components/coach/dashboard/CoachQuickNotes";
import "./dashboard.css";

type ViewMode = "gunluk" | "haftalik";
type StudentFilter = "all" | "risk" | "meeting" | "overdue";

const MONTHS_TR = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];
const DAYS_TR = [
  "Pazar", "Pazartesi", "Salı", "Çarşamba", "Perşembe", "Cuma", "Cumartesi",
];

function todayIso(): string {
  const date = new Date();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function todayDisplay(): string {
  const d = new Date();
  return `${d.getDate()} ${MONTHS_TR[d.getMonth()]} ${DAYS_TR[d.getDay()]}`;
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${mm}-${dd}`;
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return parts.length > 1
    ? `${parts[0][0]}${parts.at(-1)?.[0] ?? ""}`.toLocaleUpperCase("tr")
    : (parts[0] ?? "?").slice(0, 2).toLocaleUpperCase("tr");
}

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  const [, , mm, dd] = match;
  const monthIdx = Number(mm) - 1;
  return `${Number(dd)} ${MONTHS_TR[monthIdx]?.slice(0, 3) ?? mm}`;
}

function programItemHref(item: HaftalikProgramItem): string {
  if (item.kind === "odev") {
    if (item.assignment_id) return `/coach/odev/kontrol/${item.assignment_id}`;
    if (item.student_id) return `/coach/ogrenciler/${item.student_id}`;
    return "/coach/odev/kontrol";
  }
  return "/coach/gorusmeler";
}

function riskWeight(level: CoachPortalStudent["risk_seviyesi"]): number {
  if (level === "high") return 3;
  if (level === "medium") return 2;
  if (level === "low") return 1;
  return 0;
}

/* ─── Modern Lucide İkonlar (Tüm portalla tek tip) ─── */
const IconPlus = () => <Plus size={16} strokeWidth={2.1} aria-hidden />;
const IconCalendar = () => <Calendar size={16} strokeWidth={1.9} aria-hidden />;
const IconClipboard = () => <ClipboardCheck size={16} strokeWidth={1.9} aria-hidden />;
const IconUsers = () => <Users size={16} strokeWidth={1.9} aria-hidden />;
const IconMessage = () => <MessageSquare size={16} strokeWidth={1.9} aria-hidden />;
const IconAlert = () => <AlertTriangle size={16} strokeWidth={1.9} aria-hidden />;
const IconDownload = () => <Download size={15} strokeWidth={1.9} aria-hidden />;
const IconArrowUpRight = () => <ArrowUpRight size={14} strokeWidth={2} aria-hidden />;
const IconChevronLeft = () => <ChevronLeft size={16} strokeWidth={2.1} aria-hidden />;
const IconChevronRight = () => <ChevronRight size={16} strokeWidth={2.1} aria-hidden />;
const IconGift = () => <Gift size={16} strokeWidth={1.9} aria-hidden />;

export default function CoachDashboardPage() {
  const { user } = useAuth();
  const { messages: unreadMessages } = useCoachNavBadges();
  const [viewMode, setViewMode] = useState<ViewMode>("gunluk");

  // Program state
  const [week, setWeek] = useState("");
  const [coachId, setCoachId] = useState<number | null>(null);
  const [program, setProgram] = useState<HaftalikProgram | null>(null);
  const [programLoading, setProgramLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [selectedDayIso, setSelectedDayIso] = useState("");
  const [programError, setProgramError] = useState("");

  // Operasyonel veriler
  const [opsLoading, setOpsLoading] = useState(true);
  const [opsErrors, setOpsErrors] = useState<string[]>([]);
  const [gorevOzet, setGorevOzet] = useState<GorevDashboardOzet | null>(null);
  const [coachStats, setCoachStats] = useState<CoachSelfStats | null>(null);
  const [students, setStudents] = useState<CoachPortalStudent[]>([]);
  const [overdueItems, setOverdueItems] = useState<ManualAssignment[]>([]);
  const [birthdays, setBirthdays] = useState<CoachBirthdayItem[]>([]);
  const [dueTodayCount, setDueTodayCount] = useState(0);
  const [overdueCount, setOverdueCount] = useState(0);

  // Öğrenci filtre / arama
  const [studentSearch, setStudentSearch] = useState("");
  const [studentFilter, setStudentFilter] = useState<StudentFilter>("all");

  const programEpoch = useRef(0);
  const operationsEpoch = useRef(0);
  const studentsRef = useRef<HTMLDivElement | null>(null);
  const programRef = useRef<HTMLDivElement | null>(null);

  useEffect(
    () => () => {
      programEpoch.current++;
      operationsEpoch.current++;
    },
    [],
  );

  const today = useMemo(() => todayIso(), []);
  const dateText = useMemo(() => todayDisplay(), []);

  // Program yükle
  const loadProgram = useCallback(async () => {
    const epoch = ++programEpoch.current;
    setProgramLoading(true);
    setProgramError("");
    try {
      const response = await fetchHaftalikProgram({ week: week || undefined, coachId });
      if (epoch !== programEpoch.current) return;
      if (response.success && response.data) {
        setProgram(response.data);
        const hasToday = response.data.days.some((d) => d.date === today);
        setSelectedDayIso(hasToday ? today : response.data.days[0]?.date || "");
      } else {
        setProgramError(response.error || "Program yüklenemedi.");
      }
    } catch {
      if (epoch === programEpoch.current) setProgramError("Program yüklenemedi.");
    } finally {
      if (epoch === programEpoch.current) setProgramLoading(false);
    }
  }, [week, coachId, today]);

  // Operasyonel verileri yükle
  const loadOps = useCallback(async () => {
    const epoch = ++operationsEpoch.current;
    setOpsLoading(true);
    setOpsErrors([]);
    const errors: string[] = [];

    const run = async <T,>(
      label: string,
      loader: () => Promise<{ success: boolean; data?: T }>,
      apply: (value: T) => void,
    ) => {
      try {
        const result = await loader();
        if (epoch !== operationsEpoch.current) return;
        if (!result.success || result.data === undefined) {
          errors.push(label);
          return;
        }
        apply(result.data);
      } catch {
        if (epoch === operationsEpoch.current) errors.push(label);
      }
    };

    const hasCoachProfile = Boolean(user?.coach_profile_id);

    await Promise.allSettled([
      run("Ödev sayıları", fetchKontrolBadge, (data) => {
        setDueTodayCount(data.due_today ?? data.count ?? 0);
        setOverdueCount(data.overdue ?? 0);
      }),
      run("Görevler", fetchGorevDashboardOzet, setGorevOzet),
      run("Öğrenciler", fetchCoachStudents, setStudents),
      run(
        "Geciken ödevler",
        () => fetchAssignments({ status: "OVERDUE", page: 1, page_size: 5 }),
        setOverdueItems,
      ),
      ...(hasCoachProfile
        ? [run("Görüşme özeti", fetchCoachMeStats, setCoachStats)]
        : [Promise.resolve(setCoachStats(null))]),
      run("Doğum günleri", () => fetchCoachBirthdays(), setBirthdays),
    ]);

    if (epoch === operationsEpoch.current) {
      setOpsErrors(errors);
      setOpsLoading(false);
    }
  }, [user?.coach_profile_id]);

  useEffect(() => {
    void loadProgram();
  }, [loadProgram]);

  useEffect(() => {
    void loadOps();
  }, [loadOps]);

  const shiftWeek = (days: number) => {
    if (!program?.week_start) return;
    setWeek(addDays(program.week_start, days));
  };

  const downloadPdf = async () => {
    if (!program?.week_start || !program.coach_id || downloading) return;
    setDownloading(true);
    try {
      await downloadHaftalikProgramPdf({
        week: program.week_start,
        coachId: program.coach_id,
        date: viewMode === "gunluk" ? selectedDay?.date || today : undefined,
      });
    } catch {
      /* ignore */
    } finally {
      setDownloading(false);
    }
  };

  // Türetilmiş metrikler
  const riskStudents = useMemo(
    () => students.filter((s) => s.risk_seviyesi === "high" || s.risk_seviyesi === "medium"),
    [students],
  );
  const needsMeetingStudents = useMemo(
    () => students.filter((s) => s.needs_meeting),
    [students],
  );
  const attentionStudents = useMemo(() => {
    return [...students]
      .filter((s) => s.risk_seviyesi === "high" || s.risk_seviyesi === "medium" || s.needs_meeting)
      .sort((a, b) => {
        const diffRisk = riskWeight(b.risk_seviyesi) - riskWeight(a.risk_seviyesi);
        if (diffRisk !== 0) return diffRisk;
        const diffMeet = Number(Boolean(b.needs_meeting)) - Number(Boolean(a.needs_meeting));
        if (diffMeet !== 0) return diffMeet;
        return (b.overdue_homework_count ?? 0) - (a.overdue_homework_count ?? 0);
      });
  }, [students]);

  const meetingTodayCount = useMemo(
    () =>
      coachStats?.gorusmeler.bugun_planli ??
      students.reduce((tot, s) => tot + (s.meeting_today_count ?? 0), 0),
    [coachStats, students],
  );

  const overdueTaskCount = gorevOzet?.geciken ?? 0;
  const todayTaskCount = gorevOzet?.bugun ?? 0;
  const totalOverdueCount = overdueCount + overdueTaskCount;

  const selectedDay = useMemo(() => {
    if (!program) return null;
    return program.days.find((d) => d.date === selectedDayIso) || program.days[0] || null;
  }, [program, selectedDayIso]);

  const selectedDayMeetings = useMemo(
    () => selectedDay?.items.filter((i) => i.kind === "gorusme") || [],
    [selectedDay],
  );
  const selectedDayHomeworks = useMemo(
    () => selectedDay?.items.filter((i) => i.kind === "odev") || [],
    [selectedDay],
  );
  const selectedDayHwSummary = useMemo(() => {
    let done = 0;
    let postponed = 0;
    let overdue = 0;
    let pending = 0;
    for (const item of selectedDayHomeworks) {
      if (item.control_state === "done") done++;
      else if (item.control_state === "postponed") postponed++;
      else if (item.control_state === "overdue") overdue++;
      else pending++;
    }
    const parts: string[] = [];
    if (done) parts.push(`${done} yapıldı`);
    if (postponed) parts.push(`${postponed} ertelendi`);
    if (overdue) parts.push(`${overdue} gecikti`);
    if (pending) parts.push(`${pending} bekliyor`);
    return parts.join(" · ");
  }, [selectedDayHomeworks]);

  const filteredStudents = useMemo(() => {
    const q = studentSearch.trim().toLocaleLowerCase("tr");
    return students
      .filter((s) => {
        if (studentFilter === "risk") {
          return s.risk_seviyesi === "high" || s.risk_seviyesi === "medium";
        }
        if (studentFilter === "meeting") return Boolean(s.needs_meeting);
        if (studentFilter === "overdue") return (s.overdue_homework_count ?? 0) > 0;
        return true;
      })
      .filter((s) => {
        if (!q) return true;
        return (
          s.tam_ad.toLocaleLowerCase("tr").includes(q) ||
          (s.sinif ?? "").toLocaleLowerCase("tr").includes(q)
        );
      })
      .sort((a, b) => {
        const rw = riskWeight(b.risk_seviyesi) - riskWeight(a.risk_seviyesi);
        if (rw !== 0) return rw;
        return (b.overdue_homework_count ?? 0) - (a.overdue_homework_count ?? 0);
      });
  }, [students, studentFilter, studentSearch]);

  const visibleStudents = filteredStudents.slice(0, 12);

  const upcomingBirthdays = useMemo(
    () => birthdays.slice(0, 4),
    [birthdays],
  );

  // ─── Koç Günlük Performans & Motivasyon Hesapları ───
  const todayDayData = useMemo(
    () => program?.days.find((d) => d.date === today) ?? null,
    [program, today],
  );
  const dailyPerf = useMemo(() => {
    const items = todayDayData?.items ?? [];
    const doneCount = items.filter((i) =>
      i.kind === "odev"
        ? i.control_state === "done" || i.status === "COMPLETED"
        : i.status === "tamamlandi",
    ).length;
    const totalCount = items.length;
    const remaining = Math.max(0, totalCount - doneCount);
    const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

    let message = "Bugün planlı kontrol yok; öncelikli öğrencilere göz atabilirsin.";
    if (totalCount > 0) {
      if (pct >= 100) message = "Bugünün tüm kontrolleri tamamlandı. Harika bir gün!";
      else if (pct >= 75) message = `Bitiş çizgisi görünüyor — son ${remaining} kayıt kaldı.`;
      else if (pct >= 40) message = `Güzel tempo! ${remaining} kayıt daha tamamlayınca gün kapanıyor.`;
      else if (doneCount > 0) message = `İlk adımı attın. ${remaining} kayıt daha seni bekliyor.`;
      else message = `Bugün ${totalCount} kayıt var. İlk kontrolle ritmini yakala.`;
    }
    return { doneCount, totalCount, remaining, pct, message };
  }, [todayDayData]);

  const weeklyRhythm = useMemo(() => {
    const days = program?.days ?? [];
    const maxCount = Math.max(1, ...days.map((d) => d.items.length));
    return days.map((d) => {
      const total = d.items.length;
      const done = d.items.filter((i) =>
        i.kind === "odev"
          ? i.control_state === "done" || i.status === "COMPLETED"
          : i.status === "tamamlandi",
      ).length;
      return {
        date: d.date,
        label: d.short_name,
        total,
        done,
        heightPct: total > 0 ? Math.max(18, Math.round((total / maxCount) * 100)) : 8,
        doneRatio: total > 0 ? Math.round((done / total) * 100) : 0,
        isToday: d.date === today,
      };
    });
  }, [program, today]);

  const weekMeetingsTotal =
    (coachStats?.gorusmeler.ogrenci.bu_hafta ?? 0) +
    (coachStats?.gorusmeler.veli.bu_hafta ?? 0);
  const monthMeetingsTotal =
    (coachStats?.gorusmeler.ogrenci.bu_ay ?? 0) +
    (coachStats?.gorusmeler.veli.bu_ay ?? 0);
  const weekHomeworksAssigned = coachStats?.odevler.verilen.bu_hafta ?? 0;
  const monthHomeworksAssigned = coachStats?.odevler.verilen.bu_ay ?? 0;
  const completedTasks = coachStats?.gorevler.tamamlanan ?? 0;
  const pendingTasksAll = (coachStats?.gorevler.bekleyen ?? 0) + (coachStats?.gorevler.geciken ?? 0);
  const taskTotalForRate = completedTasks + pendingTasksAll;
  const taskSuccessRate =
    taskTotalForRate > 0 ? Math.round((completedTasks / taskTotalForRate) * 100) : 0;

  const ringRadius = 30;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference - (dailyPerf.pct / 100) * ringCircumference;

  const scrollToStudents = (filter: StudentFilter) => {
    setStudentFilter(filter);
    studentsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const scrollToProgram = () => {
    setViewMode("gunluk");
    const hasToday = program?.days.some((d) => d.date === today);
    if (hasToday) setSelectedDayIso(today);
    programRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="ckp-root">
      {/* ─── Hata Şeridi (Yalnızca gerçek hata varsa) ─── */}
      {(programError || opsErrors.length > 0) && (
        <div className="ckp-error-bar" role="alert">
          <span>
            {programError ? `Program: ${programError}` : ""}
            {programError && opsErrors.length > 0 ? " · " : ""}
            {opsErrors.length > 0 ? `Yüklenemedi: ${opsErrors.join(", ")}` : ""}
          </span>
          <button
            type="button"
            onClick={() => {
              if (programError) void loadProgram();
              if (opsErrors.length > 0) void loadOps();
            }}
          >
            Yeniden dene
          </button>
        </div>
      )}

      {/* ─── 1. Tek Satır Karşılama & Hızlı Aksiyonlar ─── */}
      <header className="ckp-top">
        <div className="ckp-greeting">
          <h2 className="ckp-greeting-title">
            {user?.first_name ? `Hoş geldiniz, ${user.first_name}` : "Koçluk Özeti"}
          </h2>
          <p className="ckp-greeting-sub">
            {dateText}
            {students.length > 0 ? ` · ${students.length} aktif öğrenci` : ""}
          </p>
        </div>

        <div className="ckp-quick-actions" aria-label="Hızlı işlemler">
          <Link href="/coach/odev/ver" className="ckp-qa-btn is-primary">
            <IconPlus />
            <span>Ödev Ver</span>
          </Link>
          <Link href="/coach/gorusmeler" className="ckp-qa-btn">
            <IconCalendar />
            <span>Görüşme</span>
          </Link>
          <Link href="/coach/sohbetler" className="ckp-qa-btn">
            <IconMessage />
            <span>Sohbetler{unreadMessages > 0 ? ` (${unreadMessages})` : ""}</span>
          </Link>
          <Link href="/coach/ogrenciler" className="ckp-qa-btn">
            <IconUsers />
            <span>Öğrenciler</span>
          </Link>
        </div>
      </header>

      {/* ─── 1.5 Koç Günlük Performans & Motivasyon Şeridi ─── */}
      <section className="ckp-momentum" aria-label="Günlük performans ve haftalık ivme">
        {/* Sol: Günlük Tamamlama Halkası */}
        <div className="ckp-momentum-hero">
          <div className="ckp-ring-wrap" aria-hidden>
            <svg viewBox="0 0 76 76" className="ckp-ring">
              <circle cx="38" cy="38" r={ringRadius} className="ckp-ring-track" />
              <circle
                cx="38"
                cy="38"
                r={ringRadius}
                className={`ckp-ring-fill ${dailyPerf.pct >= 100 ? "is-complete" : ""}`}
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <div className="ckp-ring-center">
              <strong>%{dailyPerf.pct}</strong>
            </div>
          </div>

          <div className="ckp-momentum-copy">
            <div className="ckp-momentum-eyebrow">
              {dailyPerf.pct >= 100 ? (
                <Sparkles size={13} strokeWidth={2.2} aria-hidden />
              ) : (
                <Flame size={13} strokeWidth={2.2} aria-hidden />
              )}
              <span>Bugünkü Hedefin</span>
              {dailyPerf.totalCount > 0 && (
                <span className="ckp-momentum-pill">
                  {dailyPerf.doneCount}/{dailyPerf.totalCount}
                </span>
              )}
            </div>
            <p className="ckp-momentum-msg">{dailyPerf.message}</p>
            <Link href="/coach/profil/istatistikler" className="ckp-link" style={{ fontSize: 12 }}>
              <span>Tüm İstatistiklerim</span>
              <IconArrowUpRight />
            </Link>
          </div>
        </div>

        {/* Orta: Haftalık Performans Özeti */}
        <div className="ckp-momentum-stats">
          <div className="ckp-mstat">
            <div className="ckp-mstat-head">
              <Target size={14} strokeWidth={2} aria-hidden />
              <span>Verilen Ödev</span>
            </div>
            <strong>{weekHomeworksAssigned}</strong>
            <small>Bu hafta · {monthHomeworksAssigned} bu ay</small>
          </div>

          <div className="ckp-mstat">
            <div className="ckp-mstat-head">
              <MessageSquare size={14} strokeWidth={2} aria-hidden />
              <span>Görüşmeler</span>
            </div>
            <strong>{weekMeetingsTotal}</strong>
            <small>Bu hafta · {monthMeetingsTotal} bu ay</small>
          </div>

          <div className="ckp-mstat">
            <div className="ckp-mstat-head">
              <TrendingUp size={14} strokeWidth={2} aria-hidden />
              <span>Görev Başarısı</span>
            </div>
            <strong>%{taskSuccessRate}</strong>
            <small>{completedTasks} tamamlandı</small>
          </div>
        </div>

        {/* Sağ: 7 Günlük Ritim Sparkbars */}
        <div className="ckp-rhythm" aria-label="Haftalık tempo">
          <div className="ckp-rhythm-head">
            <span>Haftalık Tempo</span>
            <small>
              {program ? `${program.counts.odev + program.counts.gorusme} kayıt` : "—"}
            </small>
          </div>
          <div className="ckp-rhythm-bars">
            {weeklyRhythm.map((day) => (
              <div
                key={day.date}
                className={`ckp-rbar-col ${day.isToday ? "is-today" : ""}`}
                title={`${day.label}: ${day.done}/${day.total} tamamlandı`}
              >
                <div className="ckp-rbar-track">
                  <div className="ckp-rbar-total" style={{ height: `${day.heightPct}%` }}>
                    <span style={{ height: `${day.doneRatio}%` }} />
                  </div>
                </div>
                <span className="ckp-rbar-label">{day.label.slice(0, 2)}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ─── 2. 4'lü KPI Şeridi ─── */}
      <section className="ckp-kpi-grid" aria-label="Günlük özet göstergeleri">
        <button type="button" className="ckp-kpi-card is-primary" onClick={scrollToProgram}>
          <div className="ckp-kpi-body">
            <span className="ckp-kpi-label">Bugün Kontrol</span>
            <strong className="ckp-kpi-value">{dueTodayCount}</strong>
            <span className="ckp-kpi-hint">Ödev kontrol bekliyor</span>
          </div>
          <span className="ckp-kpi-icon">
            <IconClipboard />
          </span>
        </button>

        <Link href="/coach/gorusmeler" className="ckp-kpi-card is-good">
          <div className="ckp-kpi-body">
            <span className="ckp-kpi-label">Bugün Görüşme</span>
            <strong className="ckp-kpi-value">{meetingTodayCount}</strong>
            <span className="ckp-kpi-hint">
              {needsMeetingStudents.length > 0
                ? `${needsMeetingStudents.length} takip bekleyen`
                : "Planlı görüşme"}
            </span>
          </div>
          <span className="ckp-kpi-icon">
            <IconCalendar />
          </span>
        </Link>

        <Link
          href="/coach/odev/kontrol?status=OVERDUE"
          className={`ckp-kpi-card ${totalOverdueCount > 0 ? "is-alert" : ""}`}
        >
          <div className="ckp-kpi-body">
            <span className="ckp-kpi-label">Geciken İşler</span>
            <strong className="ckp-kpi-value">{totalOverdueCount}</strong>
            <span className="ckp-kpi-hint">
              {overdueCount} ödev · {overdueTaskCount} görev
            </span>
          </div>
          <span className="ckp-kpi-icon">
            <IconAlert />
          </span>
        </Link>

        <button
          type="button"
          className={`ckp-kpi-card ${riskStudents.length > 0 ? "is-warn" : ""}`}
          onClick={() => scrollToStudents("risk")}
        >
          <div className="ckp-kpi-body">
            <span className="ckp-kpi-label">İlgi Bekleyen</span>
            <strong className="ckp-kpi-value">{attentionStudents.length}</strong>
            <span className="ckp-kpi-hint">
              {riskStudents.length} riskli · {needsMeetingStudents.length} görüşme
            </span>
          </div>
          <span className="ckp-kpi-icon">
            <IconUsers />
          </span>
        </button>
      </section>

      {/* ─── 2.5 Spatial Glass Bento Şeridi (Mini Takvim · Hızlı Notlar · İletişim) ─── */}
      <section className="ckp-bento-row" aria-label="Hızlı araçlar">
        <CoachMiniCalendar
          busyDates={
            new Set(
              (program?.days ?? [])
                .filter((d) => (d.items?.length ?? 0) > 0)
                .map((d) => d.date)
            )
          }
        />

        <CoachQuickNotes />

        <section className="ckp-bento-card" aria-label="Doğum günleri">
          <div className="ckp-bento-head">
            <h3 className="ckp-bento-title">
              <IconGift />
              <span>Doğum Günleri</span>
            </h3>
            <Link href="/coach/dogum-gunleri" className="ckp-bento-ext" aria-label="Tüm doğum günleri">
              <ArrowUpRight size={14} />
            </Link>
          </div>

          {upcomingBirthdays.length > 0 ? (
            <ul className="ckp-feed-list">
              {upcomingBirthdays.slice(0, 5).map((b) => (
                <li key={`${b.ogrenci_id}-${b.tarih}`}>
                  <Link
                    href={b.can_open ? `/coach/ogrenciler/${b.ogrenci_id}` : "/coach/dogum-gunleri"}
                    className="ckp-feed-row"
                  >
                    <div className="ckp-feed-lead">
                      <span className="ckp-avatar is-warm">{initials(b.ad_soyad)}</span>
                      <div className="ckp-feed-copy">
                        <strong>{b.ad_soyad}</strong>
                        <span>
                          {b.sinif || "—"} · {b.etiket}
                        </span>
                      </div>
                    </div>
                    <span className="ckp-badge is-warn">
                      {b.kalan_gun === 0 ? "Bugün" : `${b.kalan_gun}g`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="ckp-note-empty">Yaklaşan doğum günü bulunmuyor.</div>
          )}
        </section>
      </section>

      {/* ─── 3. Ana Kokpit (2 Sütun Asimetrik) ─── */}
      <div className="ckp-grid">
        {/* SOL ANA SÜTUN */}
        <div className="ckp-main-col">
          {/* Programım Paneli */}
          <section ref={programRef} className="ckp-panel" aria-label="Programım">
            <div className="ckp-panel-head">
              <h3 className="ckp-panel-title">
                <IconCalendar />
                <span>Programım</span>
                {program && (
                  <span className="ckp-panel-count">
                    {program.counts.odev + program.counts.gorusme}
                  </span>
                )}
              </h3>
            </div>

            <div className="ckp-prog-toolbar">
              <div className="ckp-prog-controls">
                <div className="ckp-seg" role="group" aria-label="Görünüm modu">
                  <button
                    type="button"
                    className={`ckp-seg-btn ${viewMode === "gunluk" ? "is-active" : ""}`}
                    onClick={() => setViewMode("gunluk")}
                  >
                    Günlük
                  </button>
                  <button
                    type="button"
                    className={`ckp-seg-btn ${viewMode === "haftalik" ? "is-active" : ""}`}
                    onClick={() => setViewMode("haftalik")}
                  >
                    Haftalık
                  </button>
                </div>

                <div className="ckp-week-nav">
                  <button
                    type="button"
                    className="ckp-icon-btn"
                    aria-label="Önceki hafta"
                    onClick={() => shiftWeek(-7)}
                    disabled={!program}
                  >
                    <IconChevronLeft />
                  </button>
                  <span className="ckp-week-label">{program?.week_label || "Bu hafta"}</span>
                  <button
                    type="button"
                    className="ckp-icon-btn"
                    aria-label="Sonraki hafta"
                    onClick={() => shiftWeek(7)}
                    disabled={!program}
                  >
                    <IconChevronRight />
                  </button>
                  <button type="button" className="ckp-ghost-btn" onClick={() => setWeek("")}>
                    Bu hafta
                  </button>
                </div>
              </div>

              <div className="ckp-prog-controls">
                {program?.can_pick_coach && program.coaches.length > 0 && (
                  <PortalSelect
                    size="sm"
                    align="right"
                    ariaLabel="Koç seçimi"
                    value={String(program.coach_id ?? "")}
                    onChange={(val) => setCoachId(Number(val) || null)}
                    options={program.coaches.map((c) => ({ value: String(c.id), label: c.name }))}
                  />
                )}

                <button
                  type="button"
                  className="ckp-ghost-btn"
                  onClick={() => void downloadPdf()}
                  disabled={!program?.coach_id || downloading}
                  title={viewMode === "gunluk" ? "Seçili günün PDF raporunu indir" : "Haftalık PDF raporunu indir"}
                >
                  <IconDownload />
                  <span>
                    {downloading
                      ? "Hazırlanıyor…"
                      : viewMode === "gunluk"
                      ? "Günlük PDF"
                      : "Haftalık PDF"}
                  </span>
                </button>
              </div>
            </div>

            {programLoading && !program ? (
              <PageLoadingCard variant="inline" label="Haftalık program yükleniyor…" />
            ) : null}

            {/* GÜNLÜK MOD */}
            {program && viewMode === "gunluk" && (
              <>
                <div className="ckp-day-strip" role="tablist" aria-label="Haftanın günleri">
                  {program.days.map((d) => {
                    const isSel = d.date === selectedDay?.date;
                    const isTod = d.date === today;
                    const count = d.items.length;
                    return (
                      <button
                        key={d.date}
                        type="button"
                        role="tab"
                        aria-selected={isSel}
                        className={`ckp-day-pill ${isSel ? "is-selected" : ""} ${isTod ? "is-today" : ""}`}
                        onClick={() => setSelectedDayIso(d.date)}
                      >
                        <span className="ckp-day-name">{d.short_name}</span>
                        <span className="ckp-day-num">{d.day}</span>
                        <span className={`ckp-day-dots ${count === 0 ? "is-empty" : ""}`}>
                          {count > 0 ? `${count} kayıt` : "0"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="ckp-daily-sections">
                  {/* Planlı Görüşmeler — boşsa kompakt */}
                  <div className="ckp-subblock">
                    <div
                      className={`ckp-subblock-head ${selectedDayMeetings.length === 0 ? "is-compact" : ""}`}
                    >
                      <span className="ckp-subblock-title">
                        <IconMessage />
                        <span>Planlı Görüşmeler</span>
                      </span>
                      {selectedDayMeetings.length > 0 ? (
                        <span className="ckp-subblock-meta">
                          {selectedDayMeetings.length} görüşme
                        </span>
                      ) : (
                        <div className="ckp-compact-empty">
                          <span>Bu günde planlanmış görüşme yok</span>
                          <Link href="/coach/gorusmeler" className="ckp-link">
                            Görüşme Planla
                          </Link>
                        </div>
                      )}
                    </div>

                    {selectedDayMeetings.length > 0 && (
                      <ul className="ckp-event-list">
                        {selectedDayMeetings.map((item, idx) => (
                          <li key={`meet-${item.meeting_id ?? idx}`}>
                            <Link href={programItemHref(item)} className="ckp-event-card">
                              <span className="ckp-event-time">{item.time || "Gün içi"}</span>
                              <div className="ckp-event-body">
                                <strong>{item.student}</strong>
                                <span>
                                  {item.kind_label}
                                  {item.title ? ` · ${item.title}` : ""}
                                  {item.detail ? ` (${item.detail})` : ""}
                                </span>
                              </div>
                              {item.status_label && (
                                <span className="ckp-badge">{item.status_label}</span>
                              )}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Ödev Kontrolleri */}
                  <div className="ckp-subblock">
                    <div
                      className={`ckp-subblock-head ${selectedDayHomeworks.length === 0 ? "is-compact" : ""}`}
                    >
                      <span className="ckp-subblock-title is-homework">
                        <IconClipboard />
                        <span>Ödev Kontrolleri</span>
                      </span>
                      {selectedDayHomeworks.length > 0 ? (
                        <span className="ckp-subblock-meta">
                          {selectedDayHwSummary || `${selectedDayHomeworks.length} kontrol`}
                        </span>
                      ) : (
                        <span className="ckp-subblock-meta">Bu günde kontrol yok</span>
                      )}
                    </div>

                    {selectedDayHomeworks.length > 0 && (
                      <ul className="ckp-event-list">
                        {selectedDayHomeworks.map((item, idx) => {
                          const state = item.control_state;
                          const isOverdue = state === "overdue" || item.status === "OVERDUE";
                          const isPostponed = state === "postponed";
                          const isDone = state === "done" || item.status === "COMPLETED";
                          const badgeText =
                            isPostponed && (item.postpone_count ?? 0) > 1
                              ? `Aktarıldı (${item.postpone_count})`
                              : isPostponed
                              ? "Aktarıldı"
                              : isDone
                              ? "Tamam"
                              : isOverdue
                              ? "Eksik"
                              : "Sırada";
                          return (
                            <li key={`hw-${item.assignment_id ?? item.student_id ?? idx}`}>
                              <Link
                                href={programItemHref(item)}
                                className={`ckp-event-card is-odev ${
                                  isOverdue
                                    ? "is-overdue"
                                    : isPostponed
                                    ? "is-postponed"
                                    : isDone
                                    ? "is-done"
                                    : "is-pending"
                                }`}
                              >
                                <span className="ckp-event-time">{item.time || "Gün içi"}</span>
                                <div className="ckp-event-body">
                                  <strong>{item.student}</strong>
                                  <span>
                                    {item.title || "Ödev Kontrol"}
                                    {item.detail ? ` · ${item.detail}` : ""}
                                  </span>
                                </div>
                                <span
                                  className={`ckp-badge ${
                                    isOverdue
                                      ? "is-alert"
                                      : isPostponed
                                      ? "is-warn"
                                      : isDone
                                      ? "is-good"
                                      : "is-neutral"
                                  }`}
                                >
                                  {badgeText}
                                </span>
                              </Link>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}

            {/* HAFTALIK MOD — her kart tıklanabilir, taşmasız grid */}
            {program && viewMode === "haftalik" && (
              <div className="ckp-week-grid">
                {program.days.map((day) => (
                  <section
                    key={day.date}
                    className={`ckp-week-col ${day.date === today ? "is-today" : ""} ${
                      day.items.length === 0 ? "is-empty-day" : ""
                    }`}
                  >
                    <header>
                      <div className="ckp-week-col-head-left">
                        <b>{day.short_name}</b>
                        <span>{day.day}</span>
                      </div>
                      <span className={`ckp-week-col-count ${day.items.length > 0 ? "has-items" : ""}`}>
                        {day.items.length}
                      </span>
                    </header>

                    {day.items.length === 0 ? (
                      <p className="ckp-week-empty">Kayıt yok</p>
                    ) : (
                      <div className="ckp-week-col-list">
                        {day.items.map((item, idx) => {
                          const state = item.control_state;
                          const isOverdue = item.kind === "odev" && (state === "overdue" || item.status === "OVERDUE");
                          const isPostponed = item.kind === "odev" && state === "postponed";
                          const isDone = item.kind === "odev" && (state === "done" || item.status === "COMPLETED");
                          return (
                            <Link
                              key={`${day.date}-${idx}`}
                              href={programItemHref(item)}
                              className={`ckp-week-card ${
                                item.kind === "odev" ? "is-odev" : ""
                              } ${
                                isOverdue
                                  ? "is-overdue"
                                  : isPostponed
                                  ? "is-postponed"
                                  : isDone
                                  ? "is-done"
                                  : item.kind === "odev"
                                  ? "is-pending"
                                  : ""
                              }`}
                            >
                              <div className="ckp-week-card-top">
                                <strong>{item.student}</strong>
                                {item.time ? (
                                  <span className="ckp-week-time">{item.time}</span>
                                ) : isOverdue ? (
                                  <span className="ckp-week-pill is-alert">Gecikti</span>
                                ) : isPostponed ? (
                                  <span className="ckp-week-pill is-warn">
                                    {(item.postpone_count ?? 0) > 1
                                      ? `Ertelendi (${item.postpone_count})`
                                      : "Ertelendi"}
                                  </span>
                                ) : isDone ? (
                                  <span className="ckp-week-pill is-good">Yapıldı</span>
                                ) : item.kind === "odev" ? (
                                  <span className="ckp-week-pill is-neutral">Bekliyor</span>
                                ) : null}
                              </div>
                              <p>{item.title}</p>
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </section>
                ))}
              </div>
            )}
          </section>

        </div>

      </div>
    </div>
  );
}
