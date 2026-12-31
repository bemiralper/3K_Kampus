'use client';

import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AttendanceAnalyticsBreakdownRow,
  AttendanceAnalyticsCounter,
  AttendanceAnalyticsDailyPoint,
  AttendanceAnalyticsHeatmapCell,
} from '@/lib/coaching-api';
import { fmtPct } from './utils';
import styles from './analytics.module.css';

const STATUS_COLORS = {
  present: '#16a36a',
  late: '#f59e0b',
  absent: '#ef4444',
  excused: '#8b5cf6',
  not_at_desk: '#c026d3',
};

const WEEKDAYS = [
  { key: 0, label: 'Pzt' },
  { key: 1, label: 'Sal' },
  { key: 2, label: 'Çar' },
  { key: 3, label: 'Per' },
  { key: 4, label: 'Cum' },
  { key: 5, label: 'Cmt' },
  { key: 6, label: 'Paz' },
];
const PERIODS: Array<{ key: 'morning' | 'afternoon' | 'evening'; label: string }> = [
  { key: 'morning', label: 'Sabah' },
  { key: 'afternoon', label: 'Öğle' },
  { key: 'evening', label: 'Akşam' },
];

function TrendTooltip({
  active,
  payload,
  todayISO,
}: {
  active?: boolean;
  payload?: Array<{ payload: AttendanceAnalyticsDailyPoint }>;
  todayISO?: string;
}) {
  if (!active || !payload?.length) return null;
  const pt = payload[0].payload;
  const isToday = Boolean(todayISO && pt.date === todayISO);
  return (
    <div className={styles.tooltipCard}>
      <div className={styles.tooltipTitle}>
        {pt.label} · {pt.weekday}
        {isToday && (
          <span style={{ marginLeft: 6, fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 999, background: 'rgba(0,97,166,0.14)', color: 'var(--a-primary, #0061a6)' }}>
            Devam eden gün
          </span>
        )}
      </div>
      <div className={styles.tooltipRow}>
        <span><i className={styles.tooltipDot} style={{ background: 'var(--a-primary, #0061a6)' }} />Katılım</span>
        <strong>{fmtPct(pt.rate)}</strong>
      </div>
      <div className={styles.tooltipRow}>
        <span><i className={styles.tooltipDot} style={{ background: STATUS_COLORS.present }} />Var</span>
        <strong>{pt.present}</strong>
      </div>
      <div className={styles.tooltipRow}>
        <span><i className={styles.tooltipDot} style={{ background: STATUS_COLORS.late }} />Geç</span>
        <strong>{pt.late}</strong>
      </div>
      <div className={styles.tooltipRow}>
        <span><i className={styles.tooltipDot} style={{ background: STATUS_COLORS.absent }} />Yok</span>
        <strong>{pt.absent}</strong>
      </div>
      <div className={styles.tooltipRow}>
        <span><i className={styles.tooltipDot} style={{ background: STATUS_COLORS.excused }} />İzinli</span>
        <strong>{pt.excused}</strong>
      </div>
      {pt.not_at_desk > 0 && (
        <div className={styles.tooltipRow}>
          <span><i className={styles.tooltipDot} style={{ background: STATUS_COLORS.not_at_desk }} />Masada Değil</span>
          <strong>{pt.not_at_desk}</strong>
        </div>
      )}
    </div>
  );
}

