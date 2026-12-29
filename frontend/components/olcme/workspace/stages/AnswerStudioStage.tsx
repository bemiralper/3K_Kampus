'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardPaste,
  FileText,
  KeyRound,
  Loader2,
  Save,
  Target,
  Trash2,
  X,
} from 'lucide-react';
import { answerKeyApi, examApi } from '../../api';
import { useOlcmePermissions } from '../../useOlcmePath';
import type {
  AnswerChoice,
  AnswerKey,
  BulkAnswerKeyRow,
  ExamDetail,
  OutcomeItem,
  SubjectItem,
} from '../../types';
import { pickPrimaryAnswerKey } from '../../answer-key';
import {
  AUDITED_CHOICES,
  auditBookletChoiceCounts,
  formatChoiceAuditMessage,
  type BookletChoiceAudit,
} from '../../booklet-choice-audit';
import { leafExamSections, leafSectionForQuestion, optionalSectionIds } from '../../section-ranges';
import { WsSegmented, WsSelect } from '../controls/WsControls';
import AnswerPasteModal from './AnswerPasteModal';
import BookletMappingPanel, { buildParentTestGroups } from './BookletMappingPanel';
import OutcomesPanel from './OutcomesPanel';
import PdfExportPanel from './PdfExportPanel';
import w from '../theme.module.css';
import a from './answerStudio.module.css';

export type StudioSub = 'anahtar' | 'kazanim' | 'pdf';
type ExtraBooklet = 'B' | 'C' | 'D';
type BMode = 'keys' | 'mapping';

interface GridRow {
  question_number: number;
  correct_answer: AnswerChoice;
  is_cancelled: boolean;
  section_id: number;
  section_name: string;
  outcome_id: number | null;
  sub_outcome_id: number | null;
  outcome_code: string;
  outcome_text: string;
  topic_name: string;
  imported_outcome_text: string;
  b_question_number: number | null;
  item_id: number | null;
}

const LETTERS: AnswerChoice[] = ['A', 'B', 'C', 'D', 'E'];
const hasOutcome = (r: GridRow) => Boolean(r.outcome_id || (r.outcome_code && r.outcome_text));

function serializeExtraMap(map: Record<number, AnswerChoice>): string {
  return Object.entries(map)
    .filter(([, v]) => Boolean(v))
    .sort(([x], [y]) => Number(x) - Number(y))
    .map(([q, v]) => `${q}:${v}`)
    .join(',');
}

function ProgressRing({ pct, good }: { pct: number; good?: boolean }) {
  const r = 17;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = circ - (clamped / 100) * circ;
  return (
    <div className={a.kpiRing} aria-hidden>
      <svg viewBox="0 0 42 42">
        <circle className={a.kpiRingTrack} cx="21" cy="21" r={r} />
        <circle
          className={`${a.kpiRingFill} ${good ? a.kpiRingGood : ''}`}
          cx="21"
          cy="21"
          r={r}
          strokeDasharray={circ}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={a.kpiRingPct}>%{clamped}</span>
    </div>
  );
}

