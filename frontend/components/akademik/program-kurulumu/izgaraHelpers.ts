import type { DragEvent, WheelEvent as ReactWheelEvent } from 'react';
import type {
  ClassLessonPlan,
  ClassLessonPlanClassroom,
  ScheduleGridCell,
} from '@/lib/academic-api';

export type DragPayload =
  | { kind: 'plan'; planId: number }
  | { kind: 'cell'; cellId: number; planId: number };

export function parseDragPayload(raw: string): DragPayload | null {
  try {
    const data = JSON.parse(raw) as DragPayload;
    if (data?.kind === 'plan' && typeof data.planId === 'number') return data;
    if (data?.kind === 'cell' && typeof data.cellId === 'number' && typeof data.planId === 'number') {
      return data;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function readDragPayload(e: DragEvent): DragPayload | null {
  const raw =
    e.dataTransfer.getData('application/json') ||
    e.dataTransfer.getData('text/plain') ||
    '';
  return parseDragPayload(raw);
}

export function writeDragPayload(e: DragEvent, payload: DragPayload) {
  const raw = JSON.stringify(payload);
  e.dataTransfer.setData('application/json', raw);
  e.dataTransfer.setData('text/plain', raw);
}

export function classroomOnCalendar(
  c: ClassLessonPlanClassroom | null | undefined,
  calendarId: number | null,
): boolean {
  if (!c || !calendarId) return false;
  return (c.weekly_cycle_ids || []).includes(calendarId);
}

export function toMinutes(hhmm: string | null | undefined): number | null {
  if (!hhmm) return null;
  const parts = hhmm.split(':');
  if (parts.length < 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

export function normTr(value: string | null | undefined): string {
  return (value || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^a-zçğıöşü0-9]+/g, ' ')
    .trim();
}

export function isBranchMatch(lessonName: string, teacherBrans: string): boolean {
  const l = normTr(lessonName);
  const b = normTr(teacherBrans);
  if (!l || !b) return false;
  if (l.includes(b) || b.includes(l)) return true;
  const lTokens = l.split(' ').filter((t) => t.length >= 3);
  const bTokens = b.split(' ').filter((t) => t.length >= 3);
  return lTokens.some((lt) => bTokens.some((bt) => lt.startsWith(bt) || bt.startsWith(lt)));
}

export function contractNoteLabel(status?: string | null): string | null {
  if (!status || status === 'AKTIF' || status === 'FESHEDILDI') return null;
  if (status === 'TASLAK') return 'Taslak sözl.';
  if (status === 'PASIF') return 'Pasif sözl.';
  if (status === 'SURESI_DOLMU') return 'Süresi doldu';
  return 'Sözleşmesiz';
}

export function teacherWarningLabel(uyari: ClassLessonPlan['ogretmen_uyari']): string | null {
  if (uyari === 'PASIF_FESHEDILDI') return 'Pasif · Feshedildi';
  if (uyari === 'FESHEDILDI') return 'Feshedildi';
  if (uyari === 'PASIF') return 'Pasif';
  return null;
}

export type ContextMenuState = {
  x: number;
  y: number;
  cell: ScheduleGridCell;
  dayName: string;
  timeLabel: string;
};

export type MovingCellState = {
  cellId: number;
  lessonLabel: string;
  sourceLabel: string;
  teacherId: number | null;
};

export type UndoEntry =
  | { kind: 'place'; cellId: number; label: string }
  | { kind: 'clear'; cellId: number; planId: number; label: string }
  | { kind: 'swap'; sourceCellId: number; targetCellId: number; label: string }
  | {
      kind: 'restore_batch';
      termId: number;
      items: { cell_id: number; class_lesson_plan_id: number }[];
      clearCellIds?: number[];
      clearVersionId?: number;
      clearClassroomIds?: number[];
      clearAllInVersion?: boolean;
      label: string;
    };

export function scrollActiveTabIntoView(container: HTMLElement | null) {
  if (!container) return;
  const active = container.querySelector<HTMLElement>('[aria-selected="true"]');
  if (!active) return;
  const cRect = container.getBoundingClientRect();
  const aRect = active.getBoundingClientRect();
  const targetLeft =
    container.scrollLeft + (aRect.left - cRect.left) - (container.clientWidth - aRect.width) / 2;
  container.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
}

export function handleHorizontalWheel(e: ReactWheelEvent<HTMLDivElement>) {
  const el = e.currentTarget;
  if (el.scrollWidth <= el.clientWidth + 1) return;
  if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
    el.scrollLeft += e.deltaY;
    e.preventDefault();
  }
}
