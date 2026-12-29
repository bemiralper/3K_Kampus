"""
Elle ders programı yerleştirme — hücre doldur / temizle / yer değiştir.
"""
from __future__ import annotations

import logging
from typing import Optional, Tuple

from django.db import transaction
from django.db.models import Q

logger = logging.getLogger(__name__)

from apps.academic.domain.class_lesson_plan import ClassLessonPlan
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.interfaces.repositories.class_lesson_teacher_assignment_repository import (
    ClassLessonTeacherAssignmentRepository,
)
from apps.personel.domain.models import Personel


class ManualPlacementError(Exception):
    def __init__(
        self,
        message: str,
        field: Optional[str] = None,
        conflicts: Optional[list[dict]] = None,
    ):
        self.message = message
        self.field = field
        self.conflicts = conflicts or []
        super().__init__(message)


def _assert_writable(cell: ProgramGridCell) -> None:
    version = cell.schedule_version
    if not version:
        raise ManualPlacementError(
            'Hücre bir programa bağlı değil. Önce dönem ve çalışma takvimi seçin.',
            'schedule_version',
        )
    if version.is_locked:
        raise ManualPlacementError('Program kilitli; hücre değiştirilemez.', 'version')
    if version.term_id and getattr(version.term, 'schedule_locked', False):
        raise ManualPlacementError('Dönem programı kilitli; hücre değiştirilemez.', 'term')
    if cell.status == CellStatus.LOCKED:
        raise ManualPlacementError('Hücre kilitli.', 'status')
    if cell.status in (CellStatus.HOLIDAY, CellStatus.EXAM, CellStatus.BLOCKED):
        raise ManualPlacementError(
            f'Bu hücre durumu ({cell.get_status_display()}) değiştirilemez.',
            'status',
        )


def _resolve_teacher(plan: ClassLessonPlan, ogretmen_id: Optional[int]) -> Personel:
    if ogretmen_id:
        try:
            teacher = Personel.objects.get(pk=ogretmen_id, aktif_mi=True)
        except Personel.DoesNotExist:
            raise ManualPlacementError('Öğretmen bulunamadı.', 'ogretmen_id')
        sinif = plan.sinif
        if sinif and teacher.kurum_id != sinif.kurum_id:
            raise ManualPlacementError('Öğretmen bu kuruma ait değil.', 'ogretmen_id')
        if sinif and sinif.sube_id and teacher.sube_id not in (None, sinif.sube_id):
            from apps.personel.domain.models import PersonelGorevlendirme

            has_gorev = PersonelGorevlendirme.objects.filter(
                personel_id=teacher.id,
                kurum_id=sinif.kurum_id,
                gorev_sube_id=sinif.sube_id,
                aktif_mi=True,
            ).exists()
            if not has_gorev:
                raise ManualPlacementError('Öğretmen bu şubede görevli değil.', 'ogretmen_id')
        return teacher

    # Birincil kaynak: Sınıf Ders Planı öğretmeni
    if plan.ogretmen_id:
        return plan.ogretmen

    # Geriye uyumluluk: eski PRIMARY atama kaydı varsa kullan
    primary = ClassLessonTeacherAssignmentRepository.get_primary_teacher(plan.id)
    if primary:
        return primary.ogretmen

    raise ManualPlacementError(
        'Bu ders için Sınıf Ders Planları’nda öğretmen seçin.',
        'ogretmen_id',
    )


def _serialize_conflict_item(bc: ProgramGridCell) -> dict:
    ts = getattr(bc, 'timeslot', None)
    time_txt = (
        f"{ts.start_time.strftime('%H:%M')}–{ts.end_time.strftime('%H:%M')}"
        if ts and ts.start_time and ts.end_time
        else ''
    )
    version = getattr(bc, 'schedule_version', None)
    cycle = getattr(version, 'weekly_cycle', None) if version else None
    term = getattr(version, 'term', None) if version else None
    is_locked = bool(
        bc.status == CellStatus.LOCKED
        or (version and version.is_locked)
        or (term and getattr(term, 'schedule_locked', False))
    )
    return {
        'cell_id': bc.id,
        'classroom_id': bc.sinif_id,
        'classroom_name': bc.sinif.ad if bc.sinif_id else 'Başka sınıf',
        'class_lesson_plan_id': bc.class_lesson_plan_id,
        'lesson_name': bc.ders.ad if bc.ders_id else 'Ders',
        'time_range': time_txt,
        'calendar_name': cycle.name if cycle else None,
        'is_locked': is_locked,
    }


def _find_teacher_conflicts(
    cell: ProgramGridCell,
    teacher: Personel,
    exclude_cell_ids: Optional[set[int]] = None,
) -> list[ProgramGridCell]:
    """Aynı dönem takvimlerinde gerçek saat kesişimi; pasif revizyonlar/günler/slotlar hariç."""
    excluded = set(exclude_cell_ids or set())
    excluded.add(cell.pk)
    qs = (
        ProgramGridCell.objects.filter(
            weekly_day__day_of_week=cell.weekly_day.day_of_week,
            weekly_day__is_active=True,
            timeslot__is_active=True,
            timeslot__start_time__lt=cell.timeslot.end_time,
            timeslot__end_time__gt=cell.timeslot.start_time,
            ogretmen_id=teacher.id,
            status=CellStatus.FILLED,
            is_active=True,
        )
        .exclude(pk__in=excluded)
        .select_related(
            'sinif', 'ders', 'timeslot', 'weekly_day',
            'schedule_version', 'schedule_version__term', 'schedule_version__weekly_cycle',
        )
    )
    if cell.schedule_version_id:
        term_id = getattr(cell.schedule_version, 'term_id', None)
        if term_id:
            qs = qs.filter(schedule_version__term_id=term_id)
        qs = qs.filter(
            Q(schedule_version_id=cell.schedule_version_id) | Q(schedule_version__is_active=True)
        )
    else:
        qs = qs.filter(schedule_version__isnull=True)
    return list(qs.order_by('sinif__ad', 'timeslot__start_time', 'id'))


