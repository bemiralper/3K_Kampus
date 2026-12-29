'use client';

import type { DragEvent, MouseEvent as ReactMouseEvent, MutableRefObject, ReactNode } from 'react';
import { Empty, Spin, Tooltip } from 'antd';
import { CalendarOutlined, CloseOutlined, WarningOutlined } from '@ant-design/icons';
import type {
  ClassLessonPlan,
  ClassLessonPlanClassroom,
  ClassScheduleGrid,
  ScheduleGridCell,
  TeacherSlotHint,
  WorkCalendar,
} from '@/lib/academic-api';
import { colorForKey, type ScheduleColorBy } from '@/lib/schedule-color';
import {
  cellForRow,
  slotTimeLabel,
  type ScheduleGridRow,
} from '@/components/akademik/ders-programi/scheduleGridRows';
import { teacherWarningLabel, toMinutes, type MovingCellState } from './izgaraHelpers';
import { resolveLessonDisplay, resolvePlanLessonDisplay } from './lessonDisplay';

type Props = {
  readOnly: boolean;
  loading: boolean;
  saving: boolean;
  hasGrid: boolean;
  isLinked: boolean;
  selectedClassroom: ClassLessonPlanClassroom | null;
  activeCalendar: WorkCalendar | null;
  grid: ClassScheduleGrid | null;
  gridRows: ScheduleGridRow[];
  cellMap: Map<string, ScheduleGridCell>;
  plansById: Map<number, ClassLessonPlan>;
  filledCount: number;
  totalCount: number;
  fillPct: number;
  warningCellCount: number;
  warnOnly: boolean;
  armedPlan: ClassLessonPlan | null;
  movingCell: MovingCellState | null;
  colorBy: ScheduleColorBy;
  hideLessonNumbers: boolean;
  dropTargetKey: string | null;
  slotHints: Record<string, TeacherSlotHint>;
  suppressClickRef: MutableRefObject<boolean>;
  onToggleWarnOnly: () => void;
  onCancelSelection: () => void;
  onGoToStep1: () => void;
  onCellDragStart: (e: DragEvent, cell: ScheduleGridCell) => void;
  onDragEnd: () => void;
  onCellDragOver: (e: DragEvent, key: string) => void;
  onCellDragLeave: (key: string) => void;
  onCellDrop: (e: DragEvent, cell: ScheduleGridCell) => void;
  onOpenContextMenu: (e: ReactMouseEvent, cell: ScheduleGridCell, dayLabel: string, slotLabel: string) => void;
  onSwapOrMove: (sourceCellId: number, targetCell: ScheduleGridCell) => void;
  onPlacePlan: (planId: number, targetCell: ScheduleGridCell) => void;
  onClearCell: (cell: ScheduleGridCell) => void;
  onOpenMiniTeacher: (teacher: { id: number; name: string }) => void;
};

