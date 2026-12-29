'use client';

import { useEffect, useMemo, useState } from 'react';
import { Input, Modal, Tooltip, message } from 'antd';
import dayjs from 'dayjs';
import { Check, RotateCcw, Search, X } from 'lucide-react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import {
  createLessonSessionsBatch,
  fetchClassLessonPlans,
  fetchMakeupCandidates,
  setLessonMakeupDismissed,
  type ClassLessonPlan,
  type LessonOpsMeta,
  type LessonSession,
  type MakeupCandidate,
} from '@/lib/academic-api';

type Props = {
  open: boolean;
  termId: number | null;
  defaultKind: 'EXTRA' | 'MAKEUP';
  defaultDate: string;
  sourceSession: LessonSession | null;
  classrooms: { id: number; ad: string }[];
  meta: LessonOpsMeta | null;
  onClose: () => void;
  onDismissChanged?: () => void;
  onSaved: (savedDate: string, count: number, kind: 'EXTRA' | 'MAKEUP') => void;
};

type ScheduleEntry = {
  session_date: string;
  start_time: string;
  end_time: string;
};

const MAX_LESSONS = 8;
const CAND_PAGE_SIZE = 20;

function formatDotDate(iso: string): string {
  const d = dayjs(iso);
  return d.isValid() ? d.format('DD.MM.YYYY') : iso;
}

function formatShortDate(iso: string): string {
  const d = dayjs(iso);
  return d.isValid() ? d.format('DD.MM') : iso;
}

