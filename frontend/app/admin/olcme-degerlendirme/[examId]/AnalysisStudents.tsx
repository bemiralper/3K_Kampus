'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  MessageCircle,
  ScanLine,
  Search,
  TrendingDown,
  TrendingUp,
  AlertCircle,
  X,
} from 'lucide-react';
import { resolveCoachPhotoUrl } from '@/lib/coach-media';
import { downloadBlob } from '@/lib/download-file';
import { analysisApi } from '../../../../components/olcme/api';
import PdfExportModal from '../../../../components/olcme/PdfExportModal';
import KarneNotifyModal from '../../../../components/olcme/analysis/KarneNotifyModal';
import KarneBulkNotifyModal from '../../../../components/olcme/analysis/KarneBulkNotifyModal';
import InfoTip from '../../../../components/olcme/analysis/InfoTip';
import { ALAN_LABELS } from '../../../../components/olcme/pdfExport';
import { leafExamSections } from '../../../../components/olcme/section-ranges';
import type { ExamDetail, ExamSection, KarneWaStatus, StudentAnalysis } from '../../../../components/olcme/types';
import OpticalSheetModal from '../../../../components/olcme/workspace/stages/upload/OpticalSheetModal';
import { WsAvatar, WsSelect } from '../../../../components/olcme/workspace/controls/WsControls';
import s from '../../../../components/olcme/workspace/stages/analysis/studentsStudio.module.css';
import { SortTh, LoadState, type SortDir } from './analysis-ui';
import {
  ALAN_TO_PT, fmt, fmtInt, mainSections, NO_CLASS, norm, PT_LABEL, ptKeysFor, RANKED_EXAM_TYPES,
  studentEstimate, studentNet, studentScore, type PtKey,
} from './analysis-utils';
import type { Resource } from './AnalysisTab';

type Layout = 'ozet' | 'testler' | 'dersler';
type SortKey = 'rank' | 'name' | 'net' | 'puan' | 'trend' | `sec:${number}` | `pt:${PtKey}`;
type QuickFilter = 'all' | 'unmatched' | 'wa_failed' | 'up' | 'down';

type RankingsBundle = Awaited<ReturnType<typeof analysisApi.rankings>>;

interface Props {
  exam: ExamDetail;
  students: Resource<StudentAnalysis[]>;
  sessionId?: number;
  rankingYear: number;
  classFilter: string;
  onClassFilter: (v: string) => void;
  onSelect: (st: StudentAnalysis) => void;
}

const EPS = 0.005;

function Avatar({ foto, name, size = 34 }: { foto?: string | null; name: string; size?: number }) {
  const src = resolveCoachPhotoUrl(foto);
  return <WsAvatar src={src} name={name} size={size} />;
}

function fmtShortDate(iso?: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function waMeta(wa?: KarneWaStatus | null) {
  if (!wa || !wa.status) return null;
  const st = wa.status.toUpperCase();
  const when = fmtShortDate(wa.at);
  const counts = wa.total && wa.total > 1
    ? ` (${wa.total} alıcı: ${wa.read ?? 0} okundu, ${wa.delivered ?? 0} iletildi${wa.failed ? `, ${wa.failed} hata` : ''})`
    : '';
  const detail = [
    when,
    counts.trim(),
    wa.failed_reason ? `Sebep: ${wa.failed_reason}` : '',
  ].filter(Boolean).join(' · ');

  if (st === 'READ') return { label: 'Okundu', cls: s.waRead, icon: 'read' as const, title: `Okundu${detail ? ` · ${detail}` : ''}` };
  if (st === 'DELIVERED') return { label: 'İletildi', cls: s.waDelivered, icon: 'delivered' as const, title: `İletildi${detail ? ` · ${detail}` : ''}` };
  if (st === 'SENT') return { label: 'Gönderildi', cls: s.waSent, icon: 'sent' as const, title: `Gönderildi${detail ? ` · ${detail}` : ''}` };
  if (st === 'FAILED') return { label: 'Hata', cls: s.waFailed, icon: 'failed' as const, title: `Gönderilemedi${detail ? ` · ${detail}` : ''}` };
  if (st === 'PENDING' || st === 'QUEUED' || st === 'SENDING') {
    return { label: 'Bekliyor', cls: s.waPending, icon: 'pending' as const, title: `Kuyrukta${detail ? ` · ${detail}` : ''}` };
  }
  return null;
}

function hasWaError(wa?: KarneWaStatus | null) {
  return Boolean(wa && (wa.status?.toUpperCase() === 'FAILED' || (wa.failed ?? 0) > 0));
}

function WaPill({ wa }: { wa?: KarneWaStatus | null }) {
  const meta = waMeta(wa);
  if (!meta) return <span className={s.waNone} title="Henüz karne gönderimi yok">—</span>;
  const partialFail = meta.icon !== 'failed' && (wa?.failed ?? 0) > 0;
  return (
    <span className={`${s.waBadge} ${meta.cls}`} title={meta.title}>
      {meta.icon === 'read' && <CheckCheck size={11} />}
      {meta.icon === 'delivered' && <CheckCheck size={11} />}
      {meta.icon === 'sent' && <Check size={11} />}
      {meta.icon === 'failed' && <AlertCircle size={11} />}
      {meta.icon === 'pending' && <Clock size={11} />}
      <span>{meta.label}</span>
      {partialFail && <span className={s.waPartial} aria-label="Kısmi gönderim hatası" />}
    </span>
  );
}

function TrendChip({ diff, examName }: { diff?: number | null; examName?: string | null }) {
  if (diff == null) return null;
  const label = `${diff > 0 ? '+' : ''}${fmt(diff, 2)}`;
  const tip = examName ? `Önceki sınav (${examName}): ${label} net` : `Önceki sınava göre: ${label} net`;
  if (diff > EPS) {
    return (
      <span className={s.trendUp} title={tip}>
        <TrendingUp size={11} />
        {label}
      </span>
    );
  }
  if (diff < -EPS) {
    return (
      <span className={s.trendDown} title={tip}>
        <TrendingDown size={11} />
        {label}
      </span>
    );
  }
  return <span className={s.trendFlat} title={tip}>0,00</span>;
}

function matchesSmartQuery(st: StudentAnalysis, rawQuery: string, netVal: number, puanVal: number): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return true;
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const haystack = norm(`${st.student_name} ${st.raw_student_id || ''} ${st.sinif || ''} ${st.alan ? (ALAN_LABELS[st.alan] ?? st.alan) : ''}`);

  for (const rawTok of tokens) {
    const tok = norm(rawTok);
    const numMatch = tok.match(/^(net|puan)(>=|<=|>|<|=)(-?\d+(?:[.,]\d+)?)$/);
    if (numMatch) {
      const target = numMatch[1] === 'net' ? netVal : puanVal;
      const op = numMatch[2];
      const val = Number(numMatch[3].replace(',', '.'));
      if (op === '>' && !(target > val)) return false;
      if (op === '>=' && !(target >= val)) return false;
      if (op === '<' && !(target < val)) return false;
      if (op === '<=' && !(target <= val)) return false;
      if (op === '=' && !(Math.abs(target - val) < 0.05)) return false;
      continue;
    }
    if (tok === 'yukseldi' || tok === 'arti') {
      if (!(st.prev_net_diff != null && st.prev_net_diff > EPS)) return false;
      continue;
    }
    if (tok === 'dustu' || tok === 'eksi') {
      if (!(st.prev_net_diff != null && st.prev_net_diff < -EPS)) return false;
      continue;
    }
    if (tok === 'hata' || tok === 'wa:hata') {
      if (!hasWaError(st.karne_wa_status)) return false;
      continue;
    }
    if (tok === 'okundu' || tok === 'wa:okundu') {
      if (st.karne_wa_status?.status !== 'READ') return false;
      continue;
    }
    if (tok === 'eslesmedi') {
      if (st.student_id) return false;
      continue;
    }
    if (tok.startsWith('kitapcik:')) {
      const wanted = tok.slice('kitapcik:'.length).toUpperCase();
      if ((st.booklet || '').toUpperCase() !== wanted) return false;
      continue;
    }
    if (tok.startsWith('sinif:')) {
      const wanted = tok.slice('sinif:'.length);
      if (!norm(st.sinif || '').includes(wanted)) return false;
      continue;
    }
    if (!haystack.includes(tok)) return false;
  }
  return true;
}

