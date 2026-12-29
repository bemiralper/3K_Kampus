'use client';

import Link from 'next/link';
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BarChart2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  MoreVertical,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { examApi, uploadApi } from '../../../components/olcme/api';
import type { ExamListItem, ExamListSummary } from '../../../components/olcme/types';
import { EXAM_TYPES } from '../../../components/olcme/types';
import Icon from '../../../components/olcme/ui/Icon';
import { useOlcmePath, useOlcmePermissions } from '../../../components/olcme/useOlcmePath';
import { useKurum } from '@/lib/contexts/KurumContext';
import s from './examList.module.css';

/* ── Sabitler ─────────────────────────────────────────────────────────────── */

const PAGE_SIZE = 25;

const STAGES: Record<string, { label: string; shortLabel: string; tone: string }> = {
  DRAFT:            { label: 'Taslak',        shortLabel: 'Taslak',        tone: 'statusDraft'    },
  ANSWER_KEY_READY: { label: 'Anahtar hazır', shortLabel: 'Anahtar hazır', tone: 'statusKey'      },
  RESULTS_UPLOADED: { label: 'Yüklendi',      shortLabel: 'Yüklendi',      tone: 'statusUploaded' },
  COMPLETED:        { label: 'Tamamlandı',    shortLabel: 'Tamamlandı',    tone: 'statusDone'     },
};

const STAGE_ORDER = ['DRAFT', 'ANSWER_KEY_READY', 'RESULTS_UPLOADED', 'COMPLETED'];

type SortKey = 'name' | 'exam_date' | 'status' | 'exam_type' | 'total_questions' | 'answer_count' | 'created_at';
const VALID_SORT_KEYS: SortKey[] = [
  'name', 'exam_date', 'status', 'exam_type', 'total_questions', 'answer_count', 'created_at',
];

interface SortState { key: SortKey; dir: 'asc' | 'desc' }

const DEFAULT_SORT: SortState = { key: 'created_at', dir: 'desc' };

function fmtDate(d: string | null): string {
  if (!d) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d);
  const dt = m
    ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    : new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function parseInitialQuery(): {
  search: string;
  type: string;
  status: string;
  hasUnmatched: boolean;
  sort: SortState;
  page: number;
} {
  if (typeof window === 'undefined') {
    return { search: '', type: '', status: '', hasUnmatched: false, sort: DEFAULT_SORT, page: 1 };
  }
  const sp = new URLSearchParams(window.location.search);
  const rawOrder = (sp.get('ordering') || '').trim();
  let sort = DEFAULT_SORT;
  if (rawOrder) {
    const dir: 'asc' | 'desc' = rawOrder.startsWith('-') ? 'desc' : 'asc';
    const key = rawOrder.replace(/^-/, '') as SortKey;
    if (VALID_SORT_KEYS.includes(key)) sort = { key, dir };
  }
  const rawPage = Number(sp.get('page') || 1);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1;
  const rawStatus = sp.get('status') || '';
  return {
    search: sp.get('search') || '',
    type: sp.get('exam_type') || '',
    status: STAGE_ORDER.includes(rawStatus) ? rawStatus : '',
    hasUnmatched: sp.get('has_unmatched') === '1',
    sort,
    page,
  };
}

function trapTabFocus(container: HTMLElement | null, e: KeyboardEvent) {
  if (e.key !== 'Tab' || !container) return;
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(el => el.offsetParent !== null);
  if (focusables.length === 0) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active = document.activeElement;
  if (e.shiftKey) {
    if (active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
    }
  } else if (active === last || !container.contains(active)) {
    e.preventDefault();
    first.focus();
  }
}

/* ── Sıralanabilir sütun başlığı ──────────────────────────────────────────── */

