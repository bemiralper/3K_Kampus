'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Button,
  Checkbox,
  Drawer,
  Dropdown,
  Input,
  InputNumber,
  Popover,
  Spin,
  Switch,
  Tooltip,
} from 'antd';
import type { MenuProps } from 'antd';
import {
  CalendarOutlined,
  CloseOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExclamationCircleFilled,
  MoreOutlined,
  PlusOutlined,
  ThunderboltOutlined,
  WarningFilled,
} from '@ant-design/icons';
import {
  ensureClassroomScheduleGrid,
  fetchScheduleTemplate,
  syncWorkCalendarBoard,
  unbindClassroomScheduleGrid,
  WorkCalendarBoardSyncError,
  type ClassLessonPlanClassroom,
  type ProgramTipi,
  type TimeSlot,
  type WorkCalendar,
} from '@/lib/academic-api';
import { PROGRAM_TIPI_OPTIONS, programTipiMeta } from '@/components/akademik/program-tipi';
import { trIncludes } from '@/lib/text-format';
import ClockField, { InlineTimeInput } from './ClockField';
import type { ProgramToastTone } from './ProgramToast';

const DAYS: { dow: number; short: string; label: string }[] = [
  { dow: 0, short: 'Pzt', label: 'Pazartesi' },
  { dow: 1, short: 'Sal', label: 'Salı' },
  { dow: 2, short: 'Çar', label: 'Çarşamba' },
  { dow: 3, short: 'Per', label: 'Perşembe' },
  { dow: 4, short: 'Cum', label: 'Cuma' },
  { dow: 5, short: 'Cmt', label: 'Cumartesi' },
  { dow: 6, short: 'Paz', label: 'Pazar' },
];

const DAY_PRESETS: { label: string; days: number[] }[] = [
  { label: 'Hafta İçi', days: [0, 1, 2, 3, 4] },
  { label: 'Hafta Sonu', days: [5, 6] },
  { label: 'Pzt–Cmt', days: [0, 1, 2, 3, 4, 5] },
  { label: 'Tüm Hafta', days: [0, 1, 2, 3, 4, 5, 6] },
];

type SlotDraft = {
  key: string;
  /** Kayıtlı TimeSlot id'si — güncellemelerde FK bağlarını korumak için tutulur */
  id?: number;
  start: string;
  end: string;
};

type DayDraft = {
  enabled: boolean;
  slots: SlotDraft[];
};

type WeekDraft = Record<number, DayDraft>;

let localKeySeq = 1;
function nextKey(): string {
  return `slot-${localKeySeq++}`;
}

function emptyWeek(): WeekDraft {
  const w: WeekDraft = {};
  for (const d of DAYS) w[d.dow] = { enabled: false, slots: [] };
  return w;
}

