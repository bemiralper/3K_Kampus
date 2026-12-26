'use client';

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3, TrendingUp } from 'lucide-react';
import { useAdminTheme } from '@/hooks/useAdminTheme';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import {
  fmtCompactMoney,
  fmtMoney,
  fmtNum,
  type GelirGiderPoint,
  type KayitAkisiPoint,
} from '@/lib/admin-dashboard-api';

interface TooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  fill?: string;
}

function CustomTooltip({
  active,
  payload,
  label,
  money,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  money?: boolean;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="cmd-tip">
      {label !== undefined && label !== '' && <div className="cmd-tip__label">{label}</div>}
      {payload.map((entry) => (
        <div key={entry.name} className="cmd-tip__row">
          <i className="cmd-tip__dot" style={{ backgroundColor: entry.color || entry.fill }} />
          <span>{entry.name}</span>
          <strong>{money ? fmtMoney(Number(entry.value ?? 0)) : fmtNum(Number(entry.value ?? 0))}</strong>
        </div>
      ))}
    </div>
  );
}

function shortMonthTick(value: string): string {
  return String(value || '').split(' ')[0];
}

export function GelirGiderChart({ data }: { data: GelirGiderPoint[] }) {
  const { isDark } = useAdminTheme();
  const isNarrow = useMediaQuery('(max-width: 640px)');
  const hasData = data.some((d) => d.gelir > 0 || d.gider > 0);

  const incomeColor = isDark ? '#38bdf8' : '#0262a7';
  const expenseColor = isDark ? '#64748b' : '#a5abb7';
  const gridColor = isDark ? '#2b3442' : '#dde3ee';
  const tickColor = isDark ? '#94a3b8' : '#64748b';

  return (
    <article className="cmd-card cmd-chart-card">
      <header className="cmd-chart-card__head">
        <div>
          <h2 className="cmd-card__title">Gelir / Tahsilat ve Gider</h2>
          <p className="cmd-card__subtitle">Son 12 ayın nakit bazlı karşılaştırması</p>
        </div>
        <div className="cmd-legend">
          <span>
            <i style={{ backgroundColor: incomeColor }} />
            Tahsilat
          </span>
          <span>
            <i style={{ backgroundColor: expenseColor }} />
            Gider
          </span>
        </div>
      </header>

      {!hasData ? (
        <div className="cmd-chart-empty">
          <BarChart3 size={28} strokeWidth={1.6} aria-hidden="true" />
          <p>Son 12 ay için gelir veya gider hareketi bulunamadı.</p>
        </div>
      ) : (
        <div className="cmd-chart-wrap">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 520, height: 250 }}>
            <BarChart
              data={data}
              margin={{ top: 10, right: 20, left: -2, bottom: 0 }}
              barGap={3}
              barCategoryGap="24%"
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
              <XAxis
                dataKey="label"
                tickFormatter={shortMonthTick}
                tick={{ fontSize: 11, fill: tickColor }}
                interval={isNarrow ? 1 : 0}
                minTickGap={10}
                tickMargin={8}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: tickColor }}
                width={46}
                tickFormatter={(v: number) => fmtCompactMoney(v)}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                content={<CustomTooltip money />}
                cursor={{ fill: isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(2, 98, 167, 0.05)' }}
              />
              <Bar dataKey="gelir" name="Tahsilat" fill={incomeColor} radius={[5, 5, 0, 0]} maxBarSize={18} />
              <Bar dataKey="gider" name="Gider" fill={expenseColor} radius={[5, 5, 0, 0]} maxBarSize={18} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </article>
  );
}

export function KayitAkisiChart({ data, spanFull }: { data: KayitAkisiPoint[]; spanFull?: boolean }) {
  const { isDark } = useAdminTheme();
  const isNarrow = useMediaQuery('(max-width: 640px)');
  const hasData = data.some((d) => d.yeni > 0 || d.ayrilan > 0);

  const newColor = isDark ? '#38bdf8' : '#0262a7';
  const exitColor = isDark ? '#ffb4ab' : '#ba1a1a';
  const gridColor = isDark ? '#2b3442' : '#dde3ee';
  const tickColor = isDark ? '#94a3b8' : '#64748b';
  const dotStroke = isDark ? '#161b22' : '#ffffff';

  return (
    <article className={`cmd-card cmd-chart-card${spanFull ? ' cmd-chart-card--full' : ''}`}>
      <header className="cmd-chart-card__head">
        <div>
          <h2 className="cmd-card__title">Kayıt Akışı</h2>
          <p className="cmd-card__subtitle">Son 12 ay yeni kayıt ve pasife alınan öğrenciler</p>
        </div>
        <div className="cmd-legend">
          <span>
            <i style={{ backgroundColor: newColor }} />
            Yeni Kayıt
          </span>
          <span>
            <i style={{ backgroundColor: exitColor }} />
            Ayrılan
          </span>
        </div>
      </header>

      {!hasData ? (
        <div className="cmd-chart-empty">
          <TrendingUp size={28} strokeWidth={1.6} aria-hidden="true" />
          <p>Son 12 ay için kayıt hareketi bulunamadı.</p>
        </div>
      ) : (
        <div className="cmd-chart-wrap">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} initialDimension={{ width: 520, height: 250 }}>
            <ComposedChart data={data} margin={{ top: 10, right: 28, left: -10, bottom: 0 }}>
              <defs>
                <linearGradient id="cmdNewEnrollGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={newColor} stopOpacity={isDark ? 0.28 : 0.2} />
                  <stop offset="100%" stopColor={newColor} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
              <XAxis
                dataKey="label"
                tickFormatter={shortMonthTick}
                tick={{ fontSize: 11, fill: tickColor }}
                interval={isNarrow ? 1 : 0}
                minTickGap={10}
                tickMargin={8}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: tickColor }}
                width={38}
                allowDecimals={false}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip content={<CustomTooltip />} />
              <Area
                type="monotone"
                dataKey="yeni"
                name="Yeni Kayıt"
                stroke={newColor}
                strokeWidth={2.5}
                fill="url(#cmdNewEnrollGrad)"
                dot={{ r: 3, fill: newColor, stroke: dotStroke, strokeWidth: 1.5 }}
                activeDot={{ r: 5 }}
              />
              <Line
                type="monotone"
                dataKey="ayrilan"
                name="Ayrılan / Pasif"
                stroke={exitColor}
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={{ r: 2.5, fill: exitColor, stroke: dotStroke, strokeWidth: 1 }}
                activeDot={{ r: 4.5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </article>
  );
}