def _check_teacher_conflict(
    cell: ProgramGridCell,
    teacher: Personel,
    exclude_cell_ids: Optional[set[int]] = None,
) -> None:
    conflicts = _find_teacher_conflicts(cell, teacher, exclude_cell_ids=exclude_cell_ids)
    if conflicts:
        sinif_ad = conflicts[0].sinif.ad if conflicts[0].sinif_id else '?'
        raise ManualPlacementError(
            f'Öğretmen aynı saatte başka sınıfta ({sinif_ad}) dolu.',
            'ogretmen_id',
            conflicts=[_serialize_conflict_item(c) for c in conflicts],
        )


def _clear_conflict_cells(conflicts: list[ProgramGridCell]) -> list[dict]:
    """Çakışan diğer sınıf hücrelerini kilitleyip atomik olarak boşaltır."""
    if not conflicts:
        return []
    conflict_ids = [c.id for c in conflicts]
    # Postgres select_for_update + nullable FK hatasını önlemek için önce satırları kilitle
    list(
        ProgramGridCell.objects.select_for_update()
        .filter(pk__in=conflict_ids, is_active=True)
        .values_list('id', flat=True)
    )
    locked_cells = list(
        ProgramGridCell.objects.select_related(
            'schedule_version', 'schedule_version__term', 'schedule_version__weekly_cycle',
            'sinif', 'ders', 'timeslot',
        ).filter(pk__in=conflict_ids, is_active=True)
    )
    cleared_items: list[dict] = []
    for bc in locked_cells:
        version = bc.schedule_version
        if version and version.is_locked:
            sinif_ad = bc.sinif.ad if bc.sinif_id else 'Diğer sınıf'
            raise ManualPlacementError(
                f'{sinif_ad} sınıfının bağlı olduğu program yayında (kilitli); önce taslağa alın.',
                'version',
            )
        _assert_writable(bc)
        info = _serialize_conflict_item(bc)
        if not bc.clear():
            raise ManualPlacementError('Çakışan hücre temizlenemedi.', 'status')
        cleared_items.append(info)
        try:
            from apps.academic.domain.schedule_change_log import ScheduleChangeAction
            from apps.academic.services.lesson_session_service import log_schedule_change
            log_schedule_change(
                action=ScheduleChangeAction.CELL_CLEAR,
                summary=f'Çakışma çözümü · {info["classroom_name"]} · {info["lesson_name"]}',
                detail={'cell_id': bc.id, 'sinif_id': bc.sinif_id, 'reason': 'conflict_resolve'},
                term=bc.schedule_version.term if bc.schedule_version_id else None,
                schedule_version=bc.schedule_version,
            )
        except Exception:
            logger.warning('log_schedule_change failed in _clear_conflict_cells cell_id=%s', bc.id, exc_info=True)
    return cleared_items


