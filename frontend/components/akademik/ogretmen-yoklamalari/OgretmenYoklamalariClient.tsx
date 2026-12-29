'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Alert, Checkbox, Empty, Input, Modal, Spin, Tooltip, message } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/tr';
import {
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Download,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { useKurum } from '@/lib/contexts/KurumContext';
import {
  bulkSetLessonTeacherAttendance,
  fetchClassLessonPlanContext,
  fetchLessonOpsMeta,
  fetchLessonSessions,
  fetchTeacherAttendanceSummary,
  lessonSessionAction,
  materializeLessonSessions,
  setLessonMakeupDismissed,
  setLessonTeacherAttendance,
  type ClassLessonPlanContext,
  type LessonOpsMeta,
  type LessonSession,
  type TeacherAttendanceSummaryResponse,
  type TeacherAttendanceSummaryRow,
} from '@/lib/academic-api';
import { ContextRequired } from '@/components/akademik/ui';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import EkTelafiModal from './EkTelafiModal';
import './ogretmen-yoklamalari.css';

dayjs.locale('tr');

type ViewMode = 'daily' | 'report';
type DailyFilter = 'ALL' | 'ABSENT' | 'SUBSTITUTE' | 'PENDING' | 'PRESENT' | 'EXTRA' | 'MAKEUP';
type RangePreset = 'week' | 'month' | 'prev_month' | 'term';
type SelectOption = { value: string; label: string };

const ABSENT_REASONS = ['Hastalık', 'İzinli', 'Mazeret', 'Kişisel', 'Raporlu'] as const;

function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes || 0));
  if (m === 0) return '0 dk';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} dk`;
  if (rem === 0) return `${h} sa`;
  return `${h} sa ${rem} dk`;
}

function formatDotDate(iso: string): string {
  const d = dayjs(iso);
  return d.isValid() ? d.format('DD.MM.YYYY') : iso;
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const text = String(val ?? '');
  return `"${text.replace(/"/g, '""')}"`;
}

