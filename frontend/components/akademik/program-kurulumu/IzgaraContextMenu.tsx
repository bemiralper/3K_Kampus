'use client';

import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  DeleteOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  PlusOutlined,
  SwapOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { ClassLessonPlan, ScheduleGridCell } from '@/lib/academic-api';
import {
  resolveLessonDisplay,
  resolvePlanLessonDisplay,
  stripTrailingLessonNumber,
} from './lessonDisplay';
import type { ContextMenuState, MovingCellState } from './izgaraHelpers';

type Props = {
  ctxMenu: ContextMenuState;
  ctxMenuRef: RefObject<HTMLDivElement>;
  plansById: Map<number, ClassLessonPlan>;
  placedByPlan: Map<number, number>;
  remainingPlans: ClassLessonPlan[];
  armedPlan: ClassLessonPlan | null;
  movingCell: MovingCellState | null;
  hideLessonNumbers: boolean;
  onClose: () => void;
  onStartMove: (state: MovingCellState) => void;
  onOpenMiniTeacher: (teacher: { id: number; name: string }) => void;
  onArmPlan: (planId: number) => void;
  onTogglePlanNumber: (plan: ClassLessonPlan) => void;
  onEditPlan: (plan: ClassLessonPlan) => void;
  onClearCell: (cell: ScheduleGridCell) => void;
  onSwapOrMove: (sourceCellId: number, targetCell: ScheduleGridCell) => void;
  onPlacePlan: (planId: number, targetCell: ScheduleGridCell) => void;
};