@transaction.atomic
def fill_cell(
    *,
    cell_id: int,
    class_lesson_plan_id: int,
    ogretmen_id: Optional[int] = None,
    notes: Optional[str] = None,
    resolve_conflicts: bool = False,
    cleared_out: Optional[list[dict]] = None,
) -> ProgramGridCell:
    try:
        cell = ProgramGridCell.objects.select_for_update(of=('self',)).select_related(
            'schedule_version', 'schedule_version__term', 'sinif', 'weekly_day', 'timeslot',
        ).get(pk=cell_id, is_active=True)
    except ProgramGridCell.DoesNotExist:
        raise ManualPlacementError('Hücre bulunamadı.', 'cell_id')

    _assert_writable(cell)

    try:
        plan = ClassLessonPlan.objects.select_related(
            'ders', 'ogretmen', 'sinif', 'term',
        ).get(pk=class_lesson_plan_id, is_active=True)
    except ClassLessonPlan.DoesNotExist:
        raise ManualPlacementError('Sınıf ders planı bulunamadı.', 'class_lesson_plan_id')

    if not cell.sinif_id:
        raise ManualPlacementError('Hücre bir sınıfa bağlı değil.', 'sinif')
    if plan.sinif_id != cell.sinif_id:
        raise ManualPlacementError('Plan, hücrenin sınıfına ait değil.', 'class_lesson_plan_id')
    if cell.schedule_version and plan.term_id != cell.schedule_version.term_id:
        raise ManualPlacementError('Plan, programın dönemine ait değil.', 'class_lesson_plan_id')

    teacher = _resolve_teacher(plan, ogretmen_id)

    # Haftalık saat limiti: aynı plan bu versiyon+sınıfta weekly_hours'ı aşamaz
    if cell.schedule_version_id and cell.sinif_id:
        placed_qs = ProgramGridCell.objects.filter(
            schedule_version_id=cell.schedule_version_id,
            sinif_id=cell.sinif_id,
            class_lesson_plan_id=plan.id,
            status=CellStatus.FILLED,
            is_active=True,
        ).exclude(pk=cell.pk)
        # Üzerine yazılacak hücre zaten bu plana aitse sayaca eklenmez (exclude ile)
        placed_count = placed_qs.count()
        if placed_count >= plan.weekly_hours:
            raise ManualPlacementError(
                f'"{plan.ders.ad}" için haftalık {plan.weekly_hours} saat tamamlandı; '
                'fazla ders eklenemez.',
                'class_lesson_plan_id',
            )

    conflicts = _find_teacher_conflicts(cell, teacher)
    if conflicts:
        if not resolve_conflicts:
            sinif_ad = conflicts[0].sinif.ad if conflicts[0].sinif_id else '?'
            raise ManualPlacementError(
                f'Öğretmen aynı saatte başka sınıfta ({sinif_ad}) dolu.',
                'ogretmen_id',
                conflicts=[_serialize_conflict_item(c) for c in conflicts],
            )
        cleared = _clear_conflict_cells(conflicts)
        if cleared_out is not None:
            cleared_out.extend(cleared)

    # Dolu hücreyi üzerine yazmadan önce temizle
    if cell.status == CellStatus.FILLED:
        cell.clear()
        cell.refresh_from_db()

    if not cell.is_available:
        raise ManualPlacementError('Hücre yerleştirme için müsait değil.', 'status')

    ok = cell.fill(
        ders=plan.ders,
        ogretmen=teacher,
        class_lesson_plan=plan,
        is_double_block_start=bool(plan.is_double_block),
    )
    if not ok:
        raise ManualPlacementError('Hücre doldurulamadı.', 'status')

    if notes is not None:
        cell.notes = notes
        cell.save(update_fields=['notes', 'updated_at'])

    try:
        from apps.academic.domain.schedule_change_log import ScheduleChangeAction
        from apps.academic.services.lesson_session_service import log_schedule_change
        log_schedule_change(
            action=ScheduleChangeAction.CELL_FILL,
            summary=f'Hücre dolduruldu · {plan.ders.ad}',
            detail={
                'cell_id': cell.id,
                'plan_id': plan.id,
                'sinif_id': cell.sinif_id,
                'teacher_id': teacher.id,
            },
            term=cell.schedule_version.term if cell.schedule_version_id else None,
            schedule_version=cell.schedule_version,
        )
    except Exception:
        logger.warning('log_schedule_change failed in fill_cell cell_id=%s', cell.id, exc_info=True)

    return ProgramGridCell.objects.select_related(
        'ders', 'ogretmen', 'sinif', 'weekly_day', 'timeslot', 'class_lesson_plan', 'schedule_version',
    ).get(pk=cell.id)


@transaction.atomic
def clear_cell(*, cell_id: int) -> ProgramGridCell:
    try:
        cell = ProgramGridCell.objects.select_for_update(of=('self',)).select_related(
            'schedule_version', 'schedule_version__term',
        ).get(pk=cell_id, is_active=True)
    except ProgramGridCell.DoesNotExist:
        raise ManualPlacementError('Hücre bulunamadı.', 'cell_id')

    _assert_writable(cell)

    if cell.status == CellStatus.EMPTY:
        return cell

    ok = cell.clear()
    if not ok:
        raise ManualPlacementError('Hücre temizlenemedi.', 'status')

    try:
        from apps.academic.domain.schedule_change_log import ScheduleChangeAction
        from apps.academic.services.lesson_session_service import log_schedule_change
        log_schedule_change(
            action=ScheduleChangeAction.CELL_CLEAR,
            summary='Hücre temizlendi',
            detail={'cell_id': cell.id, 'sinif_id': cell.sinif_id},
            term=cell.schedule_version.term if cell.schedule_version_id else None,
            schedule_version=cell.schedule_version,
        )
    except Exception:
        logger.warning('log_schedule_change failed in clear_cell cell_id=%s', cell.id, exc_info=True)

    return ProgramGridCell.objects.select_related(
        'ders', 'ogretmen', 'sinif', 'weekly_day', 'timeslot',
    ).get(pk=cell.id)


