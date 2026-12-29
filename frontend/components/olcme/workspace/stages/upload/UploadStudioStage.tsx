'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  ScanLine,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { mappingTemplateApi, uploadApi } from '../../../api';
import { useOlcmePermissions } from '../../../useOlcmePath';
import type {
  DATParseResultRow,
  DATSessionItem,
  DATUploadResponse,
  ExamDetail,
  FieldMapping,
  MappingTemplate,
  MatchSuggestion,
  SessionAuditReport,
  StudentOpticalSheet,
  StudentSearchResult,
} from '../../../types';
import DatColumnPreview from '../../../../../app/admin/olcme-degerlendirme/[examId]/DatColumnPreview';
import DualDatPanel from '../../../../../app/admin/olcme-degerlendirme/[examId]/DualDatPanel';
import OmrUploadPanel from '../../../../../app/admin/olcme-degerlendirme/[examId]/OmrUploadPanel';
import s from '../../../../../app/admin/olcme-degerlendirme/olcme.module.css';
import { WsSelect } from '../../controls/WsControls';
import MatchStudentModal from './MatchStudentModal';
import OpticalSheetModal from './OpticalSheetModal';
import ResultConfirmModal, { type ConfirmDialogState } from './ResultConfirmModal';
import ResultsTablePanel from './ResultsTablePanel';
import {
  analyzeAnswerFieldSample,
  autoDetectMappings,
  findBestTemplate,
  remapTemplateMappings,
  sampleFieldValue,
  scoreTemplate,
} from './datSmartDetect';
import w from '../../theme.module.css';
import u from './uploadStudio.module.css';

const COLOR_PALETTE = [
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444',
  '#8b5cf6', '#ec4899', '#06b6d4', '#84cc16',
  '#f97316', '#6366f1', '#14b8a6', '#e11d48',
];

const BASE_FIELDS = [
  { field: 'ogrenci_no', label: 'Öğrenci No', color: 0, group: 'genel' as const },
  { field: 'tc_kimlik', label: 'TC Kimlik', color: 1, group: 'genel' as const },
  { field: 'ad_soyad', label: 'Ad Soyad', color: 2, group: 'genel' as const },
  { field: 'kitapcik_turu', label: 'Kitapçık Türü', color: 3, group: 'genel' as const },
  { field: 'cevaplar', label: 'Tüm Cevaplar', color: 4, group: 'genel' as const },
];

type Step = 'upload' | 'mapping' | 'results';
type SourceMode = 'dat' | 'dual' | 'omr';

const STEPS: { key: Step; label: string }[] = [
  { key: 'upload', label: 'Dosya' },
  { key: 'mapping', label: 'Alanlar' },
  { key: 'results', label: 'Sonuçlar' },
];

