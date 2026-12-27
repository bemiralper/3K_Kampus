"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  Building2,
  CheckCircle2,
  FileCheck2,
  FileDown,
  FileSpreadsheet,
  Flame,
  Layers,
  LayoutDashboard,
  Link2,
  RefreshCw,
  Search,
  TrendingUp,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  bulkArchiveBooks,
  downloadAnalyticsPdf,
  downloadAnalyticsXlsx,
  fetchAnalyticsAvgPerStudent,
  fetchAnalyticsBookStudents,
  fetchAnalyticsBundle,
  fetchAnalyticsByCoach,
  fetchAnalyticsByCreator,
  fetchAnalyticsByLesson,
  fetchAnalyticsChurn,
  fetchAnalyticsHotIncomplete,
  fetchAnalyticsIdle,
  fetchAnalyticsIncomplete,
  fetchAnalyticsIntervention,
  fetchAnalyticsMatrix,
  fetchAnalyticsPoolGrowth,
  fetchAnalyticsPublishers,
  fetchAnalyticsSearch,
  fetchAnalyticsTopBooks,
  fetchAnalyticsUsageTrend,
  fetchDersler,
  fetchPublishers,
  fetchSinifSeviyeleri,
  type Ders,
  type ResourcePublisher,
  type SinifSeviyesi,
} from "@/lib/resources-api";
import { notifyResourcesChanged } from "@/lib/resources-events";
import AppDatePicker from "@/components/ui/AppDatePicker";
import AuraSelect from "@/app/ogrenciler/[id]/components/AuraSelect";
import ConfirmDialog from "./ConfirmDialog";
import SortableTable from "./SortableTable";

type Filters = {
  publisher?: string;
  icerik?: string;
  ders?: string;
  sinif_seviyesi?: string;
  date_from?: string;
  date_to?: string;
};

type InnerTab = {
  id: string;
  label: string;
  pdfType: string;
  icon: React.ReactNode;
};

const INNER_TABS: InnerTab[] = [
  { id: "ozet", label: "Özet", pdfType: "ozet", icon: <LayoutDashboard size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "kullanim", label: "Kullanım", pdfType: "kullanim", icon: <TrendingUp size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "yayinevi", label: "Yayınevi", pdfType: "yayinevi", icon: <Building2 size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "ders", label: "Ders", pdfType: "ders", icon: <BookOpen size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "icerik", label: "İçerik", pdfType: "icerik", icon: <FileCheck2 size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "koc", label: "Koç", pdfType: "koc", icon: <Users size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "ekleyenler", label: "Ekleyenler", pdfType: "ekleyenler", icon: <UserPlus size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "atil", label: "Atıl", pdfType: "atil", icon: <Archive size={14} strokeWidth={2.1} aria-hidden /> },
  { id: "degisim", label: "Değişim", pdfType: "degisim", icon: <ArrowUpDown size={14} strokeWidth={2.1} aria-hidden /> },
];

const PRIORITY_META: Record<string, { label: string; cls: string }> = {
  kritik: { label: "Kritik", cls: "is-bad" },
  yuksek: { label: "Yüksek", cls: "is-warn" },
  orta: { label: "Orta", cls: "is-primary" },
  dusuk: { label: "Düşük", cls: "is-muted" },
};

function renderPriorityBadge(raw?: string) {
  const key = String(raw || "").toLowerCase();
  const meta = PRIORITY_META[key] || { label: raw || "—", cls: "is-muted" };
  return <span className={`ka-badge ${meta.cls}`}>{meta.label}</span>;
}

const MONTHS_TR = [
  "Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran",
  "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık",
];

function formatMonthTr(ym?: string | null) {
  if (!ym) return "—";
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym).trim());
  if (!m) return String(ym);
  const idx = Number(m[2]) - 1;
  return MONTHS_TR[idx] ? `${MONTHS_TR[idx]} ${m[1]}` : String(ym);
}

function renderNetBadge(val?: number | null) {
  const n = Number(val ?? 0);
  const cls = n > 0 ? "is-good" : n < 0 ? "is-bad" : "is-muted";
  const prefix = n > 0 ? "+" : "";
  return <span className={`ka-badge ${cls}`}>{`${prefix}${n.toLocaleString("tr-TR")}`}</span>;
}

function renderGrowthBadge(val?: number | null) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) {
    return <span className="ka-muted">—</span>;
  }
  const n = Number(val);
  const cls = n > 0 ? "is-good" : n < 0 ? "is-bad" : "is-muted";
  const prefix = n > 0 ? "+%" : n < 0 ? "-%" : "%";
  const absFormatted = Math.abs(n).toLocaleString("tr-TR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return <span className={`ka-badge ${cls}`}>{`${prefix}${absFormatted}`}</span>;
}