function areaTooltip(item: { name: string; net: number; basari?: number }) {
  return item.basari != null
    ? `${item.name}: ${fmt(item.net, 2)} net (%${item.basari})`
    : `${item.name}: ${fmt(item.net, 2)} net`;
}

export default function AnalysisStudents({ exam, students, sessionId, rankingYear, classFilter, onClassFilter, onSelect }: Props) {
  const examType = exam.exam_type;
  const ptKeys = ptKeysFor(examType);
  const multiPt = ptKeys.length > 0;
  const ranked = RANKED_EXAM_TYPES.includes(examType);

  const [search, setSearch] = useState('');
  const [alan, setAlan] = useState('');
  const [pt, setPt] = useState<PtKey | null>(multiPt ? 'SAY' : null);
  const [measure, setMeasure] = useState<'puan' | 'net'>('puan');
  const [layout, setLayout] = useState<Layout>('ozet');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('rank');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [focusedIndex, setFocusedIndex] = useState<number>(-1);

  const [menuOpen, setMenuOpen] = useState(false);
  const [exporting, setExporting] = useState('');
  const [exportError, setExportError] = useState('');
  const [pdfMode, setPdfMode] = useState<'students' | 'rankings' | null>(null);
  const [rankingsData, setRankingsData] = useState<RankingsBundle | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStudents, setBulkStudents] = useState<StudentAnalysis[] | null>(null);
  const [notify, setNotify] = useState<StudentAnalysis | null>(null);
  const [opticalAnswerId, setOpticalAnswerId] = useState<number | null>(null);
  const [pdfBusyId, setPdfBusyId] = useState<number | null>(null);
  const [bulkPdfBusy, setBulkPdfBusy] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<number, HTMLTableRowElement>>(new Map());

  const list = useMemo(() => students.data ?? [], [students.data]);

  useEffect(() => { setRankingsData(null); }, [sessionId, rankingYear]);

  useEffect(() => {
    setSelectedIds(prev => {
      if (prev.size === 0) return prev;
      const valid = new Set(list.map(st => st.answer_id));
      const next = new Set([...prev].filter(id => valid.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [list]);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  const classes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const st of list) {
      if (!st.student_id) continue;
      const key = st.sinif || NO_CLASS;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts.entries()].sort((x, y) => x[0].localeCompare(y[0], 'tr'));
  }, [list]);

  const alanCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const st of list) if (st.alan) counts[st.alan] = (counts[st.alan] ?? 0) + 1;
    return counts;
  }, [list]);

  const bookletChoices = useMemo(() => {
    if (exam.booklet_type === 'ABCD') return ['A', 'B', 'C', 'D'];
    if (exam.booklet_type === 'AB') return ['A', 'B'];
    const found = Array.from(new Set(list.map(st => (st.booklet || '').toUpperCase()).filter(Boolean))).sort();
    return found.length >= 2 ? found : ['A', 'B'];
  }, [exam.booklet_type, list]);

  const countsMeta = useMemo(() => {
    let unmatched = 0;
    let waFailed = 0;
    let waTotal = 0;
    let waDelivered = 0;
    let up = 0;
    let down = 0;
    let hasTrend = false;
    for (const st of list) {
      if (!st.student_id) unmatched += 1;
      if (st.karne_wa_status?.status) {
        waTotal += 1;
        const w = st.karne_wa_status.status.toUpperCase();
        if (hasWaError(st.karne_wa_status)) waFailed += 1;
        if (w === 'READ' || w === 'DELIVERED' || w === 'SENT') waDelivered += 1;
      }
      if (st.prev_net_diff != null) {
        hasTrend = true;
        if (st.prev_net_diff > EPS) up += 1;
        else if (st.prev_net_diff < -EPS) down += 1;
      }
    }
    return { unmatched, waFailed, waTotal, waDelivered, up, down, hasTrend };
  }, [list]);

  const changeAlan = (value: string) => {
    setAlan(value);
    if (multiPt) {
      const mapped = ALAN_TO_PT[value];
      setPt(mapped && ptKeys.includes(mapped) ? mapped : 'SAY');
    }
  };

  const classValid = !classFilter || classes.some(([k]) => k === classFilter);

  const base = useMemo(() => list.filter(st => {
    if (classFilter && classValid && (!st.student_id || (st.sinif || NO_CLASS) !== classFilter)) return false;
    if (alan && st.alan !== alan) return false;
    return true;
  }), [list, classFilter, classValid, alan]);

  const measureOf = useCallback(
    (st: StudentAnalysis) => (measure === 'net' ? studentNet(st, pt) : studentScore(st, pt)),
    [measure, pt],
  );

  const ranks = useMemo(() => {
    const ordered = [...base].sort((x, y) => measureOf(y) - measureOf(x));
    const map = new Map<number, number>();
    let prevValue: number | null = null;
    let prevRank = 0;
    ordered.forEach((st, idx) => {
      const v = measureOf(st);
      const rank = prevValue !== null && Math.abs(v - prevValue) < EPS ? prevRank : idx + 1;
      map.set(st.answer_id, rank);
      prevValue = v;
      prevRank = rank;
    });
    return map;
  }, [base, measureOf]);

  const testSections = useMemo(() => mainSections(exam.sections), [exam.sections]);
  const leafSections = useMemo(() => leafExamSections(exam.sections), [exam.sections]);
  const columns: ExamSection[] = layout === 'testler' ? testSections : layout === 'dersler' ? leafSections : [];

  const secOf = (st: StudentAnalysis, id: number) => st.section_details.find(d => d.section_id === id);

  const visible = useMemo(() => {
    const rows = base.filter(st => {
      if (quickFilter === 'unmatched' && st.student_id) return false;
      if (quickFilter === 'wa_failed' && !hasWaError(st.karne_wa_status)) return false;
      if (quickFilter === 'up' && !(st.prev_net_diff != null && st.prev_net_diff > EPS)) return false;
      if (quickFilter === 'down' && !(st.prev_net_diff != null && st.prev_net_diff < -EPS)) return false;
      return matchesSmartQuery(st, search, studentNet(st, pt), studentScore(st, pt));
    });
    const value = (st: StudentAnalysis): number | string => {
      if (sortKey === 'rank') return ranks.get(st.answer_id) ?? 0;
      if (sortKey === 'name') return st.student_name;
      if (sortKey === 'net') return studentNet(st, pt);
      if (sortKey === 'puan') return studentScore(st, pt);
      if (sortKey === 'trend') return st.prev_net_diff ?? -9999;
      if (sortKey.startsWith('pt:')) return st.puan_turleri?.[sortKey.slice(3) as PtKey]?.puan ?? 0;
      return secOf(st, Number(sortKey.slice(4)))?.net ?? -999;
    };
    return rows.sort((x, y) => {
      const vx = value(x);
      const vy = value(y);
      const cmp = typeof vx === 'string' ? vx.localeCompare(String(vy), 'tr') : vx - (vy as number);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [base, search, quickFilter, sortKey, sortDir, ranks, pt]);

  const kpis = useMemo(() => {
    if (!visible.length) return null;
    let sumNet = 0;
    let sumScore = 0;
    let maxNet = -Infinity;
    let minNet = Infinity;
    let waSent = 0;
    let waFail = 0;
    for (const st of visible) {
      const n = studentNet(st, pt);
      sumNet += n;
      sumScore += studentScore(st, pt);
      if (n > maxNet) maxNet = n;
      if (n < minNet) minNet = n;
      if (st.karne_wa_status?.status) {
        const w = st.karne_wa_status.status.toUpperCase();
        if (w === 'READ' || w === 'DELIVERED' || w === 'SENT') waSent += 1;
        if (hasWaError(st.karne_wa_status)) waFail += 1;
      }
    }
    return {
      avgNet: sumNet / visible.length,
      avgScore: sumScore / visible.length,
      maxNet,
      minNet,
      waSent,
      waFail,
    };
  }, [visible, pt]);

  useEffect(() => {
    if (focusedIndex >= visible.length) setFocusedIndex(visible.length - 1);
  }, [visible.length, focusedIndex]);

  // Klavye kısayolları: J/K/↑/↓ hareket, Enter karne, O optik, W WhatsApp
  useEffect(() => {
    const anyModalOpen = !!pdfMode || bulkOpen || !!notify || !!opticalAnswerId;
    if (anyModalOpen || !visible.length) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement | null)?.isContentEditable) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex(i => {
          const next = Math.min(visible.length - 1, i + 1);
          const id = visible[next]?.answer_id;
          if (id != null) rowRefs.current.get(id)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
      } else if (key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex(i => {
          const next = Math.max(0, i <= 0 ? 0 : i - 1);
          const id = visible[next]?.answer_id;
          if (id != null) rowRefs.current.get(id)?.scrollIntoView({ block: 'nearest' });
          return next;
        });
      } else if (e.key === 'Enter' && focusedIndex >= 0 && visible[focusedIndex]) {
        e.preventDefault();
        onSelect(visible[focusedIndex]);
      } else if (key === 'o' && focusedIndex >= 0 && visible[focusedIndex]) {
        e.preventDefault();
        setOpticalAnswerId(visible[focusedIndex].answer_id);
      } else if (key === 'w' && focusedIndex >= 0 && visible[focusedIndex]?.student_id) {
        e.preventDefault();
        setNotify(visible[focusedIndex]);
      } else if (e.key === 'Escape') {
        setFocusedIndex(-1);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [visible, focusedIndex, pdfMode, bulkOpen, notify, opticalAnswerId, onSelect]);

  const onSort = (k: SortKey) => {
    if (k === sortKey) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
      return;
    }
    setSortKey(k);
    setSortDir(k === 'rank' || k === 'name' ? 'asc' : 'desc');
  };

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const allVisibleSelected = visible.length > 0 && visible.every(st => selectedIds.has(st.answer_id));
  const toggleAllVisible = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const st of visible) next.delete(st.answer_id);
      } else {
        for (const st of visible) next.add(st.answer_id);
      }
      return next;
    });
  };

  const selectedMatchedStudents = useMemo(
    () => list.filter(st => selectedIds.has(st.answer_id) && st.student_id),
    [list, selectedIds],
  );

  const uniqueSiniflar = useMemo(
    () => Array.from(new Set(list.map(st => st.sinif).filter(Boolean))) as string[],
    [list],
  );

  const exportTable = async (format: 'xlsx' | 'csv') => {
    setMenuOpen(false);
    setExporting(format);
    setExportError('');
    try {
      const blob = await analysisApi.exportRankings(format, exam.id, sessionId, rankingYear, alan || null);
      downloadBlob(blob, `${exam.name}_Siralama.${format}`.replace(/\s+/g, '_'));
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Dışa aktarılamadı.');
    } finally {
      setExporting('');
    }
  };

  const openRankingsPdf = async () => {
    setMenuOpen(false);
    if (rankingsData) {
      setPdfMode('rankings');
      return;
    }
    setExporting('rankings');
    setExportError('');
    try {
      const data = await analysisApi.rankings(exam.id, sessionId, rankingYear);
      setRankingsData(data);
      setPdfMode('rankings');
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Sıralama verisi alınamadı.');
    } finally {
      setExporting('');
    }
  };

  const downloadOne = async (st: StudentAnalysis) => {
    setPdfBusyId(st.answer_id);
    setExportError('');
    try {
      await analysisApi.downloadKarnePdf(exam.id, st.answer_id, rankingYear);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Karne indirilemedi.');
    } finally {
      setPdfBusyId(null);
    }
  };

  const downloadSelectedPdf = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    setBulkPdfBusy(true);
    setExportError('');
    try {
      await analysisApi.downloadKarnelerPdf(exam.id, ids, rankingYear);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Seçili karneler indirilemedi.');
    } finally {
      setBulkPdfBusy(false);
    }
  };

  const filtersActive = !!(search || alan || (classFilter && classValid) || quickFilter !== 'all');
  const clearFilters = () => {
    setSearch('');
    changeAlan('');
    onClassFilter('');
    setQuickFilter('all');
  };

  const netHeader = examType === 'YKS_AYT' ? 'Alan neti' : 'Net';

  const renderRank = (answerId: number) => {
    const r = ranks.get(answerId) ?? 0;
    if (r === 1) return <span className={`${s.medal} ${s.medal1}`} title={`1 / ${base.length}`}>1</span>;
    if (r === 2) return <span className={`${s.medal} ${s.medal2}`} title={`2 / ${base.length}`}>2</span>;
    if (r === 3) return <span className={`${s.medal} ${s.medal3}`} title={`3 / ${base.length}`}>3</span>;
    return (
      <span className={s.rankWrap}>
        <span className={s.rankNum}>{r}</span>
        <span className={s.rankOf}>/{base.length}</span>
      </span>
    );
  };

  return (
    <LoadState loading={students.loading} error={students.error} onRetry={students.reload} hasData={!!students.data}>
      <section className={s.panel}>
        {/* Araç Çubuğu */}
        <div className={s.toolbar}>
          <div className={s.searchBox}>
            <Search size={15} />
            <input
              type="text"
              role="searchbox"
              placeholder="Ara veya akıllı filtre (ör. catal, net>90, yukseldi, kitapcik:b)"
              value={search}
              onChange={e => setSearch(e.target.value)}
              aria-label="Öğrenci ara"
            />
            {search && (
              <button
                type="button"
                className={s.searchClear}
                onClick={() => setSearch('')}
                aria-label="Aramayı temizle"
              >
                <X size={12} />
              </button>
            )}
          </div>
          <div className={s.toolbarEnd}>
            <div className={s.menuWrap} ref={menuRef}>
              <button type="button" className={s.btnGhost} onClick={() => setMenuOpen(o => !o)} aria-expanded={menuOpen} disabled={!!exporting}>
                <Download size={14} />
                {exporting ? 'Hazırlanıyor…' : 'Dışa aktar'}
              </button>
              {menuOpen && (
                <div className={s.menu} role="menu">
                  <button type="button" role="menuitem" onClick={() => exportTable('xlsx')}>Sıralama · Excel</button>
                  <button type="button" role="menuitem" onClick={() => exportTable('csv')}>Sıralama · CSV</button>
                  <button type="button" role="menuitem" onClick={openRankingsPdf}>Sıralama · PDF</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setPdfMode('students'); }}>Karneler · PDF</button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Düzen Sekmeleri, Filtre Seçicileri & Hızlı Filtreler */}
        <div className={s.subbar}>
          <div className={s.filterRow}>
            <div className={s.layoutTabs} role="tablist" aria-label="Tablo düzeni">
              {([['ozet', 'Özet'], ['testler', 'Testler'], ['dersler', 'Dersler']] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={layout === k}
                  className={`${s.layoutTab} ${layout === k ? s.layoutTabOn : ''}`}
                  onClick={() => setLayout(k)}
                >
                  {label}
                </button>
              ))}
            </div>
            {classes.length > 1 && (
              <div className={s.selectSlot}>
                <WsSelect
                  ariaLabel="Sınıf"
                  value={classValid ? classFilter : ''}
                  options={[
                    { value: '', label: 'Tüm sınıflar' },
                    ...classes.map(([k, n]) => ({
                      value: k,
                      label: `${k === NO_CLASS ? 'Sınıfsız' : k} (${n})`,
                    })),
                  ]}
                  onChange={onClassFilter}
                />
              </div>
            )}
            {Object.keys(alanCounts).length > 1 && (
              <div className={s.selectSlot}>
                <WsSelect
                  ariaLabel="Alan"
                  value={alan}
                  options={[
                    { value: '', label: 'Tüm alanlar' },
                    ...Object.entries(ALAN_LABELS)
                      .filter(([k]) => Boolean(alanCounts[k]))
                      .map(([k, label]) => ({
                        value: k,
                        label: `${label} (${alanCounts[k]})`,
                      })),
                  ]}
                  onChange={changeAlan}
                />
              </div>
            )}
            {multiPt && (
              <div className={s.selectSlot}>
                <WsSelect
                  ariaLabel="Puan türü"
                  value={pt ?? 'SAY'}
                  options={ptKeys.map(k => ({ value: k, label: `${PT_LABEL[k]} puanı` }))}
                  onChange={v => setPt(v as PtKey)}
                />
              </div>
            )}
            <div className={s.selectSlot}>
              <WsSelect
                ariaLabel="Sıralama ölçütü"
                value={measure}
                options={[
                  { value: 'puan', label: 'Puana göre' },
                  { value: 'net', label: 'Nete göre' },
                ]}
                onChange={v => setMeasure(v === 'net' ? 'net' : 'puan')}
              />
            </div>
          </div>
          <div className={s.quickRow}>
            {countsMeta.unmatched > 0 && (
              <button
                type="button"
                className={quickFilter === 'unmatched' ? s.chipWarnOn : s.chip}
                onClick={() => setQuickFilter(q => (q === 'unmatched' ? 'all' : 'unmatched'))}
              >
                {countsMeta.unmatched} eşleşmemiş
              </button>
            )}
            {countsMeta.waFailed > 0 && (
              <button
                type="button"
                className={quickFilter === 'wa_failed' ? s.chipBadOn : s.chip}
                onClick={() => setQuickFilter(q => (q === 'wa_failed' ? 'all' : 'wa_failed'))}
              >
                WA hata ({countsMeta.waFailed})
              </button>
            )}
            {countsMeta.hasTrend && countsMeta.up > 0 && (
              <button
                type="button"
                className={quickFilter === 'up' ? s.chipOn : s.chip}
                onClick={() => setQuickFilter(q => (q === 'up' ? 'all' : 'up'))}
              >
                Yükselen ({countsMeta.up})
              </button>
            )}
            {countsMeta.hasTrend && countsMeta.down > 0 && (
              <button
                type="button"
                className={quickFilter === 'down' ? s.chipBadOn : s.chip}
                onClick={() => setQuickFilter(q => (q === 'down' ? 'all' : 'down'))}
              >
                Düşen ({countsMeta.down})
              </button>
            )}
            {filtersActive && (
              <button type="button" className={s.linkBtn} onClick={clearFilters}>
                Temizle
              </button>
            )}
          </div>
        </div>

        {/* Filtrelenmiş Mini-KPI Şeridi */}
        {kpis && (
          <div className={s.kpiStrip}>
            <div className={s.kpiCell}>
              <span className={s.kpiLabel}>Gösterilen</span>
              <span className={s.kpiVal}>
                {visible.length}
                {visible.length !== list.length && <span className={s.kpiSub}>/ {list.length}</span>}
              </span>
            </div>
            <div className={s.kpiCell}>
              <span className={s.kpiLabel}>Ort. Net</span>
              <span className={`${s.kpiVal} ${s.kpiBrand}`}>{fmt(kpis.avgNet)}</span>
            </div>
            <div className={s.kpiCell}>
              <span className={s.kpiLabel}>En Yüksek</span>
              <span className={`${s.kpiVal} ${s.kpiGood}`}>{fmt(kpis.maxNet)}</span>
            </div>
            <div className={s.kpiCell}>
              <span className={s.kpiLabel}>En Düşük</span>
              <span className={`${s.kpiVal} ${kpis.minNet < 0 ? s.kpiBad : ''}`}>{fmt(kpis.minNet)}</span>
            </div>
            <div className={s.kpiCell}>
              <span className={s.kpiLabel}>{multiPt ? `Ort. ${PT_LABEL[pt ?? 'SAY']} Puan` : 'Ort. Puan'}</span>
              <span className={s.kpiVal}>{fmt(kpis.avgScore)}</span>
            </div>
            {countsMeta.waTotal > 0 && (
              <div className={s.kpiCell}>
                <span className={s.kpiLabel}>WA İletim</span>
                <span className={s.kpiVal}>
                  {kpis.waSent}
                  <span className={s.kpiSub}>/ {visible.length}</span>
                  {kpis.waFail > 0 && <span className={`${s.kpiSub} ${s.kpiBad}`}>· {kpis.waFail} hata</span>}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Çoklu Seçim Toplu İşlem Çubuğu */}
        {selectedIds.size > 0 && (
          <div className={s.bulkBar} role="region" aria-label="Toplu işlemler">
            <span className={s.bulkInfo}>
              {selectedIds.size} öğrenci seçildi
            </span>
            <div className={s.bulkActions}>
              <button
                type="button"
                className={s.bulkBtn}
                onClick={downloadSelectedPdf}
                disabled={bulkPdfBusy}
              >
                <FileText size={13} />
                {bulkPdfBusy ? 'Hazırlanıyor…' : 'Seçili PDF İndir'}
              </button>
              <button
                type="button"
                className={s.bulkBtnPrimary}
                onClick={() => { setBulkStudents(selectedMatchedStudents); setBulkOpen(true); }}
                disabled={selectedMatchedStudents.length === 0}
              >
                <MessageCircle size={13} />
                Seçili WhatsApp ({selectedMatchedStudents.length})
              </button>
              <button type="button" className={s.bulkBtn} onClick={() => setSelectedIds(new Set())}>
                <X size={13} />
                Seçimi temizle
              </button>
            </div>
          </div>
        )}

        {exportError && (
          <div className={s.alertErr} role="alert">
            <span>{exportError}</span>
            <button type="button" className={s.alertClose} onClick={() => setExportError('')} aria-label="Kapat">×</button>
          </div>
        )}

        {visible.length === 0 ? (
          <div className={s.empty}>
            <span>{list.length ? 'Filtreye uyan öğrenci yok.' : 'Öğrenci sonucu yok.'}</span>
            {filtersActive && <button type="button" className={s.linkBtn} onClick={clearFilters}>Filtreleri temizle</button>}
          </div>
        ) : (
          <div className={s.tableContainer}>
            {/* Masaüstü Tablo */}
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th className={s.thCheck}>
                      <input
                        type="checkbox"
                        className={s.checkbox}
                        checked={allVisibleSelected}
                        onChange={toggleAllVisible}
                        aria-label="Görünür öğrencilerin tümünü seç"
                      />
                    </th>
                    <SortTh k="rank" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={s.thNum} title={`${measure === 'net' ? 'Nete' : 'Puana'} göre sıralama.`}>Sıra</SortTh>
                    <SortTh k="name" sortKey={sortKey} sortDir={sortDir} onSort={onSort}>Öğrenci</SortTh>
                    <SortTh k="net" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={s.thNum}>{multiPt ? `${PT_LABEL[pt ?? 'SAY']} net` : netHeader}</SortTh>
                    {!multiPt && <SortTh k="puan" sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={s.thNum}>Puan</SortTh>}
                    {multiPt && layout === 'ozet' && ptKeys.map(k => (
                      <SortTh key={k} k={`pt:${k}` as SortKey} sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={`${s.thNum} ${k === pt ? s.ptOn : ''}`}>{PT_LABEL[k]}</SortTh>
                    ))}
                    {columns.map(sec => (
                      <SortTh key={sec.id} k={`sec:${sec.id}` as SortKey} sortKey={sortKey} sortDir={sortDir} onSort={onSort} className={s.thNum} title={`${sec.name} · ${sec.question_count} soru`}>
                        {sec.name}
                      </SortTh>
                    ))}
                    {layout === 'ozet' && <th className={`${s.thNum} ${s.colDYB}`}>D/Y/B</th>}
                    {layout === 'ozet' && ranked && <th className={`${s.thNum} ${s.colEst}`}>Tahmini <InfoTip tip="tahminiSiralama" /></th>}
                    {layout === 'ozet' && <th className={s.colAreas}>Güçlü · Odak</th>}
                    {layout === 'ozet' && <th>WA</th>}
                    <th className={s.thActions} aria-label="İşlemler" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((st, idx) => {
                    const est = studentEstimate(st, examType, multiPt ? pt : null);
                    const checked = selectedIds.has(st.answer_id);
                    const focused = idx === focusedIndex;
                    const strongAreas = st.strong_areas ?? [];
                    const weakAreas = st.weak_areas ?? [];
                    const strongShown = strongAreas.slice(0, 1);
                    const weakShown = weakAreas.slice(0, 1);
                    const hiddenCount = Math.max(0, (strongAreas.length - strongShown.length) + (weakAreas.length - weakShown.length));
                    return (
                      <tr
                        key={st.answer_id}
                        ref={el => {
                          if (el) rowRefs.current.set(st.answer_id, el);
                          else rowRefs.current.delete(st.answer_id);
                        }}
                        className={`${checked ? s.rowSelected : ''} ${focused ? s.rowFocused : ''}`}
                        onClick={() => { setFocusedIndex(idx); onSelect(st); }}
                      >
                        <td className={s.checkCell} onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            className={s.checkbox}
                            checked={checked}
                            onChange={() => toggleSelect(st.answer_id)}
                            aria-label={`${st.student_name} seç`}
                          />
                        </td>
                        <td className={s.num}>{renderRank(st.answer_id)}</td>
                        <td>
                          <div className={s.who}>
                            <Avatar foto={st.profil_foto} name={st.student_name} size={31} />
                            <div className={s.whoText}>
                              <div className={s.nameRow}>
                                <span className={s.name} title={st.student_name}>{st.student_name}</span>
                                {st.booklet && <span className={s.booklet} title={`${st.booklet} kitapçığı`}>{st.booklet}</span>}
                              </div>
                              <div className={s.meta}>
                                {!st.student_id
                                  ? <span className={s.pillWarn}>Eşleşmedi</span>
                                  : <>{st.sinif || 'Sınıfsız'}{st.alan ? ` · ${ALAN_LABELS[st.alan] ?? st.alan}` : ''}</>}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className={s.num} title={examType === 'YKS_AYT' ? `Tüm testler: ${fmt(st.toplam_net)}` : undefined}>
                          <div className={s.netStack}>
                            <span className={s.netVal}>{fmt(studentNet(st, pt))}</span>
                            <TrendChip diff={st.prev_net_diff} examName={st.prev_exam_name} />
                          </div>
                        </td>
                        {!multiPt && <td className={s.num}><span className={s.scoreAccent}>{fmt(st.puan)}</span></td>}
                        {multiPt && layout === 'ozet' && ptKeys.map(k => {
                          const row = st.puan_turleri?.[k];
                          return (
                            <td key={k} className={`${s.num} ${k === pt ? s.ptOn : ''}`}>
                              {row ? <><b>{fmt(row.puan)}</b><div className={s.meta}>{fmt(row.ayt_net)} net</div></> : '—'}
                            </td>
                          );
                        })}
                        {columns.map(sec => {
                          const d = secOf(st, sec.id);
                          return (
                            <td key={sec.id} className={s.num} title={d ? `${d.correct} doğru · ${d.wrong} yanlış · ${d.empty} boş` : undefined}>
                              {d ? (
                                <>
                                  <span className={d.net < 0 ? s.bad : undefined}>{fmt(d.net)}</span>
                                  {layout === 'testler' && <div className={s.meta}>{d.correct}D {d.wrong}Y</div>}
                                </>
                              ) : '—'}
                            </td>
                          );
                        })}
                        {layout === 'ozet' && (
                          <td className={`${s.num} ${s.colDYB}`}>
                            <span className={s.good}>{st.total_correct}</span>
                            <span className={s.dim}>/</span>
                            <span className={s.bad}>{st.total_wrong}</span>
                            <span className={s.dim}>/{st.total_empty}</span>
                          </td>
                        )}
                        {layout === 'ozet' && ranked && (
                          <td className={`${s.num} ${s.colEst}`} title={est.yuzdelik != null ? `%${fmt(est.yuzdelik, 1)} yüzdelik dilim` : undefined}>
                            <div>{est.sira ? fmtInt(est.sira) : '—'}</div>
                            {est.yuzdelik != null && <div className={s.meta}>%{fmt(est.yuzdelik, 1)}</div>}
                          </td>
                        )}
                        {layout === 'ozet' && (
                          <td className={s.colAreas}>
                            <div className={s.areas}>
                              {strongShown.map(x => (
                                <span key={`s${x.name}`} className={s.areaGood} title={areaTooltip(x)}>
                                  {x.name}
                                </span>
                              ))}
                              {weakShown.map(x => {
                                const midOrHigh = x.basari != null && x.basari >= 50;
                                const tipPrefix = x.basari != null && x.basari >= 75
                                  ? 'En düşük dersi — '
                                  : midOrHigh
                                    ? 'Gelişime açık — '
                                    : 'Öncelikli odak — ';
                                return (
                                  <span
                                    key={`w${x.name}`}
                                    className={midOrHigh ? s.areaFocus : s.areaBad}
                                    title={`${tipPrefix}${areaTooltip(x)}`}
                                  >
                                    {x.name}
                                  </span>
                                );
                              })}
                              {hiddenCount > 0 && (
                                <span
                                  className={s.areaMore}
                                  title={[...st.strong_areas, ...st.weak_areas].map(areaTooltip).join(' · ')}
                                >
                                  +{hiddenCount}
                                </span>
                              )}
                            </div>
                          </td>
                        )}
                        {layout === 'ozet' && (
                          <td><WaPill wa={st.karne_wa_status} /></td>
                        )}
                        <td className={s.tdActions} onClick={e => e.stopPropagation()}>
                          <div className={s.rowActions}>
                            <button
                              type="button"
                              className={s.actBtn}
                              onClick={() => setOpticalAnswerId(st.answer_id)}
                              title="Optik formu gör (O)"
                              aria-label={`${st.student_name} optik formunu aç`}
                            >
                              <ScanLine size={13} />
                            </button>
                            <button
                              type="button"
                              className={s.actBtn}
                              onClick={() => downloadOne(st)}
                              disabled={pdfBusyId === st.answer_id}
                              title="Karne PDF indir"
                              aria-label={`${st.student_name} karnesini indir`}
                            >
                              {pdfBusyId === st.answer_id ? '…' : <FileText size={13} />}
                            </button>
                            <button
                              type="button"
                              className={s.actBtn}
                              onClick={() => setNotify(st)}
                              disabled={!st.student_id}
                              title={st.student_id ? 'WhatsApp ile gönder (W)' : 'Eşleşmemiş kayıt gönderilemez'}
                              aria-label={`${st.student_name} karnesini WhatsApp ile gönder`}
                            >
                              <MessageCircle size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobil Kompakt Kart Görünümü */}
            <div className={s.mobileList}>
              {visible.map(st => {
                const checked = selectedIds.has(st.answer_id);
                return (
                  <article
                    key={st.answer_id}
                    className={`${s.mCard} ${checked ? s.mCardSelected : ''}`}
                    onClick={() => onSelect(st)}
                  >
                    <div className={s.mTop}>
                      <input
                        type="checkbox"
                        className={s.checkbox}
                        checked={checked}
                        onClick={e => e.stopPropagation()}
                        onChange={() => toggleSelect(st.answer_id)}
                        aria-label={`${st.student_name} seç`}
                      />
                      {renderRank(st.answer_id)}
                      <Avatar foto={st.profil_foto} name={st.student_name} size={32} />
                      <div className={s.mInfo}>
                        <div className={s.mNameRow}>
                          <span className={s.mName}>{st.student_name}</span>
                          {st.booklet && <span className={s.booklet}>{st.booklet}</span>}
                        </div>
                        <div className={s.meta}>
                          {!st.student_id
                            ? <span className={s.pillWarn}>Eşleşmedi</span>
                            : <>{st.sinif || 'Sınıfsız'}{st.alan ? ` · ${ALAN_LABELS[st.alan] ?? st.alan}` : ''}</>}
                        </div>
                      </div>
                      <div className={s.mNetBox}>
                        <span className={s.netVal}>{fmt(studentNet(st, pt))}</span>
                        <TrendChip diff={st.prev_net_diff} examName={st.prev_exam_name} />
                      </div>
                    </div>
                    <div className={s.mMid}>
                      <span>Puan: <b className={s.scoreAccent}>{fmt(studentScore(st, pt))}</b></span>
                      <span>
                        <b className={s.good}>{st.total_correct}D</b>{' '}
                        <b className={s.bad}>{st.total_wrong}Y</b>{' '}
                        <span>{st.total_empty}B</span>
                      </span>
                      <WaPill wa={st.karne_wa_status} />
                    </div>
                    <div className={s.mActions} onClick={e => e.stopPropagation()}>
                      <button type="button" className={s.mActBtn} onClick={() => onSelect(st)}>Karne</button>
                      <button type="button" className={s.mActBtn} onClick={() => setOpticalAnswerId(st.answer_id)}>Optik</button>
                      <button type="button" className={s.mActBtn} onClick={() => downloadOne(st)} disabled={pdfBusyId === st.answer_id}>
                        {pdfBusyId === st.answer_id ? '…' : 'PDF'}
                      </button>
                      <button type="button" className={s.mActBtn} onClick={() => setNotify(st)} disabled={!st.student_id}>WA</button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        <p className={s.footHint}>
          <span>
            {ranked
              ? `Tahmini sıra ÖSYM ${rankingYear} verisine göre Türkiye geneli tahminidir.`
              : 'Akıllı arama: net>90, puan<300, yukseldi, dustu, hata, kitapcik:b.'}
          </span>
          <span className={s.kbdHint}>
            <span className={s.kbd}>J</span>/<span className={s.kbd}>K</span> gez ·
            <span className={s.kbd}>Enter</span> karne ·
            <span className={s.kbd}>O</span> optik ·
            <span className={s.kbd}>W</span> WA
          </span>
        </p>
      </section>

      {pdfMode === 'students' && (
        <PdfExportModal
          mode="students"
          examId={exam.id}
          rankingYear={rankingYear}
          examName={exam.name}
          examType={examType}
          kurumAd={exam.kurum_adi}
          students={list}
          uniqueSiniflar={uniqueSiniflar}
          onClose={() => setPdfMode(null)}
        />
      )}
      {pdfMode === 'rankings' && rankingsData && (
        <PdfExportModal
          mode="rankings"
          examName={exam.name}
          examType={examType}
          kurumAd={exam.kurum_adi}
          sections={rankingsData.sections}
          rankings={rankingsData.rankings}
          uniqueSiniflar={uniqueSiniflar}
          referansYil={rankingYear}
          sectionAvgs={rankingsData.section_avgs}
          avgScore={rankingsData.avg_score}
          avgNet={rankingsData.avg_net}
          puanTurleriAvgs={rankingsData.puan_turleri_avgs}
          sinifAvgs={rankingsData.sinif_avgs}
          onClose={() => setPdfMode(null)}
        />
      )}
      {bulkOpen && (
        <KarneBulkNotifyModal
          examId={exam.id}
          examName={exam.name}
          examType={examType}
          students={bulkStudents ?? list.filter(st => st.student_id)}
          uniqueSiniflar={uniqueSiniflar}
          rankingYear={rankingYear}
          unmatchedCount={bulkStudents ? 0 : countsMeta.unmatched}
          onClose={() => { setBulkOpen(false); setBulkStudents(null); }}
        />
      )}
      {notify && (
        <KarneNotifyModal
          examId={exam.id}
          answerId={notify.answer_id}
          studentName={notify.student_name}
          rankingYear={rankingYear}
          onClose={() => setNotify(null)}
        />
      )}
      {opticalAnswerId != null && (
        <OpticalSheetModal
          examId={exam.id}
          answerId={opticalAnswerId}
          bookletChoices={bookletChoices}
          onClose={() => setOpticalAnswerId(null)}
          onSaved={() => { students.reload(); }}
        />
      )}
    </LoadState>
  );
}
