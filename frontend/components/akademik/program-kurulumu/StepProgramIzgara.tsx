'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from 'react';
import Link from 'next/link';
import {
  Alert,
  App,
  Dropdown,
  Spin,
  Tooltip,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  ArrowLeftOutlined,
  CloseOutlined,
  DownloadOutlined,
  InfoCircleOutlined,
  LeftOutlined,
  LockOutlined,
  ReloadOutlined,
  RightOutlined,
  SendOutlined,
  UndoOutlined,
  UnlockOutlined,
} from '@ant-design/icons';
import {
  clearScheduleCell,
  emitClassLessonPlanChanged,
  fetchAcademicScheduleVersions,
  fetchClassScheduleGrid,
  fetchProgramGridFillSummary,
  fetchTeacherSlotPreview,
  fillScheduleCell,
  isPlacementConflictError,
  lockAcademicScheduleVersion,
  restoreSchedulePlacements,
  swapScheduleCells,
  unbindClassroomScheduleGrid,
  unlockAcademicScheduleVersion,
  updateClassLessonPlan,
  type AcademicScheduleVersion,
  type ClassLessonPlan,
  type ClassLessonPlanClassroom,
  type ClassLessonPlanTerm,
  type ClassScheduleGrid,
  type ClassroomFillCount,
  type ClearPlacementsResult,
  type CopyClassroomPlacementsResult,
  type ScheduleGridCell,
  type TeacherConflictItem,
  type TeacherListItem,
  type TeacherSlotHint,
  type WorkCalendar,
} from '@/lib/academic-api';
import {
  getScheduleColorBy,
  setScheduleColorBy,
  type ScheduleColorBy,
} from '@/lib/schedule-color';
import { groupScheduleSlots } from '@/components/akademik/ders-programi/scheduleGridRows';
import ScheduleExportModal from '@/components/akademik/ders-programi/ScheduleExportModal';
import ScheduleNotifyModal from '@/components/akademik/ders-programi/ScheduleNotifyModal';
import type { AuraTeacherOption } from './AuraPicker';
import ClearPlacementsModal from './ClearPlacementsModal';
import ConflictResolveModal, { type PendingConflictResolution } from './ConflictResolveModal';
import CopyPlacementsModal from './CopyPlacementsModal';
import IzgaraActionsMenu from './IzgaraActionsMenu';
import IzgaraContextMenu from './IzgaraContextMenu';
import IzgaraLessonPool from './IzgaraLessonPool';
import IzgaraPlanEditDrawer from './IzgaraPlanEditDrawer';
import IzgaraScheduleTable from './IzgaraScheduleTable';
import {
  classroomOnCalendar,
  contractNoteLabel,
  handleHorizontalWheel,
  isBranchMatch,
  readDragPayload,
  scrollActiveTabIntoView,
  teacherWarningLabel,
  writeDragPayload,
  type ContextMenuState,
  type DragPayload,
  type MovingCellState,
  type UndoEntry,
} from './izgaraHelpers';
import TeacherMiniScheduleDrawer from './TeacherMiniScheduleDrawer';
import {
  resolvePlanLessonDisplay,
  stripTrailingLessonNumber,
  useHideLessonNumbers,
} from './lessonDisplay';
import { useProgramToast } from './ProgramToast';

type Props = {
  basePath: string;
  termId: number | null;
  selectedTerm: ClassLessonPlanTerm | null;
  calendars: WorkCalendar[];
  activeCalendarId: number | null;
  onSelectCalendar: (id: number) => void;
  classrooms: ClassLessonPlanClassroom[];
  allPlans: ClassLessonPlan[];
  teachers: TeacherListItem[];
  selectedClassroomId: number | null;
  onSelectClassroom: (id: number) => void;
  canWrite: boolean;
  onRefreshContext: () => Promise<void>;
  onRefreshPlans: () => Promise<void>;
  versions: AcademicScheduleVersion[];
  onRefreshVersions: () => Promise<void>;
  onPrev: () => void;
  onGoToStep1: () => void;
};

