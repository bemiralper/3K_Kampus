'use client';

import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Download, Scale, Search, Users, X } from 'lucide-react';
import { leafExamSections } from '../../../../components/olcme/section-ranges';
import type { ExamDetail, StudentAnalysis } from '../../../../components/olcme/types';
import c from '../../../../components/olcme/workspace/stages/analysis/classesStudio.module.css';
import { LoadState, SortTh, type SortDir } from './analysis-ui';
import { avg, fmt, fmtPct, mainSections, median, NO_CLASS, norm, toneVsAvg } from './analysis-utils';
import type { Resource } from './AnalysisTab';

interface Props {
  exam: ExamDetail;
  students: Resource<StudentAnalysis[]>;
  successThreshold: number | null;
  onOpenClass: (key: string) => void;
}

type KindFilter = 'all' | 'school' | 'program' | 'none';
type Layout = 'testler' | 'dersler';
type SortKey = 'label' | 'count' | 'net' | 'median' | 'puan' | 'success' | `sec:${number}`;

interface Group {
  key: string;
  label: string;
  kind: Exclude<KindFilter, 'all'>;
  count: number;
  net: number;
  puan: number;
  median: number;
  max: number;
  min: number;
  success: number | null;
  sections: Record<number, number | null>;
}

function classifyGroup(label: string, key: string): Exclude<KindFilter, 'all'> {
  if (key === NO_CLASS) return 'none';
  const low = norm(label);
  if (low.includes('kutuphane') || low.includes('deneme kulub') || low.includes('gunu birlik')) return 'program';
  return 'school';
}

