'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  ArrowDownRight,
  ArrowUpRight,
  Award,
  BarChart3,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Eye,
  EyeOff,
  Flame,
  Layers,
  Radar,
  Search,
  Sparkles,
  Target,
  Ticket,
  TrendingUp,
  Trophy,
} from 'lucide-react';
import {
  studentPortalApi,
  type ExamDetailResponse,
  type ExamOverviewItem,
  type ExamsOverviewResponse,
} from '@/lib/student-portal-api';
import { fetchPortalCached, getCachedPortalData } from '@/lib/student-portal-cache';
import { useStudentPortal } from '@/lib/student-portal-context';

type RangeWindow = '10' | '20' | 'ALL';
type ArchiveSort = 'newest' | 'best_net' | 'best_rank';
type ExamPageSection = 'overview' | 'heatmap';
type HeatmapFilter = 'all' | 'weak';

interface MetricOption {
  key: string;
  label: string;
  isGroup: boolean;
  color: string;
}

const CANONICAL_SUBJECT_ORDER: Array<[string, number]> = [
  ['türkçe', 10],
  ['temel matematik', 20],
  ['matematik', 21],
  ['geometri', 22],
  ['sosyal bilimler', 30],
  ['tde-sosyal bilimler-1', 31],
  ['türk dili ve edebiyatı', 32],
  ['edebiyat', 32],
  ['tarih-1', 33],
  ['tarih', 33],
  ['coğrafya-1', 34],
  ['coğrafya', 34],
  ['felsefe grubu', 35],
  ['felsefe', 35],
  ['din kültürü ve ahlak bilgisi', 36],
  ['din kültürü', 36],
  ['sosyal bilimler-2', 37],
  ['tarih-2', 38],
  ['coğrafya-2', 39],
  ['fen bilimleri', 40],
  ['fizik', 41],
  ['kimya', 42],
  ['biyoloji', 43],
  ['yabancı dil', 50],
  ['ingilizce', 51],
];

function canonicalSubjectRank(name: string): number {
  const cleaned = name
    .replace(/^(tyt|ayt|lgs|ydt)\s*[·\-–:]\s*/i, '')
    .trim()
    .toLocaleLowerCase('tr-TR');
  for (const [token, rank] of CANONICAL_SUBJECT_ORDER) {
    if (cleaned === token || cleaned.startsWith(`${token} (`)) return rank;
  }
  for (const [token, rank] of CANONICAL_SUBJECT_ORDER) {
    if (cleaned.includes(token)) return rank + 0.5;
  }
  return 999;
}

function compareSubjectsCanonical(a: string, b: string): number {
  const ra = canonicalSubjectRank(a);
  const rb = canonicalSubjectRank(b);
  if (ra !== rb) return ra - rb;
  return a.localeCompare(b, 'tr');
}

interface TrackCounts {
  correct: number;
  wrong: number;
  empty: number;
}

function computeTrackCounts(
  sections:
    | Array<{
        is_parent_group?: boolean;
        alana_dahil?: boolean;
        is_optional_unattempted?: boolean;
        source?: string;
        correct: number;
        wrong: number;
        empty: number;
      }>
    | undefined,
  fallback: { total_correct: number; total_wrong: number; total_empty: number },
  excludeSource?: string,
): TrackCounts {
  if (!sections || sections.length === 0) {
    return {
      correct: fallback.total_correct,
      wrong: fallback.total_wrong,
      empty: fallback.total_empty,
    };
  }
  const ownLeafs = sections.filter(
    (s) =>
      !s.is_parent_group &&
      s.alana_dahil !== false &&
      !s.is_optional_unattempted &&
      (!excludeSource || s.source !== excludeSource),
  );
  if (ownLeafs.length === 0) {
    return {
      correct: fallback.total_correct,
      wrong: fallback.total_wrong,
      empty: fallback.total_empty,
    };
  }
  return ownLeafs.reduce<TrackCounts>(
    (acc, s) => ({
      correct: acc.correct + (s.correct || 0),
      wrong: acc.wrong + (s.wrong || 0),
      empty: acc.empty + (s.empty || 0),
    }),
    { correct: 0, wrong: 0, empty: 0 },
  );
}

function computeNiceYAxis(
  rawMin: number,
  rawMax: number,
  isScore: boolean,
): { minVal: number; maxVal: number; ticks: number[] } {
  const floorCap = isScore ? 100 : -5;
  const roughSpan = Math.max(4, rawMax - rawMin);
  const pad = Math.max(isScore ? 15 : 2, roughSpan * 0.16);
  const targetMin = Math.max(floorCap, rawMin - pad);
  const targetMax = rawMax + pad;
  const targetSpan = Math.max(4, targetMax - targetMin);

  const candidates = isScore ? [10, 20, 25, 50, 100] : [1, 2, 5, 10, 15, 20, 25, 30];
  let step = candidates[candidates.length - 1];
  for (const c of candidates) {
    if (targetSpan / c <= 4.5) {
      step = c;
      break;
    }
  }

  let minVal = Math.floor(targetMin / step) * step;
  if (minVal < floorCap) minVal = Math.ceil(floorCap / step) * step;
  let maxVal = Math.ceil(targetMax / step) * step;
  if (maxVal <= minVal) maxVal = minVal + step * 3;

  const ticks: number[] = [];
  for (let v = minVal; v <= maxVal + 0.001; v += step) {
    ticks.push(Math.round(v * 100) / 100);
  }
  return { minVal, maxVal, ticks };
}

function sortDetailSectionsHierarchically(
  list: ExamDetailResponse['section_details'],
): ExamDetailResponse['section_details'] {
  if (list.length <= 1) return list;
  const parents = list
    .filter((s) => !s.is_sub_section)
    .sort((a, b) => compareSubjectsCanonical(a.section_name, b.section_name));
  const subs = list.filter((s) => Boolean(s.is_sub_section));

  if (parents.length === 0) {
    return [...subs].sort((a, b) => compareSubjectsCanonical(a.section_name, b.section_name));
  }

  const placedSubIndices = new Set<number>();
  const ordered: ExamDetailResponse['section_details'] = [];

  for (const parent of parents) {
    ordered.push(parent);
    if (parent.section_id != null) {
      const children: Array<{ sec: ExamDetailResponse['section_details'][number]; idx: number }> =
        [];
      subs.forEach((sub, idx) => {
        if (!placedSubIndices.has(idx) && sub.parent_id === parent.section_id) {
          children.push({ sec: sub, idx });
        }
      });
      children
        .sort((a, b) => compareSubjectsCanonical(a.sec.section_name, b.sec.section_name))
        .forEach(({ sec, idx }) => {
          placedSubIndices.add(idx);
          ordered.push(sec);
        });
    }
  }

  const orphans = subs
    .filter((_, idx) => !placedSubIndices.has(idx))
    .sort((a, b) => compareSubjectsCanonical(a.section_name, b.section_name));

  return [...ordered, ...orphans];
}