interface FieldOption {
  field: string;
  label: string;
  color: number;
  group: 'genel' | 'ders';
  width?: number;
  parentLabel?: string;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function UploadStudioStage({
  exam,
  onExamChange,
  onGoToStage,
}: {
  exam: ExamDetail;
  onExamChange?: () => void;
  onGoToStage?: (stage: 'anahtar') => void;
}) {
  const { canWrite } = useOlcmePermissions();
  const locked = !canWrite || exam.is_locked;
  const [sourceMode, setSourceMode] = useState<SourceMode>('dat');
  const [step, setStep] = useState<Step>('upload');
  const [uploading, setUploading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  /* Dosya & alan eşleştirme */
  const [uploadResp, setUploadResp] = useState<DATUploadResponse | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [firstLineHeader, setFirstLineHeader] = useState(false);
  const [studentIdField, setStudentIdField] = useState('ogrenci_no');
  const [mappings, setMappings] = useState<FieldMapping[]>([]);
  const [selStart, setSelStart] = useState<number | null>(null);
  const [selEnd, setSelEnd] = useState<number | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [focusCol, setFocusCol] = useState<{ col: number; nonce: number } | null>(null);

  /* Şablonlar */
  const [templates, setTemplates] = useState<MappingTemplate[]>([]);
  const [showSaveTpl, setShowSaveTpl] = useState(false);
  const [tplName, setTplName] = useState('');
  const [savingTpl, setSavingTpl] = useState(false);

  /* Oturumlar */
  const [sessions, setSessions] = useState<DATSessionItem[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [openingSessionId, setOpeningSessionId] = useState<number | null>(null);
  const [confirmDelSesId, setConfirmDelSesId] = useState<number | null>(null);

  /* Sonuçlar & Denetim */
  const [results, setResults] = useState<DATParseResultRow[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [resultsSessionId, setResultsSessionId] = useState<number | null>(null);
  const [rematching, setRematching] = useState(false);
  const [audit, setAudit] = useState<SessionAuditReport | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [realigning, setRealigning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportingDat, setExportingDat] = useState(false);
  const [sheetAnswerId, setSheetAnswerId] = useState<number | null>(null);

  /* Eşleştirme modalı */
  const [matchRow, setMatchRow] = useState<DATParseResultRow | null>(null);
  const [dialogError, setDialogError] = useState('');
  const [suggestions, setSuggestions] = useState<MatchSuggestion[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<StudentSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [matchingBusy, setMatchingBusy] = useState(false);

  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ctxMenuRef = useRef<HTMLDivElement>(null);
  const searchTimerRef = useRef<number | null>(null);

  const hasAnswerKey = useMemo(
    () => exam.status === 'ANSWER_KEY_READY' || exam.status === 'RESULTS_UPLOADED' || exam.status === 'COMPLETED' || (exam.answer_count ?? 0) > 0,
    [exam.status, exam.answer_count],
  );

  const bookletChoices = useMemo(() => {
    if (exam.booklet_type === 'ABCD') return ['A', 'B', 'C', 'D'];
    if (exam.booklet_type === 'AB') return ['A', 'B'];
    return [];
  }, [exam.booklet_type]);

  const allFieldOptions = useMemo<FieldOption[]>(() => {
    const out: FieldOption[] = [...BASE_FIELDS];
    const allSecs = exam.sections || [];
    const mainSecs = allSecs.filter(sec => !sec.is_sub_section).sort((a, b) => a.order - b.order);
    const subSecs = allSecs.filter(sec => sec.is_sub_section).sort((a, b) => a.order - b.order);
    let colorIdx = BASE_FIELDS.length;
    for (const main of mainSecs) {
      const children = subSecs.filter(sub => sub.parent_section === main.id).sort((a, b) => a.question_start - b.question_start);
      if (children.length > 0) {
        out.push({
          field: `ders_${main.id}`,
          label: `${main.name} (tümü)`,
          color: colorIdx++,
          group: 'ders',
          width: Math.max(1, main.question_end - main.question_start + 1),
          parentLabel: main.name,
        });
        for (const ch of children) {
          out.push({
            field: `ders_${ch.id}`,
            label: ch.name,
            color: colorIdx++,
            group: 'ders',
            width: Math.max(1, ch.question_end - ch.question_start + 1),
            parentLabel: main.name,
          });
        }
      } else {
        out.push({
          field: `ders_${main.id}`,
          label: main.name,
          color: colorIdx++,
          group: 'ders',
          width: Math.max(1, main.question_end - main.question_start + 1),
        });
      }
    }
    return out;
  }, [exam.sections]);

  const fetchSessions = useCallback(async () => {
    setLoadingSessions(true);
    try {
      setSessions(await uploadApi.listSessions(exam.id));
    } catch {
      /* sessiz */
    } finally {
      setLoadingSessions(false);
    }
  }, [exam.id]);

  const fetchAudit = useCallback(async (sessionId: number) => {
    setAuditLoading(true);
    try {
      setAudit(await uploadApi.sessionAudit(exam.id, sessionId));
    } catch {
      setAudit(null);
    } finally {
      setAuditLoading(false);
    }
  }, [exam.id]);

  const fetchTemplates = useCallback(async () => {
    try {
      setTemplates(await mappingTemplateApi.list(exam.exam_type));
    } catch {
      /* sessiz */
    }
  }, [exam.exam_type]);

  useEffect(() => {
    void fetchSessions();
    void fetchTemplates();
  }, [fetchSessions, fetchTemplates]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 6000);
    return () => window.clearTimeout(t);
  }, [notice]);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = (e: MouseEvent) => {
      if (ctxMenuRef.current && !ctxMenuRef.current.contains(e.target as Node)) setCtxMenu(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setCtxMenu(null); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [ctxMenu]);

  /* ── Dosya Yükleme ───────────────────────────────────────────────────── */
  const uploadFile = async (file: File) => {
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const resp = await uploadApi.upload(exam.id, file);
      setUploadResp(resp);
      setLines(resp.preview_lines || []);
      setMappings([]);
      setSelStart(null);
      setSelEnd(null);
      setCtxMenu(null);
      setStep('mapping');
      void fetchSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
    } finally {
      setUploading(false);
    }
  };

  /* ── Sütun Eşleştirme Yardımcıları (selCount off-by-one FIX!) ─────────── */
  const selLo = selStart !== null && selEnd !== null ? Math.min(selStart, selEnd) : null;
  const selHi = selStart !== null && selEnd !== null ? Math.max(selStart, selEnd) : null;
  const selCount = selLo !== null && selHi !== null ? selHi - selLo + 1 : 0;

  const getColorIndex = useCallback((field: string) => {
    const opt = allFieldOptions.find(o => o.field === field);
    return opt ? opt.color % COLOR_PALETTE.length : 0;
  }, [allFieldOptions]);

  const assignField = (field: string) => {
    if (selLo === null || selHi === null) return;
    const opt = allFieldOptions.find(o => o.field === field);
    setMappings(prev => {
      const next = [
        ...prev.filter(m => m.field !== field),
        { field, label: opt?.label ?? field, start: selLo, end: selHi + 1 },
      ];
      const hasTc = next.some(m => m.field === 'tc_kimlik');
      const hasNo = next.some(m => m.field === 'ogrenci_no');
      if (hasTc && !hasNo) setStudentIdField('tc_kimlik');
      else if (hasNo && !hasTc) setStudentIdField('ogrenci_no');
      return next;
    });
    setCtxMenu(null);
    setSelStart(null);
    setSelEnd(null);
  };

  const openAssignMenuAt = (el: HTMLElement) => {
    if (selLo === null || selHi === null) return;
    const rect = el.getBoundingClientRect();
    const pad = 12;
    const menuW = 280;
    const menuH = Math.min(400, window.innerHeight - pad * 2);
    const x = Math.min(window.innerWidth - menuW - pad, Math.max(pad, rect.right - menuW));
    const roomBelow = window.innerHeight - rect.bottom - pad;
    const y = roomBelow >= 240 ? rect.bottom + 6 : Math.max(pad, Math.min(rect.top - menuH - 6, window.innerHeight - menuH - pad));
    setCtxMenu({ x, y });
  };

  const findFieldOption = useCallback((m: FieldMapping) => {
    const exact = allFieldOptions.find(o => o.field === m.field);
    if (exact) return exact;
    const norm = (s: string) => s.trim().replace(/İ/g, 'i').replace(/I/g, 'i').replace(/ı/g, 'i').toLowerCase().replace(/\s+/g, ' ');
    const target = norm(m.label || '');
    return target ? allFieldOptions.find(o => o.group === 'ders' && norm(o.label) === target) : undefined;
  }, [allFieldOptions]);

  const maxLineLen = useMemo(
    () => lines.reduce((mx, ln) => Math.max(mx, ln.length), 0),
    [lines],
  );

  const widthIssues = useMemo(() => {
    return mappings.flatMap(m => {
      const opt = findFieldOption(m);
      if (!opt || opt.group !== 'ders' || !opt.width) return [];
      const got = m.end - m.start;
      return got !== opt.width ? [{ field: m.field, label: opt.label, got, want: opt.width }] : [];
    });
  }, [mappings, findFieldOption]);

  const overlapIssues = useMemo(() => {
    const sorted = [...mappings].sort((a, b) => a.start - b.start);
    const out: { a: string; b: string; fields: string[] }[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const cur = sorted[i];
      if (prev.end > cur.start) {
        out.push({
          a: `${prev.label} [${prev.start}–${prev.end})`,
          b: `${cur.label} [${cur.start}–${cur.end})`,
          fields: [prev.field, cur.field],
        });
      }
    }
    return out;
  }, [mappings]);

  const overlapFieldSet = useMemo(() => {
    const sSet = new Set<string>();
    for (const o of overlapIssues) for (const f of o.fields) sSet.add(f);
    return sSet;
  }, [overlapIssues]);

  const outOfBoundsFields = useMemo(() => {
    if (maxLineLen <= 0) return [];
    return mappings.filter(m => m.end > maxLineLen);
  }, [mappings, maxLineLen]);

  const invalidSampleWarnings = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of mappings) {
      if (m.field !== 'cevaplar' && !m.field.startsWith('ders_')) continue;
      const stats = analyzeAnswerFieldSample(lines, m, firstLineHeader);
      if (stats.totalChars >= 10 && stats.invalidRatio >= 0.08) {
        map.set(m.field, Math.round(stats.invalidRatio * 100));
      }
    }
    return map;
  }, [mappings, lines, firstLineHeader]);

  const bothCevaplarAndDers = useMemo(
    () => mappings.some(m => m.field === 'cevaplar') && mappings.some(m => m.field.startsWith('ders_')),
    [mappings],
  );

  const hasAnswerMapping = mappings.some(m => m.field.startsWith('ders_') || m.field === 'cevaplar');
  const hasIdentityMapping = mappings.some(m => m.field === 'ogrenci_no' || m.field === 'tc_kimlik' || m.field === 'ad_soyad');

