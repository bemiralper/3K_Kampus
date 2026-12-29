'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  FileBarChart2,
  FileText,
  RefreshCw,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import { useKurum } from '@/lib/contexts/KurumContext';
import StudentDetailModal from '@/components/olcme/analysis/StudentDetailModal';
import { analysisApi, puanAyarlariApi, studentExamApi } from '@/components/olcme/api';
import type {
  DevelopmentResponse,
  StudentAnalysis,
  StudentExamResponse,
  StudentExamResult,
} from '@/components/olcme/types';
import {
  buildLossTopics,
  dateLabel,
  examTypeGroup,
  examTypeLabel,
  fixedLabel,
  lossStateLabels,
  signedLabel,
  sortTopics,
} from '@/components/coach/student360/examAnalyticsModel';
import ExamAnalyticsWorkspace, {
  type ExamWorkspaceView,
} from '@/components/coach/student360/ExamAnalyticsWorkspace';
import ParentExamReportStudio from '@/components/coach/student360/ParentExamReportStudio';
import s from './StudentProfileV3.module.css';

function toKarneStudent(
  exam: StudentExamResult,
  studentId: number,
  studentName: string,
  answerId: number,
): StudentAnalysis {
  return {
    answer_id: answerId,
    student_id: studentId,
    student_name: studentName,
    raw_student_id: '',
    sinif: '',
    toplam_net: exam.total_net,
    total_correct: exam.total_correct,
    total_wrong: exam.total_wrong,
    total_empty: exam.total_empty,
    puan: exam.puan ?? 0,
    ham_puan: exam.ham_puan ?? 0,
    puan_turleri: exam.puan_turleri ?? null,
    tahmini_siralama: exam.tahmini_siralama,
    yuzdelik_dilim: exam.yuzdelik_dilim,
    kurum_ici_yuzdelik: 0,
    kurum_ici_sira: exam.kurum_ici_sira,
    toplam_ogrenci: exam.toplam_ogrenci,
    section_details: [],
    strong_areas: [],
    weak_areas: [],
  };
}

function examTs(exam: StudentExamResult): number {
  if (!exam.exam_date) return 0;
  const t = new Date(exam.exam_date).getTime();
  return Number.isNaN(t) ? 0 : t;
}

interface Props {
  studentId: number;
  refreshKey?: number;
}