function formatShortDateTR(iso: string | null | undefined): string {
  if (!iso) return 'Tarihsiz';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso.slice(5);
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

function formatFullDateTR(iso: string | null | undefined): string {
  if (!iso) return 'Tarih belirtilmedi';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('tr-TR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function extractMetricValue(item: ExamOverviewItem, metricKey: string): number | null {
  if (metricKey === '__TOTAL__') return item.total_net;
  if (metricKey === '__SCORE__') return item.score > 0 ? item.score : null;

  const matched = item.sections.find(
    (s) => (s.metric_key || `ders:${s.name}`) === metricKey,
  );
  if (matched) return matched.net;

  // Geriye uyumlu isim eşlemesi (yaprak ders öncelikli)
  const rawName = metricKey.replace(/^(ders|grup):/, '');
  const leaf = item.sections.find((s) => !s.is_parent_group && s.name === rawName);
  if (leaf) return leaf.net;
  const anySec = item.sections.find((s) => s.name === rawName);
  return anySec ? anySec.net : null;
}

function buildSmoothPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x} ${pts[0].y}`;
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function PrecisionExamChart({
  items,
  selectedMetric,
  metricLabel,
  metricColor,
  selectedExamId,
  isMixedTypes,
  onSelectExam,
}: {
  items: ExamOverviewItem[];
  selectedMetric: string;
  metricLabel: string;
  metricColor: string;
  selectedExamId: number | null;
  isMixedTypes: boolean;
  onSelectExam: (examId: number) => void;
}) {
  const [hoveredExamId, setHoveredExamId] = useState<number | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [plotWidth, setPlotWidth] = useState(360);

  const series = useMemo(() => {
    const mapped: Array<{
      exam: ExamOverviewItem;
      value: number;
    }> = [];
    for (const item of items) {
      const val = extractMetricValue(item, selectedMetric);
      if (val !== null) {
        mapped.push({ exam: item, value: val });
      }
    }
    return mapped;
  }, [items, selectedMetric]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(260, Math.round(el.clientWidth));
      setPlotWidth((prev) => (Math.abs(prev - next) < 2 ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [series.length]);

  if (series.length === 0) {
    return (
      <div className="sp-empty-box" style={{ padding: '28px 16px' }}>
        <BarChart3 size={28} />
        <p>Seçili branş için bu sınav grubunda veri bulunmuyor.</p>
      </div>
    );
  }

  const width = plotWidth;
  const height = width < 520 ? 220 : 248;
  const padLeft = width < 420 ? 38 : 46;
  const padRight = 16;
  const padTop = 28;
  const padBottom = 32;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const vals = series.map((s) => s.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const avgVal = vals.reduce((acc, v) => acc + v, 0) / vals.length;
  const bestVal = rawMax;

  const { minVal, maxVal, ticks: niceYTicks } = computeNiceYAxis(
    rawMin,
    rawMax,
    selectedMetric === '__SCORE__',
  );
  const span = Math.max(1, maxVal - minVal);

  const toY = (v: number) => padTop + (1 - (v - minVal) / span) * plotH;
  const toX = (idx: number) =>
    series.length === 1 ? padLeft + plotW / 2 : padLeft + (idx / (series.length - 1)) * plotW;

  const coords = series.map((pt, idx) => {
    // 3-sınavlık hareketli ortalama (yalnızca aynı tür sınavlarda anlamlı)
    const winStart = Math.max(0, idx - 2);
    const slice = series.slice(winStart, idx + 1);
    const ma = slice.reduce((a, b) => a + b.value, 0) / slice.length;
    return {
      ...pt,
      idx,
      x: toX(idx),
      y: toY(pt.value),
      maY: toY(ma),
    };
  });

  // X ekseni etiket seyreltme: 5 sınav da olsa 100 sınav da olsa en fazla 7 tarih etiketi
  const maxTicks = width < 480 ? 4 : 7;
  const tickStep = Math.max(1, Math.ceil((coords.length - 1) / (maxTicks - 1)));
  const xTickIndices = new Set<number>();
  for (let i = 0; i < coords.length; i += tickStep) {
    xTickIndices.add(i);
  }
  xTickIndices.add(coords.length - 1);

  // En yüksek net noktasının indeksi
  let bestIdx = 0;
  for (let i = 1; i < coords.length; i += 1) {
    if (coords[i].value >= coords[bestIdx].value) bestIdx = i;
  }

  const focusedId = hoveredExamId ?? selectedExamId ?? coords[coords.length - 1].exam.exam_id;
  const focusedPoint =
    coords.find((c) => c.exam.exam_id === focusedId) || coords[coords.length - 1];
  const focusedCounts = computeTrackCounts(focusedPoint.exam.sections, focusedPoint.exam);
  const selectedCoordIdx = coords.findIndex((c) => c.exam.exam_id === selectedExamId);
  const navIdx = selectedCoordIdx >= 0 ? selectedCoordIdx : focusedPoint.idx;
  const canGoPrev = navIdx > 0;
  const canGoNext = navIdx < coords.length - 1;

  // Karışık ("Tüm Arşiv") görünümde TYT ve AYT noktalarını ayrı renk serileriyle çiz
  const groupedPaths = (() => {
    if (!isMixedTypes) {
      const mainPath = buildSmoothPath(coords);
      const areaPath =
        coords.length > 1
          ? `${mainPath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
          : '';
      const maPath =
        coords.length >= 3 ? buildSmoothPath(coords.map((c) => ({ x: c.x, y: c.maY }))) : '';
      return { single: { mainPath, areaPath, maPath }, multi: [] };
    }

    const byType = new Map<string, Array<{ x: number; y: number }>>();
    for (const c of coords) {
      const t = c.exam.exam_type_short || c.exam.exam_type;
      const arr = byType.get(t) || [];
      arr.push({ x: c.x, y: c.y });
      byType.set(t, arr);
    }
    const palette = ['#4f46e5', '#f97316', '#10b981', '#ec4899'];
    const multi = Array.from(byType.entries()).map(([tLabel, pts], i) => ({
      label: tLabel,
      color: palette[i % palette.length],
      path: buildSmoothPath(pts),
    }));
    return { single: null, multi };
  })();

  const yTicks = niceYTicks.map((val) => ({ val, y: toY(val) }));

  const avgY = toY(avgVal);

  return (
    <div>
      {/* Canlı Odak Sınav Bilgi Şeridi (Hover veya Seçili Sınav + Önceki/Sonraki Geçiş) */}
      <div className="sp-exam-spotlight">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 220px' }}>
          <span
            className="sp-chip sp-chip-accent"
            style={{ fontWeight: 700, flexShrink: 0 }}
          >
            {focusedPoint.exam.exam_type_short || focusedPoint.exam.exam_type_label}
          </span>
          <div style={{ minWidth: 0 }}>
            <strong
              style={{
                display: 'block',
                fontSize: 14,
                color: 'var(--sp-ink)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {focusedPoint.exam.exam_name}
            </strong>
            <span style={{ fontSize: 12, color: 'var(--sp-muted)' }}>
              {formatFullDateTR(focusedPoint.exam.exam_date)} ·{' '}
              {focusedCounts.correct}D / {focusedCounts.wrong}Y / {focusedCounts.empty}B
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'right' }}>
            <span style={{ display: 'block', fontSize: 11, color: 'var(--sp-muted)' }}>
              {metricLabel}
            </span>
            <strong style={{ fontSize: 17, color: metricColor }}>
              {focusedPoint.value}
              {selectedMetric === '__SCORE__' ? ' Puan' : ' Net'}
            </strong>
          </div>

          {selectedMetric === '__TOTAL__' && focusedPoint.exam.net_delta != null ? (
            <span
              className={`sp-chip ${
                focusedPoint.exam.net_delta >= 0 ? 'sp-chip-emerald' : 'sp-chip-warm'
              }`}
              style={{ fontWeight: 700 }}
            >
              {focusedPoint.exam.net_delta >= 0 ? (
                <ArrowUpRight size={13} />
              ) : (
                <ArrowDownRight size={13} />
              )}
              {focusedPoint.exam.net_delta >= 0 ? '+' : ''}
              {focusedPoint.exam.net_delta} net
            </span>
          ) : null}

          {focusedPoint.exam.kurum_rank ? (
            <span className="sp-chip" style={{ fontWeight: 600 }}>
              Kurum #{focusedPoint.exam.kurum_rank}/{focusedPoint.exam.kurum_total}
            </span>
          ) : null}

          {coords.length > 1 ? (
            <div className="sp-exam-spotlight-nav" aria-label="Sınavlar arasında gezin">
              <button
                type="button"
                className="sp-exam-nav-btn"
                aria-label="Önceki sınav"
                disabled={!canGoPrev}
                onClick={() => {
                  if (canGoPrev) onSelectExam(coords[navIdx - 1].exam.exam_id);
                }}
              >
                <ChevronLeft size={15} />
              </button>
              <span className="sp-exam-nav-counter">
                {navIdx + 1}/{coords.length}
              </span>
              <button
                type="button"
                className="sp-exam-nav-btn"
                aria-label="Sonraki sınav"
                disabled={!canGoNext}
                onClick={() => {
                  if (canGoNext) onSelectExam(coords[navIdx + 1].exam.exam_id);
                }}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Tuval genişliği ekran pikseline eşitlenir; dar telefonda yazılar küçülmez */}
      <div ref={wrapRef} style={{ width: '100%', overflow: 'hidden' }}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ width: '100%', height: 'auto', display: 'block' }}
          role="img"
          aria-label={`${metricLabel} gelişim grafiği. ${series.length} sınav. Son değer ${focusedPoint.value}${selectedMetric === '__SCORE__' ? ' puan' : ' net'}, dönem ortalaması ${avgVal.toFixed(1)}.`}
          onMouseLeave={() => setHoveredExamId(null)}
        >
          <defs>
            <linearGradient id="spRadarAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={metricColor} stopOpacity="0.24" />
              <stop offset="100%" stopColor={metricColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Yatay Kılavuz Çizgileri */}
          {yTicks.map((t, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                y1={t.y}
                x2={width - padRight}
                y2={t.y}
                stroke="var(--sp-border)"
                strokeDasharray="3 4"
              />
              <text
                x={padLeft - 8}
                y={t.y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--sp-muted)"
              >
                {Math.round(t.val)}
              </text>
            </g>
          ))}

          {/* Dönem Ortalaması Referans Çizgisi */}
          {!isMixedTypes && coords.length >= 2 ? (
            <g>
              <line
                x1={padLeft}
                y1={avgY}
                x2={width - padRight}
                y2={avgY}
                stroke="var(--sp-emerald)"
                strokeWidth="1.2"
                strokeDasharray="5 5"
                opacity="0.65"
              />
              <text
                x={width - padRight}
                y={avgY - 5}
                textAnchor="end"
                fontSize="10"
                fontWeight="600"
                fill="var(--sp-emerald)"
              >
                Ort: {avgVal.toFixed(1)}
              </text>
            </g>
          ) : null}

          {/* Seçili/Hover Nokta Dikey Rehberi */}
          <line
            x1={focusedPoint.x}
            y1={padTop}
            x2={focusedPoint.x}
            y2={padTop + plotH}
            stroke={metricColor}
            strokeWidth="1.2"
            strokeDasharray="3 3"
            opacity="0.4"
          />

          {/* Tek Tür Eğri + 3-Sınav Trend Çizgisi VEYA Çoklu Tür Ayrı Eğriler */}
          {groupedPaths.single ? (
            <>
              {groupedPaths.single.areaPath ? (
                <path d={groupedPaths.single.areaPath} fill="url(#spRadarAreaGrad)" />
              ) : null}
              {groupedPaths.single.maPath ? (
                <path
                  d={groupedPaths.single.maPath}
                  fill="none"
                  stroke="var(--sp-muted)"
                  strokeWidth="1.6"
                  strokeDasharray="4 4"
                  opacity="0.55"
                />
              ) : null}
              <path
                d={groupedPaths.single.mainPath}
                fill="none"
                stroke={metricColor}
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            </>
          ) : (
            groupedPaths.multi.map((s) => (
              <path
                key={s.label}
                d={s.path}
                fill="none"
                stroke={s.color}
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            ))
          )}

          {/* Seyreltilmiş Temiz X Ekseni Tarih Etiketleri */}
          {coords.map((c) => {
            if (!xTickIndices.has(c.idx)) return null;
            const isFirst = c.idx === 0;
            const isLast = c.idx === coords.length - 1;
            const anchor = isFirst ? 'start' : isLast ? 'end' : 'middle';
            const tickX = isFirst ? padLeft : isLast ? width - padRight : c.x;
            return (
              <text
                key={`xtick-${c.exam.exam_id}`}
                x={tickX}
                y={height - 8}
                textAnchor={anchor}
                fontSize="11"
                fill="var(--sp-muted)"
              >
                {formatShortDateTR(c.exam.exam_date)}
              </text>
            );
          })}

          {/* İnteraktif Sınav Noktaları — Etiket Çakışması Sıfır */}
          {coords.map((c) => {
            const isSelected = c.exam.exam_id === selectedExamId;
            const isHovered = c.exam.exam_id === hoveredExamId;
            const isBest = c.idx === bestIdx && coords.length > 1;
            const isLatest = c.idx === coords.length - 1;
            const showBadge =
              width >= 520 && (isSelected || isHovered || isBest || isLatest);

            const dotRadius =
              isSelected || isHovered
                ? 7
                : coords.length > 35
                  ? 3.6
                  : coords.length > 20
                    ? 4.4
                    : 5.2;

            const dotFill = isSelected
              ? 'var(--sp-warm)'
              : isBest
                ? '#eab308'
                : metricColor;

            return (
              <g
                key={c.exam.exam_id}
                style={{ cursor: 'pointer' }}
                onMouseEnter={() => setHoveredExamId(c.exam.exam_id)}
                onClick={() => onSelectExam(c.exam.exam_id)}
              >
                {/* Geniş görünmez tıklama/hover alanı (dokunmatik dostu 36px) */}
                <circle cx={c.x} cy={c.y} r={18} fill="transparent" />

                {isSelected || isHovered ? (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={dotRadius + 4.5}
                    fill={dotFill}
                    opacity={0.2}
                  />
                ) : null}

                <circle
                  cx={c.x}
                  cy={c.y}
                  r={dotRadius}
                  fill={dotFill}
                  stroke="var(--sp-surface)"
                  strokeWidth="2"
                />

                {showBadge ? (
                  <g
                    transform={`translate(${Math.min(
                      width - padRight - 24,
                      Math.max(padLeft + 24, c.x),
                    )}, ${Math.max(16, c.y - 16)})`}
                  >
                    <rect
                      x={-24}
                      y={-11}
                      width={48}
                      height={16}
                      rx={5}
                      fill={isSelected ? 'var(--sp-warm)' : 'var(--sp-surface)'}
                      stroke={isSelected ? 'var(--sp-warm)' : 'var(--sp-border-strong)'}
                      strokeWidth="1"
                    />
                    <text
                      x={0}
                      y={0.5}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill={isSelected ? '#ffffff' : 'var(--sp-ink)'}
                    >
                      {c.value}
                    </text>
                  </g>
                ) : null}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Grafik Alt Lejantı */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginTop: 8,
          fontSize: 11.5,
          color: 'var(--sp-muted)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="sp-dot" style={{ backgroundColor: metricColor }} />
            {metricLabel}
          </span>
          {!isMixedTypes && coords.length >= 3 ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  width: 14,
                  borderTop: '2px dashed var(--sp-muted)',
                  display: 'inline-block',
                }}
              />
              3 Sınav Trendi
            </span>
          ) : null}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="sp-dot" style={{ backgroundColor: '#eab308' }} />
            En Yüksek: {bestVal}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span className="sp-dot" style={{ backgroundColor: 'var(--sp-warm)' }} />
            Seçili Sınav
          </span>
        </div>
        <span>Noktaya tıklayarak aşağıda tam sınav karnesini açabilirsin</span>
      </div>
    </div>
  );
}