export function DailyTrendCard({
  series,
  todayISO,
  onSelectDate,
}: {
  series: AttendanceAnalyticsDailyPoint[];
  todayISO?: string;
  onSelectDate?: (iso: string) => void;
}) {
  const handleBarClick = (barData: { payload?: AttendanceAnalyticsDailyPoint; date?: string } | null | undefined) => {
    const iso = barData?.payload?.date || barData?.date;
    if (onSelectDate && iso) onSelectDate(iso);
  };
  const barStyle = onSelectDate ? { cursor: 'pointer' } : undefined;
  const hasOngoingToday = Boolean(todayISO && series.some((pt) => pt.date === todayISO));

  return (
    <section className={styles.panel} aria-label="Günlük devam trendi">
      <div className={styles.panelHead}>
        <div>
          <h2>Günlük devam ve devamsızlık trendi</h2>
          <p>
            {series.length
              ? `${series.length} yoklama günü · detayı görmek için çubuğa tıklayın${hasOngoingToday ? ' · bugünün yoklamaları devam ediyor' : ''}`
              : 'Seçili aralıkta yoklama kaydı yok'}
          </p>
        </div>
        <div className={styles.legendInline}>
          <span className={styles.legendItem}><i className={styles.legendDot} style={{ background: STATUS_COLORS.present }} />Var</span>
          <span className={styles.legendItem}><i className={styles.legendDot} style={{ background: STATUS_COLORS.late }} />Geç</span>
          <span className={styles.legendItem}><i className={styles.legendDot} style={{ background: STATUS_COLORS.absent }} />Yok</span>
          <span className={styles.legendItem}><i className={styles.legendDot} style={{ background: STATUS_COLORS.excused }} />İzinli</span>
          <span className={styles.legendItem}><i className={styles.legendDot} style={{ background: 'var(--a-primary, #0061a6)' }} />Katılım %</span>
        </div>
      </div>
      {!series.length ? (
        <div className={styles.chartEmpty}>Bu tarih aralığında henüz yoklama alınmamış.</div>
      ) : (
        <div className={styles.chartBox}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={series}
              margin={{ top: 10, right: 8, left: -16, bottom: 0 }}
              onClick={(state) => {
                const rawIdx = state?.activeTooltipIndex;
                const idx = typeof rawIdx === 'number' ? rawIdx : Number(rawIdx);
                if (onSelectDate && Number.isInteger(idx) && idx >= 0 && series[idx]) {
                  onSelectDate(series[idx].date);
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.22)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="count"
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                yAxisId="rate"
                orientation="right"
                domain={[0, 100]}
                tickFormatter={(v) => `%${v}`}
                tick={{ fontSize: 11, fill: '#38bdf8' }}
                axisLine={false}
                tickLine={false}
                width={38}
              />
              <Tooltip content={<TrendTooltip todayISO={todayISO} />} />
              <Bar yAxisId="count" dataKey="present" stackId="a" fill={STATUS_COLORS.present} radius={[0, 0, 0, 0]} maxBarSize={28} style={barStyle} onClick={handleBarClick} />
              <Bar yAxisId="count" dataKey="late" stackId="a" fill={STATUS_COLORS.late} maxBarSize={28} style={barStyle} onClick={handleBarClick} />
              <Bar yAxisId="count" dataKey="excused" stackId="a" fill={STATUS_COLORS.excused} maxBarSize={28} style={barStyle} onClick={handleBarClick} />
              <Bar yAxisId="count" dataKey="absent" stackId="a" fill={STATUS_COLORS.absent} radius={[5, 5, 0, 0]} maxBarSize={28} style={barStyle} onClick={handleBarClick} />
              <Line
                yAxisId="rate"
                type="monotone"
                dataKey="rate"
                stroke="#0061a6"
                strokeWidth={2.5}
                dot={{ r: 3.5, fill: '#0061a6', strokeWidth: 2, stroke: '#fff', cursor: onSelectDate ? 'pointer' : 'default' }}
                activeDot={{
                  r: 5.5,
                  cursor: onSelectDate ? 'pointer' : 'default',
                  onClick: (_e: unknown, payload: unknown) => {
                    const p = payload as { payload?: AttendanceAnalyticsDailyPoint } | undefined;
                    if (onSelectDate && p?.payload?.date) onSelectDate(p.payload.date);
                  },
                }}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

export function StatusSourceCard({
  totals,
  sourceCompare,
}: {
  totals: AttendanceAnalyticsCounter;
  sourceCompare: { class: AttendanceAnalyticsCounter; library: AttendanceAnalyticsCounter };
}) {
  const pieData = useMemo(
    () => [
      { name: 'Var', value: totals.present, color: STATUS_COLORS.present },
      { name: 'Geç', value: totals.late, color: STATUS_COLORS.late },
      { name: 'Yok', value: totals.absent, color: STATUS_COLORS.absent },
      { name: 'İzinli', value: totals.excused, color: STATUS_COLORS.excused },
      { name: 'Masada Değil', value: totals.not_at_desk, color: STATUS_COLORS.not_at_desk },
    ].filter((d) => d.value > 0),
    [totals],
  );

  return (
    <section className={styles.panel} aria-label="Durum dağılımı ve kaynak kıyası">
      <div className={styles.panelHead}>
        <div>
          <h2>Durum dağılımı</h2>
          <p>{totals.total.toLocaleString('tr-TR')} toplam yoklama kaydı</p>
        </div>
      </div>
      {!pieData.length ? (
        <div className={styles.chartEmpty}>Kayıt bulunamadı.</div>
      ) : (
        <>
          <div className={styles.donutWrap}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={54}
                  outerRadius={78}
                  paddingAngle={2.5}
                  strokeWidth={0}
                >
                  {pieData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: unknown, name: unknown) => [
                    `${Number(value || 0).toLocaleString('tr-TR')} kayıt`,
                    String(name || ''),
                  ]}
                  contentStyle={{ borderRadius: 10, fontSize: 12 }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className={styles.donutCenter}>
              <strong>{fmtPct(totals.rate)}</strong>
              <span>Katılım oranı</span>
            </div>
          </div>
          <div className={styles.legendInline} style={{ justifyContent: 'center' }}>
            {pieData.map((d) => (
              <span key={d.name} className={styles.legendItem}>
                <i className={styles.legendDot} style={{ background: d.color }} />
                {d.name} · {d.value.toLocaleString('tr-TR')}
              </span>
            ))}
          </div>
        </>
      )}

      <div className={styles.sourceCompare}>
        <div className={styles.compareRow}>
          <div className={styles.compareHead}>
            <span>Sınıf yoklaması ({sourceCompare.class.total.toLocaleString('tr-TR')} kayıt)</span>
            <strong>{fmtPct(sourceCompare.class.rate)}</strong>
          </div>
          <div className={styles.compareTrack}>
            <div
              className={styles.compareFill}
              style={{ width: `${sourceCompare.class.rate ?? 0}%`, background: '#0061a6' }}
            />
          </div>
        </div>
        <div className={styles.compareRow}>
          <div className={styles.compareHead}>
            <span>Kütüphane ({sourceCompare.library.total.toLocaleString('tr-TR')} kayıt)</span>
            <strong>{fmtPct(sourceCompare.library.rate)}</strong>
          </div>
          <div className={styles.compareTrack}>
            <div
              className={styles.compareFill}
              style={{ width: `${sourceCompare.library.rate ?? 0}%`, background: '#7c3aed' }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

type BreakdownTab = 'by_class' | 'by_library' | 'by_coach';

export function BreakdownCard({
  breakdown,
  onPick,
}: {
  breakdown: {
    by_class: AttendanceAnalyticsBreakdownRow[];
    by_library: AttendanceAnalyticsBreakdownRow[];
    by_coach: AttendanceAnalyticsBreakdownRow[];
  };
  onPick?: (kind: BreakdownTab, id: number | string | null) => void;
}) {
  const [tab, setTab] = useState<BreakdownTab>('by_class');
  const showCoachTab = (breakdown.by_coach ?? []).length > 1;
  const effectiveTab: BreakdownTab = tab === 'by_coach' && !showCoachTab ? 'by_class' : tab;
  const rows = (breakdown[effectiveTab] ?? []).slice(0, 10);

  return (
    <section className={styles.panel} aria-label="Grup karşılaştırması">
      <div className={styles.panelHead}>
        <div>
          <h2>Katılım oranı karşılaştırması</h2>
          <p>En düşük katılımdan yükseğe · süzmek için çubuğa tıklayın</p>
        </div>
        <div className={styles.seg} role="tablist" aria-label="Kırılım türü">
          <button type="button" role="tab" className={styles.segBtn} aria-selected={effectiveTab === 'by_class'} onClick={() => setTab('by_class')}>Sınıf</button>
          <button type="button" role="tab" className={styles.segBtn} aria-selected={effectiveTab === 'by_library'} onClick={() => setTab('by_library')}>Salon</button>
          {showCoachTab && (
            <button type="button" role="tab" className={styles.segBtn} aria-selected={effectiveTab === 'by_coach'} onClick={() => setTab('by_coach')}>Koç</button>
          )}
        </div>
      </div>

      {!rows.length ? (
        <div className={styles.chartEmpty}>Bu kırılımda veri yok.</div>
      ) : (
        <div className={styles.chartBox} style={{ height: Math.max(210, rows.length * 32) }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={rows.map((r) => ({ ...r, rateVal: r.rate ?? 0 }))}
              layout="vertical"
              margin={{ top: 4, right: 24, left: 6, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" horizontal={false} />
              <XAxis
                type="number"
                domain={[0, 100]}
                tickFormatter={(v) => `%${v}`}
                tick={{ fontSize: 11, fill: '#94a3b8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                type="category"
                dataKey="name"
                width={142}
                tick={{ fontSize: 11, fill: '#64748b' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                formatter={(val: unknown, _name: unknown, item: { payload?: AttendanceAnalyticsBreakdownRow }) => {
                  const row = item?.payload;
                  return [
                    `${fmtPct(row?.rate)} · ${row?.absent_days ?? 0} devamsız gün · ${row?.students ?? 0} öğrenci`,
                    'Katılım',
                  ];
                }}
                contentStyle={{ borderRadius: 10, fontSize: 12 }}
              />
              <Bar
                dataKey="rateVal"
                radius={[0, 6, 6, 0]}
                maxBarSize={18}
                onClick={(barData) => {
                  const id = barData?.payload?.id ?? null;
                  if (onPick && id !== null) onPick(effectiveTab, id);
                }}
                style={{ cursor: onPick ? 'pointer' : 'default' }}
              >
                {rows.map((r) => {
                  const rate = r.rate ?? 100;
                  const fill = rate < 80 ? '#ef4444' : rate < 90 ? '#f59e0b' : '#16a36a';
                  return <Cell key={String(r.id ?? r.name)} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function heatLevel(cell: AttendanceAnalyticsHeatmapCell | undefined): string {
  if (!cell || cell.total === 0) return 'none';
  const r = cell.absent_rate;
  if (r === 0) return '0';
  if (r < 8) return '1';
  if (r < 15) return '2';
  if (r < 25) return '3';
  return '4';
}

export function WeekdayHeatmapCard({
  heatmap,
}: {
  heatmap: AttendanceAnalyticsHeatmapCell[];
}) {
  const byKey = useMemo(() => {
    const map = new Map<string, AttendanceAnalyticsHeatmapCell>();
    heatmap.forEach((c) => map.set(`${c.weekday}:${c.period}`, c));
    return map;
  }, [heatmap]);

  const activeTotal = heatmap.reduce((acc, c) => acc + c.total, 0);

  return (
    <section className={styles.panel} aria-label="Gün ve periyot ısı haritası">
      <div className={styles.panelHead}>
        <div>
          <h2>Gün × Periyot yoğunluk haritası</h2>
          <p>Hangi gün ve oturumda devamsızlık yoğun?</p>
        </div>
      </div>
      {activeTotal === 0 ? (
        <div className={styles.chartEmpty}>Periyot bazlı kayıt bulunamadı.</div>
      ) : (
        <>
          <div className={styles.heatmapGrid}>
            <span />
            {PERIODS.map((p) => (
              <span key={p.key} className={styles.hmColHead}>{p.label}</span>
            ))}
            {WEEKDAYS.map((wd) => (
              <div key={wd.key} style={{ display: 'contents' }}>
                <span className={styles.hmRowHead}>{wd.label}</span>
                {PERIODS.map((p) => {
                  const cell = byKey.get(`${wd.key}:${p.key}`);
                  const level = heatLevel(cell);
                  const title = cell && cell.total > 0
                    ? `${wd.label} ${p.label}: %${cell.absent_rate} devamsızlık (${cell.absent} yok / ${cell.total} kayıt · ${cell.late} geç)`
                    : `${wd.label} ${p.label}: kayıt yok`;
                  return (
                    <div
                      key={`${wd.key}:${p.key}`}
                      className={styles.hmCell}
                      data-level={level}
                      title={title}
                    >
                      {cell && cell.total > 0 ? (
                        <>
                          <span>%{cell.absent_rate.toFixed(0)}</span>
                          <small>{cell.absent}/{cell.total}</small>
                        </>
                      ) : (
                        <span>—</span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          <div className={styles.hmLegend}>
            <span>Az</span>
            <i className={styles.hmSwatch} data-level="1" />
            <i className={styles.hmSwatch} data-level="2" />
            <i className={styles.hmSwatch} data-level="3" />
            <i className={styles.hmSwatch} data-level="4" />
            <span>Yoğun</span>
          </div>
        </>
      )}
    </section>
  );
}