  /* ── Şablon İşlemleri ────────────────────────────────────────────────── */
  const applyTemplateNow = (tpl: MappingTemplate) => {
    const { mappings: next, unmappedSections } = remapTemplateMappings(tpl.mappings, allFieldOptions);
    setMappings(next);
    setFirstLineHeader(Boolean(tpl.first_line_is_header));
    const hasTc = next.some(m => m.field === 'tc_kimlik');
    const hasNo = next.some(m => m.field === 'ogrenci_no');
    if (hasTc && !hasNo) setStudentIdField('tc_kimlik');
    else if (hasNo && !hasTc) setStudentIdField('ogrenci_no');
    else if (tpl.student_id_field) setStudentIdField(tpl.student_id_field);
    if (unmappedSections.length) {
      setNotice(`"${tpl.name}" uygulandı (${next.length} alan). Eşleşmeyen bölümler: ${unmappedSections.join(', ')}.`);
    } else {
      setNotice(`"${tpl.name}" şablonu uygulandı (${next.length} alan).`);
    }
  };

  const loadTemplate = (tpl: MappingTemplate) => {
    if (mappings.length > 0) {
      setConfirmState({
        title: 'Mevcut alanlar değiştirilsin mi?',
        message: `Ekrandaki ${mappings.length} alan silinip "${tpl.name}" şablonu (${tpl.mappings.length} alan) uygulanacak.`,
        confirmLabel: 'Şablonu uygula',
        tone: 'warn',
        onConfirm: () => applyTemplateNow(tpl),
      });
      return;
    }
    applyTemplateNow(tpl);
  };

  const saveTemplate = async () => {
    if (!tplName.trim() || !mappings.length) return;
    setSavingTpl(true);
    try {
      await mappingTemplateApi.create({
        name: tplName.trim(),
        exam_type: exam.exam_type,
        mappings,
        first_line_is_header: firstLineHeader,
        student_id_field: studentIdField,
      });
      setTplName('');
      setShowSaveTpl(false);
      await fetchTemplates();
      setNotice('Sütun eşleştirme şablonu kaydedildi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Şablon kaydedilemedi.');
    } finally {
      setSavingTpl(false);
    }
  };