export default function StepProgramIzgara({
  basePath,
  termId,
  selectedTerm,
  calendars,
  activeCalendarId,
  onSelectCalendar,
  classrooms,
  allPlans,
  teachers,
  selectedClassroomId,
  onSelectClassroom,
  canWrite,
  onRefreshContext,
  onRefreshPlans,
  versions,
  onRefreshVersions,
  onPrev,
  onGoToStep1,
}: Props) {
  const { modal } = App.useApp();
  const toast = useProgramToast();
  const [hideLessonNumbers, setHideLessonNumbers] = useHideLessonNumbers();

  const [program, setProgram] = useState<AcademicScheduleVersion | null>(null);
  const [grid, setGrid] = useState<ClassScheduleGrid | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [gridError, setGridError] = useState<string | null>(null);
  const [colorBy, setColorBy] = useState<ScheduleColorBy>('ders');
  const [poolFilter, setPoolFilter] = useState<'all' | 'remaining'>('all');
  const [warnOnly, setWarnOnly] = useState(false);
  const [armedPlanId, setArmedPlanId] = useState<number | null>(null);
  const [movingCell, setMovingCell] = useState<MovingCellState | null>(null);
  const [dragTeacherId, setDragTeacherId] = useState<number | null>(null);
  const [slotHints, setSlotHints] = useState<Record<string, TeacherSlotHint>>({});
  const [fillCounts, setFillCounts] = useState<Record<string, ClassroomFillCount>>({});
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [dropTargetKey, setDropTargetKey] = useState<string | null>(null);
  const [poolDropActive, setPoolDropActive] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [pendingConflict, setPendingConflict] = useState<PendingConflictResolution | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState(false);
  const [hintRefreshTick, setHintRefreshTick] = useState(0);
  const [miniTeacher, setMiniTeacher] = useState<{ id: number; name: string } | null>(null);
  const [contractBannerDismissed, setContractBannerDismissed] = useState(false);
  const [undoDepth, setUndoDepth] = useState(0);

  // Ders havuzu hızlı düzenleme çekmecesi
  const [editingPlan, setEditingPlan] = useState<ClassLessonPlan | null>(null);
  const [editTeacherId, setEditTeacherId] = useState<number | null>(null);
  const [editHours, setEditHours] = useState<number>(1);
  const [editDisplayName, setEditDisplayName] = useState<string>('');
  const [editSaving, setEditSaving] = useState(false);

  const dragRef = useRef<DragPayload | null>(null);
  const suppressClickRef = useRef(false);
  const gridReqRef = useRef(0);
  const undoStackRef = useRef<UndoEntry[]>([]);
  const calStripRef = useRef<HTMLDivElement | null>(null);
  const classPillsRef = useRef<HTMLDivElement | null>(null);
  const ctxMenuRef = useRef<HTMLDivElement | null>(null);

  const pushUndo = useCallback((entry: UndoEntry) => {
    undoStackRef.current = [...undoStackRef.current.slice(-9), entry];
    setUndoDepth(undoStackRef.current.length);
  }, []);

  const versionByCalendar = useMemo(() => {
    const map = new Map<number, AcademicScheduleVersion>();
    for (const v of versions) {
      const cid = v.weekly_cycle?.id;
      if (cid != null && !map.has(cid)) map.set(cid, v);
    }
    return map;
  }, [versions]);

  useEffect(() => {
    setColorBy(getScheduleColorBy());
  }, []);

  const activeCalendars = useMemo(
    () => calendars.filter((c) => c.is_active),
    [calendars],
  );

  const activeCalendar = useMemo(
    () => activeCalendars.find((c) => c.id === activeCalendarId) || null,
    [activeCalendars, activeCalendarId],
  );

  const linkedClasses = useMemo(() => {
    return [...classrooms]
      .sort((a, b) => a.ad.localeCompare(b.ad, 'tr'))
      .filter((c) => classroomOnCalendar(c, activeCalendarId));
  }, [activeCalendarId, classrooms]);

  // Program değişince bağlı ilk sınıfı otomatik aç
  useEffect(() => {
    if (!activeCalendarId || linkedClasses.length === 0) return;
    if (selectedClassroomId && linkedClasses.some((c) => c.id === selectedClassroomId)) return;
    onSelectClassroom(linkedClasses[0].id);
  }, [activeCalendarId, linkedClasses, onSelectClassroom, selectedClassroomId]);

  useEffect(() => {
    setArmedPlanId(null);
    setMovingCell(null);
    setDragTeacherId(null);
    setSlotHints({});
    setCtxMenu(null);
    setWarnOnly(false);
  }, [selectedClassroomId, activeCalendarId]);

  useEffect(() => {
    setContractBannerDismissed(false);
  }, [activeCalendarId]);

  // Seçili program ve sınıf haplarını yatay şeritlerde görünür konuma kaydır
  useEffect(() => {
    const id = requestAnimationFrame(() => scrollActiveTabIntoView(classPillsRef.current));
    return () => cancelAnimationFrame(id);
  }, [selectedClassroomId, linkedClasses.length]);

  useEffect(() => {
    const id = requestAnimationFrame(() => scrollActiveTabIntoView(calStripRef.current));
    return () => cancelAnimationFrame(id);
  }, [activeCalendarId, activeCalendars.length]);

  // Sağ tık menüsünü dış tık, kaydırma veya resize ile kapat
  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    const onPointerDown = (e: PointerEvent) => {
      if (e.target instanceof Node && ctxMenuRef.current?.contains(e.target)) return;
      close();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [ctxMenu]);

  // Sürüklerken ekranın üst/alt kenarına yaklaşıldığında sayfayı otomatik kaydır
  useEffect(() => {
    let lastClientY: number | null = null;
    let rafId = 0;
    const step = () => {
      rafId = 0;
      if (dragRef.current == null || lastClientY == null) return;
      const vh = window.innerHeight;
      if (lastClientY < 105) {
        window.scrollBy({ top: -Math.max(6, Math.round((105 - lastClientY) / 5)) });
        rafId = requestAnimationFrame(step);
      } else if (lastClientY > vh - 85) {
        window.scrollBy({ top: Math.max(6, Math.round((lastClientY - (vh - 85)) / 5)) });
        rafId = requestAnimationFrame(step);
      }
    };
    const onDragOver = (e: globalThis.DragEvent) => {
      if (!dragRef.current) return;
      lastClientY = e.clientY;
      if (!rafId && (e.clientY < 105 || e.clientY > window.innerHeight - 85)) {
        rafId = requestAnimationFrame(step);
      }
    };
    const onStop = () => {
      lastClientY = null;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragend', onStop);
    window.addEventListener('drop', onStop);
    return () => {
      onStop();
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragend', onStop);
      window.removeEventListener('drop', onStop);
    };
  }, []);

  const selectedClassroom = useMemo(
    () => classrooms.find((c) => c.id === selectedClassroomId) || null,
    [classrooms, selectedClassroomId],
  );

  const linkedIdx = useMemo(
    () => linkedClasses.findIndex((c) => c.id === selectedClassroomId),
    [linkedClasses, selectedClassroomId],
  );

  const isLinked = classroomOnCalendar(selectedClassroom, activeCalendarId);
  const versionId = grid?.version?.id ?? program?.id ?? null;
  const termLocked = Boolean(selectedTerm?.schedule_locked);
  const versionLocked = Boolean(program?.is_locked || grid?.version?.is_locked);
  const readOnly = !canWrite || termLocked || versionLocked;

  const classPlans = useMemo(() => {
    if (!selectedClassroomId) return [];
    return allPlans
      .filter((p) => p.sinif === selectedClassroomId)
      .sort((a, b) =>
        (a.ders_gorunen_ad || a.ders_ad).localeCompare(b.ders_gorunen_ad || b.ders_ad, 'tr'),
      );
  }, [allPlans, selectedClassroomId]);

  const plansById = useMemo(() => {
    const map = new Map<number, ClassLessonPlan>();
    classPlans.forEach((p) => map.set(p.id, p));
    return map;
  }, [classPlans]);

  const hoursByTeacher = useMemo(() => {
    const map = new Map<number, number>();
    for (const p of allPlans) {
      if (p.ogretmen) map.set(p.ogretmen, (map.get(p.ogretmen) || 0) + (p.weekly_hours || 0));
    }
    return map;
  }, [allPlans]);

  const contractlessTeachers = useMemo(() => {
    const scopeIds = new Set(linkedClasses.map((c) => c.id));
    const namesById = new Map<number, string>();
    for (const p of allPlans) {
      if (scopeIds.size > 0 && !scopeIds.has(p.sinif)) continue;
      if (!p.ogretmen || p.ogretmen_aktif_mi === false) continue;
      const st = p.ogretmen_sozlesme_durumu;
      if (!st || st === 'AKTIF' || st === 'FESHEDILDI') continue;
      if (!namesById.has(p.ogretmen)) {
        namesById.set(p.ogretmen, p.ogretmen_ad || `Öğretmen #${p.ogretmen}`);
      }
    }
    return Array.from(namesById.values()).sort((a, b) => a.localeCompare(b, 'tr'));
  }, [allPlans, linkedClasses]);

  const loadVersion = useCallback(async () => {
    if (!termId || !activeCalendarId) {
      setProgram(null);
      return;
    }
    try {
      const versions = await fetchAcademicScheduleVersions({
        term_id: termId,
        weekly_cycle_id: activeCalendarId,
      });
      setProgram(versions[0] ?? null);
    } catch {
      setProgram(null);
    }
  }, [termId, activeCalendarId]);

  const loadFillSummary = useCallback(async () => {
    if (!termId || !activeCalendarId) {
      setFillCounts({});
      return;
    }
    try {
      const counts = await fetchProgramGridFillSummary({
        term_id: termId,
        weekly_cycle_id: activeCalendarId,
      });
      setFillCounts(counts);
    } catch {
      /* optional badge */
    }
  }, [termId, activeCalendarId]);

  const loadGrid = useCallback(async () => {
    if (!termId || !activeCalendarId || !selectedClassroomId || !isLinked) {
      setGrid(null);
      setGridError(null);
      return;
    }
    const seq = ++gridReqRef.current;
    setLoading(true);
    setGridError(null);
    try {
      const data = await fetchClassScheduleGrid({
        classroom_id: selectedClassroomId,
        term_id: termId,
        weekly_cycle_id: activeCalendarId,
      });
      if (seq !== gridReqRef.current) return;
      setGrid(data);
    } catch (e) {
      if (seq !== gridReqRef.current) return;
      setGridError(e instanceof Error ? e.message : 'Program ızgarası yüklenemedi');
      setGrid(null);
    } finally {
      if (seq === gridReqRef.current) setLoading(false);
    }
  }, [termId, activeCalendarId, selectedClassroomId, isLinked]);

  // Üst bileşenden gelen versions prop'u ile doğrudan senkronla — çift API isteğini önle (PLN-B15)
  useEffect(() => {
    setProgram(activeCalendarId != null ? (versionByCalendar.get(activeCalendarId) ?? null) : null);
  }, [activeCalendarId, versionByCalendar]);

  useEffect(() => {
    void loadFillSummary();
  }, [loadFillSummary]);

  useEffect(() => {
    void loadGrid();
  }, [loadGrid]);

  const cellMap = useMemo(() => {
    const map = new Map<string, ScheduleGridCell>();
    (grid?.cells || []).forEach((c) => {
      map.set(`${c.day_id}:${c.timeslot_id}`, c);
    });
    return map;
  }, [grid?.cells]);

  const gridRows = useMemo(() => groupScheduleSlots(grid?.slots || []), [grid?.slots]);

  const placedByPlan = useMemo(() => {
    const map = new Map<number, number>();
    (grid?.cells || []).forEach((c) => {
      if (c.status === 'FILLED' && c.class_lesson_plan_id) {
        map.set(c.class_lesson_plan_id, (map.get(c.class_lesson_plan_id) || 0) + 1);
      }
    });
    return map;
  }, [grid?.cells]);

  // Kalan dersi olanları en üstte göster (sürükleme mesafesini ve aramayı kısaltır)
  const visiblePlans = useMemo(() => {
    const filtered =
      poolFilter === 'all'
        ? classPlans
        : classPlans.filter((p) => (placedByPlan.get(p.id) || 0) < p.weekly_hours);
    return [...filtered].sort((a, b) => {
      const aRem = Math.max(0, a.weekly_hours - (placedByPlan.get(a.id) || 0));
      const bRem = Math.max(0, b.weekly_hours - (placedByPlan.get(b.id) || 0));
      if (aRem > 0 !== bRem > 0) return aRem > 0 ? -1 : 1;
      return (a.ders_gorunen_ad || a.ders_ad).localeCompare(b.ders_gorunen_ad || b.ders_ad, 'tr');
    });
  }, [classPlans, placedByPlan, poolFilter]);

  const remainingPlans = useMemo(
    () =>
      classPlans
        .filter((p) => Boolean(p.ogretmen) && (placedByPlan.get(p.id) || 0) < p.weekly_hours)
        .sort((a, b) =>
          (a.ders_gorunen_ad || a.ders_ad).localeCompare(b.ders_gorunen_ad || b.ders_ad, 'tr'),
        ),
    [classPlans, placedByPlan],
  );

  const remainingPlanCount = useMemo(
    () => classPlans.filter((p) => (placedByPlan.get(p.id) || 0) < p.weekly_hours).length,
    [classPlans, placedByPlan],
  );

  const armedPlan = useMemo(
    () => (armedPlanId != null ? plansById.get(armedPlanId) || null : null),
    [armedPlanId, plansById],
  );

  // Canlı öğretmen çakışma & müsaitlik önizlemesi (yerleştirmeden/taşımadan önce)
  const previewTeacherId = armedPlan?.ogretmen ?? dragTeacherId ?? movingCell?.teacherId ?? null;
  useEffect(() => {
    if (!previewTeacherId || !termId || !activeCalendarId || !selectedClassroomId || !isLinked) {
      setSlotHints({});
      return;
    }
    let cancelled = false;
    fetchTeacherSlotPreview({
      term_id: termId,
      weekly_cycle_id: activeCalendarId,
      classroom_id: selectedClassroomId,
      teacher_id: previewTeacherId,
    })
      .then((hints) => {
        if (!cancelled) setSlotHints(hints);
      })
      .catch(() => {
        if (!cancelled) setSlotHints({});
      });
    return () => {
      cancelled = true;
    };
  }, [previewTeacherId, termId, activeCalendarId, selectedClassroomId, isLinked, hintRefreshTick]);

  const hasGrid = Boolean(isLinked && grid && grid.days?.length && grid.slots?.length);
  const filledCount = (grid?.cells || []).filter((c) => c.status === 'FILLED').length;
  const totalCount = (grid?.cells || []).length;
  const fillPct = totalCount > 0 ? Math.min(100, Math.round((filledCount / totalCount) * 100)) : 0;
  const totalFilledInCycle = useMemo(
    () => linkedClasses.reduce((sum, c) => sum + (fillCounts[String(c.id)]?.filled ?? 0), 0),
    [fillCounts, linkedClasses],
  );
  const warningCellCount = useMemo(
    () =>
      (grid?.cells || []).filter(
        (c) => c.status === 'FILLED' && Boolean(c.schedule_warnings?.length),
      ).length,
    [grid?.cells],
  );

  const cellById = useMemo(() => {
    const map = new Map<number, ScheduleGridCell>();
    (grid?.cells || []).forEach((c) => map.set(c.id, c));
    return map;
  }, [grid?.cells]);

  const dayById = useMemo(() => {
    const map = new Map<number, { name: string; short_name?: string }>();
    (grid?.days || []).forEach((d) => map.set(d.id, d));
    return map;
  }, [grid?.days]);

  const slotById = useMemo(() => {
    const map = new Map<number, { name: string; start: string | null; end: string | null }>();
    (grid?.slots || []).forEach((s) => map.set(s.id, s));
    return map;
  }, [grid?.slots]);

  const formatTargetCellLabel = useCallback(
    (cell: ScheduleGridCell) => {
      const clsName = selectedClassroom?.ad || 'Sınıf';
      const day = dayById.get(cell.day_id);
      const slot = slotById.get(cell.timeslot_id);
      const dayText = day?.name || day?.short_name || '';
      const timeText =
        slot?.start && slot?.end ? `${slot.start}–${slot.end}` : slot?.name || '';
      return [clsName, dayText, timeText].filter(Boolean).join(' · ');
    },
    [dayById, selectedClassroom?.ad, slotById],
  );

  const handleUndo = useCallback(async () => {
    if (readOnly || saving || undoStackRef.current.length === 0) return;
    const entry = undoStackRef.current[undoStackRef.current.length - 1];
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    setUndoDepth(undoStackRef.current.length);
    setSaving(true);
    try {
      if (entry.kind === 'place') {
        await clearScheduleCell(entry.cellId);
      } else if (entry.kind === 'clear') {
        await fillScheduleCell(entry.cellId, { class_lesson_plan_id: entry.planId });
      } else if (entry.kind === 'swap') {
        await swapScheduleCells(entry.targetCellId, entry.sourceCellId);
      } else if (entry.kind === 'restore_batch') {
        await restoreSchedulePlacements({
          term_id: entry.termId,
          items: entry.items,
          clear_cell_ids: entry.clearCellIds,
          clear_version_id: entry.clearVersionId,
          clear_classroom_ids: entry.clearClassroomIds,
          clear_all_in_version: entry.clearAllInVersion,
        });
      }
      toast.show('info', 'Geri alındı', entry.label);
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (e) {
      toast.show('error', 'Geri alınamadı', e instanceof Error ? e.message : 'İşlem geri alınamadı.');
    } finally {
      setSaving(false);
    }
  }, [loadFillSummary, loadGrid, readOnly, saving, toast]);

  // Klavye kısayolları: Escape, Ctrl/Cmd+Z (Geri Al), Alt+←/→ (sınıf geçiş), Alt+K (Kalan), Alt+U (Uyarılar)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCtxMenu(null);
        setArmedPlanId(null);
        setMovingCell(null);
        return;
      }
      if (editingPlan || exportOpen || notifyOpen || copyModalOpen || clearModalOpen || pendingConflict || miniTeacher) return;
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || t?.isContentEditable) return;

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'z' || e.key === 'Z')) {
        if (undoStackRef.current.length > 0 && !readOnly) {
          e.preventDefault();
          void handleUndo();
        }
      } else if (e.altKey && e.key === 'ArrowLeft' && linkedIdx > 0) {
        e.preventDefault();
        onSelectClassroom(linkedClasses[linkedIdx - 1].id);
      } else if (e.altKey && e.key === 'ArrowRight' && linkedIdx >= 0 && linkedIdx < linkedClasses.length - 1) {
        e.preventDefault();
        onSelectClassroom(linkedClasses[linkedIdx + 1].id);
      } else if (e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setPoolFilter((prev) => (prev === 'all' ? 'remaining' : 'all'));
      } else if (e.altKey && (e.key === 'u' || e.key === 'U') && warningCellCount > 0) {
        e.preventDefault();
        setWarnOnly((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    clearModalOpen,
    copyModalOpen,
    editingPlan,
    exportOpen,
    handleUndo,
    linkedClasses,
    linkedIdx,
    miniTeacher,
    notifyOpen,
    onSelectClassroom,
    pendingConflict,
    readOnly,
    warningCellCount,
  ]);

  const handleUnbind = (c: ClassLessonPlanClassroom) => {
    if (!termId || !activeCalendarId) return;
    modal.confirm({
      rootClassName: 'pk-portal',
      title: `${c.ad} bu programdan ayrılsın mı?`,
      content: 'Bu sınıfın seçili saat programındaki yerleşimleri pasife alınır.',
      okText: 'Ayır',
      okButtonProps: { danger: true },
      cancelText: 'Vazgeç',
      onOk: async () => {
        try {
          await unbindClassroomScheduleGrid({
            classroom_id: c.id,
            term_id: termId,
            weekly_cycle_id: activeCalendarId,
            force: true,
          });
          toast.show('info', 'Sınıf ayrıldı', c.ad);
          await onRefreshContext();
          setGrid(null);
        } catch (e) {
          toast.show('error', 'Ayrılamadı', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
        }
      },
    });
  };

  const handleToggleLock = async () => {
    if (!versionId) {
      toast.show('info', 'Sınıf bağlanmadı', 'Yayınlamadan önce en az bir sınıfı programa bağlayın.');
      return;
    }
    setSaving(true);
    try {
      const updated = versionLocked
        ? await unlockAcademicScheduleVersion(versionId)
        : await lockAcademicScheduleVersion(versionId);
      setProgram(updated);
      toast.show(
        'success',
        updated.is_locked ? 'Program yayınlandı' : 'Taslak moduna alındı',
        updated.is_locked ? 'Program kilitlendi ve görüntüleme ekranlarına yansıdı.' : 'Hücreler yeniden düzenlenebilir.',
      );
      await Promise.all([loadGrid(), onRefreshVersions()]);
    } catch (e) {
      toast.show('error', 'Durum değiştirilemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  };

  const handleBulkPublish = (lock: boolean) => {
    const targets = versions.filter((v) => v.is_locked !== lock);
    if (!targets.length) return;
    modal.confirm({
      rootClassName: 'pk-portal',
      title: lock
        ? `${targets.length} saat programı yayınlansın mı?`
        : `${targets.length} saat programı taslağa alınsın mı?`,
      content: lock
        ? 'Yayındaki programlar kilitlenir ve görüntüleme ekranlarına yansır.'
        : 'Programların kilidi açılır ve yeniden düzenlenebilir.',
      okText: lock ? 'Tümünü Yayınla' : 'Tümünü Taslağa Al',
      cancelText: 'Vazgeç',
      onOk: async () => {
        setSaving(true);
        try {
          for (const v of targets) {
            if (lock) await lockAcademicScheduleVersion(v.id);
            else await unlockAcademicScheduleVersion(v.id);
          }
          await Promise.all([loadVersion(), loadGrid(), onRefreshVersions()]);
          toast.show(
            'success',
            lock ? 'Tüm programlar yayınlandı' : 'Tüm programlar taslağa alındı',
            `${targets.length} program güncellendi.`,
          );
        } catch (e) {
          toast.show('error', 'Toplu işlem tamamlanamadı', e instanceof Error ? e.message : 'Hata oluştu.');
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const openConflictModalForPlace = (
    planId: number,
    targetCell: ScheduleGridCell,
    conflicts: TeacherConflictItem[],
  ) => {
    const plan = plansById.get(planId);
    const label = plan ? resolvePlanLessonDisplay(plan, hideLessonNumbers).label : 'Ders';
    setPendingConflict({
      kind: 'place',
      lessonLabel: label,
      teacherId: plan?.ogretmen ?? null,
      teacherName: plan?.ogretmen_ad || 'Öğretmen',
      targetLabel: formatTargetCellLabel(targetCell),
      conflicts,
      planId,
      targetCellId: targetCell.id,
    });
  };

  const openConflictModalForSwap = (
    sourceCellId: number,
    targetCell: ScheduleGridCell,
    conflicts: TeacherConflictItem[],
  ) => {
    const srcCell = cellById.get(sourceCellId);
    const srcPlan = srcCell?.class_lesson_plan_id
      ? plansById.get(srcCell.class_lesson_plan_id)
      : undefined;
    const lessonLabel = srcPlan
      ? resolvePlanLessonDisplay(srcPlan, hideLessonNumbers).label
      : srcCell?.lesson?.name || 'Ders';
    const teacherId = srcPlan?.ogretmen ?? srcCell?.teacher?.id ?? null;
    const teacherName = srcPlan?.ogretmen_ad || srcCell?.teacher?.name || 'Öğretmen';
    setPendingConflict({
      kind: 'swap',
      lessonLabel,
      teacherId,
      teacherName,
      targetLabel: formatTargetCellLabel(targetCell),
      conflicts,
      sourceCellId,
      targetCellId: targetCell.id,
    });
  };

  const placePlanInCell = async (planId: number, targetCell: ScheduleGridCell) => {
    if (readOnly || saving) return;
    const plan = plansById.get(planId);
    const hint = slotHints[String(targetCell.id)];
    if (
      hint?.level === 'conflict' &&
      hint.conflicts?.length &&
      plan?.ogretmen &&
      previewTeacherId === plan.ogretmen
    ) {
      openConflictModalForPlace(planId, targetCell, hint.conflicts);
      return;
    }

    setSaving(true);
    try {
      const res = await fillScheduleCell(targetCell.id, { class_lesson_plan_id: planId });
      const warnings = res.warnings || [];
      const label = plan ? resolvePlanLessonDisplay(plan, hideLessonNumbers).label : 'Ders';
      pushUndo({ kind: 'place', cellId: targetCell.id, label: `${label} yerleştirme` });
      const nextPlaced = (placedByPlan.get(planId) || 0) + 1;
      if (plan && nextPlaced >= plan.weekly_hours && armedPlanId === planId) {
        setArmedPlanId(null);
      }
      if (warnings.length > 0) {
        toast.show(
          'warning',
          'Yerleştirildi (uyarı var)',
          warnings.map((w) => w.message).join(' · '),
          { label: 'Geri Al', onClick: () => void handleUndo() },
        );
      }
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (err) {
      if (isPlacementConflictError(err)) {
        openConflictModalForPlace(planId, targetCell, err.conflicts);
      } else {
        toast.show('error', 'Yerleştirilemedi', err instanceof Error ? err.message : 'İşlem tamamlanamadı.');
      }
    } finally {
      setSaving(false);
    }
  };

  const clearSingleCell = async (cell: ScheduleGridCell) => {
    if (readOnly || saving) return;
    const prevPlanId = cell.class_lesson_plan_id;
    const label = cell.lesson?.name || 'Ders';
    setSaving(true);
    try {
      await clearScheduleCell(cell.id);
      if (prevPlanId) {
        pushUndo({ kind: 'clear', cellId: cell.id, planId: prevPlanId, label: `${label} kaldırma` });
        toast.show('info', 'Ders kaldırıldı', label, {
          label: 'Geri Al',
          onClick: () => void handleUndo(),
        });
      }
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (e) {
      toast.show('error', 'Temizlenemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  };

  const onDragEnd = () => {
    dragRef.current = null;
    setDragTeacherId(null);
    setDropTargetKey(null);
    setPoolDropActive(false);
    setTimeout(() => {
      suppressClickRef.current = false;
    }, 60);
  };

  const onPlanDragStart = (e: DragEvent, planId: number) => {
    const payload: DragPayload = { kind: 'plan', planId };
    dragRef.current = payload;
    setDragTeacherId(plansById.get(planId)?.ogretmen ?? null);
    writeDragPayload(e, payload);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const onCellDragStart = (e: DragEvent, cell: ScheduleGridCell) => {
    if (!cell.class_lesson_plan_id) return;
    suppressClickRef.current = true;
    const payload: DragPayload = {
      kind: 'cell',
      cellId: cell.id,
      planId: cell.class_lesson_plan_id,
    };
    dragRef.current = payload;
    setDragTeacherId(cell.teacher?.id ?? plansById.get(cell.class_lesson_plan_id)?.ogretmen ?? null);
    writeDragPayload(e, payload);
    e.dataTransfer.effectAllowed = 'move';
  };

  const onCellDragOver = (e: DragEvent, key: string) => {
    if (readOnly) return;
    e.preventDefault();
    setDropTargetKey(key);
  };

  const swapOrMoveCells = async (sourceCellId: number, targetCell: ScheduleGridCell) => {
    if (readOnly || saving || sourceCellId === targetCell.id) return;
    const isMove = targetCell.status !== 'FILLED';
    const hint = slotHints[String(targetCell.id)];
    const srcCell = cellById.get(sourceCellId);
    const srcTeacherId =
      srcCell?.teacher?.id ??
      (srcCell?.class_lesson_plan_id ? plansById.get(srcCell.class_lesson_plan_id)?.ogretmen : null) ??
      null;
    if (
      hint?.level === 'conflict' &&
      hint.conflicts?.length &&
      srcTeacherId &&
      previewTeacherId === srcTeacherId
    ) {
      openConflictModalForSwap(sourceCellId, targetCell, hint.conflicts);
      return;
    }

    setSaving(true);
    try {
      const res = await swapScheduleCells(sourceCellId, targetCell.id);
      const warnings = res.warnings || [];
      pushUndo({
        kind: 'swap',
        sourceCellId,
        targetCellId: targetCell.id,
        label: isMove ? 'Taşıma' : 'Yer değiştirme',
      });
      if (warnings.length > 0) {
        toast.show(
          'warning',
          isMove ? 'Taşındı (uyarı var)' : 'Yer değiştirildi (uyarı var)',
          warnings.map((w) => w.message).join(' · '),
          { label: 'Geri Al', onClick: () => void handleUndo() },
        );
      } else {
        toast.show(
          'success',
          isMove ? 'Ders taşındı' : 'Dersler yer değiştirdi',
          undefined,
          { label: 'Geri Al', onClick: () => void handleUndo() },
        );
      }
      setMovingCell(null);
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (err) {
      if (isPlacementConflictError(err)) {
        openConflictModalForSwap(sourceCellId, targetCell, err.conflicts);
      } else {
        toast.show(
          'error',
          isMove ? 'Taşınamadı' : 'Yer değiştirilemedi',
          err instanceof Error ? err.message : 'İşlem tamamlanamadı.',
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmConflictResolve = async () => {
    if (!pendingConflict || !termId || readOnly || resolvingConflict) return;
    setResolvingConflict(true);
    setSaving(true);
    try {
      if (pendingConflict.kind === 'place' && pendingConflict.planId) {
        const targetBefore = cellById.get(pendingConflict.targetCellId);
        const res = await fillScheduleCell(pendingConflict.targetCellId, {
          class_lesson_plan_id: pendingConflict.planId,
          resolve_conflicts: true,
        });
        const cleared = res.cleared_conflicts || [];
        const restoreItems: { cell_id: number; class_lesson_plan_id: number }[] = [];
        for (const c of cleared) {
          if (c.class_lesson_plan_id) {
            restoreItems.push({ cell_id: c.cell_id, class_lesson_plan_id: c.class_lesson_plan_id });
          }
        }
        const clearCellIds: number[] = [];
        if (targetBefore?.status === 'FILLED' && targetBefore.class_lesson_plan_id) {
          restoreItems.push({
            cell_id: targetBefore.id,
            class_lesson_plan_id: targetBefore.class_lesson_plan_id,
          });
        } else {
          clearCellIds.push(pendingConflict.targetCellId);
        }
        pushUndo({
          kind: 'restore_batch',
          termId,
          items: restoreItems,
          clearCellIds,
          label: `Çakışma çözümü · ${pendingConflict.lessonLabel}`,
        });
        const plan = plansById.get(pendingConflict.planId);
        const nextPlaced = (placedByPlan.get(pendingConflict.planId) || 0) + 1;
        if (plan && nextPlaced >= plan.weekly_hours && armedPlanId === pendingConflict.planId) {
          setArmedPlanId(null);
        }
        const removedSummary = cleared
          .map((c) => `${c.classroom_name} · ${c.lesson_name}`)
          .join(', ');
        toast.show(
          'success',
          'Çakışma çözüldü ve yerleştirildi',
          removedSummary ? `Kaldırılan: ${removedSummary}` : undefined,
          { label: 'Geri Al', onClick: () => void handleUndo() },
        );
      } else if (pendingConflict.kind === 'swap' && pendingConflict.sourceCellId) {
        const srcBefore = cellById.get(pendingConflict.sourceCellId);
        const tgtBefore = cellById.get(pendingConflict.targetCellId);
        const res = await swapScheduleCells(
          pendingConflict.sourceCellId,
          pendingConflict.targetCellId,
          { resolve_conflicts: true },
        );
        const cleared = res.cleared_conflicts || [];
        const restoreItems: { cell_id: number; class_lesson_plan_id: number }[] = [];
        const clearCellIds: number[] = [];
        if (srcBefore?.status === 'FILLED' && srcBefore.class_lesson_plan_id) {
          restoreItems.push({
            cell_id: srcBefore.id,
            class_lesson_plan_id: srcBefore.class_lesson_plan_id,
          });
        }
        if (tgtBefore?.status === 'FILLED' && tgtBefore.class_lesson_plan_id) {
          restoreItems.push({
            cell_id: tgtBefore.id,
            class_lesson_plan_id: tgtBefore.class_lesson_plan_id,
          });
        } else {
          clearCellIds.push(pendingConflict.targetCellId);
        }
        for (const c of cleared) {
          if (c.class_lesson_plan_id) {
            restoreItems.push({ cell_id: c.cell_id, class_lesson_plan_id: c.class_lesson_plan_id });
          }
        }
        pushUndo({
          kind: 'restore_batch',
          termId,
          items: restoreItems,
          clearCellIds,
          label: `Çakışma çözümü · ${pendingConflict.lessonLabel}`,
        });
        const removedSummary = cleared
          .map((c) => `${c.classroom_name} · ${c.lesson_name}`)
          .join(', ');
        toast.show(
          'success',
          'Çakışma çözüldü ve taşındı',
          removedSummary ? `Kaldırılan: ${removedSummary}` : undefined,
          { label: 'Geri Al', onClick: () => void handleUndo() },
        );
        setMovingCell(null);
      }
      setPendingConflict(null);
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (err) {
      toast.show(
        'error',
        'Çakışma çözülemedi',
        err instanceof Error ? err.message : 'İşlem tamamlanamadı.',
      );
    } finally {
      setResolvingConflict(false);
      setSaving(false);
    }
  };

  const onCellDrop = async (e: DragEvent, target: ScheduleGridCell) => {
    e.preventDefault();
    setDropTargetKey(null);
    if (readOnly) return;
    const payload = readDragPayload(e) ?? dragRef.current;
    dragRef.current = null;
    if (!payload) return;

    if (payload.kind === 'plan') {
      await placePlanInCell(payload.planId, target);
      return;
    }
    await swapOrMoveCells(payload.cellId, target);
  };

  const openCellContextMenu = (
    e: ReactMouseEvent,
    cell: ScheduleGridCell,
    dayName: string,
    timeLabel: string,
  ) => {
    if (readOnly) return;
    e.preventDefault();
    e.stopPropagation();
    const menuW = 264;
    const menuH = cell.status === 'FILLED' ? 320 : Math.min(340, 88 + remainingPlans.length * 42);
    const x = Math.max(10, Math.min(e.clientX, window.innerWidth - menuW - 10));
    const y = Math.max(10, Math.min(e.clientY, window.innerHeight - menuH - 10));
    setCtxMenu({ x, y, cell, dayName, timeLabel });
  };

  const onPoolDrop = async (e: DragEvent) => {
    e.preventDefault();
    setPoolDropActive(false);
    if (readOnly) return;
    const payload = readDragPayload(e) ?? dragRef.current;
    dragRef.current = null;
    if (!payload || payload.kind !== 'cell') return;
    setSaving(true);
    try {
      await clearScheduleCell(payload.cellId);
      pushUndo({
        kind: 'clear',
        cellId: payload.cellId,
        planId: payload.planId,
        label: 'Hücre temizleme',
      });
      toast.show('info', 'Ders havuza geri alındı', undefined, {
        label: 'Geri Al',
        onClick: () => void handleUndo(),
      });
      setHintRefreshTick((t) => t + 1);
      await Promise.all([loadGrid(), loadFillSummary()]);
    } catch (err) {
      toast.show('error', 'Hücre temizlenemedi', err instanceof Error ? err.message : 'İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  };

  const openPlanEditor = (plan: ClassLessonPlan) => {
    setEditingPlan(plan);
    setEditTeacherId(plan.ogretmen ?? null);
    setEditHours(plan.weekly_hours);
    setEditDisplayName(plan.gorunen_ad || '');
  };

  const editTeacherOptions = useMemo<AuraTeacherOption[]>(() => {
    const lessonName = editingPlan?.ders_ad || null;
    return [...teachers]
      .filter((t) => t.aktif_mi && !t.feshedildi)
      .sort((a, b) => a.tam_ad.localeCompare(b.tam_ad, 'tr'))
      .map((t) => ({
        id: t.id,
        name: t.tam_ad,
        branch: t.brans || '',
        load: hoursByTeacher.get(t.id) || 0,
        matched: Boolean(lessonName && isBranchMatch(lessonName, t.brans)),
        contractNote: contractNoteLabel(t.sozlesme_durumu),
      }));
  }, [editingPlan?.ders_ad, hoursByTeacher, teachers]);

  const handleSavePlanEdit = async () => {
    if (!editingPlan) return;
    setEditSaving(true);
    try {
      const cleanDisplay = editDisplayName.trim();
      await updateClassLessonPlan(editingPlan.id, {
        ogretmen: editTeacherId ?? null,
        weekly_hours: Math.max(1, Math.min(40, editHours || 1)),
        gorunen_ad: cleanDisplay,
      });
      emitClassLessonPlanChanged({
        planId: editingPlan.id,
        classroomId: editingPlan.sinif,
        termId,
      });
      setEditingPlan(null);
      await onRefreshPlans();
      await loadGrid();
      toast.show(
        'success',
        'Ders planı güncellendi',
        cleanDisplay || editingPlan.ders_gorunen_ad || editingPlan.ders_ad,
      );
    } catch (e) {
      toast.show('error', 'Güncellenemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    } finally {
      setEditSaving(false);
    }
  };

  const handleTogglePlanNumber = async (plan: ClassLessonPlan) => {
    if (!canWrite || termLocked) return;
    const stripped = stripTrailingLessonNumber(plan.ders_ad);
    const hasCustom = Boolean(plan.gorunen_ad?.trim());
    if (!hasCustom && !stripped.suffix) return;
    const nextValue = hasCustom ? '' : stripped.base;
    try {
      await updateClassLessonPlan(plan.id, { gorunen_ad: nextValue });
      emitClassLessonPlanChanged({
        planId: plan.id,
        classroomId: plan.sinif,
        termId,
      });
      await Promise.all([onRefreshPlans(), loadGrid()]);
      toast.show(
        'success',
        hasCustom ? 'Asıl ders adı gösteriliyor' : 'Ders numarası gizlendi',
        hasCustom ? plan.ders_ad : `${plan.ders_ad} → ${stripped.base}`,
        {
          label: 'Geri Al',
          onClick: () => {
            void updateClassLessonPlan(plan.id, { gorunen_ad: plan.gorunen_ad || '' }).then(
              async () => {
                emitClassLessonPlanChanged({
                  planId: plan.id,
                  classroomId: plan.sinif,
                  termId,
                });
                await Promise.all([onRefreshPlans(), loadGrid()]);
              },
            );
          },
        },
      );
    } catch (e) {
      toast.show('error', 'Güncellenemedi', e instanceof Error ? e.message : 'İşlem tamamlanamadı.');
    }
  };

  const shareMenuItems: MenuProps['items'] = [
    {
      key: 'export',
      label: (
        <div className="pk-share-item">
          <span className="pk-share-ico is-blue" aria-hidden>
            <DownloadOutlined />
          </span>
          <span className="pk-share-text">
            <strong>Programı İndir</strong>
            <span>Excel, PDF veya CSV olarak dışa aktar</span>
          </span>
        </div>
      ),
      onClick: () => setExportOpen(true),
    },
    {
      key: 'notify',
      label: (
        <div className="pk-share-item">
          <span className="pk-share-ico is-green" aria-hidden>
            <SendOutlined />
          </span>
          <span className="pk-share-text">
            <strong>WhatsApp ile Gönder</strong>
            <span>Veli ve öğrencilere PDF programı ilet</span>
          </span>
        </div>
      ),
      onClick: () => setNotifyOpen(true),
    },
  ];

  const handleBulkClearSuccess = async (
    result: ClearPlacementsResult,
    scopeLabel: string,
    clearedClassroomIds?: number[],
  ) => {
    if (result.previous_placements.length > 0 && termId && versionId) {
      pushUndo({
        kind: 'restore_batch',
        termId,
        items: result.previous_placements,
        clearVersionId: versionId,
        clearClassroomIds: clearedClassroomIds,
        clearAllInVersion: !clearedClassroomIds,
        label: `Toplu temizleme · ${scopeLabel}`,
      });
    }
    setArmedPlanId(null);
    setMovingCell(null);
    setHintRefreshTick((t) => t + 1);
    toast.show(
      'info',
      'Yerleşimler temizlendi',
      `${result.cleared_classrooms} sınıftan ${result.cleared} ders boşaltıldı.`,
      result.previous_placements.length > 0
        ? { label: 'Geri Al', onClick: () => void handleUndo() }
        : undefined,
    );
    await Promise.all([loadGrid(), loadFillSummary()]);
  };

  const handleCopySuccess = async (result: CopyClassroomPlacementsResult, sourceName: string) => {
    if (selectedClassroom && result.previous_placements.length > 0 && versionId && termId) {
      pushUndo({
        kind: 'restore_batch',
        termId,
        items: result.previous_placements,
        clearVersionId: versionId,
        clearClassroomIds: [selectedClassroom.id],
        label: `${sourceName} → ${selectedClassroom.ad} kopyalama`,
      });
    }
    setHintRefreshTick((t) => t + 1);
    const notes: string[] = [`${result.copied} ders kopyalandı`];
    if (result.skipped_conflicts.length) {
      notes.push(`${result.skipped_conflicts.length} çakışma atlandı`);
    }
    if (result.skipped_no_plan.length) {
      notes.push(`${result.skipped_no_plan.length} ders hedef planda yok`);
    }
    if (result.skipped_limit.length) {
      notes.push(`${result.skipped_limit.length} saat limiti doluydu`);
    }
    toast.show(
      result.skipped_conflicts.length || result.skipped_no_plan.length ? 'warning' : 'success',
      `${sourceName} düzeni uygulandı`,
      notes.join(' · '),
      result.previous_placements.length > 0
        ? { label: 'Geri Al', onClick: () => void handleUndo() }
        : undefined,
    );
    await Promise.all([loadGrid(), loadFillSummary()]);
  };

  return (
    <>
      {/* Üst Aura Kontrol Paneli */}
      <section className="pk-aura-panel pk-s3-bar" aria-label="Program kontrolleri">
        <div className="pk-s3-bar-top">
          <div
            ref={calStripRef}
            className="pk-s3-cal-strip"
            role="tablist"
            aria-label="Saat programı"
            onWheel={handleHorizontalWheel}
          >
            {activeCalendars.map((c) => {
              const active = c.id === activeCalendarId;
              const ver = versionByCalendar.get(c.id);
              const locked = Boolean(ver?.is_locked);
              return (
                <button
                  key={c.id}
                  type="button"
                  role="tab"
                  className={`pk-s3-cal-pill${active ? ' is-on' : ''}`}
                  aria-selected={active}
                  title={locked ? 'Yayında (kilitli)' : ver ? 'Taslak' : undefined}
                  onClick={() => onSelectCalendar(c.id)}
                >
                  {locked && <LockOutlined className="pk-cal-lock-ico" aria-hidden />}
                  <span>{c.name}</span>
                  {c.total_lesson_count > 0 && <em>{c.total_lesson_count}</em>}
                </button>
              );
            })}
          </div>

          <div className="pk-s3-actions">
            <span
              className={`pk-s3-status${
                termLocked ? ' is-locked' : versionLocked ? ' is-pub' : ''
              }`}
            >
              {termLocked ? (
                <>
                  <LockOutlined /> Dönem Kilitli
                </>
              ) : versionLocked ? (
                <>
                  <LockOutlined /> Yayında
                </>
              ) : (
                <>
                  <UnlockOutlined /> Taslak
                </>
              )}
            </span>

            {!termLocked && canWrite && (
              <button
                type="button"
                className={`pk-aura-btn pk-aura-btn-sm ${
                  versionLocked ? 'pk-aura-btn-ghost' : 'pk-aura-btn-primary'
                }`}
                disabled={!versionId || saving}
                onClick={() => void handleToggleLock()}
              >
                {versionLocked ? <UnlockOutlined /> : <LockOutlined />}
                <span>{versionLocked ? 'Taslağa Al' : 'Yayınla'}</span>
              </button>
            )}

            <Dropdown
              rootClassName="pk-portal pk-share-dropdown"
              menu={{ items: shareMenuItems }}
              trigger={['click']}
              placement="bottomRight"
              disabled={!versionId}
            >
              <button
                type="button"
                className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                disabled={!versionId}
              >
                <DownloadOutlined />
                <span>Paylaş / İndir</span>
              </button>
            </Dropdown>

            <Tooltip title="Yenile">
              <button
                type="button"
                className="pk-s2-icon-btn"
                aria-label="Programı yenile"
                onClick={() => {
                  void loadVersion();
                  void loadGrid();
                  void onRefreshPlans();
                }}
              >
                <ReloadOutlined />
              </button>
            </Tooltip>

            {canWrite && !termLocked && (
              <IzgaraActionsMenu
                readOnly={readOnly}
                canWrite={canWrite}
                termLocked={termLocked}
                saving={saving}
                versionId={versionId}
                isLinked={isLinked}
                selectedClassroom={selectedClassroom}
                activeCalendar={activeCalendar}
                linkedCount={linkedClasses.length}
                filledCount={filledCount}
                totalCount={totalCount}
                totalFilledInCycle={totalFilledInCycle}
                undoDepth={undoDepth}
                versions={versions}
                onCopyFromClass={() => setCopyModalOpen(true)}
                onEditHours={onGoToStep1}
                onUndo={() => void handleUndo()}
                onBulkPublish={handleBulkPublish}
                onOpenClearModal={() => setClearModalOpen(true)}
                onUnbindClass={() => selectedClassroom && handleUnbind(selectedClassroom)}
              />
            )}
          </div>
        </div>

        {/* Alt Satır: Sınıf Hap Şeridi + Renklendirme */}
        <div className="pk-s3-bar-sub">
          <div className="pk-s3-class-nav">
            <button
              type="button"
              className="pk-s2-icon-btn"
              aria-label="Önceki sınıf"
              disabled={linkedIdx <= 0}
              onClick={() => linkedIdx > 0 && onSelectClassroom(linkedClasses[linkedIdx - 1].id)}
            >
              <LeftOutlined />
            </button>

            <div
              ref={classPillsRef}
              className="pk-s3-class-pills"
              role="tablist"
              aria-label="Bağlı sınıflar"
              onWheel={handleHorizontalWheel}
            >
              {linkedClasses.length === 0 ? (
                <span className="pk-s3-empty-inline">Bu programa bağlı sınıf yok.</span>
              ) : (
                linkedClasses.map((c) => {
                  const active = c.id === selectedClassroomId;
                  const cnt = fillCounts[String(c.id)];
                  const full = Boolean(cnt && cnt.total > 0 && cnt.filled >= cnt.total);
                  const partial = Boolean(cnt && cnt.filled > 0 && cnt.filled < cnt.total);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="tab"
                      className={`pk-s3-class-pill${active ? ' is-on' : ''}`}
                      aria-selected={active}
                      title={cnt ? `${cnt.filled}/${cnt.total} saat dolu` : undefined}
                      onClick={() => onSelectClassroom(c.id)}
                    >
                      {cnt && cnt.total > 0 && (
                        <span
                          className={`pk-class-dot${full ? ' is-full' : partial ? ' is-partial' : ''}`}
                          aria-hidden
                        />
                      )}
                      <span>{c.ad}</span>
                      {cnt && cnt.total > 0 && !full && (
                        <em className="pk-class-ratio">
                          {cnt.filled}/{cnt.total}
                        </em>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <button
              type="button"
              className="pk-s2-icon-btn"
              aria-label="Sonraki sınıf"
              disabled={linkedIdx < 0 || linkedIdx >= linkedClasses.length - 1}
              onClick={() =>
                linkedIdx >= 0 &&
                linkedIdx < linkedClasses.length - 1 &&
                onSelectClassroom(linkedClasses[linkedIdx + 1].id)
              }
            >
              <RightOutlined />
            </button>
          </div>

          <div className="pk-s3-bar-sub-right">
            <button
              type="button"
              className={`pk-toggle-chip${hideLessonNumbers ? ' is-on' : ''}`}
              aria-pressed={hideLessonNumbers}
              title="Biyoloji-1 / Biyoloji-2 gibi derslerde sondaki 1/2 sayılarını gizle"
              onClick={() => setHideLessonNumbers(!hideLessonNumbers)}
            >
              <span>1/2 gizle</span>
            </button>

            <div className="pk-pill-tabs pk-pill-tabs--sm" role="group" aria-label="Renklendirme">
            {([
              ['ders', 'Ders'],
              ['ogretmen', 'Öğretmen'],
              ['none', 'Nötr'],
            ] as const).map(([val, label]) => (
              <button
                key={val}
                type="button"
                className={colorBy === val ? 'is-on' : ''}
                aria-pressed={colorBy === val}
                onClick={() => {
                  setColorBy(val);
                  setScheduleColorBy(val);
                }}
              >
                {label}
              </button>
            ))}
            </div>
          </div>
        </div>
      </section>

      {gridError && <Alert type="error" showIcon message={gridError} />}

      {contractlessTeachers.length > 0 && !contractBannerDismissed && (
        <div className="pk-info-strip" role="status">
          <InfoCircleOutlined className="pk-info-strip-ico" />
          <span className="pk-info-strip-text">
            Bu programda <strong>{contractlessTeachers.length}</strong> öğretmenin aktif sözleşmesi yok (
            {contractlessTeachers.slice(0, 4).join(', ')}
            {contractlessTeachers.length > 4 ? ` +${contractlessTeachers.length - 4}` : ''}).
          </span>
          <Link href="/admin/personel/sozlesmeler" className="pk-info-strip-link">
            Sözleşmelere git
          </Link>
          <button
            type="button"
            className="pk-info-strip-close"
            aria-label="Uyarıyı gizle"
            onClick={() => setContractBannerDismissed(true)}
          >
            <CloseOutlined />
          </button>
        </div>
      )}

      {/* 2 Bölümlü Ferah Aura Çalışma Alanı: Ders Havuzu + Geniş Izgara */}
      <div className="pk-s3-stage">
        <IzgaraLessonPool
          readOnly={readOnly}
          isLinked={isLinked}
          canWrite={canWrite}
          termLocked={termLocked}
          saving={saving}
          selectedClassroom={selectedClassroom}
          classPlansCount={classPlans.length}
          visiblePlans={visiblePlans}
          placedByPlan={placedByPlan}
          poolFilter={poolFilter}
          remainingPlanCount={remainingPlanCount}
          poolDropActive={poolDropActive}
          armedPlan={armedPlan}
          armedPlanId={armedPlanId}
          movingCell={movingCell}
          colorBy={colorBy}
          hideLessonNumbers={hideLessonNumbers}
          onSetPoolFilter={setPoolFilter}
          onSetPoolDropActive={setPoolDropActive}
          onPoolDrop={(e) => void onPoolDrop(e)}
          onCancelMoving={() => setMovingCell(null)}
          onCancelArmed={() => setArmedPlanId(null)}
          onToggleArmed={(planId) => {
            setMovingCell(null);
            setArmedPlanId((prev) => (prev === planId ? null : planId));
          }}
          onPlanDragStart={onPlanDragStart}
          onDragEnd={onDragEnd}
          onTogglePlanNumber={(plan) => void handleTogglePlanNumber(plan)}
          onEditPlan={openPlanEditor}
          onPrev={onPrev}
        />

        <IzgaraScheduleTable
          readOnly={readOnly}
          loading={loading}
          saving={saving}
          hasGrid={hasGrid}
          isLinked={isLinked}
          selectedClassroom={selectedClassroom}
          activeCalendar={activeCalendar}
          grid={grid}
          gridRows={gridRows}
          cellMap={cellMap}
          plansById={plansById}
          filledCount={filledCount}
          totalCount={totalCount}
          fillPct={fillPct}
          warningCellCount={warningCellCount}
          warnOnly={warnOnly}
          armedPlan={armedPlan}
          movingCell={movingCell}
          colorBy={colorBy}
          hideLessonNumbers={hideLessonNumbers}
          dropTargetKey={dropTargetKey}
          slotHints={slotHints}
          suppressClickRef={suppressClickRef}
          onToggleWarnOnly={() => setWarnOnly((prev) => !prev)}
          onCancelSelection={() => {
            setArmedPlanId(null);
            setMovingCell(null);
          }}
          onGoToStep1={onGoToStep1}
          onCellDragStart={onCellDragStart}
          onDragEnd={onDragEnd}
          onCellDragOver={onCellDragOver}
          onCellDragLeave={(key) => setDropTargetKey((prev) => (prev === key ? null : prev))}
          onCellDrop={(e, cell) => void onCellDrop(e, cell)}
          onOpenContextMenu={openCellContextMenu}
          onSwapOrMove={(sourceCellId, targetCell) => void swapOrMoveCells(sourceCellId, targetCell)}
          onPlacePlan={(planId, targetCell) => void placePlanInCell(planId, targetCell)}
          onClearCell={(cell) => void clearSingleCell(cell)}
          onOpenMiniTeacher={(teacher) => setMiniTeacher(teacher)}
        />
      </div>

      {/* Tek Sade Alt Akış Çubuğu */}
      <div className="pk-step-footer">
        <button type="button" className="pk-aura-btn pk-aura-btn-ghost" onClick={onPrev}>
          <ArrowLeftOutlined />
          <span>Sınıf &amp; Öğretmen</span>
        </button>
        {undoDepth > 0 && !readOnly && (
          <button
            type="button"
            className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
            disabled={saving}
            onClick={() => void handleUndo()}
          >
            <UndoOutlined />
            <span>Geri Al</span>
          </button>
        )}
      </div>

      <IzgaraPlanEditDrawer
        editingPlan={editingPlan}
        selectedClassroomName={selectedClassroom?.ad || 'Sınıf'}
        editDisplayName={editDisplayName}
        editTeacherId={editTeacherId}
        editHours={editHours}
        editSaving={editSaving}
        editTeacherOptions={editTeacherOptions}
        onChangeDisplayName={setEditDisplayName}
        onChangeTeacherId={setEditTeacherId}
        onChangeHours={setEditHours}
        onClose={() => setEditingPlan(null)}
        onSave={() => void handleSavePlanEdit()}
      />

      <ScheduleExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        termId={termId}
        versionId={versionId}
        currentClassroomId={selectedClassroomId}
        classrooms={linkedClasses}
      />

      <ScheduleNotifyModal
        open={notifyOpen}
        onClose={() => setNotifyOpen(false)}
        termId={termId}
        versionId={versionId}
        currentClassroomId={selectedClassroomId}
        classrooms={linkedClasses}
      />

      <CopyPlacementsModal
        open={copyModalOpen}
        termId={termId}
        weeklyCycleId={activeCalendarId}
        targetClassroom={selectedClassroom}
        linkedClasses={linkedClasses}
        fillCounts={fillCounts}
        onClose={() => setCopyModalOpen(false)}
        onSuccess={handleCopySuccess}
        onError={(msg) => toast.show('error', 'Kopyalanamadı', msg)}
      />

      <ClearPlacementsModal
        open={clearModalOpen}
        termId={termId}
        weeklyCycleId={activeCalendarId}
        calendarName={activeCalendar?.name || ''}
        versionId={versionId}
        selectedClassroom={selectedClassroom}
        linkedClasses={linkedClasses}
        fillCounts={fillCounts}
        onClose={() => setClearModalOpen(false)}
        onSuccess={handleBulkClearSuccess}
        onError={(msg) => toast.show('error', 'Temizlenemedi', msg)}
      />

      <ConflictResolveModal
        pending={pendingConflict}
        submitting={resolvingConflict}
        onClose={() => setPendingConflict(null)}
        onConfirm={() => void handleConfirmConflictResolve()}
        onViewTeacher={(teacher) => setMiniTeacher(teacher)}
      />

      <TeacherMiniScheduleDrawer
        open={Boolean(miniTeacher)}
        teacherId={miniTeacher?.id ?? null}
        teacherName={miniTeacher?.name || ''}
        termId={termId}
        hideLessonNumbers={hideLessonNumbers}
        onClose={() => setMiniTeacher(null)}
      />

      {ctxMenu && (
        <IzgaraContextMenu
          ctxMenu={ctxMenu}
          ctxMenuRef={ctxMenuRef}
          plansById={plansById}
          placedByPlan={placedByPlan}
          remainingPlans={remainingPlans}
          armedPlan={armedPlan}
          movingCell={movingCell}
          hideLessonNumbers={hideLessonNumbers}
          onClose={() => setCtxMenu(null)}
          onStartMove={(state) => {
            setArmedPlanId(null);
            setMovingCell(state);
          }}
          onOpenMiniTeacher={(teacher) => setMiniTeacher(teacher)}
          onArmPlan={(planId) => {
            setMovingCell(null);
            setArmedPlanId(planId);
          }}
          onTogglePlanNumber={(plan) => void handleTogglePlanNumber(plan)}
          onEditPlan={(plan) => openPlanEditor(plan)}
          onClearCell={(cell) => void clearSingleCell(cell)}
          onSwapOrMove={(sourceCellId, targetCell) => void swapOrMoveCells(sourceCellId, targetCell)}
          onPlacePlan={(planId, targetCell) => void placePlanInCell(planId, targetCell)}
        />
      )}

      {toast.node}
    </>
  );
}