function SortHeader({ label, columnKey, sort, onSort, className }: {
  label: string;
  columnKey: SortKey;
  sort: SortState;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === columnKey;
  return (
    <th
      className={`${s.sortable} ${active ? s.sortableActive : ''} ${className || ''}`}
      title={`${label} sütununa göre sırala`}
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button type="button" className={s.sortBtn} onClick={() => onSort(columnKey)}>
        <span className={s.thInner}>
          {label}
          <Icon
            name={active && sort.dir === 'asc' ? 'chevronUp' : 'chevronDown'}
            size={11}
            strokeWidth={2.6}
            style={{ opacity: active ? 1 : 0.3 }}
          />
        </span>
      </button>
    </th>
  );
}

/* ── Minimal İlerleme Halkası (Linear / Attio stili) ─────────────────────── */

const STAGE_META: Record<string, { step: number; arc: number; tone: string }> = {
  DRAFT:            { step: 1, arc: 0,   tone: 'statusDraft'    },
  ANSWER_KEY_READY: { step: 2, arc: 50,  tone: 'statusKey'      },
  RESULTS_UPLOADED: { step: 3, arc: 75,  tone: 'statusUploaded' },
  COMPLETED:        { step: 4, arc: 100, tone: 'statusDone'     },
};

function StatusRing({ status }: { status: string }) {
  const meta = STAGE_META[status] ?? STAGE_META.DRAFT;
  if (meta.step === 4) {
    return (
      <svg className={s.statusIcon} width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path
          d="M4.8 8.2L7 10.4L11.4 5.8"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (meta.step === 1) {
    return (
      <svg className={s.statusIcon} width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeDasharray="2.8 2.4"
        />
      </svg>
    );
  }
  const r = 6;
  const c = 2 * Math.PI * r;
  const dash = (c * meta.arc) / 100;
  return (
    <svg className={s.statusIcon} width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
      <circle className={s.statusTrack} cx="8" cy="8" r={r} fill="none" strokeWidth="1.8" />
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray={`${dash} ${c}`}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

function StatusPill({ status, statusDisplay }: { status: string; statusDisplay: string }) {
  const stage = STAGES[status];
  const meta = STAGE_META[status] ?? STAGE_META.DRAFT;
  return (
    <span className={`${s.statusBadge} ${s[meta.tone]}`} title={`${meta.step}/4 aşama`}>
      <StatusRing status={status} />
      <span className={s.statusText}>{stage?.label || statusDisplay}</span>
    </span>
  );
}

/* ── Özel chevron'lu Sınav Türü seçici ───────────────────────────────────── */

function TypeFilterDropdown({ value, onChange }: { value: string; onChange: (val: string) => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const currentLabel = value
    ? (EXAM_TYPES.find(t => t.value === value)?.label || value)
    : 'Tüm türler';

  return (
    <div className={s.dropdownWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${s.dropdownBtn} ${value ? s.dropdownBtnActive : ''}`}
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Sınav türü filtresi"
      >
        <span className={s.dropdownBtnLabel}>{currentLabel}</span>
        <ChevronDown size={14} className={`${s.dropdownChevron} ${open ? s.dropdownChevronOpen : ''}`} />
      </button>
      {open && (
        <div className={s.dropdownMenu} role="listbox" aria-label="Sınav türleri">
          <button
            type="button"
            role="option"
            aria-selected={value === ''}
            className={`${s.dropdownOption} ${value === '' ? s.dropdownOptionActive : ''}`}
            onClick={() => { onChange(''); setOpen(false); }}
          >
            <span>Tüm türler</span>
            {value === '' && <Check size={14} />}
          </button>
          {EXAM_TYPES.map(t => (
            <button
              key={t.value}
              type="button"
              role="option"
              aria-selected={value === t.value}
              className={`${s.dropdownOption} ${value === t.value ? s.dropdownOptionActive : ''}`}
              onClick={() => { onChange(t.value); setOpen(false); }}
            >
              <span>{t.label}</span>
              {value === t.value && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Satır ⋮ Menüsü ──────────────────────────────────────────────────────── */

function RowKebabMenu({
  exam,
  href,
  canWrite,
  copying,
  onCopy,
  onDelete,
}: {
  exam: ExamListItem;
  href: (seg?: string) => string;
  canWrite: boolean;
  copying: boolean;
  onCopy: (exam: ExamListItem) => void;
  onDelete: (exam: ExamListItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={s.kebabWrap} ref={wrapRef}>
      <button
        type="button"
        className={`${s.kebabBtn} ${open ? s.kebabBtnOpen : ''}`}
        onClick={() => setOpen(v => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${exam.name} diğer işlemler`}
        title="Diğer işlemler"
      >
        <MoreVertical size={15} />
      </button>
      {open && (
        <div className={s.kebabMenu} role="menu">
          <Link href={href(String(exam.id))} className={s.kebabItem} role="menuitem" onClick={() => setOpen(false)}>
            <ExternalLink size={14} />
            Detayı aç
          </Link>
          <Link
            href={href(`${exam.id}?tab=cevap-anahtari`)}
            className={s.kebabItem}
            role="menuitem"
            onClick={() => setOpen(false)}
          >
            <KeyRound size={14} />
            Cevap anahtarı
          </Link>
          {canWrite && (
            <>
              <Link
                href={href(`${exam.id}?tab=yukle`)}
                className={s.kebabItem}
                role="menuitem"
                onClick={() => setOpen(false)}
              >
                <Upload size={14} />
                Sonuç yükle
              </Link>
              <button
                type="button"
                className={s.kebabItem}
                role="menuitem"
                disabled={copying}
                onClick={() => { setOpen(false); onCopy(exam); }}
              >
                <Copy size={14} />
                {copying ? 'Kopyalanıyor…' : 'Sınavı kopyala'}
              </button>
              <div className={s.kebabDivider} />
              <button
                type="button"
                className={`${s.kebabItem} ${s.kebabDanger}`}
                role="menuitem"
                disabled={exam.is_locked}
                title={exam.is_locked ? 'Kilitli sınav kaldırılamaz — önce kilidi açın' : undefined}
                onClick={() => { setOpen(false); onDelete(exam); }}
              >
                <Trash2 size={14} />
                Listeden kaldır
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Silme Onay Modal'ı ───────────────────────────────────────────────────── */

function DeleteConfirmModal({ exam, busy, onConfirm, onCancel }: {
  exam: ExamListItem | null;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [confirmText, setConfirmText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!exam) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setConfirmText('');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => {
      window.clearTimeout(timer);
      triggerRef.current?.focus();
    };
  }, [exam]);

  useEffect(() => {
    if (!exam) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onCancel(); return; }
      trapTabFocus(dialogRef.current, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [exam, onCancel]);

  if (!exam) return null;
  const canDelete = confirmText.trim() === exam.name && !busy;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="delete-exam-title" className={s.modalOverlay} onClick={onCancel}>
      <div className={s.modal} ref={dialogRef} onClick={e => e.stopPropagation()}>
        <div className={s.modalHead}>
          <span className={s.modalHeadIcon}>
            <Trash2 size={17} />
          </span>
          <div>
            <h3 id="delete-exam-title" className={s.modalTitle}>Sınavı Listeden Kaldır</h3>
            <p className={s.modalSubtitle}>Sınav pasife alınır, veriler silinmez</p>
          </div>
        </div>

        <div className={s.modalBody}>
          <div className={s.modalExam}>
            <div className={s.modalExamName}>{exam.name}</div>
            <div className={s.modalExamMeta}>
              {exam.exam_type_display} · {exam.status_display}
            </div>
          </div>

          <ul className={s.modalList}>
            <li>Sınav listede ve analiz ekranlarında görünmez.</li>
            <li>
              <strong>{exam.answer_count || 0}</strong> öğrenci cevap kaydı ve{' '}
              <strong>{exam.session_count || 0}</strong> oturum verisi korunur.
            </li>
            {exam.linked_tyt_exam_name && (
              <li>TYT bağlantısı (<strong>{exam.linked_tyt_exam_name}</strong>) kullanılamaz hâle gelir.</li>
            )}
            {exam.linked_ayt_exam_name && (
              <li>AYT bağlantısı (<strong>{exam.linked_ayt_exam_name}</strong>) kullanılamaz hâle gelir.</li>
            )}
            <li>Geri almak için sistem yöneticisine başvurmanız gerekir.</li>
          </ul>

          <label className={s.modalLabel} htmlFor="delete-confirm-input">
            Onaylamak için sınav adını yazın: <strong>{exam.name}</strong>
          </label>
          <input
            id="delete-confirm-input"
            ref={inputRef}
            type="text"
            value={confirmText}
            onChange={e => setConfirmText(e.target.value)}
            placeholder={exam.name}
            className={`${s.modalInput} ${canDelete ? s.modalInputReady : ''}`}
            onKeyDown={e => { if (e.key === 'Enter' && canDelete) onConfirm(); }}
          />
        </div>

        <div className={s.modalFoot}>
          <button type="button" onClick={onCancel} className={s.modalCancel}>Vazgeç</button>
          <button type="button" onClick={onConfirm} disabled={!canDelete} className={s.modalConfirm}>
            {busy ? <RefreshCw size={14} className={s.spin} /> : <Trash2 size={14} />}
            {busy ? 'Kaldırılıyor…' : 'Listeden Kaldır'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Toplu Eşleştirme Onay Modal'ı ────────────────────────────────────────── */

function RematchConfirmModal({ open, unmatchedCount, unmatchedExamCount, busy, onConfirm, onCancel }: {
  open: boolean;
  unmatchedCount: number;
  unmatchedExamCount: number;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const t = window.setTimeout(() => confirmRef.current?.focus(), 60);
    return () => {
      window.clearTimeout(t);
      triggerRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onCancel(); return; }
      trapTabFocus(dialogRef.current, e);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="rematch-exam-title" className={s.modalOverlay} onClick={onCancel}>
      <div className={s.modal} ref={dialogRef} onClick={e => e.stopPropagation()}>
        <div className={`${s.modalHead} ${s.modalHeadInfo}`}>
          <span className={`${s.modalHeadIcon} ${s.modalHeadIconInfo}`}>
            <RefreshCw size={17} />
          </span>
          <div>
            <h3 id="rematch-exam-title" className={`${s.modalTitle} ${s.modalTitleInfo}`}>
              Toplu Eşleştirme
            </h3>
            <p className={`${s.modalSubtitle} ${s.modalSubtitleInfo}`}>
              Aktif şubedeki eşleşmemiş optik kayıtlar taranır
            </p>
          </div>
        </div>

        <div className={s.modalBody}>
          <div className={s.modalExam}>
            <div className={s.modalExamName}>
              {unmatchedCount > 0
                ? `${unmatchedExamCount} sınavda ${unmatchedCount} eşleşmemiş kayıt var`
                : 'Tüm kayıtlar eşleşmiş görünüyor'}
            </div>
            <div className={s.modalExamMeta}>
              TC kimlik, okul numarası ve ad-soyad eşleşmeleri güncel öğrenci havuzuyla kontrol edilir.
            </div>
          </div>
          <ul className={s.modalList}>
            <li>Yalnızca aktif sınavlardaki eşleşmemiş satırlar güncellenir.</li>
            <li>Zaten eşleşmiş öğrenci kayıtlarına dokunulmaz.</li>
            <li>Tüm kayıtları eşleşen sınavlar otomatik <strong>Tamamlandı</strong> durumuna geçer.</li>
          </ul>
        </div>

        <div className={s.modalFoot}>
          <button type="button" onClick={onCancel} className={s.modalCancel}>Vazgeç</button>
          <button
            ref={confirmRef}
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={s.modalConfirmPrimary}
          >
            <RefreshCw size={14} className={busy ? s.spin : undefined} />
            {busy ? 'Eşleştiriliyor…' : 'Eşleştirmeyi Başlat'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════ */

interface RematchResult {
  success: boolean;
  total_unmatched: number;
  newly_matched: number;
  still_unmatched: number;
  exam_results: Array<{ exam_id: number; exam_name: string; newly_matched: number; still_unmatched: number }>;
  message?: string;
}

export default function OlcmeListPage() {
  const { href, isCoach, isMuhasebe } = useOlcmePath();
  const { canWrite } = useOlcmePermissions();
  const { activeKurum, activeSube, activeEgitimYili } = useKurum();
  const tenantKey = `${activeKurum?.id ?? ''}:${activeSube?.id ?? ''}:${activeEgitimYili?.id ?? ''}`;
  const prevTenantRef = useRef<string | null>(null);
  const portalLabel = isCoach ? 'Koçluk' : isMuhasebe ? 'Muhasebe' : 'Yönetim';

  const [ready, setReady] = useState(false);
  const [exams, setExams] = useState<ExamListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [summary, setSummary] = useState<ExamListSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [hasUnmatched, setHasUnmatched] = useState(false);
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [page, setPage] = useState(1);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [copyingId, setCopyingId] = useState<number | null>(null);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ExamListItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [rematchOpen, setRematchOpen] = useState(false);
  const [rematching, setRematching] = useState(false);
  const [rematchResult, setRematchResult] = useState<RematchResult | null>(null);

  const listSeqRef = useRef(0);
  const summarySeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const summaryAbortRef = useRef<AbortController | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(prev => (prev === msg ? '' : prev)), 3200);
  }, []);

  /* ── İlk yüklemede URL filtrelerini oku ── */
  useEffect(() => {
    const init = parseInitialQuery();
    setSearchInput(init.search);
    setSearch(init.search);
    setTypeFilter(init.type);
    setStatusFilter(init.status);
    setHasUnmatched(init.hasUnmatched);
    setSort(init.sort);
    setPage(init.page);
    setReady(true);
  }, []);

  /* ── URL filtre senkronizasyonu ── */
  useEffect(() => {
    if (!ready || typeof window === 'undefined') return;
    const sp = new URLSearchParams();
    if (search) sp.set('search', search);
    if (typeFilter) sp.set('exam_type', typeFilter);
    if (statusFilter) sp.set('status', statusFilter);
    if (hasUnmatched) sp.set('has_unmatched', '1');
    const orderStr = `${sort.dir === 'desc' ? '-' : ''}${sort.key}`;
    if (orderStr !== `-${DEFAULT_SORT.key}`) sp.set('ordering', orderStr);
    if (page > 1) sp.set('page', String(page));
    const qs = sp.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (nextUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, '', nextUrl);
    }
  }, [ready, search, typeFilter, statusFilter, hasUnmatched, sort, page]);

  /* ── Arama debounce ── */
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => {
      const trimmed = searchInput.trim();
      if (trimmed !== search) {
        setSearch(trimmed);
        setPage(1);
      }
    }, 320);
    return () => clearTimeout(t);
  }, [searchInput, search, ready]);

  /* ── Aktif kurum / şube / eğitim yılı değişince sıfırla ve yenile ── */
  useEffect(() => {
    if (!ready) return;
    if (prevTenantRef.current === null) {
      prevTenantRef.current = tenantKey;
      return;
    }
    if (prevTenantRef.current !== tenantKey) {
      prevTenantRef.current = tenantKey;
      setPage(1);
    }
  }, [ready, tenantKey]);

  const listParams = useCallback((includePaging = true): Record<string, string> => {
    const params: Record<string, string> = {};
    if (search) params.search = search;
    if (typeFilter) params.exam_type = typeFilter;
    if (statusFilter) params.status = statusFilter;
    if (hasUnmatched) params.has_unmatched = '1';
    params.ordering = `${sort.dir === 'desc' ? '-' : ''}${sort.key}`;
    if (includePaging) {
      params.page = String(page);
      params.page_size = String(PAGE_SIZE);
    }
    return params;
  }, [search, typeFilter, statusFilter, hasUnmatched, sort, page]);

  const summaryParams = useCallback((): Record<string, string> => {
    const params: Record<string, string> = {};
    if (search) params.search = search;
    if (typeFilter) params.exam_type = typeFilter;
    return params;
  }, [search, typeFilter]);

  /* ── Fetch liste ── */
  const fetchExams = useCallback(() => {
    if (!ready) return;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    const seq = ++listSeqRef.current;

    setLoading(true);
    examApi.listPaginated(listParams(true), controller.signal)
      .then(data => {
        if (seq !== listSeqRef.current) return;
        setExams(data.results);
        setTotalCount(data.count);
        setTotalPages(data.total_pages);
        if (data.page !== page) setPage(data.page);
        setError('');
      })
      .catch(e => {
        if (controller.signal.aborted || seq !== listSeqRef.current) return;
        setError(e instanceof Error ? e.message : 'Sınavlar yüklenemedi.');
      })
      .finally(() => {
        if (seq === listSeqRef.current) setLoading(false);
      });
  }, [ready, listParams, page]);

  /* ── Fetch özet & çip sayaçları ── */
  const fetchSummary = useCallback(() => {
    if (!ready) return;
    summaryAbortRef.current?.abort();
    const controller = new AbortController();
    summaryAbortRef.current = controller;
    const seq = ++summarySeqRef.current;

    examApi.summary(summaryParams(), controller.signal)
      .then(data => {
        if (seq !== summarySeqRef.current) return;
        setSummary(data);
      })
      .catch(() => { /* ana liste hatası yeterlidir */ });
  }, [ready, summaryParams]);

  useEffect(() => { fetchExams(); }, [fetchExams, tenantKey]);
  useEffect(() => { fetchSummary(); }, [fetchSummary, tenantKey]);

  useEffect(() => () => {
    listAbortRef.current?.abort();
    summaryAbortRef.current?.abort();
  }, []);

  const handleSort = (key: SortKey) => {
    setPage(1);
    setSort(prev => {
      const defaultDir = key === 'exam_date' || key === 'created_at' ? 'desc' : 'asc';
      if (prev.key !== key) return { key, dir: defaultDir };
      if (prev.dir === defaultDir) return { key, dir: defaultDir === 'desc' ? 'asc' : 'desc' };
      return DEFAULT_SORT;
    });
  };

  const handleTypeChange = (val: string) => {
    setTypeFilter(val);
    setPage(1);
  };

  const handleStatusChange = (val: string) => {
    setStatusFilter(prev => (prev === val ? '' : val));
    setPage(1);
  };

  const handleCopy = async (exam: ExamListItem) => {
    setCopyingId(exam.id);
    setError('');
    try {
      const copied = await examApi.copy(exam.id, `${exam.name} (Kopya)`);
      showToast(`"${copied.name}" oluşturuldu.`);
      fetchExams();
      fetchSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sınav kopyalanamadı.');
    } finally {
      setCopyingId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await examApi.delete(deleteTarget.id);
      const removedName = deleteTarget.name;
      setDeleteTarget(null);
      showToast(`"${removedName}" listeden kaldırıldı.`);
      fetchExams();
      fetchSummary();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Silme işlemi başarısız.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleRematchConfirm = async () => {
    setRematching(true);
    setRematchResult(null);
    try {
      const result = await uploadApi.rematchAll();
      setRematchResult(result);
      setRematchOpen(false);
      fetchExams();
      fetchSummary();
    } catch (e) {
      setRematchOpen(false);
      setRematchResult({
        success: false, total_unmatched: 0, newly_matched: 0, still_unmatched: 0,
        exam_results: [],
        message: e instanceof Error ? e.message : 'Eşleştirme sırasında hata oluştu.',
      });
    } finally {
      setRematching(false);
    }
  };

  const hasFilter = Boolean(search || typeFilter || statusFilter || hasUnmatched);
  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setTypeFilter('');
    setStatusFilter('');
    setHasUnmatched(false);
    setPage(1);
  };

  const handleListPdf = async () => {
    setPdfBusy(true);
    setError('');
    try {
      await examApi.downloadListPdf(listParams(false));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Liste PDF indirilemedi.');
    } finally {
      setPdfBusy(false);
    }
  };

  const unmatchedCount = summary?.unmatched_count ?? 0;
  const unmatchedExamCount = summary?.unmatched_exam_count ?? 0;
  const rowOffset = (page - 1) * PAGE_SIZE;
  const showingFrom = totalCount === 0 ? 0 : rowOffset + 1;
  const showingTo = Math.min(totalCount, rowOffset + exams.length);

  /* ═══════════ RENDER ═══════════ */

  return (
    <div className={`section ${s.page}`}>
      <DeleteConfirmModal
        exam={deleteTarget}
        busy={deleting}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
      />

      <RematchConfirmModal
        open={rematchOpen}
        unmatchedCount={unmatchedCount}
        unmatchedExamCount={unmatchedExamCount}
        busy={rematching}
        onConfirm={handleRematchConfirm}
        onCancel={() => setRematchOpen(false)}
      />

      {/* ── Sade Başlık ──────────────────────────────────────────────────── */}
      <header className={s.header}>
        <div className={s.headerLeft}>
          <div className={s.breadcrumb}>
            <span>{portalLabel}</span>
            <ChevronRight size={12} />
            <span>Ölçme &amp; Değerlendirme</span>
            <ChevronRight size={12} />
            <span className={s.crumbCurrent}>Sınav Listesi</span>
          </div>
          <div className={s.titleRow}>
            <h1 className={s.title}>Sınav Listesi</h1>
            {summary && <span className={s.titleCount}>{summary.total}</span>}
          </div>
        </div>

        <div className={s.actions}>
          {canWrite && (
            <button
              type="button"
              onClick={() => setRematchOpen(true)}
              disabled={rematching}
              className={`${s.action} ${s.actionRematch}`}
              title="Eşleşmemiş öğrenci kayıtlarını güncel havuzla yeniden eşleştir"
              aria-label="Toplu eşleştir"
            >
              <RefreshCw size={14} className={rematching ? s.spin : undefined} />
              <span className={s.desktopLabel}>{rematching ? 'Eşleştiriliyor…' : 'Toplu eşleştir'}</span>
              {unmatchedCount > 0 && <span className={s.actionBadge}>{unmatchedCount}</span>}
            </button>
          )}
          {!isCoach && (
            <Link href={href('kazanimlar')} className={`${s.action} ${s.actionDesktopOnly}`}>
              <Icon name="outcome" size={14} />
              Kazanımlar
            </Link>
          )}
          {canWrite && (
            <Link href={href('yeni')} className={`${s.action} ${s.actionPrimary}`}>
              <Plus size={15} strokeWidth={2.5} />
              <span className={s.desktopLabel}>Yeni sınav</span>
              <span className={s.mobileLabel}>Yeni</span>
            </Link>
          )}
        </div>
      </header>

      {/* ── Toplu Eşleştirme Sonucu ──────────────────────────────────────── */}
      {rematchResult && (
        <div className={`${s.notice} ${
          !rematchResult.success ? s.noticeError
            : rematchResult.newly_matched > 0 ? s.noticeOk
            : s.noticeWarn
        }`}>
          <Icon name={rematchResult.success ? 'checkCircle' : 'error'} size={17} style={{ marginTop: 1 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            {rematchResult.message ? (
              <strong>{rematchResult.message}</strong>
            ) : (
              <>
                <strong>Toplu eşleştirme tamamlandı</strong>
                <div className={s.rematchStats}>
                  <span>Toplam eşleşmemiş: <strong>{rematchResult.total_unmatched}</strong></span>
                  <span>Yeni eşleşen: <strong>{rematchResult.newly_matched}</strong></span>
                  <span>Hâlâ eşleşmemiş: <strong>{rematchResult.still_unmatched}</strong></span>
                </div>
                {rematchResult.exam_results.length > 0 && (
                  <details className={s.rematchDetails}>
                    <summary>Sınav bazlı detay ({rematchResult.exam_results.length} sınav)</summary>
                    <div style={{ marginTop: 6 }}>
                      {rematchResult.exam_results.map(er => (
                        <div key={er.exam_id} className={s.rematchRow}>
                          <span style={{ fontWeight: 600 }}>{er.exam_name}</span>
                          <span>+{er.newly_matched} eşleşti</span>
                          {er.still_unmatched > 0 && <span>{er.still_unmatched} kaldı</span>}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </>
            )}
          </div>
          <button
            type="button"
            onClick={() => setRematchResult(null)}
            aria-label="Kapat"
            className={s.noticeClose}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* ── Birleşik Kontrol Çubuğu ──────────────────────────────────────── */}
      <div className={s.toolbar}>
        <div className={s.toolbarRow}>
          <div className={s.searchBox}>
            <Search size={14} className={s.searchIcon} />
            <input
              className={s.searchInput}
              placeholder="Sınav adı ara…"
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              aria-label="Sınav adı ara"
            />
            {searchInput && (
              <button
                type="button"
                className={s.searchClear}
                onClick={() => { setSearchInput(''); setSearch(''); setPage(1); }}
                aria-label="Aramayı temizle"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className={s.desktopFilters}>
            <TypeFilterDropdown value={typeFilter} onChange={handleTypeChange} />

            {(unmatchedCount > 0 || hasUnmatched) && (
              <button
                type="button"
                className={`${s.filterChip} ${hasUnmatched ? s.filterChipActive : ''}`}
                onClick={() => { setHasUnmatched(v => !v); setPage(1); }}
                aria-pressed={hasUnmatched}
                title="Yalnızca eşleşmemiş öğrenci kaydı bulunan sınavları göster"
              >
                <AlertCircle size={13} />
                Eşleşmeyenler
                <span className={s.filterChipCount}>{unmatchedExamCount || unmatchedCount}</span>
              </button>
            )}
          </div>

          <div className={s.toolbarSpacer} />

          {loading && exams.length > 0 && (
            <span className={s.toolbarNote}>
              <RefreshCw size={12} className={s.spin} />
              Güncelleniyor…
            </span>
          )}

          {hasFilter && (
            <button type="button" onClick={clearFilters} className={`${s.linkBtn} ${s.linkBtnGhost} ${s.actionDesktopOnly}`}>
              <X size={13} />
              Temizle
            </button>
          )}

          <button
            type="button"
            onClick={() => setMobileFilterOpen(v => !v)}
            className={`${s.linkBtn} ${s.mobileFilterBtn} ${mobileFilterOpen || typeFilter || hasUnmatched ? s.mobileFilterBtnActive : ''}`}
            aria-expanded={mobileFilterOpen}
            aria-label="Filtreler"
            title="Filtreler"
          >
            <SlidersHorizontal size={14} />
            {(typeFilter || hasUnmatched) && <span className={s.filterDot} />}
          </button>

          <button
            type="button"
            onClick={handleListPdf}
            disabled={pdfBusy || totalCount === 0}
            className={`${s.linkBtn} ${s.pdfBtn}`}
            title="Filtrelenmiş sınav listesini PDF indir"
            aria-label="PDF indir"
          >
            <Download size={14} />
            <span className={s.desktopLabel}>{pdfBusy ? 'Hazırlanıyor…' : 'PDF'}</span>
          </button>
        </div>

        {mobileFilterOpen && (
          <div className={s.mobileFilterPanel}>
            <TypeFilterDropdown value={typeFilter} onChange={handleTypeChange} />
            <div className={s.mobileFilterActions}>
              {(unmatchedCount > 0 || hasUnmatched) && (
                <button
                  type="button"
                  className={`${s.filterChip} ${hasUnmatched ? s.filterChipActive : ''}`}
                  onClick={() => { setHasUnmatched(v => !v); setPage(1); }}
                  aria-pressed={hasUnmatched}
                >
                  <AlertCircle size={13} />
                  Eşleşmeyenler
                  <span className={s.filterChipCount}>{unmatchedExamCount || unmatchedCount}</span>
                </button>
              )}
              {hasFilter && (
                <button type="button" onClick={() => { clearFilters(); setMobileFilterOpen(false); }} className={`${s.linkBtn} ${s.linkBtnGhost}`}>
                  <X size={13} />
                  Temizle
                </button>
              )}
            </div>
          </div>
        )}

        <div className={s.chipsRow}>
          <div className={s.chipsWrap}>
            <div className={s.chips} role="tablist" aria-label="Durum filtresi">
              <button
                type="button"
                role="tab"
                aria-selected={!statusFilter}
                className={`${s.chip} ${!statusFilter ? s.chipActive : ''}`}
                onClick={() => { setStatusFilter(''); setPage(1); }}
              >
                Tümü
                {summary && <span className={s.chipCount}>{summary.total}</span>}
              </button>
              {STAGE_ORDER.map(st => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  className={`${s.chip} ${statusFilter === st ? s.chipActive : ''}`}
                  onClick={() => handleStatusChange(st)}
                >
                  <span className={s.desktopLabel}>{STAGES[st].shortLabel}</span>
                  <span className={s.mobileLabel}>{st === 'ANSWER_KEY_READY' ? 'Anahtar' : STAGES[st].shortLabel}</span>
                  {summary && (
                    <span className={s.chipCount}>{summary.status_counts?.[st] ?? 0}</span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <span className={s.resultSummary}>
            {totalCount > 0 ? `${showingFrom}–${showingTo} / ${totalCount} sınav` : '0 sınav'}
          </span>
        </div>
      </div>

      {/* ── Hata ─────────────────────────────────────────────────────────── */}
      {error && (
        <div className={`${s.notice} ${s.noticeError}`}>
          <AlertCircle size={17} style={{ marginTop: 1 }} />
          <span style={{ flex: 1 }}>{error}</span>
          <button type="button" className={s.linkBtn} onClick={() => { fetchExams(); fetchSummary(); }}>
            <RefreshCw size={13} />
            Tekrar dene
          </button>
        </div>
      )}

      {/* ── Yükleniyor ───────────────────────────────────────────────────── */}
      {loading && exams.length === 0 && (
        <div className={s.tableCard}>
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className={s.skeletonRow}>
              <div className={s.skeletonBar} style={{ flex: 3 }} />
              <div className={s.skeletonBar} style={{ flex: 1 }} />
              <div className={s.skeletonBar} style={{ flex: 1 }} />
              <div className={s.skeletonBar} style={{ flex: 1 }} />
            </div>
          ))}
        </div>
      )}

      {/* ── Boş durumlar ─────────────────────────────────────────────────── */}
      {!loading && !error && exams.length === 0 && (
        <div className={s.empty}>
          <span className={s.emptyIcon}>
            <Icon name={hasFilter ? 'search' : 'exam'} size={22} />
          </span>
          {hasFilter ? (
            <>
              <h3 className={s.emptyTitle}>Sonuç bulunamadı</h3>
              <p className={s.emptyText}>Seçtiğiniz filtrelere uyan sınav yok.</p>
              <button type="button" onClick={clearFilters} className={s.rowPill}>
                <X size={13} />
                Filtreleri temizle
              </button>
            </>
          ) : (
            <>
              <h3 className={s.emptyTitle}>Henüz sınav yok</h3>
              <p className={s.emptyText}>{canWrite ? 'İlk sınavı oluşturarak başlayın.' : 'Bu şube veya dönemde henüz sınav bulunmuyor.'}</p>
              {canWrite && (
                <Link href={href('yeni')} className={`${s.action} ${s.actionPrimary}`}>
                  <Plus size={14} strokeWidth={2.5} />
                  Yeni sınav
                </Link>
              )}
            </>
          )}
        </div>
      )}

      {/* ── Tablo (masaüstü) & Kompakt Kart Listesi (mobil) ──────────────── */}
      {exams.length > 0 && (
        <div className={s.tableCard}>
          {/* Mobil kart görünümü — 3 temiz satır */}
          <div className={s.mobileList}>
            {exams.map(exam => {
              const audienceLabel = exam.audience_display || exam.sinif_display || '';
              const packages = exam.audience_packages || [];
              return (
                <div key={exam.id} className={s.mCard}>
                  <div className={s.mTop}>
                    <div className={s.mTitleWrap}>
                      <Link href={href(String(exam.id))} className={s.mTitle}>
                        {exam.name}
                      </Link>
                      {exam.is_locked && (
                        <span className={s.tagIcon} style={{ marginLeft: 5, verticalAlign: 'middle' }} title="Kilitli">
                          <Icon name="lock" size={12} strokeWidth={2.4} />
                        </span>
                      )}
                      {exam.is_template && (
                        <span className={s.tag} style={{ marginLeft: 5 }}>Şablon</span>
                      )}
                    </div>
                    <StatusPill status={exam.status} statusDisplay={exam.status_display} />
                  </div>

                  <div className={s.mMeta}>
                    <span>{fmtDate(exam.exam_date)}</span>
                    <span className={s.mDot}>·</span>
                    <span>{exam.total_questions} soru</span>
                    {exam.duration_minutes ? (
                      <>
                        <span className={s.mDot}>·</span>
                        <span>
                          {exam.duration_minutes} dk{exam.session_count > 1 ? ` · ${exam.session_count} ot.` : ''}
                        </span>
                      </>
                    ) : null}
                    {audienceLabel && (
                      <>
                        <span className={s.mDot}>·</span>
                        <span>
                          {audienceLabel}{packages.length > 0 ? ` (${packages.length} paket)` : ''}
                        </span>
                      </>
                    )}
                    <span className={s.mDot}>·</span>
                    <span>{exam.exam_type_display}</span>
                  </div>

                  {(exam.linked_tyt_exam_name || exam.linked_ayt_exam_name) && (
                    <div className={s.linkChips}>
                      {exam.linked_tyt_exam_name && (
                        exam.linked_tyt_exam ? (
                          <Link href={href(String(exam.linked_tyt_exam))} className={s.linkChip}>
                            <ArrowUpRight size={11} />
                            Bağlı TYT: {exam.linked_tyt_exam_name}
                          </Link>
                        ) : (
                          <span className={s.linkChip}>TYT: {exam.linked_tyt_exam_name}</span>
                        )
                      )}
                      {exam.linked_ayt_exam_name && (
                        exam.linked_ayt_exam ? (
                          <Link href={href(String(exam.linked_ayt_exam))} className={s.linkChip}>
                            <ArrowUpRight size={11} />
                            Bağlı AYT: {exam.linked_ayt_exam_name}
                          </Link>
                        ) : (
                          <span className={s.linkChip}>AYT: {exam.linked_ayt_exam_name}</span>
                        )
                      )}
                    </div>
                  )}

                  <div className={s.mFooter}>
                    <div className={s.mResult}>
                      {exam.answer_count > 0 ? (
                        <>
                          <span className={s.mResultMain}>
                            {exam.answer_count} öğrenci
                          </span>
                          {exam.unmatched_count > 0 ? (
                            <span className={s.matchWarn}>
                              <AlertCircle size={11} />
                              {exam.unmatched_count} eşleşmedi
                            </span>
                          ) : (
                            <span>Tümü eşleşti</span>
                          )}
                        </>
                      ) : (
                        <span>Sonuç yüklenmedi</span>
                      )}
                    </div>

                    <div className={s.mActions}>
                      {exam.answer_count > 0 ? (
                        <Link href={href(`${exam.id}?tab=analiz`)} className={s.rowPill}>
                          <BarChart2 size={13} />
                          Analiz
                        </Link>
                      ) : !canWrite ? (
                        <Link href={href(String(exam.id))} className={`${s.rowPill} ${s.rowPillNeutral}`}>
                          <ExternalLink size={12} />
                          Detay
                        </Link>
                      ) : exam.status === 'DRAFT' ? (
                        <Link href={href(`${exam.id}?tab=cevap-anahtari`)} className={`${s.rowPill} ${s.rowPillNeutral}`}>
                          <KeyRound size={12} />
                          Cevap gir
                        </Link>
                      ) : (
                        <Link href={href(`${exam.id}?tab=yukle`)} className={`${s.rowPill} ${s.rowPillNeutral}`}>
                          <Upload size={12} />
                          Sonuç yükle
                        </Link>
                      )}

                      <RowKebabMenu
                        exam={exam}
                        href={href}
                        canWrite={canWrite}
                        copying={copyingId === exam.id}
                        onCopy={handleCopy}
                        onDelete={setDeleteTarget}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className={`${s.tableScroll} ${totalPages <= 1 ? s.tableScrollOnly : ''}`}>
            <table className={s.table}>
              <thead>
                <tr>
                  <SortHeader label="Sınav" columnKey="name" sort={sort} onSort={handleSort} />
                  <SortHeader label="Tür" columnKey="exam_type" sort={sort} onSort={handleSort} className={s.typeCol} />
                  <th className={s.audienceCol}>Hedef kitle</th>
                  <SortHeader label="Durum" columnKey="status" sort={sort} onSort={handleSort} className={s.stageCol} />
                  <SortHeader label="Tarih" columnKey="exam_date" sort={sort} onSort={handleSort} className={s.dateCol} />
                  <SortHeader label="Soru" columnKey="total_questions" sort={sort} onSort={handleSort} className={s.contentCol} />
                  <SortHeader label="Sonuçlar" columnKey="answer_count" sort={sort} onSort={handleSort} className={s.resultCol} />
                  <th className={s.actionsCol} style={{ textAlign: 'right' }}>İşlem</th>
                </tr>
              </thead>
              <tbody>
                {exams.map(exam => {
                  const matchPct = exam.answer_count > 0
                    ? Math.round((exam.matched_count / exam.answer_count) * 100)
                    : 0;
                  const audienceLabel = exam.audience_display || exam.sinif_display || '';
                  const packages = exam.audience_packages || [];
                  const audienceTitle = packages.length > 0
                    ? `${audienceLabel}${audienceLabel ? ' · ' : ''}${packages.join(', ')}`
                    : audienceLabel;
                  return (
                    <tr key={exam.id}>
                      <td className={`${s.nameCell} ${s.cardTitle}`} data-label="Sınav">
                        <div className={s.nameRow}>
                          <Link href={href(String(exam.id))} className={s.nameLink}>
                            {exam.name}
                          </Link>
                          {exam.is_locked && (
                            <span className={s.tagIcon} title="Kilitli — düzenlemeye kapalı">
                              <Icon name="lock" size={12} strokeWidth={2.4} />
                            </span>
                          )}
                          {exam.is_template && <span className={s.tag}>Şablon</span>}
                        </div>

                        <div className={s.inlineTypeMeta}>
                          {exam.exam_type_display} · {exam.total_questions} soru
                          {audienceLabel && ` · ${audienceLabel}`}
                        </div>

                        {audienceLabel && (
                          <div className={s.inlineAudienceMeta} title={audienceTitle}>
                            {audienceLabel}
                            {packages.length > 0 && ` · ${packages.length} paket`}
                          </div>
                        )}

                        {(exam.linked_tyt_exam_name || exam.linked_ayt_exam_name) && (
                          <div className={s.linkChips}>
                            {exam.linked_tyt_exam_name && (
                              exam.linked_tyt_exam ? (
                                <Link
                                  href={href(String(exam.linked_tyt_exam))}
                                  className={s.linkChip}
                                  title={`Bağlı TYT: ${exam.linked_tyt_exam_name}`}
                                >
                                  <ArrowUpRight size={11} />
                                  Bağlı TYT: {exam.linked_tyt_exam_name}
                                </Link>
                              ) : (
                                <span className={s.linkChip} title={exam.linked_tyt_exam_name}>
                                  TYT: {exam.linked_tyt_exam_name}
                                </span>
                              )
                            )}
                            {exam.linked_ayt_exam_name && (
                              exam.linked_ayt_exam ? (
                                <Link
                                  href={href(String(exam.linked_ayt_exam))}
                                  className={s.linkChip}
                                  title={`Bağlı AYT: ${exam.linked_ayt_exam_name}`}
                                >
                                  <ArrowUpRight size={11} />
                                  Bağlı AYT: {exam.linked_ayt_exam_name}
                                </Link>
                              ) : (
                                <span className={s.linkChip} title={exam.linked_ayt_exam_name}>
                                  AYT: {exam.linked_ayt_exam_name}
                                </span>
                              )
                            )}
                          </div>
                        )}
                      </td>

                      <td className={s.typeCol} data-label="Tür">
                        <span className={s.typeText} title={exam.exam_type_display}>
                          {exam.exam_type_display}
                        </span>
                      </td>

                      <td className={s.audienceCol} data-label="Hedef kitle" title={audienceTitle}>
                        {audienceLabel ? (
                          <div>
                            <div className={s.audienceMain}>{audienceLabel}</div>
                            {packages.length > 0 && (
                              <div className={s.subMeta}>{packages.length} paket</div>
                            )}
                          </div>
                        ) : (
                          <span className={s.muted}>—</span>
                        )}
                      </td>

                      <td className={s.stageCol} data-label="Durum">
                        <StatusPill status={exam.status} statusDisplay={exam.status_display} />
                      </td>

                      <td className={s.dateCol} data-label="Tarih">
                        <div>{fmtDate(exam.exam_date)}</div>
                        {exam.duration_minutes && (
                          <div className={s.subMeta}>
                            {exam.duration_minutes} dk
                            {exam.session_count > 1 && ` · ${exam.session_count} ot.`}
                          </div>
                        )}
                      </td>

                      <td className={s.contentCol} data-label="Soru">
                        <div><strong>{exam.total_questions}</strong></div>
                        <div className={s.subMeta}>{exam.section_count} bölüm</div>
                      </td>

                      <td className={s.resultCol} data-label="Sonuçlar">
                        {exam.answer_count > 0 ? (
                          <div>
                            <div className={s.resultTop}>
                              <span className={s.resultCount}>{exam.answer_count}</span>
                              <span className={s.muted}>öğrenci</span>
                            </div>
                            <div className={s.matchTrack} title={`${exam.matched_count} / ${exam.answer_count} eşleşti`}>
                              <div className={s.matchFill} style={{ width: `${matchPct}%` }} />
                            </div>
                            <div className={s.matchMeta}>
                              {exam.unmatched_count > 0 ? (
                                <span className={s.matchWarn}>
                                  <AlertCircle size={11} />
                                  {exam.unmatched_count} eşleşmedi
                                </span>
                              ) : (
                                <>Tümü eşleşti</>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className={s.muted}>Yüklenmedi</span>
                        )}
                      </td>

                      <td className={s.actionsCol} data-label="İşlem">
                        <div className={s.rowActions}>
                          {exam.answer_count > 0 ? (
                            <Link href={href(`${exam.id}?tab=analiz`)} className={s.rowPill}>
                              <BarChart2 size={13} />
                              Analiz
                            </Link>
                          ) : !canWrite ? (
                            <Link href={href(String(exam.id))} className={`${s.rowPill} ${s.rowPillNeutral}`}>
                              <ExternalLink size={12} />
                              Detay
                            </Link>
                          ) : exam.status === 'DRAFT' ? (
                            <Link
                              href={href(`${exam.id}?tab=cevap-anahtari`)}
                              className={`${s.rowPill} ${s.rowPillNeutral}`}
                            >
                              <KeyRound size={12} />
                              Cevap gir
                            </Link>
                          ) : (
                            <Link
                              href={href(`${exam.id}?tab=yukle`)}
                              className={`${s.rowPill} ${s.rowPillNeutral}`}
                            >
                              <Upload size={12} />
                              Sonuç yükle
                            </Link>
                          )}

                          <RowKebabMenu
                            exam={exam}
                            href={href}
                            canWrite={canWrite}
                            copying={copyingId === exam.id}
                            onCopy={handleCopy}
                            onDelete={setDeleteTarget}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className={s.pagination}>
              <span className={s.pageInfo}>
                Toplam <strong>{totalCount}</strong> sınavdan <strong>{showingFrom}–{showingTo}</strong> arası
              </span>
              <div className={s.pageControls}>
                <button
                  type="button"
                  className={s.pageBtn}
                  disabled={page <= 1 || loading}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                >
                  <ChevronLeft size={14} />
                  Önceki
                </button>
                <span className={s.pageLabel}>{page} / {totalPages}</span>
                <button
                  type="button"
                  className={s.pageBtn}
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                >
                  Sonraki
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {toast && (
        <div className={s.toast} role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
