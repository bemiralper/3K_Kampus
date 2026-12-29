"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ParentExamReportStudio from "@/components/coach/student360/ParentExamReportStudio";
import {
  buildSectionTree,
  dateLabel,
  examRank,
  examTypeGroup,
  examTypeLabel,
  fixedLabel,
  relevantSections,
  sectionKey,
  signedLabel,
  type SectionNode,
} from "@/components/coach/student360/examAnalyticsModel";
import StudentDetailModal from "@/components/olcme/analysis/StudentDetailModal";
import { puanAyarlariApi, studentExamApi } from "@/components/olcme/api";
import AuraSelect from "../AuraSelect";
import type {
  DevelopmentResponse,
  StudentAnalysis,
  StudentExamResponse,
  StudentExamResult,
  StudentExamSectionDetail,
} from "@/components/olcme/types";
import s from "./SinavTab.module.css";

/* API yüzdeliği üstten sayar: 100 en iyi sıradır. Koçun okuduğu "ilk %" bunun tersidir. */
const GROUP_TITLE: Record<string, string> = {
  TYT: "TYT",
  TYT_11: "11. sınıf TYT",
  AYT: "AYT",
  AYT_11: "11. sınıf AYT",
  LGS: "LGS",
  LGS_7: "7. sınıf LGS",
};

const ALAN_LABEL: Record<string, string> = {
  SAYISAL: "Sayısal",
  ESIT_AGIRLIK: "Eşit ağırlık",
  SOZEL: "Sözel",
  SAY: "Sayısal",
  EA: "Eşit ağırlık",
  SOZ: "Sözel",
};

const SECTION_SHORT: Record<string, string> = {
  turkce: "Tür",
  edebiyat: "Edeb.",
  sosyal: "Sos",
  temelmatematik: "Mat",
  matematik: "Mat",
  geometri: "Geo",
  fen: "Fen",
  fizik: "Fiz",
  kimya: "Kim",
  biyoloji: "Biy",
  tarih: "Tar",
  tarih1: "Tar-1",
  tarih2: "Tar-2",
  cografya: "Coğ",
  cografya1: "Coğ-1",
  cografya2: "Coğ-2",
  felsefe: "Fel",
  felsefegrubu: "Fel",
  felsefesecmeli: "Fel",
  dkab: "Din",
  inkilap: "İnk",
  ingilizce: "İng",
};

const SERIES_COLORS = ["#0262a7", "#0f766e", "#b45309", "#0284c7", "#e11d48", "#0e7490", "#4d7c0f", "#be185d"];

const KIND_LABEL: Record<string, string> = {
  current: "Son sınav",
  recurring: "Tekrarlayan",
  recheck: "Kontrol",
  academic: "Akademik",
  critical: "Kritik",
  high: "Öncelikli",
  medium: "Orta",
  low: "İzle",
};

type Tone = "best" | "good" | "mid" | "low";
type View = "liste" | "gelisim";

type ExamGroup = {
  id: string;
  title: string;
  items: StudentExamResult[];
  latest: StudentExamResult;
  mixed: boolean;
};

type ExamDelta = {
  net: number;
  puan: number | null;
  prev: StudentExamResult;
};

type FocusRow = {
  key: string;
  tone: string;
  kind: string;
  title: string;
  detail: string;
  meta: string;
};

type ChartPoint = {
  label: string;
  fullName: string;
  net: number;
  puan: number | null;
  [series: string]: string | number | null;
};

function isAbort(err: unknown) {
  return typeof err === "object" && err !== null && "name" in err && (err as { name: string }).name === "AbortError";
}

function byNewest(a: StudentExamResult, b: StudentExamResult) {
  const cmp = (b.exam_date || "").localeCompare(a.exam_date || "");
  return cmp || b.exam_id - a.exam_id;
}

function chronological(items: StudentExamResult[]) {
  return [...items].sort((a, b) => (a.exam_date || "").localeCompare(b.exam_date || "") || a.exam_id - b.exam_id);
}

function groupTitle(id: string, items: StudentExamResult[]) {
  if (GROUP_TITLE[id]) return GROUP_TITLE[id];
  const types = new Set(items.map(exam => exam.exam_type));
  return types.size === 1 ? examTypeLabel(items[0].exam_type) : "Diğer";
}

function buildGroups(exams: StudentExamResult[]): ExamGroup[] {
  const buckets = new Map<string, StudentExamResult[]>();
  exams.forEach(exam => {
    const id = examTypeGroup(exam.exam_type);
    const list = buckets.get(id);
    if (list) list.push(exam);
    else buckets.set(id, [exam]);
  });
  return [...buckets.entries()]
    .map(([id, items]) => {
      const ordered = [...items].sort(byNewest);
      return {
        id,
        title: groupTitle(id, ordered),
        items: ordered,
        latest: ordered[0],
        mixed: new Set(ordered.map(exam => exam.exam_type)).size > 1,
      };
    })
    .sort((a, b) => byNewest(a.latest, b.latest));
}

