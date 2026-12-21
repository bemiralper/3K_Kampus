'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowDownWideNarrow,
  ArrowUpWideNarrow,
  Check,
  ChevronDown,
  Columns3,
  Eye,
  MoreVertical,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { AuditFlag, BookletSuspect, DATParseResultRow, ExamDetail, SessionAuditReport } from '../../../types';
import { WsAvatar } from '../../controls/WsControls';
import AuditHealthBar, { AUDIT_FLAG_META } from './AuditHealthBar';
import w from '../../theme.module.css';
import u from './uploadStudio.module.css';

type ResultFilter = 'all' | 'matched' | 'unmatched' | 'pending' | 'issues';
type MatchStatus = NonNullable<DATParseResultRow['match_status']>;

const fmtNet1 = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtNet2 = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const STATUS_LABEL: Record<MatchStatus, string> = {
  matched: 'Eşleşti',
  manual: 'Elle eşleşti',
  pending: 'Öneri var',
  conflict: 'Çakışma',
  not_found: 'Bulunamadı',
};

const MATCH_METHOD: Record<string, string> = {
  tc: 'TC kimlik',
  id: 'Öğrenci no',
  name_exact: 'Tam ad soyad',
  dual_dat: 'Çift DAT',
  manual: 'Elle eşleşti',
};

function normName(s: string | null | undefined): string {
  return (s || '').trim().replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i').toLowerCase().replace(/\s+/g, ' ');
}

function turkishFold(s: string | null | undefined): string {
  return (s || '')
    .trim()
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u')
    .replace(/â/g, 'a')
    .replace(/î/g, 'i')
    .replace(/û/g, 'u')
    .replace(/\s+/g, ' ');
}

function matchesSmartQuery(
  row: DATParseResultRow,
  rawQuery: string,
  flags: AuditFlag[],
): boolean {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return true;
  const hay = turkishFold([
    row.matched_student_name,
    row.student_name,
    row.student_id,
    row.ogrenci_no,
    row.tc_kimlik,
    row.booklet,
    row.match_method,
  ].join(' '));
  const net = Number(row.total_net);
  const foldedBooklet = (row.booklet || '').toLowerCase();
  const method = (row.match_method || '').toLowerCase();

  for (const rawTok of tokens) {
    const tok = turkishFold(rawTok);
    const netMatch = tok.match(/^net(<=|>=|<|>|=)(-?\d+(?:[.,]\d+)?)$/);
    if (netMatch) {
      const op = netMatch[1];
      const rhs = Number(netMatch[2].replace(',', '.'));
      if (op === '<' && !(net < rhs)) return false;
      if (op === '<=' && !(net <= rhs)) return false;
      if (op === '>' && !(net > rhs)) return false;
      if (op === '>=' && !(net >= rhs)) return false;
      if (op === '=' && Math.abs(net - rhs) > 0.05) return false;
      continue;
    }
    if (tok.startsWith('kitapcik:') || tok.startsWith('k:')) {
      const want = tok.split(':')[1] || '';
      if (!want || foldedBooklet !== want) return false;
      continue;
    }
    if (tok.startsWith('yontem:')) {
      const want = tok.split(':')[1] || '';
      if (want === 'isim' && method !== 'name' && method !== 'name_exact') return false;
      else if (want && !method.includes(want)) return false;
      continue;
    }
    if (tok === 'oto') {
      if (!row.booklet_auto_detected) return false;
      continue;
    }
    if (tok === 'uyari') {
      if (!flags.length) return false;
      continue;
    }
    if (tok === 'bos') {
      if (row.total_empty <= 0) return false;
      continue;
    }
    if (!hay.includes(tok)) return false;
  }
  return true;
}

function rowMatchStatus(row: DATParseResultRow): MatchStatus {
  if (row.match_status) return row.match_status;
  if (row.matched_student_id) return row.match_method === 'manual' ? 'manual' : 'matched';
  if (row.top_suggestion) return 'pending';
  return 'not_found';
}