function StudentExamsAndHeatmapInner() {
  const searchParams = useSearchParams();
  const queryExamId = Number(searchParams.get('exam') || 0);
  const { startFocus } = useStudentPortal();

  const [examType, setExamType] = useState<string>('');
  const [activeSection, setActiveSection] = useState<ExamPageSection>('overview');
  const [heatmapFilter, setHeatmapFilter] = useState<HeatmapFilter>('all');
  const initializedTypeRef = useRef(false);
  const skipNextOverviewFetchRef = useRef(false);
  const [overview, setOverview] = useState<ExamsOverviewResponse | null>(() =>
    getCachedPortalData<ExamsOverviewResponse>('exams:ALL'),
  );
  const [selectedExamId, setSelectedExamId] = useState<number | null>(null);
  const [detail, setDetail] = useState<ExamDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [loading, setLoading] = useState(
    () => !getCachedPortalData<ExamsOverviewResponse>('exams:ALL'),
  );
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [chartMetric, setChartMetric] = useState<string>('__TOTAL__');
  const [rangeWindow, setRangeWindow] = useState<RangeWindow>('20');
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archiveSort, setArchiveSort] = useState<ArchiveSort>('newest');
  const [visibleArchiveCount, setVisibleArchiveCount] = useState(10);
  const [showOutOfTrackSections, setShowOutOfTrackSections] = useState(false);
  const [showLinkedTytSections, setShowLinkedTytSections] = useState(false);
  const [expandedHeatmapSec, setExpandedHeatmapSec] = useState<string | null>(null);

  const loadOverview = useCallback(
    async (targetType: string, opts?: { force?: boolean }) => {
      const cacheKey = `exams:${targetType || 'ALL'}`;
      const cached = getCachedPortalData<ExamsOverviewResponse>(cacheKey);
      if (cached && !opts?.force) {
        setOverview(cached);
        setLoading(false);
      } else if (!cached) {
        setLoading(true);
      }
      setOverviewError(null);
      try {
        const res = await fetchPortalCached(
          cacheKey,
          () => studentPortalApi.exams(targetType || undefined),
          { force: opts?.force },
        );

        // İlk açılışta: TYT (120 soru) ve AYT (80 soru) tek çizgide testere gibi karışmasın diye
        // birden fazla sınav türü varsa otomatik olarak en güncel/önerilen sınav sekmesine kilitlen.
        if (!initializedTypeRef.current && !targetType && res.available_types.length > 1) {
          let preferredType = res.recommended_type || res.available_types[0].code;
          if (queryExamId) {
            const targetExam = res.exams.find((e) => e.exam_id === queryExamId);
            if (targetExam) preferredType = targetExam.exam_type;
          }
          initializedTypeRef.current = true;
          skipNextOverviewFetchRef.current = true;
          setExamType(preferredType);
          const scopedRes = await fetchPortalCached(
            `exams:${preferredType}`,
            () => studentPortalApi.exams(preferredType),
            { force: opts?.force },
          );
          setOverview(scopedRes);
          if (queryExamId && scopedRes.exams.some((e) => e.exam_id === queryExamId)) {
            setSelectedExamId(queryExamId);
          } else if (scopedRes.exams.length > 0) {
            setSelectedExamId(scopedRes.exams[0].exam_id);
          }
          return;
        }

        initializedTypeRef.current = true;
        setOverview(res);
        if (queryExamId && res.exams.some((e) => e.exam_id === queryExamId)) {
          setSelectedExamId(queryExamId);
        } else if (res.exams.length > 0) {
          setSelectedExamId((prev) =>
            prev && res.exams.some((e) => e.exam_id === prev) ? prev : res.exams[0].exam_id,
          );
        } else {
          setSelectedExamId(null);
        }
      } catch (err) {
        if (!cached) {
          setOverviewError(err instanceof Error ? err.message : 'Sınav verileri yüklenemedi.');
        }
      } finally {
        setLoading(false);
      }
    },
    [queryExamId],
  );

  useEffect(() => {
    if (skipNextOverviewFetchRef.current) {
      skipNextOverviewFetchRef.current = false;
      return;
    }
    loadOverview(examType);
  }, [examType, loadOverview]);

  useEffect(() => {
    if (!selectedExamId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    const detailKey = `exam-detail:${selectedExamId}`;
    const cachedDetail = getCachedPortalData<ExamDetailResponse>(detailKey);
    if (cachedDetail) {
      setDetail(cachedDetail);
      setDetailLoading(false);
    } else {
      setDetailLoading(true);
    }
    setDetailError(null);
    fetchPortalCached(detailKey, () => studentPortalApi.examDetail(selectedExamId), {
      staleMs: 60_000,
    })
      .then((res) => {
        if (!cancelled) setDetail(res);
      })
      .catch((err) => {
        if (!cancelled && !cachedDetail) {
          setDetail(null);
          setDetailError(err instanceof Error ? err.message : 'Sınav detayı yüklenemedi.');
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedExamId]);

  // Öğrencinin yalnızca kendi alanına ait derslerini ÖSYM doğal sırasıyla çıkar (alan dışı tek soruluk gürültüyü gizle)
  const metricOptions = useMemo<MetricOption[]>(() => {
    if (!overview) return [];
    const ownTrackMap = new Map<string, MetricOption>();
    const attemptedFallbackMap = new Map<string, MetricOption>();

    for (const ex of overview.trend) {
      for (const sec of ex.sections) {
        const key = sec.metric_key || (sec.is_parent_group ? `grup:${sec.name}` : `ders:${sec.name}`);
        const opt: MetricOption = {
          key,
          label: sec.display_name || sec.name,
          isGroup: Boolean(sec.is_parent_group),
          color: sec.color || 'var(--sp-accent)',
        };
        if (sec.alana_dahil !== false) {
          if (!ownTrackMap.has(key)) ownTrackMap.set(key, opt);
        }
        if (sec.attempted) {
          if (!attemptedFallbackMap.has(key)) attemptedFallbackMap.set(key, opt);
        }
      }
    }

    const sourceMap = ownTrackMap.size > 0 ? ownTrackMap : attemptedFallbackMap;

    // Yaprak branşlar önce (doğal ÖSYM sınav sırasıyla), ana grup toplamları sonda
    return Array.from(sourceMap.values()).sort((a, b) => {
      if (a.isGroup !== b.isGroup) return a.isGroup ? 1 : -1;
      return compareSubjectsCanonical(a.label, b.label);
    });
  }, [overview]);

  // Sınav türü değiştiğinde artık listede olmayan bir branş seçili kalırsa Toplam Net'e dön
  useEffect(() => {
    if (
      chartMetric !== '__TOTAL__' &&
      chartMetric !== '__SCORE__' &&
      !metricOptions.some((m) => m.key === chartMetric)
    ) {
      setChartMetric('__TOTAL__');
    }
  }, [chartMetric, metricOptions]);

  // Yeni sınav türünde konu ısı haritası yoksa otomatik genel görünüme dön
  useEffect(() => {
    if (overview && overview.mastery_heatmap.length === 0 && activeSection === 'heatmap') {
      setActiveSection('overview');
    }
  }, [overview, activeSection]);

  const activeMetricMeta = useMemo(() => {
    if (chartMetric === '__TOTAL__') {
      return { label: 'Toplam Net', color: 'var(--sp-accent)' };
    }
    if (chartMetric === '__SCORE__') {
      return { label: 'Sınav Puanı', color: '#8b5cf6' };
    }
    const found = metricOptions.find((m) => m.key === chartMetric);
    return found
      ? { label: found.label, color: found.color }
      : { label: 'Toplam Net', color: 'var(--sp-accent)' };
  }, [chartMetric, metricOptions]);

  const windowedTrend = useMemo(() => {
    if (!overview) return [];
    const all = overview.trend;
    if (rangeWindow === '10') return all.slice(-10);
    if (rangeWindow === '20') return all.slice(-20);
    return all;
  }, [overview, rangeWindow]);

  const filteredArchive = useMemo(() => {
    if (!overview) return [];
    const q = archiveSearch.trim().toLocaleLowerCase('tr-TR');
    const list = overview.exams.filter((ex) => {
      if (!q) return true;
      return (
        ex.exam_name.toLocaleLowerCase('tr-TR').includes(q) ||
        (ex.exam_date || '').includes(q) ||
        (ex.exam_type_short || ex.exam_type_label).toLocaleLowerCase('tr-TR').includes(q)
      );
    });

    const sorted = [...list];
    if (archiveSort === 'best_net') {
      sorted.sort((a, b) => b.total_net - a.total_net);
    } else if (archiveSort === 'best_rank') {
      sorted.sort((a, b) => (a.kurum_rank ?? 999999) - (b.kurum_rank ?? 999999));
    }
    return sorted;
  }, [archiveSearch, archiveSort, overview]);

  const totalExamCountAcrossAllTypes = useMemo(() => {
    if (!overview) return 0;
    return overview.available_types.reduce((sum, t) => sum + (t.count || 0), 0) || overview.exams.length;
  }, [overview]);

  // Seçili sınavın ders satırlarını alan içi, bağlı TYT ve alan dışı olarak hiyerarşik ayır
  const partitionedDetailSections = useMemo(() => {
    if (!detail) return { primary: [], linkedTyt: [], outOfTrack: [] };
    const primaryRaw: ExamDetailResponse['section_details'] = [];
    const linkedTytRaw: ExamDetailResponse['section_details'] = [];
    const outOfTrackRaw: ExamDetailResponse['section_details'] = [];
    const isAytExam = detail.exam_type === 'YKS_AYT';

    for (const sec of detail.section_details) {
      if (sec.is_optional_unattempted || sec.alana_dahil === false) {
        outOfTrackRaw.push(sec);
      } else if (isAytExam && sec.source === 'tyt') {
        linkedTytRaw.push(sec);
      } else {
        primaryRaw.push(sec);
      }
    }

    return {
      primary: sortDetailSectionsHierarchically(primaryRaw),
      linkedTyt: sortDetailSectionsHierarchically(linkedTytRaw),
      outOfTrack: sortDetailSectionsHierarchically(outOfTrackRaw),
    };
  }, [detail]);

  // Aynı türdeki bir önceki sınavı bulup ders bazlı net farklarını (delta) hesapla
  const prevSameTypeSectionNets = useMemo(() => {
    const byKey = new Map<string, number>();
    if (!overview || !detail) return { prevExamName: null as string | null, byKey };
    const sameTypeTrend = overview.trend.filter((e) => e.exam_type === detail.exam_type);
    const idx = sameTypeTrend.findIndex((e) => e.exam_id === detail.exam_id);
    if (idx <= 0) return { prevExamName: null as string | null, byKey };
    const prev = sameTypeTrend[idx - 1];
    for (const sec of prev.sections) {
      const prefix = sec.is_parent_group ? 'grup:' : 'ders:';
      byKey.set(`${prefix}${sec.name.toLocaleLowerCase('tr-TR')}`, sec.net);
      if (sec.metric_key) byKey.set(sec.metric_key.toLocaleLowerCase('tr-TR'), sec.net);
    }
    return { prevExamName: prev.exam_name, byKey };
  }, [overview, detail]);

  const detailTrackCounts = useMemo(() => {
    if (!detail) return null;
    return computeTrackCounts(
      detail.section_details,
      detail,
      detail.exam_type === 'YKS_AYT' ? 'tyt' : undefined,
    );
  }, [detail]);

  const heatmapStats = useMemo(() => {
    if (!overview) return { totalTopics: 0, weakTopics: 0 };
    let totalTopics = 0;
    let weakTopics = 0;
    for (const sec of overview.mastery_heatmap) {
      totalTopics += sec.topics.length;
      for (const t of sec.topics) {
        if (t.level === 'critical' || t.level === 'developing') weakTopics += 1;
      }
    }
    return { totalTopics, weakTopics };
  }, [overview]);

  const bp = overview?.upcoming_boarding_pass;
  const isMixedAllView = examType === '' && (overview?.available_types.length || 0) > 1;
  const hasHeatmap = Boolean(overview && overview.mastery_heatmap.length > 0);

  return (
    <>
      {/* 1. Üst Kumanda Paneli: Sınav Türü Sekmeleri + Özelleşmiş KPI Kartları */}
      <div className="sp-card">
        <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div>
            <span className="sp-eyebrow">Akademik Performans & Sınav Kokpiti</span>
            <h1 style={{ margin: '4px 0 0', fontSize: 22 }}>
              Sınav Radarı & Gelişim Analizi
            </h1>
          </div>

          {overview && overview.available_types.length > 0 ? (
            <div className="sp-pill-bar">
              {overview.available_types.map((t) => (
                <button
                  key={t.code}
                  type="button"
                  className="sp-pill"
                  data-active={examType === t.code ? '1' : '0'}
                  onClick={() => {
                    setChartMetric('__TOTAL__');
                    setVisibleArchiveCount(10);
                    setExamType(t.code);
                  }}
                >
                  <strong>{t.short_label || t.label}</strong>
                  {t.count != null ? ` (${t.count})` : ''}
                </button>
              ))}
              {overview.available_types.length > 1 ? (
                <button
                  type="button"
                  className="sp-pill"
                  data-active={examType === '' ? '1' : '0'}
                  onClick={() => {
                    setChartMetric('__TOTAL__');
                    setVisibleArchiveCount(12);
                    setExamType('');
                  }}
                >
                  Tüm Arşiv ({totalExamCountAcrossAllTypes})
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {overview?.kpi ? (
          <div className="sp-kpi-grid">
            <div className="sp-kpi-box">
              <span>
                Son {overview.kpi.kpi_type_label || 'Sınav'} Netin
              </span>
              <strong>{overview.kpi.latest_net}</strong>
              <small
                style={{
                  color:
                    overview.kpi.latest_net_delta != null
                      ? overview.kpi.latest_net_delta >= 0
                        ? 'var(--sp-emerald)'
                        : 'var(--sp-warm)'
                      : 'var(--sp-muted)',
                  fontWeight: overview.kpi.latest_net_delta != null ? 600 : 400,
                }}
              >
                {overview.kpi.latest_net_delta != null ? (
                  <>
                    <span>Önceki {overview.kpi.kpi_type_label || 'sınav'}</span>
                    {' '}
                    {overview.kpi.latest_net_delta >= 0 ? '+' : ''}
                    {overview.kpi.latest_net_delta} net
                  </>
                ) : (
                  overview.kpi.latest_exam_name
                )}
              </small>
            </div>
            <div className="sp-kpi-box">
              <span>
                {overview.kpi.kpi_type_label || 'Sınav'} Net Rekoru
              </span>
              <strong style={{ color: 'var(--sp-emerald)' }}>
                {overview.kpi.personal_best_net}
              </strong>
              <small>
                <span>Ortalama</span> {overview.kpi.average_net} net
              </small>
            </div>
            <div className="sp-kpi-box">
              <span>Son Puanın</span>
              <strong>{overview.kpi.latest_score || '—'}</strong>
              <small>En yüksek: {overview.kpi.personal_best_score || '—'}</small>
            </div>
            <div className="sp-kpi-box">
              <span>Kurum Sıralaması</span>
              <strong>
                {overview.kpi.latest_kurum_rank
                  ? `#${overview.kpi.latest_kurum_rank}`
                  : '—'}
              </strong>
              <small>
                {overview.kpi.latest_kurum_total
                  ? `${overview.kpi.latest_kurum_total} katılımcı içinde`
                  : `${overview.kpi.exam_count} sınav kaydı`}
              </small>
            </div>
          </div>
        ) : null}
      </div>

      {/* 2. Yaklaşan Sınav Biniş Kartı */}
      {bp ? (
        <section className="sp-boarding-pass">
          <div className="sp-boarding-main">
            <span
              className="sp-chip"
              style={{
                background: 'rgba(251, 146, 60, 0.22)',
                color: '#fdba74',
                borderColor: 'transparent',
              }}
            >
              <Ticket size={13} />
              Yaklaşan Deneme · {bp.is_today ? 'BUGÜN' : `${bp.days_left} Gün Kaldı`}
            </span>
            <h3>{bp.exam_name}</h3>
            <div className="sp-boarding-meta">
              <span>
                {bp.exam_date} · Saat {bp.start_time}
                {bp.end_time ? `–${bp.end_time}` : ''}
              </span>
              {bp.session_name ? <span>{bp.session_name}</span> : null}
              <span>{bp.duration_minutes} dk</span>
            </div>
          </div>
          <div className="sp-boarding-divider" />
          <div className="sp-boarding-stub">
            <div>
              <span>Salon</span>
              <strong>{bp.room_name}</strong>
            </div>
            <div>
              <span>Sıra No</span>
              <strong>{bp.seat_no ? `#${bp.seat_no}` : bp.desk_no || '—'}</strong>
            </div>
          </div>
        </section>
      ) : null}

      {loading ? (
        <PageLoadingCard label="Sınav sonuçları yükleniyor…" />
      ) : overviewError ? (
        <div className="sp-card sp-empty-box" role="alert">
          <BarChart3 size={34} />
          <p>{overviewError}</p>
          <button
            type="button"
            className="sp-btn sp-btn-primary"
            onClick={() => loadOverview(examType)}
          >
            Tekrar Dene
          </button>
        </div>
      ) : !overview || overview.exams.length === 0 ? (
        <div className="sp-card">
          <div className="sp-empty-box">
            <Award size={34} />
            <p>Seçili kategoride henüz açıklanmış bir sınav sonucun bulunmuyor.</p>
          </div>
        </div>
      ) : (
        <>
          {/* Hızlı Bölüm Sekmeleri (Trend & Karne vs Konu Hakimiyeti — uzun dikey kaydırmayı bitirir) */}
          {hasHeatmap ? (
            <div className="sp-exam-section-tabs" role="tablist" aria-label="Sınav analizi bölümleri">
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'overview'}
                className="sp-exam-section-tab"
                data-active={activeSection === 'overview' ? '1' : '0'}
                onClick={() => setActiveSection('overview')}
              >
                <TrendingUp size={15} />
                <span>Trend & Sınav Karnesi</span>
                <span className="sp-exam-tab-count">{overview.exams.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSection === 'heatmap'}
                className="sp-exam-section-tab"
                data-active={activeSection === 'heatmap' ? '1' : '0'}
                onClick={() => setActiveSection('heatmap')}
              >
                <Target size={15} />
                <span>Konu Hakimiyeti</span>
                {heatmapStats.weakTopics > 0 ? (
                  <span className="sp-exam-tab-count sp-exam-tab-count-warn">
                    {heatmapStats.weakTopics} odak
                  </span>
                ) : (
                  <span className="sp-exam-tab-count">{heatmapStats.totalTopics}</span>
                )}
              </button>
            </div>
          ) : null}

          {activeSection === 'overview' ? (
            <>
              {/* 3. Yeniden Tasarlanan Ölçeklenebilir Gelişim Grafiği */}
              <section className="sp-card">
                <div
                  className="sp-card-header"
                  style={{ flexWrap: 'wrap', gap: 12, alignItems: 'flex-start' }}
                >
                  <div>
                    <span className="sp-eyebrow">
                      {isMixedAllView
                        ? 'TYT ve AYT Ayrı Eğrilerle Gösteriliyor'
                        : 'Zaman Pencereli & Branş Odaklı Trend'}
                    </span>
                    <h2>
                      <TrendingUp size={17} style={{ verticalAlign: -3, marginRight: 6 }} />
                      Net & Puan Gelişim Grafiği
                    </h2>
                  </div>

                  {/* Sağ Üst: Sade Net / Puan Anahtarı + Zaman Penceresi */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <div className="sp-exam-seg-toggle" role="group" aria-label="Grafik ölçütü">
                      <button
                        type="button"
                        className="sp-exam-seg-btn"
                        data-active={chartMetric !== '__SCORE__' ? '1' : '0'}
                        onClick={() => {
                          if (chartMetric === '__SCORE__') setChartMetric('__TOTAL__');
                        }}
                      >
                        Net
                      </button>
                      <button
                        type="button"
                        className="sp-exam-seg-btn"
                        data-active={chartMetric === '__SCORE__' ? '1' : '0'}
                        onClick={() => setChartMetric('__SCORE__')}
                      >
                        Puan
                      </button>
                    </div>

                    {overview.trend.length > 10 ? (
                      <div className="sp-pill-bar">
                        <button
                          type="button"
                          className="sp-pill"
                          data-active={rangeWindow === '10' ? '1' : '0'}
                          onClick={() => setRangeWindow('10')}
                        >
                          Son 10
                        </button>
                        {overview.trend.length > 20 ? (
                          <button
                            type="button"
                            className="sp-pill"
                            data-active={rangeWindow === '20' ? '1' : '0'}
                            onClick={() => setRangeWindow('20')}
                          >
                            Son 20
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="sp-pill"
                          data-active={rangeWindow === 'ALL' ? '1' : '0'}
                          onClick={() => setRangeWindow('ALL')}
                        >
                          Tüm Sezon ({overview.trend.length})
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Hızlı Tek-Tık Branş Çipleri (Yalnızca öğrencinin kendi alanındaki dersler, doğal ÖSYM sırasıyla) */}
                {metricOptions.length > 0 && !isMixedAllView && chartMetric !== '__SCORE__' ? (
                  <div className="sp-scroll-row" style={{ marginBottom: 12 }}>
                    <button
                      type="button"
                      className="sp-pill"
                      style={{ flexShrink: 0 }}
                      data-active={chartMetric === '__TOTAL__' ? '1' : '0'}
                      onClick={() => setChartMetric('__TOTAL__')}
                    >
                      Toplam Net
                    </button>
                    {metricOptions
                      .filter((m) => !m.isGroup)
                      .map((m) => (
                        <button
                          key={m.key}
                          type="button"
                          className="sp-pill"
                          style={{ flexShrink: 0 }}
                          data-active={chartMetric === m.key ? '1' : '0'}
                          onClick={() => setChartMetric(m.key)}
                        >
                          <span
                            className="sp-dot"
                            style={{
                              backgroundColor: m.color,
                              marginRight: 6,
                              verticalAlign: -1,
                            }}
                          />
                          {m.label}
                        </button>
                      ))}
                  </div>
                ) : null}

                <PrecisionExamChart
                  items={windowedTrend}
                  selectedMetric={chartMetric}
                  metricLabel={activeMetricMeta.label}
                  metricColor={activeMetricMeta.color}
                  selectedExamId={selectedExamId}
                  isMixedTypes={isMixedAllView}
                  onSelectExam={(id) => setSelectedExamId(id)}
                />
              </section>

          {/* 4. Master-Detail Sınav Gezgini: Sol = Aranabilir Kompakt Sınav Arşivi, Sağ = Seçili Sınav Karnesi */}
          <div className="sp-bento-grid">
            {/* SOL SÜTUN: Ölçeklenebilir Sınav Arşivi (100+ sınavda bile düzenli, aranabilir, sıralanabilir) */}
            <section className="sp-card sp-col-5" style={{ alignSelf: 'start' }}>
              <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <span className="sp-eyebrow">Sınav Seç & Karşılaştır</span>
                  <h2>
                    <Layers size={16} style={{ verticalAlign: -2, marginRight: 6 }} />
                    Sınav Arşivi ({filteredArchive.length})
                  </h2>
                </div>

                <select
                  aria-label="Sınav listesi sıralaması"
                  value={archiveSort}
                  onChange={(e) => setArchiveSort(e.target.value as ArchiveSort)}
                  style={{
                    padding: '5px 9px',
                    borderRadius: 9,
                    border: '1px solid var(--sp-border-strong)',
                    background: 'var(--sp-surface-2)',
                    color: 'var(--sp-ink)',
                    fontSize: 12,
                  }}
                >
                  <option value="newest">En Yeni</option>
                  <option value="best_net">En Yüksek Net</option>
                  <option value="best_rank">En İyi Sıralama</option>
                </select>
              </div>

              {/* Arama Kutusu */}
              <div style={{ position: 'relative', marginBottom: 12 }}>
                <Search
                  size={15}
                  style={{
                    position: 'absolute',
                    left: 11,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    color: 'var(--sp-muted)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  type="text"
                  value={archiveSearch}
                  onChange={(e) => {
                    setArchiveSearch(e.target.value);
                    setVisibleArchiveCount(12);
                  }}
                  placeholder="Yayın veya sınav adı ara (345, Apotemi, Özdebir…)"
                  style={{
                    width: '100%',
                    padding: '8px 12px 8px 34px',
                    borderRadius: 11,
                    border: '1px solid var(--sp-border-strong)',
                    background: 'var(--sp-surface-2)',
                    color: 'var(--sp-ink)',
                    fontSize: 13,
                    outline: 'none',
                  }}
                />
              </div>

              {filteredArchive.length === 0 ? (
                <div className="sp-empty-box" style={{ padding: '24px 12px' }}>
                  <p>Aramana uygun sınav bulunamadı.</p>
                </div>
              ) : (
                <>
                  <div
                    className="sp-stack"
                    style={{
                      gap: 8,
                      maxHeight: 560,
                      overflowY: 'auto',
                      paddingRight: 2,
                    }}
                  >
                    {filteredArchive.slice(0, visibleArchiveCount).map((ex) => {
                      const active = ex.exam_id === selectedExamId;
                      const hasRecord = ex.badges.some((b) => b.code === 'PERSONAL_BEST');
                      const counts = computeTrackCounts(ex.sections, ex);
                      return (
                        <button
                          key={ex.exam_id}
                          type="button"
                          onClick={() => setSelectedExamId(ex.exam_id)}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '11px 13px',
                            borderRadius: 13,
                            border: active
                              ? '1.5px solid var(--sp-accent)'
                              : '1px solid var(--sp-border)',
                            background: active ? 'var(--sp-accent-soft)' : 'var(--sp-surface-2)',
                            color: 'var(--sp-ink)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            transition: 'all 0.15s ease',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                marginBottom: 3,
                                flexWrap: 'wrap',
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: '1px 6px',
                                  borderRadius: 6,
                                  background: 'var(--sp-surface)',
                                  color: 'var(--sp-accent)',
                                  border: '1px solid var(--sp-border)',
                                }}
                              >
                                {ex.exam_type_short || ex.exam_type_label}
                              </span>
                              <span style={{ fontSize: 11.5, color: 'var(--sp-muted)' }}>
                                {formatShortDateTR(ex.exam_date)}
                              </span>
                              {hasRecord ? (
                                <span
                                  style={{
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#ca8a04',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                  }}
                                >
                                  <Trophy size={11} /> Rekor
                                </span>
                              ) : null}
                            </div>

                            <strong
                              style={{
                                display: 'block',
                                fontSize: 13.5,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {ex.exam_name}
                            </strong>
                            <span style={{ fontSize: 11.5, color: 'var(--sp-muted)' }}>
                              {counts.correct}D · {counts.wrong}Y · {counts.empty}B
                              {ex.kurum_rank ? ` · Kurum #${ex.kurum_rank}` : ''}
                            </span>
                          </div>

                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            <strong
                              style={{
                                display: 'block',
                                fontSize: 15.5,
                                color: active ? 'var(--sp-accent)' : 'var(--sp-ink)',
                              }}
                            >
                              {ex.total_net}
                              <small style={{ fontSize: 11, fontWeight: 500 }}> net</small>
                            </strong>
                            {ex.net_delta != null ? (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color:
                                    ex.net_delta >= 0 ? 'var(--sp-emerald)' : 'var(--sp-warm)',
                                }}
                              >
                                {ex.net_delta >= 0 ? '+' : ''}
                                {ex.net_delta}
                              </span>
                            ) : (
                              <span style={{ fontSize: 11, color: 'var(--sp-muted)' }}>İlk kayıt</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {filteredArchive.length > visibleArchiveCount ? (
                    <button
                      type="button"
                      className="sp-btn sp-btn-secondary sp-btn-sm"
                      style={{ width: '100%', marginTop: 10, justifyContent: 'center' }}
                      onClick={() => setVisibleArchiveCount((c) => c + 15)}
                    >
                      <ChevronDown size={15} />
                      <span>
                        Daha Fazla Göster ({filteredArchive.length - visibleArchiveCount} sınav kaldı)
                      </span>
                    </button>
                  ) : null}
                </>
              )}
            </section>

            {/* SAĞ SÜTUN: Seçili Sınavın Derin Karnesi + En Kolay Net Artışı Radarı */}
            <div className="sp-col-7" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              {detailLoading ? (
                <div className="sp-skeleton" style={{ height: 420 }} />
              ) : detailError ? (
                <div className="sp-card sp-empty-box" role="alert">
                  <BarChart3 size={30} />
                  <p>{detailError}</p>
                  <button
                    type="button"
                    className="sp-btn sp-btn-secondary"
                    onClick={() => {
                      const retryId = selectedExamId;
                      setSelectedExamId(null);
                      window.setTimeout(() => setSelectedExamId(retryId), 0);
                    }}
                  >
                    Detayı Tekrar Yükle
                  </button>
                </div>
              ) : detail ? (
                <>
                  <section className="sp-card">
                    <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                      <div>
                        <span className="sp-eyebrow">
                          {detail.exam_type_label} · {formatFullDateTR(detail.exam_date)}
                        </span>
                        <h2 style={{ marginTop: 3 }}>{detail.exam_name}</h2>
                      </div>

                      <a
                        href={studentPortalApi.examKarnePdfUrl(detail.exam_id)}
                        className="sp-btn sp-btn-primary sp-btn-sm"
                      >
                        <Download size={14} />
                        <span>Resmi Karne PDF İndir</span>
                      </a>
                    </div>

                    <div
                      className="sp-exam-kpi-auto"
                      style={{ marginBottom: 16 }}
                    >
                      <div className="sp-kpi-box">
                        <span>{detail.net_label || 'Toplam Net'}</span>
                        <strong>{detail.total_net}</strong>
                        <small>
                          {(detailTrackCounts?.correct ?? detail.total_correct)}D ·{' '}
                          {(detailTrackCounts?.wrong ?? detail.total_wrong)}Y ·{' '}
                          {(detailTrackCounts?.empty ?? detail.total_empty)}B
                        </small>
                      </div>
                      <div className="sp-kpi-box">
                        <span>Puan</span>
                        <strong>{detail.score || '—'}</strong>
                        <small>Doğruluk: %{detail.accuracy_percent}</small>
                      </div>
                      {detail.sinif_rank && detail.sinif_rank > 0 ? (
                        <div className="sp-kpi-box">
                          <span>Sınıf Sırası</span>
                          <strong>
                            {detail.sinif_rank}/{detail.sinif_total}
                          </strong>
                          <small>Sınıf Ort: {detail.sinif_avg_net ?? '—'}</small>
                        </div>
                      ) : detail.estimated_national_rank && detail.estimated_national_rank > 0 ? (
                        <div className="sp-kpi-box">
                          <span>Tahmini Sıralama</span>
                          <strong style={{ color: 'var(--sp-accent)' }}>
                            #{detail.estimated_national_rank.toLocaleString('tr-TR')}
                          </strong>
                          <small>
                            {detail.percentile != null
                              ? `Yüzdelik: %${detail.percentile}`
                              : 'YKS tahmini'}
                          </small>
                        </div>
                      ) : null}
                      <div className="sp-kpi-box">
                        <span>Kurum Sırası</span>
                        <strong>
                          {detail.kurum_rank
                            ? `${detail.kurum_rank}/${detail.kurum_total}`
                            : '—'}
                        </strong>
                        <small>Kurum Ort: {detail.kurum_avg_net ?? '—'}</small>
                      </div>
                    </div>

                    {/* Ders Bazlı Karşılaştırma (Öğrencinin Alanına Göre Hiyerarşik + Önceki Sınav Farkı) */}
                    <div className="sp-stack" style={{ gap: 8 }}>
                      {[
                        ...partitionedDetailSections.primary,
                        ...(showLinkedTytSections ? partitionedDetailSections.linkedTyt : []),
                        ...(showOutOfTrackSections ? partitionedDetailSections.outOfTrack : []),
                      ].map((sec, idx) => {
                        const pct =
                          sec.question_count > 0
                            ? Math.max(0, Math.min(100, (sec.net / sec.question_count) * 100))
                            : 0;
                        const isSub = Boolean(sec.is_sub_section);
                        const isGroup = Boolean(sec.is_parent_group);
                        const isLinkedTyt = detail.exam_type === 'YKS_AYT' && sec.source === 'tyt';
                        const lookupKey = `${isGroup ? 'grup:' : 'ders:'}${sec.section_name.toLocaleLowerCase('tr-TR')}`;
                        const prevNet = isLinkedTyt
                          ? undefined
                          : prevSameTypeSectionNets.byKey.get(lookupKey);
                        const secDelta =
                          prevNet !== undefined
                            ? Math.round((sec.net - prevNet) * 100) / 100
                            : null;

                        return (
                          <div
                            key={`${sec.source || 'main'}-${sec.section_id || sec.section_name}-${idx}`}
                            className="sp-row-card"
                            style={{
                              display: 'block',
                              marginLeft: isSub ? 14 : 0,
                              padding: isSub ? '10px 13px' : '12px 15px',
                              background: isGroup ? 'var(--sp-surface)' : 'var(--sp-surface-2)',
                              borderLeft: isSub ? `3px solid ${sec.color}` : undefined,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                flexWrap: 'wrap',
                                marginBottom: 6,
                              }}
                            >
                              <strong style={{ fontSize: isSub ? 13 : 14 }}>
                                {!isSub ? (
                                  <span
                                    className="sp-dot"
                                    style={{
                                      backgroundColor: sec.color,
                                      marginRight: 7,
                                      verticalAlign: -1,
                                    }}
                                  />
                                ) : null}
                                {sec.section_name}
                                {isGroup ? (
                                  <small
                                    style={{
                                      marginLeft: 6,
                                      fontWeight: 500,
                                      color: 'var(--sp-muted)',
                                    }}
                                  >
                                    (Bölüm Toplamı · {sec.question_count} Soru)
                                  </small>
                                ) : null}
                              </strong>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                  fontSize: 13,
                                  fontWeight: 700,
                                  flexWrap: 'wrap',
                                }}
                              >
                                {sec.net} Net
                                {secDelta !== null && secDelta !== 0 ? (
                                  <span
                                    className="sp-exam-delta-chip"
                                    data-tone={secDelta > 0 ? 'up' : 'down'}
                                    title={
                                      prevSameTypeSectionNets.prevExamName
                                        ? `Önceki sınav (${prevSameTypeSectionNets.prevExamName}): ${prevNet} net`
                                        : 'Önceki sınava göre fark'
                                    }
                                  >
                                    {secDelta > 0 ? `+${secDelta}` : secDelta}
                                  </span>
                                ) : null}
                                <small style={{ fontWeight: 500, color: 'var(--sp-muted)' }}>
                                  ({sec.correct}D / {sec.wrong}Y / {sec.empty}B)
                                </small>
                              </span>
                            </div>

                            <div
                              style={{
                                height: isSub ? 6 : 8,
                                borderRadius: 99,
                                background: 'var(--sp-border)',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  width: `${pct}%`,
                                  height: '100%',
                                  backgroundColor: sec.color,
                                }}
                              />
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                gap: 12,
                                marginTop: 5,
                                fontSize: 11.5,
                                color: 'var(--sp-muted)',
                              }}
                            >
                              <div style={{ display: 'flex', gap: 12 }}>
                                {sec.sinif_avg_net != null && sec.sinif_avg_net > 0 ? (
                                  <span>Sınıf Ort: {sec.sinif_avg_net}</span>
                                ) : null}
                                {sec.kurum_avg_net != null ? (
                                  <span>Kurum Ort: {sec.kurum_avg_net}</span>
                                ) : null}
                              </div>
                              <span>Başarı: %{Math.round(pct)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {partitionedDetailSections.linkedTyt.length > 0 ||
                    partitionedDetailSections.outOfTrack.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                        {partitionedDetailSections.linkedTyt.length > 0 ? (
                          <button
                            type="button"
                            className="sp-btn sp-btn-secondary sp-btn-sm"
                            onClick={() => setShowLinkedTytSections((v) => !v)}
                          >
                            {showLinkedTytSections ? <EyeOff size={14} /> : <Eye size={14} />}
                            <span>
                              {showLinkedTytSections
                                ? 'Bağlı TYT derslerini gizle'
                                : `Bağlı TYT sonuçlarını göster (${partitionedDetailSections.linkedTyt.length})`}
                            </span>
                          </button>
                        ) : null}

                        {partitionedDetailSections.outOfTrack.length > 0 ? (
                          <button
                            type="button"
                            className="sp-btn sp-btn-secondary sp-btn-sm"
                            onClick={() => setShowOutOfTrackSections((v) => !v)}
                          >
                            {showOutOfTrackSections ? <EyeOff size={14} /> : <Eye size={14} />}
                            <span>
                              {showOutOfTrackSections
                                ? 'Alan dışı testleri gizle'
                                : `Alan dışı testleri göster (${partitionedDetailSections.outOfTrack.length})`}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </section>

                  {/* En Kolay Net Artışı Radarı */}
                  <section className="sp-card">
                    <div className="sp-card-header">
                      <div>
                        <span className="sp-eyebrow">Bu Sınavdaki Öncelikli Kazanım Fırsatların</span>
                        <h2>
                          <Radar size={17} style={{ verticalAlign: -3, marginRight: 6 }} />
                          En Kolay Net Artışı Radarı
                        </h2>
                      </div>
                    </div>

                    {detail.quick_gain_radar.length === 0 ? (
                      <div className="sp-empty-box">
                        <Sparkles size={28} />
                        <p>
                          Bu sınavda kendi alanındaki konu bazlı kaçan soru detayı bulunmuyor
                          veya tüm kazanımları tamamladın!
                        </p>
                      </div>
                    ) : (
                      <div className="sp-stack" style={{ gap: 8 }}>
                        {detail.quick_gain_radar.map((opp, idx) => (
                          <div
                            key={`${opp.section_name}-${opp.topic_name}-${idx}`}
                            className="sp-row-card"
                          >
                            <div className="sp-row-copy">
                              <strong>
                                <span
                                  className="sp-dot"
                                  style={{
                                    backgroundColor: opp.color,
                                    marginRight: 7,
                                    verticalAlign: -1,
                                  }}
                                />
                                {opp.topic_name}
                              </strong>
                              <span>
                                {opp.section_name} · {opp.hint}
                              </span>
                            </div>
                            <div className="sp-exam-radar-actions">
                              <span className="sp-chip sp-chip-emerald" style={{ fontWeight: 700 }}>
                                +{opp.potential_net_gain} Net
                              </span>
                              <button
                                type="button"
                                className="sp-btn sp-btn-primary sp-btn-sm sp-heat-focus-btn"
                                onClick={() =>
                                  startFocus({
                                    mode: 'pomodoro',
                                    customTitle: `${opp.section_name} — ${opp.topic_name}`,
                                  })
                                }
                              >
                                <Flame size={13} />
                                <span>Odaklan</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              ) : null}
            </div>
          </div>
            </>
          ) : null}

          {/* 5. Dönemlik Konu Hakimiyet Isı Haritası (Ayrı Sekmede Hızlı Erişim + Tek Tık Odaklan) */}
          {hasHeatmap && activeSection === 'heatmap' ? (
            <section className="sp-card">
              <div className="sp-card-header" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <span className="sp-eyebrow">Son Sınavların Birleşik Kazanım Matrisi</span>
                  <h2>
                    <Target size={17} style={{ verticalAlign: -3, marginRight: 6 }} />
                    Konu Hakimiyet Isı Haritası
                  </h2>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <div className="sp-exam-seg-toggle" role="group" aria-label="Konu filtresi">
                    <button
                      type="button"
                      className="sp-exam-seg-btn"
                      data-active={heatmapFilter === 'all' ? '1' : '0'}
                      onClick={() => setHeatmapFilter('all')}
                    >
                      Tümü ({heatmapStats.totalTopics})
                    </button>
                    <button
                      type="button"
                      className="sp-exam-seg-btn"
                      data-active={heatmapFilter === 'weak' ? '1' : '0'}
                      onClick={() => setHeatmapFilter('weak')}
                    >
                      Öncelikli ({heatmapStats.weakTopics})
                    </button>
                  </div>
                  <div className="sp-pill-bar">
                    <span className="sp-chip sp-chip-emerald">≥%75 Güçlü</span>
                    <span className="sp-chip sp-chip-accent">%55–74 İyi</span>
                    <span className="sp-chip sp-chip-warm">%35–54 Gelişmeli</span>
                    <span className="sp-chip sp-chip-danger">&lt;%35 Öncelikli</span>
                  </div>
                </div>
              </div>

              <div className="sp-stack" style={{ gap: 10 }}>
                {overview.mastery_heatmap
                  .map((sec) => ({
                    ...sec,
                    visibleTopics:
                      heatmapFilter === 'weak'
                        ? sec.topics.filter(
                            (t) => t.level === 'critical' || t.level === 'developing',
                          )
                        : sec.topics,
                  }))
                  .filter((sec) => sec.visibleTopics.length > 0)
                  .map((sec, idx) => {
                    const isOpen =
                      expandedHeatmapSec === null ? idx < 3 : expandedHeatmapSec === sec.section_name;
                    return (
                      <div
                        key={sec.section_name}
                        style={{
                          borderRadius: 14,
                          border: '1px solid var(--sp-border)',
                          background: 'var(--sp-surface-2)',
                          padding: '12px 14px',
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedHeatmapSec(isOpen ? '__NONE__' : sec.section_name)
                          }
                          style={{
                            width: '100%',
                            background: 'transparent',
                            border: 'none',
                            padding: 0,
                            color: 'var(--sp-ink)',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <strong style={{ fontSize: 14.5 }}>
                            <span
                              className="sp-dot"
                              style={{
                                backgroundColor: sec.color,
                                marginRight: 8,
                                verticalAlign: -1,
                              }}
                            />
                            {sec.section_name}{' '}
                            <small style={{ fontWeight: 500, color: 'var(--sp-muted)' }}>
                              ({sec.visibleTopics.length} konu)
                            </small>
                          </strong>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <span style={{ fontSize: 12.5, color: 'var(--sp-muted)' }}>
                              Ortalama Hakimiyet: <strong>%{sec.average_mastery_percent}</strong>
                            </span>
                            {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                          </div>
                        </button>

                        {isOpen ? (
                          <div className="sp-heatmap-grid" style={{ marginTop: 12 }}>
                            {sec.visibleTopics.map((topic) => {
                              const needsFocus =
                                topic.level === 'critical' || topic.level === 'developing';
                              return (
                                <div
                                  key={topic.topic_name}
                                  className="sp-heat-cell"
                                  data-level={topic.level}
                                >
                                  <strong>{topic.topic_name}</strong>
                                  <span>
                                    %{topic.mastery_percent} başarı · {topic.correct}D/
                                    {topic.wrong}Y/{topic.empty}B
                                  </span>
                                  {needsFocus ? (
                                    <button
                                      type="button"
                                      className="sp-heat-cell-focus"
                                      onClick={() =>
                                        startFocus({
                                          mode: 'pomodoro',
                                          customTitle: `${sec.section_name} — ${topic.topic_name}`,
                                        })
                                      }
                                    >
                                      <Flame size={12} />
                                      <span>Odaklan</span>
                                    </button>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                {heatmapFilter === 'weak' && heatmapStats.weakTopics === 0 ? (
                  <div className="sp-empty-box" style={{ padding: '24px 12px' }}>
                    <Sparkles size={26} />
                    <p>Harika! Bu sınav türünde öncelikli veya gelişmeli seviyede konu kalmadı.</p>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}
        </>
      )}
    </>
  );
}

export default function StudentExamsAndHeatmapPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Sınavlar yükleniyor…" />}>
      <StudentExamsAndHeatmapInner />
    </Suspense>
  );
}