export default function AnalizPanel({
  refreshKey = 0,
  onSwitchTab,
}: {
  refreshKey?: number;
  onSwitchTab?: (tab: "analiz" | "yayinevleri" | "eslestirme") => void;
}) {
  const [innerTab, setInnerTab] = useState("ozet");
  const [icerikScope, setIcerikScope] = useState<"all" | "with_students" | "hot">("all");
  const [filters, setFilters] = useState<Filters>({});
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [actions, setActions] = useState<Record<string, number>>({});
  const [priority, setPriority] = useState<Record<string, number>>({});
  const [topBooks, setTopBooks] = useState<any[]>([]);
  const [topMetric, setTopMetric] = useState<"students" | "intensity">("students");
  const [publishers, setPublishers] = useState<any[]>([]);
  const [byLesson, setByLesson] = useState<any[]>([]);
  const [incomplete, setIncomplete] = useState<any[]>([]);
  const [intervention, setIntervention] = useState<any[]>([]);
  const [trend, setTrend] = useState<any[]>([]);
  const [avgStudent, setAvgStudent] = useState<any[]>([]);
  const [byCoach, setByCoach] = useState<any[]>([]);
  const [creatorData, setCreatorData] = useState<{
    summary: {
      total_books: number;
      tracked_books: number;
      legacy_unknown_books: number;
      total_units: number;
      tracked_units: number;
      creator_count: number;
    };
    creators: Array<{
      user_id: number | null;
      ad_soyad: string;
      is_unknown: boolean;
      book_count: number;
      complete_count: number;
      incomplete_count: number;
      unit_count: number;
      last_added_at: string | null;
    }>;
    recent_books: Array<{
      id: number;
      ad: string;
      ders_ad: string;
      publisher_ad: string;
      icerik_tamamlandi_mi: boolean;
      unit_count: number;
      created_by_id: number | null;
      created_by_ad: string;
      created_at: string | null;
    }>;
  } | null>(null);
  const [creatorFilterUserId, setCreatorFilterUserId] = useState<string>("all");
  const [matrix, setMatrix] = useState<any>(null);
  const [usageRate, setUsageRate] = useState<Record<string, number>>({});
  const [idle, setIdle] = useState<any[]>([]);
  const [idleDays, setIdleDays] = useState("");
  const [hot, setHot] = useState<any[]>([]);
  const [growth, setGrowth] = useState<any[]>([]);
  const [churn, setChurn] = useState<any[]>([]);
  const [pubOptions, setPubOptions] = useState<ResourcePublisher[]>([]);
  const [dersOptions, setDersOptions] = useState<Ders[]>([]);
  const [sinifOptions, setSinifOptions] = useState<SinifSeviyesi[]>([]);
  const [searchQ, setSearchQ] = useState("");
  const [searchResult, setSearchResult] = useState<any>(null);
  const [studentDrawer, setStudentDrawer] = useState<{
    bookId: number;
    ad: string;
    students: Array<{
      assignment_id: number;
      student_id: number;
      ad: string;
      soyad: string;
      assigned_at?: string | null;
    }>;
  } | null>(null);
  const [studentDrawerLoading, setStudentDrawerLoading] = useState(false);
  const [idleSelected, setIdleSelected] = useState<Set<number>>(new Set());
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [xlsxBusy, setXlsxBusy] = useState(false);
  const [pdfMenuOpen, setPdfMenuOpen] = useState(false);
  const [pdfIcerikTamam, setPdfIcerikTamam] = useState(true);
  const [pdfIcerikEksik, setPdfIcerikEksik] = useState(true);
  const pdfMenuRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);
  const idleSeqRef = useRef(0);
  const loadedTabsRef = useRef<Set<string>>(new Set());
  const cacheEpochRef = useRef<string>("");

  const fp = {
    publisher: filters.publisher,
    icerik: filters.icerik,
    ders: filters.ders,
    sinif_seviyesi: filters.sinif_seviyesi,
    date_from: filters.date_from,
    date_to: filters.date_to,
  };

  const cacheEpoch = `${JSON.stringify(fp)}|${refreshKey}`;
  if (cacheEpochRef.current !== cacheEpoch) {
    cacheEpochRef.current = cacheEpoch;
    loadedTabsRef.current = new Set();
  }

  const loadTab = useCallback(
    async (tabId: string, opts?: { force?: boolean }) => {
      const tabKey = tabId === "atil" ? `${tabId}:${idleDays}` : tabId;
      if (!opts?.force && loadedTabsRef.current.has(tabKey)) return;

      const seq = ++loadSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      const isCurrent = () => seq === loadSeqRef.current;
      const failIfAny = (results: Array<{ success: boolean; error?: string }>) => {
        const failed = results.find((r) => !r.success);
        if (failed) setErrorMsg(failed.error || "Bazı analiz verileri yüklenemedi.");
      };

      if (tabId === "ozet") {
        const bundleRes = await fetchAnalyticsBundle(fp);
        if (!isCurrent()) return;
        failIfAny([bundleRes]);
        const b = bundleRes.data;
        setSummary(b?.summary || {});
        setActions(b?.action_items || {});
        setPriority(b?.priority || {});
        setUsageRate(b?.usage_rate || {});
      } else if (tabId === "kullanim") {
        const [top, tr] = await Promise.all([
          fetchAnalyticsTopBooks({ ...fp, metric: "any", used_only: "true", limit: "all" }),
          fetchAnalyticsUsageTrend(fp),
        ]);
        if (!isCurrent()) return;
        failIfAny([top, tr]);
        setTopBooks(Array.isArray(top.data) ? top.data : []);
        setTrend(Array.isArray(tr.data) ? tr.data : []);
      } else if (tabId === "yayinevi") {
        const pubs = await fetchAnalyticsPublishers(fp);
        if (!isCurrent()) return;
        failIfAny([pubs]);
        setPublishers(Array.isArray(pubs.data) ? pubs.data : []);
      } else if (tabId === "ders") {
        const [lesson, avg, mx] = await Promise.all([
          fetchAnalyticsByLesson(fp),
          fetchAnalyticsAvgPerStudent(fp),
          fetchAnalyticsMatrix(fp),
        ]);
        if (!isCurrent()) return;
        failIfAny([lesson, avg, mx]);
        setByLesson(Array.isArray(lesson.data) ? lesson.data : []);
        setAvgStudent(Array.isArray(avg.data) ? avg.data : []);
        setMatrix(mx.data || null);
      } else if (tabId === "icerik") {
        const [inc, inter, ht] = await Promise.all([
          fetchAnalyticsIncomplete(fp),
          fetchAnalyticsIntervention(fp),
          fetchAnalyticsHotIncomplete(fp),
        ]);
        if (!isCurrent()) return;
        failIfAny([inc, inter, ht]);
        setIncomplete(Array.isArray(inc.data) ? inc.data : []);
        setIntervention(Array.isArray(inter.data) ? inter.data : []);
        setHot(Array.isArray(ht.data) ? ht.data : []);
      } else if (tabId === "koc") {
        const coach = await fetchAnalyticsByCoach(fp);
        if (!isCurrent()) return;
        failIfAny([coach]);
        setByCoach(Array.isArray(coach.data) ? coach.data : []);
      } else if (tabId === "ekleyenler") {
        const cr = await fetchAnalyticsByCreator(fp);
        if (!isCurrent()) return;
        failIfAny([cr]);
        setCreatorData(cr.data || null);
      } else if (tabId === "atil") {
        const idl = await fetchAnalyticsIdle({ ...fp, days: idleDays || undefined });
        if (!isCurrent()) return;
        failIfAny([idl]);
        setIdle(Array.isArray(idl.data) ? idl.data : []);
      } else if (tabId === "degisim") {
        const [gr, ch] = await Promise.all([
          fetchAnalyticsPoolGrowth(fp),
          fetchAnalyticsChurn(fp),
        ]);
        if (!isCurrent()) return;
        failIfAny([gr, ch]);
        setGrowth(Array.isArray(gr.data) ? gr.data : []);
        setChurn(Array.isArray(ch.data) ? ch.data : []);
      }

      loadedTabsRef.current.add(tabKey);
      setLoading(false);
    },
    [filters.publisher, filters.icerik, filters.ders, filters.sinif_seviyesi, filters.date_from, filters.date_to, idleDays],
  );

  const load = useCallback(() => {
    loadedTabsRef.current = new Set();
    void loadTab(innerTab, { force: true });
  }, [loadTab, innerTab]);

  useEffect(() => {
    void loadTab(innerTab);
  }, [loadTab, innerTab, cacheEpoch]);

  const idleInitializedRef = useRef(false);
  useEffect(() => {
    if (!idleInitializedRef.current) {
      idleInitializedRef.current = true;
      return;
    }
    if (innerTab !== "atil") return;
    const seq = ++idleSeqRef.current;
    setLoading(true);
    fetchAnalyticsIdle({ ...fp, days: idleDays || undefined }).then((idl) => {
      if (seq !== idleSeqRef.current) return;
      if (!idl.success) {
        setErrorMsg(idl.error || "Atıl kaynaklar yüklenemedi.");
      }
      setIdle(Array.isArray(idl.data) ? idl.data : []);
      loadedTabsRef.current.add(`atil:${idleDays}`);
      setLoading(false);
    });
  }, [idleDays]);

  const usageRows = useMemo(() => {
    const key = topMetric === "intensity" ? "intensity" : "student_count";
    return topBooks
      .filter((r) => (Number(r[key]) || 0) > 0)
      .slice()
      .sort((a, b) => {
        const diff = (Number(b[key]) || 0) - (Number(a[key]) || 0);
        if (diff !== 0) return diff;
        return String(a.ad || "").localeCompare(String(b.ad || ""), "tr", {
          sensitivity: "base",
        });
      });
  }, [topBooks, topMetric]);

  useEffect(() => {
    fetchPublishers({ aktif: "true" }).then((r) => {
      const data = Array.isArray(r.data) ? r.data : (r.data as any)?.results || [];
      setPubOptions(data);
    });
    fetchDersler().then((r) => setDersOptions(Array.isArray(r.data) ? r.data : []));
    fetchSinifSeviyeleri().then((r) => setSinifOptions(Array.isArray(r.data) ? r.data : []));
  }, [refreshKey]);

  const openStudents = async (bookId: number, ad: string) => {
    setStudentDrawer({ bookId, ad, students: [] });
    setStudentDrawerLoading(true);
    const res = await fetchAnalyticsBookStudents(bookId);
    if (!res.success) {
      setErrorMsg(res.error || "Havuzdaki öğrenciler yüklenemedi.");
    }
    setStudentDrawer({
      bookId,
      ad,
      students: Array.isArray(res.data) ? res.data : [],
    });
    setStudentDrawerLoading(false);
  };

  useEffect(() => {
    if (!studentDrawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setStudentDrawer(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [studentDrawer]);

  const formatAssignedAt = (value?: string | null) => {
    if (!value) return "—";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString("tr-TR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const runSearch = async () => {
    const q = searchQ.trim();
    if (!q) {
      setSearchResult(null);
      return;
    }
    setErrorMsg(null);
    const res = await fetchAnalyticsSearch(q);
    if (!res.success) {
      setErrorMsg(res.error || "Arama yapılamadı.");
      setSearchResult(null);
      return;
    }
    setSearchResult(res.data);
  };

  const executeArchiveIdle = async () => {
    if (!idleSelected.size) return;
    setArchiving(true);
    setErrorMsg(null);
    const res = await bulkArchiveBooks(Array.from(idleSelected));
    setArchiving(false);
    setArchiveConfirmOpen(false);
    if (!res.success) {
      setErrorMsg(res.error || "Kitaplar arşivlenemedi.");
      return;
    }
    setIdleSelected(new Set());
    notifyResourcesChanged({ type: "archive" });
    load();
  };

  useEffect(() => {
    if (!pdfMenuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!pdfMenuRef.current?.contains(e.target as Node)) {
        setPdfMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [pdfMenuOpen]);

  useEffect(() => {
    setPdfMenuOpen(false);
  }, [innerTab]);

  const makeXlsx = async () => {
    const tabMeta = INNER_TABS.find((t) => t.id === innerTab) || INNER_TABS[0];
    setXlsxBusy(true);
    const blob = await downloadAnalyticsXlsx({
      report_type: tabMeta.pdfType,
      ...fp,
      metric: innerTab === "kullanim" ? topMetric : undefined,
      days: innerTab === "atil" ? idleDays || undefined : undefined,
    });
    setXlsxBusy(false);
    if (!blob) {
      setErrorMsg("Excel dosyası oluşturulamadı. Lütfen tekrar deneyin.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.download = `kaynak-analiz-${tabMeta.id}.xlsx`;
    a.href = url;
    a.click();
    URL.revokeObjectURL(url);
  };

  const publisherChartData = useMemo(() => {
    return publishers.slice(0, 10).map((p) => ({
      name: String(p.publisher_ad || "—").length > 14 ? `${String(p.publisher_ad).slice(0, 13)}…` : String(p.publisher_ad || "—"),
      Havuz: Number(p.student_count || 0),
      Ödev: Number(p.intensity || 0),
    }));
  }, [publishers]);

  const growthChartData = useMemo(() => {
    return growth.map((g) => ({
      ay: formatMonthTr(g.month).replace(/\s+\d{4}$/, ""),
      Eklenen: Number(g.added || 0),
      Kaldırılan: Number(g.removed || 0),
      Net: Number(g.net || 0),
    }));
  }, [growth]);

  const latestGrowth = growth.length > 0 ? growth[growth.length - 1] : null;

  const icerikRows = useMemo(() => {
    if (icerikScope === "hot") return hot;
    if (icerikScope === "with_students") return intervention;
    return incomplete;
  }, [icerikScope, incomplete, intervention, hot]);

  const allIdleSelected = idle.length > 0 && idle.every((r) => idleSelected.has(r.id));
  const toggleAllIdle = () => {
    if (allIdleSelected) {
      setIdleSelected(new Set());
    } else {
      setIdleSelected(new Set(idle.map((r) => r.id)));
    }
  };

  const makePdf = async (icerikOverride?: string) => {
    const tabMeta = INNER_TABS.find((t) => t.id === innerTab) || INNER_TABS[0];
    const icerik = icerikOverride !== undefined ? icerikOverride || undefined : fp.icerik;
    setPdfBusy(true);
    setPdfMenuOpen(false);
    const blob = await downloadAnalyticsPdf({
      report_type: tabMeta.pdfType,
      ...fp,
      icerik,
      metric: innerTab === "kullanim" ? topMetric : undefined,
      days: innerTab === "atil" ? idleDays || undefined : undefined,
    });
    setPdfBusy(false);
    if (!blob) {
      setErrorMsg("PDF oluşturulamadı. Lütfen tekrar deneyin.");
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const icerikSuffix = icerik ? `-${icerik}` : "";
    a.download = `kaynak-analiz-${tabMeta.id}${icerikSuffix}.pdf`;
    a.href = url;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadKullanimPdf = () => {
    if (!pdfIcerikTamam && !pdfIcerikEksik) return;
    if (pdfIcerikTamam && pdfIcerikEksik) {
      makePdf("");
      return;
    }
    makePdf(pdfIcerikTamam ? "tamam" : "eksik");
  };

  const kpi = [
    { label: "Toplam Kaynak", value: summary.total_books, tone: "", iconTone: "is-primary", icon: <BookOpen size={20} strokeWidth={2} aria-hidden /> },
    { label: "Kullanılan", value: summary.used_books, tone: "", iconTone: "is-sky", icon: <TrendingUp size={20} strokeWidth={2} aria-hidden /> },
    { label: "Havuz Ataması", hint: "Öğrenci-kitap havuz ataması", value: summary.student_assignments, tone: "", iconTone: "is-indigo", icon: <Layers size={20} strokeWidth={2} aria-hidden /> },
    { label: "Yayınevi", value: summary.publisher_count, tone: "", iconTone: "is-muted", icon: <Building2 size={20} strokeWidth={2} aria-hidden /> },
    { label: "İçeriği Tamam", value: summary.content_complete, tone: "is-good", iconTone: "is-good", icon: <CheckCircle2 size={20} strokeWidth={2} aria-hidden /> },
    { label: "İçeriği Eksik", value: summary.content_incomplete, tone: "is-warn", iconTone: "is-warn", icon: <AlertTriangle size={20} strokeWidth={2} aria-hidden /> },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {errorMsg && (
        <div className="ka-alert-error" role="alert">
          <span>{errorMsg}</span>
          <button
            type="button"
            aria-label="Hata mesajını kapat"
            style={{ border: 0, background: "none", color: "inherit", cursor: "pointer", fontWeight: 600 }}
            onClick={() => setErrorMsg(null)}
          >
            Kapat
          </button>
        </div>
      )}
      <div className="ka-toolbar-card">
        <div className="ka-search-wrap">
          <Search size={15} className="ka-search-icon" aria-hidden />
          <input
            className="ka-search-input"
            placeholder="Kitap, yayınevi veya ders ara…"
            value={searchQ}
            onChange={(e) => {
              const val = e.target.value;
              setSearchQ(val);
              if (!val.trim()) setSearchResult(null);
            }}
            onKeyDown={(e) => e.key === "Enter" && runSearch()}
          />
        </div>
        <button type="button" className="ka-pill-btn is-primary" onClick={runSearch}>
          Ara
        </button>
        <div style={{ minWidth: 165 }}>
          <AuraSelect
            size="sm"
            ariaLabel="Yayınevi filtresi"
            value={filters.publisher || ""}
            options={[
              { value: "", label: "Tüm yayınevleri" },
              { value: "empty", label: "Yayınevi boş" },
              ...pubOptions.map((p) => ({ value: String(p.id), label: p.ad })),
            ]}
            onChange={(val) => setFilters({ ...filters, publisher: val || undefined })}
          />
        </div>
        <div style={{ minWidth: 140 }}>
          <AuraSelect
            size="sm"
            ariaLabel="İçerik durumu filtresi"
            value={filters.icerik || ""}
            options={[
              { value: "", label: "İçerik: Tümü" },
              { value: "tamam", label: "Tamam" },
              { value: "eksik", label: "Eksik" },
            ]}
            onChange={(val) => setFilters({ ...filters, icerik: val || undefined })}
          />
        </div>
        <div style={{ minWidth: 150 }}>
          <AuraSelect
            size="sm"
            ariaLabel="Ders filtresi"
            value={filters.ders || ""}
            options={[
              { value: "", label: "Tüm dersler" },
              ...dersOptions.map((d) => ({ value: String(d.id), label: d.ad })),
            ]}
            onChange={(val) => setFilters({ ...filters, ders: val || undefined })}
          />
        </div>
        <div style={{ minWidth: 140 }}>
          <AuraSelect
            size="sm"
            ariaLabel="Sınıf seviyesi filtresi"
            value={filters.sinif_seviyesi || ""}
            options={[
              { value: "", label: "Tüm sınıflar" },
              ...sinifOptions.map((s) => ({ value: String(s.id), label: s.ad })),
            ]}
            onChange={(val) => setFilters({ ...filters, sinif_seviyesi: val || undefined })}
          />
        </div>
        <AppDatePicker
          size="small"
          style={{ width: 144 }}
          placeholder="Başlangıç"
          value={filters.date_from || undefined}
          onChange={(val) => setFilters({ ...filters, date_from: val || undefined })}
        />
        <AppDatePicker
          size="small"
          style={{ width: 144 }}
          placeholder="Bitiş"
          value={filters.date_to || undefined}
          onChange={(val) => setFilters({ ...filters, date_to: val || undefined })}
        />
        {(filters.ders || filters.sinif_seviyesi || filters.date_from || filters.date_to || filters.publisher || filters.icerik) && (
          <button
            type="button"
            className="ka-pill-btn is-danger-soft"
            onClick={() => setFilters({})}
          >
            <X size={13} aria-hidden />
            <span>Temizle</span>
          </button>
        )}
        <button type="button" className="ka-pill-btn" onClick={load} disabled={loading}>
          <RefreshCw size={14} aria-hidden />
          <span>Yenile</span>
        </button>
      </div>

      {searchResult && (
        <div className="ka-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong className="ka-section-title" style={{ margin: 0 }}>Arama Sonuçları</strong>
            <button
              type="button"
              className="ka-pill-btn is-sm"
              onClick={() => setSearchResult(null)}
            >
              Temizle
            </button>
          </div>
          {(searchResult.books || []).length === 0 && (searchResult.publishers || []).length === 0 ? (
            <div className="ka-muted" style={{ marginTop: 8, fontSize: 13 }}>Eşleşen kayıt bulunamadı.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 12, marginTop: 10 }}>
              <div>
                <div className="ka-muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Kitaplar</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {(searchResult.books || []).map((b: any) => (
                    <Link key={b.id} href={`/admin/odev/kaynaklar/${b.id}`} className="ka-link" style={{ fontSize: 13 }}>
                      {b.ad}
                    </Link>
                  ))}
                  {(searchResult.books || []).length === 0 && <span className="ka-muted" style={{ fontSize: 12 }}>—</span>}
                </div>
              </div>
              <div>
                <div className="ka-muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>Yayınevleri</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(searchResult.publishers || []).map((p: any) => (
                    <button
                      key={p.id}
                      type="button"
                      className="ka-pill-btn is-sm"
                      onClick={() => {
                        setFilters({ ...filters, publisher: String(p.id) });
                        setSearchResult(null);
                      }}
                    >
                      {p.ad}
                    </button>
                  ))}
                  {(searchResult.publishers || []).length === 0 && <span className="ka-muted" style={{ fontSize: 12 }}>—</span>}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="ka-subtabs-bar">
        <div className="ka-subtabs-scroll" role="tablist" aria-label="Analiz görünümleri">
          {INNER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={innerTab === t.id}
              className={`ka-subtab${innerTab === t.id ? " is-active" : ""}`}
              onClick={() => setInnerTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        <div
          ref={pdfMenuRef}
          style={{ position: "relative", display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}
        >
          <button
            type="button"
            className="ka-pill-btn"
            disabled={xlsxBusy}
            onClick={makeXlsx}
            title="Aktif sekmeyi Excel (.xlsx) olarak indir"
          >
            <FileSpreadsheet size={15} aria-hidden />
            <span>{xlsxBusy ? "Excel…" : "Excel İndir"}</span>
          </button>
          {innerTab === "kullanim" ? (
            <>
              <button
                type="button"
                className="ka-pill-btn is-primary"
                disabled={pdfBusy}
                onClick={() => setPdfMenuOpen((open) => !open)}
              >
                <FileDown size={15} aria-hidden />
                <span>{pdfBusy ? "PDF…" : "PDF İndir"}</span>
              </button>
              {pdfMenuOpen && (
                <div className="ka-popover">
                  <div className="ka-muted" style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
                    İçerik
                  </div>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={pdfIcerikTamam}
                      onChange={(e) => setPdfIcerikTamam(e.target.checked)}
                    />
                    Tamam
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={pdfIcerikEksik}
                      onChange={(e) => setPdfIcerikEksik(e.target.checked)}
                    />
                    Eksik
                  </label>
                  <button
                    type="button"
                    className="ka-pill-btn is-primary"
                    style={{ width: "100%" }}
                    disabled={pdfBusy || (!pdfIcerikTamam && !pdfIcerikEksik)}
                    onClick={downloadKullanimPdf}
                  >
                    İndir
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              className="ka-pill-btn is-primary"
              disabled={pdfBusy}
              onClick={() => makePdf()}
            >
              <FileDown size={15} aria-hidden />
              <span>{pdfBusy ? "PDF…" : "PDF İndir"}</span>
            </button>
          )}
        </div>
      </div>

      {loading && <div className="ka-muted" style={{ fontSize: 13 }}>Güncelleniyor…</div>}

      {innerTab === "ozet" && (
        <>
          <div className="ka-kpi-grid">
            {kpi.map((k) => (
              <div key={k.label} className="ka-kpi-card" title={k.hint}>
                <div className={`ka-kpi-icon ${k.iconTone}`}>{k.icon}</div>
                <div className="ka-kpi-body">
                  <div className="ka-kpi-label">{k.label}</div>
                  <div className={`ka-kpi-value ${k.tone}`.trim()}>
                    {(k.value ?? 0).toLocaleString("tr-TR")}
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="ka-card">
            <h3 className="ka-section-title">Aksiyon Gerekenler</h3>
            <div className="ka-action-grid">
              <button type="button" className="ka-action-tile" onClick={() => setInnerTab("icerik")}>
                <span className="ka-action-icon is-bad"><Flame size={18} aria-hidden /></span>
                <span>
                  <div className="ka-action-num">{actions.hot_incomplete ?? 0}</div>
                  <div className="ka-action-label">Çok kullanılan + eksik</div>
                </span>
                <ArrowRight size={15} className="ka-action-arrow" aria-hidden />
              </button>
              <button type="button" className="ka-action-tile" onClick={() => setInnerTab("icerik")}>
                <span className="ka-action-icon is-warn"><AlertTriangle size={18} aria-hidden /></span>
                <span>
                  <div className="ka-action-num">{actions.content_incomplete ?? 0}</div>
                  <div className="ka-action-label">İçerik tamamlanmamış</div>
                </span>
                <ArrowRight size={15} className="ka-action-arrow" aria-hidden />
              </button>
              <button type="button" className="ka-action-tile" onClick={() => setInnerTab("atil")}>
                <span className="ka-action-icon is-sky"><Archive size={18} aria-hidden /></span>
                <span>
                  <div className="ka-action-num">{actions.idle_books ?? 0}</div>
                  <div className="ka-action-label">Kullanılmayan kaynak</div>
                </span>
                <ArrowRight size={15} className="ka-action-arrow" aria-hidden />
              </button>
              <button
                type="button"
                className="ka-action-tile"
                onClick={() => onSwitchTab?.("eslestirme")}
                title="Yayınevi Eşleştirme sekmesine git"
              >
                <span className="ka-action-icon is-primary"><Link2 size={18} aria-hidden /></span>
                <span>
                  <div className="ka-action-num">{actions.unmatched_publisher ?? 0}</div>
                  <div className="ka-action-label">Yayınevi eşleşmemiş</div>
                </span>
                <ArrowRight size={15} className="ka-action-arrow" aria-hidden />
              </button>
            </div>
            <div className="ka-priority-strip">
              <strong style={{ color: "var(--ka-text)" }}>Öncelik:</strong>
              <span className="ka-badge is-bad">Kritik: {priority.kritik ?? 0}</span>
              <span className="ka-badge is-warn">Yüksek: {priority.yuksek ?? 0}</span>
              <span className="ka-badge is-primary">Orta: {priority.orta ?? 0}</span>
              <span className="ka-badge is-muted">Düşük: {priority.dusuk ?? 0}</span>
              <span style={{ marginLeft: "auto" }}>
                Kullanım oranı: <strong style={{ color: "var(--ka-text)" }}>%{usageRate.usage_rate_percent ?? 0}</strong>
              </span>
            </div>
          </div>
        </>
      )}

      {innerTab === "kullanim" && (
        <div className="ka-card">
          <div className="ka-note">
            <strong>Havuzdaki öğrenci:</strong> Kitabın kaç farklı öğrencinin kaynak havuzunda olduğu.
            {" · "}
            <strong>Ödev kullanımı:</strong> Kitabın ödev / çalışma programında kaç kez seçildiği.
          </div>
          <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
            <div className="ka-subtabs-scroll" style={{ padding: 4 }}>
              <button
                type="button"
                className={`ka-subtab${topMetric === "students" ? " is-active" : ""}`}
                onClick={() => setTopMetric("students")}
                title="Kaynak havuzunda en çok öğrencide bulunan kitaplar"
              >
                Havuzdaki öğrenciye göre
              </button>
              <button
                type="button"
                className={`ka-subtab${topMetric === "intensity" ? " is-active" : ""}`}
                onClick={() => setTopMetric("intensity")}
                title="Ödevlerde en sık kullanılan kitaplar"
              >
                Ödev kullanımına göre
              </button>
            </div>
            <span className="ka-badge is-muted" style={{ marginLeft: "auto" }}>
              {usageRows.length} kullanılan kitap
            </span>
          </div>
          <SortableTable
            key={topMetric}
            rows={usageRows}
            rowKey={(r) => r.id}
            emptyLabel={
              topMetric === "intensity"
                ? "Ödev / çalışma programında seçilmiş kitap yok"
                : "Henüz hiçbir öğrencinin havuzunda kitap yok"
            }
            columns={[
              { key: "ad", label: "Kitap", type: "text" },
              { key: "publisher_ad", label: "Yayınevi", type: "text", render: (r) => r.publisher_ad || "—" },
              { key: "ders_ad", label: "Ders", type: "text" },
              {
                key: "student_count",
                label: "Havuzdaki öğrenci",
                hint: "Kitabı kaynak havuzunda bulunan farklı öğrenci sayısı — tıklayınca liste açılır",
                type: "number",
                render: (r) => (
                  <button
                    type="button"
                    className="ka-link-btn"
                    onClick={() => openStudents(r.id, r.ad)}
                    title="Havuzdaki öğrencileri göster"
                  >
                    {r.student_count ?? 0}
                  </button>
                ),
              },
              {
                key: "intensity",
                label: "Ödev kullanımı",
                hint: "Ödev / çalışma programında bu kitabın seçilme sayısı",
                type: "number",
              },
              {
                key: "icerik_tamamlandi_mi",
                label: "İçerik",
                type: "text",
                render: (r) => (
                  <span className={`ka-badge ${r.icerik_tamamlandi_mi ? "is-good" : "is-warn"}`}>
                    {r.icerik_tamamlandi_mi ? "Tamam" : "Eksik"}
                  </span>
                ),
              },
            ]}
          />
          <div className="ka-section-head is-spaced">
            <h3 className="ka-section-title">Trend</h3>
            <p className="ka-section-sub">Aylık havuz atamaları ve ödev kullanım sayıları</p>
          </div>
          <SortableTable
            rows={trend}
            columns={[
              { key: "month", label: "Ay", type: "text", render: (r) => formatMonthTr(r.month) },
              {
                key: "assignments",
                label: "Havuza ekleme",
                hint: "O ay kaynak havuzuna yapılan atama sayısı",
                type: "number",
              },
              {
                key: "intensity",
                label: "Ödev kullanımı",
                hint: "O ay ödev / çalışma programında kitap seçilme sayısı",
                type: "number",
              },
            ]}
          />
        </div>
      )}

      {innerTab === "yayinevi" && (
        <div className="ka-stack">
          {publisherChartData.length > 0 && (
            <div className="ka-card">
              <div className="ka-section-head">
                <h3 className="ka-section-title">En Çok Kullanılan Yayınevleri (İlk 10)</h3>
                <p className="ka-section-sub">Havuz ataması ve ödev kullanımı karşılaştırması</p>
              </div>
              <div style={{ width: "100%", height: 250, minWidth: 0 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <BarChart data={publisherChartData} margin={{ top: 8, right: 12, left: -12, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      interval={0}
                      angle={-18}
                      textAnchor="end"
                      height={48}
                      tick={{ fontSize: 11, fill: "var(--ka-muted)" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis tick={{ fontSize: 11, fill: "var(--ka-muted)" }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        background: "var(--ka-card-strong)",
                        border: "1px solid var(--ka-border)",
                        borderRadius: 12,
                        fontSize: 12,
                        color: "var(--ka-text)",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Havuz" fill="#0262a7" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="Ödev" fill="#38bdf8" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
          <div className="ka-card">
            <div className="ka-note">
              Havuzdaki öğrenci = kaynak havuzundaki atamalar · Ödev kullanımı = ödevlerde seçilme sayısı · Pay = toplam havuz kullanımına oran
            </div>
            <SortableTable
            rows={publishers}
            rowKey={(r) => r.publisher_id ?? r.publisher_ad}
            columns={[
              { key: "publisher_ad", label: "Yayınevi", type: "text" },
              { key: "book_count", label: "Kitap", type: "number" },
              {
                key: "student_count",
                label: "Havuzdaki öğrenci",
                hint: "Bu yayınevinin kitaplarını havuzunda tutan öğrenci ataması sayısı",
                type: "number",
              },
              {
                key: "intensity",
                label: "Ödev kullanımı",
                hint: "Bu yayınevinin kitaplarının ödevlerde seçilme sayısı",
                type: "number",
              },
              {
                key: "share_percent",
                label: "Pay %",
                hint: "Toplam havuz kullanımına göre yüzde pay",
                type: "number",
                render: (r) => `%${Number(r.share_percent || 0).toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`,
              },
            ]}
          />
          </div>
        </div>
      )}

      {innerTab === "ders" && (
        <div className="ka-card">
          <SortableTable
            rows={byLesson}
            rowKey={(r) => r.ders_id}
            columns={[
              { key: "ders_ad", label: "Ders", type: "text" },
              { key: "book_count", label: "Kitap", type: "number" },
              { key: "used_books", label: "Kullanılan", type: "number" },
              { key: "content_complete", label: "Tamam", type: "number" },
              { key: "content_incomplete", label: "Eksik", type: "number" },
              { key: "student_assignments", label: "İlişki", type: "number" },
            ]}
          />
          <div className="ka-section-head is-spaced">
            <h3 className="ka-section-title">Öğrenci Başına Ortalama</h3>
          </div>
          <SortableTable
            rows={avgStudent}
            rowKey={(r) => r.ders_id}
            columns={[
              { key: "ders_ad", label: "Ders", type: "text" },
              { key: "student_count", label: "Öğrenci", type: "number" },
              { key: "avg_resources", label: "Ortalama", type: "number" },
            ]}
          />
          <div className="ka-section-head is-spaced">
            <h3 className="ka-section-title">Ders × Yayınevi</h3>
          </div>
          {matrix ? (
            <SortableTable
              rows={(matrix.rows || []).map((row: any) => {
                const flat: Record<string, any> = { ders_ad: row.ders_ad };
                for (const p of matrix.publishers || []) {
                  flat[`p_${p.id || 0}`] = row.values?.[String(p.id || 0)] ?? 0;
                }
                return flat;
              })}
              columns={[
                { key: "ders_ad", label: "Ders", type: "text" },
                ...(matrix.publishers || []).map((p: any) => ({
                  key: `p_${p.id || 0}`,
                  label: p.ad,
                  type: "number" as const,
                })),
              ]}
            />
          ) : (
            <div className="ka-muted">Veri yok</div>
          )}
        </div>
      )}

      {innerTab === "icerik" && (
        <div className="ka-card">
          <div style={{ display: "flex", gap: 10, marginBottom: 14, flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" }}>
            <div className="ka-subtabs-scroll" style={{ padding: 4 }} role="tablist" aria-label="İçerik filtreleri">
              <button
                type="button"
                role="tab"
                aria-selected={icerikScope === "all"}
                className={`ka-subtab${icerikScope === "all" ? " is-active" : ""}`}
                onClick={() => setIcerikScope("all")}
              >
                Tümü ({incomplete.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={icerikScope === "with_students"}
                className={`ka-subtab${icerikScope === "with_students" ? " is-active" : ""}`}
                onClick={() => setIcerikScope("with_students")}
              >
                Öğrencili ({intervention.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={icerikScope === "hot"}
                className={`ka-subtab${icerikScope === "hot" ? " is-active" : ""}`}
                onClick={() => setIcerikScope("hot")}
              >
                Kritik 5+ ({hot.length})
              </button>
            </div>
            <span className="ka-muted" style={{ fontSize: 12 }}>
              Kitap adına tıklayarak içerik düzenleme sayfasına gidebilirsiniz.
            </span>
          </div>
          <SortableTable
            rows={icerikRows}
            rowKey={(r) => r.id}
            emptyLabel="Bu filtrede içeriği eksik kaynak yok."
            columns={[
              {
                key: "ad",
                label: "Kitap",
                type: "text",
                render: (r) => (
                  <Link href={`/admin/odev/kaynaklar/${r.id}`} className="ka-link">
                    {r.ad}
                  </Link>
                ),
              },
              { key: "ders_ad", label: "Ders", type: "text" },
              { key: "publisher_ad", label: "Yayınevi", type: "text", render: (r) => r.publisher_ad || "—" },
              ...(icerikScope === "all"
                ? [
                    {
                      key: "unit_count",
                      label: "İçerik Durumu",
                      type: "number" as const,
                      render: (r: any) =>
                        Number(r.unit_count || 0) === 0 ? (
                          <span className="ka-badge is-bad">0 ünite</span>
                        ) : (
                          <span className="ka-badge is-warn">{r.unit_count} ünite · eksik</span>
                        ),
                    },
                  ]
                : []),
              {
                key: "student_count",
                label: "Öğrenci",
                hint: "Kitabı kaynak havuzunda bulunan öğrenci sayısı",
                type: "number",
              },
              {
                key: "intensity",
                label: "Ödev",
                hint: "Ödev / çalışma programında seçilme sayısı",
                type: "number",
              },
              { key: "priority", label: "Öncelik", type: "text", render: (r) => renderPriorityBadge(r.priority) },
            ]}
          />
        </div>
      )}

      {innerTab === "koc" && (
        <div className="ka-card">
          <div className="ka-note">
            Ortalama = koçun öğrencilerine düşen ortalama kaynak havuzu ataması (yarıştırmak için değil, düşük kullanımı görmek için).
          </div>
          <SortableTable
            rows={byCoach}
            rowKey={(r) => r.coach_id}
            columns={[
              { key: "coach_ad", label: "Koç", type: "text" },
              {
                key: "student_count",
                label: "Öğrenci",
                hint: "Koçun kaynak ataması olan öğrenci sayısı",
                type: "number",
              },
              {
                key: "resource_count",
                label: "Atama",
                hint: "Toplam aktif kaynak havuzu ataması",
                type: "number",
              },
              {
                key: "avg_resources",
                label: "Ortalama",
                hint: "Havuz ataması / öğrenci sayısı",
                type: "number",
              },
            ]}
          />
        </div>
      )}

      {innerTab === "ekleyenler" && (
        <div className="ka-stack">
          <div className="ka-kpi-grid">
            <div className="ka-kpi-card">
              <div className="ka-kpi-icon is-primary"><UserPlus size={20} aria-hidden /></div>
              <div className="ka-kpi-body">
                <div className="ka-kpi-label">Ekleyen Kişi</div>
                <div className="ka-kpi-value">{(creatorData?.summary.creator_count ?? 0).toLocaleString("tr-TR")}</div>
              </div>
            </div>
            <div className="ka-kpi-card">
              <div className="ka-kpi-icon is-sky"><BookOpen size={20} aria-hidden /></div>
              <div className="ka-kpi-body">
                <div className="ka-kpi-label">İzlenen Kitap</div>
                <div className="ka-kpi-value">{(creatorData?.summary.tracked_books ?? 0).toLocaleString("tr-TR")}</div>
              </div>
            </div>
            <div className="ka-kpi-card">
              <div className="ka-kpi-icon is-good"><Layers size={20} aria-hidden /></div>
              <div className="ka-kpi-body">
                <div className="ka-kpi-label">İzlenen Ünite</div>
                <div className="ka-kpi-value">{(creatorData?.summary.tracked_units ?? 0).toLocaleString("tr-TR")}</div>
              </div>
            </div>
          </div>

          <div className="ka-card">
            <div className="ka-section-head">
              <h3 className="ka-section-title">Kişi Bazlı Eklenen Kaynaklar</h3>
              <p className="ka-section-sub">
                Bu özellik devreye alınmadan önce eklenen kayıtlar “Bilinmiyor (eski kayıt)” olarak gösterilir.
                Bir kişiye tıklayarak alttaki listeyi filtreleyebilirsiniz.
              </p>
            </div>
            <SortableTable
              rows={creatorData?.creators || []}
              rowKey={(r) => (r.user_id === null ? "unknown" : r.user_id)}
              emptyLabel="Kayıt bulunamadı."
              columns={[
                {
                  key: "ad_soyad",
                  label: "Kişi",
                  type: "text",
                  render: (r) => {
                    const key = r.user_id === null ? "unknown" : String(r.user_id);
                    const active = creatorFilterUserId === key;
                    return (
                      <button
                        type="button"
                        className={r.is_unknown ? "ka-badge is-muted" : active ? "ka-badge is-primary" : "ka-link-btn"}
                        style={r.is_unknown ? { cursor: "pointer" } : undefined}
                        onClick={() => setCreatorFilterUserId((prev) => (prev === key ? "all" : key))}
                        title="Bu kişinin eklediği kitapları aşağıda göster"
                      >
                        {r.ad_soyad}
                      </button>
                    );
                  },
                },
                { key: "book_count", label: "Kitap", type: "number" },
                {
                  key: "complete_count",
                  label: "Tamam",
                  type: "number",
                  render: (r) =>
                    r.complete_count > 0 ? (
                      <span className="ka-badge is-good">{r.complete_count.toLocaleString("tr-TR")}</span>
                    ) : (
                      <span className="ka-muted">0</span>
                    ),
                },
                {
                  key: "incomplete_count",
                  label: "Eksik",
                  type: "number",
                  render: (r) =>
                    r.incomplete_count > 0 ? (
                      <span className="ka-badge is-warn">{r.incomplete_count.toLocaleString("tr-TR")}</span>
                    ) : (
                      <span className="ka-muted">0</span>
                    ),
                },
                { key: "unit_count", label: "Ünite", type: "number" },
                {
                  key: "last_added_at",
                  label: "Son Ekleme",
                  type: "text",
                  render: (r) =>
                    r.last_added_at
                      ? new Date(r.last_added_at).toLocaleString("tr-TR", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—",
                },
              ]}
            />
          </div>

          <div className="ka-card">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <div className="ka-section-head" style={{ marginBottom: 0 }}>
                <h3 className="ka-section-title">Son Eklenen Kitaplar</h3>
                <p className="ka-section-sub">Hangi kaynağı kim, ne zaman ekledi (en güncel 100 kayıt)</p>
              </div>
              {creatorFilterUserId !== "all" && (
                <button
                  type="button"
                  className="ka-pill-btn is-sm is-danger-soft"
                  onClick={() => setCreatorFilterUserId("all")}
                >
                  <X size={13} aria-hidden />
                  <span>Filtreyi kaldır</span>
                </button>
              )}
            </div>
            <SortableTable
              rows={(creatorData?.recent_books || []).filter((b) => {
                if (creatorFilterUserId === "all") return true;
                if (creatorFilterUserId === "unknown") return b.created_by_id === null;
                return String(b.created_by_id) === creatorFilterUserId;
              })}
              rowKey={(r) => r.id}
              emptyLabel="Bu filtrede kitap bulunamadı."
              columns={[
                {
                  key: "ad",
                  label: "Kitap",
                  type: "text",
                  render: (r) => (
                    <Link href={`/admin/odev/kaynaklar/${r.id}`} className="ka-link">
                      {r.ad}
                    </Link>
                  ),
                },
                { key: "ders_ad", label: "Ders", type: "text" },
                {
                  key: "created_by_ad",
                  label: "Ekleyen",
                  type: "text",
                  render: (r) =>
                    r.created_by_id === null ? (
                      <span className="ka-badge is-muted">Bilinmiyor (eski)</span>
                    ) : (
                      <span>{r.created_by_ad}</span>
                    ),
                },
                { key: "unit_count", label: "Ünite", type: "number" },
                {
                  key: "created_at",
                  label: "Eklenme Tarihi",
                  type: "text",
                  render: (r) =>
                    r.created_at
                      ? new Date(r.created_at).toLocaleString("tr-TR", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "—",
                },
              ]}
            />
          </div>
        </div>
      )}

      {innerTab === "atil" && (
        <div className="ka-card">
          <div style={{ display: "flex", gap: 8, marginBottom: 10, flexWrap: "wrap", alignItems: "center" }}>
            <div style={{ minWidth: 180 }}>
              <AuraSelect
                size="sm"
                ariaLabel="Atıl kaynak penceresi"
                value={idleDays}
                options={[
                  { value: "", label: "Hiç kullanılmayan" },
                  { value: "90", label: "Son 90 gün" },
                  { value: "180", label: "Son 180 gün" },
                ]}
                onChange={(val) => setIdleDays(val)}
              />
            </div>
            <button
              type="button"
              className="ka-pill-btn"
              disabled={idle.length === 0}
              onClick={toggleAllIdle}
            >
              {allIdleSelected ? "Seçimi kaldır" : "Tümünü seç"}
            </button>
            <button type="button" className="ka-pill-btn is-primary" disabled={!idleSelected.size} onClick={() => setArchiveConfirmOpen(true)}>
              <Archive size={14} aria-hidden />
              <span>Seçilenleri arşivle ({idleSelected.size})</span>
            </button>
          </div>
          <SortableTable
            rows={idle}
            rowKey={(r) => r.id}
            columns={[
              {
                key: "id",
                label: "",
                type: "number",
                render: (r) => (
                  <input
                    type="checkbox"
                    checked={idleSelected.has(r.id)}
                    onChange={() => {
                      setIdleSelected((prev) => {
                        const next = new Set(prev);
                        if (next.has(r.id)) next.delete(r.id);
                        else next.add(r.id);
                        return next;
                      });
                    }}
                  />
                ),
              },
              { key: "ad", label: "Kitap", type: "text" },
              { key: "ders_ad", label: "Ders", type: "text" },
              { key: "publisher_ad", label: "Yayınevi", type: "text", render: (r) => r.publisher_ad || "—" },
            ]}
          />
        </div>
      )}

      {innerTab === "degisim" && (
        <div className="ka-stack">
          {latestGrowth && (
            <div className="ka-kpi-grid">
              <div className="ka-kpi-card">
                <div className="ka-kpi-icon is-good"><TrendingUp size={20} aria-hidden /></div>
                <div className="ka-kpi-body">
                  <div className="ka-kpi-label">{formatMonthTr(latestGrowth.month)} · Eklenen</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className="ka-kpi-value">{Number(latestGrowth.added || 0).toLocaleString("tr-TR")}</span>
                    {renderGrowthBadge(latestGrowth.growth_percent)}
                  </div>
                </div>
              </div>
              <div className="ka-kpi-card">
                <div className="ka-kpi-icon is-warn"><Archive size={20} aria-hidden /></div>
                <div className="ka-kpi-body">
                  <div className="ka-kpi-label">{formatMonthTr(latestGrowth.month)} · Kaldırılan</div>
                  <span className="ka-kpi-value">{Number(latestGrowth.removed || 0).toLocaleString("tr-TR")}</span>
                </div>
              </div>
              <div className="ka-kpi-card">
                <div className="ka-kpi-icon is-primary"><ArrowUpDown size={20} aria-hidden /></div>
                <div className="ka-kpi-body">
                  <div className="ka-kpi-label">{formatMonthTr(latestGrowth.month)} · Net Değişim</div>
                  <div style={{ marginTop: 2 }}>{renderNetBadge(latestGrowth.net)}</div>
                </div>
              </div>
            </div>
          )}

          {growthChartData.length > 0 && (
            <div className="ka-card">
              <div className="ka-section-head">
                <h3 className="ka-section-title">Aylık Havuz Hareketi</h3>
                <p className="ka-section-sub">Eklenen ve kaldırılan kaynak atamalarının aylık trendi</p>
              </div>
              <div style={{ width: "100%", height: 230, minWidth: 0 }}>
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <AreaChart data={growthChartData} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}>
                    <defs>
                      <linearGradient id="kaAddGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0262a7" stopOpacity={0.32} />
                        <stop offset="95%" stopColor="#0262a7" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="kaRemGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.26} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                    <XAxis dataKey="ay" tick={{ fontSize: 11, fill: "var(--ka-muted)" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "var(--ka-muted)" }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        background: "var(--ka-card-strong)",
                        border: "1px solid var(--ka-border)",
                        borderRadius: 12,
                        fontSize: 12,
                        color: "var(--ka-text)",
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Area type="monotone" dataKey="Eklenen" stroke="#0262a7" strokeWidth={2.5} fill="url(#kaAddGrad)" isAnimationActive={false} />
                    <Area type="monotone" dataKey="Kaldırılan" stroke="#ef4444" strokeWidth={2} fill="url(#kaRemGrad)" isAnimationActive={false} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="ka-card">
            <div className="ka-section-head">
              <h3 className="ka-section-title">Havuz Büyüme</h3>
              <p className="ka-section-sub">
                Aylık eklenen, kaldırılan kaynak atamaları ve önceki aya göre büyüme yüzdesi.
              </p>
            </div>
            <SortableTable
              rows={growth}
              columns={[
                { key: "month", label: "Ay", type: "text", render: (r) => formatMonthTr(r.month) },
                { key: "added", label: "Eklenen", type: "number" },
                { key: "removed", label: "Kaldırılan", type: "number" },
                { key: "net", label: "Net", type: "number", render: (r) => renderNetBadge(r.net) },
                {
                  key: "growth_percent",
                  label: "Büyüme %",
                  type: "number",
                  render: (r) => renderGrowthBadge(r.growth_percent),
                },
              ]}
            />
          </div>
          <div className="ka-card">
            <div className="ka-section-head">
              <h3 className="ka-section-title">Havuza Giriş-Çıkış</h3>
              <p className="ka-section-sub">
                Kitabın öğrenci havuzuna kaç kez eklendiği ve kaç kez çıkarıldığı. Net = eklenme − kaldırma.
              </p>
            </div>
            <SortableTable
              rows={churn}
              rowKey={(r) => r.id}
              columns={[
                { key: "ad", label: "Kitap", type: "text" },
                { key: "added", label: "Eklenme", type: "number" },
                { key: "removed", label: "Kaldırılma", type: "number" },
                { key: "net", label: "Net", type: "number", render: (r) => renderNetBadge(r.net) },
              ]}
            />
          </div>
        </div>
      )}

      {studentDrawer && (
        <>
          <div className="kk-drawer-backdrop" onClick={() => setStudentDrawer(null)} />
          <div className="kk-drawer" role="dialog" aria-modal="true" aria-label="Havuzdaki öğrenciler">
            <div className="kk-drawer-header">
              <div>
                <h3 style={{ margin: 0 }}>Havuzdaki öğrenciler</h3>
                <div className="ka-muted" style={{ marginTop: 4, fontSize: 13, fontWeight: 500 }}>
                  {studentDrawer.ad}
                </div>
              </div>
              <button
                type="button"
                className="kk-btn kk-btn-on-light"
                aria-label="Kapat"
                onClick={() => setStudentDrawer(null)}
              >
                ×
              </button>
            </div>
            <div className="kk-drawer-body">
              {studentDrawerLoading ? (
                <div className="ka-muted">Yükleniyor…</div>
              ) : (
                <>
                  <div className="ka-note" style={{ marginBottom: 14 }}>
                    Bu kitap <strong>{studentDrawer.students.length}</strong> öğrencinin
                    kaynak havuzunda
                    {studentDrawer.students.length >= 200 ? " (ilk 200 gösteriliyor)" : ""}.
                  </div>
                  <SortableTable
                    rows={studentDrawer.students}
                    rowKey={(s) => s.assignment_id}
                    emptyLabel="Bu kitap henüz hiçbir öğrencinin havuzunda değil"
                    columns={[
                      {
                        key: "ad",
                        label: "Öğrenci",
                        type: "text",
                        render: (s) => (
                          <Link
                            href={`/admin/odev/kaynak-havuzu/${s.student_id}`}
                            className="ka-link"
                          >
                            {`${s.ad || ""} ${s.soyad || ""}`.trim() || "—"}
                          </Link>
                        ),
                      },
                      {
                        key: "assigned_at",
                        label: "Havuza eklenme",
                        type: "text",
                        render: (s) => formatAssignedAt(s.assigned_at),
                      },
                    ]}
                  />
                </>
              )}
            </div>
            <div className="kk-drawer-footer">
              <button type="button" className="kk-btn kk-btn-on-light" onClick={() => setStudentDrawer(null)}>
                Kapat
              </button>
            </div>
          </div>
        </>
      )}

      <ConfirmDialog
        open={archiveConfirmOpen}
        title="Kitapları Arşivle"
        message={`Seçili ${idleSelected.size} kitabı arşivlemek istediğinize emin misiniz?`}
        confirmLabel="Arşivle"
        danger
        busy={archiving}
        onCancel={() => setArchiveConfirmOpen(false)}
        onConfirm={() => void executeArchiveIdle()}
      />
    </div>
  );
}