def clear_placements(
    *,
    schedule_version_id: int,
    classroom_id: Optional[int] = None,
    classroom_ids: Optional[list[int]] = None,
) -> dict:
    """Seçili programdaki dolu yerleşimleri boşaltır. Kilitli hücreler durur."""
    from apps.academic.domain.schedule_version import ScheduleVersion
    schedule_version = ScheduleVersion.objects.select_related('term').filter(
        pk=schedule_version_id,
    ).first()
    if schedule_version is None:
        raise ManualPlacementError('Program bulunamadı.', 'schedule_version')
    if schedule_version.is_locked:
        raise ManualPlacementError('Program kilitli; yerleşimler temizlenemez.', 'version')
    if schedule_version.term_id and getattr(schedule_version.term, 'schedule_locked', False):
        raise ManualPlacementError('Dönem programı kilitli; yerleşimler temizlenemez.', 'term')

    if classroom_ids is not None:
        if len(classroom_ids) == 0:
            return {
                'cleared': 0,
                'skipped_locked': 0,
                'cleared_classrooms': 0,
                'previous_placements': [],
            }

    qs = ProgramGridCell.objects.filter(
        schedule_version_id=schedule_version_id,
        is_active=True,
        status=CellStatus.FILLED,
    )
    locked = ProgramGridCell.objects.filter(
        schedule_version_id=schedule_version_id,
        is_active=True,
        status=CellStatus.LOCKED,
    )
    if classroom_ids is not None:
        qs = qs.filter(sinif_id__in=classroom_ids)
        locked = locked.filter(sinif_id__in=classroom_ids)
    elif classroom_id:
        qs = qs.filter(sinif_id=classroom_id)
        locked = locked.filter(sinif_id=classroom_id)

    cleared = 0
    cleared_classrooms: set[int] = set()
    previous_placements: list[dict[str, int]] = []
    with transaction.atomic():
        cells = list(
            qs.select_for_update(of=('self',)).order_by(
                'sinif_id', 'weekly_day__order', 'timeslot__order', 'id',
            )
        )
        for cell in cells:
            plan_id = cell.class_lesson_plan_id
            sinif_id = cell.sinif_id
            if cell.clear():
                cleared += 1
                if sinif_id:
                    cleared_classrooms.add(sinif_id)
                if plan_id:
                    previous_placements.append({
                        'cell_id': cell.id,
                        'class_lesson_plan_id': plan_id,
                    })
        if cleared:
            try:
                from apps.academic.domain.schedule_change_log import ScheduleChangeAction
                from apps.academic.services.lesson_session_service import log_schedule_change
                log_schedule_change(
                    action=ScheduleChangeAction.CELL_CLEAR,
                    summary=(
                        f'Yerleşimler temizlendi ({len(cleared_classrooms)} sınıf · {cleared} hücre)'
                        if len(cleared_classrooms) > 1
                        else 'Yerleşimler temizlendi'
                    ),
                    detail={
                        'schedule_version_id': schedule_version_id,
                        'sinif_id': classroom_id,
                        'sinif_ids': sorted(cleared_classrooms),
                        'cleared': cleared,
                    },
                    term=schedule_version.term,
                    schedule_version=schedule_version,
                )
            except Exception:
                pass
    return {
        'cleared': cleared,
        'skipped_locked': locked.count(),
        'cleared_classrooms': len(cleared_classrooms),
        'previous_placements': previous_placements,
    }


@transaction.atomic
def restore_placements(
    *,
    term_id: int,
    items: list[dict],
    clear_cell_ids: Optional[list[int]] = None,
    clear_version_id: Optional[int] = None,
    clear_classroom_ids: Optional[list[int]] = None,
    clear_all_in_version: bool = False,
) -> dict:
    """Toplu temizleme, kopyalama veya çakışma çözümünü atomik olarak geri alır."""
    if clear_version_id and (clear_all_in_version or clear_classroom_ids is not None):
        if clear_all_in_version:
            clear_placements(schedule_version_id=clear_version_id)
        elif clear_classroom_ids:
            clear_placements(schedule_version_id=clear_version_id, classroom_ids=clear_classroom_ids)

    if clear_cell_ids:
        list(
            ProgramGridCell.objects.select_for_update()
            .filter(pk__in=clear_cell_ids, is_active=True)
            .values_list('id', flat=True)
        )
        to_clear = list(
            ProgramGridCell.objects.select_related('schedule_version', 'schedule_version__term')
            .filter(pk__in=clear_cell_ids, is_active=True)
        )
        for c in to_clear:
            _assert_writable(c)
            if c.status == CellStatus.FILLED:
                c.clear()

    if not items:
        return {'restored': 0}

    cell_ids = [int(it['cell_id']) for it in items]
    plan_ids = list({int(it['class_lesson_plan_id']) for it in items})

    list(
        ProgramGridCell.objects.select_for_update()
        .filter(pk__in=cell_ids, is_active=True)
        .values_list('id', flat=True)
    )
    cells_by_id = {
        c.id: c
        for c in ProgramGridCell.objects.select_related(
            'schedule_version', 'schedule_version__term', 'sinif', 'weekly_day', 'timeslot',
        ).filter(pk__in=cell_ids, is_active=True)
    }
    plans_by_id = {
        p.id: p
        for p in ClassLessonPlan.objects.select_related(
            'ders', 'ogretmen', 'sinif', 'term',
        ).filter(pk__in=plan_ids, is_active=True)
    }

    restored = 0
    for it in items:
        cid = int(it['cell_id'])
        pid = int(it['class_lesson_plan_id'])
        cell = cells_by_id.get(cid)
        plan = plans_by_id.get(pid)
        if not cell:
            raise ManualPlacementError('Geri yüklenecek hücre bulunamadı.', 'cell_id')
        if not plan:
            raise ManualPlacementError('Geri yüklenecek ders planı bulunamadı.', 'class_lesson_plan_id')
        _assert_writable(cell)
        if cell.schedule_version and cell.schedule_version.term_id != term_id:
            raise ManualPlacementError('Hücre seçili döneme ait değil.', 'term_id')
        if plan.sinif_id != cell.sinif_id or plan.term_id != term_id:
            raise ManualPlacementError('Plan hücreyle uyuşmuyor.', 'class_lesson_plan_id')

        teacher = _resolve_teacher(plan, None)
        _check_teacher_conflict(cell, teacher)

        if cell.schedule_version_id and cell.sinif_id:
            placed_count = (
                ProgramGridCell.objects.filter(
                    schedule_version_id=cell.schedule_version_id,
                    sinif_id=cell.sinif_id,
                    class_lesson_plan_id=plan.id,
                    status=CellStatus.FILLED,
                    is_active=True,
                )
                .exclude(pk=cell.pk)
                .count()
            )
            if placed_count >= plan.weekly_hours:
                raise ManualPlacementError(
                    f'"{plan.ders.ad}" için haftalık {plan.weekly_hours} saat sınırı aşılıyor.',
                    'class_lesson_plan_id',
                )

        if cell.status == CellStatus.FILLED:
            cell.clear()
            cell.refresh_from_db()
        if not cell.fill(
            ders=plan.ders,
            ogretmen=teacher,
            class_lesson_plan=plan,
            is_double_block_start=bool(plan.is_double_block),
        ):
            raise ManualPlacementError('Hücre geri yüklenemedi.', 'status')
        restored += 1

    if restored:
        try:
            from apps.academic.domain.schedule_change_log import ScheduleChangeAction
            from apps.academic.services.lesson_session_service import log_schedule_change
            first_cell = next(iter(cells_by_id.values()))
            log_schedule_change(
                action=ScheduleChangeAction.CELL_FILL,
                summary=f'Yerleşimler geri alındı ({restored} hücre)',
                detail={'restored': restored},
                term=first_cell.schedule_version.term if first_cell.schedule_version_id else None,
                schedule_version=first_cell.schedule_version,
            )
        except Exception:
            pass

    return {'restored': restored}