export default function IzgaraContextMenu({
  ctxMenu,
  ctxMenuRef,
  plansById,
  placedByPlan,
  remainingPlans,
  armedPlan,
  movingCell,
  hideLessonNumbers,
  onClose,
  onStartMove,
  onOpenMiniTeacher,
  onArmPlan,
  onTogglePlanNumber,
  onEditPlan,
  onClearCell,
  onSwapOrMove,
  onPlacePlan,
}: Props) {
  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={ctxMenuRef}
      className="pk-portal pk-ctx-menu"
      role="menu"
      aria-label="Hücre işlemleri"
      style={{ top: ctxMenu.y, left: ctxMenu.x }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="pk-ctx-head">
        <strong>{ctxMenu.dayName}</strong>
        <span>{ctxMenu.timeLabel}</span>
      </div>

      {ctxMenu.cell.status === 'FILLED' ? (() => {
        const plan = ctxMenu.cell.class_lesson_plan_id
          ? plansById.get(ctxMenu.cell.class_lesson_plan_id)
          : undefined;
        const info = plan
          ? resolvePlanLessonDisplay(plan, hideLessonNumbers)
          : resolveLessonDisplay(
              ctxMenu.cell.lesson?.name || 'Ders',
              ctxMenu.cell.lesson?.name,
              hideLessonNumbers,
            );
        const rem = plan
          ? Math.max(0, plan.weekly_hours - (placedByPlan.get(plan.id) || 0))
          : 0;
        return (
          <>
            <div className="pk-ctx-sub">
              {info.label}
              {info.originalLabel ? ` (${info.originalLabel})` : ''}
            </div>
            <button
              type="button"
              role="menuitem"
              className="pk-ctx-item"
              onClick={() => {
                onStartMove({
                  cellId: ctxMenu.cell.id,
                  lessonLabel: info.label,
                  sourceLabel: `${ctxMenu.dayName} ${ctxMenu.timeLabel}`,
                  teacherId: plan?.ogretmen ?? ctxMenu.cell.teacher?.id ?? null,
                });
                onClose();
              }}
            >
              <SwapOutlined />
              <span>Başka saate taşı / değiştir</span>
            </button>
            {(plan?.ogretmen ?? ctxMenu.cell.teacher?.id) && (
              <button
                type="button"
                role="menuitem"
                className="pk-ctx-item"
                onClick={() => {
                  const tid = plan?.ogretmen ?? ctxMenu.cell.teacher?.id;
                  const tname =
                    plan?.ogretmen_ad ||
                    ctxMenu.cell.teacher?.name ||
                    'Öğretmen';
                  if (tid) onOpenMiniTeacher({ id: tid, name: tname });
                  onClose();
                }}
              >
                <UserOutlined />
                <span>Öğretmen programını gör</span>
              </button>
            )}
            {plan && rem > 0 && (
              <button
                type="button"
                role="menuitem"
                className="pk-ctx-item"
                onClick={() => {
                  onArmPlan(plan.id);
                  onClose();
                }}
              >
                <PlusOutlined />
                <span>Aynı dersi boş saate koy ({rem} kaldı)</span>
              </button>
            )}
            {plan && (() => {
              const stripped = stripTrailingLessonNumber(plan.ders_ad);
              const hasCustom = Boolean(plan.gorunen_ad?.trim());
              if (!stripped.suffix && !hasCustom) return null;
              return (
                <button
                  type="button"
                  role="menuitem"
                  className="pk-ctx-item"
                  onClick={() => {
                    onClose();
                    onTogglePlanNumber(plan);
                  }}
                >
                  {hasCustom ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                  <span>
                    {hasCustom
                      ? `Asıl adı göster (→ ${plan.ders_ad})`
                      : `"${stripped.suffix}" ekini gizle (→ ${stripped.base})`}
                  </span>
                </button>
              );
            })()}
            {plan && (
              <button
                type="button"
                role="menuitem"
                className="pk-ctx-item"
                onClick={() => {
                  onEditPlan(plan);
                  onClose();
                }}
              >
                <EditOutlined />
                <span>Dersi / öğretmeni düzenle</span>
              </button>
            )}
            <div className="pk-ctx-sep" />
            <button
              type="button"
              role="menuitem"
              className="pk-ctx-item is-danger"
              onClick={() => {
                const target = ctxMenu.cell;
                onClose();
                onClearCell(target);
              }}
            >
              <DeleteOutlined />
              <span>Hücreden kaldır</span>
            </button>
          </>
        );
      })() : (
        <>
          {movingCell && (
            <button
              type="button"
              role="menuitem"
              className="pk-ctx-item is-primary"
              onClick={() => {
                const target = ctxMenu.cell;
                const srcId = movingCell.cellId;
                onClose();
                onSwapOrMove(srcId, target);
              }}
            >
              <SwapOutlined />
              <span>{movingCell.lessonLabel} → Buraya taşı</span>
            </button>
          )}
          {armedPlan && (
            <button
              type="button"
              role="menuitem"
              className="pk-ctx-item is-primary"
              onClick={() => {
                const target = ctxMenu.cell;
                const pid = armedPlan.id;
                onClose();
                onPlacePlan(pid, target);
              }}
            >
              <PlusOutlined />
              <span>
                {resolvePlanLessonDisplay(armedPlan, hideLessonNumbers).label} buraya koy
              </span>
            </button>
          )}
          {(movingCell || armedPlan) && remainingPlans.length > 0 && (
            <div className="pk-ctx-sep" />
          )}
          {remainingPlans.length === 0 ? (
            <div className="pk-ctx-empty">Yerleştirilecek kalan ders yok.</div>
          ) : (
            <div className="pk-ctx-list">
              {remainingPlans.map((plan) => {
                const rem = Math.max(0, plan.weekly_hours - (placedByPlan.get(plan.id) || 0));
                const info = resolvePlanLessonDisplay(plan, hideLessonNumbers);
                return (
                  <button
                    key={plan.id}
                    type="button"
                    role="menuitem"
                    className="pk-ctx-item"
                    onClick={() => {
                      const target = ctxMenu.cell;
                      onClose();
                      onPlacePlan(plan.id, target);
                    }}
                  >
                    <div className="pk-ctx-item-text">
                      <strong>
                        {info.label}
                        {info.originalLabel && (
                          <small> · {info.originalLabel}</small>
                        )}
                      </strong>
                      <span>{plan.ogretmen_ad || 'Öğretmensiz'}</span>
                    </div>
                    <em>{rem}</em>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}