  const deleteTemplate = (tpl: MappingTemplate) => {
    setConfirmState({
      title: 'Şablonu sil',
      message: `"${tpl.name}" sütun şablonu kalıcı olarak silinecek.`,
      confirmLabel: 'Şablonu sil',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await mappingTemplateApi.delete(tpl.id);
          await fetchTemplates();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Şablon silinemedi.');
        }
      },
    });
  };

  /* ── Oku & Skorla ────────────────────────────────────────────────────── */
  const executeParse = async () => {
    if (!uploadResp) return;
    setError('');
    setParsing(true);
    try {
      const resp = await uploadApi.parse(exam.id, uploadResp.session_id, {
        field_mappings: mappings,
        first_line_is_header: firstLineHeader,
        student_id_field: studentIdField,
      });
      void fetchSessions();
      onExamChange?.();
      if (!resp.results || resp.results.length === 0) {
        setError('Dosya okundu ama hiç sonuç satırı çıkmadı. Alan eşleştirmesini kontrol edin.');
        return;
      }
      setResults(resp.results);
      setTotalRows(resp.total_rows);
      const sid = resp.session?.id ?? uploadResp.session_id;
      setResultsSessionId(sid);
      setStep('results');
      void fetchAudit(sid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dosya okunamadı.');
    } finally {
      setParsing(false);
    }
  };

  const handleParse = async () => {
    if (!uploadResp) return;
    if (!hasAnswerMapping) {
      setError('Okumadan önce en az bir ders cevap alanı eşleştirin.');
      return;
    }
    const items = [
      ...widthIssues.map(wItem => `${wItem.label}: ${wItem.got} karakter seçildi (${wItem.want} olmalı)`),
      ...overlapIssues.map(o => `Çakışma: ${o.a} ile ${o.b}`),
      ...outOfBoundsFields.map(m => `${m.label}: bitiş (${m.end}) satır uzunluğunu (${maxLineLen}) aşıyor`),
      bothCevaplarAndDers ? 'Hem "Tüm Cevaplar" hem ders bazlı alan seçili — sistem yalnız "Tüm Cevaplar" bloğunu kullanır' : '',
      ...[...invalidSampleWarnings.entries()].map(([field, pct]) => {
        const lbl = mappings.find(m => m.field === field)?.label ?? field;
        return `${lbl}: örnek satırlarda %${pct} geçersiz karakter (sütun kaymış olabilir)`;
      }),
      !hasIdentityMapping ? 'Kimlik alanı seçilmedi: hiçbir kayıt öğrenciyle eşleşmez' : '',
    ].filter(Boolean);

    if (items.length) {
      setConfirmState({
        title: 'Uyarılarla devam edilsin mi?',
        items,
        confirmLabel: 'Yine de oku',
        tone: 'warn',
        onConfirm: executeParse,
      });
      return;
    }
    await executeParse();
  };

  /* ── Oturumlar ───────────────────────────────────────────────────────── */
  const openSessionResults = async (sessionId: number) => {
    setOpeningSessionId(sessionId);
    setError('');
    try {
      const resp = await uploadApi.sessionResults(exam.id, sessionId);
      if (!resp.results?.length) {
        setError('Bu yüklemede gösterilecek sonuç kaydı yok.');
        return;
      }
      setResults(resp.results);
      setTotalRows(resp.total_rows ?? resp.results.length);
      setResultsSessionId(sessionId);
      setStep('results');
      void fetchAudit(sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sonuçlar yüklenemedi.');
    } finally {
      setOpeningSessionId(null);
    }
  };

  const deleteSession = async (ses: DATSessionItem) => {
    setConfirmDelSesId(null);
    try {
      await uploadApi.deleteSession(exam.id, ses.id);
      void fetchSessions();
      onExamChange?.();
      if (resultsSessionId === ses.id) {
        setResults([]);
        setTotalRows(0);
        setResultsSessionId(null);
        if (step === 'results') setStep('upload');
      }
      setNotice('Yükleme silindi.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yükleme silinemedi.');
    }
  };

  /* ── Eşleştirme & Kitapçık İşlemleri ─────────────────────────────────── */
  const closeMatchModal = () => {
    setMatchRow(null);
    setDialogError('');
    setSuggestions([]);
    setSearchQuery('');
    setSearchResults([]);
  };

  const openMatchModal = async (row: DATParseResultRow) => {
    setMatchRow(row);
    setDialogError('');
    setSuggestions([]);
    setSearchQuery('');
    setSearchResults([]);
    setSuggestionsLoading(true);
    try {
      const res = await uploadApi.suggestStudents(exam.id, row.id);
      setSuggestions(res.suggestions || []);
    } catch {
      /* elle arama çalışır */
    } finally {
      setSuggestionsLoading(false);
    }
  };

  const handleSearchStudents = (q: string) => {
    setSearchQuery(q);
    if (searchTimerRef.current) window.clearTimeout(searchTimerRef.current);
    if (q.trim().length < 2 || !matchRow) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    searchTimerRef.current = window.setTimeout(async () => {
      try {
        setSearchResults(await uploadApi.searchStudents(exam.id, q.trim(), matchRow.id));
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 240);
  };

  const handleMatchStudent = async (answerId: number, studentId: number | null) => {
    setMatchingBusy(true);
    setDialogError('');
    try {
      const updated = await uploadApi.updateStudentMatch(exam.id, answerId, studentId);
      setResults(prev => prev.map(r => (r.id === answerId ? {
        ...r,
        matched_student_id: updated.matched_student_id,
        matched_student_name: updated.matched_student_name,
        match_method: updated.match_method,
        match_score: updated.match_score,
        match_status: updated.matched_student_id ? 'manual' : 'not_found',
      } : r)));
      if (matchRow?.id === answerId) closeMatchModal();
      void fetchSessions();
      if (resultsSessionId) void fetchAudit(resultsSessionId);
      onExamChange?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Eşleştirme yapılamadı.';
      if (matchRow) setDialogError(msg);
      else setError(msg);
    } finally {
      setMatchingBusy(false);
    }
  };

  const handleUnmatch = (row: DATParseResultRow) => {
    setConfirmState({
      title: 'Eşleşmeyi kaldır',
      message: `"${row.matched_student_name}" eşleşmesi kaldırılacak. Öğrencinin optik satırı korunur.`,
      confirmLabel: 'Eşleşmeyi kaldır',
      tone: 'danger',
      onConfirm: () => handleMatchStudent(row.id, null),
    });
  };

  const handleDeleteRow = (row: DATParseResultRow) => {
    const label = row.matched_student_name || row.student_name || row.student_id || 'Bu kayıt';
    setConfirmState({
      title: 'Optik kaydı sil',
      message: `"${label}" optik satırı silinecek.\nKurumdaki öğrenci kaydı silinmez.`,
      confirmLabel: 'Sil',
      tone: 'danger',
      onConfirm: async () => {
        setMatchingBusy(true);
        try {
          await uploadApi.deleteResultRow(exam.id, row.id);
          setResults(prev => prev.filter(r => r.id !== row.id));
          setTotalRows(n => Math.max(0, n - 1));
          if (matchRow?.id === row.id) closeMatchModal();
          void fetchSessions();
          if (resultsSessionId) void fetchAudit(resultsSessionId);
          onExamChange?.();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Kayıt silinemedi.');
        } finally {
          setMatchingBusy(false);
        }
      },
    });
  };

  const handleBookletChange = async (answerId: number, newBooklet: string) => {
    try {
      const updated = await uploadApi.updateStudentBooklet(exam.id, answerId, newBooklet);
      setResults(prev => prev.map(r => (r.id !== answerId ? r : {
        ...r,
        booklet: updated.booklet,
        booklet_auto_detected: updated.booklet_auto_detected,
        total_correct: Number(updated.total_correct),
        total_wrong: Number(updated.total_wrong),
        total_empty: Number(updated.total_empty),
        total_net: Number(updated.total_net),
        section_nets: Object.fromEntries(
          (updated.section_scores || []).map((ss: { section_name: string; net: number }) => [ss.section_name, Number(ss.net)]),
        ),
      })));
      if (resultsSessionId) void fetchAudit(resultsSessionId);
      onExamChange?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Kitapçık değiştirilemedi.');
    }
  };

  const handleSheetSaved = (sheet: StudentOpticalSheet, sectionNets: Record<string, number>) => {
    setResults(prev => prev.map(r => (r.id !== sheet.id ? r : {
      ...r,
      booklet: sheet.booklet,
      booklet_auto_detected: sheet.booklet_auto_detected,
      total_correct: sheet.total_correct,
      total_wrong: sheet.total_wrong,
      total_empty: sheet.total_empty,
      total_net: sheet.total_net,
      section_nets: sectionNets,
    })));
    if (resultsSessionId) void fetchAudit(resultsSessionId);
    onExamChange?.();
    setNotice('Sanal optik değişiklikleri kaydedildi ve yeniden skorlandı.');
  };

  const handleRealign = async () => {
    if (!resultsSessionId) return;
    setRealigning(true);
    setError('');
    try {
      const res = await uploadApi.realignSession(exam.id, resultsSessionId);
      await openSessionResults(resultsSessionId);
      onExamChange?.();
      setNotice(res.updated ? `${res.updated} satır kayıtlı DAT ile yeniden hizalandı.` : 'Tüm satırlar zaten güncel.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yeniden hizalama başarısız.');
    } finally {
      setRealigning(false);
    }
  };

  const handleExportCsv = async (scope: 'all' | 'issues') => {
    if (!resultsSessionId) return;
    setExporting(true);
    setError('');
    try {
      const blob = await uploadApi.exportSessionCsv(exam.id, resultsSessionId, scope);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sinav_${exam.id}_${scope === 'issues' ? 'uyarilar' : 'sonuclar'}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'CSV dışa aktarılamadı.');
    } finally {
      setExporting(false);
    }
  };

  const handleExportDat = async () => {
    if (!resultsSessionId) return;
    setExportingDat(true);
    setError('');
    try {
      const { blob, filename } = await uploadApi.exportCorrectedDat(exam.id, resultsSessionId, 'windows-1254');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(`"${filename}" indirildi (Windows-1254).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Düzeltilmiş DAT indirilemedi.');
    } finally {
      setExportingDat(false);
    }
  };

  const templateScores = useMemo(() => {
    const map = new Map<number, ReturnType<typeof scoreTemplate>>();
    if (step !== 'mapping') return map;
    for (const tpl of templates) {
      map.set(tpl.id, scoreTemplate(lines, tpl, allFieldOptions, firstLineHeader));
    }
    return map;
  }, [step, lines, templates, allFieldOptions, firstLineHeader]);

  const templateSuggestion = useMemo(
    () => (step === 'mapping' && mappings.length === 0 ? findBestTemplate(lines, templates, allFieldOptions, firstLineHeader) : null),
    [step, mappings.length, lines, templates, allFieldOptions, firstLineHeader],
  );

  const runAutoDetectNow = () => {
    const detected = autoDetectMappings(lines, allFieldOptions, firstLineHeader);
    if (!detected.length) {
      setError('Otomatik sütun algılanamadı. Önizlemeden fareyle aralık seçip "Alan ata"ya tıklayın.');
      return;
    }
    setMappings(detected);
    const hasTc = detected.some(m => m.field === 'tc_kimlik');
    const hasNo = detected.some(m => m.field === 'ogrenci_no');
    if (hasTc && !hasNo) setStudentIdField('tc_kimlik');
    else if (hasNo && !hasTc) setStudentIdField('ogrenci_no');
    setError('');
    setNotice(`${detected.length} alan otomatik algılandı — canlı önizleme değerlerini kontrol edin.`);
  };

  const handleAutoDetect = () => {
    if (mappings.length > 0) {
      setConfirmState({
        title: 'Mevcut alanların üzerine yazılsın mı?',
        message: `Ekrandaki ${mappings.length} alan silinip otomatik algılanan sütunlarla değiştirilecek.`,
        confirmLabel: 'Akıllı algıla',
        tone: 'warn',
        onConfirm: runAutoDetectNow,
      });
      return;
    }
    runAutoDetectNow();
  };

  const handleRematch = async () => {
    setRematching(true);
    setError('');
    try {
      const res = await uploadApi.rematchUnmatched(exam.id);
      if (resultsSessionId) await openSessionResults(resultsSessionId);
      void fetchSessions();
      onExamChange?.();
      setNotice(
        res.newly_matched
          ? `${res.newly_matched} kayıt öğrenciyle eşleştirildi.`
          : 'Yeni eşleşme bulunamadı.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yeniden eşleştirme başarısız.');
    } finally {
      setRematching(false);
    }
  };

  const currentStepIdx = STEPS.findIndex(st => st.key === step);
  const doneSessions = sessions.filter(ses => ses.status === 'COMPLETED');
  const dualResult = sessions.some(ses => ses.id === resultsSessionId && ses.is_dual_dat);
  const isLgs = exam.exam_type === 'LGS';

  return (
    <div className={u.wrap}>
      {/* Üst Sekmeler (3. Cevap & Kazanım ile birebir aynı w.subTabs!) */}
      <div className={u.topBar}>
        <div className={`${w.subTabs} ${u.studioSubTabs} ${isLgs ? u.studioSubTabs3 : ''}`} role="tablist" aria-label="Sonuç kaynağı">
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'dat'}
            className={`${w.subTab} ${sourceMode === 'dat' ? w.subTabActive : ''}`}
            onClick={() => { setSourceMode('dat'); setError(''); void fetchSessions(); }}
          >
            <FileSpreadsheet size={14} />
            <span className={u.tabLabelFull}>Optik Dosya (DAT)</span>
            <span className={u.tabLabelShort}>DAT Dosya</span>
          </button>
          {isLgs && (
            <button
              type="button"
              role="tab"
              aria-selected={sourceMode === 'dual'}
              className={`${w.subTab} ${sourceMode === 'dual' ? w.subTabActive : ''}`}
              onClick={() => { setSourceMode('dual'); setError(''); void fetchSessions(); }}
            >
              <Layers size={14} />
              <span className={u.tabLabelFull}>Çift DAT</span>
              <span className={u.tabLabelShort}>Çift DAT</span>
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={sourceMode === 'omr'}
            className={`${w.subTab} ${sourceMode === 'omr' ? w.subTabActive : ''}`}
            onClick={() => { setSourceMode('omr'); setError(''); }}
          >
            <ScanLine size={14} />
            <span className={u.tabLabelFull}>Tarama (OMR)</span>
            <span className={u.tabLabelShort}>OMR Tara</span>
          </button>
        </div>

        {sourceMode === 'dat' && (
          <ol className={u.miniSteps} aria-label="Yükleme adımları">
            {STEPS.map((st, i) => (
              <li key={st.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {i > 0 && <span className={u.mStepSep} aria-hidden />}
                <span className={`${u.mStep} ${i === currentStepIdx ? u.mStepActive : i < currentStepIdx ? u.mStepDone : ''}`}>
                  <span className={u.mStepNum}>{i < currentStepIdx ? '✓' : i + 1}</span>
                  <span>{st.label}</span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Alt Kaynak: Çift DAT veya OMR */}
      {sourceMode === 'dual' ? (
        <DualDatPanel
          examId={exam.id}
          sessions={sessions}
          isLocked={exam.is_locked}
          onSaved={sessionId => {
            void fetchSessions();
            if (sessionId) {
              setSourceMode('dat');
              void openSessionResults(sessionId);
              onExamChange?.();
            }
          }}
        />
      ) : sourceMode === 'omr' ? (
        <OmrUploadPanel examId={exam.id} isLocked={exam.is_locked} onConfirmed={() => { void fetchSessions(); onExamChange?.(); }} />
      ) : (
        <>
          {error && (
            <div className={u.bannerErr} role="alert">
              <span className={u.bannerLeft}><AlertTriangle size={15} style={{ flexShrink: 0 }} /><span>{error}</span></span>
              <button type="button" className={u.bannerClose} onClick={() => setError('')} aria-label="Kapat"><X size={15} /></button>
            </div>
          )}
          {notice && (
            <div className={u.bannerOk} role="status">
              <span className={u.bannerLeft}><CheckCircle2 size={15} style={{ flexShrink: 0 }} /><span>{notice}</span></span>
              <button type="button" className={u.bannerClose} onClick={() => setNotice('')} aria-label="Kapat"><X size={15} /></button>
            </div>
          )}

          {/* ── ADIM 1: DOSYA ─────────────────────────────────────────────── */}
          {step === 'upload' && (
            <>
              {!hasAnswerKey && (
                <div className={u.bannerWarn}>
                  <span className={u.bannerLeft}>
                    <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                    <span>Bu sınavda henüz cevap anahtarı yok. Dosyayı hazırlayabilirsiniz ancak okuma için önce <strong>3. Cevap &amp; Kazanım</strong> aşamasından anahtarı kaydedin.</span>
                  </span>
                  {onGoToStage && (
                    <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} onClick={() => onGoToStage('anahtar')}>
                      Cevap Anahtarına Git
                      <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept=".dat,.txt,.csv"
                hidden
                onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) void uploadFile(f);
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                className={`${u.dropzone} ${dragOver ? u.dropzoneActive : ''}`}
                disabled={uploading || locked}
                title={exam.is_locked ? 'Sınav kilitli — dosya yüklenemez.' : !canWrite ? 'Salt okunur yetki — dosya yüklenemez.' : undefined}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => {
                  e.preventDefault();
                  setDragOver(false);
                  const f = e.dataTransfer.files?.[0];
                  if (f) void uploadFile(f);
                }}
              >
                <span className={u.dropIconTile}>
                  {uploading ? <Loader2 size={22} className="animate-spin" /> : <Upload size={22} />}
                </span>
                <span className={u.dropTitle}>
                  {uploading ? 'Dosya yükleniyor…' : 'Optik dosyayı sürükleyin veya seçin'}
                </span>
                <span className={u.dropSub}>Okuma ve eşleştirme öncesinde sütunları canlı önizleyebilirsiniz</span>
                <span className={u.fmtPills}>
                  <span className={u.fmtPill}>.DAT</span>
                  <span className={u.fmtPill}>.TXT</span>
                  <span className={u.fmtPill}>.CSV</span>
                </span>
              </button>

              <section className={u.card}>
                <header className={u.cardHead}>
                  <h3 className={u.cardTitle}>Önceki Yüklemeler</h3>
                  <span className={u.cardMeta}>
                    {loadingSessions && sessions.length === 0
                      ? 'Yükleniyor…'
                      : doneSessions.length > 0
                        ? `${doneSessions.length} dosya · ${doneSessions.reduce((n, x) => n + x.total_rows, 0)} kayıt`
                        : 'Henüz dosya yok'}
                  </span>
                </header>

                {loadingSessions && sessions.length === 0 ? (
                  <div className={u.emptySessions}>
                    <Loader2 size={18} className="animate-spin" style={{ color: 'var(--ws-primary)' }} />
                    <span>Yüklemeler getiriliyor…</span>
                  </div>
                ) : sessions.length === 0 ? (
                  <div className={u.emptySessions}>
                    <FileText size={24} style={{ opacity: 0.45 }} />
                    <span>Bu sınava henüz optik sonuç dosyası yüklenmedi.</span>
                  </div>
                ) : (
                  <div className={u.sessionList}>
                    {sessions.map(ses => {
                      const pct = ses.total_rows ? Math.round((ses.matched_count / ses.total_rows) * 100) : 0;
                      const isDone = ses.status === 'COMPLETED';
                      const isDel = confirmDelSesId === ses.id;
                      return (
                        <div key={ses.id} className={u.sessionRow}>
                          <button
                            type="button"
                            className={u.sessionMainBtn}
                            disabled={openingSessionId === ses.id}
                            onClick={() => {
                              if (isDone) void openSessionResults(ses.id);
                              else if (ses.is_dual_dat) setSourceMode('dual');
                            }}
                          >
                            <span className={u.sessionIconTile}>
                              {openingSessionId === ses.id ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
                            </span>
                            <div className={u.sessionInfo}>
                              <span className={u.sessionName}>{ses.original_filename}</span>
                              <span className={u.sessionSub}>
                                <span>{fmtDate(ses.created_at)}</span>
                                {ses.is_dual_dat && <span className={u.pillOk}>Çift DAT</span>}
                                {ses.source_type === 'OMR' && <span className={u.pillOk}>OMR</span>}
                                {!isDone && <span className={u.pillWarn}>{ses.status_display}</span>}
                                {isDone && ses.unmatched_count > 0 && (
                                  <span className={u.pillWarn}>{ses.unmatched_count} eşleşmeyen</span>
                                )}
                              </span>
                            </div>
                          </button>

                          <div className={u.sessionRight}>
                            {isDone && (
                              <>
                                <div className={u.sessionBar} aria-hidden>
                                  <div
                                    className={`${u.sessionBarFill} ${ses.unmatched_count > 0 ? u.sessionBarWarn : u.sessionBarGood}`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className={u.cardMeta}>{ses.matched_count}/{ses.total_rows}</span>
                                <button
                                  type="button"
                                  className={`${w.btnPrimary} ${w.btnSm}`}
                                  disabled={openingSessionId === ses.id}
                                  onClick={() => void openSessionResults(ses.id)}
                                >
                                  Aç
                                </button>
                              </>
                            )}
                            {isDel ? (
                              <div className={w.confirmBar}>
                                <button type="button" className={w.confirmYes} onClick={() => void deleteSession(ses)}>Sil</button>
                                <button type="button" className={w.confirmNo} onClick={() => setConfirmDelSesId(null)}>İptal</button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className={w.btnGhostIcon}
                                disabled={locked}
                                aria-label="Yüklemeyi sil"
                                onClick={() => setConfirmDelSesId(ses.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}

          {/* ── ADIM 2: ALANLAR (Tek Ortak DatColumnPreview!) ────────────── */}
          {step === 'mapping' && uploadResp && (
            <>
              <div className={u.mapTopBar}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                  <span className={u.sessionIconTile}><FileSpreadsheet size={16} /></span>
                  <div style={{ minWidth: 0 }}>
                    <div className={u.sessionName}>{uploadResp.filename}</div>
                    <div className={u.cardMeta}>{uploadResp.total_lines} satır · Sütunları fareyle seçip sağ tıklayın</div>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
                  <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={handleAutoDetect} title="TC, kitapçık ve cevap bloğunu otomatik öner">
                    <Sparkles size={13} />
                    Akıllı algıla
                  </button>
                  <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setStep('upload')}>
                    Başka dosya
                  </button>
                  <button
                    type="button"
                    className={`${w.btnPrimary} ${w.btnSm}`}
                    disabled={parsing || !hasAnswerKey}
                    title={hasAnswerKey ? undefined : 'Önce cevap anahtarını kaydedin'}
                    onClick={() => void handleParse()}
                  >
                    {parsing ? <Loader2 size={13} className="animate-spin" /> : null}
                    {parsing ? 'Okunuyor…' : 'Oku ve skorla'}
                  </button>
                </div>
              </div>

              {!hasAnswerKey && (
                <div className={u.bannerWarn}>
                  <span className={u.bannerLeft}>
                    <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                    <span>Bu sınavda henüz cevap anahtarı yok. Alanları hazırlayabilirsiniz; ancak <strong>Oku ve skorla</strong> için önce cevap anahtarını kaydedin.</span>
                  </span>
                  {onGoToStage && (
                    <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} onClick={() => onGoToStage('anahtar')}>
                      Cevap Anahtarına Git
                      <ArrowRight size={13} />
                    </button>
                  )}
                </div>
              )}

              {templateSuggestion && (
                <div
                  className={`${u.banner} ${templateSuggestion.widthMismatches.length ? u.bannerWarn : u.bannerInfo}`}
                  style={{ justifyContent: 'space-between', alignItems: 'center' }}
                >
                  <span className={u.bannerText}>
                    <Sparkles size={14} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 6 }} />
                    <strong>{templateSuggestion.template.name}</strong> şablonu %{templateSuggestion.score} uyumlu görünüyor
                    {templateSuggestion.reasons.length ? ` (${templateSuggestion.reasons.join(' · ')})` : ''}.
                    {templateSuggestion.widthMismatches.length > 0 && (
                      <> <strong>Soru sayısı farkı:</strong> {templateSuggestion.widthMismatches.join(', ')}.</>
                    )}
                  </span>
                  <button
                    type="button"
                    className={`${w.btnPrimary} ${w.btnSm}`}
                    onClick={() => loadTemplate(templateSuggestion.template)}
                  >
                    Şablonu uygula
                  </button>
                </div>
              )}

              {(bothCevaplarAndDers || overlapIssues.length > 0 || outOfBoundsFields.length > 0) && (
                <div className={u.bannerWarn}>
                  <span className={u.bannerLeft}>
                    <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                    <span>
                      {overlapIssues.length > 0 && <><strong>{overlapIssues.length} çakışan sütun</strong> tespit edildi ({overlapIssues[0].a} ↔ {overlapIssues[0].b}). </>}
                      {outOfBoundsFields.length > 0 && <><strong>{outOfBoundsFields.length} alan</strong> satır sonunu ({maxLineLen}) aşıyor. </>}
                      {bothCevaplarAndDers && <><strong>Tüm Cevaplar</strong> ile ders bazlı alanlar birlikte seçili; sistem yalnız Tüm Cevaplar bloğunu kullanır.</>}
                    </span>
                  </span>
                </div>
              )}

              <div className={u.mapGrid}>
                <aside className={u.mapSide}>
                  <section className={u.card}>
                    <div className={u.tplWrapTop}>
                      <span className={w.label}>Kayıtlı Şablonlar</span>
                      <div className={u.tplChips}>
                        {templates.length === 0 && <span className={u.cardMeta}>Şablon yok.</span>}
                        {templates.map(tpl => {
                          const sc = templateScores.get(tpl.id);
                          const hasMismatch = Boolean(sc?.widthMismatches.length);
                          const isExact = Boolean(sc && sc.sectionTotal > 0 && sc.sectionMatched === sc.sectionTotal && !hasMismatch);
                          const tip = sc
                            ? hasMismatch
                              ? `Uyumsuz bölümler: ${sc.widthMismatches.join(', ')}`
                              : isExact
                                ? `%${sc.score} uyum · ${sc.sectionMatched}/${sc.sectionTotal} bölüm birebir uyumlu`
                                : `%${sc.score} uyum`
                            : 'Bu dosya uzunluğuyla uyumlu değil';
                          return (
                            <span key={tpl.id} className={`${u.tplChip} ${hasMismatch ? u.tplChipWarn : isExact ? u.tplChipOk : ''}`} title={tip}>
                              <button type="button" className={u.tplChipBtn} onClick={() => loadTemplate(tpl)}>
                                {(isExact || hasMismatch) && <span className={isExact ? u.tplDotOk : u.tplDotWarn} />}
                                {tpl.name}
                              </button>
                              <button
                                type="button"
                                className={u.tplChipX}
                                onClick={() => deleteTemplate(tpl)}
                                aria-label={`${tpl.name} şablonunu sil`}
                                title="Şablonu sil"
                              >
                                <X size={11} />
                              </button>
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    <header className={u.cardHead}>
                      <h3 className={u.cardTitle}>Eşleştirilen Alanlar</h3>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <span className={u.cardMeta}>{mappings.length} alan</span>
                        {mappings.length > 0 && (
                          <button
                            type="button"
                            className={u.clearAllLink}
                            onClick={() => setMappings([])}
                          >
                            Temizle
                          </button>
                        )}
                      </div>
                    </header>

                    <div className={u.fieldList}>
                      {mappings.length === 0 ? (
                        <span className={u.cardMeta}>Önizlemeden aralık seçip &ldquo;Alan ata&rdquo;ya veya &ldquo;Akıllı algıla&rdquo;ya tıklayın.</span>
                      ) : (
                        mappings.map(m => {
                          const opt = findFieldOption(m);
                          const got = m.end - m.start;
                          const badWidth = Boolean(opt?.width && got !== opt.width);
                          const isOverlap = overlapFieldSet.has(m.field);
                          const isOob = maxLineLen > 0 && m.end > maxLineLen;
                          const badPct = invalidSampleWarnings.get(m.field);
                          const hasWarn = badWidth || isOverlap || isOob || Boolean(badPct);
                          const preview = sampleFieldValue(lines, m, firstLineHeader);
                          return (
                            <div
                              key={m.field}
                              className={`${u.fieldRow} ${hasWarn ? u.fieldRowWarn : ''} ${u.fieldRowClick}`}
                              onClick={() => setFocusCol({ col: m.start, nonce: Date.now() })}
                              title="Önizlemede bu sütuna git"
                            >
                              <span className={u.fieldDot} style={{ background: COLOR_PALETTE[getColorIndex(m.field)] }} />
                              <div className={u.fieldLabelWrap}>
                                <span className={u.fieldName}>{opt?.label ?? m.label}</span>
                                <span className={u.fieldRange}>
                                  [{m.start}–{m.end}) · {got} kr{badWidth ? ` (beklenen ${opt!.width})` : ''}
                                </span>
                                {(isOverlap || isOob || badPct) && (
                                  <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 2 }}>
                                    {isOverlap && <span className={u.pillBad}>Çakışıyor</span>}
                                    {isOob && <span className={u.pillBad}>Satır dışı</span>}
                                    {badPct && <span className={u.pillWarn}>%{badPct} geçersiz kr</span>}
                                  </span>
                                )}
                                {preview && <span className={u.fieldSample}>{preview}</span>}
                              </div>
                              <button
                                type="button"
                                className={u.tplChipX}
                                aria-label={`${m.label} alanını kaldır`}
                                onClick={e => {
                                  e.stopPropagation();
                                  setMappings(prev => prev.filter(x => x.field !== m.field));
                                }}
                              >
                                <X size={13} />
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>

                    <div className={u.mapOpts}>
                      <label className={u.checkRow}>
                        <input type="checkbox" checked={firstLineHeader} onChange={e => setFirstLineHeader(e.target.checked)} />
                        <span>İlk satır başlık</span>
                      </label>
                      <div className={w.field}>
                        <span className={w.label}>Kimlik sütunu</span>
                        <WsSelect
                          ariaLabel="Kimlik sütunu"
                          value={studentIdField}
                          options={[
                            { value: 'ogrenci_no', label: 'Öğrenci no' },
                            { value: 'tc_kimlik', label: 'TC kimlik' },
                          ]}
                          onChange={setStudentIdField}
                        />
                      </div>
                      {showSaveTpl ? (
                        <div style={{ display: 'flex', gap: 5 }}>
                          <input
                            className={w.input}
                            style={{ minHeight: 32, fontSize: 12 }}
                            placeholder="Şablon adı…"
                            value={tplName}
                            onChange={e => setTplName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') void saveTemplate(); if (e.key === 'Escape') setShowSaveTpl(false); }}
                            autoFocus
                          />
                          <button type="button" className={`${w.btnPrimary} ${w.btnSm}`} disabled={savingTpl || !tplName.trim()} onClick={() => void saveTemplate()}>
                            Kaydet
                          </button>
                        </div>
                      ) : mappings.length > 0 && (
                        <button type="button" className={`${w.btn} ${w.btnSm}`} onClick={() => setShowSaveTpl(true)}>
                          Şablon olarak kaydet
                        </button>
                      )}
                    </div>
                  </section>
                </aside>

                <section className={u.card}>
                  <header className={u.cardHead}>
                    <h3 className={u.cardTitle}>Dosya Önizlemesi</h3>
                    <div className={u.rangeInputs}>
                      <label className={u.rangeField}>
                        <span>Başlangıç</span>
                        <input
                          type="number"
                          min={0}
                          value={selLo ?? ''}
                          onChange={e => {
                            const v = e.target.value === '' ? null : Math.max(0, Number(e.target.value));
                            setSelStart(v);
                            if (selEnd === null && v !== null) setSelEnd(v);
                          }}
                        />
                      </label>
                      <label className={u.rangeField}>
                        <span>Bitiş</span>
                        <input
                          type="number"
                          min={1}
                          value={selHi !== null ? selHi + 1 : ''}
                          onChange={e => {
                            if (e.target.value === '') { setSelEnd(null); return; }
                            const num = Math.max(1, Number(e.target.value));
                            setSelEnd(num - 1);
                            if (selStart === null) setSelStart(0);
                          }}
                        />
                      </label>
                      {selLo !== null && selHi !== null && (
                        <>
                          <span className={u.selBadge}>{selCount} kr</span>
                          <button
                            type="button"
                            className={`${w.btnPrimary} ${w.btnSm}`}
                            style={{ minHeight: 28, padding: '0 10px', fontSize: 11.5 }}
                            onClick={e => openAssignMenuAt(e.currentTarget)}
                          >
                            Alan ata
                          </button>
                          <button
                            type="button"
                            className={u.tplChipX}
                            onClick={() => { setSelStart(null); setSelEnd(null); setCtxMenu(null); }}
                            aria-label="Seçimi temizle"
                            title="Seçimi temizle"
                          >
                            <X size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </header>
                  <div style={{ padding: 10 }}>
                    <DatColumnPreview
                      lines={lines}
                      mappings={mappings}
                      getColorIndex={getColorIndex}
                      selStart={selStart}
                      selEnd={selEnd}
                      focusCol={focusCol}
                      maxHeight={560}
                      onRange={(start, end) => {
                        setCtxMenu(null);
                        setSelStart(start);
                        setSelEnd(end);
                        setError('');
                      }}
                      onContextMenu={e => {
                        if (selLo === null || selHi === null) return;
                        const pad = 12;
                        const menuW = 280;
                        const menuH = Math.min(400, window.innerHeight - pad * 2);
                        const x = Math.min(window.innerWidth - menuW - pad, Math.max(pad, e.clientX));
                        const y = Math.min(window.innerHeight - menuH - pad, Math.max(pad, e.clientY));
                        setCtxMenu({ x, y });
                      }}
                    />
                  </div>
                </section>
              </div>
            </>
          )}

          {/* ── ADIM 3: SONUÇLAR ──────────────────────────────────────────── */}
          {step === 'results' && (
            <ResultsTablePanel
              exam={exam}
              results={results}
              totalRows={totalRows}
              bookletChoices={bookletChoices}
              dualResult={dualResult}
              canBackToMapping={Boolean(uploadResp && uploadResp.session_id === resultsSessionId)}
              rematching={rematching}
              matchingBusy={matchingBusy}
              audit={audit}
              auditLoading={auditLoading}
              realigning={realigning}
              exporting={exporting}
              exportingDat={exportingDat}
              onRematch={() => void handleRematch()}
              onRealign={() => void handleRealign()}
              onExportCsv={scope => void handleExportCsv(scope)}
              onExportDat={() => void handleExportDat()}
              onBackToMapping={() => setStep('mapping')}
              onBackToSessions={() => { setStep('upload'); void fetchSessions(); }}
              onOpenMatch={r => void openMatchModal(r)}
              onOpenSheet={r => setSheetAnswerId(r.id)}
              onUnmatch={handleUnmatch}
              onDeleteRow={handleDeleteRow}
              onBookletChange={(id, b) => void handleBookletChange(id, b)}
            />
          )}
        </>
      )}

      {/* Sanal Optik Form & Satır İçi Düzeltme Modalı */}
      <OpticalSheetModal
        examId={exam.id}
        answerId={sheetAnswerId}
        bookletChoices={bookletChoices}
        suspect={sheetAnswerId ? audit?.booklet_suspects?.find(x => x.answer_id === sheetAnswerId) ?? null : null}
        onClose={() => setSheetAnswerId(null)}
        onSaved={handleSheetSaved}
      />

      {/* Eşleştirme Modalı */}
      {matchRow && (
        <MatchStudentModal
          row={matchRow}
          suggestions={suggestions}
          suggestionsLoading={suggestionsLoading}
          searchQuery={searchQuery}
          searchResults={searchResults}
          searching={searching}
          busy={matchingBusy}
          error={dialogError}
          onSearchChange={handleSearchStudents}
          onMatch={studentId => void handleMatchStudent(matchRow.id, studentId)}
          onUnmatch={() => handleUnmatch(matchRow)}
          onClose={closeMatchModal}
        />
      )}

      {/* Sağ Tık Alan Atama Menüsü */}
      {ctxMenu && selLo !== null && selHi !== null && (
        <div
          ref={ctxMenuRef}
          className={s.ctxMenu}
          style={{
            left: ctxMenu.x,
            top: ctxMenu.y,
            width: 280,
            maxHeight: 'min(400px, calc(100vh - 24px))',
            overflowY: 'auto',
          }}
        >
          <div className={s.ctxMenuTitle}>Alan seçin [{selLo}–{selHi + 1}) · {selCount} karakter</div>
          {allFieldOptions.map((opt, i) => {
            const already = mappings.find(m => m.field === opt.field);
            const showGroup = opt.group === 'ders' && (i === BASE_FIELDS.length || (opt.parentLabel && opt.parentLabel !== allFieldOptions[i - 1]?.parentLabel));
            const exactWidth = !already && opt.group === 'ders' && opt.width === selCount;
            const parentMapped = Boolean(
              opt.parentLabel
              && !opt.label.endsWith('(tümü)')
              && mappings.some(m => m.label === `${opt.parentLabel} (tümü)`),
            );
            return (
              <span key={opt.field}>
                {i === 0 && <div className={s.ctxMenuGroupLabel}>Genel</div>}
                {showGroup && <div className={s.ctxMenuGroupLabel}>{opt.parentLabel ?? 'Ders cevapları'}</div>}
                <button
                  type="button"
                  className={`${s.ctxMenuItem} ${already ? s.ctxMenuItemDisabled : ''}`}
                  style={
                    exactWidth
                      ? { background: 'rgba(16, 185, 129, 0.12)', fontWeight: 700 }
                      : parentMapped && !already
                        ? { opacity: 0.62 }
                        : undefined
                  }
                  disabled={Boolean(already)}
                  onClick={() => !already && assignField(opt.field)}
                >
                  <span className={s.ctxMenuDot} style={{ background: already ? '#cbd5e1' : COLOR_PALETTE[opt.color % COLOR_PALETTE.length] }} />
                  <span style={{ flex: 1 }}>
                    {opt.label}
                    {opt.group === 'ders' && opt.width ? <small style={{ marginLeft: 4, opacity: 0.7 }}>({opt.width} soru)</small> : null}
                  </span>
                  {already && <small style={{ opacity: 0.7 }}>[{already.start}–{already.end})</small>}
                  {exactWidth && <small style={{ color: '#059669', fontWeight: 700 }}>✓ uyumlu</small>}
                  {parentMapped && !already && !exactWidth && <small style={{ opacity: 0.65 }}>üst seçili</small>}
                </button>
              </span>
            );
          })}
        </div>
      )}

      <ResultConfirmModal state={confirmState} busy={matchingBusy || parsing} onClose={() => setConfirmState(null)} />
    </div>
  );
}