function parseTimeToMins(value: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value || '');
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatMinsToTime(totalMins: number): string {
  const clamped = Math.max(0, Math.min(totalMins, 23 * 60 + 59));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function addMinutes(timeStr: string, delta: number): string {
  const mins = parseTimeToMins(timeStr);
  if (mins == null) return timeStr;
  return formatMinsToTime(mins + delta);
}

function buildConsecutiveEntries(
  baseDate: string,
  baseStart: string,
  count: number,
  lessonMin: number,
  breakMin: number,
  firstEndOverride?: string,
): ScheduleEntry[] {
  const rows: ScheduleEntry[] = [];
  let cursor: number = parseTimeToMins(baseStart) ?? 9 * 60;
  const safeLesson = Math.max(5, Math.min(lessonMin || 40, 240));
  const safeBreak = Math.max(0, Math.min(breakMin || 0, 120));

  for (let i = 0; i < count; i += 1) {
    const startStr = formatMinsToTime(cursor);
    let endMins = cursor + safeLesson;
    if (i === 0 && firstEndOverride) {
      const ov = parseTimeToMins(firstEndOverride);
      if (ov != null && ov > cursor) {
        endMins = ov;
      }
    }
    const endStr = formatMinsToTime(endMins);
    rows.push({ session_date: baseDate, start_time: startStr, end_time: endStr });
    cursor = endMins + safeBreak;
  }
  return rows;
}

function sortCandidatesChrono(list: MakeupCandidate[]): MakeupCandidate[] {
  return [...list].sort(
    (a, b) =>
      a.session_date.localeCompare(b.session_date) ||
      (a.start_time || '').localeCompare(b.start_time || '') ||
      a.id - b.id,
  );
}

function buildMakeupNote(selected: MakeupCandidate[]): string {
  if (selected.length === 0) return '';
  if (selected.length === 1) return `${formatDotDate(selected[0].session_date)} telafisi`;
  const uniqueDates = [...new Set(selected.map((c) => formatShortDate(c.session_date)))];
  if (uniqueDates.length === 1) {
    return `${formatDotDate(selected[0].session_date)} telafisi (${selected.length} ders)`;
  }
  return `${uniqueDates.join(', ')} telafisi (${selected.length} ders)`;
}

function sessionToCandidate(s: LessonSession): MakeupCandidate {
  const isAbsent = s.teacher_attendance === 'ABSENT';
  const isSub = s.teacher_attendance === 'SUBSTITUTE';
  return {
    id: s.id,
    session_date: s.session_date,
    start_time: s.start_time,
    end_time: s.end_time,
    timeslot_id: s.timeslot_id ?? 0,
    ders_id: s.ders?.id ?? 0,
    ders_name: s.ders?.name || '',
    ogretmen_id: s.ogretmen?.id ?? 0,
    ogretmen_name: s.ogretmen?.name || '',
    sinif_id: s.sinif?.id ?? 0,
    sinif_name: s.sinif?.name || '',
    reason_code: isAbsent ? 'absent' : isSub ? 'substitute' : 'holiday',
    reason: isAbsent
      ? 'Gelmedi'
      : isSub
        ? s.substitute_ogretmen?.name
          ? `Yedek (${s.substitute_ogretmen.name})`
          : 'Yedek'
        : 'Tatil',
    notes: s.notes || '',
    makeup_dismissed: Boolean(s.makeup_dismissed),
  };
}

export default function EkTelafiModal({
  open,
  termId,
  defaultKind,
  defaultDate,
  sourceSession,
  classrooms,
  meta,
  onClose,
  onDismissChanged,
  onSaved,
}: Props) {
  const defaultLessonMin =
    meta?.default_lesson_minutes && meta.default_lesson_minutes > 0
      ? meta.default_lesson_minutes
      : 40;
  const defaultBreakMin =
    meta?.default_break_minutes != null && meta.default_break_minutes >= 0
      ? meta.default_break_minutes
      : 10;

  const [kind, setKind] = useState<'EXTRA' | 'MAKEUP'>(defaultKind);
  const [sinifId, setSinifId] = useState('');
  const [dersId, setDersId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [lessonMin, setLessonMin] = useState(defaultLessonMin);
  const [lessonMinText, setLessonMinText] = useState(String(defaultLessonMin));
  const [breakMin, setBreakMin] = useState(defaultBreakMin);
  const [breakMinText, setBreakMinText] = useState(String(defaultBreakMin));
  const [entries, setEntries] = useState<ScheduleEntry[]>([
    { session_date: defaultDate, start_time: '09:00', end_time: '09:40' },
  ]);
  const [manualAdjusted, setManualAdjusted] = useState(false);
  const [note, setNote] = useState('');
  const [showAllLessons, setShowAllLessons] = useState(false);
  const [saving, setSaving] = useState(false);

  // Sınıf ders planları
  const [classPlans, setClassPlans] = useState<ClassLessonPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(false);

  // Telafi adayı çoklu seçim / arama / filtreleme / sayfalama / yoksayılanlar
  const [selectedCandidates, setSelectedCandidates] = useState<MakeupCandidate[]>([]);
  const [candPickerOpen, setCandPickerOpen] = useState(true);
  const [candSearch, setCandSearch] = useState('');
  const [candDebounced, setCandDebounced] = useState('');
  const [candReason, setCandReason] = useState<'' | 'absent' | 'substitute' | 'holiday'>('');
  const [showDismissed, setShowDismissed] = useState(false);
  const [candLimit, setCandLimit] = useState(CAND_PAGE_SIZE);
  const [candReloadTick, setCandReloadTick] = useState(0);
  const [dismissBusyId, setDismissBusyId] = useState<number | null>(null);
  const [candidates, setCandidates] = useState<MakeupCandidate[]>([]);
  const [candCounts, setCandCounts] = useState({
    total: 0,
    absent: 0,
    substitute: 0,
    holiday: 0,
    dismissed: 0,
    hasMore: false,
  });
  const [candidatesLoading, setCandidatesLoading] = useState(false);

  const selectedIdSet = useMemo(
    () => new Set(selectedCandidates.map((c) => c.id)),
    [selectedCandidates],
  );

  // Açılışta başlangıç durumunu doldur
  useEffect(() => {
    if (!open) return;
    const initLessonMin =
      meta?.default_lesson_minutes && meta.default_lesson_minutes > 0
        ? meta.default_lesson_minutes
        : 40;
    const initBreakMin =
      meta?.default_break_minutes != null && meta.default_break_minutes >= 0
        ? meta.default_break_minutes
        : 10;
    const initStart = sourceSession?.start_time || meta?.timeslots?.[0]?.start_time || '09:00';
    const initEnd =
      sourceSession?.end_time && parseTimeToMins(sourceSession.end_time) !== null
        ? sourceSession.end_time
        : addMinutes(initStart, initLessonMin);

    setKind(defaultKind);
    setLessonMin(initLessonMin);
    setLessonMinText(String(initLessonMin));
    setBreakMin(initBreakMin);
    setBreakMinText(String(initBreakMin));
    setEntries([{ session_date: defaultDate, start_time: initStart, end_time: initEnd }]);
    setManualAdjusted(false);
    setSinifId(sourceSession?.sinif?.id ? String(sourceSession.sinif.id) : '');
    setDersId(sourceSession?.ders?.id ? String(sourceSession.ders.id) : '');
    setTeacherId(sourceSession?.ogretmen?.id ? String(sourceSession.ogretmen.id) : '');
    setNote(sourceSession ? `${formatDotDate(sourceSession.session_date)} telafisi` : '');
    setShowAllLessons(false);

    if (sourceSession) {
      setSelectedCandidates([sessionToCandidate(sourceSession)]);
      setCandPickerOpen(true);
    } else {
      setSelectedCandidates([]);
      setCandPickerOpen(true);
    }
    setCandSearch('');
    setCandDebounced('');
    setCandReason('');
    setShowDismissed(false);
    setCandLimit(CAND_PAGE_SIZE);
  }, [
    open,
    defaultKind,
    defaultDate,
    sourceSession,
    meta?.default_lesson_minutes,
    meta?.default_break_minutes,
    meta?.timeslots,
  ]);

  // Arama debounce
  useEffect(() => {
    const t = setTimeout(() => setCandDebounced(candSearch), 220);
    return () => clearTimeout(t);
  }, [candSearch]);

  // Sınıf seçilince o sınıfın ders planlarını çek
  useEffect(() => {
    if (!open || !termId || !sinifId) {
      setClassPlans([]);
      return;
    }
    let cancelled = false;
    setPlansLoading(true);
    fetchClassLessonPlans({ term_id: termId, classroom_id: Number(sinifId), all: true })
      .then((rows) => {
        if (!cancelled) setClassPlans(rows || []);
      })
      .catch(() => {
        if (!cancelled) setClassPlans([]);
      })
      .finally(() => {
        if (!cancelled) setPlansLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, termId, sinifId]);

  // Telafi modunda sınıf seçilince telafisi beklenen dersleri filtreli çek
  useEffect(() => {
    if (!open || !termId || !sinifId || kind !== 'MAKEUP') {
      setCandidates([]);
      setCandCounts({ total: 0, absent: 0, substitute: 0, holiday: 0, dismissed: 0, hasMore: false });
      return;
    }
    let cancelled = false;
    setCandidatesLoading(true);
    fetchMakeupCandidates({
      term_id: termId,
      sinif_id: Number(sinifId),
      q: candDebounced,
      reason: showDismissed ? '' : candReason,
      limit: candLimit,
      only_dismissed: showDismissed,
    })
      .then((res) => {
        if (!cancelled) {
          setCandidates(res.candidates || []);
          setCandCounts({
            total: res.total_count ?? res.count ?? 0,
            absent: res.absent_count ?? 0,
            substitute: res.substitute_count ?? 0,
            holiday: res.holiday_count ?? 0,
            dismissed: res.dismissed_count ?? 0,
            hasMore: Boolean(res.has_more),
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCandidates([]);
          setCandCounts({ total: 0, absent: 0, substitute: 0, holiday: 0, dismissed: 0, hasMore: false });
        }
      })
      .finally(() => {
        if (!cancelled) setCandidatesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, termId, sinifId, kind, candDebounced, candReason, showDismissed, candLimit, candReloadTick]);

  const classOptions = useMemo(
    () =>
      [...classrooms]
        .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'))
        .map((c) => ({ value: String(c.id), label: c.ad })),
    [classrooms],
  );

  // Sınıf dersleri + gerekirse seçili adayların derslerini her zaman listede göster
  const dersOptions = useMemo(() => {
    let base: { value: string; label: string }[];
    if (sinifId && classPlans.length > 0 && !showAllLessons) {
      const seen = new Map<number, string>();
      for (const p of classPlans) {
        if (!seen.has(p.ders)) {
          seen.set(p.ders, p.ders_gorunen_ad || p.ders_ad);
        }
      }
      base = [...seen.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], 'tr'))
        .map(([id, label]) => ({ value: String(id), label }));
    } else {
      base = (meta?.dersler || []).map((d) => ({ value: String(d.id), label: d.ad }));
    }
    if (dersId && !base.some((o) => o.value === dersId)) {
      const fromCand = selectedCandidates.find((c) => String(c.ders_id) === dersId);
      const fallbackLabel =
        fromCand?.ders_name ||
        (sourceSession?.ders && String(sourceSession.ders.id) === dersId && sourceSession.ders.name) ||
        meta?.dersler?.find((d) => String(d.id) === dersId)?.ad ||
        `Ders #${dersId}`;
      base = [{ value: dersId, label: fallbackLabel }, ...base];
    }
    return base;
  }, [sinifId, classPlans, showAllLessons, meta?.dersler, dersId, selectedCandidates, sourceSession]);

  const teacherOptions = useMemo(() => {
    const base = (meta?.teachers || []).map((t) => ({ value: String(t.id), label: t.name }));
    if (teacherId && !base.some((o) => o.value === teacherId)) {
      const fromCand = selectedCandidates.find((c) => String(c.ogretmen_id) === teacherId);
      const fallbackName =
        fromCand?.ogretmen_name ||
        (sourceSession?.ogretmen && String(sourceSession.ogretmen.id) === teacherId && sourceSession.ogretmen.name) ||
        `Öğretmen #${teacherId}`;
      return [{ value: teacherId, label: fallbackName }, ...base];
    }
    return base;
  }, [meta?.teachers, teacherId, selectedCandidates, sourceSession]);

  const lessonCount = entries.length;

  const entryErrors = useMemo(
    () =>
      entries.map((row) => {
        const s = parseTimeToMins(row.start_time);
        const e = parseTimeToMins(row.end_time);
        if (!row.session_date) return 'Tarih seçin';
        if (s == null || e == null) return 'Saat geçersiz';
        if (e <= s) return 'Bitiş başlangıçtan sonra olmalı';
        return '';
      }),
    [entries],
  );

  const hasEntryError = entryErrors.some(Boolean);
  const missingEntryCount =
    kind === 'MAKEUP' && selectedCandidates.length > entries.length
      ? selectedCandidates.length - entries.length
      : 0;
  const allCandTotal = candCounts.absent + candCounts.substitute + candCounts.holiday;
  const showToolbar =
    allCandTotal > 5 ||
    candCounts.substitute > 0 ||
    candCounts.dismissed > 0 ||
    candSearch.trim() !== '' ||
    candReason !== '' ||
    showDismissed;

  const syncCountToSelection = (nextCount: number) => {
    const safe = Math.max(1, Math.min(nextCount, MAX_LESSONS));
    setEntries((prev) => {
      const first =
        prev[0] || {
          session_date: defaultDate,
          start_time: '09:00',
          end_time: addMinutes('09:00', lessonMin),
        };
      if (safe < prev.length) return prev.slice(0, safe);
      if (safe === prev.length) return prev;
      const next = [...prev];
      while (next.length < safe) {
        const last = next[next.length - 1];
        const nextStart = addMinutes(last.end_time, breakMin);
        const nextEnd = addMinutes(nextStart, lessonMin);
        next.push({
          session_date: last.session_date || first.session_date,
          start_time: nextStart,
          end_time: nextEnd,
        });
      }
      return next;
    });
  };

  const handleChangeClass = (nextClassId: string) => {
    setSinifId(nextClassId);
    setSelectedCandidates([]);
    setCandPickerOpen(true);
    setCandSearch('');
    setCandDebounced('');
    setCandReason('');
    setShowDismissed(false);
    setCandLimit(CAND_PAGE_SIZE);
    setDersId('');
    setTeacherId('');
    setShowAllLessons(false);
  };

  const handleToggleCandidate = (cand: MakeupCandidate) => {
    if (showDismissed) return;
    setSelectedCandidates((prev) => {
      const exists = prev.some((c) => c.id === cand.id);
      if (!exists && prev.length >= MAX_LESSONS) {
        message.warning(`Tek seferde en fazla ${MAX_LESSONS} telafi dersi seçilebilir.`);
        return prev;
      }
      const next = exists
        ? prev.filter((c) => c.id !== cand.id)
        : sortCandidatesChrono([...prev, cand]);

      if (!exists && prev.length === 0) {
        setDersId(String(cand.ders_id));
        setTeacherId(String(cand.ogretmen_id));
      }
      setNote(buildMakeupNote(next));
      if (next.length >= 1) {
        syncCountToSelection(next.length);
      }
      return next;
    });
  };

  const handleRemoveSelectedCandidate = (id: number) => {
    setSelectedCandidates((prev) => {
      const next = prev.filter((c) => c.id !== id);
      setNote(buildMakeupNote(next));
      if (next.length >= 1) {
        syncCountToSelection(next.length);
      } else {
        setCandPickerOpen(true);
      }
      return next;
    });
  };

  const handleToggleDismiss = async (
    e: React.MouseEvent,
    cand: MakeupCandidate,
    dismissed: boolean,
  ) => {
    e.stopPropagation();
    setDismissBusyId(cand.id);
    try {
      await setLessonMakeupDismissed(cand.id, dismissed);
      if (dismissed) {
        setSelectedCandidates((prev) => {
          const next = prev.filter((c) => c.id !== cand.id);
          if (next.length !== prev.length) setNote(buildMakeupNote(next));
          return next;
        });
      }
      setCandReloadTick((n) => n + 1);
      onDismissChanged?.();
      message.success(
        dismissed
          ? 'Ders "Telafi gerekmeyecek" olarak işaretlendi.'
          : 'Ders yeniden telafi listesine alındı.',
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'İşlem başarısız.');
    } finally {
      setDismissBusyId(null);
    }
  };

  const handleSelectDers = (nextDersId: string) => {
    setDersId(nextDersId);
    const plan = classPlans.find((p) => String(p.ders) === nextDersId && p.ogretmen);
    if (plan?.ogretmen) {
      setTeacherId(String(plan.ogretmen));
    }
  };

  const applyDurations = (nextLessonMin: number, nextBreakMin: number) => {
    const safeL = Math.max(5, Math.min(nextLessonMin, 240));
    const safeB = Math.max(0, Math.min(nextBreakMin, 120));
    setLessonMin(safeL);
    setBreakMin(safeB);
    setEntries((prev) => {
      const first = prev[0];
      if (!first) return prev;
      return buildConsecutiveEntries(first.session_date, first.start_time, prev.length, safeL, safeB);
    });
    setManualAdjusted(false);
  };

  const handleLessonMinTextChange = (raw: string) => {
    setLessonMinText(raw);
    if (raw.trim() === '') return;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 5 && n <= 240) {
      applyDurations(Math.round(n), breakMin);
    }
  };

  const handleLessonMinBlur = () => {
    const n = Number(lessonMinText);
    const clamped =
      lessonMinText.trim() !== '' && Number.isFinite(n)
        ? Math.max(5, Math.min(Math.round(n), 240))
        : lessonMin;
    setLessonMinText(String(clamped));
    if (clamped !== lessonMin) applyDurations(clamped, breakMin);
  };

  const handleBreakMinTextChange = (raw: string) => {
    setBreakMinText(raw);
    if (raw.trim() === '') return;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0 && n <= 120) {
      applyDurations(lessonMin, Math.round(n));
    }
  };

  const handleBreakMinBlur = () => {
    const n = Number(breakMinText);
    const clamped =
      breakMinText.trim() !== '' && Number.isFinite(n)
        ? Math.max(0, Math.min(Math.round(n), 120))
        : breakMin;
    setBreakMinText(String(clamped));
    if (clamped !== breakMin) applyDurations(lessonMin, clamped);
  };

  const handleRecalcFromFirst = () => {
    setEntries((prev) => {
      const first = prev[0];
      if (!first) return prev;
      return buildConsecutiveEntries(
        first.session_date,
        first.start_time,
        prev.length,
        lessonMin,
        breakMin,
        first.end_time,
      );
    });
    setManualAdjusted(false);
  };

  const updateEntry = (index: number, patch: Partial<ScheduleEntry>) => {
    setEntries((prev) => {
      const cur = prev[index];
      if (!cur) return prev;
      let nextRow: ScheduleEntry = { ...cur, ...patch };
      if (patch.start_time !== undefined && patch.end_time === undefined) {
        nextRow = {
          ...nextRow,
          end_time: addMinutes(patch.start_time, lessonMin),
        };
      }
      if (
        index === 0 &&
        prev.length > 1 &&
        !manualAdjusted &&
        (patch.start_time !== undefined || patch.end_time !== undefined)
      ) {
        return buildConsecutiveEntries(
          nextRow.session_date,
          nextRow.start_time,
          prev.length,
          lessonMin,
          breakMin,
          patch.end_time !== undefined ? nextRow.end_time : undefined,
        );
      }
      if (index === 0 && prev.length > 1 && !manualAdjusted && patch.session_date !== undefined) {
        return prev.map((row, idx) => (idx === 0 ? nextRow : { ...row, session_date: nextRow.session_date }));
      }
      if (index > 0) {
        setManualAdjusted(true);
      }
      return prev.map((row, idx) => (idx === index ? nextRow : row));
    });
  };

  const handleSave = async () => {
    if (!termId) return;
    if (!sinifId || !dersId || !teacherId) {
      message.warning('Sınıf, ders ve öğretmen seçin.');
      return;
    }
    if (hasEntryError) {
      message.warning('Ders tarih ve saatlerini kontrol edin (bitiş başlangıçtan sonra olmalı).');
      return;
    }
    if (missingEntryCount > 0) {
      message.warning(
        `${selectedCandidates.length} telafi edilecek ders seçtiniz; en az ${selectedCandidates.length} ders saati ekleyin.`,
      );
      return;
    }
    setSaving(true);
    try {
      const orderedIds = sortCandidatesChrono(selectedCandidates).map((c) => c.id);
      const res = await createLessonSessionsBatch({
        term_id: termId,
        session_kind: kind,
        entries: entries.map((e) => ({
          session_date: e.session_date,
          start_time: e.start_time,
          end_time: e.end_time,
        })),
        sinif_id: Number(sinifId),
        ders_id: Number(dersId),
        ogretmen_id: Number(teacherId),
        replaces_session_ids: kind === 'MAKEUP' && orderedIds.length > 0 ? orderedIds : undefined,
        notes: note.trim(),
      });
      message.success(
        kind === 'MAKEUP' ? `${res.count} telafi dersi planlandı.` : `${res.count} ek ders eklendi.`,
      );
      onSaved(entries[0].session_date, res.count, kind);
      onClose();
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Ders kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={kind === 'MAKEUP' ? 'Telafi Dersi Planla' : 'Ek Ders Ekle'}
      okText={
        lessonCount > 1
          ? `${lessonCount} ${kind === 'MAKEUP' ? 'Telafi' : 'Ek Ders'} Kaydet`
          : kind === 'MAKEUP'
            ? 'Telafi Kaydet'
            : 'Ek Ders Kaydet'
      }
      okButtonProps={{ loading: saving, disabled: hasEntryError || missingEntryCount > 0 }}
      cancelText="Vazgeç"
      onCancel={onClose}
      onOk={() => void handleSave()}
      width={640}
      centered
      destroyOnHidden
    >
      <div className="oy-modal-body">
        <div className="oy-kind-switch" role="group" aria-label="Ders türü">
          <button
            type="button"
            className={`oy-kind-btn${kind === 'EXTRA' ? ' is-active' : ''}`}
            onClick={() => {
              setKind('EXTRA');
              setSelectedCandidates([]);
              setCandPickerOpen(true);
            }}
          >
            Ek Ders
          </button>
          <button
            type="button"
            className={`oy-kind-btn is-makeup${kind === 'MAKEUP' ? ' is-active' : ''}`}
            onClick={() => setKind('MAKEUP')}
          >
            Telafi Dersi
          </button>
        </div>

        <div className="oy-modal-grid">
          <div className="oy-field oy-modal-full">
            <label>Sınıf *</label>
            <AuraSelect
              ariaLabel="Sınıf seçin"
              value={sinifId}
              options={classOptions}
              onChange={handleChangeClass}
              placeholder="Önce sınıf seçin"
            />
          </div>

          {kind === 'MAKEUP' && sinifId && (
            <div className="oy-field oy-modal-full">
              <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span>
                    Telafi Edilecek Dersler
                    <span className="oy-label-hint"> (birden fazla seçebilirsiniz)</span>
                    {selectedCandidates.length > 0 && (
                      <span className="oy-sel-count"> · {selectedCandidates.length} seçili</span>
                    )}
                  </span>
                {selectedCandidates.length > 0 && (
                  <button
                    type="button"
                    className="oy-inline-link"
                    onClick={() => setCandPickerOpen((o) => !o)}
                  >
                    {candPickerOpen ? 'Listeyi gizle' : '+ Ders ekle / değiştir'}
                  </button>
                )}
              </label>

              {selectedCandidates.length > 0 && (
                <div className="oy-cand-selected-list">
                  {selectedCandidates.map((sc) => (
                    <div key={sc.id} className="oy-cand-selected">
                      <div className="oy-cand-selected-main">
                        <span
                          className={`oy-cand-badge${sc.reason_code === 'holiday' ? ' is-holiday' : sc.reason_code === 'substitute' ? ' is-substitute' : ''}`}
                          title={sc.reason}
                        >
                          {sc.reason}
                        </span>
                        <strong>
                          {formatDotDate(sc.session_date)}
                          {sc.start_time ? ` · ${sc.start_time}` : ''}
                        </strong>
                        <span>
                          {sc.ders_name} · {sc.ogretmen_name}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="oy-cand-clear"
                        aria-label="Seçimi kaldır"
                        onClick={() => handleRemoveSelectedCandidate(sc.id)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {candPickerOpen && (
                <div className="oy-cand-box">
                  {showToolbar && (
                    <div className="oy-cand-toolbar">
                      <div className="oy-cand-search">
                        <Search size={13} />
                        <input
                          type="text"
                          value={candSearch}
                          onChange={(e) => {
                            setCandSearch(e.target.value);
                            setCandLimit(CAND_PAGE_SIZE);
                          }}
                          placeholder="Ders, öğretmen veya tarih ara…"
                          aria-label="Telafi adayı ara"
                        />
                        {candSearch && (
                          <button
                            type="button"
                            aria-label="Aramayı temizle"
                            onClick={() => setCandSearch('')}
                          >
                            <X size={12} />
                          </button>
                        )}
                      </div>
                      <div className="oy-cand-chips">
                        <button
                          type="button"
                          className={`oy-chip${!showDismissed && candReason === '' ? ' is-active' : ''}`}
                          onClick={() => {
                            setShowDismissed(false);
                            setCandReason('');
                          }}
                        >
                          Tümü <span>{allCandTotal}</span>
                        </button>
                        <button
                          type="button"
                          className={`oy-chip${!showDismissed && candReason === 'absent' ? ' is-active' : ''}`}
                          onClick={() => {
                            setShowDismissed(false);
                            setCandReason('absent');
                          }}
                        >
                          Gelmedi <span>{candCounts.absent}</span>
                        </button>
                        {candCounts.substitute > 0 && (
                          <button
                            type="button"
                            className={`oy-chip${!showDismissed && candReason === 'substitute' ? ' is-active' : ''}`}
                            onClick={() => {
                              setShowDismissed(false);
                              setCandReason('substitute');
                            }}
                          >
                            Yedek <span>{candCounts.substitute}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          className={`oy-chip${!showDismissed && candReason === 'holiday' ? ' is-active' : ''}`}
                          onClick={() => {
                            setShowDismissed(false);
                            setCandReason('holiday');
                          }}
                        >
                          Tatil <span>{candCounts.holiday}</span>
                        </button>
                        {(candCounts.dismissed > 0 || showDismissed) && (
                          <button
                            type="button"
                            className={`oy-chip${showDismissed ? ' is-active' : ''}`}
                            onClick={() => {
                              setShowDismissed(true);
                              setCandReason('');
                            }}
                          >
                            Gerekmez <span>{candCounts.dismissed}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {candidatesLoading && candidates.length === 0 ? (
                    <p className="oy-cand-hint">Bekleyen telafi dersleri yükleniyor…</p>
                  ) : candidates.length > 0 ? (
                    <>
                      <div className="oy-cand-list" role="listbox" aria-multiselectable="true" aria-label="Telafi edilecek dersler">
                        {candidates.map((c) => {
                          const isSel = selectedIdSet.has(c.id);
                          const isBusy = dismissBusyId === c.id;
                          return (
                            <div
                              key={c.id}
                              role="option"
                              aria-selected={isSel}
                              className={`oy-cand-item${isSel ? ' is-selected' : ''}${showDismissed ? ' is-dismissed' : ''}`}
                              onClick={() => handleToggleCandidate(c)}
                            >
                              {!showDismissed && (
                                <span className={`oy-cand-check${isSel ? ' is-on' : ''}`} aria-hidden="true">
                                  {isSel && <Check size={11} strokeWidth={3} />}
                                </span>
                              )}
                              <div className="oy-cand-item-left">
                                <strong>
                                  {formatDotDate(c.session_date)}
                                  {c.start_time ? ` · ${c.start_time}` : ''}
                                </strong>
                                <span>
                                  {c.ders_name} · {c.ogretmen_name}
                                  {c.notes ? ` · ${c.notes}` : ''}
                                </span>
                              </div>
                              <div className="oy-cand-item-right">
                                <span
                                  className={`oy-cand-badge${c.reason_code === 'holiday' ? ' is-holiday' : c.reason_code === 'substitute' ? ' is-substitute' : ''}`}
                                  title={c.reason}
                                >
                                  {c.reason}
                                </span>
                                {showDismissed ? (
                                  <button
                                    type="button"
                                    className="oy-cand-action is-restore"
                                    disabled={isBusy}
                                    onClick={(e) => void handleToggleDismiss(e, c, false)}
                                  >
                                    Geri al
                                  </button>
                                ) : (
                                  <Tooltip title="Telafi gerekmeyecek olarak işaretle">
                                    <button
                                      type="button"
                                      className="oy-cand-action"
                                      disabled={isBusy}
                                      onClick={(e) => void handleToggleDismiss(e, c, true)}
                                    >
                                      Gerekmez
                                    </button>
                                  </Tooltip>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      {candCounts.hasMore && (
                        <button
                          type="button"
                          className="oy-cand-more"
                          onClick={() => setCandLimit((prev) => prev + CAND_PAGE_SIZE)}
                        >
                          Daha fazla göster ({candidates.length} / {candCounts.total})
                        </button>
                      )}
                    </>
                  ) : (
                    <p className="oy-cand-hint">
                      {showDismissed
                        ? 'Telafi gerekmez olarak işaretlenmiş ders yok.'
                        : candSearch.trim() || candReason
                          ? 'Aramanıza uyan telafi dersi bulunamadı.'
                          : 'Bu sınıfta bekleyen gelmedi / tatil dersi yok — aşağıdan ders seçerek yine ekleyebilirsiniz.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="oy-field">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span>Ders *</span>
              {sinifId && classPlans.length > 0 && (
                <button
                  type="button"
                  className="oy-inline-link"
                  onClick={() => setShowAllLessons((p) => !p)}
                >
                  {showAllLessons ? 'Sınıf dersleri' : 'Tüm dersler'}
                </button>
              )}
            </label>
            <AuraSelect
              ariaLabel="Ders seçin"
              value={dersId}
              options={dersOptions}
              onChange={handleSelectDers}
              disabled={!sinifId || plansLoading}
              placeholder={!sinifId ? 'Önce sınıf seçin' : plansLoading ? 'Yükleniyor…' : 'Ders seçin'}
            />
          </div>

          <div className="oy-field">
            <label>Öğretmen *</label>
            <AuraSelect
              ariaLabel="Öğretmen seçin"
              value={teacherId}
              options={teacherOptions}
              onChange={setTeacherId}
              placeholder={dersId ? 'Öğretmen seçin' : 'Ders seçince otomatik dolar'}
            />
          </div>

          <div className="oy-field oy-modal-full">
            <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>Ders Sayısı</span>
              <span className="oy-dur-row">
                <label className="oy-dur-pill" title="Ders süresini değiştirmek için tıklayın (5–240 dk)">
                  <span>Ders</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={5}
                    max={240}
                    step={5}
                    value={lessonMinText}
                    aria-label="Varsayılan ders süresi (dakika)"
                    onChange={(e) => handleLessonMinTextChange(e.target.value)}
                    onBlur={handleLessonMinBlur}
                  />
                  <span>dk</span>
                </label>
                {lessonCount > 1 && (
                  <label className="oy-dur-pill" title="Teneffüs süresini değiştirmek için tıklayın (0–120 dk)">
                    <span>Teneffüs</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={120}
                      step={5}
                      value={breakMinText}
                      aria-label="Varsayılan teneffüs süresi (dakika)"
                      onChange={(e) => handleBreakMinTextChange(e.target.value)}
                      onBlur={handleBreakMinBlur}
                    />
                    <span>dk</span>
                  </label>
                )}
              </span>
            </label>
            <div className="oy-count-row">
              <div className="oy-stepper">
                <button
                  type="button"
                  aria-label="Ders sayısını azalt"
                  disabled={lessonCount <= 1}
                  onClick={() => syncCountToSelection(lessonCount - 1)}
                >
                  −
                </button>
                <span>{lessonCount}</span>
                <button
                  type="button"
                  aria-label="Ders sayısını artır"
                  disabled={lessonCount >= MAX_LESSONS}
                  onClick={() => syncCountToSelection(lessonCount + 1)}
                >
                  +
                </button>
              </div>
              <div className="oy-chips">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`oy-chip${lessonCount === n ? ' is-active' : ''}`}
                    onClick={() => syncCountToSelection(n)}
                  >
                    {n} ders
                  </button>
                ))}
              </div>
              {lessonCount > 1 && manualAdjusted && (
                <button
                  type="button"
                  className="oy-inline-link"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}
                  onClick={handleRecalcFromFirst}
                >
                  <RotateCcw size={12} />
                  <span>Saatleri yeniden hesapla</span>
                </button>
              )}
            </div>
            {missingEntryCount > 0 && (
              <span className="oy-entry-error" style={{ marginTop: 4 }}>
                {selectedCandidates.length} telafi dersi seçtiniz; en az {selectedCandidates.length} ders saati ekleyin.
              </span>
            )}
          </div>

          <div className="oy-field oy-modal-full">
            <label>{lessonCount === 1 ? 'Tarih & Saat *' : `Ders Saatleri (${lessonCount} ders) *`}</label>
            <div className={`oy-entry-list${kind === 'MAKEUP' ? ' is-makeup' : ''}`}>
              {entries.map((row, idx) => (
                <div key={idx} className="oy-entry-row-wrap">
                  <div className={`oy-entry-row${lessonCount === 1 ? ' is-single' : ''}`}>
                    {lessonCount > 1 && <span className="oy-entry-idx">{idx + 1}.</span>}
                    <div className="oy-entry-date">
                      <AppDatePicker
                        value={row.session_date}
                        allowClear={false}
                        onChange={(iso) => iso && updateEntry(idx, { session_date: iso })}
                        placeholder="GG.AA.YYYY"
                      />
                    </div>
                    <input
                      type="time"
                      className="oy-time-input"
                      aria-label={`${idx + 1}. ders başlangıç saati`}
                      value={row.start_time}
                      onChange={(e) => updateEntry(idx, { start_time: e.target.value })}
                    />
                    <span className="oy-time-sep" aria-hidden="true">–</span>
                    <input
                      type="time"
                      className="oy-time-input"
                      aria-label={`${idx + 1}. ders bitiş saati`}
                      value={row.end_time}
                      onChange={(e) => updateEntry(idx, { end_time: e.target.value })}
                    />
                  </div>
                  {entryErrors[idx] && <span className="oy-entry-error">{entryErrors[idx]}</span>}
                </div>
              ))}
            </div>
          </div>

          <div className="oy-field oy-modal-full">
            <label>Açıklama</label>
            <Input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={250}
              placeholder="İsteğe bağlı not (ör. deneme kampı, etüt)"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}