def _reload_cell(cell_id: int) -> ProgramGridCell:
    return ProgramGridCell.objects.select_related(
        'ders', 'ogretmen', 'sinif', 'weekly_day', 'timeslot', 'class_lesson_plan',
        'schedule_version', 'schedule_version__term',
    ).get(pk=cell_id)


@transaction.atomic
def swap_cells(
    *,
    source_cell_id: int,
    target_cell_id: int,
    resolve_conflicts: bool = False,
    cleared_out: Optional[list[dict]] = None,
) -> Tuple[ProgramGridCell, ProgramGridCell]:
    """Dolu hücredeki dersi boş hücreye atomik taşı veya iki dolu hücreyi yer değiştir."""
    if source_cell_id == target_cell_id:
        raise ManualPlacementError('Aynı hücre seçildi.', 'cell_id')

    # Nullable FK select_related + FOR UPDATE Postgres'te hata verir; önce kilitle, sonra yükle
    locked_ids = list(
        ProgramGridCell.objects.select_for_update()
        .filter(pk__in=[source_cell_id, target_cell_id], is_active=True)
        .values_list('id', flat=True)
    )
    if len(locked_ids) != 2:
        raise ManualPlacementError('Hücre bulunamadı.', 'cell_id')

    cells = list(
        ProgramGridCell.objects.select_related(
            'schedule_version',
            'schedule_version__term',
            'sinif',
            'weekly_day',
            'timeslot',
            'class_lesson_plan',
            'class_lesson_plan__ders',
            'class_lesson_plan__ogretmen',
            'ders',
            'ogretmen',
        ).filter(pk__in=[source_cell_id, target_cell_id])
    )
    by_id = {c.id: c for c in cells}
    source = by_id[source_cell_id]
    target = by_id[target_cell_id]

    _assert_writable(source)
    _assert_writable(target)

    if source.status != CellStatus.FILLED:
        raise ManualPlacementError(
            'Taşımak veya yer değiştirmek için kaynak hücre dolu olmalı.',
            'status',
        )
    if not source.class_lesson_plan_id:
        raise ManualPlacementError('Kaynak hücrede ders planı eksik.', 'class_lesson_plan_id')
    if source.sinif_id != target.sinif_id:
        raise ManualPlacementError('Sadece aynı sınıf içinde taşınabilir veya yer değiştirilebilir.', 'sinif')
    if source.schedule_version_id != target.schedule_version_id:
        raise ManualPlacementError('Hücreler aynı programda olmalı.', 'version')

    if target.status == CellStatus.EMPTY:
        plan_a = source.class_lesson_plan
        teacher_a = source.ogretmen or _resolve_teacher(plan_a, None)
        notes_a = source.notes
        double_a = bool(source.is_double_block_start)

        conflicts = _find_teacher_conflicts(target, teacher_a, exclude_cell_ids={source.id})
        if conflicts:
            if not resolve_conflicts:
                sinif_ad = conflicts[0].sinif.ad if conflicts[0].sinif_id else '?'
                raise ManualPlacementError(
                    f'Öğretmen aynı saatte başka sınıfta ({sinif_ad}) dolu.',
                    'ogretmen_id',
                    conflicts=[_serialize_conflict_item(c) for c in conflicts],
                )
            cleared = _clear_conflict_cells(conflicts)
            if cleared_out is not None:
                cleared_out.extend(cleared)

        if not source.clear():
            raise ManualPlacementError('Kaynak hücre temizlenemedi.', 'status')

        target.refresh_from_db()

        if not target.fill(
            ders=plan_a.ders,
            ogretmen=teacher_a,
            class_lesson_plan=plan_a,
            is_double_block_start=double_a,
        ):
            raise ManualPlacementError('Hedef hücre doldurulamadı.', 'status')
        target.notes = notes_a
        target.save(update_fields=['notes', 'updated_at'])

        try:
            from apps.academic.domain.schedule_change_log import ScheduleChangeAction
            from apps.academic.services.lesson_session_service import log_schedule_change
            log_schedule_change(
                action=ScheduleChangeAction.CELL_FILL,
                summary=f'Hücre taşındı · {plan_a.ders.ad}',
                detail={
                    'source_cell_id': source_cell_id,
                    'target_cell_id': target_cell_id,
                    'plan_a_id': plan_a.id,
                    'mode': 'move',
                },
                term=source.schedule_version.term if source.schedule_version_id else None,
                schedule_version=source.schedule_version,
            )
        except Exception:
            logger.warning(
                'log_schedule_change failed in swap_cells(move) source_cell_id=%s',
                source_cell_id,
                exc_info=True,
            )

        return _reload_cell(source.id), _reload_cell(target.id)
    if target.status != CellStatus.FILLED:
        raise ManualPlacementError(
            'Hedef hücre boş veya dolu olmalı.',
            'status',
        )
    if not target.class_lesson_plan_id:
        raise ManualPlacementError('Hedef hücrede ders planı eksik.', 'class_lesson_plan_id')

    if source.class_lesson_plan_id == target.class_lesson_plan_id:
        return _reload_cell(source.id), _reload_cell(target.id)
    plan_a = source.class_lesson_plan
    plan_b = target.class_lesson_plan
    teacher_a = source.ogretmen or _resolve_teacher(plan_a, None)
    teacher_b = target.ogretmen or _resolve_teacher(plan_b, None)
    notes_a = source.notes
    notes_b = target.notes
    double_a = bool(source.is_double_block_start)
    double_b = bool(target.is_double_block_start)

    conflicts_a = _find_teacher_conflicts(target, teacher_a, exclude_cell_ids={source.id, target.id})
    conflicts_b = _find_teacher_conflicts(source, teacher_b, exclude_cell_ids={source.id, target.id})
    combined_conflicts: list[ProgramGridCell] = []
    seen_conflict_ids: set[int] = set()
    for bc in (*conflicts_a, *conflicts_b):
        if bc.id not in seen_conflict_ids:
            seen_conflict_ids.add(bc.id)
            combined_conflicts.append(bc)
    if combined_conflicts:
        if not resolve_conflicts:
            sinif_ad = combined_conflicts[0].sinif.ad if combined_conflicts[0].sinif_id else '?'
            raise ManualPlacementError(
                f'Öğretmen aynı saatte başka sınıfta ({sinif_ad}) dolu.',
                'ogretmen_id',
                conflicts=[_serialize_conflict_item(c) for c in combined_conflicts],
            )
        cleared = _clear_conflict_cells(combined_conflicts)
        if cleared_out is not None:
            cleared_out.extend(cleared)

    if not source.clear() or not target.clear():
        raise ManualPlacementError('Hücreler temizlenemedi.', 'status')

    source.refresh_from_db()
    target.refresh_from_db()

    if not target.fill(
        ders=plan_a.ders,
        ogretmen=teacher_a,
        class_lesson_plan=plan_a,
        is_double_block_start=double_a,
    ):
        raise ManualPlacementError('Hedef hücre doldurulamadı.', 'status')
    target.notes = notes_a
    target.save(update_fields=['notes', 'updated_at'])

    if not source.fill(
        ders=plan_b.ders,
        ogretmen=teacher_b,
        class_lesson_plan=plan_b,
        is_double_block_start=double_b,
    ):
        raise ManualPlacementError('Kaynak hücre doldurulamadı.', 'status')
    source.notes = notes_b
    source.save(update_fields=['notes', 'updated_at'])

    try:
        from apps.academic.domain.schedule_change_log import ScheduleChangeAction
        from apps.academic.services.lesson_session_service import log_schedule_change
        log_schedule_change(
            action=ScheduleChangeAction.CELL_FILL,
            summary=f'Hücreler yer değiştirdi · {plan_a.ders.ad} ↔ {plan_b.ders.ad}',
            detail={
                'source_cell_id': source_cell_id,
                'target_cell_id': target_cell_id,
                'plan_a_id': plan_a.id,
                'plan_b_id': plan_b.id,
                'mode': 'swap',
            },
            term=source.schedule_version.term if source.schedule_version_id else None,
            schedule_version=source.schedule_version,
        )
    except Exception:
        logger.warning(
            'log_schedule_change failed in swap_cells source_cell_id=%s',
            source_cell_id,
            exc_info=True,
        )

    return _reload_cell(source.id), _reload_cell(target.id)