export default function StudentExamsV3({ studentId, refreshKey = 0 }: Props) {
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const scopeKey = `${studentId}:${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`;

  const [data, setData] = useState<StudentExamResponse | null>(null);
  const [development, setDevelopment] = useState<DevelopmentResponse | null>(null);
  const [devLoading, setDevLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rankingYear, setRankingYear] = useState<number>();
  const [rankingYears, setRankingYears] = useState<number[]>([]);
  const [selectedType, setSelectedType] = useState<string>('ALL');
  const [reload, setReload] = useState(0);
  const [pdfBusy, setPdfBusy] = useState<number | null>(null);
  const [karne, setKarne] = useState<{ exam: StudentExamResult; student: StudentAnalysis } | null>(null);
  const [reportStudioOpen, setReportStudioOpen] = useState(false);
  const [deepDrawerView, setDeepDrawerView] = useState<ExamWorkspaceView | null>(null);
  const [yearMenuOpen, setYearMenuOpen] = useState(false);
  const yearMenuRef = useRef<HTMLDivElement>(null);
  const loadedScopeRef = useRef('');

  useEffect(() => {
    if (!yearMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (yearMenuRef.current && !yearMenuRef.current.contains(e.target as Node)) {
        setYearMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setYearMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [yearMenuOpen]);

  useEffect(() => {
    let live = true;
    setRankingYear(undefined);
    setData(null);
    setDevelopment(null);
    setKarne(null);
    setSelectedType('ALL');
    setLoading(true);
    puanAyarlariApi
      .get()
      .then((p) => {
        if (live) {
          setRankingYears(p.managed_years);
          setRankingYear(p.default_puan_yili);
        }
      })
      .catch(() => {
        if (live) {
          const currentYear = Math.max(2026, new Date().getFullYear());
          setRankingYears([currentYear - 2, currentYear - 1, currentYear]);
          setRankingYear(currentYear);
        }
      });
    return () => {
      live = false;
    };
  }, [scopeKey]);

  useEffect(() => {
    let live = true;
    if (!rankingYear) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    studentExamApi
      .results(studentId, undefined, rankingYear, controller.signal, false)
      .then((payload) => {
        if (live) {
          setData(payload);
          loadedScopeRef.current = `${scopeKey}:${rankingYear}`;
        }
      })
      .catch((e) => {
        if (live && e?.name !== 'AbortError') {
          setError(e instanceof Error ? e.message : 'Sınav verileri yüklenemedi.');
        }
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [scopeKey, studentId, rankingYear, reload, refreshKey]);

  const typeGroups = useMemo(() => {
    const set = new Set<string>();
    (data?.exams ?? []).forEach((e) => {
      const g = examTypeGroup(e.exam_type);
      if (g) set.add(g);
    });
    return ['ALL', ...Array.from(set)];
  }, [data?.exams]);

  useEffect(() => {
    if (selectedType !== 'ALL' && !typeGroups.includes(selectedType)) {
      setSelectedType('ALL');
    }
  }, [typeGroups, selectedType]);

  const activeDevType = selectedType === 'ALL' ? typeGroups[1] || undefined : selectedType;
  const devExamIdsKey = useMemo(() => {
    return (data?.exams ?? [])
      .filter((e) => (activeDevType ? examTypeGroup(e.exam_type) === activeDevType : true))
      .sort((a, b) => examTs(b) - examTs(a))
      .slice(0, 6)
      .map((e) => e.exam_id)
      .join(',');
  }, [data?.exams, activeDevType]);

  useEffect(() => {
    let live = true;
    if (!devExamIdsKey) {
      setDevelopment(null);
      return;
    }
    const controller = new AbortController();
    setDevLoading(true);
    studentExamApi
      .development(
        studentId,
        {
          examType: activeDevType,
          window: 'custom',
          examIds: devExamIdsKey.split(',').map(Number),
        },
        controller.signal,
      )
      .then((payload) => {
        if (live) setDevelopment(payload);
      })
      .catch(() => {
        if (live) setDevelopment(null);
      })
      .finally(() => {
        if (live) setDevLoading(false);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [studentId, devExamIdsKey, activeDevType, reload, refreshKey]);

  useEffect(() => {
    if (!deepDrawerView) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        karne ||
        reportStudioOpen ||
        document.querySelector('dialog[open], [role="listbox"]')
      ) {
        return;
      }
      setDeepDrawerView(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [deepDrawerView, karne, reportStudioOpen]);

  const filteredExams = useMemo(() => {
    const rows = data?.exams ?? [];
    const list =
      selectedType === 'ALL'
        ? rows
        : rows.filter((e) => examTypeGroup(e.exam_type) === selectedType);
    return [...list].sort((a, b) => examTs(b) - examTs(a));
  }, [data?.exams, selectedType]);

  const trend = useMemo(() => {
    const target =
      selectedType === 'ALL' ? examTypeGroup(filteredExams[0]?.exam_type || '') : selectedType;
    const series = (data?.exams ?? [])
      .filter((e) => (target ? examTypeGroup(e.exam_type) === target : true))
      .sort((a, b) => examTs(a) - examTs(b))
      .slice(-10)
      .map((e) => ({
        label: dateLabel(e.exam_date),
        name: e.exam_name,
        net: Number((e.total_net ?? 0).toFixed(2)),
      }));
    const last = series[series.length - 1] ?? null;
    const prev = series.length > 1 ? series[series.length - 2] : null;
    const avg = series.length ? series.reduce((sum, r) => sum + r.net, 0) / series.length : null;
    const delta = last && prev ? last.net - prev.net : null;
    return { target, series, last, avg, delta };
  }, [data?.exams, filteredExams, selectedType]);

  const weakTopics = useMemo(() => {
    if (!development?.subjects?.length) return [];
    const examIds = devExamIdsKey ? devExamIdsKey.split(',').map(Number) : undefined;
    const topics = buildLossTopics(development.subjects, examIds, activeDevType);
    return sortTopics(
      topics.filter((t) => t.netPotentialTotal > 0.25),
      'priority',
    ).slice(0, 3);
  }, [development?.subjects, devExamIdsKey, activeDevType]);

  const maxLoss = weakTopics[0]?.netPotentialTotal || 1;

  const openKarne = (exam: StudentExamResult) => {
    if (!exam.answer_id || !data) return;
    setKarne({ exam, student: toKarneStudent(exam, studentId, data.student_name, exam.answer_id) });
  };

  const downloadPdf = async (exam: StudentExamResult) => {
    if (!exam.answer_id) return;
    setPdfBusy(exam.exam_id);
    try {
      await analysisApi.downloadKarnePdf(exam.exam_id, exam.answer_id, rankingYear);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'PDF indirilemedi.');
    } finally {
      setPdfBusy(null);
    }
  };

  return (
    <div className={s.stack}>
      <div className={s.examBar}>
        <div className={s.filterGroup} role="tablist" aria-label="Sınav türü">
          {typeGroups.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={selectedType === t}
              className={`${s.filterBtn}${selectedType === t ? ` ${s.filterBtnActive}` : ''}`}
              onClick={() => setSelectedType(t)}
            >
              {t === 'ALL' ? 'Tümü' : t}
            </button>
          ))}
        </div>

        <div className={s.examActions}>
          {rankingYears.length > 0 && (
            <div className={s.yearDd} ref={yearMenuRef}>
              <button
                type="button"
                className={`${s.yearDdTrigger}${yearMenuOpen ? ` ${s.yearDdOpen}` : ''}`}
                aria-label="Puan yılı"
                aria-haspopup="listbox"
                aria-expanded={yearMenuOpen}
                onClick={() => setYearMenuOpen((o) => !o)}
              >
                <span>{rankingYear ? `${rankingYear} Puanları` : 'Puan yılı'}</span>
                <ChevronDown size={14} className={s.yearDdChevron} />
              </button>
              {yearMenuOpen && (
                <ul className={s.yearDdMenu} role="listbox" aria-label="Puan yılı seçimi">
                  {rankingYears.map((y) => {
                    const active = y === rankingYear;
                    return (
                      <li key={y} role="option" aria-selected={active}>
                        <button
                          type="button"
                          className={`${s.yearDdOpt}${active ? ` ${s.yearDdOptActive}` : ''}`}
                          onClick={() => {
                            setRankingYear(y);
                            setYearMenuOpen(false);
                          }}
                        >
                          <span>{y} Puanları</span>
                          {active && <Check size={14} strokeWidth={2.5} />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
          <button
            type="button"
            className={s.btn}
            disabled={!data?.exams.length}
            onClick={() => setDeepDrawerView('growth')}
          >
            <SlidersHorizontal size={14} />
            <span>Derin Analiz</span>
          </button>
          <button
            type="button"
            className={`${s.btn} ${s.btnPrimary}`}
            disabled={!data?.exams.length}
            onClick={() => setReportStudioOpen(true)}
          >
            <FileBarChart2 size={14} />
            <span>Veli Raporu</span>
          </button>
          <button
            type="button"
            className={`${s.btn} ${s.btnIcon}`}
            title="Yenile"
            aria-label="Sınavları yenile"
            disabled={loading}
            onClick={() => setReload((n) => n + 1)}
          >
            <RefreshCw size={14} className={loading ? s.spin : undefined} />
          </button>
        </div>
      </div>

      {error && (
        <div className={`${s.alertPill} ${s.alertDanger}`} role="alert">
          <AlertTriangle size={14} />
          <span>{error}</span>
          <button type="button" className={s.railLink} onClick={() => setReload((n) => n + 1)}>
            Tekrar dene
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className={s.examGrid}>
          <div className={s.skeleton} style={{ height: 248 }} />
          <div className={s.skeleton} style={{ height: 248 }} />
        </div>
      ) : !data?.exams.length ? (
        <div className={s.empty}>
          <TrendingUp size={20} />
          <h4>Sınav sonucu bulunamadı</h4>
          <p>Seçili eğitim yılında tamamlanmış deneme sınavı yok.</p>
        </div>
      ) : (
        <>
          <div className={s.examGrid}>
            <section className={s.panel}>
              <div className={s.panelHead}>
                <div>
                  <h3 className={s.panelTitle}>
                    {trend.target ? `${trend.target} Net Gelişimi` : 'Net Gelişimi'}
                  </h3>
                  <p className={s.panelSub}>
                    {trend.avg != null
                      ? `Son ${trend.series.length} sınav · Ort. ${fixedLabel(trend.avg, 1)} net`
                      : 'Trend verisi hazırlanıyor'}
                  </p>
                </div>
                {trend.last && (
                  <div className={s.kpiInline}>
                    <strong>{fixedLabel(trend.last.net, 2)}</strong>
                    {trend.delta != null && (
                      <span
                        className={`${s.delta} ${
                          trend.delta > 0.05
                            ? s.deltaUp
                            : trend.delta < -0.05
                              ? s.deltaDown
                              : ''
                        }`}
                      >
                        {trend.delta > 0.05 ? (
                          <ArrowUpRight size={12} />
                        ) : trend.delta < -0.05 ? (
                          <ArrowDownRight size={12} />
                        ) : null}
                        {signedLabel(trend.delta, 2)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div style={{ width: '100%', height: 196 }}>
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend.series} margin={{ top: 10, right: 12, left: -18, bottom: 0 }}>
                    <defs>
                      <linearGradient id="v3NetFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#0262a7" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="#0262a7" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: 'var(--p-muted)' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: 'var(--p-muted)' }}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                    />
                    {trend.avg != null && (
                      <ReferenceLine
                        y={trend.avg}
                        stroke="rgba(100,116,139,0.45)"
                        strokeDasharray="4 4"
                      />
                    )}
                    <Tooltip
                      contentStyle={{
                        background: 'var(--p-surface)',
                        border: '1px solid var(--p-line)',
                        borderRadius: 10,
                        fontSize: 12.5,
                      }}
                      formatter={(val) => [`${fixedLabel(Number(val), 2)} net`, 'Net']}
                      labelFormatter={(_l, p) => String(p?.[0]?.payload?.name ?? '')}
                    />
                    <Area
                      type="monotone"
                      dataKey="net"
                      stroke="#0262a7"
                      strokeWidth={2.5}
                      fill="url(#v3NetFill)"
                      dot={{ r: 3.5, fill: '#fff', stroke: '#0262a7', strokeWidth: 2 }}
                      activeDot={{ r: 5.5, fill: '#0262a7', stroke: '#fff', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            <section className={s.panel}>
              <div className={s.panelHead}>
                <div>
                  <h3 className={s.panelTitle}>Öncelikli 3 Kayıp Konu</h3>
                  <p className={s.panelSub}>
                    {activeDevType ? `${activeDevType} son 6 sınav kazanım analizi` : 'Kazanım önceliği'}
                  </p>
                </div>
                <button
                  type="button"
                  className={s.railLink}
                  onClick={() => setDeepDrawerView('plan')}
                >
                  Öneriler →
                </button>
              </div>

              {devLoading ? (
                <div className={s.weakList}>
                  {[1, 2, 3].map((i) => (
                    <div key={i} className={s.skeleton} style={{ height: 54 }} />
                  ))}
                </div>
              ) : weakTopics.length === 0 ? (
                <div className={s.empty} style={{ padding: '24px 14px' }}>
                  <p>Belirgin kazanım kaybı tespit edilmedi.</p>
                </div>
              ) : (
                <ul className={s.weakList}>
                  {weakTopics.map((topic, i) => (
                    <li key={topic.key}>
                      <button
                        type="button"
                        className={s.weakBtn}
                        onClick={() => setDeepDrawerView('growth')}
                      >
                        <div className={s.weakTop}>
                          <span className={s.weakRank}>{i + 1}</span>
                          <div className={s.weakCopy}>
                            <strong>{topic.name}</strong>
                            <span>
                              {topic.subject} · {lossStateLabels[topic.evidence.state] || 'İzlenmeli'}
                            </span>
                          </div>
                          <span className={s.weakLoss}>
                            −{fixedLabel(topic.netPotentialTotal, 2)} net
                          </span>
                        </div>
                        <div className={s.weakBar}>
                          <div
                            className={s.weakBarFill}
                            style={{
                              width: `${Math.max(12, Math.round((topic.netPotentialTotal / maxLoss) * 100))}%`,
                            }}
                          />
                        </div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className={s.tableCard}>
            <div className={s.examMobileList}>
              {filteredExams.map((exam) => (
                <article
                  key={`m-${exam.exam_id}-${exam.answer_id ?? ''}`}
                  className={s.examMobileCard}
                >
                  <div className={s.examMobileTop}>
                    <div className={s.examMobileTitleWrap}>
                      <button
                        type="button"
                        className={s.examLink}
                        disabled={!exam.answer_id}
                        onClick={() => openKarne(exam)}
                      >
                        {exam.exam_name}
                      </button>
                      <span className={s.mutedText}>{dateLabel(exam.exam_date, true)}</span>
                    </div>
                    <span className={s.typePill}>{examTypeLabel(exam.exam_type)}</span>
                  </div>

                  <div className={s.examMobileStats}>
                    <div>
                      <span>Net</span>
                      <strong className={s.netStrong}>{fixedLabel(exam.total_net, 2)}</strong>
                    </div>
                    <div>
                      <span>D / Y / B</span>
                      <strong>
                        <span className={s.dybD}>{exam.total_correct}</span>/
                        <span className={s.dybY}>{exam.total_wrong}</span>/
                        <span className={s.dybB}>{exam.total_empty}</span>
                      </strong>
                    </div>
                    <div>
                      <span>Puan</span>
                      <strong>{exam.puan != null ? fixedLabel(exam.puan, 1) : '—'}</strong>
                    </div>
                    <div>
                      <span>Sıra</span>
                      <strong>
                        {exam.kurum_ici_sira
                          ? `${exam.kurum_ici_sira}${exam.toplam_ogrenci ? `/${exam.toplam_ogrenci}` : ''}`
                          : '—'}
                      </strong>
                    </div>
                  </div>

                  <div className={s.examMobileActions}>
                    <button
                      type="button"
                      className={`${s.rowBtn} ${s.rowBtnPrimary}`}
                      style={{ flex: 1, justifyContent: 'center', height: 34 }}
                      disabled={!exam.answer_id}
                      onClick={() => openKarne(exam)}
                    >
                      <FileText size={13} />
                      <span>Karne</span>
                    </button>
                    <button
                      type="button"
                      className={s.rowBtn}
                      style={{ flex: 1, justifyContent: 'center', height: 34 }}
                      disabled={!exam.answer_id || pdfBusy === exam.exam_id}
                      onClick={() => void downloadPdf(exam)}
                    >
                      <Download size={13} />
                      <span>{pdfBusy === exam.exam_id ? '…' : 'PDF'}</span>
                    </button>
                  </div>
                </article>
              ))}
            </div>

            <div className={s.tableScroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th>Tarih</th>
                    <th>Sınav</th>
                    <th>Tür</th>
                    <th className={s.num}>D / Y / B</th>
                    <th className={s.num}>Net</th>
                    <th className={s.num}>Puan</th>
                    <th className={s.num}>Sıra</th>
                    <th style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredExams.map((exam) => (
                    <tr key={`${exam.exam_id}-${exam.answer_id ?? ''}`}>
                      <td className={s.mutedText} style={{ whiteSpace: 'nowrap' }}>
                        {dateLabel(exam.exam_date, true)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className={s.examLink}
                          disabled={!exam.answer_id}
                          onClick={() => openKarne(exam)}
                        >
                          {exam.exam_name}
                        </button>
                      </td>
                      <td>
                        <span className={s.typePill}>{examTypeLabel(exam.exam_type)}</span>
                      </td>
                      <td className={s.num}>
                        <span className={s.dybD}>{exam.total_correct}</span>
                        {' / '}
                        <span className={s.dybY}>{exam.total_wrong}</span>
                        {' / '}
                        <span className={s.dybB}>{exam.total_empty}</span>
                      </td>
                      <td className={`${s.num} ${s.netStrong}`}>{fixedLabel(exam.total_net, 2)}</td>
                      <td className={s.num}>{exam.puan != null ? fixedLabel(exam.puan, 2) : '—'}</td>
                      <td className={s.num}>
                        {exam.kurum_ici_sira
                          ? `${exam.kurum_ici_sira}${exam.toplam_ogrenci ? ` / ${exam.toplam_ogrenci}` : ''}`
                          : '—'}
                      </td>
                      <td className={s.num}>
                        <div className={s.rowActions}>
                          <button
                            type="button"
                            className={`${s.rowBtn} ${s.rowBtnPrimary}`}
                            disabled={!exam.answer_id}
                            onClick={() => openKarne(exam)}
                          >
                            <FileText size={13} />
                            <span>Karne</span>
                          </button>
                          <button
                            type="button"
                            className={s.rowBtn}
                            disabled={!exam.answer_id || pdfBusy === exam.exam_id}
                            onClick={() => void downloadPdf(exam)}
                            title="Karne PDF indir"
                          >
                            <Download size={13} />
                            <span>{pdfBusy === exam.exam_id ? '…' : 'PDF'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {karne && loadedScopeRef.current === `${scopeKey}:${rankingYear}` && (
        <StudentDetailModal
          student={karne.student}
          examId={karne.exam.exam_id}
          examType={karne.exam.exam_type}
          rankingYear={rankingYear}
          onClose={() => setKarne(null)}
        />
      )}

      {reportStudioOpen && (
        <ParentExamReportStudio
          studentId={studentId}
          studentName={data?.student_name}
          onClose={() => setReportStudioOpen(false)}
        />
      )}

      {deepDrawerView &&
        data?.exams.length &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className={s.overlay} onClick={() => setDeepDrawerView(null)}>
            <aside
              className={`${s.drawer} ${s.drawerWide}`}
              role="dialog"
              aria-modal="true"
              aria-label="Derin Sınav Analizi"
              onClick={(e) => e.stopPropagation()}
            >
              <header className={s.drawerHead}>
                <div className={s.filterGroup} role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deepDrawerView === 'growth'}
                    className={`${s.filterBtn}${deepDrawerView === 'growth' ? ` ${s.filterBtnActive}` : ''}`}
                    onClick={() => setDeepDrawerView('growth')}
                  >
                    Derin Analiz
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={deepDrawerView === 'plan'}
                    className={`${s.filterBtn}${deepDrawerView === 'plan' ? ` ${s.filterBtnActive}` : ''}`}
                    onClick={() => setDeepDrawerView('plan')}
                  >
                    Çalışma Önerileri
                  </button>
                </div>
                <button
                  type="button"
                  className={s.drawerClose}
                  aria-label="Kapat"
                  onClick={() => setDeepDrawerView(null)}
                >
                  <X size={18} />
                </button>
              </header>
              <div className={s.drawerBody}>
                <ExamAnalyticsWorkspace
                  key={`${scopeKey}-v3drawer`}
                  scopeKey={scopeKey}
                  rankingYear={rankingYear}
                  scoresLoading={false}
                  onRequestScores={() => {}}
                  studentId={studentId}
                  exams={data.exams}
                  view={deepDrawerView}
                  refreshKey={reload + refreshKey}
                  pdfBusy={pdfBusy}
                  onViewChange={setDeepDrawerView}
                  onOpen={openKarne}
                  onDownload={downloadPdf}
                />
              </div>
            </aside>
          </div>,
          document.body,
        )}
    </div>
  );
}