function toMinutes(hm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(hm || '');
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

function fromMinutes(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function buildGeneratedSlots(opts: {
  startTime: string;
  lessonDuration: number;
  breakDuration: number;
  lessonCount: number;
  lunchEnabled: boolean;
  lunchAfter: number;
  lunchDuration: number;
}): SlotDraft[] {
  const out: SlotDraft[] = [];
  let cursor = toMinutes(opts.startTime);
  if (cursor < 0) cursor = 9 * 60;
  for (let i = 1; i <= opts.lessonCount; i += 1) {
    const end = cursor + opts.lessonDuration;
    if (end > 23 * 60 + 59) break;
    out.push({ key: nextKey(), start: fromMinutes(cursor), end: fromMinutes(end) });
    if (i === opts.lessonCount) break;
    cursor = end;
    if (opts.lunchEnabled && i === opts.lunchAfter) {
      cursor += opts.lunchDuration;
    } else {
      cursor += opts.breakDuration;
    }
  }
  return out;
}

type BoardNotice = {
  tone: 'error' | 'warning';
  title: string;
  description: string;
  field?: 'name' | 'days';
  dayOfWeek?: number | null;
};

function sanitizeSaveError(err: unknown): BoardNotice {
  if (err instanceof WorkCalendarBoardSyncError) {
    return {
      tone: 'error',
      title: err.title,
      description: err.message,
      field: err.field === 'name' || err.field === 'days' ? err.field : undefined,
      dayOfWeek: err.dayOfWeek,
    };
  }
  const raw = err instanceof Error ? err.message : '';
  if (/şablon/i.test(raw) && /zaten var/i.test(raw)) {
    return {
      tone: 'error',
      title: 'Aynı adla kayıtlı bir saat grubu var',
      description: 'Değişiklikleriniz uygulanmadı. Sayfayı yenileyip tekrar kaydedin.',
    };
  }
  if (/sırada bir ders saati zaten mevcut/i.test(raw)) {
    return {
      tone: 'error',
      title: 'Saat sırası çakıştı',
      description: 'Değişiklikleriniz uygulanmadı. Sayfayı yenileyip tekrar deneyin.',
    };
  }
  return {
    tone: 'error',
    title: 'Program kaydedilemedi',
    description: raw || 'Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin.',
  };
}

function sameDays(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((d) => set.has(d));
}

function normalizeHm(v: string | null | undefined): string {
  return (v || '').slice(0, 5);
}

type BreakRange = { start: number; end: number; label: string };

function findGapBreak(
  prevEndHm: string,
  currStartHm: string,
  dayBreaks: BreakRange[],
): { label: string; minutes: number; isLunch: boolean } | null {
  const prevEnd = toMinutes(prevEndHm);
  const currStart = toMinutes(currStartHm);
  if (prevEnd < 0 || currStart < 0 || currStart <= prevEnd) return null;
  const gap = currStart - prevEnd;
  // Açık LUNCH_BREAK kaydı varsa onu kullan
  const explicit = dayBreaks.find((b) => b.start >= prevEnd - 5 && b.end <= currStart + 5);
  if (explicit) {
    return { label: explicit.label || 'Öğle Arası', minutes: gap, isLunch: true };
  }
  // 30+ dakikalık öğle saati boşluklarını otomatik Öğle Arası olarak göster
  if (gap >= 30 && prevEnd >= 10 * 60 && currStart <= 16 * 60) {
    return { label: 'Öğle Arası', minutes: gap, isLunch: true };
  }
  if (gap >= 30) {
    return { label: 'Ara', minutes: gap, isLunch: false };
  }
  return null;
}

type Props = {
  open: boolean;
  editing: WorkCalendar | null;
  focusSection?: 'hours' | 'classes';
  calendars: WorkCalendar[];
  termId: number | null;
  classrooms: ClassLessonPlanClassroom[];
  canWrite: boolean;
  onClose: () => void;
  onSaved: (calendarId: number) => Promise<void>;
  onNotify: (tone: ProgramToastTone, title: string, description?: string) => void;
};

export default function ZamanYapisiBoardDrawer({
  open,
  editing,
  focusSection = 'hours',
  calendars,
  termId,
  classrooms,
  canWrite,
  onClose,
  onSaved,
  onNotify,
}: Props) {
  const { modal } = App.useApp();
  const boardTopRef = useRef<HTMLDivElement | null>(null);
  const classesSectionRef = useRef<HTMLElement | null>(null);
  const [cloneSourceId, setCloneSourceId] = useState<number | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<BoardNotice | null>(null);
  const [name, setName] = useState('');
  const [programTipi, setProgramTipi] = useState<ProgramTipi>('GRUP');
  const [isDefault, setIsDefault] = useState(false);
  const [week, setWeek] = useState<WeekDraft>(() => emptyWeek());
  const [dayLunchBreaks, setDayLunchBreaks] = useState<Record<number, BreakRange[]>>({});

  // Otomatik doldurma paneli (hedef gün seçimli)
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoTargetDays, setAutoTargetDays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [autoStart, setAutoStart] = useState('09:00');
  const [autoLessonDur, setAutoLessonDur] = useState(40);
  const [autoBreakDur, setAutoBreakDur] = useState(10);
  const [autoCount, setAutoCount] = useState(8);
  const [autoLunch, setAutoLunch] = useState(true);
  const [autoLunchAfter, setAutoLunchAfter] = useState(4);
  const [autoLunchDur, setAutoLunchDur] = useState(45);

  // Kopyalama popover durumu
  const [copySourceDow, setCopySourceDow] = useState<number | null>(null);
  const [copyTargets, setCopyTargets] = useState<number[]>([]);

  // Kullanılan sınıflar
  const [selectedClassIds, setSelectedClassIds] = useState<number[]>([]);
  const [initialClassIds, setInitialClassIds] = useState<number[]>([]);
  const [classSearch, setClassSearch] = useState('');
  const [showOtherClasses, setShowOtherClasses] = useState(false);

  // Tekrar denemede aynı takvimi güncellemek için (sınıf bağlama başarısız olursa)
  const [savedCalendarId, setSavedCalendarId] = useState<number | null>(null);

  const showNotice = useCallback((next: BoardNotice) => {
    setNotice(next);
    window.requestAnimationFrame(() => {
      boardTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const clearNoticeIfField = useCallback((field?: 'name' | 'days', dow?: number) => {
    setNotice((prev) => {
      if (!prev) return null;
      if (!field) return null;
      if (prev.field === field && (dow === undefined || prev.dayOfWeek == null || prev.dayOfWeek === dow)) {
        return null;
      }
      return prev;
    });
  }, []);

  const activeCopySources = useMemo(
    () => calendars.filter((c) => c.is_active && (c.total_lesson_count ?? 0) > 0),
    [calendars],
  );

  const loadForEdit = useCallback(async (cal: WorkCalendar, opts?: { stripIds?: boolean }) => {
    const stripIds = Boolean(opts?.stripIds);
    setLoading(true);
    try {
      const tplIds = Array.from(
        new Set(
          (cal.days || [])
            .filter((d) => d.is_active && d.schedule_template)
            .map((d) => d.schedule_template!),
        ),
      );
      const tplMap: Record<number, TimeSlot[]> = {};
      await Promise.all(
        tplIds.map(async (id) => {
          try {
            const detail = await fetchScheduleTemplate(id);
            tplMap[id] = detail.time_slots || [];
          } catch {
            tplMap[id] = [];
          }
        }),
      );

      const nextWeek = emptyWeek();
      const nextBreaks: Record<number, BreakRange[]> = {};
      for (const d of cal.days || []) {
        const tId = d.schedule_template ?? null;
        if (!d.is_active) {
          nextWeek[d.day_of_week] = { enabled: false, slots: [] };
          continue;
        }
        const rawSlots = tId ? tplMap[tId] || [] : [];
        const lessonSlots = rawSlots
          .filter((s) => s.slot_type === 'LESSON' && s.is_active !== false)
          .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time) || a.order - b.order)
          .map((s) => ({
            key: stripIds ? nextKey() : `existing-${d.day_of_week}-${s.id}`,
            ...(stripIds ? {} : { id: s.id }),
            start: normalizeHm(s.start_time_display || s.start_time),
            end: normalizeHm(s.end_time_display || s.end_time),
          }));
        nextBreaks[d.day_of_week] = rawSlots
          .filter((s) => s.slot_type === 'LUNCH_BREAK' && s.is_active !== false)
          .map((s) => ({
            start: toMinutes(s.start_time_display || s.start_time),
            end: toMinutes(s.end_time_display || s.end_time),
            label: s.name || 'Öğle Arası',
          }))
          .filter((b) => b.start >= 0 && b.end > b.start);
        nextWeek[d.day_of_week] = { enabled: true, slots: lessonSlots };
      }

      setWeek(nextWeek);
      setDayLunchBreaks(nextBreaks);
      if (stripIds) {
        onNotify('info', `${cal.name} saatleri kopyalandı`, 'İstediğiniz gibi düzenleyip kaydedebilirsiniz.');
      }
    } catch {
      showNotice({
        tone: 'error',
        title: 'Mevcut saatler okunamadı',
        description: 'Pencereyi kapatıp tekrar açmayı veya sayfayı yenilemeyi deneyin.',
      });
    } finally {
      setLoading(false);
    }
  }, [onNotify, showNotice]);

  useEffect(() => {
    if (!open || loading || focusSection !== 'classes') return;
    const t = window.setTimeout(() => {
      classesSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
    return () => window.clearTimeout(t);
  }, [open, loading, focusSection]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setAutoOpen(false);
    setCopySourceDow(null);
    setCopyTargets([]);
    setClassSearch('');
    setShowOtherClasses(false);
    setSavedCalendarId(null);
    setCloneSourceId(null);

    if (editing) {
      setName(editing.name);
      setProgramTipi(editing.program_tipi || 'GRUP');
      setIsDefault(Boolean(editing.is_default));
      const bound = classrooms
        .filter((c) => (c.weekly_cycle_ids || []).includes(editing.id))
        .map((c) => c.id);
      setSelectedClassIds(bound);
      setInitialClassIds(bound);
      void loadForEdit(editing);
    } else {
      const sample = buildGeneratedSlots({
        startTime: '09:00',
        lessonDuration: 40,
        breakDuration: 10,
        lessonCount: 6,
        lunchEnabled: true,
        lunchAfter: 4,
        lunchDuration: 40,
      });
      const w = emptyWeek();
      [0, 1, 2, 3, 4].forEach((dow) => {
        w[dow] = {
          enabled: true,
          slots: sample.map((s) => ({ key: nextKey(), start: s.start, end: s.end })),
        };
      });
      setName('');
      setProgramTipi('GRUP');
      setIsDefault(calendars.filter((c) => c.is_active).length === 0);
      setWeek(w);
      setDayLunchBreaks({});
      setSelectedClassIds([]);
      setInitialClassIds([]);
      setLoading(false);
    }
  }, [open, editing, calendars, classrooms, loadForEdit]);

  const activeDays = useMemo(
    () => DAYS.filter((d) => week[d.dow]?.enabled).map((d) => d.dow),
    [week],
  );

  const totalLessonsPerWeek = useMemo(
    () => activeDays.reduce((sum, dow) => sum + (week[dow]?.slots.length || 0), 0),
    [activeDays, week],
  );

  const invalidSlotKeys = useMemo(() => {
    const bad = new Set<string>();
    for (const dow of activeDays) {
      for (const s of week[dow]?.slots || []) {
        const st = toMinutes(s.start);
        const en = toMinutes(s.end);
        if (st < 0 || en < 0 || en <= st) bad.add(s.key);
      }
    }
    return bad;
  }, [activeDays, week]);

  const overlapSlotKeys = useMemo(() => {
    const overlap = new Set<string>();
    for (const dow of activeDays) {
      const sorted = [...(week[dow]?.slots || [])]
        .filter((s) => toMinutes(s.start) >= 0 && toMinutes(s.end) > toMinutes(s.start))
        .sort((a, b) => toMinutes(a.start) - toMinutes(b.start) || toMinutes(a.end) - toMinutes(b.end));
      for (let i = 1; i < sorted.length; i += 1) {
        if (toMinutes(sorted[i].start) < toMinutes(sorted[i - 1].end)) {
          overlap.add(sorted[i - 1].key);
          overlap.add(sorted[i].key);
        }
      }
    }
    return overlap;
  }, [activeDays, week]);

  const filteredClassrooms = useMemo(() => {
    const q = classSearch.trim();
    const list = [...classrooms].sort((a, b) => a.ad.localeCompare(b.ad, 'tr'));
    if (!q) return list;
    return list.filter((c) =>
      trIncludes([c.ad, c.sinif_seviyesi_ad, c.alan_ad].filter(Boolean).join(' '), q),
    );
  }, [classrooms, classSearch]);

  const otherOwnerByClassId = useMemo(() => {
    const activeById = new Map<number, WorkCalendar>();
    for (const cal of calendars) {
      if (cal.is_active) activeById.set(cal.id, cal);
    }
    const map = new Map<number, WorkCalendar>();
    for (const c of classrooms) {
      const otherCycleId = (c.weekly_cycle_ids || []).find(
        (cid) => activeById.has(cid) && (!editing || cid !== editing.id),
      );
      if (otherCycleId != null) {
        map.set(c.id, activeById.get(otherCycleId)!);
      }
    }
    return map;
  }, [calendars, classrooms, editing]);

  const freeOrOwnedClassrooms = useMemo(
    () => filteredClassrooms.filter((c) => !otherOwnerByClassId.has(c.id)),
    [filteredClassrooms, otherOwnerByClassId],
  );

  const otherProgramClassrooms = useMemo(
    () => filteredClassrooms.filter((c) => otherOwnerByClassId.has(c.id)),
    [filteredClassrooms, otherOwnerByClassId],
  );

  const movingClasses = useMemo(
    () =>
      selectedClassIds
        .filter((id) => !initialClassIds.includes(id) && otherOwnerByClassId.has(id))
        .map((id) => ({
          id,
          ad: classrooms.find((c) => c.id === id)?.ad || `#${id}`,
          from: otherOwnerByClassId.get(id)!,
        })),
    [selectedClassIds, initialClassIds, otherOwnerByClassId, classrooms],
  );

  const toggleDay = (dow: number, nextEnabled: boolean) => {
    clearNoticeIfField('days', dow);
    setWeek((prev) => {
      const cur = prev[dow];
      let slots = cur.slots;
      if (nextEnabled && slots.length === 0) {
        // Başka aktif bir günden örnek al veya 1 boş ders aç
        const donor = DAYS.find((d) => d.dow !== dow && prev[d.dow].enabled && prev[d.dow].slots.length > 0);
        if (donor) {
          slots = prev[donor.dow].slots.map((s) => ({ key: nextKey(), start: s.start, end: s.end }));
        } else {
          slots = [{ key: nextKey(), start: '09:00', end: '09:40' }];
        }
      }
      return { ...prev, [dow]: { enabled: nextEnabled, slots } };
    });
  };

  const applyPreset = (presetDays: number[]) => {
    const set = new Set(presetDays);
    setWeek((prev) => {
      const donor = DAYS.find((d) => prev[d.dow].enabled && prev[d.dow].slots.length > 0);
      const templateSlots = donor
        ? prev[donor.dow].slots
        : [{ key: nextKey(), start: '09:00', end: '09:40' }];
      const next: WeekDraft = { ...prev };
      for (const d of DAYS) {
        const shouldEnable = set.has(d.dow);
        next[d.dow] = {
          enabled: shouldEnable,
          slots: shouldEnable
            ? prev[d.dow].slots.length > 0
              ? prev[d.dow].slots
              : templateSlots.map((s) => ({ key: nextKey(), start: s.start, end: s.end }))
            : prev[d.dow].slots,
        };
      }
      return next;
    });
  };

  const addSlot = (dow: number) => {
    setWeek((prev) => {
      const cur = prev[dow];
      const sorted = [...cur.slots].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
      const last = sorted[sorted.length - 1];
      const prevLast = sorted[sorted.length - 2];
      // Son dersin süresini ve bir önceki molayı otomatik devral
      const lastDur = last && toMinutes(last.end) > toMinutes(last.start)
        ? toMinutes(last.end) - toMinutes(last.start)
        : 40;
      const lastGap =
        last && prevLast && toMinutes(last.start) >= toMinutes(prevLast.end)
          ? toMinutes(last.start) - toMinutes(prevLast.end)
          : 10;
      const startMin = last && toMinutes(last.end) >= 0 ? toMinutes(last.end) + lastGap : 9 * 60;
      const endMin = startMin + lastDur;
      if (endMin > 23 * 60 + 59) {
        showNotice({
          tone: 'warning',
          title: 'Gün sonu sınırı aşıldı',
          description: `${DAYS[dow].label} günü için yeni ders 23:59 sonrasına taşıyor.`,
          field: 'days',
          dayOfWeek: dow,
        });
        return prev;
      }
      clearNoticeIfField('days', dow);
      return {
        ...prev,
        [dow]: {
          enabled: true,
          slots: [
            ...cur.slots,
            { key: nextKey(), start: fromMinutes(startMin), end: fromMinutes(endMin) },
          ],
        },
      };
    });
  };

  const shiftDay = (dow: number, deltaMinutes: number) => {
    setWeek((prev) => {
      const slots = prev[dow].slots;
      if (!slots.length) return prev;
      const shifted = slots.map((s) => ({
        ...s,
        start: fromMinutes(toMinutes(s.start) + deltaMinutes),
        end: fromMinutes(toMinutes(s.end) + deltaMinutes),
      }));
      const badBound = shifted.some((s) => toMinutes(s.end) <= toMinutes(s.start));
      if (badBound) {
        showNotice({
          tone: 'warning',
          title: 'Saatler kaydırılamadı',
          description: `${DAYS[dow].label} gününde kaydırma 00:00–23:59 aralığını aşıyor.`,
          field: 'days',
          dayOfWeek: dow,
        });
        return prev;
      }
      clearNoticeIfField('days', dow);
      return { ...prev, [dow]: { ...prev[dow], slots: shifted } };
    });
  };

  const toggleAutoTarget = (dow: number) => {
    setAutoTargetDays((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b),
    );
  };

  const applyQuickFillPreset = (preset: {
    start: string;
    dur: number;
    brk: number;
    count: number;
    lunch: boolean;
  }) => {
    setAutoStart(preset.start);
    setAutoLessonDur(preset.dur);
    setAutoBreakDur(preset.brk);
    setAutoCount(preset.count);
    setAutoLunch(preset.lunch);
  };

  const updateSlot = (dow: number, key: string, field: 'start' | 'end', value: string) => {
    clearNoticeIfField('days', dow);
    setWeek((prev) => ({
      ...prev,
      [dow]: {
        ...prev[dow],
        slots: prev[dow].slots.map((s) => (s.key === key ? { ...s, [field]: value } : s)),
      },
    }));
  };

  const removeSlot = (dow: number, key: string) => {
    setWeek((prev) => ({
      ...prev,
      [dow]: {
        ...prev[dow],
        slots: prev[dow].slots.filter((s) => s.key !== key),
      },
    }));
  };

  const clearDay = (dow: number) => {
    setWeek((prev) => ({ ...prev, [dow]: { ...prev[dow], slots: [] } }));
  };

  const applyAutoFill = (targetDows: number[]) => {
    if (!targetDows.length) {
      showNotice({
        tone: 'warning',
        title: 'Hedef gün seçilmedi',
        description: 'Otomatik doldurma için en az bir gün işaretleyin.',
      });
      return;
    }
    const generated = buildGeneratedSlots({
      startTime: autoStart,
      lessonDuration: autoLessonDur,
      breakDuration: autoBreakDur,
      lessonCount: autoCount,
      lunchEnabled: autoLunch,
      lunchAfter: autoLunchAfter,
      lunchDuration: autoLunchDur,
    });
    if (!generated.length) {
      showNotice({
        tone: 'warning',
        title: 'Saatler güne sığmadı',
        description: 'Ders sayısını, süreyi veya başlangıç saatini ayarlayıp tekrar uygulayın.',
      });
      return;
    }
    setWeek((prev) => {
      const next = { ...prev };
      for (const dow of targetDows) {
        next[dow] = {
          enabled: true,
          slots: generated.map((s) => ({ key: nextKey(), start: s.start, end: s.end })),
        };
      }
      return next;
    });
    setNotice(null);
    setAutoOpen(false);
    onNotify('success', 'Saatler dolduruldu', `${targetDows.length} güne ${generated.length} ders saati uygulandı.`);
  };

  const openCopyPopover = (dow: number) => {
    setCopySourceDow(dow);
    setCopyTargets(DAYS.filter((d) => d.dow !== dow && week[d.dow].enabled).map((d) => d.dow));
  };

  const applyCopyDay = () => {
    if (copySourceDow == null || copyTargets.length === 0) return;
    const sourceSlots = week[copySourceDow].slots;
    setWeek((prev) => {
      const next = { ...prev };
      for (const t of copyTargets) {
        next[t] = {
          enabled: true,
          slots: sourceSlots.map((s) => ({ key: nextKey(), start: s.start, end: s.end })),
        };
      }
      return next;
    });
    setNotice(null);
    onNotify('success', 'Saatler kopyalandı', `${DAYS[copySourceDow].label} saatleri ${copyTargets.length} güne kopyalandı.`);
    setCopySourceDow(null);
    setCopyTargets([]);
  };

  const toggleClassId = (id: number) => {
    setSelectedClassIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (cleanName.length < 2) {
      showNotice({
        tone: 'warning',
        title: 'Program adı eksik',
        description: 'En az 2 karakterlik bir program adı yazın (örn. 12. Sınıf veya Hafta İçi).',
        field: 'name',
      });
      return;
    }
    if (activeDays.length === 0) {
      showNotice({
        tone: 'warning',
        title: 'Açık gün seçilmedi',
        description: 'Kaydetmek için haftadan en az bir günü açık yapın.',
        field: 'days',
      });
      return;
    }
    const invalidDow = activeDays.find((dow) =>
      (week[dow]?.slots || []).some((s) => invalidSlotKeys.has(s.key)),
    );
    if (invalidDow != null) {
      showNotice({
        tone: 'warning',
        title: 'Saat sırası hatalı',
        description: `${DAYS[invalidDow].label} gününde kırmızı işaretli satırlarda bitiş saati başlangıçtan büyük olmalıdır.`,
        field: 'days',
        dayOfWeek: invalidDow,
      });
      return;
    }
    const overlapDow = activeDays.find((dow) =>
      (week[dow]?.slots || []).some((s) => overlapSlotKeys.has(s.key)),
    );
    if (overlapDow != null) {
      showNotice({
        tone: 'warning',
        title: 'Çakışan ders saatleri var',
        description: `${DAYS[overlapDow].label} gününde kırmızı işaretli satırların saatleri birbiriyle çakışıyor.`,
        field: 'days',
        dayOfWeek: overlapDow,
      });
      return;
    }
    const emptyActiveDay = activeDays.find((dow) => (week[dow]?.slots.length || 0) === 0);
    if (emptyActiveDay != null) {
      showNotice({
        tone: 'warning',
        title: `${DAYS[emptyActiveDay].label} günü boş`,
        description: 'Bu gün açık görünüyor ancak ders saati eklenmemiş. Saat ekleyin veya günü kapatın.',
        field: 'days',
        dayOfWeek: emptyActiveDay,
      });
      return;
    }

    const executeSave = async () => {
      setNotice(null);
      setSaving(true);
      try {
        const targetId = editing?.id ?? savedCalendarId;
        const savedCycle = await syncWorkCalendarBoard({
          id: targetId,
          name: cleanName,
          program_tipi: programTipi,
          is_default: isDefault,
          days: DAYS.map((d) => ({
            day_of_week: d.dow,
            is_active: Boolean(week[d.dow]?.enabled),
            slots: week[d.dow]?.enabled
              ? [...week[d.dow].slots]
                  .sort((a, b) => toMinutes(a.start) - toMinutes(b.start) || toMinutes(a.end) - toMinutes(b.end))
                  .map((s) => ({
                    ...(s.id ? { id: s.id } : {}),
                    start: s.start.slice(0, 5),
                    end: s.end.slice(0, 5),
                  }))
              : [],
          })),
        });

        const calendarId = savedCycle.id;
        setSavedCalendarId(calendarId);

        // Seçili sınıfları bağla / taşınanları eski programdan çıkar / ayrılanları ayır
        if (termId) {
          const toBind = selectedClassIds.filter((id) => !initialClassIds.includes(id));
          const toUnbind = initialClassIds.filter((id) => !selectedClassIds.includes(id));

          // Başka programda olan sınıfları önce eski programından temizce çıkar
          for (const mv of movingClasses) {
            await unbindClassroomScheduleGrid({
              classroom_id: mv.id,
              term_id: termId,
              weekly_cycle_id: mv.from.id,
              force: true,
            });
          }

          for (const cid of toBind) {
            await ensureClassroomScheduleGrid({
              classroom_id: cid,
              term_id: termId,
              weekly_cycle_id: calendarId,
            });
          }
          for (const cid of toUnbind) {
            await unbindClassroomScheduleGrid({
              classroom_id: cid,
              term_id: termId,
              weekly_cycle_id: calendarId,
              force: true,
            });
          }
        }

        const summaryParts = [`${activeDays.length} gün`, `${totalLessonsPerWeek} ders/hafta`];
        if (selectedClassIds.length) summaryParts.push(`${selectedClassIds.length} sınıf`);
        onNotify('success', `${cleanName} kaydedildi`, summaryParts.join(' · '));
        await onSaved(calendarId);
        onClose();
      } catch (e) {
        showNotice(sanitizeSaveError(e));
      } finally {
        setSaving(false);
      }
    };

    if (movingClasses.length > 0 && termId) {
      modal.confirm({
        rootClassName: 'pk-portal',
        title: `${movingClasses.length} sınıf başka programdan taşınsın mı?`,
        content: (
          <div className="pk-move-confirm">
            <p>
              Bir sınıf aynı dönemde yalnızca bir saat programına bağlı olabilir. Onaylarsanız
              aşağıdaki sınıfların eski programdaki yerleştirilmiş dersleri temizlenir ve{' '}
              <strong>{cleanName}</strong> programına bağlanır:
            </p>
            <ul>
              {movingClasses.map((m) => (
                <li key={m.id}>
                  <strong>{m.ad}</strong> — {m.from.name} → {cleanName}
                </li>
              ))}
            </ul>
          </div>
        ),
        okText: 'Onayla ve Taşı',
        okButtonProps: { danger: true },
        cancelText: 'Vazgeç',
        onOk: executeSave,
      });
      return;
    }

    await executeSave();
  };

  const removingCount = initialClassIds.filter((id) => !selectedClassIds.includes(id)).length;

  return (
    <Drawer
      rootClassName="pk-portal pk-board-drawer"
      title={null}
      closable={false}
      open={open}
      onClose={() => !saving && onClose()}
      width="min(1180px, 100vw)"
      styles={{
        wrapper: { maxWidth: '100vw' },
        body: { padding: 0, overflowX: 'hidden' },
      }}
      destroyOnHidden
    >
      <div className="pk-bd-shell">
        <header className="pk-bd-header">
          <div className="pk-bd-header-left">
            <div className="pk-bd-header-icon" aria-hidden="true">
              <CalendarOutlined />
            </div>
            <div className="pk-bd-header-text">
              <h2 className="pk-bd-title">
                {editing ? `${editing.name} — Haftalık Saatler` : 'Yeni Saat Programı'}
              </h2>
              <div className="pk-bd-summary">
                <span className="pk-bd-stat">{activeDays.length} gün</span>
                <span className="pk-bd-stat">{totalLessonsPerWeek} ders / hafta</span>
                <span className="pk-bd-stat">
                  {selectedClassIds.length > 0 ? `${selectedClassIds.length} sınıf` : 'Sınıf yok'}
                </span>
              </div>
            </div>
          </div>

          <div className="pk-bd-header-actions">
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-ghost"
              disabled={saving}
              onClick={onClose}
            >
              Vazgeç
            </button>
            <button
              type="button"
              className="pk-aura-btn pk-aura-btn-primary"
              disabled={!canWrite || loading || saving}
              onClick={() => void handleSave()}
            >
              {saving ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
            <button
              type="button"
              className="pk-bd-close"
              aria-label="Kapat"
              disabled={saving}
              onClick={onClose}
            >
              <CloseOutlined />
            </button>
          </div>
        </header>

        <div className="pk-bd-body">
          {loading ? (
            <div className="pk-bd-loading">
              <Spin size="large" />
            </div>
          ) : (
            <div className="pk-board-shell">
              <div ref={boardTopRef} />

              {notice && (
                <div className={`pk-board-notice is-${notice.tone}`} role="alert" aria-live="assertive">
                  <span className="pk-board-notice-icon" aria-hidden>
                    {notice.tone === 'error' ? <ExclamationCircleFilled /> : <WarningFilled />}
                  </span>
                  <div className="pk-board-notice-body">
                    <strong>{notice.title}</strong>
                    <p>{notice.description}</p>
                  </div>
                  <button
                    type="button"
                    className="pk-board-notice-close"
                    aria-label="Uyarıyı kapat"
                    onClick={() => setNotice(null)}
                  >
                    <CloseOutlined />
                  </button>
                </div>
              )}

              {/* 1. Tek Aura Cam Kartta Temel Bilgiler + Gün Anahtarları */}
              <section className="pk-bd-card">
                <div className="pk-bd-meta-row">
                  <div className="pk-field pk-bd-name-field">
                    <label htmlFor="pk-board-name">Program Adı</label>
                    <Input
                      id="pk-board-name"
                      status={notice?.field === 'name' ? 'error' : undefined}
                      aria-invalid={notice?.field === 'name' || undefined}
                      value={name}
                      maxLength={100}
                      placeholder="Örn: 11. Sınıf, Hafta İçi, Akşam Grubu"
                      onChange={(e) => {
                        clearNoticeIfField('name');
                        setName(e.target.value);
                      }}
                    />
                  </div>

                  <div className="pk-field">
                    <label>Tür</label>
                    <div className="pk-pill-tabs" role="group" aria-label="Program türü">
                      {PROGRAM_TIPI_OPTIONS.map((o) => (
                        <button
                          key={o.value}
                          type="button"
                          className={programTipi === o.value ? 'is-on' : ''}
                          aria-pressed={programTipi === o.value}
                          onClick={() => setProgramTipi(o.value)}
                        >
                          {programTipiMeta(o.value).label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="pk-bd-default-wrap">
                    <label htmlFor="pk-board-default">Varsayılan</label>
                    <Switch id="pk-board-default" aria-label="Varsayılan program" size="small" checked={isDefault} onChange={setIsDefault} />
                  </div>
                </div>

                {!editing && activeCopySources.length > 0 && (
                  <div className="pk-clone-row">
                    <span className="pk-clone-label">Mevcut programdan başla:</span>
                    <div className="pk-clone-chips">
                      <button
                        type="button"
                        className={`pk-autofill-chip${cloneSourceId === null ? ' is-on' : ''}`}
                        aria-pressed={cloneSourceId === null}
                        onClick={() => {
                          setCloneSourceId(null);
                          const sample = buildGeneratedSlots({
                            startTime: '09:00',
                            lessonDuration: 40,
                            breakDuration: 10,
                            lessonCount: 6,
                            lunchEnabled: true,
                            lunchAfter: 4,
                            lunchDuration: 40,
                          });
                          const w = emptyWeek();
                          [0, 1, 2, 3, 4].forEach((dow) => {
                            w[dow] = {
                              enabled: true,
                              slots: sample.map((s) => ({ key: nextKey(), start: s.start, end: s.end })),
                            };
                          });
                          setWeek(w);
                          setDayLunchBreaks({});
                        }}
                      >
                        Standart taslak
                      </button>
                      {activeCopySources.map((src) => (
                        <button
                          key={src.id}
                          type="button"
                          className={`pk-autofill-chip${cloneSourceId === src.id ? ' is-on' : ''}`}
                          aria-pressed={cloneSourceId === src.id}
                          onClick={() => {
                            setCloneSourceId(src.id);
                            void loadForEdit(src, { stripIds: true });
                          }}
                        >
                          {src.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pk-bd-days-bar">
                  <div className="pk-bd-days-left">
                    <div className="pk-bd-day-pills" role="group" aria-label="Açık günler">
                      {DAYS.map((d) => {
                        const on = Boolean(week[d.dow]?.enabled);
                        const cnt = week[d.dow]?.slots.length || 0;
                        return (
                          <button
                            key={d.dow}
                            type="button"
                            className={`pk-bd-day-pill${on ? ' is-on' : ''}`}
                            aria-pressed={on}
                            title={on ? `${d.label} (${cnt} ders) — kapatmak için tıkla` : `${d.label} — açmak için tıkla`}
                            onClick={() => toggleDay(d.dow, !on)}
                          >
                            <span>{d.short}</span>
                            {on && <em>{cnt}</em>}
                          </button>
                        );
                      })}
                    </div>

                    <div className="pk-preset-links">
                      {DAY_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          className={`pk-preset-link${sameDays(activeDays, p.days) ? ' is-active' : ''}`}
                          onClick={() => applyPreset(p.days)}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    className={`pk-aura-btn pk-aura-btn-sm${autoOpen ? ' pk-aura-btn-primary' : ' pk-aura-btn-ghost'}`}
                    onClick={() => {
                      setAutoOpen((v) => {
                        const next = !v;
                        if (next) setAutoTargetDays(activeDays.length ? activeDays : [0, 1, 2, 3, 4]);
                        return next;
                      });
                    }}
                  >
                    <ThunderboltOutlined />
                    <span>Otomatik doldur</span>
                  </button>
                </div>

                {autoOpen && (
                  <div className="pk-autofill-bar">
                    <div className="pk-autofill-top">
                      <div className="pk-autofill-days" role="group" aria-label="Doldurulacak günler">
                        <span className="pk-autofill-label">Günler:</span>
                        {DAYS.map((d) => {
                          const checked = autoTargetDays.includes(d.dow);
                          return (
                            <button
                              key={d.dow}
                              type="button"
                              className={`pk-autofill-chip${checked ? ' is-on' : ''}`}
                              aria-pressed={checked}
                              onClick={() => toggleAutoTarget(d.dow)}
                            >
                              {d.short}
                            </button>
                          );
                        })}
                      </div>
                      <div className="pk-preset-links">
                        <button
                          type="button"
                          className="pk-preset-link"
                          onClick={() =>
                            applyQuickFillPreset({ start: '09:00', dur: 40, brk: 10, count: 5, lunch: false })
                          }
                        >
                          Sabah (09:00 · 5)
                        </button>
                        <button
                          type="button"
                          className="pk-preset-link"
                          onClick={() =>
                            applyQuickFillPreset({ start: '13:30', dur: 40, brk: 10, count: 5, lunch: false })
                          }
                        >
                          Öğle (13:30 · 5)
                        </button>
                        <button
                          type="button"
                          className="pk-preset-link"
                          onClick={() =>
                            applyQuickFillPreset({ start: '17:00', dur: 40, brk: 10, count: 3, lunch: false })
                          }
                        >
                          Akşam (17:00 · 3)
                        </button>
                      </div>
                    </div>

                    <div className="pk-autofill-controls">
                      <div className="pk-field">
                        <label htmlFor="pk-autofill-start">Başlangıç</label>
                        <ClockField
                          id="pk-autofill-start"
                          value={autoStart}
                          ariaLabel="Otomatik doldurma başlangıç saati"
                          onChange={setAutoStart}
                        />
                      </div>
                      <div className="pk-field">
                        <label>Ders (dk)</label>
                        <InputNumber size="small" min={10} max={120} style={{ width: 68 }} value={autoLessonDur} onChange={(v) => typeof v === 'number' && setAutoLessonDur(v)} />
                      </div>
                      <div className="pk-field">
                        <label>Ara (dk)</label>
                        <InputNumber size="small" min={0} max={45} style={{ width: 64 }} value={autoBreakDur} onChange={(v) => typeof v === 'number' && setAutoBreakDur(v)} />
                      </div>
                      <div className="pk-field">
                        <label>Ders adedi</label>
                        <InputNumber size="small" min={1} max={16} style={{ width: 64 }} value={autoCount} onChange={(v) => typeof v === 'number' && setAutoCount(v)} />
                      </div>
                      <div className="pk-autofill-lunch">
                        <Checkbox checked={autoLunch} onChange={(e) => setAutoLunch(e.target.checked)}>
                          Öğle arası
                        </Checkbox>
                      </div>
                      {autoLunch && (
                        <>
                          <div className="pk-field">
                            <label>Kaçıncı dersten sonra</label>
                            <InputNumber size="small" min={1} max={15} style={{ width: 64 }} value={autoLunchAfter} onChange={(v) => typeof v === 'number' && setAutoLunchAfter(v)} />
                          </div>
                          <div className="pk-field">
                            <label>Öğle (dk)</label>
                            <InputNumber size="small" min={15} max={120} style={{ width: 64 }} value={autoLunchDur} onChange={(v) => typeof v === 'number' && setAutoLunchDur(v)} />
                          </div>
                        </>
                      )}
                      <button
                        type="button"
                        className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-primary pk-autofill-apply"
                        disabled={autoTargetDays.length === 0}
                        onClick={() => applyAutoFill(autoTargetDays)}
                      >
                        Uygula ({autoTargetDays.length} gün)
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* 2. Yalnızca Açık Günlerin Ferah Aura Cam Kartları (Kapalı günler yer kaplamaz) */}
              {activeDays.length === 0 ? (
                <section className="pk-bd-card pk-bd-empty-days">
                  <strong>Henüz açık gün yok</strong>
                  <span>Ders saatlerini eklemek için yukarıdaki günlerden birine tıklayın.</span>
                </section>
              ) : (
                <div className="pk-board-scroll">
                  <div
                    className={`pk-bd-days-grid${activeDays.length >= 5 ? ' is-wide' : ''}`}
                    style={
                      activeDays.length < 5
                        ? { gridTemplateColumns: `repeat(${Math.min(activeDays.length, 4)}, minmax(0, 1fr))` }
                        : undefined
                    }
                  >
                    {DAYS.filter((d) => week[d.dow]?.enabled).map((day) => {
                      const slots = week[day.dow]?.slots || [];
                      const copyOpen = copySourceDow === day.dow;
                      const dayHasError = notice?.field === 'days' && notice?.dayOfWeek === day.dow;
                      const firstHm = slots[0]?.start;
                      const lastHm = slots[slots.length - 1]?.end;
                      return (
                        <section
                          key={day.dow}
                          className={`pk-bd-day-card${dayHasError ? ' is-error' : ''}`}
                          aria-label={day.label}
                        >
                          <header className="pk-bd-day-head">
                            <div className="pk-bd-day-title">
                              <strong>{day.label}</strong>
                              <span>
                                {slots.length} ders
                                {firstHm && lastHm ? ` · ${firstHm}–${lastHm}` : ''}
                              </span>
                            </div>

                            <div className="pk-bd-day-acts">
                              <Popover
                                trigger="click"
                                open={copyOpen}
                                onOpenChange={(next) => (next ? openCopyPopover(day.dow) : setCopySourceDow(null))}
                                rootClassName="pk-portal"
                                title={`${day.label} saatlerini kopyala`}
                                content={
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 170 }}>
                                    {DAYS.filter((d) => d.dow !== day.dow).map((d) => (
                                      <Checkbox
                                        key={d.dow}
                                        checked={copyTargets.includes(d.dow)}
                                        onChange={(e) =>
                                          setCopyTargets((prev) =>
                                            e.target.checked
                                              ? [...prev, d.dow]
                                              : prev.filter((x) => x !== d.dow),
                                          )
                                        }
                                      >
                                        {d.label}
                                      </Checkbox>
                                    ))}
                                    <Button
                                      size="small"
                                      type="primary"
                                      disabled={copyTargets.length === 0}
                                      onClick={applyCopyDay}
                                    >
                                      Seçili Günlere Uygula
                                    </Button>
                                  </div>
                                }
                              >
                                <button
                                  type="button"
                                  className="pk-day-mini-btn"
                                  aria-label={`${day.label} saatlerini kopyala`}
                                  title="Başka güne kopyala"
                                >
                                  <CopyOutlined />
                                </button>
                              </Popover>

                              <Dropdown
                                trigger={['click']}
                                placement="bottomRight"
                                menu={{
                                  items: [
                                    ...(slots.length > 0
                                      ? [
                                          {
                                            key: 'minus15',
                                            label: '15 dk geri al',
                                            onClick: () => shiftDay(day.dow, -15),
                                          },
                                          {
                                            key: 'plus15',
                                            label: '15 dk ileri kaydır',
                                            onClick: () => shiftDay(day.dow, 15),
                                          },
                                          { type: 'divider' as const },
                                          {
                                            key: 'clear',
                                            icon: <DeleteOutlined />,
                                            danger: true,
                                            label: 'Günü temizle',
                                            onClick: () => clearDay(day.dow),
                                          },
                                          { type: 'divider' as const },
                                        ]
                                      : []),
                                    {
                                      key: 'closeDay',
                                      label: 'Günü kapat',
                                      onClick: () => toggleDay(day.dow, false),
                                    },
                                  ] satisfies MenuProps['items'],
                                }}
                              >
                                <button
                                  type="button"
                                  className="pk-day-mini-btn"
                                  aria-label={`${day.label} işlemleri`}
                                >
                                  <MoreOutlined />
                                </button>
                              </Dropdown>
                            </div>
                          </header>

                          <div className="pk-day-col-slots">
                            {slots.length === 0 ? (
                              <div className="pk-day-empty">Saat ekleyin</div>
                            ) : (
                              slots.flatMap((s, idx) => {
                                const invalid = invalidSlotKeys.has(s.key);
                                const overlap = !invalid && overlapSlotKeys.has(s.key);
                                const prev = idx > 0 ? slots[idx - 1] : null;
                                const brk =
                                  prev && !invalidSlotKeys.has(prev.key) && !invalid
                                    ? findGapBreak(prev.end, s.start, dayLunchBreaks[day.dow] || [])
                                    : null;
                                const rowNode = (
                                  <Tooltip
                                    key={s.key}
                                    title={
                                      invalid
                                        ? 'Bitiş saati başlangıçtan büyük olmalı'
                                        : overlap
                                          ? 'Bu saat başka bir dersle çakışıyor'
                                          : undefined
                                    }
                                  >
                                    <div className={`pk-bd-slot${invalid || overlap ? ' is-invalid' : ''}`}>
                                      <span className="pk-bd-slot-idx">{idx + 1}</span>
                                      <InlineTimeInput
                                        value={s.start}
                                        className="pk-bd-slot-time"
                                        ariaLabel={`${day.label} ${idx + 1}. ders başlangıç`}
                                        onChange={(val) => updateSlot(day.dow, s.key, 'start', val)}
                                      />
                                      <span className="pk-slot-dash">–</span>
                                      <InlineTimeInput
                                        value={s.end}
                                        className="pk-bd-slot-time"
                                        ariaLabel={`${day.label} ${idx + 1}. ders bitiş`}
                                        onChange={(val) => updateSlot(day.dow, s.key, 'end', val)}
                                      />
                                      <button
                                        type="button"
                                        className="pk-slot-del"
                                        aria-label={`${day.label} ${idx + 1}. ders sil`}
                                        onClick={() => removeSlot(day.dow, s.key)}
                                      >
                                        <CloseOutlined />
                                      </button>
                                    </div>
                                  </Tooltip>
                                );
                                if (!brk || !prev) return [rowNode];
                                return [
                                  <Tooltip
                                    key={`brk-${prev.key}-${s.key}`}
                                    title={`${brk.label}: ${prev.end}–${s.start} (${brk.minutes} dk)`}
                                  >
                                    <div className={`pk-slot-lunch${brk.isLunch ? '' : ' is-gap'}`}>
                                      <span>{brk.label}</span>
                                      <em>{brk.minutes} dk</em>
                                    </div>
                                  </Tooltip>,
                                  rowNode,
                                ];
                              })
                            )}
                          </div>

                          <button type="button" className="pk-bd-add-btn" onClick={() => addSlot(day.dow)}>
                            <PlusOutlined /> Saat ekle
                          </button>
                        </section>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. Ayrı Aura Cam Kartta Sınıf Seçimi */}
              <section ref={classesSectionRef} className="pk-bd-card pk-bd-classes">
                <div className="pk-board-classes-head">
                  <div>
                    <h4>Bu Programı Kullanacak Sınıflar</h4>
                    <span>
                      {selectedClassIds.length} / {classrooms.length} sınıf seçili — seçtiklerinizi
                      kaydedince 3. adımda doğrudan ızgarası açılır.
                    </span>
                  </div>
                  {(freeOrOwnedClassrooms.length > 6 || (showOtherClasses && otherProgramClassrooms.length > 6) || Boolean(classSearch)) && (
                    <Input
                      size="small"
                      allowClear
                      style={{ width: 200, maxWidth: '100%' }}
                      placeholder="Sınıf ara…"
                      value={classSearch}
                      onChange={(e) => setClassSearch(e.target.value)}
                    />
                  )}
                </div>

                {removingCount > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 4 }}
                    message={`${removingCount} sınıfın işareti kaldırıldı — kaydedince bu programdan ayrılacaktır.`}
                  />
                )}

                {movingClasses.length > 0 && (
                  <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 4 }}
                    message={`${movingClasses.length} sınıf başka programdan taşınacak`}
                    description={
                      <span>
                        {movingClasses.map((m) => `${m.ad} (${m.from.name})`).join(', ')} —
                        kaydettiğinizde onay istenir ve eski ders yerleşimleri temizlenip buraya aktarılır.
                      </span>
                    }
                  />
                )}

                {classrooms.length === 0 ? (
                  <div style={{ fontSize: '0.8rem', color: 'var(--pk-muted)' }}>
                    Seçili dönemde tanımlı sınıf yok. Sınıfları daha sonra 3. adımdan da bağlayabilirsiniz.
                  </div>
                ) : (
                  <div className="pk-class-groups">
                    {freeOrOwnedClassrooms.length > 0 ? (
                      <div className="pk-class-chips">
                        {freeOrOwnedClassrooms.map((c) => {
                          const checked = selectedClassIds.includes(c.id);
                          return (
                            <button
                              key={c.id}
                              type="button"
                              className={`pk-bd-class-chip${checked ? ' is-on' : ''}`}
                              aria-pressed={checked}
                              onClick={() => toggleClassId(c.id)}
                            >
                              <Checkbox checked={checked} tabIndex={-1} />
                              <span>{c.ad}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.8rem', color: 'var(--pk-muted)' }}>
                        Bu programda veya boşta sınıf yok.
                      </div>
                    )}

                    {otherProgramClassrooms.length > 0 && (
                      <div className="pk-other-section">
                        <button
                          type="button"
                          className="pk-other-toggle"
                          aria-expanded={showOtherClasses}
                          onClick={() => setShowOtherClasses((v) => !v)}
                        >
                          <span>
                            Başka programda <strong>{otherProgramClassrooms.length}</strong> sınıf var
                          </span>
                          <span className="pk-other-toggle-act">
                            {showOtherClasses ? 'Gizle' : 'Göster'}
                          </span>
                        </button>

                        {showOtherClasses && (
                          <div className="pk-other-table" role="list" aria-label="Başka programdaki sınıflar">
                            {otherProgramClassrooms.map((c) => {
                              const checked = selectedClassIds.includes(c.id);
                              const owner = otherOwnerByClassId.get(c.id)!;
                              return (
                                <div
                                  key={c.id}
                                  role="listitem"
                                  className={`pk-other-row${checked ? ' is-moving' : ''}`}
                                >
                                  <span className="pk-other-name">{c.ad}</span>
                                  <span className="pk-other-prog">
                                    {checked ? `${owner.name} → Buraya` : owner.name}
                                  </span>
                                  <button
                                    type="button"
                                    className={`pk-other-btn${checked ? ' is-moving' : ''}`}
                                    aria-pressed={checked}
                                    onClick={() => toggleClassId(c.id)}
                                  >
                                    {checked ? 'İptal' : 'Buraya Taşı'}
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