function ChoiceAuditPanel({ audit }: { audit: BookletChoiceAudit }) {
  return (
    <div className={a.auditPanel}>
      <div className={a.auditHead}>
        <span className={audit.ok ? a.auditOkText : a.auditBadText}>
          {audit.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          {audit.ok
            ? 'Her testte şık sayıları A kitapçığıyla uyumlu.'
            : (audit.lengthNote || 'Şık dağılımı uyuşmuyor — kırmızı şıklar A ve B’de farklı.')}
        </span>
      </div>
      <div className={a.auditGrid}>
        {audit.tests.map(test => (
          <div key={`${test.name}-${test.start}`} className={`${a.auditCard} ${test.ok ? '' : a.auditCardBad}`}>
            <div className={a.auditCardTop}>
              <span>{test.name}</span>
              <span className={`${a.auditCardStat} ${test.ok ? '' : a.auditCardStatBad}`}>
                {test.ok ? 'Uyumlu' : `${test.bFilled}/${test.questionCount}`}
              </span>
            </div>
            <div className={a.auditChips}>
              {AUDITED_CHOICES.filter(ch => ch !== 'INVALID' || test.a[ch] > 0 || test.b[ch] > 0).map(ch => {
                const bad = test.a[ch] !== test.b[ch];
                return (
                  <span key={ch} className={`${a.auditChip} ${bad ? a.auditChipBad : ''}`}>
                    {ch === 'INVALID' ? 'İpt' : ch} {bad ? `${test.a[ch]}≠${test.b[ch]}` : test.a[ch]}
                  </span>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AnswerStudioStage({
  exam,
  sub,
  onSubChange,
  onExamChange,
  onDirtyChange,
}: {
  exam: ExamDetail;
  sub: StudioSub;
  onSubChange: (next: StudioSub) => void;
  onExamChange: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { canWrite } = useOlcmePermissions();
  const keyLocked = exam.is_locked || !canWrite;
  const [answerKeys, setAnswerKeys] = useState<AnswerKey[]>([]);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const [sectionFilter, setSectionFilter] = useState<number | 'all'>('all');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [bookletTab, setBookletTab] = useState<'A' | ExtraBooklet>('A');
  const [bMode, setBMode] = useState<BMode>('keys');
  const [mappingAction, setMappingAction] = useState<{ kind: 'toggleAll' | 'paste' | 'clear'; seq: number } | null>(null);
  const [mappingMeta, setMappingMeta] = useState({ mapped: 0, total: 0, allExpanded: false, hasGroups: true });
  const bAutoPickedRef = useRef(false);
  const [expandedSecs, setExpandedSecs] = useState<Set<number>>(new Set());
  const autoExpandedRef = useRef(false);

  /* Ek kitapçıklar (B/C/D): soru no -> şık haritası */
  const [extraMaps, setExtraMaps] = useState<Record<ExtraBooklet, Record<number, AnswerChoice>>>({
    B: {}, C: {}, D: {},
  });
  const [extraSavedSig, setExtraSavedSig] = useState<Record<ExtraBooklet, string>>({
    B: '', C: '', D: '',
  });

  /* Toplu yapıştır (tüm sınav veya tek bölüm) */
  const [pasteScope, setPasteScope] = useState<number | 'all' | null>(null);

  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmClearOut, setConfirmClearOut] = useState(false);

  /* PDF */
  const [pdfMeta, setPdfMeta] = useState<{ has_uploaded: boolean; can_generate: boolean; filename: string } | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);

  const sections = useMemo(() => leafExamSections(exam.sections), [exam.sections]);
  const optionalIds = useMemo(() => optionalSectionIds(exam.sections), [exam.sections]);
  const hasB = exam.booklet_type === 'AB' || exam.booklet_type === 'ABCD';
  const hasCD = exam.booklet_type === 'ABCD';

  const showToast = useCallback((kind: 'ok' | 'warn' | 'err', text: string) => {
    setToast({ kind, text });
  }, []);

  const buildEmptyGrid = useCallback((): GridRow[] => {
    const out: GridRow[] = [];
    for (const sec of sections) {
      for (let q = sec.question_start; q <= sec.question_end; q += 1) {
        out.push({
          question_number: q,
          correct_answer: '' as AnswerChoice,
          is_cancelled: false,
          section_id: sec.id,
          section_name: sec.name,
          outcome_id: null,
          sub_outcome_id: null,
          outcome_code: '',
          outcome_text: '',
          topic_name: '',
          imported_outcome_text: '',
          b_question_number: null,
          item_id: null,
        });
      }
    }
    return out;
  }, [sections]);

  const order = useMemo(() => buildEmptyGrid().map(r => r.question_number), [buildEmptyGrid]);

  const fetchAll = useCallback(async (opts?: { preserveAnswers?: boolean }) => {
    const preserve = Boolean(opts?.preserveAnswers);
    if (!preserve) setLoading(true);
    try {
      const [keys, subj] = await Promise.all([
        answerKeyApi.list(exam.id),
        answerKeyApi.outcomes(exam.id).catch(() => [] as SubjectItem[]),
      ]);
      setAnswerKeys(keys);
      setSubjects(subj);

      const primary = pickPrimaryAnswerKey(keys);
      const grid = buildEmptyGrid();
      const idxMap = new Map(grid.map((r, i) => [r.question_number, i]));
      const extras: GridRow[] = [];

      for (const item of primary?.items ?? []) {
        const leaf = leafSectionForQuestion(exam.sections, item.question_number);
        const row: GridRow = {
          question_number: item.question_number,
          correct_answer: item.correct_answer,
          is_cancelled: item.is_cancelled,
          section_id: leaf?.id ?? item.section,
          section_name: leaf?.name ?? item.section_name,
          outcome_id: item.outcome,
          sub_outcome_id: item.sub_outcome ?? null,
          outcome_code: item.outcome_code || '',
          outcome_text: item.outcome_text || '',
          topic_name: item.topic_name || '',
          imported_outcome_text: item.imported_outcome_text || '',
          b_question_number: item.b_question_number ?? null,
          item_id: item.id,
        };
        const idx = idxMap.get(item.question_number);
        if (idx === undefined) extras.push(row);
        else grid[idx] = row;
      }
      const freshRows = [...grid, ...extras.sort((x, y) => x.question_number - y.question_number)];
      if (preserve) {
        // Kazanım / ders yenilemesinde kaydedilmemiş A/B/C/D cevaplarını ve dönüşümleri ezme.
        setRows(prev => {
          const prevByQ = new Map(prev.map(r => [r.question_number, r]));
          return freshRows.map(r => {
            const old = prevByQ.get(r.question_number);
            if (!old) return r;
            return {
              ...r,
              correct_answer: old.correct_answer,
              is_cancelled: old.is_cancelled,
              b_question_number: old.b_question_number,
            };
          });
        });
      } else {
        setRows(freshRows);
        const nextMaps: Record<ExtraBooklet, Record<number, AnswerChoice>> = { B: {}, C: {}, D: {} };
        const nextSigs: Record<ExtraBooklet, string> = { B: '', C: '', D: '' };
        for (const letter of ['B', 'C', 'D'] as const) {
          const key = keys.find(k => (k.booklet || '').toUpperCase() === letter && k !== primary);
          const map: Record<number, AnswerChoice> = {};
          for (const item of key?.items ?? []) {
            if (item.correct_answer) map[item.question_number] = item.correct_answer;
          }
          nextMaps[letter] = map;
          nextSigs[letter] = serializeExtraMap(map);
        }
        setExtraMaps(nextMaps);
        setExtraSavedSig(nextSigs);
        setDirty(false);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Cevap anahtarı yüklenemedi.');
      if (!preserve) setRows(buildEmptyGrid());
    } finally {
      if (!preserve) setLoading(false);
    }
  }, [exam.id, exam.sections, buildEmptyGrid, showToast]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  /* Akıllı varsayılan akordeon: ilk eksik bölümü (hepsi doluysa ilk bölümü) otomatik aç */
  useEffect(() => {
    if (loading || autoExpandedRef.current || sections.length === 0 || rows.length === 0) return;
    autoExpandedRef.current = true;
    const firstMissing = sections.find(sec =>
      rows.some(r => r.section_id === sec.id && !r.correct_answer),
    );
    const target = firstMissing ?? sections[0];
    if (target) setExpandedSecs(new Set([target.id]));
  }, [loading, sections, rows]);

  useEffect(() => {
    examApi.answerKeyPdfMeta(exam.id).then(setPdfMeta).catch(() => setPdfMeta(null));
  }, [exam.id]);

  useEffect(() => {
    if (!toast || toast.kind === 'err') return;
    const t = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(t);
  }, [toast]);

  const primaryKey = useMemo(() => pickPrimaryAnswerKey(answerKeys), [answerKeys]);
  const hasExistingBKey = useMemo(
    () => answerKeys.some(k => (k.booklet || '').toUpperCase() === 'B' && k !== primaryKey && k.items.length > 0),
    [answerKeys, primaryKey],
  );

  const bEdited = hasB && serializeExtraMap(extraMaps.B) !== extraSavedSig.B;
  const cEdited = hasCD && serializeExtraMap(extraMaps.C) !== extraSavedSig.C;
  const dEdited = hasCD && serializeExtraMap(extraMaps.D) !== extraSavedSig.D;
  const unsaved = dirty || bEdited || cEdited || dEdited;

  useEffect(() => {
    onDirtyChange?.(unsaved);
  }, [unsaved, onDirtyChange]);

  useEffect(() => () => {
    onDirtyChange?.(false);
  }, [onDirtyChange]);

  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [unsaved]);

  const filledA = useMemo(() => rows.filter(r => r.correct_answer).length, [rows]);
  const filledB = useMemo(() => Object.values(extraMaps.B).filter(Boolean).length, [extraMaps.B]);
  const mappedBCount = useMemo(() => rows.filter(r => r.b_question_number != null).length, [rows]);
  const outcomeCount = useMemo(() => rows.filter(hasOutcome).length, [rows]);
  const totalQ = rows.length;
  const ansPct = totalQ ? Math.round((filledA / totalQ) * 100) : 0;
  const outPct = totalQ ? Math.round((outcomeCount / totalQ) * 100) : 0;

  /* B sekmesi ilk açıldığında mevcut veriye göre doğru yöntemi otomatik seç */
  useEffect(() => {
    if (loading || bAutoPickedRef.current || !hasB) return;
    bAutoPickedRef.current = true;
    if (filledB === 0 && mappedBCount > 0) setBMode('mapping');
    else setBMode('keys');
  }, [loading, hasB, filledB, mappedBCount]);

  const bAudit = useMemo(() => {
    if (!hasB || filledB === 0) return null;
    const bArr = order.map(q => (extraMaps.B[q] ?? '') as string);
    return auditBookletChoiceCounts(
      exam.sections,
      new Map(rows.map(r => [r.question_number, r.correct_answer])),
      bArr,
    );
  }, [hasB, filledB, extraMaps.B, order, exam.sections, rows]);

  const sectionCounts = useMemo(() => {
    const map = new Map<number, { filled: number; total: number; out: number }>();
    for (const r of rows) {
      const cur = map.get(r.section_id) ?? { filled: 0, total: 0, out: 0 };
      cur.total += 1;
      if (bookletTab === 'A' ? Boolean(r.correct_answer) : Boolean(extraMaps[bookletTab][r.question_number])) {
        cur.filled += 1;
      }
      if (hasOutcome(r)) cur.out += 1;
      map.set(r.section_id, cur);
    }
    return map;
  }, [rows, bookletTab, extraMaps]);

  /* ── Cevap & Dönüşüm Güncelleme ──────────────────────────────────────── */

  const setAnswerAt = (idx: number, choice: AnswerChoice) => {
    if (keyLocked) return;
    if (bookletTab === 'A') {
      setRows(prev =>
        prev.map((r, i) =>
          i === idx
            ? {
                ...r,
                correct_answer: r.correct_answer === choice ? ('' as AnswerChoice) : choice,
                is_cancelled: choice === 'INVALID' && r.correct_answer !== choice,
              }
            : r,
        ),
      );
      setDirty(true);
    } else {
      const q = rows[idx]?.question_number;
      if (q === undefined) return;
      setExtraMaps(prev => {
        const cur = prev[bookletTab][q];
        const nextBooklet = { ...prev[bookletTab] };
        if (cur === choice) delete nextBooklet[q];
        else nextBooklet[q] = choice;
        return { ...prev, [bookletTab]: nextBooklet };
      });
    }
  };

  const setBQuestionAt = (idx: number, val: number | null) => {
    setRows(prev => prev.map((r, i) => (i === idx ? { ...r, b_question_number: val } : r)));
    setDirty(true);
  };

  const bulkSetBQuestions = (updates: { idx: number; val: number | null }[]) => {
    const patch = new Map(updates.map(u => [u.idx, u.val]));
    setRows(prev => prev.map((r, i) => (patch.has(i) ? { ...r, b_question_number: patch.get(i)! } : r)));
    setDirty(true);
  };

  const clearAllMappings = () => {
    setRows(prev => prev.map(r => (r.b_question_number != null ? { ...r, b_question_number: null } : r)));
    setDirty(true);
    showToast('ok', 'Soru dönüşümleri temizlendi. Değişikliği kaydetmeyi unutmayın.');
  };

  /* ── Klavye Hızlı Giriş (A-E, X=iptal, ↑↓←→, Del) ────────────────────── */

  const onCardKeyDown = (e: KeyboardEvent<HTMLDivElement>, idx: number) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const key = e.key.toUpperCase();
    const choice = LETTERS.includes(key as AnswerChoice)
      ? (key as AnswerChoice)
      : key === 'X'
        ? ('INVALID' as AnswerChoice)
        : null;

    const move = (dir: 1 | -1) => {
      const list = gridRef.current?.querySelectorAll<HTMLElement>('[data-qcard]');
      if (!list) return;
      const arr = [...list];
      const at = arr.findIndex(el => Number(el.dataset.qcard) === idx);
      arr[at + dir]?.focus();
    };

    if (choice) {
      e.preventDefault();
      const current = bookletTab === 'A' ? rows[idx]?.correct_answer : extraMaps[bookletTab][rows[idx]?.question_number];
      if (current !== choice) setAnswerAt(idx, choice);
      move(1);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      const current = bookletTab === 'A' ? rows[idx]?.correct_answer : extraMaps[bookletTab][rows[idx]?.question_number];
      if (current) setAnswerAt(idx, current);
    }
  };

  /* ── Toplu Cevap Yapıştır ────────────────────────────────────────────── */

  const questionNumbersBySection = useCallback(
    (secId: number) => rows.filter(r => r.section_id === secId).map(r => r.question_number),
    [rows],
  );

  const handleApplyPaste = (qToAns: Map<number, AnswerChoice>, label: string) => {
    if (bookletTab === 'A') {
      setRows(prev =>
        prev.map(r => {
          const ans = qToAns.get(r.question_number);
          if (!ans) return r;
          return { ...r, correct_answer: ans, is_cancelled: ans === 'INVALID' };
        }),
      );
      setDirty(true);
    } else {
      setExtraMaps(prev => {
        const nextBooklet = { ...prev[bookletTab] };
        qToAns.forEach((ans, q) => { nextBooklet[q] = ans; });
        return { ...prev, [bookletTab]: nextBooklet };
      });
    }
    showToast('ok', `${qToAns.size} cevap ${label} aktarıldı.`);
  };

  /* ── Kaydetme ────────────────────────────────────────────────────────── */

  const mappingErrorSummary = useMemo(() => {
    if (!hasB) return null;
    const groups = buildParentTestGroups(exam.sections, rows);
    const dups = groups.reduce((acc, g) => acc + g.duplicates.size, 0);
    const oors = groups.reduce((acc, g) => acc + g.outOfRange.size, 0);
    if (!dups && !oors) return null;
    return [
      dups ? `${dups} tekrar` : '',
      oors ? `${oors} aralık dışı` : '',
    ].filter(Boolean).join(' · ');
  }, [hasB, exam.sections, rows]);

  const persistSave = async (opts?: { rebuildBFromMapping?: boolean }) => {
    const rebuildB = Boolean(opts?.rebuildBFromMapping);
    if (mappingErrorSummary) {
      showToast('err', `B soru dönüşümlerinde hata var (${mappingErrorSummary}). Önce düzeltip kaydedin.`);
      setBookletTab('B');
      setBMode('mapping');
      return;
    }
    if (!rebuildB && bEdited && bAudit && !bAudit.ok) {
      showToast('err', formatChoiceAuditMessage(bAudit));
      setBookletTab('B');
      setBMode('keys');
      return;
    }
    const items: BulkAnswerKeyRow[] = rows
      .filter(r => r.correct_answer || r.outcome_id !== null || r.sub_outcome_id !== null || r.imported_outcome_text || r.b_question_number !== null)
      .map(r => ({
        question_number: r.question_number,
        correct_answer: r.correct_answer,
        is_cancelled: r.is_cancelled,
        outcome_id: r.outcome_id,
        sub_outcome_id: r.sub_outcome_id,
        imported_outcome_text: r.imported_outcome_text,
        b_question_number: r.b_question_number,
      }));

    if (items.length === 0) {
      showToast('warn', 'Kaydedilecek en az bir cevap veya eşleme girin.');
      return;
    }

    const toBookletRows = (letter: ExtraBooklet): BulkAnswerKeyRow[] =>
      order.flatMap(q => {
        const ans = extraMaps[letter][q];
        if (!ans) return [];
        return [{ question_number: q, correct_answer: ans, is_cancelled: ans === 'INVALID' }];
      });

    const bItems = !rebuildB && bEdited ? toBookletRows('B') : null;
    const cItems = cEdited ? toBookletRows('C') : null;
    const dItems = dEdited ? toBookletRows('D') : null;

    setSaving(true);
    try {
      const res = await answerKeyApi.bulkImport(exam.id, {
        booklet: hasB ? 'A' : '',
        items,
        ...(bItems !== null ? { b_items: bItems } : {}),
        ...(cItems !== null ? { c_items: cItems } : {}),
        ...(dItems !== null ? { d_items: dItems } : {}),
        ...(rebuildB ? { rebuild_b_from_mapping: true } : {}),
      });
      showToast(
        'ok',
        rebuildB
          ? 'B cevap anahtarı soru dönüşümünden yeniden kuruldu ve kaydedildi.'
          : res.message || 'Cevap anahtarı kaydedildi.',
      );
      await fetchAll();
      examApi.answerKeyPdfMeta(exam.id).then(setPdfMeta).catch(() => {});
      onExamChange();
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearAll = async () => {
    setConfirmClearAll(false);
    setSaving(true);
    try {
      for (const ak of answerKeys) await answerKeyApi.delete(exam.id, ak.id);
      await fetchAll();
      onExamChange();
      showToast('ok', 'Cevap anahtarı temizlendi.');
    } catch {
      showToast('err', 'Cevap anahtarı silinemedi.');
    } finally {
      setSaving(false);
    }
  };

  /* ── Kazanım İşlemleri ───────────────────────────────────────────────── */

  const handlePickOutcome = async (rowIdx: number, outcome: OutcomeItem | null) => {
    const row = rows[rowIdx];
    if (!row) return;
    const prevRows = rows;
    setRows(prev =>
      prev.map((r, i) =>
        i === rowIdx
          ? {
              ...r,
              outcome_id: outcome?.id ?? null,
              sub_outcome_id: outcome?.sub_outcome_id ?? null,
              outcome_code: outcome?.code ?? '',
              outcome_text: outcome?.text ?? '',
              imported_outcome_text: '',
            }
          : r,
      ),
    );
    if (primaryKey && row.item_id) {
      try {
        await answerKeyApi.updateItem(exam.id, primaryKey.id, {
          item_id: row.item_id,
          outcome_id: outcome?.id ?? null,
          sub_outcome_id: outcome?.sub_outcome_id ?? null,
          imported_outcome_text: '',
        });
      } catch (err) {
        setRows(prevRows);
        showToast('err', err instanceof Error ? err.message : 'Kazanım kaydedilemedi.');
      }
    } else {
      setDirty(true);
    }
  };

  const handleBulkPickOutcome = async (rowIdxs: number[], outcome: OutcomeItem) => {
    const targetSet = new Set(rowIdxs);
    const targets = rows.filter((_, i) => targetSet.has(i));
    if (!targets.length) return;
    const prevRows = rows;
    setRows(prev =>
      prev.map((r, i) =>
        targetSet.has(i)
          ? {
              ...r,
              outcome_id: outcome.id,
              sub_outcome_id: outcome.sub_outcome_id ?? null,
              outcome_code: outcome.code ?? '',
              outcome_text: outcome.text ?? '',
              imported_outcome_text: '',
            }
          : r,
      ),
    );
    const dbTargets = targets.filter(r => r.item_id != null);
    if (primaryKey && dbTargets.length > 0) {
      setSaving(true);
      try {
        await answerKeyApi.bulkUpdateItems(
          exam.id,
          primaryKey.id,
          dbTargets.map(r => ({
            item_id: r.item_id!,
            outcome_id: outcome.id,
            sub_outcome_id: outcome.sub_outcome_id ?? null,
            imported_outcome_text: '',
          })),
        );
        showToast('ok', `${targets.length} soruya aynı kazanım atandı.`);
      } catch (err) {
        setRows(prevRows);
        showToast('err', err instanceof Error ? err.message : 'Toplu kazanım atanamadı.');
      } finally {
        setSaving(false);
      }
    } else {
      setDirty(true);
      showToast('ok', `${targets.length} soruya uygulandı (Kaydet ile kalıcı olur).`);
    }
  };

  const handleAcceptSuggestions = async (items: { item_id: number; outcome: OutcomeItem }[]) => {
    if (!primaryKey || !items.length) return;
    setSaving(true);
    try {
      await answerKeyApi.bulkUpdateItems(
        exam.id,
        primaryKey.id,
        items.map(({ item_id, outcome }) => ({
          item_id,
          outcome_id: outcome.id,
          sub_outcome_id: outcome.sub_outcome_id ?? null,
        })),
      );
      await fetchAll({ preserveAnswers: true });
      showToast('ok', `${items.length} kazanım önerisi kaydedildi.`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Öneriler kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleRepairLinks = async () => {
    setSaving(true);
    try {
      await examApi.linkSubjects(exam.id);
      await fetchAll({ preserveAnswers: true });
      showToast('ok', 'Müfredat dersleri yeniden bağlandı.');
    } catch {
      showToast('err', 'Dersler bağlanamadı.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearOutcomes = async () => {
    setConfirmClearOut(false);
    const linked = rows.filter(r => r.item_id && (hasOutcome(r) || r.imported_outcome_text));
    if (!primaryKey || !linked.length) return;
    setSaving(true);
    try {
      await answerKeyApi.bulkUpdateItems(
        exam.id,
        primaryKey.id,
        linked.map(r => ({ item_id: r.item_id!, outcome_id: null, sub_outcome_id: null, imported_outcome_text: '' })),
      );
      await fetchAll({ preserveAnswers: true });
      showToast('ok', 'Tüm kazanım bağları temizlendi.');
    } catch {
      showToast('err', 'Kazanımlar temizlenemedi.');
    } finally {
      setSaving(false);
    }
  };

  /* ── Filtrelenmiş Sorular (Cevap Girişi) ─────────────────────────────── */

  const visibleRows = useMemo(() => {
    return rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => {
        if (sectionFilter !== 'all' && row.section_id !== sectionFilter) return false;
        if (onlyMissing) {
          const ans = bookletTab === 'A' ? row.correct_answer : extraMaps[bookletTab][row.question_number];
          return !ans;
        }
        return true;
      });
  }, [rows, sectionFilter, onlyMissing, bookletTab, extraMaps]);

  const grouped = useMemo(() => {
    const map = new Map<number, { name: string; start: number; end: number; items: { row: GridRow; idx: number }[] }>();
    for (const entry of visibleRows) {
      if (!map.has(entry.row.section_id)) {
        const sec = sections.find(s => s.id === entry.row.section_id);
        map.set(entry.row.section_id, {
          name: entry.row.section_name,
          start: sec?.question_start ?? entry.row.question_number,
          end: sec?.question_end ?? entry.row.question_number,
          items: [],
        });
      }
      map.get(entry.row.section_id)!.items.push(entry);
    }
    return [...map.entries()];
  }, [visibleRows, sections]);

  const toggleSec = (secId: number) => {
    setExpandedSecs(prev => {
      const next = new Set(prev);
      if (next.has(secId)) next.delete(secId);
      else next.add(secId);
      return next;
    });
  };

  const allExpanded = grouped.length > 0 && grouped.every(([secId]) => expandedSecs.has(secId));
  const toggleAllSecs = () => {
    setExpandedSecs(prev => {
      if (grouped.length > 0 && grouped.every(([secId]) => prev.has(secId))) {
        return new Set();
      }
      return new Set(grouped.map(([secId]) => secId));
    });
  };

  const sectionSelectOptions = useMemo(() => {
    const totalDone = bookletTab === 'A'
      ? (sub === 'kazanim' ? outcomeCount : filledA)
      : Object.values(extraMaps[bookletTab]).filter(Boolean).length;
    return [
      { value: 'all', label: `Tüm dersler (${totalDone}/${totalQ})` },
      ...sections.map(sec => {
        const st = sectionCounts.get(sec.id) ?? { filled: 0, total: Math.max(0, sec.question_end - sec.question_start + 1), out: 0 };
        const done = sub === 'kazanim' ? st.out : st.filled;
        return {
          value: String(sec.id),
          label: sec.name,
          sub: `${sec.question_start}–${sec.question_end} · ${done}/${st.total} dolu`,
        };
      }),
    ];
  }, [sections, sectionCounts, sub, bookletTab, outcomeCount, filledA, extraMaps, totalQ]);

  const bookletOptions = [
    { value: 'A', label: 'A' },
    ...(hasB ? [{ value: 'B', label: 'B' }] : []),
    ...(hasCD ? [{ value: 'C', label: 'C' }, { value: 'D', label: 'D' }] : []),
  ];

  const scopedTotalCount = useMemo(() => {
    if (sectionFilter === 'all') return totalQ;
    return sectionCounts.get(sectionFilter)?.total ?? 0;
  }, [sectionFilter, totalQ, sectionCounts]);

  const activeMissingCount = useMemo(() => {
    if (sectionFilter === 'all') {
      if (sub === 'kazanim') return totalQ - outcomeCount;
      return bookletTab === 'A'
        ? totalQ - filledA
        : totalQ - Object.values(extraMaps[bookletTab]).filter(Boolean).length;
    }
    const st = sectionCounts.get(sectionFilter);
    if (!st) return 0;
    return sub === 'kazanim' ? st.total - st.out : st.total - st.filled;
  }, [sectionFilter, sectionCounts, sub, bookletTab, totalQ, outcomeCount, filledA, extraMaps]);

  const activePasteAnswers = useMemo(() => {
    const m = new Map<number, AnswerChoice>();
    if (bookletTab === 'A') {
      rows.forEach(r => { if (r.correct_answer) m.set(r.question_number, r.correct_answer); });
    } else {
      Object.entries(extraMaps[bookletTab]).forEach(([q, ans]) => {
        if (ans) m.set(Number(q), ans);
      });
    }
    return m;
  }, [bookletTab, rows, extraMaps]);

  if (loading) {
    return (
      <div className={w.stateCard}>
        <Loader2 size={22} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
        <span>Cevap anahtarı yükleniyor…</span>
      </div>
    );
  }

  return (
    <div className={`${a.wrap} ${unsaved ? a.wrapUnsaved : ''}`}>
      {toast && (
        <div
          className={`${w.toast} mobile-above-nav ${toast.kind === 'ok' ? a.toastOk : toast.kind === 'warn' ? a.toastWarn : ''}`}
          role={toast.kind === 'err' ? 'alert' : 'status'}
        >
          {toast.kind === 'ok' ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
          <span style={{ flex: 1 }}>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Kapat"
            style={{ border: 0, background: 'none', color: 'inherit', cursor: 'pointer', display: 'inline-flex' }}
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* Üst Alt Sekmeler */}
      <div className={a.topBar}>
        <div className={`${w.subTabs} ${a.studioSubTabs}`} role="tablist" aria-label="Cevap ve Kazanım Stüdyosu">
          <button
            type="button"
            role="tab"
            aria-selected={sub === 'anahtar'}
            className={`${w.subTab} ${sub === 'anahtar' ? w.subTabActive : ''}`}
            onClick={() => onSubChange('anahtar')}
          >
            <KeyRound size={14} />
            <span className={a.tabLabelFull}>Cevap Girişi</span>
            <span className={a.tabLabelShort}>Cevap</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sub === 'kazanim'}
            className={`${w.subTab} ${sub === 'kazanim' ? w.subTabActive : ''}`}
            onClick={() => onSubChange('kazanim')}
          >
            <Target size={14} />
            <span className={a.tabLabelFull}>Kazanım Eşleme</span>
            <span className={a.tabLabelShort}>Kazanım</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sub === 'pdf'}
            className={`${w.subTab} ${sub === 'pdf' ? w.subTabActive : ''}`}
            onClick={() => onSubChange('pdf')}
          >
            <FileText size={14} />
            <span className={a.tabLabelFull}>PDF Çıktısı</span>
            <span className={a.tabLabelShort}>PDF</span>
          </button>
        </div>

        <div className={a.topActions}>
          {sub === 'anahtar' && (
            <>
              {confirmClearAll ? (
                <div className={w.confirmBar}>
                  <button type="button" className={w.confirmYes} disabled={saving} onClick={() => void handleClearAll()}>
                    Tümünü sil
                  </button>
                  <button type="button" className={w.confirmNo} onClick={() => setConfirmClearAll(false)}>
                    İptal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={`${w.btnDanger} ${w.btnSm}`}
                  disabled={saving || keyLocked || !answerKeys.length}
                  onClick={() => setConfirmClearAll(true)}
                >
                  <Trash2 size={13} />
                  Temizle
                </button>
              )}
              <button
                type="button"
                className={`${w.btnPrimary} ${w.btnSm}`}
                disabled={saving || keyLocked || !unsaved}
                onClick={() => void persistSave()}
              >
                <Save size={13} />
                {saving ? 'Kaydediliyor…' : 'Kaydet'}
              </button>
            </>
          )}

          {sub === 'kazanim' && (
            <>
              <span className={a.saveModePill} title="Kazanım seçimi doğrudan veritabanına kaydedilir.">
                Anında kaydedilir
              </span>
              {confirmClearOut ? (
                <div className={w.confirmBar}>
                  <button type="button" className={w.confirmYes} disabled={saving} onClick={() => void handleClearOutcomes()}>
                    Bağları sil
                  </button>
                  <button type="button" className={w.confirmNo} onClick={() => setConfirmClearOut(false)}>
                    İptal
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className={`${w.btnDanger} ${w.btnSm}`}
                  disabled={saving || keyLocked || !rows.some(r => hasOutcome(r) || r.imported_outcome_text)}
                  onClick={() => setConfirmClearOut(true)}
                >
                  <Trash2 size={13} />
                  Temizle
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Kompakt KPI Özet Şeridi */}
      <div className={a.kpiBar}>
        <div className={a.kpiCard}>
          <ProgressRing pct={ansPct} good={ansPct === 100 && totalQ > 0} />
          <div className={a.kpiMeta}>
            <span className={a.kpiLabel}>Cevap Anahtarı ({hasB ? 'A / B' : 'A'})</span>
            <span className={a.kpiVal}>
              {filledA}/{totalQ}
              {hasB && (
                <small style={{
                  fontSize: 12.5,
                  fontWeight: 700,
                  marginLeft: 8,
                  color: filledB === totalQ && totalQ > 0 ? 'var(--ws-good-text)' : filledB > 0 ? 'var(--ws-warn-text)' : 'var(--ws-muted)',
                }}>
                  B: {filledB}/{totalQ}
                </small>
              )}
            </span>
            <span className={a.kpiSub}>
              {totalQ - filledA > 0
                ? `${totalQ - filledA} soru boş`
                : hasB && filledB < totalQ
                  ? `B’de ${totalQ - filledB} soru boş`
                  : 'Tümü girildi'}
            </span>
          </div>
        </div>

        <div className={a.kpiCard}>
          <ProgressRing pct={outPct} good={outPct === 100 && totalQ > 0} />
          <div className={a.kpiMeta}>
            <span className={a.kpiLabel}>Kazanım Bağı</span>
            <span className={a.kpiVal}>{outcomeCount}/{totalQ}</span>
            <span className={a.kpiSub}>
              {totalQ - outcomeCount > 0 ? `${totalQ - outcomeCount} soru kazanımsız` : 'Tümü eşlendi'}
            </span>
          </div>
        </div>

        <div className={a.kpiCard}>
          <span className={a.kpiIconTile}><BookOpen size={18} /></span>
          <div className={a.kpiMeta}>
            <span className={a.kpiLabel}>Kitapçık & Yapı</span>
            <span className={a.kpiVal}>{exam.booklet_type === 'NONE' ? 'Tek' : exam.booklet_type}</span>
            <span className={a.kpiSub}>
              {sections.length} bölüm · {totalQ} soru{hasB ? ` · B eşleme ${mappedBCount}` : ''}
            </span>
          </div>
        </div>
      </div>

      {/* Tek Satır Araç Çubuğu — Tüm aksiyonlar tek yerde! */}
      {(sub === 'anahtar' || sub === 'kazanim') && (
        <div className={a.toolbar}>
          <div className={a.toolbarLeft}>
            {sub === 'anahtar' && bookletTab === 'B' && bMode === 'mapping' ? (
              <div className={`${a.filterGroup} ${a.filterGroupMapping}`}>
                {mappingMeta.hasGroups && (
                  <button
                    type="button"
                    className={`${a.chip} ${a.mapActionBtn}`}
                    onClick={() => setMappingAction(prev => ({ kind: 'toggleAll', seq: (prev?.seq ?? 0) + 1 }))}
                  >
                    {mappingMeta.allExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
                    {mappingMeta.allExpanded ? 'Tümünü kapat' : 'Tümünü aç'}
                  </button>
                )}
                <button
                  type="button"
                  className={`${w.btn} ${w.btnSm} ${a.mapActionBtn}`}
                  disabled={keyLocked}
                  onClick={() => setMappingAction(prev => ({ kind: 'paste', seq: (prev?.seq ?? 0) + 1 }))}
                >
                  <ClipboardPaste size={13} />
                  Toplu yapıştır
                </button>
                <button
                  type="button"
                  className={`${w.btnDanger} ${w.btnSm} ${a.mapActionClear}`}
                  disabled={keyLocked || mappingMeta.mapped === 0}
                  onClick={() => setMappingAction(prev => ({ kind: 'clear', seq: (prev?.seq ?? 0) + 1 }))}
                >
                  <Trash2 size={13} />
                  Eşlemeleri temizle
                </button>
              </div>
            ) : (
              <>
                <div className={a.toolbarSelect}>
                  <WsSelect
                    ariaLabel="Ders filtresi"
                    value={sectionFilter === 'all' ? 'all' : String(sectionFilter)}
                    options={sectionSelectOptions}
                    onChange={v => setSectionFilter(v === 'all' ? 'all' : Number(v))}
                  />
                </div>

                <div className={a.filterGroup}>
                  <button
                    type="button"
                    className={`${a.chip} ${!onlyMissing ? a.chipOn : ''}`}
                    onClick={() => setOnlyMissing(false)}
                  >
                    Tümü <span className={a.chipCount}>{scopedTotalCount}</span>
                  </button>
                  <button
                    type="button"
                    className={`${a.chip} ${onlyMissing ? a.chipOn : ''}`}
                    onClick={() => setOnlyMissing(true)}
                  >
                    {sub === 'kazanim' ? 'Kazanımsız' : 'Boş'} <span className={a.chipCount}>{activeMissingCount}</span>
                  </button>
                  {sub === 'anahtar' && sectionFilter === 'all' && grouped.length > 1 && (
                    <button
                      type="button"
                      className={a.chip}
                      onClick={toggleAllSecs}
                      title={allExpanded ? 'Tüm dersleri kapat' : 'Tüm dersleri aç'}
                    >
                      {allExpanded ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />}
                      {allExpanded ? 'Tümünü kapat' : 'Tümünü aç'}
                    </button>
                  )}
                  {sub === 'anahtar' && (
                    <button
                      type="button"
                      className={`${w.btn} ${w.btnSm}`}
                      disabled={keyLocked}
                      onClick={() => setPasteScope(sectionFilter === 'all' ? 'all' : sectionFilter)}
                    >
                      <ClipboardPaste size={13} />
                      Toplu yapıştır
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {sub === 'anahtar' && hasB && (
            <div className={a.toolbarRight}>
              <span className={a.bookletLabel}>Kitapçık</span>
              <div className={`${a.segBooklet} ${hasCD ? a.segBookletWide : ''}`}>
                <WsSegmented
                  ariaLabel="Kitapçık"
                  value={bookletTab}
                  options={bookletOptions}
                  onChange={v => setBookletTab(v as 'A' | ExtraBooklet)}
                />
              </div>
              {bookletTab === 'B' && (
                <div className={a.segBMode}>
                  <WsSegmented
                    ariaLabel="B kitapçığı yöntemi"
                    value={bMode}
                    options={[
                      { value: 'keys', label: 'Cevap' },
                      { value: 'mapping', label: 'Dönüşüm' },
                    ]}
                    onChange={v => setBMode(v as BMode)}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── GÖRÜNÜM 1: CEVAP GİRİŞİ ───────────────────────────────────────── */}
      {sub === 'anahtar' && (
        <>
          {bookletTab === 'B' && bMode === 'mapping' ? (
            <BookletMappingPanel
              sections={exam.sections}
              rows={rows}
              hasExistingBKey={hasExistingBKey}
              saving={saving}
              hideToolbar
              actionSignal={mappingAction}
              onMetaChange={setMappingMeta}
              onSetBQuestion={setBQuestionAt}
              onBulkSetBQuestions={bulkSetBQuestions}
              onClearAllMappings={clearAllMappings}
              onRebuildBFromMapping={() => void persistSave({ rebuildBFromMapping: true })}
              onShowToast={showToast}
            />
          ) : (
            <>
              {/* A ↔ B Şık Dağılımı Denetimi */}
              {bookletTab === 'B' && bAudit && <ChoiceAuditPanel audit={bAudit} />}

              {/* Çok Sütunlu Optik Baloncuk Izgarası */}
              <div ref={gridRef} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {grouped.length === 0 ? (
                  <div className={w.emptyBox}>Bu filtreye uyan soru bulunamadı.</div>
                ) : (
                  grouped.map(([secId, group]) => {
                    const isOpen = sectionFilter !== 'all' || expandedSecs.has(secId);
                    const secDone = group.items.filter(({ row }) =>
                      Boolean(bookletTab === 'A' ? row.correct_answer : extraMaps[bookletTab][row.question_number]),
                    ).length;
                    const secPct = group.items.length ? Math.round((secDone / group.items.length) * 100) : 0;

                    return (
                      <section key={secId} className={a.secGroup}>
                        <div className={a.secHead}>
                          <div className={a.secHeadLeft}>
                            <button type="button" className={a.secCollapseBtn} onClick={() => toggleSec(secId)}>
                              {isOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                              <span>{group.name}</span>
                            </button>
                            <span className={a.secRange}>{group.start}–{group.end}</span>
                            {optionalIds.has(secId) && !/seçmeli/i.test(group.name) && (
                              <span className={a.optTag}>Seçmeli</span>
                            )}
                          </div>
                          <div className={a.secHeadRight}>
                            <div className={a.secMiniBar} aria-hidden>
                              <div className={`${a.secMiniFill} ${secPct === 100 ? a.secMiniFillGood : ''}`} style={{ width: `${secPct}%` }} />
                            </div>
                            <span className={`${a.secMeta} ${secPct === 100 ? a.secMetaGood : ''}`}>
                              {secDone}/{group.items.length}
                            </span>
                            <button
                              type="button"
                              className={a.secActionBtn}
                              onClick={() => setPasteScope(secId)}
                            >
                              <ClipboardPaste size={11} />
                              Yapıştır
                            </button>
                          </div>
                        </div>

                        {isOpen && (
                          <div className={a.bubbleGrid}>
                            {group.items.map(({ row, idx }) => {
                              const currentAns = bookletTab === 'A'
                                ? row.correct_answer
                                : (extraMaps[bookletTab][row.question_number] ?? '');
                              const isCancelled = currentAns === 'INVALID';
                              const filled = Boolean(currentAns);

                              return (
                                <div
                                  key={row.question_number}
                                  data-qcard={idx}
                                  tabIndex={0}
                                  onKeyDown={e => onCardKeyDown(e, idx)}
                                  aria-label={`${row.question_number}. soru (${bookletTab})`}
                                  className={`${a.qCard} ${filled ? a.qCardFilled : ''} ${isCancelled ? a.qCardCancel : ''}`}
                                >
                                  <span className={`${a.qNum} ${isCancelled ? a.qNumBad : filled ? a.qNumFilled : ''}`}>
                                    {row.question_number}
                                  </span>
                                  <div className={a.bubbles}>
                                    {LETTERS.map(letter => (
                                      <button
                                        key={letter}
                                        type="button"
                                        tabIndex={-1}
                                        disabled={keyLocked}
                                        aria-pressed={currentAns === letter}
                                        className={`${a.bubble} ${currentAns === letter ? a.bubbleOn : ''}`}
                                        onClick={() => setAnswerAt(idx, letter)}
                                      >
                                        {letter}
                                      </button>
                                    ))}
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      disabled={keyLocked}
                                      aria-pressed={isCancelled}
                                      title="İptal (klavye: X)"
                                      className={`${a.bubbleCancel} ${isCancelled ? a.bubbleCancelOn : ''}`}
                                      onClick={() => setAnswerAt(idx, 'INVALID')}
                                    >
                                      İ
                                    </button>
                                  </div>
                                  {bookletTab === 'A' && (
                                    <div className={a.qTags}>
                                      {hasB && row.b_question_number != null && (
                                        <button
                                          type="button"
                                          tabIndex={-1}
                                          className={a.bMiniTag}
                                          title={`B kitapçığı dönüşüm sırası: ${row.b_question_number}. Düzenlemek için tıklayın.`}
                                          onClick={() => { setBookletTab('B'); setBMode('mapping'); }}
                                        >
                                          B:{row.b_question_number}
                                        </button>
                                      )}
                                      {hasOutcome(row) && (
                                        <span
                                          className={a.outDot}
                                          title={`Kazanım bağlı: ${row.outcome_code || row.outcome_text}`}
                                        />
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })
                )}
              </div>
            </>
          )}
        </>
      )}

      {/* ── GÖRÜNÜM 2: KAZANIM EŞLEME ─────────────────────────────────────── */}
      {sub === 'kazanim' && (
        <OutcomesPanel
          exam={exam}
          sections={sections}
          rows={rows}
          subjects={subjects}
          primaryAnswerKeyId={primaryKey?.id ?? null}
          sectionFilter={sectionFilter}
          onlyMissing={onlyMissing}
          saving={saving}
          onPickOutcome={handlePickOutcome}
          onBulkPickOutcome={handleBulkPickOutcome}
          onAcceptSuggestions={handleAcceptSuggestions}
          onRepairLinks={handleRepairLinks}
          onRefresh={fetchAll}
          onShowToast={showToast}
        />
      )}

      {/* ── GÖRÜNÜM 3: PDF ÇIKTISI ────────────────────────────────────────── */}
      {sub === 'pdf' && (
        <PdfExportPanel
          exam={exam}
          answerKeys={answerKeys}
          bookletOptions={bookletOptions}
          pdfMeta={pdfMeta}
          filledA={filledA}
          unsaved={unsaved}
          hasB={hasB}
          hasCD={hasCD}
          onError={msg => showToast('err', msg)}
        />
      )}

      {/* Toplu Cevap Yapıştır Modalı */}
      {pasteScope !== null && (bookletTab !== 'B' || bMode === 'keys') && (
        <AnswerPasteModal
          bookletLabel={bookletTab}
          scope={pasteScope}
          sections={sections}
          order={order}
          currentAnswers={activePasteAnswers}
          questionNumbersBySection={questionNumbersBySection}
          onScopeChange={setPasteScope}
          onApply={handleApplyPaste}
          onClose={() => setPasteScope(null)}
          onError={msg => showToast('err', msg)}
        />
      )}

      {/* Her zaman görünür (Fixed) Kaydet Çubuğu */}
      {unsaved && typeof document !== 'undefined' && createPortal(
        <div
          className={`${w.wsTokens} ${a.unsavedBar} mobile-above-nav`}
          role="region"
          aria-live="polite"
          aria-label="Kaydedilmemiş değişiklikler"
        >
          <span className={a.unsavedInfo}>
            <span className={a.unsavedDot} aria-hidden />
            <span>
              Kaydedilmemiş değişiklikler var
              {bEdited && bAudit && !bAudit.ok ? ' · B şık dağılımı uyuşmuyor' : ''}
            </span>
          </span>
          <div className={a.unsavedActions}>
            <button type="button" className={a.unsavedGhostBtn} disabled={saving} onClick={() => void fetchAll()}>
              Geri al
            </button>
            <button
              type="button"
              className={`${w.btnPrimary} ${w.btnSm}`}
              disabled={saving || keyLocked}
              onClick={() => void persistSave()}
            >
              <Save size={13} />
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