export default function OgretmenYoklamalariClient() {
  const { activeKurum, activeSube, initialized } = useKurum();
  const [mode, setMode] = useState<ViewMode>('daily');

  const [context, setContext] = useState<ClassLessonPlanContext | null>(null);
  const [meta, setMeta] = useState<LessonOpsMeta | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  // Daily state
  const [selectedDate, setSelectedDate] = useState<string>(() => dayjs().format('YYYY-MM-DD'));
  const [dailyTeacherId, setDailyTeacherId] = useState<string>('');
  const [dailyClassId, setDailyClassId] = useState<string>('');
  const [dailyFilter, setDailyFilter] = useState<DailyFilter>('ALL');
  const [sessions, setSessions] = useState<LessonSession[]>([]);
  const [dailyTeacherPool, setDailyTeacherPool] = useState<SelectOption[]>([]);
  const [dailyClassPool, setDailyClassPool] = useState<SelectOption[]>([]);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [materializing, setMaterializing] = useState(false);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);

  // Absent / Substitute modals
  const [absentTarget, setAbsentTarget] = useState<LessonSession | null>(null);
  const [absentNote, setAbsentNote] = useState('');
  const [subTarget, setSubTarget] = useState<LessonSession | null>(null);
  const [subTeacherId, setSubTeacherId] = useState<string>('');
  const [subNote, setSubNote] = useState('');
  const [absentApplyAll, setAbsentApplyAll] = useState(false);
  const [subApplyAll, setSubApplyAll] = useState(false);
  const [confirmDayOpen, setConfirmDayOpen] = useState(false);
  const [bulkConfirmBusy, setBulkConfirmBusy] = useState(false);

  // Extra / Makeup modal
  const [extraOpen, setExtraOpen] = useState(false);
  const [extraKind, setExtraKind] = useState<'EXTRA' | 'MAKEUP'>('EXTRA');
  const [extraSource, setExtraSource] = useState<LessonSession | null>(null);

  // Report state
  const [preset, setPreset] = useState<RangePreset>('month');
  const [dateFrom, setDateFrom] = useState<string>(() => dayjs().startOf('month').format('YYYY-MM-DD'));
  const [dateTo, setDateTo] = useState<string>(() => dayjs().format('YYYY-MM-DD'));
  const [reportTeacherId, setReportTeacherId] = useState<string>('');
  const [onlyAbsent, setOnlyAbsent] = useState(false);
  const [summary, setSummary] = useState<TeacherAttendanceSummaryResponse | null>(null);
  const [reportTeacherPool, setReportTeacherPool] = useState<SelectOption[]>([]);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [expandedTeacherIds, setExpandedTeacherIds] = useState<Set<number>>(new Set());

  const bootSeq = useRef(0);
  const dailySeq = useRef(0);
  const reportSeq = useRef(0);
  const autoMatRef = useRef<Set<string>>(new Set());

  const todayIso = useMemo(() => dayjs().format('YYYY-MM-DD'), []);
  const isFutureDate = selectedDate > todayIso;
  const selectedHolidayName = meta?.holiday_dates?.[selectedDate] || null;

  const boot = useCallback(async () => {
    if (!initialized) return;
    if (!activeKurum || !activeSube) {
      setBooting(false);
      return;
    }
    const seq = ++bootSeq.current;
    setBooting(true);
    setBootError(null);
    try {
      const [ctx, ops] = await Promise.all([
        fetchClassLessonPlanContext(),
        fetchLessonOpsMeta(),
      ]);
      if (seq !== bootSeq.current) return;
      setContext(ctx);
      setMeta(ops);
      const validIds = new Set(ctx.terms.map((t) => t.id));
      setTermId((prev) => (prev && validIds.has(prev) ? prev : ctx.active_term_id ?? ctx.terms[0]?.id ?? null));
    } catch (e) {
      if (seq !== bootSeq.current) return;
      setBootError(e instanceof Error ? e.message : 'Bağlam yüklenemedi.');
    } finally {
      if (seq === bootSeq.current) setBooting(false);
    }
  }, [activeKurum, activeSube, initialized]);

  const subeId = activeSube?.id ?? null;
  const seenSube = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (seenSube.current === undefined) {
      seenSube.current = subeId;
      return;
    }
    if (seenSube.current === subeId) return;
    seenSube.current = subeId;
    autoMatRef.current.clear();
    setTermId(null);
    setSessions([]);
    setSummary(null);
    setDailyTeacherPool([]);
    setDailyClassPool([]);
    setReportTeacherPool([]);
    setDailyTeacherId('');
    setDailyClassId('');
    setReportTeacherId('');
  }, [subeId]);

  useEffect(() => {
    void boot();
  }, [boot]);

  const loadDaily = useCallback(
    async (opts?: { forceMaterialize?: boolean }) => {
      if (!termId || !selectedDate) return;
      const seq = ++dailySeq.current;
      setDailyLoading(true);
      setDailyError(null);
      try {
        const key = `${termId}:${selectedDate}`;
        if (opts?.forceMaterialize) {
          setMaterializing(true);
          try {
            await materializeLessonSessions({ term_id: termId, date: selectedDate });
            autoMatRef.current.add(key);
          } finally {
            setMaterializing(false);
          }
        }
        let rows = await fetchLessonSessions({
          term_id: termId,
          date_from: selectedDate,
          date_to: selectedDate,
          teacher_id: dailyTeacherId ? Number(dailyTeacherId) : undefined,
          classroom_id: dailyClassId ? Number(dailyClassId) : undefined,
        });
        if (
          !opts?.forceMaterialize &&
          !dailyTeacherId &&
          !dailyClassId &&
          rows.filter((s) => s.session_kind !== 'PRIVATE').length === 0 &&
          !autoMatRef.current.has(key)
        ) {
          autoMatRef.current.add(key);
          try {
            await materializeLessonSessions({ term_id: termId, date: selectedDate });
            rows = await fetchLessonSessions({
              term_id: termId,
              date_from: selectedDate,
              date_to: selectedDate,
            });
          } catch {
            // sessiz fallback
          }
        }
        if (seq !== dailySeq.current) return;
        const filtered = rows.filter(
          (s) => s.session_kind !== 'PRIVATE' && s.status !== 'CANCELLED',
        );
        setSessions(filtered);

        if (!dailyTeacherId && !dailyClassId) {
          const tMap = new Map<number, string>();
          const cMap = new Map<number, string>();
          for (const s of filtered) {
            if (s.ogretmen?.id && s.ogretmen.name) tMap.set(s.ogretmen.id, s.ogretmen.name);
            if (s.substitute_ogretmen?.id && s.substitute_ogretmen.name) {
              tMap.set(s.substitute_ogretmen.id, s.substitute_ogretmen.name);
            }
            if (s.sinif?.id && s.sinif.name) cMap.set(s.sinif.id, s.sinif.name);
          }
          setDailyTeacherPool(
            [...tMap.entries()]
              .sort((a, b) => a[1].localeCompare(b[1], 'tr'))
              .map(([id, name]) => ({ value: String(id), label: name })),
          );
          setDailyClassPool(
            [...cMap.entries()]
              .sort((a, b) => a[1].localeCompare(b[1], 'tr'))
              .map(([id, name]) => ({ value: String(id), label: name })),
          );
        }
      } catch (e) {
        if (seq !== dailySeq.current) return;
        setDailyError(e instanceof Error ? e.message : 'Günlük dersler yüklenemedi.');
      } finally {
        if (seq === dailySeq.current) setDailyLoading(false);
      }
    },
    [termId, selectedDate, dailyTeacherId, dailyClassId],
  );

  useEffect(() => {
    if (mode === 'daily' && termId) {
      void loadDaily();
    }
  }, [mode, termId, selectedDate, dailyTeacherId, dailyClassId, loadDaily]);

  const loadReport = useCallback(async () => {
    if (!termId || !dateFrom || !dateTo) return;
    const seq = ++reportSeq.current;
    setReportLoading(true);
    setReportError(null);
    try {
      const res = await fetchTeacherAttendanceSummary({
        term_id: termId,
        date_from: dateFrom,
        date_to: dateTo,
        teacher_id: reportTeacherId ? Number(reportTeacherId) : undefined,
      });
      if (seq !== reportSeq.current) return;
      setSummary(res);
      if (!reportTeacherId) {
        setReportTeacherPool(
          res.teachers
            .map((t) => ({ value: String(t.teacher_id), label: t.teacher_name }))
            .sort((a, b) => a.label.localeCompare(b.label, 'tr')),
        );
      }
    } catch (e) {
      if (seq !== reportSeq.current) return;
      setReportError(e instanceof Error ? e.message : 'Rapor yüklenemedi.');
    } finally {
      if (seq === reportSeq.current) setReportLoading(false);
    }
  }, [termId, dateFrom, dateTo, reportTeacherId]);

  useEffect(() => {
    if (mode === 'report' && termId) {
      void loadReport();
    }
  }, [mode, termId, dateFrom, dateTo, reportTeacherId, loadReport]);

  const applyPreset = (next: RangePreset) => {
    setPreset(next);
    const today = dayjs();
    if (next === 'week') {
      setDateFrom(today.startOf('week').format('YYYY-MM-DD'));
      setDateTo(today.format('YYYY-MM-DD'));
    } else if (next === 'month') {
      setDateFrom(today.startOf('month').format('YYYY-MM-DD'));
      setDateTo(today.format('YYYY-MM-DD'));
    } else if (next === 'prev_month') {
      const pm = today.subtract(1, 'month');
      setDateFrom(pm.startOf('month').format('YYYY-MM-DD'));
      setDateTo(pm.endOf('month').format('YYYY-MM-DD'));
    } else {
      setDateFrom(today.startOf('year').format('YYYY-MM-DD'));
      setDateTo(today.format('YYYY-MM-DD'));
    }
  };

  const applyAttendance = async (
    session: LessonSession,
    status: 'PRESENT' | 'ABSENT' | 'SUBSTITUTE',
    opts?: { substitute_ogretmen_id?: number; notes?: string },
  ) => {
    setBusySessionId(session.id);
    try {
      const updated = await setLessonTeacherAttendance(session.id, {
        status,
        substitute_ogretmen_id: opts?.substitute_ogretmen_id,
        notes: opts?.notes,
      });
      setSessions((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
      if (status === 'ABSENT') message.success('Öğretmen gelmedi olarak işaretlendi.');
      else if (status === 'SUBSTITUTE') message.success('Yedek öğretmen kaydedildi.');
      else message.success('Geldi olarak güncellendi.');
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Yoklama kaydedilemedi.');
    } finally {
      setBusySessionId(null);
    }
  };

  const absentTeacherDaySessions = useMemo(() => {
    if (!absentTarget?.ogretmen?.id) return [];
    return sessions.filter(
      (s) =>
        s.ogretmen?.id === absentTarget.ogretmen!.id &&
        s.session_kind === 'REGULAR' &&
        s.teacher_attendance !== 'ABSENT',
    );
  }, [absentTarget, sessions]);

  const subTeacherDaySessions = useMemo(() => {
    if (!subTarget?.ogretmen?.id) return [];
    return sessions.filter(
      (s) =>
        s.ogretmen?.id === subTarget.ogretmen!.id &&
        s.session_kind === 'REGULAR' &&
        s.teacher_attendance !== 'SUBSTITUTE',
    );
  }, [subTarget, sessions]);

  const pendingRegularSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.session_kind === 'REGULAR' && s.teacher_attendance === 'PENDING',
      ),
    [sessions],
  );

  const handleConfirmDayPresent = () => {
    if (!pendingRegularSessions.length || isFutureDate || selectedHolidayName) return;
    setConfirmDayOpen(true);
  };

  const executeConfirmDayPresent = async () => {
    if (!pendingRegularSessions.length) {
      setConfirmDayOpen(false);
      return;
    }
    setBulkConfirmBusy(true);
    try {
      const res = await bulkSetLessonTeacherAttendance({
        session_ids: pendingRegularSessions.map((s) => s.id),
        status: 'PRESENT',
      });
      const byId = new Map(res.sessions.map((row) => [row.id, row]));
      setSessions((prev) => prev.map((row) => byId.get(row.id) || row));
      message.success(`${res.updated_count} ders "Geldi" olarak onaylandı.`);
      setConfirmDayOpen(false);
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Toplu onay başarısız.');
    } finally {
      setBulkConfirmBusy(false);
    }
  };

  const handleConfirmAbsent = async () => {
    if (!absentTarget) return;
    const targetIds =
      absentApplyAll && absentTeacherDaySessions.length > 1
        ? absentTeacherDaySessions.map((s) => s.id)
        : [absentTarget.id];
    if (targetIds.length > 1) {
      setBusySessionId(absentTarget.id);
      try {
        const res = await bulkSetLessonTeacherAttendance({
          session_ids: targetIds,
          status: 'ABSENT',
          notes: absentNote,
        });
        const byId = new Map(res.sessions.map((row) => [row.id, row]));
        setSessions((prev) => prev.map((row) => byId.get(row.id) || row));
        message.success(
          `${absentTarget.ogretmen?.name || 'Öğretmen'} için ${res.updated_count} ders gelmedi işaretlendi.`,
        );
      } catch (e) {
        message.error(e instanceof Error ? e.message : 'Yoklama kaydedilemedi.');
      } finally {
        setBusySessionId(null);
      }
    } else {
      await applyAttendance(absentTarget, 'ABSENT', { notes: absentNote });
    }
    setAbsentTarget(null);
    setAbsentNote('');
    setAbsentApplyAll(false);
  };

  const handleConfirmSubstitute = async () => {
    if (!subTarget) return;
    if (!subTeacherId) {
      message.warning('Yedek öğretmen seçin.');
      return;
    }
    const targetIds =
      subApplyAll && subTeacherDaySessions.length > 1
        ? subTeacherDaySessions.map((s) => s.id)
        : [subTarget.id];
    if (targetIds.length > 1) {
      setBusySessionId(subTarget.id);
      try {
        const res = await bulkSetLessonTeacherAttendance({
          session_ids: targetIds,
          status: 'SUBSTITUTE',
          substitute_ogretmen_id: Number(subTeacherId),
          notes: subNote,
        });
        const byId = new Map(res.sessions.map((row) => [row.id, row]));
        setSessions((prev) => prev.map((row) => byId.get(row.id) || row));
        message.success(`${res.updated_count} derse yedek öğretmen atandı.`);
      } catch (e) {
        message.error(e instanceof Error ? e.message : 'Yedek öğretmen atanamadı.');
      } finally {
        setBusySessionId(null);
      }
    } else {
      await applyAttendance(subTarget, 'SUBSTITUTE', {
        substitute_ogretmen_id: Number(subTeacherId),
        notes: subNote,
      });
    }
    setSubTarget(null);
    setSubTeacherId('');
    setSubNote('');
    setSubApplyAll(false);
  };

  const openExtraModal = (opts?: { kind?: 'EXTRA' | 'MAKEUP'; source?: LessonSession }) => {
    const src = opts?.source || null;
    setExtraSource(src);
    setExtraKind(opts?.kind || (src ? 'MAKEUP' : 'EXTRA'));
    setExtraOpen(true);
  };

  const handleToggleMakeupDismiss = async (s: LessonSession, dismissed: boolean) => {
    setBusySessionId(s.id);
    try {
      const updated = await setLessonMakeupDismissed(s.id, dismissed);
      setSessions((prev) => prev.map((row) => (row.id === s.id ? updated : row)));
      message.success(
        dismissed
          ? 'Ders telafi kuyruğundan çıkarıldı (Telafi gerekmeyecek).'
          : 'Ders yeniden telafi kuyruğuna eklendi.',
      );
    } catch (e) {
      message.error(e instanceof Error ? e.message : 'Durum güncellenemedi.');
    } finally {
      setBusySessionId(null);
    }
  };

  const handleCancelExtraOrMakeup = (s: LessonSession) => {
    const label = s.session_kind === 'MAKEUP' ? 'telafi dersini' : 'ek dersi';
    Modal.confirm({
      title: `${s.session_kind === 'MAKEUP' ? 'Telafi' : 'Ek'} dersi iptal edilsin mi?`,
      content: `${formatDotDate(s.session_date)} · ${s.start_time || '--:--'}–${s.end_time || '--:--'} · ${s.sinif?.name || ''} · ${s.ders?.name || ''} (${s.ogretmen?.name || ''}) kaydı iptal edilecek.${
        s.session_kind === 'MAKEUP' && s.replaces_session_id
          ? ' Bağlı olduğu eksik ders yeniden telafi listesine döner.'
          : ''
      }`,
      okText: `Evet, ${label} iptal et`,
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      centered: true,
      onOk: async () => {
        setBusySessionId(s.id);
        try {
          await lessonSessionAction(s.id, 'cancel', { cancel_reason: 'Kullanıcı tarafından iptal edildi' });
          message.success(`${s.session_kind === 'MAKEUP' ? 'Telafi dersi' : 'Ek ders'} iptal edildi.`);
          void loadDaily();
        } catch (e) {
          message.error(e instanceof Error ? e.message : 'Ders iptal edilemedi.');
        } finally {
          setBusySessionId(null);
        }
      },
    });
  };

  const dailyCounts = useMemo(() => {
    const counts = {
      total: sessions.length,
      absent: 0,
      sub: 0,
      pending: 0,
      present: 0,
      extra: 0,
      makeup: 0,
      minutes: 0,
      absentMinutes: 0,
    };
    for (const s of sessions) {
      counts.minutes += s.duration_minutes || 0;
      if (s.session_kind === 'EXTRA') counts.extra += 1;
      if (s.session_kind === 'MAKEUP') counts.makeup += 1;
      if (s.teacher_attendance === 'ABSENT') {
        counts.absent += 1;
        counts.absentMinutes += s.duration_minutes || 0;
      } else if (s.teacher_attendance === 'SUBSTITUTE') {
        counts.sub += 1;
      } else if (s.teacher_attendance === 'PRESENT') {
        counts.present += 1;
      } else {
        counts.pending += 1;
      }
    }
    return counts;
  }, [sessions]);

  const visibleSessions = useMemo(() => {
    if (dailyFilter === 'ALL') return sessions;
    if (dailyFilter === 'EXTRA' || dailyFilter === 'MAKEUP') {
      return sessions.filter((s) => s.session_kind === dailyFilter);
    }
    return sessions.filter((s) => s.teacher_attendance === dailyFilter);
  }, [sessions, dailyFilter]);

  const termOptions = useMemo(
    () => (context?.terms || []).map((t) => ({ value: String(t.id), label: t.name })),
    [context?.terms],
  );

  const dailyTeacherOptions = useMemo(
    () => [{ value: '', label: 'Tüm Öğretmenler' }, ...dailyTeacherPool],
    [dailyTeacherPool],
  );

  const reportTeacherOptions = useMemo(
    () => [{ value: '', label: 'Tüm Öğretmenler' }, ...reportTeacherPool],
    [reportTeacherPool],
  );

  const substituteOptions = useMemo(
    () =>
      (meta?.teachers || [])
        .filter((t) => t.id !== subTarget?.ogretmen?.id)
        .map((t) => ({ value: String(t.id), label: t.name })),
    [meta?.teachers, subTarget?.ogretmen?.id],
  );

  const dailyClassOptions = useMemo(
    () => [{ value: '', label: 'Tüm Sınıflar' }, ...dailyClassPool],
    [dailyClassPool],
  );

  const reportRows = useMemo(() => {
    const rows = summary?.teachers || [];
    if (!onlyAbsent) return rows;
    return rows.filter((r) => r.absent_count > 0 || r.substitute_out_count > 0);
  }, [summary?.teachers, onlyAbsent]);

  const toggleExpand = (id: number) => {
    setExpandedTeacherIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleExportCsv = () => {
    if (!reportRows.length) return;
    const header = [
      'Öğretmen',
      'Planlanan Ders',
      'Tatil Ders',
      'Gelmediği Ders',
      'Yedek Çıkılan Ders',
      'Yedek Girdiği Ders',
      'Telafi Dersi',
      'Ek Ders',
      'Net Girilen Ders (Ücretli)',
      'Net Süre (dk)',
    ];
    const lines = [
      header.map(escapeCsvCell).join(';'),
      ...reportRows.map((r: TeacherAttendanceSummaryRow) =>
        [
          r.teacher_name,
          r.planned_count,
          r.holiday_count,
          r.absent_count,
          r.substitute_out_count,
          r.substitute_given_count,
          r.makeup_count,
          r.extra_count,
          r.net_taught_count,
          r.net_taught_minutes,
        ]
          .map(escapeCsvCell)
          .join(';'),
      ),
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ders-takip-telafi-${dateFrom}_${dateTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!initialized || booting) {
    return (
      <div className="oy-page">
        <PageLoadingCard label="Ders takip verileri yükleniyor…" />
      </div>
    );
  }

  if (!activeKurum || !activeSube) {
    return <ContextRequired />;
  }

  const holidayTotal = summary?.totals.holiday_count ?? 0;

  return (
    <div className="oy-page">
      {/* Aura Soft Glass Hero */}
      <header className="oy-hero">
        <div className="oy-hero-left">
          <div className="oy-hero-ico" aria-hidden="true">
            <UserCheck size={22} />
          </div>
          <div>
            <h1 className="oy-hero-title">Ders Takip &amp; Telafi</h1>
            <p className="oy-hero-sub">
              Öğretmen yoklaması, telafi, ek ders ve tatil günü takibi.
            </p>
          </div>
        </div>
        {termOptions.length > 0 && (
          <div className="oy-hero-right">
            <span className="oy-term-label">Dönem</span>
            <div className="oy-term-select">
              <AuraSelect
                ariaLabel="Dönem seçin"
                value={termId ? String(termId) : ''}
                options={termOptions}
                onChange={(v) => setTermId(v ? Number(v) : null)}
                placeholder="Dönem"
              />
            </div>
          </div>
        )}
      </header>

      {bootError && <Alert type="error" showIcon message={bootError} />}

      {/* 2 Odaklı Kapsül Sekme */}
      <div className="oy-mode-bar" role="tablist" aria-label="Görünüm seçimi">
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'daily'}
          className={`oy-mode-tab${mode === 'daily' ? ' is-active' : ''}`}
          onClick={() => setMode('daily')}
        >
          <CalendarDays size={15} />
          <span>Günlük Yoklama</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'report'}
          className={`oy-mode-tab${mode === 'report' ? ' is-active' : ''}`}
          onClick={() => setMode('report')}
        >
          <BarChart3 size={15} />
          <span>Devamsızlık &amp; Ders Raporu</span>
        </button>
      </div>

      {mode === 'daily' ? (
        <>
          {selectedHolidayName && (
            <div className="oy-holiday-banner" role="status">
              <span>
                <strong>Takvim’de tatil:</strong> {selectedHolidayName} — bu günün işlenmemiş dersleri devamsızlık sayılmaz, gerekirse telafi planlayabilirsiniz.
              </span>
              <Link href="/admin/takvim/resmi-tatiller">Takvim ayarlarına git →</Link>
            </div>
          )}

          <div className="oy-kpis">
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-blue"><Clock size={18} /></span>
              <div>
                <strong>{dailyCounts.total} ders</strong>
                <span>Toplam Ders</span>
                <small>{formatDuration(dailyCounts.minutes)}</small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-red"><UserMinus size={18} /></span>
              <div>
                <strong>{dailyCounts.absent} ders</strong>
                <span>Gelmedi</span>
                <small>{dailyCounts.absent > 0 ? `${formatDuration(dailyCounts.absentMinutes)} eksik` : 'Eksik yok'}</small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-amber"><UserPlus size={18} /></span>
              <div>
                <strong>{dailyCounts.sub} ders</strong>
                <span>Yedek Öğretmen</span>
                <small>Yerine girilen</small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-green"><Users size={18} /></span>
              <div>
                <strong>{dailyCounts.present + dailyCounts.pending} ders</strong>
                <span>{selectedHolidayName ? 'Tatil / Planlı' : 'Varsayılan Geldi'}</span>
                <small>{dailyCounts.present} onaylı · {dailyCounts.pending} {selectedHolidayName ? 'tatil' : 'varsayılan'}</small>
              </div>
            </div>
          </div>

          <section className="oy-panel" aria-label="Günlük ders takibi">
            <div className="oy-toolbar">
              <div className="oy-filters oy-filters--daily">
                <div className="oy-field">
                  <label>Tarih</label>
                  <div className="oy-date-nav">
                    <button
                      type="button"
                      className="oy-icon-btn"
                      aria-label="Önceki gün"
                      onClick={() => {
                        setDailyTeacherId('');
                        setDailyClassId('');
                        setSelectedDate(dayjs(selectedDate).subtract(1, 'day').format('YYYY-MM-DD'));
                      }}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <div className="oy-date-picker">
                      <AppDatePicker
                        value={selectedDate}
                        allowClear={false}
                        onChange={(iso) => {
                          if (!iso) return;
                          setDailyTeacherId('');
                          setDailyClassId('');
                          setSelectedDate(iso);
                        }}
                        placeholder="GG.AA.YYYY"
                      />
                    </div>
                    <button
                      type="button"
                      className="oy-icon-btn"
                      aria-label="Sonraki gün"
                      onClick={() => {
                        setDailyTeacherId('');
                        setDailyClassId('');
                        setSelectedDate(dayjs(selectedDate).add(1, 'day').format('YYYY-MM-DD'));
                      }}
                    >
                      <ChevronRight size={16} />
                    </button>
                    {selectedDate !== todayIso && (
                      <button
                        type="button"
                        className="oy-btn"
                        onClick={() => {
                          setDailyTeacherId('');
                          setDailyClassId('');
                          setSelectedDate(todayIso);
                        }}
                      >
                        Bugün
                      </button>
                    )}
                  </div>
                </div>

                <div className="oy-field oy-field--select">
                  <label>Öğretmen</label>
                  <AuraSelect
                    ariaLabel="Öğretmen filtrele"
                    value={dailyTeacherId}
                    options={dailyTeacherOptions}
                    onChange={setDailyTeacherId}
                    placeholder="Tüm Öğretmenler"
                  />
                </div>

                <div className="oy-field oy-field--select">
                  <label>Sınıf</label>
                  <AuraSelect
                    ariaLabel="Sınıf filtrele"
                    value={dailyClassId}
                    options={dailyClassOptions}
                    onChange={setDailyClassId}
                    placeholder="Tüm Sınıflar"
                  />
                </div>
              </div>

              <div className="oy-toolbar-actions">
                <button
                  type="button"
                  className="oy-btn"
                  disabled={dailyLoading || materializing || !termId}
                  onClick={() => void loadDaily({ forceMaterialize: true })}
                >
                  <RefreshCw size={14} />
                  <span>{materializing ? 'Üretiliyor…' : 'Yenile'}</span>
                </button>
                <button
                  type="button"
                  className="oy-btn oy-btn--primary"
                  disabled={!termId}
                  onClick={() => openExtraModal({ kind: 'EXTRA' })}
                >
                  <Plus size={15} />
                  <span>Ek / Telafi Ders</span>
                </button>
              </div>
            </div>

            <div className="oy-chips-bar">
              <div className="oy-chips" role="group" aria-label="Durum filtresi">
                {([
                  ['ALL', 'Tümü', dailyCounts.total, false],
                  ['ABSENT', 'Gelmedi', dailyCounts.absent, true],
                  ['SUBSTITUTE', 'Yedek', dailyCounts.sub, false],
                  ['MAKEUP', 'Telafi', dailyCounts.makeup, false],
                  ['EXTRA', 'Ek Ders', dailyCounts.extra, false],
                  ['PENDING', 'Varsayılan', dailyCounts.pending, false],
                  ['PRESENT', 'Onaylı', dailyCounts.present, false],
                ] as const).map(([key, label, count, danger]) => (
                  <button
                    key={key}
                    type="button"
                    className={`oy-chip${danger ? ' is-danger' : ''}${dailyFilter === key ? ' is-active' : ''}`}
                    aria-pressed={dailyFilter === key}
                    onClick={() => setDailyFilter(key)}
                  >
                    <span>{label}</span>
                    <em>{count}</em>
                  </button>
                ))}
              </div>
              {isFutureDate ? (
                <span className="oy-future-note">Gelecek tarih — yoklama girişi kapalı</span>
              ) : !selectedHolidayName && pendingRegularSessions.length > 0 ? (
                <button
                  type="button"
                  className="oy-confirm-day-btn"
                  disabled={bulkConfirmBusy || dailyLoading}
                  onClick={handleConfirmDayPresent}
                >
                  <Check size={13} />
                  <span>Kalanları Onayla ({pendingRegularSessions.length})</span>
                </button>
              ) : !selectedHolidayName && dailyCounts.total > 0 && pendingRegularSessions.length === 0 ? (
                <span className="oy-day-confirmed">
                  <Check size={13} />
                  <span>Gün onaylandı</span>
                </span>
              ) : null}
            </div>

            {dailyError && (
              <div style={{ padding: '12px 18px' }}>
                <Alert type="error" showIcon message={dailyError} />
              </div>
            )}

            {dailyLoading ? (
              <div className="oy-empty"><Spin /></div>
            ) : visibleSessions.length === 0 ? (
              <div className="oy-empty">
                <Empty
                  description={
                    sessions.length === 0
                      ? 'Seçili gün için ders oturumu bulunamadı.'
                      : 'Seçili filtreye uyan ders yok.'
                  }
                />
              </div>
            ) : (
              <div className="oy-list">
                {visibleSessions.map((s) => {
                  const isAbsent = s.teacher_attendance === 'ABSENT';
                  const isSub = s.teacher_attendance === 'SUBSTITUTE';
                  const isPresent = s.teacher_attendance === 'PRESENT';
                  const isHolidayRow =
                    Boolean(selectedHolidayName) &&
                    s.session_kind === 'REGULAR' &&
                    s.teacher_attendance === 'PENDING';
                  const busy = busySessionId === s.id;
                  const disabled = busy || isFutureDate;
                  return (
                    <article
                      key={s.id}
                      className={[
                        'oy-row',
                        isAbsent ? 'is-absent' : '',
                        isSub ? 'is-sub' : '',
                        isHolidayRow ? 'is-holiday' : '',
                        s.session_kind === 'EXTRA' ? 'is-extra-row' : '',
                        s.session_kind === 'MAKEUP' ? 'is-makeup-row' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <div className="oy-time">
                        <strong>
                          {s.start_time || '--:--'}–{s.end_time || '--:--'}
                        </strong>
                        <span>{s.duration_minutes} dk</span>
                      </div>

                      <div className="oy-main">
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                          <strong>{s.ders?.name || 'Ders'}</strong>
                          {s.session_kind === 'MAKEUP' && (
                            <span className="oy-kind-pill is-makeup">Telafi</span>
                          )}
                          {s.session_kind === 'EXTRA' && (
                            <span className="oy-kind-pill is-extra">Ek Ders</span>
                          )}
                          {isHolidayRow && (
                            <span className="oy-kind-pill is-holiday">Tatil</span>
                          )}
                        </div>
                        <div className="oy-main-meta">
                          <span>{s.sinif?.name || 'Sınıf yok'}</span>
                          {s.session_kind === 'REGULAR' && s.timeslot_name && (
                            <span>· {s.timeslot_name}</span>
                          )}
                          {s.session_kind === 'MAKEUP' && s.replaces_info && (
                            <button
                              type="button"
                              className="oy-makeup-link is-source"
                              title="Telafi edilen orijinal güne git"
                              onClick={() => setSelectedDate(s.replaces_info!.session_date)}
                            >
                              Kaynak: {dayjs(s.replaces_info.session_date).format('DD.MM')}
                              {s.replaces_info.start_time ? ` ${s.replaces_info.start_time}` : ''}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="oy-teacher-col">
                        <div className="oy-teacher-head">
                          <span className="oy-avatar" aria-hidden="true">
                            {(s.ogretmen?.name || '?')
                              .split(/\s+/)
                              .filter(Boolean)
                              .slice(0, 2)
                              .map((p) => p[0]?.toLocaleUpperCase('tr-TR'))
                              .join('')}
                          </span>
                          <span className="oy-teacher-name">{s.ogretmen?.name || 'Öğretmensiz'}</span>
                        </div>
                        {(isSub || isAbsent || Boolean(s.notes) || Boolean(s.makeup_info)) && (
                          <div className="oy-meta-pills">
                            {isSub && s.substitute_ogretmen && (
                              <span className="oy-note-pill is-sub">
                                Yedek: {s.substitute_ogretmen.name}
                              </span>
                            )}
                            {isAbsent && s.notes && (
                              <span className="oy-note-pill is-absent" title={s.notes}>
                                {s.notes}
                              </span>
                            )}
                            {!isAbsent && !isSub && s.notes && (
                              <span className="oy-note-pill" title={s.notes}>
                                {s.notes}
                              </span>
                            )}
                            {s.makeup_info && s.makeup_info.sessions[0] && (
                              <button
                                type="button"
                                className={`oy-makeup-link is-${s.makeup_info.status}`}
                                title="Telafi dersinin gününe git"
                                onClick={() => setSelectedDate(s.makeup_info!.sessions[0].session_date)}
                              >
                                {s.makeup_info.status === 'done'
                                  ? 'Telafi Yapıldı'
                                  : s.makeup_info.status === 'missed'
                                    ? 'Telafi Yapılmadı'
                                    : 'Telafi Planlandı'}
                                {s.makeup_info.count > 1 ? ` (${s.makeup_info.count})` : ''} ·{' '}
                                {dayjs(s.makeup_info.sessions[0].session_date).format('DD.MM')}
                                {s.makeup_info.sessions[0].start_time
                                  ? ` ${s.makeup_info.sessions[0].start_time}`
                                  : ''}
                              </button>
                            )}
                          </div>
                        )}
                        {(((isAbsent || isSub || isHolidayRow) &&
                          (!s.makeup_info || s.makeup_info.status === 'missed')) ||
                          s.session_kind === 'EXTRA' ||
                          s.session_kind === 'MAKEUP') && (
                          <div className="oy-sub-actions">
                            {(isAbsent || isSub || isHolidayRow) &&
                              (!s.makeup_info || s.makeup_info.status === 'missed') && (
                                s.makeup_dismissed ? (
                                  <Tooltip title="Tekrar telafi kuyruğuna almak için tıklayın">
                                    <button
                                      type="button"
                                      className="oy-mini-btn is-dismissed"
                                      disabled={busy}
                                      onClick={() => void handleToggleMakeupDismiss(s, false)}
                                    >
                                      Telafi Yok · Geri Al
                                    </button>
                                  </Tooltip>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      className="oy-mini-btn is-makeup"
                                      onClick={() => openExtraModal({ kind: 'MAKEUP', source: s })}
                                    >
                                      <Plus size={11} />
                                      <span>Telafi</span>
                                    </button>
                                    <Tooltip title="Telafi gerekmeyecek olarak işaretle">
                                      <button
                                        type="button"
                                        className="oy-mini-btn"
                                        disabled={busy}
                                        onClick={() => void handleToggleMakeupDismiss(s, true)}
                                      >
                                        Gerekmez
                                      </button>
                                    </Tooltip>
                                  </>
                                )
                              )}
                            {(s.session_kind === 'EXTRA' || s.session_kind === 'MAKEUP') &&
                              s.status !== 'COMPLETED' && (
                                <button
                                  type="button"
                                  className="oy-mini-btn is-danger"
                                  disabled={busy}
                                  onClick={() => handleCancelExtraOrMakeup(s)}
                                >
                                  <Trash2 size={11} />
                                  <span>İptal</span>
                                </button>
                              )}
                          </div>
                        )}
                      </div>

                      <div className="oy-actions">
                        {!isHolidayRow && (
                          <>
                            <Tooltip title={isFutureDate ? 'Gelecek tarihli derse yoklama girilemez' : ''}>
                              <button
                                type="button"
                                className={`oy-act-btn is-absent${isAbsent ? ' is-on' : ''}`}
                                disabled={disabled}
                                onClick={() => {
                                  setAbsentTarget(s);
                                  setAbsentNote(s.notes || '');
                                }}
                              >
                                <UserMinus size={13} />
                                <span>Gelmedi</span>
                              </button>
                            </Tooltip>
                            <Tooltip title={isFutureDate ? 'Gelecek tarihli derse yoklama girilemez' : ''}>
                              <button
                                type="button"
                                className={`oy-act-btn is-sub${isSub ? ' is-on' : ''}`}
                                disabled={disabled}
                                onClick={() => {
                                  setSubTarget(s);
                                  setSubTeacherId(s.substitute_ogretmen?.id ? String(s.substitute_ogretmen.id) : '');
                                  setSubNote(s.notes || '');
                                }}
                              >
                                <UserPlus size={13} />
                                <span>Yedek</span>
                              </button>
                            </Tooltip>
                          </>
                        )}
                        <Tooltip title={isFutureDate ? 'Gelecek tarihli derse yoklama girilemez' : ''}>
                          <button
                            type="button"
                            className={`oy-act-btn is-present${isPresent ? ' is-on' : ''}`}
                            disabled={disabled}
                            onClick={() => void applyAttendance(s, 'PRESENT', { notes: '' })}
                          >
                            <Check size={13} />
                            <span>{isHolidayRow ? 'Yapıldı' : 'Geldi'}</span>
                          </button>
                        </Tooltip>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      ) : (
        <>
          <div className="oy-kpis">
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-blue"><Clock size={18} /></span>
              <div>
                <strong>{summary?.totals.planned_count ?? 0} ders</strong>
                <span>Planlanan Ders</span>
                <small>
                  {formatDuration(summary?.totals.planned_minutes ?? 0)}
                  {holidayTotal > 0 ? ` · ${holidayTotal} tatil hariç` : ''}
                </small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-red"><UserMinus size={18} /></span>
              <div>
                <strong>{summary?.totals.absent_count ?? 0} ders</strong>
                <span>Gelmedi (Eksik)</span>
                <small>{(summary?.totals.absent_minutes ?? 0) > 0 ? formatDuration(summary?.totals.absent_minutes ?? 0) : 'Eksik yok'}</small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-amber"><UserPlus size={18} /></span>
              <div>
                <strong>{(summary?.totals.makeup_count ?? 0) + (summary?.totals.extra_count ?? 0)} ders</strong>
                <span>Telafi &amp; Ek Ders</span>
                <small>{summary?.totals.makeup_count ?? 0} telafi · {summary?.totals.extra_count ?? 0} ek</small>
              </div>
            </div>
            <div className="oy-kpi">
              <span className="oy-kpi-ico is-green"><UserCheck size={18} /></span>
              <div>
                <strong>{summary?.totals.net_taught_count ?? 0} ders</strong>
                <span>Net Girilen (Ücretli)</span>
                <small>{formatDuration(summary?.totals.net_taught_minutes ?? 0)}</small>
              </div>
            </div>
          </div>

          <section className="oy-panel" aria-label="Öğretmen devamsızlık ve ders raporu">
            <div className="oy-toolbar">
              <div className="oy-filters oy-filters--report">
                <div className="oy-field">
                  <label>Başlangıç</label>
                  <div className="oy-date-picker">
                    <AppDatePicker
                      value={dateFrom}
                      allowClear={false}
                      onChange={(iso) => {
                        if (!iso) return;
                        setReportTeacherId('');
                        setDateFrom(iso);
                      }}
                      placeholder="GG.AA.YYYY"
                    />
                  </div>
                </div>
                <div className="oy-field">
                  <label>Bitiş</label>
                  <div className="oy-date-picker">
                    <AppDatePicker
                      value={dateTo}
                      allowClear={false}
                      onChange={(iso) => {
                        if (!iso) return;
                        setReportTeacherId('');
                        setDateTo(iso);
                      }}
                      placeholder="GG.AA.YYYY"
                    />
                  </div>
                </div>
                <div className="oy-field oy-field--select">
                  <label>Öğretmen</label>
                  <AuraSelect
                    ariaLabel="Rapor öğretmeni"
                    value={reportTeacherId}
                    options={reportTeacherOptions}
                    onChange={setReportTeacherId}
                    placeholder="Tüm Öğretmenler"
                  />
                </div>
              </div>

              <div className="oy-toolbar-actions">
                <button
                  type="button"
                  className="oy-btn"
                  disabled={!reportRows.length}
                  onClick={handleExportCsv}
                >
                  <Download size={14} />
                  <span>CSV İndir</span>
                </button>
                <button
                  type="button"
                  className="oy-btn oy-btn--primary"
                  disabled={reportLoading || !termId}
                  onClick={() => void loadReport()}
                >
                  <RefreshCw size={14} />
                  <span>Yenile</span>
                </button>
              </div>
            </div>

            <div className="oy-chips-bar">
              <div className="oy-chips">
                {([
                  ['week', 'Bu Hafta'],
                  ['month', 'Bu Ay'],
                  ['prev_month', 'Geçen Ay'],
                  ['term', 'Tüm Dönem'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`oy-chip${preset === key ? ' is-active' : ''}`}
                    onClick={() => {
                      setReportTeacherId('');
                      applyPreset(key);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className={`oy-chip is-danger${onlyAbsent ? ' is-active' : ''}`}
                aria-pressed={onlyAbsent}
                onClick={() => setOnlyAbsent((p) => !p)}
              >
                Sadece devamsızlığı olanlar
              </button>
            </div>

            {reportError && (
              <div style={{ padding: '12px 18px' }}>
                <Alert type="error" showIcon message={reportError} />
              </div>
            )}

            {reportLoading ? (
              <div className="oy-empty"><Spin /></div>
            ) : reportRows.length === 0 ? (
              <div className="oy-empty">
                <Empty
                  description={
                    onlyAbsent
                      ? 'Bu tarih aralığında devamsızlık kaydı olan öğretmen yok.'
                      : 'Bu tarih aralığında ders kaydı bulunamadı.'
                  }
                />
              </div>
            ) : (
              <div>
                <div className="oy-report-head">
                  <span>Öğretmen</span>
                  <span>Planlanan</span>
                  <span>Gelmedi</span>
                  <span>Yedek</span>
                  <span>Telafi</span>
                  <span>Ek Ders</span>
                  <span>Net (Ücretli)</span>
                  <span style={{ textAlign: 'right' }}>Detay</span>
                </div>
                {reportRows.map((row) => {
                  const expanded = expandedTeacherIds.has(row.teacher_id);
                  const hasDetail =
                    row.absent_sessions.length > 0 ||
                    row.substitute_sessions.length > 0 ||
                    row.makeup_sessions.length > 0 ||
                    row.extra_sessions.length > 0 ||
                    row.holiday_sessions.length > 0;
                  return (
                    <div key={row.teacher_id}>
                      <div className="oy-report-row">
                        <div className="oy-metric">
                          <strong>{row.teacher_name}</strong>
                          <small>
                            {row.holiday_count > 0
                              ? `${row.holiday_count} tatil hariç`
                              : row.present_confirmed_count > 0
                                ? `${row.present_confirmed_count} onaylı`
                                : 'Varsayılan takip'}
                          </small>
                        </div>
                        <div className="oy-metric">
                          <strong>{row.planned_count} ders</strong>
                          <small>{formatDuration(row.planned_minutes)}</small>
                        </div>
                        <div className={`oy-metric${row.absent_count > 0 ? ' is-danger' : ''}`}>
                          <strong>{row.absent_count} ders</strong>
                          <small>
                            {row.absent_minutes > 0 ? formatDuration(row.absent_minutes) : '—'}
                            {row.substitute_out_count > 0 ? ` · ${row.substitute_out_count} devir` : ''}
                          </small>
                        </div>
                        <div className={`oy-metric${row.substitute_given_count > 0 ? ' is-sub' : ''}`}>
                          <strong>{row.substitute_given_count > 0 ? `+${row.substitute_given_count}` : '—'}</strong>
                          <small>{row.substitute_given_count > 0 ? formatDuration(row.substitute_given_minutes) : '—'}</small>
                        </div>
                        <div className="oy-metric">
                          <strong>{row.makeup_count > 0 ? `+${row.makeup_count}` : '—'}</strong>
                          <small>{row.makeup_count > 0 ? formatDuration(row.makeup_minutes) : '—'}</small>
                        </div>
                        <div className="oy-metric">
                          <strong>{row.extra_count > 0 ? `+${row.extra_count}` : '—'}</strong>
                          <small>{row.extra_count > 0 ? formatDuration(row.extra_minutes) : '—'}</small>
                        </div>
                        <div className="oy-metric is-net">
                          <strong>{row.net_taught_count} ders</strong>
                          <small>{formatDuration(row.net_taught_minutes)}</small>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          {hasDetail ? (
                            <button
                              type="button"
                              className="oy-btn"
                              style={{ height: 30, padding: '0 10px', fontSize: 12 }}
                              onClick={() => toggleExpand(row.teacher_id)}
                            >
                              <span>{expanded ? 'Gizle' : 'Detay'}</span>
                              {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: '#94a3b8' }}>—</span>
                          )}
                        </div>
                      </div>

                      {expanded && hasDetail && (
                        <div className="oy-expand-box">
                          {row.absent_sessions.length > 0 && (
                            <div>
                              <div className="oy-detail-title">
                                Girmediği / Yedeğe Devredilen ({row.absent_sessions.length})
                              </div>
                              <div className="oy-detail-list">
                                {row.absent_sessions.map((item) => (
                                  <div
                                    key={item.id}
                                    className={`oy-detail-card${item.status === 'SUBSTITUTE' ? ' is-sub' : ''}`}
                                  >
                                    <strong>
                                      {formatDotDate(item.date)} · {item.start_time || '--:--'}–{item.end_time || '--:--'}
                                    </strong>
                                    <span>
                                      {item.sinif || '—'} · {item.ders || 'Ders'} · {item.minutes} dk
                                    </span>
                                    {item.substitute_name && <span>Yedek giren: {item.substitute_name}</span>}
                                    {item.notes && <span>Açıklama: {item.notes}</span>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {row.substitute_sessions.length > 0 && (
                            <div>
                              <div className="oy-detail-title">
                                Yedek Olarak Girdiği ({row.substitute_sessions.length})
                              </div>
                              <div className="oy-detail-list">
                                {row.substitute_sessions.map((item) => (
                                  <div key={item.id} className="oy-detail-card is-sub">
                                    <strong>
                                      {formatDotDate(item.date)} · {item.start_time || '--:--'}–{item.end_time || '--:--'}
                                    </strong>
                                    <span>
                                      {item.sinif || '—'} · {item.ders || 'Ders'} · {item.minutes} dk
                                    </span>
                                    {item.original_teacher_name && <span>Asıl öğretmen: {item.original_teacher_name}</span>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {row.makeup_sessions.length > 0 && (
                            <div>
                              <div className="oy-detail-title">
                                Telafi Dersleri ({row.makeup_sessions.length})
                              </div>
                              <div className="oy-detail-list">
                                {row.makeup_sessions.map((item) => (
                                  <div key={item.id} className="oy-detail-card is-makeup">
                                    <strong>
                                      {formatDotDate(item.date)} · {item.start_time || '--:--'}–{item.end_time || '--:--'}
                                    </strong>
                                    <span>
                                      {item.sinif || '—'} · {item.ders || 'Ders'} · {item.minutes} dk
                                    </span>
                                    {item.notes && <span>Açıklama: {item.notes}</span>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {row.extra_sessions.length > 0 && (
                            <div>
                              <div className="oy-detail-title">
                                Ek Dersler ({row.extra_sessions.length})
                              </div>
                              <div className="oy-detail-list">
                                {row.extra_sessions.map((item) => (
                                  <div key={item.id} className="oy-detail-card is-extra">
                                    <strong>
                                      {formatDotDate(item.date)} · {item.start_time || '--:--'}–{item.end_time || '--:--'}
                                    </strong>
                                    <span>
                                      {item.sinif || '—'} · {item.ders || 'Ders'} · {item.minutes} dk
                                    </span>
                                    {item.notes && <span>Açıklama: {item.notes}</span>}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {row.holiday_sessions.length > 0 && (
                            <div>
                              <div className="oy-detail-title">
                                Tatil Gününde Yapılmayan ({row.holiday_sessions.length})
                              </div>
                              <div className="oy-detail-list">
                                {row.holiday_sessions.map((item) => (
                                  <div key={item.id} className="oy-detail-card is-holiday">
                                    <strong>
                                      {formatDotDate(item.date)} · {item.start_time || '--:--'}–{item.end_time || '--:--'}
                                    </strong>
                                    <span>
                                      {item.sinif || '—'} · {item.ders || 'Ders'} · {item.holiday_name || 'Tatil'}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Gelmedi Not Modalı */}
      <Modal
        open={Boolean(absentTarget)}
        title="Öğretmen Gelmedi"
        okText={
          absentApplyAll && absentTeacherDaySessions.length > 1
            ? `${absentTeacherDaySessions.length} dersi Gelmedi kaydet`
            : 'Gelmedi olarak kaydet'
        }
        okButtonProps={{ danger: true, loading: busySessionId === absentTarget?.id }}
        cancelText="Vazgeç"
        onCancel={() => {
          setAbsentTarget(null);
          setAbsentApplyAll(false);
        }}
        onOk={() => void handleConfirmAbsent()}
        centered
        destroyOnHidden
      >
        {absentTarget && (
          <div className="oy-modal-body">
            <div className="oy-modal-summary">
              <strong>{absentTarget.ogretmen?.name || 'Öğretmen'}</strong>
              <span>
                {formatDotDate(absentTarget.session_date)} · {absentTarget.start_time}–{absentTarget.end_time} ·{' '}
                {absentTarget.sinif?.name} · {absentTarget.ders?.name}
              </span>
            </div>
            <div className="oy-reason-chips">
              {ABSENT_REASONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`oy-chip${absentNote === r ? ' is-active' : ''}`}
                  onClick={() => setAbsentNote(r)}
                >
                  {r}
                </button>
              ))}
            </div>
            <Input
              value={absentNote}
              onChange={(e) => setAbsentNote(e.target.value)}
              maxLength={250}
              placeholder="İsteğe bağlı açıklama (ör. raporlu, izinli)"
            />
            {absentTeacherDaySessions.length > 1 && (
              <Checkbox
                checked={absentApplyAll}
                onChange={(e) => setAbsentApplyAll(e.target.checked)}
                className="oy-apply-all-check"
              >
                <span>
                  <strong>{absentTarget.ogretmen?.name}</strong> hocanın bugünkü tüm derslerine uygula ({absentTeacherDaySessions.length} ders)
                </span>
              </Checkbox>
            )}
          </div>
        )}
      </Modal>

      {/* Yedek Öğretmen Modalı */}
      <Modal
        open={Boolean(subTarget)}
        title="Yedek Öğretmen Ata"
        okText={
          subApplyAll && subTeacherDaySessions.length > 1
            ? `${subTeacherDaySessions.length} derse yedek ata`
            : 'Kaydet'
        }
        okButtonProps={{ loading: busySessionId === subTarget?.id }}
        cancelText="Vazgeç"
        onCancel={() => {
          setSubTarget(null);
          setSubApplyAll(false);
        }}
        onOk={() => void handleConfirmSubstitute()}
        centered
        destroyOnHidden
      >
        {subTarget && (
          <div className="oy-modal-body">
            <div className="oy-modal-summary">
              <strong>{subTarget.ogretmen?.name || 'Asıl Öğretmen'}</strong>
              <span>
                {formatDotDate(subTarget.session_date)} · {subTarget.start_time}–{subTarget.end_time} ·{' '}
                {subTarget.sinif?.name} · {subTarget.ders?.name}
              </span>
            </div>
            <div className="oy-field">
              <label>Yedek Öğretmen *</label>
              <AuraSelect
                ariaLabel="Yedek öğretmen seçin"
                value={subTeacherId}
                options={substituteOptions}
                onChange={setSubTeacherId}
                placeholder="Öğretmen seçin"
              />
            </div>
            <Input
              value={subNote}
              onChange={(e) => setSubNote(e.target.value)}
              maxLength={250}
              placeholder="İsteğe bağlı açıklama"
            />
            {subTeacherDaySessions.length > 1 && (
              <Checkbox
                checked={subApplyAll}
                onChange={(e) => setSubApplyAll(e.target.checked)}
                className="oy-apply-all-check"
              >
                <span>
                  <strong>{subTarget.ogretmen?.name}</strong> hocanın bugünkü tüm derslerine uygula ({subTeacherDaySessions.length} ders)
                </span>
              </Checkbox>
            )}
          </div>
        )}
      </Modal>

      {/* Gün Sonu Toplu Onay Modalı */}
      <Modal
        open={confirmDayOpen}
        title="Kalan dersler onaylansın mı?"
        okText={`Evet, ${pendingRegularSessions.length} dersi onayla`}
        okButtonProps={{ loading: bulkConfirmBusy }}
        cancelText="Vazgeç"
        onCancel={() => setConfirmDayOpen(false)}
        onOk={() => void executeConfirmDayPresent()}
        centered
        destroyOnHidden
      >
        <p style={{ margin: 0, lineHeight: 1.55 }}>
          {dailyTeacherId ? 'Seçili öğretmenin işaretlenmemiş' : 'Bu gündeki işaretlenmemiş'}{' '}
          <strong>{pendingRegularSessions.length} normal ders</strong> &ldquo;Geldi&rdquo; olarak onaylanacak.
          Gelmedi / Yedek işaretlenen dersler ile Telafi / Ek ders kayıtları etkilenmez.
        </p>
      </Modal>

      <EkTelafiModal
        open={extraOpen}
        termId={termId}
        defaultKind={extraKind}
        defaultDate={selectedDate}
        sourceSession={extraSource}
        classrooms={context?.classrooms || []}
        meta={meta}
        onClose={() => setExtraOpen(false)}
        onDismissChanged={() => void loadDaily()}
        onSaved={(savedDate) => {
          setDailyFilter('ALL');
          if (savedDate === selectedDate) {
            void loadDaily();
          } else {
            setSelectedDate(savedDate);
          }
        }}
      />
    </div>
  );
}