/** Step 3 sağ taraftaki geniş haftalık ders programı ızgarası. */
export default function IzgaraScheduleTable({
  readOnly,
  loading,
  saving,
  hasGrid,
  isLinked,
  selectedClassroom,
  activeCalendar,
  grid,
  gridRows,
  cellMap,
  plansById,
  filledCount,
  totalCount,
  fillPct,
  warningCellCount,
  warnOnly,
  armedPlan,
  movingCell,
  colorBy,
  hideLessonNumbers,
  dropTargetKey,
  slotHints,
  suppressClickRef,
  onToggleWarnOnly,
  onCancelSelection,
  onGoToStep1,
  onCellDragStart,
  onDragEnd,
  onCellDragOver,
  onCellDragLeave,
  onCellDrop,
  onOpenContextMenu,
  onSwapOrMove,
  onPlacePlan,
  onClearCell,
  onOpenMiniTeacher,
}: Props) {
  return (
    <section className="pk-aura-panel pk-s3-grid-card" aria-label="Haftalık ders programı">
      <div className="pk-panel-toolbar">
        <div className="pk-panel-heading">
          <div className="pk-s2-main-title-row">
            <h2 className="pk-section-title">{selectedClassroom?.ad || 'Sınıf Seçin'}</h2>
            {activeCalendar && <span className="pk-bd-stat">{activeCalendar.name}</span>}
          </div>
          {hasGrid && (
            <div className="pk-s2-cap-row">
              <div className="pk-s2-cap-bar" aria-hidden>
                <span
                  className={filledCount === totalCount && totalCount > 0 ? 'is-ok' : ''}
                  style={{ width: `${fillPct}%` }}
                />
              </div>
              <span
                className={`pk-s2-cap-text${
                  filledCount === totalCount && totalCount > 0 ? ' is-ok' : ''
                }`}
              >
                {filledCount} / {totalCount} saat dolu
                {saving ? ' · kaydediliyor…' : ''}
              </span>
            </div>
          )}
        </div>

        {hasGrid && warningCellCount > 0 && (
          <div className="pk-panel-actions">
            <button
              type="button"
              className={`pk-s3-warn-filter${warnOnly ? ' is-on' : ''}`}
              aria-pressed={warnOnly}
              onClick={onToggleWarnOnly}
            >
              <WarningOutlined />
              <span>{warningCellCount} uyarı</span>
            </button>
          </div>
        )}
      </div>

      <div className="pk-s3-grid-body">
        {!readOnly && (armedPlan || movingCell) && (
          <div className="pk-s3-armed-bar" role="status">
            <span>
              {movingCell ? (
                <>
                  <strong>{movingCell.lessonLabel}</strong> ({movingCell.sourceLabel}) taşınıyor —
                  hedef hücreye tıklayın (boşsa taşır, doluysa yer değiştirir)
                </>
              ) : (
                <>
                  <strong>
                    {resolvePlanLessonDisplay(armedPlan!, hideLessonNumbers).label}
                  </strong>{' '}
                  seçili — boş hücreye tıklayın
                </>
              )}
            </span>
            <button type="button" onClick={onCancelSelection}>
              Vazgeç (Esc)
            </button>
          </div>
        )}

        {!selectedClassroom ? (
          <div className="pk-sheet--empty">
            <Empty description="Düzenlemek için üstten bir sınıf seçin." />
          </div>
        ) : !isLinked ? (
          <div className="pk-sheet--empty">
            <Empty
              description={`${selectedClassroom.ad} sınıfı ${
                activeCalendar?.name || 'seçili saat programına'
              } henüz bağlı değil.`}
            >
              <button
                type="button"
                className="pk-aura-btn pk-aura-btn-primary"
                onClick={onGoToStep1}
              >
                <CalendarOutlined />
                <span>Saat Programlarına Git</span>
              </button>
            </Empty>
          </div>
        ) : loading && !hasGrid ? (
          <div className="pk-bd-loading">
            <Spin size="large" />
          </div>
        ) : !hasGrid ? (
          <div className="pk-sheet--empty">
            <Empty description={grid?.empty_message || 'Bu saat programında aktif gün veya ders saati yok.'} />
          </div>
        ) : (
          <div className="pk-s3-table-wrap" data-no-cards="1">
            <table
              className="pk-s3-table"
              data-no-cards="1"
              style={{
                minWidth: `${Math.max(460, 96 + grid!.days.length * 164)}px`,
              }}
            >
              <thead>
                <tr>
                  <th className="pk-s3-time-col">Saat</th>
                  {grid!.days.map((d) => (
                    <th key={d.id}>{d.short_name || d.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {gridRows.map((row, rowIdx) => {
                  const prevRow = rowIdx > 0 ? gridRows[rowIdx - 1] : null;
                  const prevEnd = prevRow ? toMinutes(prevRow.slot.end) : null;
                  const curStart = toMinutes(row.slot.start);
                  const gapMin =
                    prevEnd != null && curStart != null ? curStart - prevEnd : 0;

                  return (
                    <FragmentRow
                      key={row.key}
                      gapMin={gapMin}
                      colSpan={grid!.days.length + 1}
                    >
                      <tr>
                        <td className="pk-s3-time-col">
                          <strong>{slotTimeLabel(row.slot) || row.slot.name}</strong>
                          <small>{row.slot.name}</small>
                        </td>
                        {grid!.days.map((day) => {
                          const cell = cellForRow(row, day.id, cellMap);
                          const key = `${day.id}:${row.key}`;
                          if (!cell) {
                            return (
                              <td key={key}>
                                <div className="pk-s3-cell is-na">—</div>
                              </td>
                            );
                          }
                          const filled = cell.status === 'FILLED';
                          const livePlan = cell.class_lesson_plan_id
                            ? plansById.get(cell.class_lesson_plan_id)
                            : undefined;
                          const lessonInfo = livePlan
                            ? resolvePlanLessonDisplay(livePlan, hideLessonNumbers)
                            : resolveLessonDisplay(
                                cell.lesson?.name || 'Ders',
                                cell.lesson?.name,
                                hideLessonNumbers,
                              );
                          const lessonName = lessonInfo.label;
                          const teacherLabel =
                            livePlan?.ogretmen_ad ||
                            cell.teacher?.short_name ||
                            cell.teacher?.name ||
                            'Öğretmensiz';
                          const cellColorId =
                            colorBy === 'none'
                              ? null
                              : colorBy === 'ogretmen'
                                ? livePlan?.ogretmen ?? cell.teacher?.id
                                : livePlan?.ders ?? cell.lesson?.id;
                          const cellColorName =
                            colorBy === 'ders'
                              ? livePlan?.ders_ad ?? cell.lesson?.name
                              : null;
                          const cellColor =
                            filled && colorBy !== 'none'
                              ? colorForKey(cellColorId, cellColorName)
                              : null;
                          const hasWarn = filled && Boolean(cell.schedule_warnings?.length);
                          const dimmed = warnOnly && !hasWarn;
                          const warnText = (cell.schedule_warnings || [])
                            .map((w) => w.message)
                            .join(' · ');
                          const isMovingSource = movingCell?.cellId === cell.id;
                          const canTapMove = !readOnly && Boolean(movingCell) && !isMovingSource;
                          const canTapEmpty = !filled && !readOnly && Boolean(armedPlan);
                          const canTapCell = canTapMove || canTapEmpty;
                          const slotLabel = slotTimeLabel(row.slot) || row.slot.name;
                          const hint = !isMovingSource ? slotHints[String(cell.id)] : undefined;
                          const hintText = hint ? hint.reasons.join(' · ') : '';
                          const teacherIdForDrawer = livePlan?.ogretmen ?? cell.teacher?.id ?? null;

                          return (
                            <td key={cell.id}>
                              <div
                                className={[
                                  'pk-s3-cell',
                                  filled ? 'is-filled' : 'is-empty',
                                  cellColor ? 'is-accented' : '',
                                  dropTargetKey === key ? 'is-drop-target' : '',
                                  canTapCell ? 'is-armed-target' : '',
                                  isMovingSource ? 'is-moving' : '',
                                  hint?.level === 'conflict' ? 'is-hint-conflict' : '',
                                  hint?.level === 'warning' ? 'is-hint-warn' : '',
                                  hasWarn ? 'has-schedule-warn' : '',
                                  dimmed ? 'is-dimmed' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                                style={
                                  cellColor
                                    ? {
                                        borderLeftColor: cellColor.accent,
                                      }
                                    : undefined
                                }
                                title={
                                  hint?.level === 'conflict' && !readOnly && (canTapEmpty || canTapMove)
                                    ? `${hintText} — tıklayarak çakışmayı çözebilirsiniz`
                                    : hintText ||
                                      (lessonInfo.originalLabel
                                        ? `Asıl ders: ${lessonInfo.originalLabel}`
                                        : undefined)
                                }
                                draggable={!readOnly && filled && Boolean(cell.class_lesson_plan_id)}
                                onDragStart={(e) => onCellDragStart(e, cell)}
                                onDragEnd={onDragEnd}
                                onDragOver={(e) => onCellDragOver(e, key)}
                                onDragLeave={() => onCellDragLeave(key)}
                                onDrop={(e) => onCellDrop(e, cell)}
                                onContextMenu={(e) =>
                                  onOpenContextMenu(e, cell, day.short_name || day.name, slotLabel)
                                }
                                onClick={() => {
                                  if (suppressClickRef.current) return;
                                  if (isMovingSource) {
                                    onCancelSelection();
                                    return;
                                  }
                                  if (canTapMove && movingCell) {
                                    onSwapOrMove(movingCell.cellId, cell);
                                    return;
                                  }
                                  if (canTapEmpty && armedPlan) {
                                    onPlacePlan(armedPlan.id, cell);
                                  }
                                }}
                                role={canTapCell ? 'button' : undefined}
                                tabIndex={canTapCell ? 0 : undefined}
                                onKeyDown={(e) => {
                                  if (!canTapCell) return;
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    if (canTapMove && movingCell) {
                                      onSwapOrMove(movingCell.cellId, cell);
                                    } else if (canTapEmpty && armedPlan) {
                                      onPlacePlan(armedPlan.id, cell);
                                    }
                                  }
                                }}
                              >
                                {filled ? (
                                  <>
                                    <div className="pk-s3-cell-head">
                                      <div className="pk-s3-cell-lesson">
                                        <span>{lessonName}</span>
                                        {lessonInfo.originalLabel && (
                                          <small className="pk-lesson-orig is-cell">
                                            {lessonInfo.originalLabel}
                                          </small>
                                        )}
                                      </div>
                                      {(hasWarn || !readOnly) && (
                                        <div className="pk-s3-cell-actions">
                                          {hasWarn && (
                                            <Tooltip title={warnText}>
                                              <span
                                                className="pk-cell-warn-ico"
                                                aria-label={warnText}
                                              >
                                                <WarningOutlined />
                                              </span>
                                            </Tooltip>
                                          )}
                                          {!readOnly && (
                                            <Tooltip title="Hücreden kaldır">
                                              <button
                                                type="button"
                                                className="pk-s3-cell-clear"
                                                aria-label={`${lessonInfo.originalLabel || lessonName} kaldır`}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  onClearCell(cell);
                                                }}
                                              >
                                                <CloseOutlined />
                                              </button>
                                            </Tooltip>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    <div className="pk-s3-cell-teacher">
                                      {colorBy === 'ogretmen' && cellColor && (
                                        <span
                                          className="pk-teacher-dot"
                                          style={{ background: cellColor.accent }}
                                          aria-hidden
                                        />
                                      )}
                                      {teacherIdForDrawer ? (
                                        <button
                                          type="button"
                                          className="pk-s3-cell-teacher-btn"
                                          title="Öğretmen haftalık programını gör"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenMiniTeacher({
                                              id: teacherIdForDrawer,
                                              name: teacherLabel,
                                            });
                                          }}
                                        >
                                          {teacherLabel}
                                        </button>
                                      ) : (
                                        <span>{teacherLabel}</span>
                                      )}
                                      {livePlan?.ogretmen_uyari && (
                                        <span className="pk-teacher-warn-chip">
                                          {teacherWarningLabel(livePlan.ogretmen_uyari)}
                                        </span>
                                      )}
                                    </div>
                                  </>
                                ) : (
                                  <span
                                    className={`pk-s3-cell-empty-label${
                                      hint?.level === 'conflict'
                                        ? ' is-conflict'
                                        : hint?.level === 'warning'
                                          ? ' is-warn'
                                          : ''
                                    }`}
                                  >
                                    {hint?.level === 'conflict' ? (
                                      <>
                                        <span>Çakışma</span>
                                        {hint.conflicts?.[0]?.classroom_name && (
                                          <small className="pk-conflict-cell-sub">
                                            {hint.conflicts[0].classroom_name}
                                            {hint.conflicts.length > 1
                                              ? ` +${hint.conflicts.length - 1}`
                                              : ''}
                                          </small>
                                        )}
                                      </>
                                    ) : hint?.level === 'warning' ? (
                                      'Uyarı'
                                    ) : canTapMove ? (
                                      'Buraya taşı'
                                    ) : canTapEmpty ? (
                                      'Buraya ekle'
                                    ) : readOnly ? (
                                      'Boş'
                                    ) : (
                                      '+'
                                    )}
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    </FragmentRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}

function FragmentRow({
  gapMin,
  colSpan,
  children,
}: {
  gapMin: number;
  colSpan: number;
  children: ReactNode;
}) {
  if (gapMin >= 30) {
    return (
      <>
        <tr className="pk-s3-break-row" aria-hidden>
          <td colSpan={colSpan}>
            <span>Ara · {gapMin} dk</span>
          </td>
        </tr>
        {children}
      </>
    );
  }
  return <>{children}</>;
}