function csvSafe(v: string | number | null | undefined) {
  const s = v == null ? '' : String(v);
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export default function AnalysisClasses({ exam, students, successThreshold, onOpenClass }: Props) {
  const ayt = exam.exam_type === 'YKS_AYT' || exam.exam_type === 'AYT_11';
  const tests = useMemo(() => mainSections(exam.sections), [exam.sections]);
  const leaves = useMemo(() => leafExamSections(exam.sections), [exam.sections]);

  const [layout, setLayout] = useState<Layout>('testler');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('net');
  const [sortDir, setSortDir] = useState<SortDir>('desc');

  const cols = layout === 'testler' ? tests : leaves;

  const { allGroups, overall, unmatched } = useMemo(() => {
    const rows = (students.data ?? []).filter(st => st.student_id);
    const build = (key: string, label: string, list: StudentAnalysis[]): Group => {
      const nets = list.map(st => st.alan_net ?? st.toplam_net);
      const sections: Record<number, number | null> = {};
      for (const sec of [...tests, ...leaves]) {
        const vals = list
          .map(st => st.section_details.find(d => d.section_id === sec.id))
          .filter((d): d is NonNullable<typeof d> => !!d && (!ayt || d.correct + d.wrong > 0))
          .map(d => d.net);
        sections[sec.id] = vals.length ? avg(vals) : null;
      }
      return {
        key,
        label,
        kind: classifyGroup(label, key),
        count: list.length,
        net: avg(nets),
        puan: avg(list.map(st => st.puan)),
        median: median(nets),
        max: nets.length ? Math.max(...nets) : 0,
        min: nets.length ? Math.min(...nets) : 0,
        success: !ayt && successThreshold
          ? (list.filter(st => st.toplam_net >= successThreshold).length / Math.max(1, list.length)) * 100
          : null,
        sections,
      };
    };
    const byClass = new Map<string, StudentAnalysis[]>();
    for (const st of rows) {
      const key = st.sinif || NO_CLASS;
      if (!byClass.has(key)) byClass.set(key, []);
      byClass.get(key)!.push(st);
    }
    return {
      allGroups: [...byClass.entries()].map(([key, list]) => build(key, key === NO_CLASS ? 'Sınıfsız' : key, list)),
      overall: build('', 'Tüm öğrenciler', rows),
      unmatched: (students.data ?? []).length - rows.length,
    };
  }, [students.data, tests, leaves, ayt, successThreshold]);

  const counts = useMemo(() => ({
    all: allGroups.length,
    school: allGroups.filter(g => g.kind === 'school').length,
    program: allGroups.filter(g => g.kind === 'program').length,
    none: allGroups.filter(g => g.kind === 'none').length,
  }), [allGroups]);

  const filtered = useMemo(() => {
    const q = norm(search);
    return allGroups.filter(g => {
      if (kindFilter !== 'all' && g.kind !== kindFilter) return false;
      if (q && !norm(g.label).includes(q)) return false;
      return true;
    });
  }, [allGroups, kindFilter, search]);

  const sorted = useMemo(() => {
    const value = (g: Group): number | string => {
      if (sortKey === 'label') return g.label;
      if (sortKey === 'count') return g.count;
      if (sortKey === 'net') return g.net;
      if (sortKey === 'median') return g.median;
      if (sortKey === 'puan') return g.puan;
      if (sortKey === 'success') return g.success ?? -1;
      return g.sections[Number(sortKey.slice(4))] ?? -999;
    };
    return [...filtered].sort((x, y) => {
      const vx = value(x);
      const vy = value(y);
      const cmp = typeof vx === 'string' ? vx.localeCompare(String(vy), 'tr') : vx - (vy as number);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filtered, sortKey, sortDir]);

  const chartData = useMemo(
    () => [...filtered]
      .sort((a, b) => b.net - a.net)
      .slice(0, 12)
      .map(g => ({
        key: g.key,
        name: g.label.length > 16 ? `${g.label.slice(0, 15)}…` : g.label,
        fullName: g.label,
        net: Number(g.net.toFixed(2)),
        count: g.count,
        tone: toneVsAvg(g.net, overall.net),
      })),
    [filtered, overall.net],
  );

  const summary = useMemo(() => {
    if (!filtered.length) return null;
    const byNet = [...filtered].sort((a, b) => b.net - a.net);
    const best = byNet[0];
    const worst = byNet[byNet.length - 1];
    return {
      best,
      worst,
      spread: best.net - worst.net,
      totalStudents: filtered.reduce((sum, g) => sum + g.count, 0),
    };
  }, [filtered]);

  const peak = Math.max(1, ...filtered.map(g => g.net), overall.net);

  const onSort = (k: SortKey) => {
    if (k === sortKey) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(k);
    setSortDir(k === 'label' ? 'asc' : 'desc');
  };

  const toneClass = (v: number | null, ref: number | null) => {
    if (v == null || ref == null) return undefined;
    const t = toneVsAvg(v, ref);
    return t > 0 ? c.heatUp : t < 0 ? c.heatDown : undefined;
  };

  const barToneCls = (v: number) => {
    const t = toneVsAvg(v, overall.net);
    return t > 0 ? c.barGood : t < 0 ? c.barBad : c.barMid;
  };

  const diffTip = (v: number | null, ref: number | null, secName: string) => {
    if (v == null || ref == null || !ref) return undefined;
    const d = v - ref;
    const pct = Math.round((d / Math.abs(ref)) * 100);
    return `${secName}: ${fmt(v)} net (kurum ${fmt(ref)}, ${d >= 0 ? '+' : ''}${fmt(d)} / ${pct >= 0 ? '+' : ''}%${pct})`;
  };

  const exportCsv = () => {
    const headers = ['Sınıf / Grup', 'Öğrenci', 'Ort. Net', 'Medyan', 'En Yüksek', 'En Düşük', 'Ort. Puan'];
    if (!ayt && successThreshold != null) headers.push('Başarı (%)');
    for (const sec of cols) headers.push(sec.name);
    const lines = [headers.map(csvSafe).join(';')];
    for (const g of sorted) {
      const row: (string | number)[] = [g.label, g.count, fmt(g.net), fmt(g.median), fmt(g.max), fmt(g.min), fmt(g.puan)];
      if (!ayt && successThreshold != null) row.push(fmt(g.success ?? 0, 1));
      for (const sec of cols) row.push(g.sections[sec.id] != null ? fmt(g.sections[sec.id]) : '');
      lines.push(row.map(csvSafe).join(';'));
    }
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${exam.name}_Sinif_Analizi.csv`.replace(/\s+/g, '_');
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <LoadState loading={students.loading} error={students.error} onRetry={students.reload} hasData={!!students.data}>
      <div className={c.wrap}>
        {summary && (
          <div className={c.kpiGrid}>
            <div className={c.kpiCard}>
              <span className={`${c.kpiIcon} ${c.kpiIconGood}`}><ArrowUpRight size={17} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>En Yüksek Grup</span>
                <span className={c.kpiVal}>{fmt(summary.best.net)}</span>
                <span className={c.kpiSub}>{summary.best.label} ({summary.best.count} öğr.)</span>
              </div>
            </div>
            <div className={c.kpiCard}>
              <span className={`${c.kpiIcon} ${c.kpiIconWarn}`}><ArrowDownRight size={17} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>En Düşük Grup</span>
                <span className={c.kpiVal}>{fmt(summary.worst.net)}</span>
                <span className={c.kpiSub}>{summary.worst.label} ({summary.worst.count} öğr.)</span>
              </div>
            </div>
            <div className={c.kpiCard}>
              <span className={c.kpiIcon}><Scale size={17} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>Grup Makası</span>
                <span className={c.kpiVal}>{fmt(summary.spread)}</span>
                <span className={c.kpiSub}>Kurum ort. {fmt(overall.net)} net</span>
              </div>
            </div>
            <div className={c.kpiCard}>
              <span className={c.kpiIcon}><Users size={17} /></span>
              <div className={c.kpiMeta}>
                <span className={c.kpiLabel}>Kapsam</span>
                <span className={c.kpiVal}>{filtered.length} grup</span>
                <span className={c.kpiSub}>{summary.totalStudents} eşleşmiş öğrenci</span>
              </div>
            </div>
          </div>
        )}

        {chartData.length > 1 && (
          <section className={c.chartCard}>
            <div className={c.chartHead}>
              <div>
                <h3 className={c.chartTitle}>Sınıf / Grup Net Karşılaştırması</h3>
                <span className={c.chartSub}>Çubuğa tıklayarak o grubun öğrencilerini açabilirsiniz · Kesik çizgi: Kurum ortalaması ({fmt(overall.net)})</span>
              </div>
            </div>
            <div className={c.chartBox} style={{ height: Math.max(210, Math.min(340, chartData.length * 28 + 36)) }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ top: 6, right: 20, left: 6, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--ws-border)" />
                  <XAxis type="number" tick={{ fontSize: 11, fill: 'var(--ws-muted)' }} axisLine={false} tickLine={false} />
                  <YAxis type="category" dataKey="name" width={118} tick={{ fontSize: 11, fill: 'var(--ws-text)' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(2, 98, 167, 0.06)' }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload as typeof chartData[number];
                      return (
                        <div className={c.chartTip}>
                          <strong>{d.fullName}</strong>
                          <div>{fmt(d.net)} net · {d.count} öğrenci</div>
                        </div>
                      );
                    }}
                  />
                  <ReferenceLine x={overall.net} stroke="#0262a7" strokeDasharray="4 4" strokeWidth={1.5} />
                  <Bar
                    dataKey="net"
                    radius={[0, 6, 6, 0]}
                    barSize={16}
                    isAnimationActive={false}
                    style={{ cursor: 'pointer' }}
                    onClick={entry => { if (entry?.key != null) onOpenClass(String(entry.key)); }}
                  >
                    {chartData.map(item => (
                      <Cell
                        key={item.key}
                        fill={item.tone > 0 ? '#16a34a' : item.tone < 0 ? '#dc2626' : '#0262a7'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        <section className={c.panel}>
          <div className={c.toolbar}>
            <div className={c.searchBox}>
              <Search size={14} />
              <input
                type="text"
                role="searchbox"
                placeholder="Sınıf veya program ara…"
                value={search}
                onChange={e => setSearch(e.target.value)}
                aria-label="Sınıf ara"
              />
              {search && (
                <button type="button" className={c.searchClear} onClick={() => setSearch('')} aria-label="Temizle">
                  <X size={11} />
                </button>
              )}
            </div>

            <div className={c.layoutTabs} role="tablist" aria-label="Ders kırılımı">
              <button type="button" role="tab" aria-selected={layout === 'testler'} className={`${c.layoutTab} ${layout === 'testler' ? c.layoutTabOn : ''}`} onClick={() => setLayout('testler')}>
                Testler
              </button>
              <button type="button" role="tab" aria-selected={layout === 'dersler'} className={`${c.layoutTab} ${layout === 'dersler' ? c.layoutTabOn : ''}`} onClick={() => setLayout('dersler')}>
                Dersler
              </button>
            </div>

            <div className={c.chips}>
              <button type="button" className={kindFilter === 'all' ? c.chipOn : c.chip} onClick={() => setKindFilter('all')}>Tümü {counts.all}</button>
              {counts.school > 0 && (
                <button type="button" className={kindFilter === 'school' ? c.chipOn : c.chip} onClick={() => setKindFilter('school')}>Sınıflar {counts.school}</button>
              )}
              {counts.program > 0 && (
                <button type="button" className={kindFilter === 'program' ? c.chipOn : c.chip} onClick={() => setKindFilter('program')}>Kütüphane / Kulüp {counts.program}</button>
              )}
              {counts.none > 0 && (
                <button type="button" className={kindFilter === 'none' ? c.chipOn : c.chip} onClick={() => setKindFilter('none')}>Sınıfsız {counts.none}</button>
              )}
            </div>

            <button type="button" className={c.btnGhost} onClick={exportCsv} disabled={!sorted.length}>
              <Download size={13} />
              CSV
            </button>
          </div>

          {sorted.length === 0 ? (
            <div className={c.empty}>Filtreye uyan sınıf veya program yok.</div>
          ) : (
            <div className={c.tableContainer}>
              <div className={c.tableWrap}>
                <table className={c.table}>
                  <thead>
                    <tr>
                      <SortTh k="label" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.thSticky}>Sınıf / Grup</SortTh>
                      <SortTh k="count" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num}>Öğr.</SortTh>
                      <SortTh k="net" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num}>{ayt ? 'Ort. alan neti' : 'Ort. net'}</SortTh>
                      <SortTh k="median" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num} title="Ortanca net (üzerine gelince min–max)">Medyan</SortTh>
                      <SortTh k="puan" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num}>Ort. puan</SortTh>
                      {!ayt && successThreshold != null && (
                        <SortTh k="success" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num} title={`${successThreshold} ve üstü net yapanların oranı`}>
                          Başarı
                        </SortTh>
                      )}
                      {cols.map(sec => (
                        <SortTh key={sec.id} k={`sec:${sec.id}` as SortKey} sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={c.num} title={`${sec.name} · ${sec.question_count} soru`}>
                          {sec.name}
                        </SortTh>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sorted.map(g => (
                      <tr key={g.key} onClick={() => onOpenClass(g.key)}>
                        <td className={c.tdSticky}>{g.label}</td>
                        <td className={c.num}>{g.count}</td>
                        <td className={c.num}>
                          <div className={c.netCell}>
                            <span className={c.barTrack}>
                              <span className={`${c.barFill} ${barToneCls(g.net)}`} style={{ width: `${Math.max(4, (g.net / peak) * 100)}%` }} />
                            </span>
                            <strong>{fmt(g.net)}</strong>
                          </div>
                        </td>
                        <td className={c.num} title={`En yüksek: ${fmt(g.max)} · En düşük: ${fmt(g.min)}`}>{fmt(g.median)}</td>
                        <td className={c.num}>{fmt(g.puan)}</td>
                        {!ayt && successThreshold != null && <td className={c.num}>{fmtPct(g.success ?? 0)}</td>}
                        {cols.map(sec => (
                          <td
                            key={sec.id}
                            className={`${c.num} ${toneClass(g.sections[sec.id], overall.sections[sec.id]) ?? ''}`}
                            title={diffTip(g.sections[sec.id], overall.sections[sec.id], sec.name)}
                          >
                            {g.sections[sec.id] != null ? fmt(g.sections[sec.id]) : '—'}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className={c.tdSticky}>{overall.label}</td>
                      <td className={c.num}>{overall.count}</td>
                      <td className={c.num}>
                        <div className={c.netCell}>
                          <span className={c.barTrack}>
                            <span className={`${c.barFill} ${c.barMid}`} style={{ width: `${Math.max(4, (overall.net / peak) * 100)}%` }} />
                          </span>
                          <strong>{fmt(overall.net)}</strong>
                        </div>
                      </td>
                      <td className={c.num} title={`En yüksek: ${fmt(overall.max)} · En düşük: ${fmt(overall.min)}`}>{fmt(overall.median)}</td>
                      <td className={c.num}>{fmt(overall.puan)}</td>
                      {!ayt && successThreshold != null && <td className={c.num}>{fmtPct(overall.success ?? 0)}</td>}
                      {cols.map(sec => (
                        <td key={sec.id} className={c.num}>{overall.sections[sec.id] != null ? fmt(overall.sections[sec.id]) : '—'}</td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className={c.mobileList}>
                {sorted.map(g => (
                  <article key={g.key} className={c.mCard} onClick={() => onOpenClass(g.key)}>
                    <div className={c.mTop}>
                      <span className={c.mTitle}>{g.label}</span>
                      <span className={c.mNet}>{fmt(g.net)} net</span>
                    </div>
                    <span className={c.mTrack}>
                      <span className={`${c.barFill} ${barToneCls(g.net)}`} style={{ width: `${Math.max(4, (g.net / peak) * 100)}%` }} />
                    </span>
                    <div className={c.mMeta}>
                      <span>{g.count} öğrenci · Puan {fmt(g.puan)}</span>
                      <span>Med. {fmt(g.median)} ({fmt(g.min)}–{fmt(g.max)})</span>
                      {!ayt && successThreshold != null && <span>Başarı {fmtPct(g.success ?? 0)}</span>}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          <p className={c.footHint}>
            Yeşil ve kırmızı hücreler kurum ortalamasından en az %10 yüksek veya düşük olanlardır; üzerine gelince tam fark görünür.
            {unmatched > 0 ? ` Eşleşmemiş ${unmatched} kayıt sınıf hesabına katılmadı.` : ''}
          </p>
        </section>
      </div>
    </LoadState>
  );
}