function Ring({ pct, warn }: { pct: number; warn?: boolean }) {
  const r = 17;
  const c = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = c - (clamped / 100) * c;
  return (
    <div className={u.kpiRing} aria-hidden>
      <svg viewBox="0 0 42 42">
        <circle className={u.kpiRingTrack} cx="21" cy="21" r={r} />
        <circle
          className={`${u.kpiRingFill} ${warn ? u.kpiRingWarn : clamped === 100 ? u.kpiRingGood : ''}`}
          cx="21"
          cy="21"
          r={r}
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={u.kpiRingPct}>%{clamped}</span>
    </div>
  );
}

export default function ResultsTablePanel({
  exam,
  results,
  totalRows,
  bookletChoices,
  dualResult,
  canBackToMapping,
  rematching,
  matchingBusy,
  audit,
  auditLoading,
  realigning,
  exporting,
  exportingDat,
  onRematch,
  onRealign,
  onExportCsv,
  onExportDat,
  onBackToMapping,
  onBackToSessions,
  onOpenMatch,
  onOpenSheet,
  onUnmatch,
  onDeleteRow,
  onBookletChange,
}: {
  exam: ExamDetail;
  results: DATParseResultRow[];
  totalRows: number;
  bookletChoices: string[];
  dualResult: boolean;
  canBackToMapping: boolean;
  rematching: boolean;
  matchingBusy: boolean;
  audit: SessionAuditReport | null;
  auditLoading: boolean;
  realigning: boolean;
  exporting: boolean;
  exportingDat: boolean;
  onRematch: () => void;
  onRealign: () => void;
  onExportCsv: (scope: 'all' | 'issues') => void;
  onExportDat: () => void;
  onBackToMapping: () => void;
  onBackToSessions: () => void;
  onOpenMatch: (row: DATParseResultRow) => void;
  onOpenSheet: (row: DATParseResultRow) => void;
  onUnmatch: (row: DATParseResultRow) => void;
  onDeleteRow: (row: DATParseResultRow) => void;
  onBookletChange: (answerId: number, booklet: string) => void;
}) {
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [activeFlag, setActiveFlag] = useState<AuditFlag | null>(null);
  const [query, setQuery] = useState('');
  const [showSections, setShowSections] = useState(false);
  const [sortKey, setSortKey] = useState<string>('row');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [focusedRowId, setFocusedRowId] = useState<number | null>(null);

  const rowFlagsMap = useMemo(() => audit?.row_flags || {}, [audit]);
  const suspectById = useMemo(() => {
    const map: Record<number, BookletSuspect> = {};
    for (const s of audit?.booklet_suspects || []) map[s.answer_id] = s;
    return map;
  }, [audit]);

  /* Portal menüler (asla tablo içinde kesilmez!) */
  const [bookletMenu, setBookletMenu] = useState<{ row: DATParseResultRow; top: number; left: number } | null>(null);
  const [actionMenu, setActionMenu] = useState<{ row: DATParseResultRow; top: number; left: number } | null>(null);

  useEffect(() => {
    if (!bookletMenu && !actionMenu) return;
    const close = () => { setBookletMenu(null); setActionMenu(null); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('mousedown', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('mousedown', close);
    };
  }, [bookletMenu, actionMenu]);

  /* Bölüm sütunlarının TÜM satırların birleşiminden üretilmesi (results[0] eksikse sütun kaybolmasın!) */
  const sectionNames = useMemo(() => {
    const keys = new Set<string>();
    for (const r of results) {
      for (const k of Object.keys(r.section_nets || {})) keys.add(k);
    }
    if (keys.size === 0) return [];
    const allSecs = exam.sections || [];
    const mainSecs = allSecs.filter(sec => !sec.is_sub_section).sort((a, b) => a.order - b.order);
    const subSecs = allSecs.filter(sec => sec.is_sub_section).sort((a, b) => a.order - b.order);
    const ordered: string[] = [];
    for (const main of mainSecs) {
      const children = subSecs.filter(sub => sub.parent_section === main.id);
      if (children.length > 0) {
        for (const child of children) if (keys.has(child.name)) ordered.push(child.name);
      } else if (keys.has(main.name)) {
        ordered.push(main.name);
      }
    }
    for (const k of keys) if (!ordered.includes(k)) ordered.push(k);
    return ordered;
  }, [results, exam.sections]);

  const matchedCount = useMemo(() => results.filter(r => r.matched_student_id).length, [results]);
  const unmatchedCount = results.length - matchedCount;
  const pendingCount = useMemo(() => results.filter(r => rowMatchStatus(r) === 'pending').length, [results]);
  const issueCount = useMemo(
    () => results.filter(r => (rowFlagsMap[String(r.id)]?.length || 0) > 0 || !r.matched_student_id).length,
    [results, rowFlagsMap],
  );
  const matchPct = results.length ? Math.round((matchedCount / results.length) * 100) : 0;

  const { avgNet, maxNet, minNet } = useMemo(() => {
    if (!results.length) return { avgNet: 0, maxNet: 0, minNet: 0 };
    const nets = results.map(r => Number(r.total_net));
    return {
      avgNet: nets.reduce((a, b) => a + b, 0) / nets.length,
      maxNet: Math.max(...nets),
      minNet: Math.min(...nets),
    };
  }, [results]);

  useEffect(() => {
    if (filter === 'pending' && pendingCount === 0) setFilter(unmatchedCount ? 'unmatched' : 'all');
    else if (filter === 'unmatched' && unmatchedCount === 0) setFilter('all');
    else if (filter === 'matched' && unmatchedCount === 0) setFilter('all');
    else if (filter === 'issues' && issueCount === 0) setFilter('all');
  }, [filter, pendingCount, unmatchedCount, issueCount]);

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const visibleRows = useMemo(() => {
    const filtered = results.filter(r => {
      const flags = rowFlagsMap[String(r.id)] || [];
      if (filter === 'matched' && !r.matched_student_id) return false;
      if (filter === 'unmatched' && r.matched_student_id) return false;
      if (filter === 'pending' && rowMatchStatus(r) !== 'pending') return false;
      if (filter === 'issues' && !flags.length && r.matched_student_id) return false;
      if (activeFlag && !flags.includes(activeFlag)) return false;
      if (!query.trim()) return true;
      return matchesSmartQuery(r, query, flags);
    });

    return filtered.sort((a, b) => {
      let va: number | string;
      let vb: number | string;
      if (sortKey === 'name') {
        va = (a.matched_student_name || a.student_name || '').toLocaleLowerCase('tr');
        vb = (b.matched_student_name || b.student_name || '').toLocaleLowerCase('tr');
      } else if (sortKey === 'total_net') {
        va = Number(a.total_net);
        vb = Number(b.total_net);
      } else if (sortKey === 'total_correct') {
        va = a.total_correct;
        vb = b.total_correct;
      } else if (sortKey === 'total_wrong') {
        va = a.total_wrong;
        vb = b.total_wrong;
      } else if (sortKey === 'total_empty') {
        va = a.total_empty;
        vb = b.total_empty;
      } else if (sortKey.startsWith('sec:')) {
        const sn = sortKey.slice(4);
        va = a.section_nets[sn] != null ? Number(a.section_nets[sn]) : -999;
        vb = b.section_nets[sn] != null ? Number(b.section_nets[sn]) : -999;
      } else {
        va = a.row;
        vb = b.row;
      }
      if (va < vb) return sortDir === 'asc' ? -1 : 1;
      if (va > vb) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [results, filter, activeFlag, query, sortKey, sortDir, rowFlagsMap]);

  /* Klavye hızlı inceleme (J/K veya ↑/↓ satır seç, O sanal optik, Enter eşleştir) */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !visibleRows.length) return;
      if (bookletMenu || actionMenu) return;
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedRowId(prev => {
          const i = visibleRows.findIndex(r => r.id === prev);
          return visibleRows[Math.min(visibleRows.length - 1, i + 1)].id;
        });
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedRowId(prev => {
          const i = visibleRows.findIndex(r => r.id === prev);
          return visibleRows[Math.max(0, i <= 0 ? 0 : i - 1)].id;
        });
      } else if (e.key.toLowerCase() === 'o' && focusedRowId) {
        const hit = visibleRows.find(r => r.id === focusedRowId);
        if (hit) { e.preventDefault(); onOpenSheet(hit); }
      } else if (e.key === 'Enter' && focusedRowId) {
        const hit = visibleRows.find(r => r.id === focusedRowId);
        if (hit) { e.preventDefault(); onOpenMatch(hit); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visibleRows, focusedRowId, bookletMenu, actionMenu, onOpenSheet, onOpenMatch]);

  const openBookletMenu = (e: React.MouseEvent<HTMLButtonElement>, row: DATParseResultRow) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuH = bookletChoices.length * 36 + 16;
    const top = rect.bottom + menuH > window.innerHeight - 12 ? Math.max(8, rect.top - menuH - 4) : rect.bottom + 4;
    const left = Math.min(window.innerWidth - 168, Math.max(8, rect.left - 44));
    setActionMenu(null);
    setBookletMenu({ row, top, left });
  };

  const openActionMenu = (e: React.MouseEvent<HTMLButtonElement>, row: DATParseResultRow) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const menuH = 128;
    const top = rect.bottom + menuH > window.innerHeight - 12 ? Math.max(8, rect.top - menuH - 4) : rect.bottom + 4;
    const left = Math.min(window.innerWidth - 188, Math.max(8, rect.right - 178));
    setBookletMenu(null);
    setActionMenu({ row, top, left });
  };

  const renderSortTh = (label: string, key: string, align: 'left' | 'center' = 'left') => (
    <th
      key={key}
      className={u.sortTh}
      style={{ textAlign: align }}
      onClick={() => handleSort(key)}
    >
      {label}
      <span className={`${u.sortArrow} ${sortKey === key ? u.sortArrowOn : ''}`}>
        {sortKey === key ? (sortDir === 'asc' ? '▲' : '▼') : '↕'}
      </span>
    </th>
  );

  const hasBookletCol = bookletChoices.length > 0 || dualResult;

  return (
    <div className={u.wrap}>
      {/* Üst Aksiyon Şeridi */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={onBackToSessions}>
          <ArrowLeft size={13} />
          Yüklemeler
        </button>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
          {canBackToMapping && (
            <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={onBackToMapping}>
              Alanlara dön
            </button>
          )}
          {unmatchedCount > 0 && (
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={rematching}
              onClick={onRematch}
            >
              <RefreshCw size={13} className={rematching ? 'animate-spin' : undefined} />
              {rematching ? 'Eşleştiriliyor…' : 'Yeniden eşleştir'}
            </button>
          )}
        </div>
      </div>

      {/* 4 Kompakt KPI Kartı */}
      <div className={u.kpiGrid}>
        <div className={u.kpiCard}>
          <Ring pct={matchPct} warn={unmatchedCount > 0} />
          <div className={u.kpiMeta}>
            <span className={u.kpiLabel}>Eşleşme</span>
            <span className={u.kpiVal}>{matchedCount}/{results.length}</span>
            <span className={u.kpiSub}>
              {unmatchedCount > 0 ? `${unmatchedCount} eşleşmeyen` : 'Tümü eşleşti'}
            </span>
          </div>
        </div>

        <div className={u.kpiCard}>
          <span className={u.kpiIconTile}>
            {sortDir === 'desc' ? <ArrowDownWideNarrow size={17} /> : <ArrowUpWideNarrow size={17} />}
          </span>
          <div className={u.kpiMeta}>
            <span className={u.kpiLabel}>Ortalama Net</span>
            <span className={u.kpiVal}>{results.length ? fmtNet1(avgNet) : '—'}</span>
            <span className={u.kpiSub}>{totalRows > results.length ? `${totalRows} satır okundu` : `${results.length} kayıt`}</span>
          </div>
        </div>

        <div className={u.kpiCard}>
          <span className={`${u.kpiIconTile} ${u.kpiIconGood}`}><TrendingUp size={17} /></span>
          <div className={u.kpiMeta}>
            <span className={u.kpiLabel}>En Yüksek</span>
            <span className={u.kpiVal}>{results.length ? fmtNet1(maxNet) : '—'}</span>
            <span className={u.kpiSub}>Zirve net</span>
          </div>
        </div>

        <div className={u.kpiCard}>
          <span className={`${u.kpiIconTile} ${minNet < 0 ? u.kpiIconBad : ''}`}><TrendingDown size={17} /></span>
          <div className={u.kpiMeta}>
            <span className={u.kpiLabel}>En Düşük</span>
            <span className={`${u.kpiVal} ${minNet < 0 ? u.kpiValBad : ''}`}>{results.length ? fmtNet1(minNet) : '—'}</span>
            <span className={u.kpiSub}>Alt sınır</span>
          </div>
        </div>
      </div>

      <AuditHealthBar
        audit={audit}
        loading={auditLoading}
        activeFlag={activeFlag}
        onSelectFlag={flag => {
          setActiveFlag(flag);
          if (flag) setFilter('all');
        }}
        onRealign={onRealign}
        realigning={realigning}
        onExportCsv={onExportCsv}
        exporting={exporting}
        onExportDat={onExportDat}
        exportingDat={exportingDat}
      />

      {unmatchedCount > 0 && (
        <div className={u.bannerWarn}>
          <span className={u.bannerLeft}>
            <UserX size={15} style={{ flexShrink: 0 }} />
            <span><strong>{unmatchedCount} kayıt</strong> henüz öğrenciyle eşleşmedi; karnede görünmeleri için eşleştirin.</span>
          </span>
        </div>
      )}

      {/* Liste Kartı */}
      <section className={u.card}>
        <div className={u.toolbar}>
          <div className={u.toolbarLeft}>
            <div className={u.searchWrap}>
              <Search size={14} className={u.searchIcon} />
              <input
                type="search"
                className={u.searchInput}
                placeholder="Ara: isim, no, TC, net<30, kitapcik:b, uyari…"
                title="Türkçe/aksan toleranslı arama. Örnekler: omer, net<20, net>=80, kitapcik:b, oto, uyari, yontem:isim"
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
              {query && (
                <button type="button" className={u.searchClear} onClick={() => setQuery('')} aria-label="Aramayı temizle">
                  <X size={13} />
                </button>
              )}
            </div>

            <button
              type="button"
              className={`${u.chip} ${filter === 'all' && !activeFlag ? u.chipOn : ''}`}
              onClick={() => { setActiveFlag(null); setFilter('all'); }}
            >
              Tümü <span className={u.chipCount}>{results.length}</span>
            </button>

            {unmatchedCount > 0 && (
              <>
                <button
                  type="button"
                  className={`${u.chip} ${filter === 'matched' ? u.chipOn : ''}`}
                  onClick={() => { setActiveFlag(null); setFilter('matched'); }}
                >
                  Eşleşti <span className={u.chipCount}>{matchedCount}</span>
                </button>
                <button
                  type="button"
                  className={`${u.chip} ${filter === 'unmatched' ? u.chipOn : ''}`}
                  onClick={() => { setActiveFlag(null); setFilter('unmatched'); }}
                >
                  Eşleşmeyen <span className={u.chipCount}>{unmatchedCount}</span>
                </button>
              </>
            )}

            {pendingCount > 0 && (
              <button
                type="button"
                className={`${u.chip} ${filter === 'pending' ? u.chipOn : ''}`}
                onClick={() => { setActiveFlag(null); setFilter('pending'); }}
              >
                Öneri var <span className={u.chipCount}>{pendingCount}</span>
              </button>
            )}

            {issueCount > 0 && (
              <button
                type="button"
                className={`${u.chip} ${filter === 'issues' ? u.chipOn : ''}`}
                onClick={() => { setActiveFlag(null); setFilter(filter === 'issues' ? 'all' : 'issues'); }}
                title="Denetim uyarısı veya eşleşme bekleyen tüm satırlar"
              >
                İncelenecek <span className={u.chipCount}>{issueCount}</span>
              </button>
            )}

            {activeFlag && (
              <button
                type="button"
                className={`${u.chip} ${u.chipOn}`}
                onClick={() => setActiveFlag(null)}
              >
                {AUDIT_FLAG_META[activeFlag].short} <X size={12} />
              </button>
            )}
          </div>

          {sectionNames.length > 0 && (
            <div className={u.toolbarRight}>
              <button
                type="button"
                className={`${u.chip} ${showSections ? u.chipOn : ''}`}
                onClick={() => setShowSections(v => !v)}
              >
                <Columns3 size={13} />
                Ders netleri
              </button>
            </div>
          )}
        </div>

        {visibleRows.length === 0 ? (
          <div className={u.emptySessions}>
            <span>{results.length === 0 ? 'Bu yüklemede kayıt kalmadı.' : 'Arama veya filtreye uyan kayıt yok.'}</span>
          </div>
        ) : (
          <>
            {/* Masaüstü Kompakt Tablo (Net HER ZAMAN görünür!) */}
            <div className={u.tableWrap}>
              <table className={u.table}>
                <thead>
                  <tr>
                    {renderSortTh('#', 'row', 'center')}
                    {renderSortTh('Öğrenci', 'name')}
                    {hasBookletCol && <th style={{ textAlign: 'center' }}>Kitapçık</th>}
                    {renderSortTh('D', 'total_correct', 'center')}
                    {renderSortTh('Y', 'total_wrong', 'center')}
                    {renderSortTh('B', 'total_empty', 'center')}
                    {renderSortTh('Net', 'total_net', 'center')}
                    {showSections && sectionNames.map(sn => renderSortTh(sn, `sec:${sn}`, 'center'))}
                    <th style={{ textAlign: 'right' }}>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map(r => {
                    const matched = Boolean(r.matched_student_id);
                    const status = rowMatchStatus(r);
                    const net = Number(r.total_net);
                    const displayName = matched ? (r.matched_student_name || r.student_name || '—') : (r.student_name || 'Adsız kayıt');
                    const rawDiffers = matched && r.student_name && normName(r.student_name) !== normName(r.matched_student_name);
                    const methodText = MATCH_METHOD[r.match_method]
                      || (r.match_method === 'name' ? `İsim %${Math.round(r.match_score * 100)}` : '');

                    const rowFlags = rowFlagsMap[String(r.id)] || [];
                    const suspect = suspectById[r.id];
                    const isFocused = focusedRowId === r.id;

                    return (
                      <tr
                        key={r.id}
                        className={`${!matched ? u.rowOpen : ''} ${isFocused ? u.rowFocused : ''} ${u.rowClickable}`}
                        onClick={() => { setFocusedRowId(r.id); onOpenSheet(r); }}
                        title="Sanal optik formu görmek için tıklayın (J/K gez · O optik · Enter eşleştir)"
                      >
                        <td className={u.numCell} style={{ width: 42 }}>{r.row}</td>

                        <td>
                          <div className={u.stuCell}>
                            <WsAvatar name={displayName} size={32} />
                            <div className={u.stuInfo}>
                              <span className={`${u.stuName} ${matched ? u.stuNameOk : ''}`}>{displayName}</span>
                              <span className={u.stuSub}>
                                {!matched && (
                                  <span className={status === 'pending' ? u.pillWarn : u.pillBad}>
                                    {STATUS_LABEL[status]}
                                  </span>
                                )}
                                {r.student_id && <span>No {r.student_id}</span>}
                                {r.tc_kimlik && <span>TC {r.tc_kimlik}</span>}
                                {matched && methodText && <span className={u.pillOk}>{methodText}</span>}
                                {rowFlags.map(fl => {
                                  const m = AUDIT_FLAG_META[fl];
                                  return (
                                    <span
                                      key={fl}
                                      className={m.tone === 'bad' ? u.pillBad : m.tone === 'warn' ? u.pillWarn : u.pillInfo}
                                      title={fl === 'booklet_suspect' && suspect
                                        ? `${suspect.suggested_booklet} kitapçığıyla +${fmtNet1(suspect.diff)} net`
                                        : m.label}
                                    >
                                      {m.short}
                                    </span>
                                  );
                                })}
                                {rawDiffers && <span className={u.rawHint}>Optik: {r.student_name}</span>}
                                {!matched && r.top_suggestion && (
                                  <span className={u.rawHint}>Öneri: {r.top_suggestion.full_name}</span>
                                )}
                              </span>
                            </div>
                          </div>
                        </td>

                        {hasBookletCol && (
                          <td style={{ textAlign: 'center', width: 74 }}>
                            {dualResult ? (
                              <span className={u.bookletBtn} style={{ cursor: 'default' }}>{r.booklet || '—'}</span>
                            ) : (
                              <button
                                type="button"
                                className={`${u.bookletBtn} ${r.booklet_auto_detected ? u.bookletBtnAuto : ''}`}
                                title={r.booklet_auto_detected ? 'Netlere göre otomatik algılandı — değiştirmek için tıklayın' : 'Kitapçık değiştir'}
                                onClick={e => openBookletMenu(e, r)}
                              >
                                {r.booklet_auto_detected && <span className={u.autoDot} />}
                                {r.booklet || '—'}
                                <ChevronDown size={11} />
                              </button>
                            )}
                          </td>
                        )}

                        <td className={`${u.numCell} ${u.numMain}`} style={{ width: 46 }}>{r.total_correct}</td>
                        <td className={u.numCell} style={{ width: 46 }}>{r.total_wrong}</td>
                        <td className={u.numCell} style={{ width: 46 }}>{r.total_empty}</td>
                        <td className={`${u.netCell} ${net < 0 ? u.netNeg : ''}`} style={{ width: 68 }}>{fmtNet2(net)}</td>

                        {showSections && sectionNames.map(sn => (
                          <td key={sn} className={u.numCell}>
                            {r.section_nets[sn] != null ? fmtNet2(Number(r.section_nets[sn])) : '—'}
                          </td>
                        ))}

                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap', width: matched ? 52 : 124 }} onClick={e => e.stopPropagation()}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            {!matched && (
                              <button
                                type="button"
                                className={`${w.btnPrimary} ${w.btnSm}`}
                                style={{ minHeight: 28, padding: '0 10px', fontSize: 11.5 }}
                                onClick={() => onOpenMatch(r)}
                              >
                                <UserCheck size={12} />
                                Eşleştir
                              </button>
                            )}
                            <button
                              type="button"
                              className={u.moreBtn}
                              aria-label="Diğer işlemler"
                              onClick={e => openActionMenu(e, r)}
                            >
                              <MoreVertical size={15} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobil Kompakt Kart Görünümü (390×844 → 0px Yatay Taşma) */}
            <div className={u.mobileList}>
              {visibleRows.map(r => {
                const matched = Boolean(r.matched_student_id);
                const status = rowMatchStatus(r);
                const net = Number(r.total_net);
                const displayName = matched ? (r.matched_student_name || r.student_name || '—') : (r.student_name || 'Adsız kayıt');

                return (
                  <div key={r.id} className={`${u.mCard} ${matched ? '' : u.mCardOpen}`} onClick={() => onOpenSheet(r)}>
                    <div className={u.mCardTop}>
                      <div className={u.stuCell} style={{ minWidth: 0, flex: 1 }}>
                        <WsAvatar name={displayName} size={32} />
                        <div className={u.stuInfo}>
                          <span className={u.stuName}>{displayName}</span>
                          <span className={u.stuSub}>
                            <span>#{r.row}</span>
                            {r.student_id && <span>No {r.student_id}</span>}
                            {!matched && (
                              <span className={status === 'pending' ? u.pillWarn : u.pillBad}>
                                {STATUS_LABEL[status]}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                        {hasBookletCol && !dualResult && (
                          <button
                            type="button"
                            className={`${u.bookletBtn} ${r.booklet_auto_detected ? u.bookletBtnAuto : ''}`}
                            onClick={e => openBookletMenu(e, r)}
                          >
                            {r.booklet || '—'}
                            <ChevronDown size={11} />
                          </button>
                        )}
                        <button
                          type="button"
                          className={u.moreBtn}
                          aria-label="İşlemler"
                          onClick={e => openActionMenu(e, r)}
                        >
                          <MoreVertical size={15} />
                        </button>
                      </div>
                    </div>

                    <div className={u.mCardStats}>
                      <div className={u.mStatBox}><span className={u.mStatLbl}>D</span><span className={u.mStatVal}>{r.total_correct}</span></div>
                      <div className={u.mStatBox}><span className={u.mStatLbl}>Y</span><span className={u.mStatVal}>{r.total_wrong}</span></div>
                      <div className={u.mStatBox}><span className={u.mStatLbl}>B</span><span className={u.mStatVal}>{r.total_empty}</span></div>
                      <div className={u.mStatBox}>
                        <span className={u.mStatLbl}>Net</span>
                        <span className={`${u.mStatVal} ${net < 0 ? u.mStatNeg : ''}`}>{fmtNet2(net)}</span>
                      </div>
                    </div>

                    {!matched && (
                      <button
                        type="button"
                        className={`${w.btnPrimary} ${w.btnSm}`}
                        style={{ width: '100%' }}
                        onClick={() => onOpenMatch(r)}
                      >
                        <UserCheck size={13} />
                        Eşleştir
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Portal: Kitapçık Seçici Popover (Asla kesilmez!) */}
      {bookletMenu && typeof document !== 'undefined' && createPortal(
        <div
          className={u.portalMenu}
          style={{ top: bookletMenu.top, left: bookletMenu.left, minWidth: 120 }}
          onMouseDown={e => e.stopPropagation()}
        >
          {bookletChoices.map(b => {
            const active = bookletMenu.row.booklet === b;
            return (
              <button
                key={b}
                type="button"
                className={`${u.portalMenuItem} ${active ? u.portalMenuActive : ''}`}
                onClick={() => {
                  const id = bookletMenu.row.id;
                  setBookletMenu(null);
                  if (!active) onBookletChange(id, b);
                }}
              >
                <span>{b} Kitapçığı</span>
                {active && <Check size={13} />}
              </button>
            );
          })}
        </div>,
        document.body,
      )}

      {/* Portal: Satır İşlem Menüsü (⋮) */}
      {actionMenu && typeof document !== 'undefined' && createPortal(
        <div
          className={u.portalMenu}
          style={{ top: actionMenu.top, left: actionMenu.left }}
          onMouseDown={e => e.stopPropagation()}
        >
          <button
            type="button"
            className={u.portalMenuItem}
            onClick={() => {
              const target = actionMenu.row;
              setActionMenu(null);
              onOpenSheet(target);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Eye size={14} />
              Sanal optik form
            </span>
          </button>

          {suspectById[actionMenu.row.id] && !dualResult && (
            <button
              type="button"
              className={u.portalMenuItem}
              onClick={() => {
                const target = actionMenu.row;
                const sus = suspectById[target.id];
                setActionMenu(null);
                onBookletChange(target.id, sus.suggested_booklet);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Sparkles size={14} />
                {suspectById[actionMenu.row.id].suggested_booklet}&apos;ye çevir (+{fmtNet1(suspectById[actionMenu.row.id].diff)})
              </span>
            </button>
          )}

          <button
            type="button"
            className={u.portalMenuItem}
            onClick={() => {
              const target = actionMenu.row;
              setActionMenu(null);
              onOpenMatch(target);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <UserCheck size={14} />
              {actionMenu.row.matched_student_id ? 'Eşleşmeyi değiştir' : 'Öğrenci eşleştir'}
            </span>
          </button>

          {actionMenu.row.matched_student_id && (
            <button
              type="button"
              className={u.portalMenuItem}
              disabled={matchingBusy}
              onClick={() => {
                const target = actionMenu.row;
                setActionMenu(null);
                onUnmatch(target);
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <UserX size={14} />
                Eşleşmeyi kaldır
              </span>
            </button>
          )}

          <div className={u.portalMenuSep} />

          <button
            type="button"
            className={`${u.portalMenuItem} ${u.portalMenuDanger}`}
            disabled={matchingBusy}
            onClick={() => {
              const target = actionMenu.row;
              setActionMenu(null);
              onDeleteRow(target);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Trash2 size={14} />
              Optik kaydı sil
            </span>
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
