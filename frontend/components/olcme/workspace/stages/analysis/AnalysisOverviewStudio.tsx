'use client';

import { Fragment, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Award,
  BarChart3,
  ChevronDown,
  ChevronRight,
  School,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import type {
  AnalysisSectionItem,
  AnalysisSummary,
  ComparisonItem,
  ExamDetail,
  StudentAnalysis,
} from '../../../types';
import { optionalSectionIds } from '../../../section-ranges';
import { LoadState } from '../../../../../app/admin/olcme-degerlendirme/[examId]/analysis-ui';
import { fmt, fmt1, fmtDate, fmtInt, fmtPct, NO_CLASS, norm, PT_LABEL, type PtKey } from '../../../../../app/admin/olcme-degerlendirme/[examId]/analysis-utils';
import type { Resource } from '../../../../../app/admin/olcme-degerlendirme/[examId]/AnalysisTab';
import { WsAvatar } from '../../controls/WsControls';
import c from './analysisStudio.module.css';

interface Props {
  exam: ExamDetail;
  summary: Resource<AnalysisSummary>;
  sections: Resource<AnalysisSectionItem[]>;
  comparison: Resource<ComparisonItem[]>;
  students: Resource<StudentAnalysis[]>;
  onGoToStage?: (stage: 'kurulum' | 'katilim' | 'anahtar' | 'sonuc') => void;
  onOpenStudent: (st: StudentAnalysis) => void;
  onOpenClass: (className: string) => void;
}

const isAytLike = (t: string) => t === 'YKS_AYT' || t === 'AYT_11';

function SuccessRing({ pct }: { pct: number }) {
  const r = 19;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circ - (clamped / 100) * circ;
  return (
    <div className={c.ringWrap} aria-hidden>
      <svg viewBox="0 0 48 48">
        <circle className={c.ringTrack} cx="24" cy="24" r={r} />
        <circle
          className={`${c.ringFill} ${clamped >= 60 ? c.ringGood : clamped < 35 ? c.ringWarn : ''}`}
          cx="24"
          cy="24"
          r={r}
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={c.ringPct}>%{Math.round(clamped)}</span>
    </div>
  );
}

function buildNetHistogram(studentRows: StudentAnalysis[], totalQ: number) {
  if (!studentRows.length) return [];
  const step = totalQ >= 100 ? 20 : totalQ >= 60 ? 15 : 10;
  const maxBucket = Math.max(step, Math.ceil(totalQ / step) * step);
  const buckets: { label: string; min: number; max: number; count: number }[] = [
    { label: '0 altı', min: -999, max: 0, count: 0 },
  ];
  for (let start = 0; start < maxBucket; start += step) {
    buckets.push({
      label: `${start}–${start + step}`,
      min: start,
      max: start + step,
      count: 0,
    });
  }
  for (const st of studentRows) {
    const net = Number(st.alan_net ?? st.toplam_net);
    if (net < 0) {
      buckets[0].count += 1;
    } else {
      const idx = Math.min(buckets.length - 1, Math.floor(net / step) + 1);
      buckets[idx].count += 1;
    }
  }
  // Baştaki/sondaki boş uç aralıkları kırp (0 altı hariç eğer >0 ise)
  let first = buckets.findIndex(b => b.count > 0);
  let last = buckets.length - 1;
  while (last > first && buckets[last].count === 0) last -= 1;
  if (first < 0) return [];
  first = Math.max(0, first);
  const total = studentRows.length;
  return buckets.slice(first, last + 1).map(b => ({
    ...b,
    pct: total ? Math.round((b.count / total) * 1000) / 10 : 0,
  }));
}

function CustomTooltip({ active, payload, label, suffix = '' }: {
  active?: boolean;
  payload?: { name?: string; value?: number; payload?: Record<string, unknown> }[];
  label?: string;
  suffix?: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0];
  const extra = row.payload;
  return (
    <div className={c.tooltip}>
      <div className={c.tooltipTitle}>{String(extra?.fullName || label || '')}</div>
      {payload.map((entry, idx) => (
        <div key={idx} className={c.tooltipRow}>
          <span>{entry.name}</span>
          <strong>
            {typeof entry.value === 'number' ? fmt(entry.value, entry.value % 1 === 0 ? 0 : 2) : String(entry.value ?? '')}
            {suffix}
          </strong>
        </div>
      ))}
      {typeof extra?.pct === 'number' && (
        <div className={c.tooltipRow}>
          <span>Oran</span>
          <strong>%{fmt1(extra.pct)}</strong>
        </div>
      )}
      {typeof extra?.avgNet === 'number' && (
        <div className={c.tooltipRow}>
          <span>Ort. Net</span>
          <strong>{fmt(extra.avgNet)} / {String(extra.questions ?? '')}</strong>
        </div>
      )}
      {typeof extra?.katilim === 'number' && (
        <div className={c.tooltipRow}>
          <span>Katılım</span>
          <strong>{extra.katilim} öğrenci</strong>
        </div>
      )}
    </div>
  );
}

export default function AnalysisOverviewStudio({
  exam,
  summary,
  sections,
  comparison,
  students,
  onGoToStage,
  onOpenStudent,
  onOpenClass,
}: Props) {
  const [quickTab, setQuickTab] = useState<'top' | 'support'>('top');
  const [openSecId, setOpenSecId] = useState<number | null>(null);

  const sum = summary.data;
  const ayt = isAytLike(exam.exam_type);
  const optionalIds = useMemo(() => optionalSectionIds(exam.sections), [exam.sections]);

  const history = useMemo(() => {
    const list = [...(comparison.data ?? [])].reverse();
    const idx = list.findIndex(item => item.is_current);
    return {
      list,
      prev: idx > 0 ? list[idx - 1] : null,
      current: idx >= 0 ? list[idx] : null,
    };
  }, [comparison.data]);

  const netDiff = history.prev && history.current
    ? history.current.ortalama_net - history.prev.ortalama_net
    : null;

  const singleSession = sum?.sessions.length === 1 ? sum.sessions[0] : null;
  const unmatched = singleSession && sum ? Math.max(0, singleSession.total_rows - sum.katilim) : 0;

  const studentRows = useMemo(() => (students.data ?? []).filter(st => st.student_id), [students.data]);

  const histogram = useMemo(
    () => buildNetHistogram(studentRows, sum?.total_questions || 120),
    [studentRows, sum?.total_questions],
  );

  const leafSections = useMemo(() => {
    const rows = sections.data ?? [];
    const parents = new Set(rows.filter(r => r.is_sub_section && r.parent_id).map(r => r.parent_id));
    return rows
      .filter(r => (r.is_sub_section || !parents.has(r.section_id)) && !optionalIds.has(r.section_id) && r.question_count > 0)
      .map(r => ({
        id: r.section_id,
        name: r.section_name.length > 16 ? `${r.section_name.slice(0, 15)}…` : r.section_name,
        fullName: r.section_name,
        basari: Math.round((r.ortalama_net / r.question_count) * 1000) / 10,
        avgNet: r.ortalama_net,
        questions: r.question_count,
        dogru: r.ortalama_dogru,
        yanlis: r.ortalama_yanlis,
        bos: Math.max(0, r.question_count - r.ortalama_dogru - r.ortalama_yanlis),
      }))
      .sort((x, y) => y.basari - x.basari);
  }, [sections.data, optionalIds]);

  const trendData = useMemo(
    () => history.list.map(item => ({
      name: item.exam_name.length > 10 ? `${item.exam_name.slice(0, 9)}…` : item.exam_name,
      fullName: `${item.exam_name} · ${fmtDate(item.exam_date)}`,
      net: item.ortalama_net,
      katilim: item.katilim,
      isCurrent: item.is_current,
    })),
    [history.list],
  );

  const quickStudents = useMemo(() => {
    const sorted = [...studentRows].sort(
      (x, y) => Number(y.alan_net ?? y.toplam_net) - Number(x.alan_net ?? x.toplam_net),
    );
    return quickTab === 'top' ? sorted.slice(0, 5) : sorted.slice(-5).reverse();
  }, [studentRows, quickTab]);

  const classBars = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const st of studentRows) {
      const k = st.sinif || NO_CLASS;
      if (!map.has(k)) map.set(k, []);
      map.get(k)!.push(Number(st.alan_net ?? st.toplam_net));
    }
    return [...map.entries()]
      .map(([key, vals]) => ({
        key,
        label: key === NO_CLASS ? 'Sınıfsız' : key,
        count: vals.length,
        avg: vals.reduce((a, b) => a + b, 0) / vals.length,
      }))
      .sort((x, y) => y.avg - x.avg)
      .slice(0, 8);
  }, [studentRows]);

  const classPeak = Math.max(1, ...classBars.map(x => x.avg));

  const startOf = useMemo(
    () => new Map((exam.sections ?? []).map(sec => [sec.id, sec.question_start])),
    [exam.sections],
  );
  const sectionMains = useMemo(() => {
    const rows = sections.data ?? [];
    return rows.filter(r => !r.is_sub_section).sort((x, y) => (startOf.get(x.section_id) ?? 0) - (startOf.get(y.section_id) ?? 0));
  }, [sections.data, startOf]);
  const subsOf = (id: number) =>
    (sections.data ?? [])
      .filter(r => r.is_sub_section && r.parent_id === id)
      .sort((x, y) => (startOf.get(x.section_id) ?? 0) - (startOf.get(y.section_id) ?? 0));

  const pts = (['SAY', 'EA', 'SOZ'] as PtKey[]).filter(pt => sum?.puan_turleri?.[pt]);
  const successCount = sum && !ayt
    ? Math.round((sum.basari_yuzdesi / 100) * sum.katilim)
    : 0;

  return (
    <LoadState loading={summary.loading} error={summary.error} onRetry={summary.reload} hasData={!!sum}>
      {sum && (
        <div className={c.wrap}>
          {/* 1. 4 Modern Hero KPI Kartı */}
          <div className={c.kpiGrid}>
            <div className={c.kpiCard}>
              <span className={c.kpiIcon}><Users size={19} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>Katılım</span>
                <span className={c.kpiVal}>{fmtInt(sum.katilim)}</span>
                <span className={c.kpiSub}>{sum.total_questions} soru · {sectionMains.length || '—'} ana test</span>
              </div>
            </div>

            <div className={c.kpiCard}>
              <span className={c.kpiIcon}><Target size={19} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>Ortalama Net{ayt ? ' (Tüm Testler)' : ''}</span>
                <div className={c.kpiValRow}>
                  <span className={`${c.kpiVal} ${c.kpiValBrand}`}>{fmt(sum.ortalama_net)}</span>
                  {netDiff != null && (
                    <span className={netDiff >= 0 ? c.deltaUp : c.deltaDown} title={`Önceki sınav: ${history.prev!.exam_name}`}>
                      {netDiff >= 0 ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                      {netDiff >= 0 ? '+' : ''}{fmt(netDiff)}
                    </span>
                  )}
                </div>
                <span className={c.kpiSub}>Alt {fmt(sum.min_net)} · Üst {fmt(sum.max_net)}</span>
              </div>
            </div>

            <div className={c.kpiCard}>
              <span className={`${c.kpiIcon} ${c.kpiIconGood}`}><Award size={19} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>{ayt ? 'En Yüksek Net' : 'Ortalama Puan'}</span>
                <span className={c.kpiVal}>{ayt ? fmt(sum.max_net) : fmt(sum.ortalama_puan)}</span>
                <span className={c.kpiSub}>
                  {ayt
                    ? `En düşük ${fmt(sum.min_net)}`
                    : `${fmt(sum.min_puan)} – ${fmt(sum.max_puan)}`}
                </span>
              </div>
            </div>

            <div className={c.kpiCard}>
              <SuccessRing pct={ayt ? Math.min(100, (sum.ortalama_net / Math.max(1, sum.total_questions)) * 100) : sum.basari_yuzdesi} />
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>{ayt ? 'Net Verimliliği' : 'Başarı Oranı'}</span>
                <span className={c.kpiVal}>
                  {ayt
                    ? fmtPct((sum.ortalama_net / Math.max(1, sum.total_questions)) * 100, 1)
                    : fmtPct(sum.basari_yuzdesi, 1)}
                </span>
                <span className={c.kpiSub}>
                  {ayt
                    ? `${fmtInt(sum.total_questions)} soru üzerinden`
                    : `${fmtInt(sum.basari_esik)}+ net · ${successCount} öğrenci`}
                </span>
              </div>
            </div>
          </div>

          {/* AYT Puan Türleri */}
          {ayt && pts.length > 0 && (
            <div className={c.ptGrid}>
              {pts.map(pt => {
                const d = sum.puan_turleri![pt];
                return (
                  <div key={pt} className={c.ptCard}>
                    <span>{PT_LABEL[pt]} Puanı</span>
                    <b>{fmt(d.ortalama)}</b>
                    <small>Alt {fmt(d.min)} · Üst {fmt(d.max)}</small>
                  </div>
                );
              })}
            </div>
          )}

          {/* Eşleşmeyen Uyarısı */}
          {unmatched > 0 && (
            <div className={c.warnBanner}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <AlertTriangle size={15} />
                <span><strong>{unmatched} optik kayıt</strong> eşleşmediği için bu grafiklere ve ortalamalara katılmadı.</span>
              </span>
              {onGoToStage && (
                <button type="button" className={c.warnLink} onClick={() => onGoToStage('sonuc')}>
                  4. Sonuç İşlemeye git →
                </button>
              )}
            </div>
          )}

          {/* 2. Dinamik Grafik Satırı: Net Dağılımı + Ders Başarısı */}
          <div className={c.chartGrid}>
            <section className={c.card}>
              <header className={c.cardHead}>
                <div className={c.cardTitleGroup}>
                  <span className={c.cardIconTile}><BarChart3 size={15} /></span>
                  <div>
                    <h3 className={c.cardTitle}>Net Dağılımı</h3>
                    <span className={c.cardSub}>Öğrencilerin net aralıklarına göre yoğunluğu</span>
                  </div>
                </div>
              </header>
              <div className={c.cardBody}>
                {histogram.length > 0 ? (
                  <div className={c.chartBox}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={histogram} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip content={<CustomTooltip />} cursor={{ fill: 'rgba(2, 98, 167, 0.08)' }} />
                        <Bar dataKey="count" name="Öğrenci" radius={[7, 7, 2, 2]} maxBarSize={44}>
                          {histogram.map((entry, idx) => (
                            <Cell
                              key={entry.label}
                              fill={
                                entry.min < 0
                                  ? '#ef4444'
                                  : idx >= histogram.length - 2
                                    ? '#059669'
                                    : '#0262a7'
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : students.loading ? (
                  <div className={c.emptyState}>Dağılım grafiği yükleniyor…</div>
                ) : (
                  <div className={c.emptyState}>Dağılım verisi yok.</div>
                )}
              </div>
            </section>

            <section className={c.card}>
              <header className={c.cardHead}>
                <div className={c.cardTitleGroup}>
                  <span className={c.cardIconTile}><Target size={15} /></span>
                  <div>
                    <h3 className={c.cardTitle}>Ders Bazlı Başarı</h3>
                    <span className={c.cardSub}>Ortalama net ÷ soru sayısı (%)</span>
                  </div>
                </div>
              </header>
              <div className={c.cardBody}>
                {leafSections.length > 0 ? (
                  <div className={c.chartBoxTall}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={leafSections.slice(0, 10)}
                        layout="vertical"
                        margin={{ top: 4, right: 18, left: 6, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" horizontal={false} />
                        <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis dataKey="name" type="category" width={104} interval={0} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip content={<CustomTooltip suffix="%" />} cursor={{ fill: 'rgba(2, 98, 167, 0.08)' }} />
                        <Bar dataKey="basari" name="Başarı" radius={[0, 7, 7, 0]} barSize={16}>
                          {leafSections.slice(0, 10).map(item => (
                            <Cell
                              key={item.id}
                              fill={item.basari >= 60 ? '#059669' : item.basari >= 40 ? '#0262a7' : '#e11d48'}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : sections.loading ? (
                  <div className={c.emptyState}>Ders verileri yükleniyor…</div>
                ) : (
                  <div className={c.emptyState}>Ders verisi bulunamadı.</div>
                )}
              </div>
            </section>
          </div>

          {/* 3. Trend / D-Y-B Grafiği + Hızlı Bakış (İlk 5 / Destek) */}
          <div className={c.chartGrid}>
            <section className={c.card}>
              <header className={c.cardHead}>
                <div className={c.cardTitleGroup}>
                  <span className={c.cardIconTile}><TrendingUp size={15} /></span>
                  <div>
                    <h3 className={c.cardTitle}>
                      {trendData.length >= 2 ? 'Sınav Gelişim Trendi' : 'Doğru · Yanlış · Boş Dağılımı'}
                    </h3>
                    <span className={c.cardSub}>
                      {trendData.length >= 2
                        ? `Aynı türdeki son ${trendData.length} sınavın ortalama neti`
                        : 'Ders bazında soru başına ortalama dağılım'}
                    </span>
                  </div>
                </div>
              </header>
              <div className={c.cardBody}>
                {trendData.length >= 2 ? (
                  <div className={c.chartBox}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={trendData} margin={{ top: 10, right: 14, left: -16, bottom: 0 }}>
                        <defs>
                          <linearGradient id="netTrendFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0262a7" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#0262a7" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
                        <XAxis dataKey="name" interval={0} padding={{ left: 10, right: 10 }} tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip content={<CustomTooltip />} />
                        <Area
                          type="monotone"
                          dataKey="net"
                          name="Ortalama Net"
                          stroke="#0262a7"
                          strokeWidth={2.5}
                          fill="url(#netTrendFill)"
                          isAnimationActive={false}
                          dot={{ r: 4, fill: '#0262a7', strokeWidth: 2, stroke: '#fff' }}
                          activeDot={{ r: 6, fill: '#0262a7' }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : comparison.loading || sections.loading ? (
                  <div className={c.emptyState}>Grafik verileri yükleniyor…</div>
                ) : leafSections.length > 0 ? (
                  <div className={c.chartBox}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={leafSections.slice(0, 8)} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                        <XAxis dataKey="name" tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                        <Tooltip content={<CustomTooltip />} />
                        <Bar dataKey="dogru" stackId="a" name="Doğru" fill="#10b981" />
                        <Bar dataKey="yanlis" stackId="a" name="Yanlış" fill="#ef4444" />
                        <Bar dataKey="bos" stackId="a" name="Boş" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <div className={c.emptyState}>Karşılaştırma verisi yok.</div>
                )}
              </div>
            </section>

            <section className={c.card}>
              <header className={c.cardHead}>
                <div className={c.cardTitleGroup}>
                  <span className={c.cardIconTile}><Award size={15} /></span>
                  <div>
                    <h3 className={c.cardTitle}>Hızlı Bakış</h3>
                    <span className={c.cardSub}>Karneyi açmak için öğrenciye tıklayın</span>
                  </div>
                </div>
                <div className={c.miniSeg} role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={quickTab === 'top'}
                    className={`${c.miniSegBtn} ${quickTab === 'top' ? c.miniSegOn : ''}`}
                    onClick={() => setQuickTab('top')}
                  >
                    İlk 5
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={quickTab === 'support'}
                    className={`${c.miniSegBtn} ${quickTab === 'support' ? c.miniSegOn : ''}`}
                    onClick={() => setQuickTab('support')}
                  >
                    Destek 5
                  </button>
                </div>
              </header>
              <div className={c.cardBody}>
                {quickStudents.length > 0 ? (
                  <div className={c.stuList}>
                    {quickStudents.map((st, idx) => (
                      <button
                        key={st.answer_id}
                        type="button"
                        className={c.stuRow}
                        onClick={() => onOpenStudent(st)}
                      >
                        <span className={`${c.stuRank} ${quickTab === 'top' && idx < 3 ? c.stuRankTop : quickTab === 'support' ? c.stuRankWarn : ''}`}>
                          {idx + 1}
                        </span>
                        <WsAvatar src={resolveCoachPhotoUrl(st.profil_foto)} name={st.student_name} size={32} />
                        <span className={c.stuInfo}>
                          <span className={c.stuName}>{st.student_name}</span>
                          <span className={c.stuSub}>{st.sinif || 'Sınıfsız'}</span>
                        </span>
                        <span className={c.stuScore}>
                          <span className={c.stuNet}>{fmt(st.alan_net ?? st.toplam_net)} net</span>
                          {!ayt && <span className={c.stuPuan}>{fmt(st.puan)} puan</span>}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className={c.emptyState}>Öğrenci listesi yükleniyor…</div>
                )}
              </div>
            </section>
          </div>

          {/* 4. Sınıf Sıralaması Bar Listesi */}
          {classBars.length > 1 && (
            <section className={c.card}>
              <header className={c.cardHead}>
                <div className={c.cardTitleGroup}>
                  <span className={c.cardIconTile}><School size={15} /></span>
                  <div>
                    <h3 className={c.cardTitle}>Sınıf Sıralaması</h3>
                    <span className={c.cardSub}>En yüksekten düşüğe ortalama net · tıklayınca sınıf açılır</span>
                  </div>
                </div>
              </header>
              <div className={c.cardBody}>
                <div className={c.clsList}>
                  {classBars.map(cls => (
                    <button key={cls.key} type="button" className={c.clsRow} onClick={() => onOpenClass(cls.key)}>
                      <span className={c.clsName}>{cls.label}</span>
                      <span className={c.clsTrack}>
                        <span
                          className={`${c.clsFill} ${cls.avg >= sum.ortalama_net ? c.clsFillGood : ''}`}
                          style={{ width: `${Math.max(4, (cls.avg / classPeak) * 100)}%` }}
                        />
                      </span>
                      <span className={c.clsMeta}>
                        {fmt(cls.avg)} net <small>({cls.count})</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </section>
          )}

          {/* 5. İnteraktif Ders Karnesi (Tıklayınca Recharts Mini Histogram!) */}
          <LoadState loading={sections.loading} error={sections.error} onRetry={sections.reload} hasData={!!sections.data}>
            {sectionMains.length > 0 && (
              <section className={c.card}>
                <header className={c.cardHead}>
                  <div className={c.cardTitleGroup}>
                    <span className={c.cardIconTile}><BarChart3 size={15} /></span>
                    <div>
                      <h3 className={c.cardTitle}>Ders Karnesi</h3>
                      <span className={c.cardSub}>Satıra tıklayınca o dersin net dağılım grafiği açılır</span>
                    </div>
                  </div>
                </header>
                <div className={c.tableWrap}>
                  <table className={c.secTable}>
                    <thead>
                      <tr>
                        <th>Ders</th>
                        <th className={c.numRight}>Soru</th>
                        <th>D / Y / B Oranı</th>
                        <th className={c.numRight}>Ort. Net</th>
                        <th className={c.numRight}>Başarı</th>
                        <th className={c.numRight}>En Yüksek</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionMains.map(main => {
                        const renderSec = (r: AnalysisSectionItem, sub: boolean) => {
                          const opt = optionalIds.has(r.section_id);
                          const isOpen = openSecId === r.section_id;
                          const canOpen = r.dagilim.length > 0 && !(opt && r.ortalama_dogru + r.ortalama_yanlis === 0);
                          const q = Math.max(1, r.question_count);
                          const okPct = Math.min(100, (r.ortalama_dogru / q) * 100);
                          const badPct = Math.min(100 - okPct, (r.ortalama_yanlis / q) * 100);
                          const emptyPct = Math.max(0, 100 - okPct - badPct);
                          const mastery = r.question_count ? (r.ortalama_net / r.question_count) * 100 : 0;
                          const counted = r.dagilim.reduce((acc, d) => acc + d.count, 0);
                          const neg = Math.max(0, r.student_count - counted);
                          const bins = neg ? [{ label: '0 altı', count: neg }, ...r.dagilim] : r.dagilim;
                          return (
                            <Fragment key={r.section_id}>
                              <tr
                                className={`${canOpen ? c.secRowClick : ''} ${sub ? c.secSubRow : ''}`}
                              >
                                <td>
                                  {canOpen ? (
                                    <button
                                      type="button"
                                      aria-expanded={isOpen}
                                      className={`${c.secNameCell} ${c.secNameBtn}`}
                                      onClick={() => setOpenSecId(isOpen ? null : r.section_id)}
                                    >
                                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                      {r.section_name}
                                      {opt && <span className={c.secTag}>Seçmeli</span>}
                                    </button>
                                  ) : (
                                    <span className={c.secNameCell}>
                                      <span style={{ width: 14 }} />
                                      {r.section_name}
                                      {opt && <span className={c.secTag}>Seçmeli</span>}
                                    </span>
                                  )}
                                </td>
                                <td className={c.numRight}>{r.question_count}</td>
                                <td>
                                  <div className={c.dybBar} title={`Doğru ${fmt1(r.ortalama_dogru)} · Yanlış ${fmt1(r.ortalama_yanlis)} · Boş ${fmt1(Math.max(0, r.question_count - r.ortalama_dogru - r.ortalama_yanlis))}`}>
                                    <span className={c.dybOk} style={{ width: `${okPct}%` }} />
                                    <span className={c.dybBad} style={{ width: `${badPct}%` }} />
                                    <span className={c.dybEmpty} style={{ width: `${emptyPct}%` }} />
                                  </div>
                                </td>
                                <td className={c.numRight}><strong>{fmt(r.ortalama_net)}</strong></td>
                                <td className={c.numRight}>
                                  <span className={`${c.masteryPill} ${mastery >= 60 ? c.mGood : mastery >= 40 ? c.mMid : c.mBad}`}>
                                    {fmtPct(mastery, 0)}
                                  </span>
                                </td>
                                <td className={c.numRight}>{fmt(r.max_net)}</td>
                              </tr>
                              {isOpen && (
                                <tr className={c.miniChartRow}>
                                  <td colSpan={6}>
                                    <div className={c.miniChartBox}>
                                      <ResponsiveContainer width="100%" height="100%">
                                        <BarChart data={bins} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                                          <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" vertical={false} />
                                          <XAxis dataKey="label" tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                                          <YAxis allowDecimals={false} tick={{ fontSize: 10.5, fill: '#64748b' }} axisLine={false} tickLine={false} />
                                          <Tooltip content={<CustomTooltip />} />
                                          <Bar dataKey="count" name="Öğrenci" fill="#0262a7" radius={[5, 5, 0, 0]} maxBarSize={36} />
                                        </BarChart>
                                      </ResponsiveContainer>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        };
                        return (
                          <Fragment key={main.section_id}>
                            {renderSec(main, false)}
                            {subsOf(main.section_id)
                              .filter(sub => norm(sub.section_name) !== norm(main.section_name))
                              .map(sub => renderSec(sub, true))}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </LoadState>
        </div>
      )}
    </LoadState>
  );
}
