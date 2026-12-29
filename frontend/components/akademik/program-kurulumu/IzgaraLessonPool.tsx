'use client';

import type { DragEvent } from 'react';
import { Tooltip } from 'antd';
import {
  CheckOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
} from '@ant-design/icons';
import type { ClassLessonPlan, ClassLessonPlanClassroom } from '@/lib/academic-api';
import { colorForKey, type ScheduleColorBy } from '@/lib/schedule-color';
import { teacherWarningLabel, type MovingCellState } from './izgaraHelpers';
import { resolvePlanLessonDisplay, stripTrailingLessonNumber } from './lessonDisplay';

type Props = {
  readOnly: boolean;
  isLinked: boolean;
  canWrite: boolean;
  termLocked: boolean;
  saving: boolean;
  selectedClassroom: ClassLessonPlanClassroom | null;
  classPlansCount: number;
  visiblePlans: ClassLessonPlan[];
  placedByPlan: Map<number, number>;
  poolFilter: 'all' | 'remaining';
  remainingPlanCount: number;
  poolDropActive: boolean;
  armedPlan: ClassLessonPlan | null;
  armedPlanId: number | null;
  movingCell: MovingCellState | null;
  colorBy: ScheduleColorBy;
  hideLessonNumbers: boolean;
  onSetPoolFilter: (filter: 'all' | 'remaining') => void;
  onSetPoolDropActive: (active: boolean) => void;
  onPoolDrop: (e: DragEvent) => void;
  onCancelMoving: () => void;
  onCancelArmed: () => void;
  onToggleArmed: (planId: number) => void;
  onPlanDragStart: (e: DragEvent, planId: number) => void;
  onDragEnd: () => void;
  onTogglePlanNumber: (plan: ClassLessonPlan) => void;
  onEditPlan: (plan: ClassLessonPlan) => void;
  onPrev: () => void;
};