def get_fill_summary(*, term_id: int, weekly_cycle_id: int, sube_id: int) -> dict[str, dict[str, int]]:
    """Seçili saat programındaki her sınıfın dolu / toplam hücre sayısını tek sorguda döndürür."""
    from django.db.models import Count, Q
    from apps.academic.domain.schedule_version import ScheduleVersion

    version = (
        ScheduleVersion.objects.filter(
            term_id=term_id,
            weekly_cycle_id=weekly_cycle_id,
            weekly_cycle__sube_id=sube_id,
            is_active=True,
        )
        .order_by('-id')
        .first()
    )
    if not version:
        return {}

    rows = (
        ProgramGridCell.objects.filter(
            schedule_version=version,
            is_active=True,
            sinif_id__isnull=False,
            weekly_day__is_active=True,
            timeslot__is_active=True,
        )
        .values('sinif_id')
        .annotate(
            total=Count('id'),
            filled=Count('id', filter=Q(status=CellStatus.FILLED)),
        )
    )
    return {
        str(r['sinif_id']): {'filled': int(r['filled']), 'total': int(r['total'])}
        for r in rows
    }


def _time_overlaps(a_start, a_end, b_start, b_end) -> bool:
    if not (a_start and a_end and b_start and b_end):
        return False
    return a_start < b_end and b_start < a_end