function scoreOf(exam: StudentExamResult): number | null {
  const puan = examRank(exam).puan;
  if (typeof puan !== "number" || !Number.isFinite(puan) || puan <= 0) return null;
  return puan;
}

function average(values: number[]) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function deltaMap(items: StudentExamResult[]) {
  const ordered = chronological(items);
  const map = new Map<number, ExamDelta>();
  for (let index = 1; index < ordered.length; index += 1) {
    const prev = ordered[index - 1];
    const current = ordered[index];
    const prevScore = scoreOf(prev);
    const currentScore = scoreOf(current);
    map.set(current.exam_id, {
      net: current.total_net - prev.total_net,
      puan: prevScore != null && currentScore != null ? currentScore - prevScore : null,
      prev,
    });
  }
  return map;
}

function ilkOf(exam: StudentExamResult): { text: string; tone: Tone } | null {
  const { rank, pct } = examRank(exam);
  if (rank === 1) return { text: "ilk sıra", tone: "best" };
  if (typeof pct !== "number" || !Number.isFinite(pct)) return null;
  const ilk = Math.min(100, Math.max(0, 100 - pct));
  const tone: Tone = ilk <= 5 ? "best" : ilk <= 15 ? "good" : ilk <= 40 ? "mid" : "low";
  const text = ilk > 0 && ilk < 0.05
    ? "ilk %0,1"
    : `ilk %${ilk.toLocaleString("tr-TR", {
        maximumFractionDigits: 1,
        minimumFractionDigits: ilk < 10 ? 1 : 0,
      })}`;
  return { text, tone };
}

function trRank(exam: StudentExamResult) {
  const rank = examRank(exam).rank;
  if (rank == null || rank <= 0) return null;
  return rank.toLocaleString("tr-TR");
}

function shortSection(name: string) {
  const known = SECTION_SHORT[sectionKey(name)];
  if (known) return known;
  const head = name.split(/[-(/]/)[0].trim();
  return head.length <= 12 ? head : `${head.slice(0, 11)}…`;
}

function chipSections(exam: StudentExamResult) {
  const relevant = relevantSections(exam);
  if (relevant.length) return relevant;
  return (exam.section_details || []).filter(section => !section.is_sub_section && section.alana_dahil !== false);
}

function sectionRows(exam: StudentExamResult): SectionNode[] {
  const tree = buildSectionTree(exam);
  if (tree.length) return tree;
  return (exam.section_details || [])
    .filter(section => !section.is_sub_section)
    .map(section => ({ ...section, children: [] }));
}

function chipNet(value: number) {
  return value.toLocaleString("tr-TR", { maximumFractionDigits: 1 });
}

function rateClass(net: number, questions: number) {
  if (questions <= 0) return s.chipFlat;
  const rate = net / questions;
  if (rate >= 0.7) return s.chipGood;
  if (rate >= 0.4) return s.chipMid;
  return s.chipLow;
}

function netClass(net: number, questions: number) {
  if (questions <= 0) return "";
  const rate = net / questions;
  if (rate >= 0.7) return s.netGood;
  if (rate >= 0.4) return s.netMid;
  return s.netLow;
}

function alanLabel(exam: StudentExamResult) {
  return ALAN_LABEL[exam.alan_puan_turu || ""] || ALAN_LABEL[exam.alan || ""] || "";
}

function toKarneStudent(exam: StudentExamResult, studentId: number, studentName: string): StudentAnalysis {
  const ranked = examRank(exam);
  return {
    answer_id: exam.answer_id || 0,
    student_id: studentId,
    student_name: studentName,
    raw_student_id: "",
    sinif: "",
    toplam_net: exam.total_net,
    total_correct: exam.total_correct,
    total_wrong: exam.total_wrong,
    total_empty: exam.total_empty,
    puan: ranked.puan ?? 0,
    ham_puan: exam.ham_puan ?? 0,
    puan_turleri: exam.puan_turleri ?? null,
    tahmini_siralama: ranked.rank ?? null,
    yuzdelik_dilim: ranked.pct ?? null,
    kurum_ici_yuzdelik: 0,
    kurum_ici_sira: exam.kurum_ici_sira,
    toplam_ogrenci: exam.toplam_ogrenci,
    section_details: [],
    strong_areas: [],
    weak_areas: [],
  };
}

function focusRows(dev: DevelopmentResponse, limit: number): FocusRow[] {
  const agenda = dev.agenda?.items ?? [];
  if (agenda.length) {
    return agenda.slice(0, limit).map(item => {
      const parts = [`${item.wrong} yanlış`, `${item.empty} boş`];
      if (item.gain != null && item.gain > 0) {
        parts.push(`kazanılacak ~${item.gain.toLocaleString("tr-TR", { maximumFractionDigits: 1 })} net`);
      }
      return {
        key: item.key,
        tone: item.kind,
        kind: KIND_LABEL[item.kind] || item.kind,
        title: [item.subject, item.topic || item.name].filter(Boolean).join(" · "),
        detail: item.reason,
        meta: parts.join(" · "),
      };
    });
  }
  return [...(dev.priorities ?? [])]
    .sort((a, b) => b.priority_score - a.priority_score)
    .slice(0, limit)
    .map(item => ({
      key: `${item.subject}-${item.topic}-${item.outcome}`,
      tone: item.priority_level,
      kind: KIND_LABEL[item.priority_level] || item.priority_level,
      title: [item.subject, item.topic || item.outcome].filter(Boolean).join(" · "),
      detail: item.narrative,
      meta: item.question_count ? `${item.correct ?? 0}/${item.question_count} doğru` : "",
    }));
}

function axisLabels(exams: StudentExamResult[]) {
  const bases = exams.map(exam => dateLabel(exam.exam_date, true));
  const duplicated = new Set(bases.filter((base, index) => bases.indexOf(base) !== index));
  return exams.map((exam, index) => {
    const base = bases[index];
    if (!duplicated.has(base)) return base;
    const name = exam.exam_name.length > 18 ? `${exam.exam_name.slice(0, 16)}…` : exam.exam_name;
    return `${base} · ${name}`;
  });
}

function subjectSeries(items: StudentExamResult[]) {
  const ordered = chronological(items);
  const labels = axisLabels(ordered);
  const series: { dataKey: string; name: string }[] = [];
  const seen = new Set<string>();
  const points: ChartPoint[] = ordered.map((exam, index) => {
    const point: ChartPoint = {
      label: labels[index],
      fullName: exam.exam_name,
      net: exam.total_net,
      puan: scoreOf(exam),
    };
    chipSections(exam).forEach(section => {
      const dataKey = `s_${sectionKey(section.section_name)}`;
      point[dataKey] = section.net;
      if (!seen.has(dataKey)) {
        seen.add(dataKey);
        series.push({ dataKey, name: shortSection(section.section_name) });
      }
    });
    return point;
  });
  return { series, points };
}

function netCeiling(items: StudentExamResult[]) {
  const peak = items.reduce((max, exam) => {
    const questions = chipSections(exam).reduce((sum, section) => sum + (section.question_count || 0), 0);
    return Math.max(max, questions, exam.total_net);
  }, 0);
  return peak > 0 ? Math.ceil(peak / 10) * 10 : undefined;
}

function Delta({ value, digits = 2 }: { value: number | null; digits?: number }) {
  if (value == null || !Number.isFinite(value)) return null;
  const tone = value > 0.004 ? s.up : value < -0.004 ? s.down : s.flat;
  return <span className={`${s.delta} ${tone}`}>{signedLabel(value, digits)}</span>;
}

function ChartTip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ color?: string; name?: string; value?: number | string | null; payload?: ChartPoint }>;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload;
  return (
    <div className={s.tip}>
      <div className={s.tipTitle}>{point?.fullName}</div>
      {point?.label && <div className={s.tipDate}>{point.label}</div>}
      {payload.map(item => (
        typeof item.value === "number" ? (
          <div key={item.name} className={s.tipRow}>
            <i style={{ background: item.color }} />
            <span>{item.name}</span>
            <b>{fixedLabel(item.value)}</b>
          </div>
        ) : null
      ))}
    </div>
  );
}