/** Step 3 sol/üst Ders Havuzu paneli. */
export default function IzgaraLessonPool({
  readOnly,
  isLinked,
  canWrite,
  termLocked,
  saving,
  selectedClassroom,
  classPlansCount,
  visiblePlans,
  placedByPlan,
  poolFilter,
  remainingPlanCount,
  poolDropActive,
  armedPlan,
  armedPlanId,
  movingCell,
  colorBy,
  hideLessonNumbers,
  onSetPoolFilter,
  onSetPoolDropActive,
  onPoolDrop,
  onCancelMoving,
  onCancelArmed,
  onToggleArmed,
  onPlanDragStart,
  onDragEnd,
  onTogglePlanNumber,
  onEditPlan,
  onPrev,
}: Props) {
  return (
    <aside
      className={`pk-aura-panel pk-s3-pool${poolDropActive ? ' is-drop-target' : ''}`}
      aria-label="Ders havuzu"
      onDragOver={(e) => {
        if (readOnly) return;
        e.preventDefault();
        onSetPoolDropActive(true);
      }}
      onDragLeave={() => onSetPoolDropActive(false)}
      onDrop={onPoolDrop}
    >
      <div className="pk-s3-pool-head">
        <h3>Dersler</h3>
        <div className="pk-pill-tabs pk-pill-tabs--sm" role="group" aria-label="Havuz filtresi">
          <button
            type="button"
            className={poolFilter === 'all' ? 'is-on' : ''}
            aria-pressed={poolFilter === 'all'}
            onClick={() => onSetPoolFilter('all')}
          >
            Tümü
          </button>
          <button
            type="button"
            className={poolFilter === 'remaining' ? 'is-on' : ''}
            aria-pressed={poolFilter === 'remaining'}
            onClick={() => onSetPoolFilter('remaining')}
          >
            Kalan <span className="pk-seg-count">{remainingPlanCount}</span>
          </button>
        </div>
      </div>

      {!readOnly && (
        <div
          className={`pk-s3-pool-hint${armedPlan || movingCell ? ' is-armed' : ''}${
            poolDropActive ? ' is-drop' : ''
          }`}
        >
          {poolDropActive ? (
            <span>Bırakınca derse geri alınır.</span>
          ) : movingCell ? (
            <>
              <span>
                <strong>{movingCell.lessonLabel}</strong> taşınıyor — hedefe tıkla
              </span>
              <button type="button" onClick={onCancelMoving}>
                Vazgeç
              </button>
            </>
          ) : armedPlan ? (
            <>
              <span>
                <strong>{resolvePlanLessonDisplay(armedPlan, hideLessonNumbers).label}</strong> seçili — boş hücreye tıkla
              </span>
              <button type="button" onClick={onCancelArmed}>
                Vazgeç
              </button>
            </>
          ) : (
            <span>Sürükle, tıkla veya hücreye sağ tıkla.</span>
          )}
        </div>
      )}

      <div className="pk-s3-pool-body">
        {!selectedClassroom ? (
          <div className="pk-s2-empty-mini">Önce bir sınıf seçin.</div>
        ) : visiblePlans.length === 0 ? (
          <div className="pk-s2-empty-mini">
            {classPlansCount === 0 ? (
              <>
                <div>Bu sınıfta ders planı yok.</div>
                <button
                  type="button"
                  className="pk-aura-btn pk-aura-btn-sm pk-aura-btn-ghost"
                  style={{ marginTop: 8 }}
                  onClick={onPrev}
                >
                  2. Adıma Git
                </button>
              </>
            ) : (
              'Tüm dersler yerleştirildi.'
            )}
          </div>
        ) : (
          visiblePlans.map((plan) => {
            const placed = placedByPlan.get(plan.id) || 0;
            const remaining = Math.max(0, plan.weekly_hours - placed);
            const full = remaining === 0;
            const pct = plan.weekly_hours > 0 ? Math.min(100, Math.round((placed / plan.weekly_hours) * 100)) : 0;
            const armed = armedPlanId === plan.id;
            const canPlace = !readOnly && isLinked && Boolean(plan.ogretmen) && !saving && !full;
            const colorId =
              colorBy === 'none'
                ? null
                : colorBy === 'ogretmen'
                  ? plan.ogretmen
                  : plan.ders;
            const colorName = colorBy === 'ders' ? plan.ders_ad : null;
            const color = colorBy === 'none' ? null : colorForKey(colorId, colorName);
            const warnLabel = teacherWarningLabel(plan.ogretmen_uyari);
            const lessonInfo = resolvePlanLessonDisplay(plan, hideLessonNumbers);

            return (
              <div
                key={plan.id}
                className={`pk-s3-chip${armed ? ' is-armed' : ''}${full ? ' is-full' : ''}${
                  !plan.ogretmen ? ' is-no-teacher' : ''
                }${canPlace ? ' is-placeable' : ''}`}
                style={
                  color && plan.ogretmen && !armed
                    ? { borderLeftColor: color.accent }
                    : undefined
                }
                title={lessonInfo.originalLabel ? `Asıl ders: ${lessonInfo.originalLabel}` : undefined}
                draggable={canPlace}
                onDragStart={(e) => canPlace && onPlanDragStart(e, plan.id)}
                onDragEnd={onDragEnd}
                onClick={() => {
                  if (!canPlace) return;
                  onToggleArmed(plan.id);
                }}
                role={canPlace ? 'button' : undefined}
                tabIndex={canPlace ? 0 : undefined}
                aria-pressed={canPlace ? armed : undefined}
                onKeyDown={(e) => {
                  if (!canPlace) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onToggleArmed(plan.id);
                  }
                }}
              >
                <div className="pk-s3-chip-top">
                  <div className="pk-s3-chip-title-wrap">
                    <span className="pk-s3-chip-title">{lessonInfo.label}</span>
                    {lessonInfo.originalLabel && (
                      <span className="pk-lesson-orig">{lessonInfo.originalLabel}</span>
                    )}
                  </div>
                  <div className="pk-s3-chip-acts">
                    {(() => {
                      const stripped = stripTrailingLessonNumber(plan.ders_ad);
                      const hasCustom = Boolean(plan.gorunen_ad?.trim());
                      if (!stripped.suffix && !hasCustom) return null;
                      return (
                        <Tooltip
                          title={
                            hasCustom
                              ? `Asıl adı göster (${plan.ders_ad})`
                              : `Sadece bu derste "${stripped.suffix}" ekini gizle (→ ${stripped.base})`
                          }
                        >
                          <button
                            type="button"
                            className={`pk-s3-chip-edit${hasCustom ? ' is-on' : ''}`}
                            disabled={!canWrite || termLocked}
                            aria-label={
                              hasCustom
                                ? `${plan.ders_ad} asıl adını göster`
                                : `${plan.ders_ad} numarasını gizle`
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              onTogglePlanNumber(plan);
                            }}
                          >
                            {hasCustom ? <EyeOutlined /> : <EyeInvisibleOutlined />}
                          </button>
                        </Tooltip>
                      );
                    })()}
                    <button
                      type="button"
                      className="pk-s3-chip-edit"
                      disabled={!canWrite || termLocked}
                      aria-label={`${lessonInfo.originalLabel || lessonInfo.label} düzenle`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditPlan(plan);
                      }}
                    >
                      <EditOutlined />
                    </button>
                  </div>
                </div>

                <div className="pk-s3-chip-meta">
                  <span>{plan.ogretmen_ad || 'Öğretmensiz'}</span>
                  {warnLabel && <span className="pk-teacher-warn-chip">{warnLabel}</span>}
                </div>

                <div className="pk-s3-chip-foot">
                  <div className="pk-s3-chip-bar" aria-hidden>
                    <span
                      className={full ? 'is-ok' : ''}
                      style={{
                        width: `${pct}%`,
                        background: !full && color && plan.ogretmen ? color.accent : undefined,
                      }}
                    />
                  </div>
                  <em className={full ? 'is-ok' : ''}>
                    {full ? (
                      <>
                        <CheckOutlined /> {placed}/{plan.weekly_hours}
                      </>
                    ) : (
                      `${remaining} kaldı`
                    )}
                  </em>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