def get_teacher_slot_preview(
    *,
    term_id: int,
    weekly_cycle_id: int,
    classroom_id: int,
    teacher_id: int,
) -> dict[str, dict[str, object]]:
    """
    Bir öğretmen için seçili sınıfın tüm hücrelerinde yerleştirmeden ÖNCE
    (1) başka sınıfla çakışma (conflict) ve
    (2) kapalı saat / sözleşme uyarısı (warning)
    bilgisini toplu döndürür.
    """
    from types import SimpleNamespace
    from apps.academic.domain.schedule_version import ScheduleVersion
    from apps.academic.services.teacher_availability_service import (
        evaluate_cells_teacher_warnings,
    )

    version = (
        ScheduleVersion.objects.filter(
            term_id=term_id,
            weekly_cycle_id=weekly_cycle_id,
            is_active=True,
        )
        .order_by('-id')
        .first()
    )
    if not version:
        return {}

    target_cells = list(
        ProgramGridCell.objects.filter(
            schedule_version=version,
            sinif_id=classroom_id,
            is_active=True,
            weekly_day__is_active=True,
            timeslot__is_active=True,
        ).select_related('weekly_day', 'timeslot', 'schedule_version', 'sinif')
    )
    if not target_cells:
        return {}

    busy_cells = list(
        ProgramGridCell.objects.filter(
            schedule_version__term_id=term_id,
            schedule_version__is_active=True,
            ogretmen_id=teacher_id,
            status=CellStatus.FILLED,
            is_active=True,
            weekly_day__is_active=True,
            timeslot__is_active=True,
        )
        .exclude(schedule_version=version, sinif_id=classroom_id)
        .select_related(
            'sinif', 'ders', 'weekly_day', 'timeslot',
            'schedule_version', 'schedule_version__term', 'schedule_version__weekly_cycle',
        )
    )

    busy_by_dow: dict[int, list[ProgramGridCell]] = {}
    for bc in busy_cells:
        busy_by_dow.setdefault(bc.weekly_day.day_of_week, []).append(bc)

    # Mevcut uyarı motorunu sahte (in-memory) FILLED hücrelerle yeniden kullan
    virtual_cells = [
        SimpleNamespace(
            id=c.id,
            status=CellStatus.FILLED,
            ogretmen_id=teacher_id,
            sinif_id=c.sinif_id,
            sinif=c.sinif,
            weekly_day_id=c.weekly_day_id,
            weekly_day=c.weekly_day,
            timeslot_id=c.timeslot_id,
            timeslot=c.timeslot,
            schedule_version_id=c.schedule_version_id,
            schedule_version=c.schedule_version,
            weekly_cycle_id=c.weekly_cycle_id,
        )
        for c in target_cells
    ]
    warnings_by_id = evaluate_cells_teacher_warnings(virtual_cells)

    hints: dict[str, dict[str, object]] = {}
    for cell in target_cells:
        dow = cell.weekly_day.day_of_week
        ts = cell.timeslot
        conflict_reasons: list[str] = []
        conflict_items: list[dict] = []
        for bc in busy_by_dow.get(dow, []):
            bts = bc.timeslot
            if _time_overlaps(ts.start_time, ts.end_time, bts.start_time, bts.end_time):
                cls_name = bc.sinif.ad if bc.sinif_id else 'Başka sınıf'
                ders_name = bc.ders.ad if bc.ders_id else 'Ders'
                time_txt = (
                    f"{bts.start_time.strftime('%H:%M')}–{bts.end_time.strftime('%H:%M')}"
                    if bts.start_time and bts.end_time
                    else ''
                )
                conflict_reasons.append(f'{cls_name} · {ders_name}' + (f' ({time_txt})' if time_txt else ''))
                conflict_items.append(_serialize_conflict_item(bc))

        warn_reasons = [w['message'] for w in warnings_by_id.get(cell.id, []) if w.get('message')]
        if conflict_reasons:
            hints[str(cell.id)] = {
                'level': 'conflict',
                'reasons': [*conflict_reasons, *warn_reasons],
                'conflicts': conflict_items,
            }
        elif warn_reasons:
            hints[str(cell.id)] = {
                'level': 'warning',
                'reasons': warn_reasons,
            }

    return hints