const ILK_CLASS: Record<Tone, string> = {
  best: s.ilkBest,
  good: s.ilkGood,
  mid: s.ilkMid,
  low: s.ilkLow,
};

const KIND_CLASS: Record<string, string> = {
  current: s.kind_current,
  recurring: s.kind_recurring,
  recheck: s.kind_recheck,
  academic: s.kind_academic,
  critical: s.kind_critical,
  high: s.kind_high,
  medium: s.kind_medium,
  low: s.kind_low,
};

export default function SinavTab({ ogrenciId }: { ogrenciId: number }) {
  const [data, setData] = useState<StudentExamResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [years, setYears] = useState<number[]>([]);
  const [rankingYear, setRankingYear] = useState<number | null>(null);
  const [yearReady, setYearReady] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [view, setView] = useState<View>("liste");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [karneExam, setKarneExam] = useState<StudentExamResult | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [dev, setDev] = useState<DevelopmentResponse | null>(null);
  const [devLoading, setDevLoading] = useState(false);
  const [devError, setDevError] = useState<string | null>(null);
  const [devReload, setDevReload] = useState(0);
  const hasResults = useRef(false);
  const [seenStudent, setSeenStudent] = useState(ogrenciId);
  if (seenStudent !== ogrenciId) {
    setSeenStudent(ogrenciId);
    hasResults.current = false;
    setData(null);
    setLoading(true);
    setRefreshing(false);
    setError(null);
    setKarneExam(null);
    setReportOpen(false);
    setExpanded(null);
    setDev(null);
  }

  useEffect(() => {
    let live = true;
    puanAyarlariApi
      .get()
      .then(settings => {
        if (!live) return;
        setYears(settings.managed_years);
        setRankingYear(settings.default_puan_yili);
      })
      .catch(() => {
        if (live) setRankingYear(null);
      })
      .finally(() => {
        if (live) setYearReady(true);
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!yearReady) return;
    const controller = new AbortController();
    let live = true;
    setError(null);
    if (hasResults.current) setRefreshing(true);
    else setLoading(true);
    studentExamApi
      .results(ogrenciId, undefined, rankingYear ?? undefined, controller.signal)
      .then(result => {
        if (!live) return;
        hasResults.current = true;
        setData(result);
      })
      .catch(err => {
        if (!live || isAbort(err)) return;
        setError(err instanceof Error ? err.message : "Sınav verileri yüklenemedi.");
      })
      .finally(() => {
        if (!live) return;
        setLoading(false);
        setRefreshing(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [ogrenciId, rankingYear, yearReady, reload]);

  const exams = data?.exams ?? [];
  const groups = useMemo(() => buildGroups(exams), [exams]);
  const active = groups.find(group => group.id === groupId) ?? groups[0] ?? null;

  useEffect(() => {
    setExpanded(null);
  }, [active?.id, ogrenciId]);

  useEffect(() => {
    if (!active) {
      setDev(null);
      return;
    }
    const controller = new AbortController();
    let live = true;
    setDev(null);
    setDevError(null);
    setDevLoading(true);
    studentExamApi
      .development(ogrenciId, { examType: active.id, window: "5" }, controller.signal)
      .then(result => {
        if (live) setDev(result);
      })
      .catch(err => {
        if (!live || isAbort(err)) return;
        setDevError("Konu analizi yüklenemedi.");
      })
      .finally(() => {
        if (live) setDevLoading(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [ogrenciId, active?.id, devReload]);

  const yearOptions = rankingYear != null && !years.includes(rankingYear) ? [rankingYear, ...years] : years;
  const deltas = useMemo(() => (active ? deltaMap(active.items) : new Map<number, ExamDelta>()), [active]);
  const scores = active ? active.items.map(scoreOf).filter((value): value is number => value != null) : [];
  const latest = active?.latest ?? null;
  const latestDelta = latest ? deltas.get(latest.exam_id) ?? null : null;
  const latestScore = latest ? scoreOf(latest) : null;
  const latestIlk = latest ? ilkOf(latest) : null;
  const alan = latest ? alanLabel(latest) : "";

  const openKarne = (exam: StudentExamResult) => {
    if (!exam.answer_id) return;
    setKarneExam(exam);
  };

  if (loading && !data) {
    return (
      <div className="tab-panel">
        <div className={s.loading} role="status">
          <span className={s.spin} />
          Sınav verileri yükleniyor
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="tab-panel">
        <div className={s.empty}>
          <h3 className={s.emptyTitle}>Sınav verileri alınamadı</h3>
          <p>{error}</p>
          <button type="button" className={s.reportBtn} onClick={() => setReload(count => count + 1)}>
            Tekrar dene
          </button>
        </div>
      </div>
    );
  }

  if (!active || !latest) {
    return (
      <div className="tab-panel">
        <div className={s.empty}>
          <h3 className={s.emptyTitle}>Sınav kaydı yok</h3>
          <p>Seçili eğitim yılında tamamlanmış sınav sonucu bulunmuyor.</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`tab-panel ${s.wrapper}`}>
      <header className={s.head}>
        <div>
          <h3 className={s.title}>Sınavlar</h3>
          <p className={s.sub}>
            {active.title}
            {alan ? ` · ${alan}` : ""}
            {` · ${active.items.length} sınav`}
            {refreshing ? " · puanlar güncelleniyor" : ""}
          </p>
        </div>
        <div className={s.actions}>
          {yearOptions.length > 0 && (
            <div className={s.year}>
              <span>Puan yılı</span>
              <AuraSelect
                ariaLabel="Puan referans yılı"
                value={String(rankingYear ?? yearOptions[0])}
                options={yearOptions.map(year => ({ value: String(year), label: String(year) }))}
                onChange={val => setRankingYear(Number(val))}
              />
            </div>
          )}
          <button type="button" className={s.reportBtn} onClick={() => setReportOpen(true)}>
            Veli raporu
          </button>
        </div>
      </header>

      {error && (
        <div className={s.banner} role="alert">
          <span>{error}</span>
          <button type="button" className={s.bannerBtn} onClick={() => setReload(count => count + 1)}>
            Tekrar dene
          </button>
        </div>
      )}

      <div className={s.toolbar}>
        <div className={s.pills} role="tablist" aria-label="Sınav türü">
          {groups.map(group => (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={group.id === active.id}
              className={`${s.pill} ${group.id === active.id ? s.pillOn : ""}`}
              onClick={() => setGroupId(group.id)}
            >
              {group.title}
              <span className={s.count}>{group.items.length}</span>
            </button>
          ))}
        </div>
        <div className={s.views} role="tablist" aria-label="Sınav görünümü">
          <button
            type="button"
            role="tab"
            aria-selected={view === "liste"}
            className={`${s.view} ${view === "liste" ? s.viewOn : ""}`}
            onClick={() => setView("liste")}
          >
            Sonuçlar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "gelisim"}
            className={`${s.view} ${view === "gelisim" ? s.viewOn : ""}`}
            onClick={() => setView("gelisim")}
          >
            Gelişim
          </button>
        </div>
      </div>

      <section className={s.metrics} aria-label={`${active.title} özeti`}>
        <article className={s.metric}>
          <div className={s.metricLabel}>Son net</div>
          <div className={s.metricValue}>
            {fixedLabel(latest.total_net)}
            <Delta value={latestDelta?.net ?? null} />
          </div>
          <div className={s.metricHint}>{dateLabel(latest.exam_date, true)}</div>
        </article>
        <article className={s.metric}>
          <div className={s.metricLabel}>Son puan</div>
          <div className={s.metricValue}>
            {fixedLabel(latestScore)}
            <Delta value={latestDelta?.puan ?? null} />
          </div>
          <div className={s.metricHint}>{trRank(latest) ? `TR ${trRank(latest)}` : "Türkiye sırası yok"}</div>
        </article>
        <article className={s.metric}>
          <div className={s.metricLabel}>Ort. net</div>
          <div className={s.metricValue}>{fixedLabel(average(active.items.map(exam => exam.total_net)))}</div>
          <div className={s.metricHint}>{active.title} ortalaması</div>
        </article>
        <article className={s.metric}>
          <div className={s.metricLabel}>Kurum sırası</div>
          <div className={s.metricValue}>
            {latest.kurum_ici_sira > 0 ? `${latest.kurum_ici_sira}/${latest.toplam_ogrenci}` : "—"}
          </div>
          <div className={s.metricHint}>Son sınav</div>
        </article>
        <article className={s.metric}>
          <div className={s.metricLabel}>İlk %</div>
          <div className={s.metricValue}>
            {latestIlk ? <span className={ILK_CLASS[latestIlk.tone]}>{latestIlk.text}</span> : "—"}
          </div>
          <div className={s.metricHint}>Küçük değer daha iyi</div>
        </article>
        <p className={s.compare}>
          {latestDelta
            ? <>
                Değişim, <strong>{latestDelta.prev.exam_name}</strong> ({dateLabel(latestDelta.prev.exam_date, true)}) ile{" "}
                <strong>{latest.exam_name}</strong> ({dateLabel(latest.exam_date, true)}) arasında.
              </>
            : "Bu türde karşılaştırılacak ikinci sınav yok."}
        </p>
      </section>

      {view === "liste" ? (
        <>
          <ExamTable
            items={active.items}
            deltas={deltas}
            showType={active.mixed}
            expanded={expanded}
            onToggle={examId => setExpanded(current => (current === examId ? null : examId))}
            onKarne={openKarne}
          />
          <FocusPanel
            dev={dev}
            loading={devLoading}
            error={devError}
            limit={3}
            title={active.title}
            showEmpty={false}
            onRetry={() => setDevReload(count => count + 1)}
          />
        </>
      ) : (
        <Gelisim
          group={active}
          dev={dev}
          loading={devLoading}
          error={devError}
          onRetry={() => setDevReload(count => count + 1)}
        />
      )}

      {karneExam?.answer_id && data && (
        <StudentDetailModal
          student={toKarneStudent(karneExam, ogrenciId, data.student_name)}
          examId={karneExam.exam_id}
          examType={karneExam.exam_type}
          rankingYear={rankingYear ?? undefined}
          onClose={() => setKarneExam(null)}
        />
      )}

      {reportOpen && (
        <ParentExamReportStudio
          studentId={ogrenciId}
          studentName={data?.student_name}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}

function ExamTable({
  items,
  deltas,
  showType,
  expanded,
  onToggle,
  onKarne,
}: {
  items: StudentExamResult[];
  deltas: Map<number, ExamDelta>;
  showType: boolean;
  expanded: number | null;
  onToggle: (examId: number) => void;
  onKarne: (exam: StudentExamResult) => void;
}) {
  return (
    <>
      {/* Masaüstü (>= 900px): Geniş Aura cam tablo */}
      <div className={`${s.tableCard} ${s.desktopOnly}`}>
        <div className={s.tableScroll}>
          <table className={s.table} data-no-cards="1">
            <thead>
              <tr>
                <th style={{ width: 36 }}><span className="sr-only">Detay</span></th>
                <th>Sınav</th>
                <th className={s.num}>Net</th>
                <th className={s.num}>Puan</th>
                <th>Ders netleri</th>
                <th className={s.num}>Kurum sırası</th>
                <th className={s.num}>İlk %</th>
                <th><span className="sr-only">İşlem</span></th>
              </tr>
            </thead>
            <tbody>
              {items.map(exam => {
                const open = expanded === exam.exam_id;
                const sections = sectionRows(exam);
                const delta = deltas.get(exam.exam_id);
                const chips = chipSections(exam);
                const prevChips = delta ? new Map(chipSections(delta.prev).map(section => [sectionKey(section.section_name), section.net])) : null;
                const score = scoreOf(exam);
                const ilk = ilkOf(exam);
                const rank = trRank(exam);
                return (
                  <ExamBlock
                    key={exam.exam_id}
                    exam={exam}
                    open={open}
                    sections={sections}
                    delta={delta}
                    chips={chips}
                    prevChips={prevChips}
                    score={score}
                    ilk={ilk}
                    rank={rank}
                    showType={showType}
                    onToggle={() => onToggle(exam.exam_id)}
                    onKarne={() => onKarne(exam)}
                  />
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Mobil / Tablet Dikey (< 900px): Kompakt Aura sınav kartı + yatay D/Y/B/Net tablosu */}
      <div className={s.mobileList}>
        {items.map(exam => {
          const open = expanded === exam.exam_id;
          const sections = sectionRows(exam);
          const delta = deltas.get(exam.exam_id);
          const chips = chipSections(exam);
          const score = scoreOf(exam);
          const ilk = ilkOf(exam);
          const rank = trRank(exam);
          const canOpen = sections.length > 0;
          return (
            <article key={exam.exam_id} className={s.mCard}>
              <div className={s.mHead}>
                <div className={s.mHeadCopy}>
                  <div className={s.examName}>{exam.exam_name}</div>
                  <div className={s.examDate}>
                    {dateLabel(exam.exam_date, true)}
                    {showType ? ` · ${exam.exam_type_display || examTypeLabel(exam.exam_type)}` : ""}
                  </div>
                </div>
                {exam.answer_id ? (
                  <button type="button" className={s.karneBtn} onClick={() => onKarne(exam)}>
                    Karne
                  </button>
                ) : null}
              </div>

              <div className={s.mStats}>
                <div className={s.mStat}>
                  <span className={s.mStatLabel}>Net</span>
                  <span className={s.mStatVal}>{fixedLabel(exam.total_net)}</span>
                  <Delta value={delta?.net ?? null} />
                </div>
                <div className={s.mStat}>
                  <span className={s.mStatLabel}>Puan</span>
                  <span className={s.mStatVal}>{fixedLabel(score)}</span>
                  {rank && <span className={s.mStatSub}>TR {rank}</span>}
                </div>
                <div className={s.mStat}>
                  <span className={s.mStatLabel}>Kurum</span>
                  <span className={s.mStatVal}>
                    {exam.kurum_ici_sira > 0 ? `${exam.kurum_ici_sira}/${exam.toplam_ogrenci}` : "—"}
                  </span>
                </div>
                <div className={s.mStat}>
                  <span className={s.mStatLabel}>İlk %</span>
                  <span className={`${s.mStatVal} ${ilk ? ILK_CLASS[ilk.tone] : ""}`}>
                    {ilk ? ilk.text.replace(/^ilk\s+/i, "") : "—"}
                  </span>
                </div>
              </div>

              {chips.length > 0 && (
                <div className={s.mChips}>
                  {chips.map(section => (
                    <span
                      key={section.section_id}
                      className={`${s.chip} ${rateClass(section.net, section.question_count)}`}
                    >
                      <span className={s.chipName}>{shortSection(section.section_name)}</span>
                      <span className={s.chipNet}>{chipNet(section.net)}</span>
                    </span>
                  ))}
                </div>
              )}

              {canOpen && (
                <button
                  type="button"
                  className={s.mToggle}
                  aria-expanded={open}
                  onClick={() => onToggle(exam.exam_id)}
                >
                  <span>Ders dökümü ({sections.length})</span>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    aria-hidden="true"
                    style={{ transform: open ? "rotate(180deg)" : "none", transition: "transform 0.16s ease" }}
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              )}

              {open && (
                <div className={s.mDetail}>
                  <p className={s.detailMeta}>
                    <span className={s.good}>{exam.total_correct}D</span> ·{" "}
                    <span className={s.bad}>{exam.total_wrong}Y</span> ·{" "}
                    <span>{exam.total_empty}B</span>
                    {exam.ham_puan != null && exam.ham_puan > 0 ? ` · Ham ${fixedLabel(exam.ham_puan)}` : ""}
                  </p>
                  <div className={s.miniTableWrap}>
                    <table className={s.detailTable} data-no-cards="1">
                      <thead>
                        <tr>
                          <th>Ders</th>
                          <th className={s.num}>D</th>
                          <th className={s.num}>Y</th>
                          <th className={s.num}>B</th>
                          <th className={s.num}>Net</th>
                          <th className={s.num}>S</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sections.map(section => (
                          <SectionLines key={section.section_id} section={section} depth={0} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}

function ExamBlock({
  exam,
  open,
  sections,
  delta,
  chips,
  prevChips,
  score,
  ilk,
  rank,
  showType,
  onToggle,
  onKarne,
}: {
  exam: StudentExamResult;
  open: boolean;
  sections: SectionNode[];
  delta: ExamDelta | undefined;
  chips: StudentExamSectionDetail[];
  prevChips: Map<string, number> | null;
  score: number | null;
  ilk: { text: string; tone: Tone } | null;
  rank: string | null;
  showType: boolean;
  onToggle: () => void;
  onKarne: () => void;
}) {
  const canOpen = sections.length > 0;
  return (
    <>
      <tr
        className={canOpen ? s.expandable : undefined}
        onClick={event => {
          if ((event.target as HTMLElement).closest("button")) return;
          if (canOpen) onToggle();
        }}
      >
        <td>
          {canOpen && (
            <button
              type="button"
              className={`${s.chevron} ${open ? s.chevronOpen : ""}`}
              aria-expanded={open}
              aria-label={`${exam.exam_name} ders dökümü`}
              onClick={onToggle}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          )}
        </td>
        <td>
          <div className={s.examName}>{exam.exam_name}</div>
          <div className={s.examDate}>
            {dateLabel(exam.exam_date, true)}
            {showType ? ` · ${exam.exam_type_display || examTypeLabel(exam.exam_type)}` : ""}
          </div>
        </td>
        <td className={s.num}>
          <div className={s.stack}>
            <span className={s.strong}>{fixedLabel(exam.total_net)}</span>
            <Delta value={delta?.net ?? null} />
          </div>
        </td>
        <td className={s.num}>
          <div className={s.stack}>
            <span className={s.strong}>{fixedLabel(score)}</span>
            <Delta value={delta?.puan ?? null} />
            {rank && <span className={s.quiet}>TR {rank}</span>}
          </div>
        </td>
        <td>
          {chips.length ? (
            <div className={s.chips}>
              {chips.map(section => {
                const key = sectionKey(section.section_name);
                const previous = prevChips?.get(key);
                const title = previous == null
                  ? `${section.section_name}: ${chipNet(section.net)} net`
                  : `${section.section_name}: ${chipNet(section.net)} net, önceki ${chipNet(previous)}`;
                return (
                  <span key={section.section_id} className={`${s.chip} ${rateClass(section.net, section.question_count)}`} title={title}>
                    <span className={s.chipName}>{shortSection(section.section_name)}</span>
                    <span className={s.chipNet}>{chipNet(section.net)}</span>
                  </span>
                );
              })}
            </div>
          ) : (
            <span className={s.quiet}>—</span>
          )}
        </td>
        <td className={s.num}>
          {exam.kurum_ici_sira > 0 ? `${exam.kurum_ici_sira} / ${exam.toplam_ogrenci}` : "—"}
        </td>
        <td className={s.num}>
          {ilk ? <span className={`${s.ilk} ${ILK_CLASS[ilk.tone]}`}>{ilk.text}</span> : "—"}
        </td>
        <td>
          {exam.answer_id ? (
            <button type="button" className={s.karneBtn} onClick={onKarne}>
              Karne
            </button>
          ) : null}
        </td>
      </tr>
      {open && (
        <tr className={s.detailRow}>
          <td colSpan={8}>
            <div className={s.detail}>
              <p className={s.detailMeta}>
                {exam.total_correct} doğru · {exam.total_wrong} yanlış · {exam.total_empty} boş
                {exam.ham_puan != null && exam.ham_puan > 0 ? ` · ham ${fixedLabel(exam.ham_puan)}` : ""}
                {rank ? ` · Türkiye sırası ${rank}` : ""}
              </p>
              <table className={s.detailTable} data-no-cards="1">
                <thead>
                  <tr>
                    <th>Ders</th>
                    <th className={s.num}>Doğru</th>
                    <th className={s.num}>Yanlış</th>
                    <th className={s.num}>Boş</th>
                    <th className={s.num}>Net</th>
                    <th className={s.num}>Soru</th>
                  </tr>
                </thead>
                <tbody>
                  {sections.map(section => (
                    <SectionLines key={section.section_id} section={section} depth={0} />
                  ))}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function SectionLines({ section, depth }: { section: SectionNode; depth: number }) {
  const pct = section.question_count > 0
    ? Math.max(0, Math.min(100, (section.net / section.question_count) * 100))
    : 0;
  const barColor =
    section.question_count > 0 && section.net / section.question_count >= 0.7
      ? "var(--ogd-good)"
      : section.question_count > 0 && section.net / section.question_count >= 0.4
        ? "var(--ogd-brand)"
        : "var(--ogd-danger)";
  return (
    <>
      <tr className={depth > 0 ? s.child : undefined}>
        <td style={depth > 0 ? { paddingLeft: 24 } : undefined}>
          <div className={s.secNameCell}>
            <span>{section.section_name}</span>
            {depth === 0 && section.question_count > 0 && (
              <span className={s.secBarTrack} aria-hidden>
                <span className={s.secBarFill} style={{ width: `${pct}%`, background: barColor }} />
              </span>
            )}
          </div>
        </td>
        <td className={`${s.num} ${s.good}`}>{section.correct}</td>
        <td className={`${s.num} ${s.bad}`}>{section.wrong}</td>
        <td className={`${s.num} ${s.quiet}`}>{section.empty}</td>
        <td className={`${s.num} ${netClass(section.net, section.question_count)}`}>{fixedLabel(section.net)}</td>
        <td className={`${s.num} ${s.quiet}`}>{section.question_count}</td>
      </tr>
      {section.children.map(child => (
        <SectionLines key={child.section_id} section={{ ...child, children: [] }} depth={depth + 1} />
      ))}
    </>
  );
}

function FocusPanel({
  dev,
  loading,
  error,
  limit,
  title,
  showEmpty,
  onRetry,
}: {
  dev: DevelopmentResponse | null;
  loading: boolean;
  error: string | null;
  limit: number;
  title: string;
  showEmpty: boolean;
  onRetry: () => void;
}) {
  if (loading && !dev) return <p className={s.statusLine}>Konu analizi hazırlanıyor…</p>;
  if (error) {
    return (
      <p className={s.statusLine}>
        {error}
        <button type="button" className={s.bannerBtn} onClick={onRetry}>Tekrar dene</button>
      </p>
    );
  }
  if (!dev) return null;
  const rows = focusRows(dev, limit);
  if (!rows.length) {
    if (!showEmpty) return null;
    return <p className={s.statusLine}>{dev.agenda?.empty_reason || "Bu pencerede konu kaybı çıkmadı."}</p>;
  }
  const windowSize = dev.exams.length || dev.exam_count;
  return (
    <section className={s.focus} aria-label="Çalışma odağı">
      <div className={s.focusHead}>
        <h4 className={s.focusTitle}>Çalışma odağı</h4>
        <span className={s.focusHint}>Son {windowSize} {title}</span>
      </div>
      {rows.map(row => (
        <article key={row.key} className={s.focusItem}>
          <span className={`${s.kind} ${KIND_CLASS[row.tone] || ""}`}>{row.kind}</span>
          <div>
            <div className={s.focusSubject}>{row.title}</div>
            {row.detail && <p className={s.focusDetail}>{row.detail}</p>}
          </div>
          {row.meta && <div className={s.focusMeta}>{row.meta}</div>}
        </article>
      ))}
    </section>
  );
}

function Gelisim({
  group,
  dev,
  loading,
  error,
  onRetry,
}: {
  group: ExamGroup;
  dev: DevelopmentResponse | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  const { series, points } = useMemo(() => subjectSeries(group.items), [group.items]);
  const ceiling = useMemo(() => netCeiling(group.items), [group.items]);
  const hasPuan = points.some(point => point.puan != null);
  const canChart = points.length >= 2;

  return (
    <div className={s.growth}>
      {canChart ? (
        <div className={series.length ? s.charts : s.chartsSingle}>
          <article className={s.chartCard}>
            <h4 className={s.chartTitle}>Net ve puan</h4>
            <p className={s.chartNote}>
              {hasPuan ? "Sol eksen net, sağ eksen puan." : "Bu türde hesaplanmış puan yok."} Yalnızca {group.title}.
            </p>
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="var(--ogd-border)" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ogd-text-3)" }} axisLine={false} tickLine={false} />
                <YAxis
                  yAxisId="net"
                  domain={ceiling ? [0, ceiling] : [0, "auto"]}
                  tick={{ fontSize: 11, fill: "var(--ogd-text-3)" }}
                  axisLine={false}
                  tickLine={false}
                  width={36}
                />
                {hasPuan && (
                  <YAxis
                    yAxisId="puan"
                    orientation="right"
                    domain={[(min: number) => Math.floor(min - 15), (max: number) => Math.ceil(max + 15)]}
                    tick={{ fontSize: 11, fill: "var(--ogd-text-3)" }}
                    axisLine={false}
                    tickLine={false}
                    width={42}
                  />
                )}
                <Tooltip content={<ChartTip />} />
                <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                <Area
                  yAxisId="net"
                  type="monotone"
                  dataKey="net"
                  name="Net"
                  stroke="#0262a7"
                  strokeWidth={2.25}
                  fill="#0262a7"
                  fillOpacity={0.08}
                  dot={{ r: 3, fill: "#fff", stroke: "#0262a7", strokeWidth: 2 }}
                  isAnimationActive={false}
                />
                {hasPuan && (
                  <Line
                    yAxisId="puan"
                    type="monotone"
                    dataKey="puan"
                    name="Puan"
                    stroke="#0284c7"
                    strokeWidth={2}
                    dot={{ r: 3, fill: "#fff", stroke: "#0284c7", strokeWidth: 2 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </article>
          {series.length > 0 && (
            <article className={s.chartCard}>
              <h4 className={s.chartTitle}>Ders netleri</h4>
              <p className={s.chartNote}>Aynı türün dersleri. Eksik ders o sınavda çizilmez.</p>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="var(--ogd-border)" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--ogd-text-3)" }} axisLine={false} tickLine={false} />
                  <YAxis domain={[0, "auto"]} tick={{ fontSize: 11, fill: "var(--ogd-text-3)" }} axisLine={false} tickLine={false} width={32} />
                  <Tooltip content={<ChartTip />} />
                  <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
                  {series.map((item, index) => (
                    <Line
                      key={item.dataKey}
                      type="monotone"
                      dataKey={item.dataKey}
                      name={item.name}
                      stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                      strokeWidth={2}
                      dot={{ r: 2.5 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </article>
          )}
        </div>
      ) : (
        <p className={s.statusLine}>Gelişim çizgisi için aynı türde en az iki sınav gerekir.</p>
      )}
      <FocusPanel
        dev={dev}
        loading={loading}
        error={error}
        limit={6}
        title={group.title}
        showEmpty
        onRetry={onRetry}
      />
    </div>
  );
}