@transaction.atomic
def copy_classroom_placements(
    *,
    source_classroom_id: int,
    target_classroom_id: int,
    term_id: int,
    weekly_cycle_id: int,
    mode: str = 'fill_empty',
) -> dict:
    """Kaynak sınıfın haftalık yerleşimlerini aynı programdaki hedef sınıfa kopyalar."""
    from apps.academic.domain.class_lesson_plan import ClassLessonPlan
    from apps.academic.domain.schedule_version import ScheduleVersion

    if source_classroom_id == target_classroom_id:
        raise ManualPlacementError('Kaynak ve hedef sınıf aynı olamaz.', 'target_classroom_id')

    if mode not in ('fill_empty', 'replace'):
        mode = 'fill_empty'

    version = (
        ScheduleVersion.objects.select_related('term')
        .filter(
            term_id=term_id,
            weekly_cycle_id=weekly_cycle_id,
            is_active=True,
        )
        .order_by('-id')
        .first()
    )
    if not version:
        raise ManualPlacementError('Bu saat programı için aktif versiyon bulunamadı.', 'version')
    if version.is_locked:
        raise ManualPlacementError('Yayındaki program kilitlidir; önce taslağa alın.', 'is_locked')
    if version.term_id and getattr(version.term, 'schedule_locked', False):
        raise ManualPlacementError('Dönem programı kilitlidir.', 'schedule_locked')

    source_cells = list(
        ProgramGridCell.objects.filter(
            schedule_version=version,
            sinif_id=source_classroom_id,
            status=CellStatus.FILLED,
            is_active=True,
            ders_id__isnull=False,
        ).select_related('weekly_day', 'timeslot', 'ders')
    )
    if not source_cells:
        raise ManualPlacementError('Kaynak sınıfta kopyalanacak yerleşim bulunmuyor.', 'source_classroom_id')

    target_locked_ids = list(
        ProgramGridCell.objects.select_for_update()
        .filter(
            schedule_version=version,
            sinif_id=target_classroom_id,
            is_active=True,
        )
        .values_list('id', flat=True)
    )
    if not target_locked_ids:
        raise ManualPlacementError('Hedef sınıf bu saat programına bağlı değil.', 'target_classroom_id')

    target_cells = list(
        ProgramGridCell.objects.filter(pk__in=target_locked_ids)
        .select_related('weekly_day', 'timeslot', 'schedule_version', 'schedule_version__term')
    )
    target_by_slot: dict[tuple[int, int], ProgramGridCell] = {
        (c.weekly_day_id, c.timeslot_id): c for c in target_cells
    }

    previous_placements = [
        {'cell_id': c.id, 'class_lesson_plan_id': c.class_lesson_plan_id}
        for c in target_cells
        if c.status == CellStatus.FILLED and c.class_lesson_plan_id
    ]

    if mode == 'replace':
        for c in target_cells:
            if c.status == CellStatus.FILLED:
                c.clear()
                c.refresh_from_db()

    target_plans = list(
        ClassLessonPlan.objects.filter(
            term_id=term_id,
            sinif_id=target_classroom_id,
            is_active=True,
        ).select_related('ders', 'ogretmen')
    )
    plan_by_ders: dict[int, ClassLessonPlan] = {p.ders_id: p for p in target_plans}

    placed_counts: dict[int, int] = {}
    for c in target_cells:
        if c.status == CellStatus.FILLED and c.class_lesson_plan_id:
            placed_counts[c.class_lesson_plan_id] = placed_counts.get(c.class_lesson_plan_id, 0) + 1

    copied = 0
    skipped_occupied = 0
    skipped_no_plan: list[str] = []
    skipped_conflicts: list[str] = []
    skipped_limit: list[str] = []

    for sc in source_cells:
        tc = target_by_slot.get((sc.weekly_day_id, sc.timeslot_id))
        if not tc:
            continue
        if tc.status == CellStatus.FILLED:
            skipped_occupied += 1
            continue
        if tc.status != CellStatus.EMPTY:
            skipped_occupied += 1
            continue

        plan = plan_by_ders.get(sc.ders_id)
        if not plan or not plan.ogretmen_id:
            label = sc.ders.ad if sc.ders_id else 'Ders'
            if label not in skipped_no_plan:
                skipped_no_plan.append(label)
            continue

        used = placed_counts.get(plan.id, 0)
        if used >= plan.weekly_hours:
            if plan.ders.ad not in skipped_limit:
                skipped_limit.append(plan.ders.ad)
            continue

        try:
            _check_teacher_conflict(tc, plan.ogretmen)
        except ManualPlacementError:
            label = f'{plan.ders.ad} ({sc.weekly_day.name})'
            skipped_conflicts.append(label)
            continue

        if tc.fill(
            ders=plan.ders,
            ogretmen=plan.ogretmen,
            class_lesson_plan=plan,
            is_double_block_start=bool(plan.is_double_block),
        ):
            placed_counts[plan.id] = used + 1
            copied += 1

    try:
        from apps.academic.domain.schedule_change_log import ScheduleChangeAction
        from apps.academic.services.lesson_session_service import log_schedule_change
        log_schedule_change(
            action=ScheduleChangeAction.CELL_FILL,
            summary=f'Sınıf yerleşimi kopyalandı ({copied} ders)',
            detail={
                'source_classroom_id': source_classroom_id,
                'target_classroom_id': target_classroom_id,
                'mode': mode,
                'copied': copied,
            },
            term=version.term,
            schedule_version=version,
        )
    except Exception:
        logger.warning(
            'log_schedule_change failed in copy_classroom_placements target=%s',
            target_classroom_id,
            exc_info=True,
        )

    return {
        'copied': copied,
        'skipped_occupied': skipped_occupied,
        'skipped_no_plan': skipped_no_plan,
        'skipped_conflicts': skipped_conflicts,
        'skipped_limit': skipped_limit,
        'previous_placements': previous_placements,
    }
