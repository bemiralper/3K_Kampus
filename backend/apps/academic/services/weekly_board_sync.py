"""
Atomic sync service for the 7-day Program Kurulumu board drawer.

Updates WeeklyCycle, WeeklyDay, ScheduleTemplate and TimeSlot rows inside a
single DB transaction so failed saves never leave orphaned templates or broken
slot orders/overlaps.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import time as time_cls
from typing import Any

from django.db import IntegrityError, transaction
from django.utils import timezone

from apps.academic.domain.lesson_session import LessonSession
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.teacher_availability import TeacherAvailabilityCell
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import ProgramTipi, WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay

_HM_RE = re.compile(r'^(\d{1,2}):(\d{2})(?::\d{2})?$')
_SHORT_DAY_LABELS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
_VALID_PROGRAM_TIPI = {choice.value for choice in ProgramTipi}
_TEMP_ORDER_BASE = 10000


class BoardSyncError(Exception):
    """Structured user-facing validation error (plain Turkish, no jargon)."""

    def __init__(
        self,
        message: str,
        *,
        title: str = 'Kaydedilemedi',
        field: str | None = None,
        day_of_week: int | None = None,
        status_code: int = 400,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.title = title
        self.field = field
        self.day_of_week = day_of_week
        self.status_code = status_code

    def to_payload(self) -> dict[str, Any]:
        return {
            'success': False,
            'error': self.message,
            'error_title': self.title,
            'field': self.field,
            'day_of_week': self.day_of_week,
        }


@dataclass(frozen=True)
class _ParsedSlot:
    slot_id: int | None
    start_min: int
    end_min: int
    start_time: time_cls
    end_time: time_cls

    @property
    def start_hm(self) -> str:
        return _fmt_min(self.start_min)

    @property
    def end_hm(self) -> str:
        return _fmt_min(self.end_min)


def _fmt_min(total: int) -> str:
    return f'{total // 60:02d}:{total % 60:02d}'


def _parse_hm(raw: Any) -> tuple[int, time_cls] | None:
    if not isinstance(raw, str):
        return None
    m = _HM_RE.match(raw.strip())
    if not m:
        return None
    h, mn = int(m.group(1)), int(m.group(2))
    if h < 0 or h > 23 or mn < 0 or mn > 59:
        return None
    return h * 60 + mn, time_cls(h, mn)


def _signature(slots: list[_ParsedSlot]) -> tuple[tuple[int, int], ...]:
    return tuple((s.start_min, s.end_min) for s in slots)


def _template_lesson_slot_map(template_id: int) -> dict[tuple[int, int], int]:
    """Map (start_min, end_min) -> active LESSON TimeSlot.id for a template."""
    rows = (
        TimeSlot.objects.filter(
            schedule_template_id=template_id,
            is_active=True,
            slot_type=SlotType.LESSON,
        )
        .order_by('order', 'id')
        .values_list('id', 'start_time', 'end_time')
    )
    mapping: dict[tuple[int, int], int] = {}
    for slot_id, st, en in rows:
        if not st or not en:
            continue
        key = (st.hour * 60 + st.minute, en.hour * 60 + en.minute)
        mapping.setdefault(key, slot_id)
    return mapping


def relink_day_cells_to_template(
    day_obj: WeeklyDay,
    new_template_id: int,
    *,
    slot_id_remap: dict[int, int] | None = None,
    deactivate_unmatched: bool = False,
    dry_run: bool = False,
) -> dict[str, int]:
    """
    Re-point active ProgramGridCell, linked LessonSession, and TeacherAvailabilityCell
    rows on a WeeklyDay to matching LESSON slots in new_template_id.

    Preserves ProgramGridCell.id (and therefore FILLED lessons + LessonSession FKs)
    whenever a day switches from a shared template to a newly cloned/assigned template.
    When deactivate_unmatched=True, orphaned cells whose slots were removed or no longer
    match the new template are cleanly cleared and deactivated so they cannot cause
    invisible teacher conflicts.
    """
    slot_map = _template_lesson_slot_map(new_template_id)
    valid_slot_ids = set(slot_map.values())
    remap = {
        old_id: new_id
        for old_id, new_id in (slot_id_remap or {}).items()
        if new_id in valid_slot_ids
    }
    stats = {
        'cells_relinked': 0,
        'cells_unmatched': 0,
        'cells_conflicted': 0,
        'cells_deactivated': 0,
        'sessions_relinked': 0,
        'availability_relinked': 0,
    }
    active_cells = list(
        ProgramGridCell.objects.select_for_update()
        .filter(weekly_day=day_obj, is_active=True)
        .select_related('timeslot')
    )
    if not slot_map:
        if deactivate_unmatched and not dry_run and active_cells:
            now = timezone.now()
            deactivated_ids = [c.id for c in active_cells]
            ProgramGridCell.objects.filter(pk__in=deactivated_ids).update(
                is_active=False,
                status=CellStatus.EMPTY,
                ders=None,
                ogretmen=None,
                class_lesson_plan=None,
                is_double_block_start=False,
                double_block_partner=None,
                updated_at=now,
            )
            stats['cells_deactivated'] = len(deactivated_ids)
        return stats

    if active_cells:
        now = timezone.now()
        existing_keys = {
            (c.schedule_version_id, c.sinif_id, c.timeslot_id)
            for c in active_cells
        }
        deactivated_ids: list[int] = []
        for cell in active_cells:
            target_ts_id = remap.get(cell.timeslot_id)
            if target_ts_id is None:
                if cell.timeslot_id in valid_slot_ids:
                    target_ts_id = cell.timeslot_id
                else:
                    ts = cell.timeslot
                    if ts and ts.start_time and ts.end_time:
                        key = (
                            ts.start_time.hour * 60 + ts.start_time.minute,
                            ts.end_time.hour * 60 + ts.end_time.minute,
                        )
                        target_ts_id = slot_map.get(key)
            if not target_ts_id:
                stats['cells_unmatched'] += 1
                if deactivate_unmatched and not dry_run:
                    old_key = (cell.schedule_version_id, cell.sinif_id, cell.timeslot_id)
                    existing_keys.discard(old_key)
                    cell.is_active = False
                    cell.status = CellStatus.EMPTY
                    cell.ders = None
                    cell.ogretmen = None
                    cell.class_lesson_plan = None
                    cell.is_double_block_start = False
                    cell.double_block_partner = None
                    cell.save(update_fields=[
                        'is_active', 'status', 'ders', 'ogretmen', 'class_lesson_plan',
                        'is_double_block_start', 'double_block_partner', 'updated_at',
                    ])
                    deactivated_ids.append(cell.id)
                    stats['cells_deactivated'] += 1
                continue
            if cell.timeslot_id == target_ts_id and cell.schedule_template_id == new_template_id:
                continue
            old_ts_id = cell.timeslot_id
            old_key = (cell.schedule_version_id, cell.sinif_id, old_ts_id)
            new_key = (cell.schedule_version_id, cell.sinif_id, target_ts_id)
            if target_ts_id != old_ts_id and new_key in existing_keys:
                stats['cells_conflicted'] += 1
                continue
            if not dry_run:
                cell.timeslot_id = target_ts_id
                cell.schedule_template_id = new_template_id
                cell.save(update_fields=['timeslot', 'schedule_template', 'updated_at'])
                if target_ts_id != old_ts_id:
                    updated_sessions = LessonSession.objects.filter(
                        source_grid_cell_id=cell.id,
                        timeslot_id=old_ts_id,
                    ).update(timeslot_id=target_ts_id)
                    stats['sessions_relinked'] += updated_sessions
            existing_keys.discard(old_key)
            existing_keys.add(new_key)
            stats['cells_relinked'] += 1

        if deactivated_ids and not dry_run:
            ProgramGridCell.objects.filter(
                double_block_partner_id__in=deactivated_ids,
                is_active=True,
            ).update(
                is_double_block_start=False,
                double_block_partner=None,
                updated_at=now,
            )

    avail_rows = list(
        TeacherAvailabilityCell.objects.select_for_update()
        .filter(
            weekly_cycle_id=day_obj.weekly_cycle_id,
            day_of_week=day_obj.day_of_week,
        )
        .select_related('timeslot')
    )
    if avail_rows:
        avail_keys = {
            (a.availability_set_id, a.timeslot_id)
            for a in avail_rows
        }
        for avail in avail_rows:
            target_ts_id = remap.get(avail.timeslot_id)
            if target_ts_id is None:
                ts = avail.timeslot
                if not ts or not ts.start_time or not ts.end_time:
                    continue
                key = (
                    ts.start_time.hour * 60 + ts.start_time.minute,
                    ts.end_time.hour * 60 + ts.end_time.minute,
                )
                target_ts_id = slot_map.get(key)
            if not target_ts_id or target_ts_id == avail.timeslot_id:
                continue
            old_akey = (avail.availability_set_id, avail.timeslot_id)
            new_akey = (avail.availability_set_id, target_ts_id)
            if new_akey in avail_keys:
                continue
            if not dry_run:
                avail.timeslot_id = target_ts_id
                avail.save(update_fields=['timeslot', 'updated_at'])
            avail_keys.discard(old_akey)
            avail_keys.add(new_akey)
            stats['availability_relinked'] += 1

    return stats


def relink_mismatched_active_days(
    *,
    weekly_cycle_ids: list[int] | None = None,
    dry_run: bool = False,
) -> list[dict[str, Any]]:
    """Repair active WeeklyDay rows whose grid cells still point to an old template's slots."""
    qs = WeeklyDay.objects.filter(
        is_active=True,
        weekly_cycle__is_active=True,
        schedule_template_id__isnull=False,
    ).select_related('weekly_cycle')
    if weekly_cycle_ids is not None:
        qs = qs.filter(weekly_cycle_id__in=weekly_cycle_ids)

    reports: list[dict[str, Any]] = []
    with transaction.atomic():
        for day_obj in qs.order_by('weekly_cycle_id', 'day_of_week'):
            stats = relink_day_cells_to_template(
                day_obj,
                day_obj.schedule_template_id,
                dry_run=dry_run,
            )
            if stats['cells_relinked'] or stats['availability_relinked'] or stats['cells_conflicted']:
                reports.append({
                    'weekly_cycle_id': day_obj.weekly_cycle_id,
                    'weekly_cycle_name': day_obj.weekly_cycle.name,
                    'weekly_day_id': day_obj.id,
                    'day_name': day_obj.name,
                    'schedule_template_id': day_obj.schedule_template_id,
                    **stats,
                })
    return reports


def _template_lesson_signature(template_id: int) -> tuple[tuple[int, int], ...]:
    rows = (
        TimeSlot.objects.filter(
            schedule_template_id=template_id,
            is_active=True,
            slot_type=SlotType.LESSON,
        )
        .order_by('start_time', 'end_time', 'order')
        .values_list('start_time', 'end_time')
    )
    return tuple(
        (st.hour * 60 + st.minute, en.hour * 60 + en.minute)
        for st, en in rows
        if st and en
    )


def _unique_template_name(base: str, *, kurum_id: int, sube_id: int | None) -> str:
    clean = (base or '').strip()[:92] or 'Program Saatleri'
    qs = ScheduleTemplate.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        is_active=True,
    )
    if not qs.filter(name__iexact=clean).exists():
        return clean
    for i in range(2, 200):
        candidate = f'{clean[:88]} ({i})'
        if not qs.filter(name__iexact=candidate).exists():
            return candidate
    return f'{clean[:80]} {uuid.uuid4().hex[:6]}'


def _build_break_specs(
    lessons: list[_ParsedSlot],
    existing_lunches: list[tuple[int, int, str]],
) -> list[tuple[int, str, time_cls, time_cls, str]]:
    """Return break rows (after_lesson_idx, slot_type, start_time, end_time, name)."""
    breaks: list[tuple[int, str, time_cls, time_cls, str]] = []
    for idx in range(1, len(lessons)):
        prev_end = lessons[idx - 1].end_min
        curr_start = lessons[idx].start_min
        gap = curr_start - prev_end
        if gap <= 0:
            continue
        start_t = lessons[idx - 1].end_time
        end_t = lessons[idx].start_time
        if gap < 30:
            breaks.append((idx, SlotType.SHORT_BREAK, start_t, end_t, 'Teneffüs'))
            continue
        matched_lunch = next(
            (label for st, en, label in existing_lunches if abs(st - prev_end) <= 10 and abs(en - curr_start) <= 10),
            None,
        )
        if matched_lunch or (prev_end >= 10 * 60 and curr_start <= 16 * 60):
            breaks.append((idx, SlotType.LUNCH_BREAK, start_t, end_t, matched_lunch or 'Öğle Arası'))
        elif prev_end >= 16 * 60:
            breaks.append((idx, SlotType.EVENING_BREAK, start_t, end_t, 'Akşam Arası'))
        else:
            breaks.append((idx, SlotType.CUSTOM_BREAK, start_t, end_t, 'Ara'))
    return breaks


def _validate_payload(body: dict[str, Any]) -> tuple[str, str, bool, dict[int, tuple[bool, list[_ParsedSlot]]]]:
    name = str(body.get('name') or '').strip()
    if len(name) < 2:
        raise BoardSyncError(
            'Program adı en az 2 karakter olmalıdır.',
            title='Program adı eksik',
            field='name',
        )
    if len(name) > 100:
        raise BoardSyncError(
            'Program adı en fazla 100 karakter olabilir.',
            title='Program adı çok uzun',
            field='name',
        )

    program_tipi = str(body.get('program_tipi') or ProgramTipi.GRUP).strip().upper()
    if program_tipi not in _VALID_PROGRAM_TIPI:
        raise BoardSyncError(
            'Geçerli bir program türü seçin (Grup, Birebir veya Genel).',
            title='Geçersiz program türü',
            field='program_tipi',
        )

    is_default = bool(body.get('is_default', False))

    raw_days = body.get('days')
    if not isinstance(raw_days, list) or not raw_days:
        raise BoardSyncError(
            'Haftalık gün listesi eksik. Sayfayı yenileyip tekrar deneyin.',
            title='Gün bilgisi bulunamadı',
            field='days',
        )

    parsed_days: dict[int, tuple[bool, list[_ParsedSlot]]] = {}
    for entry in raw_days:
        if not isinstance(entry, dict):
            continue
        dow = entry.get('day_of_week')
        if not isinstance(dow, int) or dow < 0 or dow > 6:
            raise BoardSyncError('Geçersiz gün bilgisi gönderildi.', title='Gün hatası', field='days')
        enabled = bool(entry.get('is_active', False))
        raw_slots = entry.get('slots') or []
        if not enabled:
            parsed_days[dow] = (False, [])
            continue
        if not isinstance(raw_slots, list) or not raw_slots:
            day_label = DayOfWeek(dow).label
            raise BoardSyncError(
                f'{day_label} günü açık ama hiç ders saati eklenmemiş. Saat ekleyin veya günü kapatın.',
                title=f'{day_label} günü boş',
                field='days',
                day_of_week=dow,
            )

        day_label = DayOfWeek(dow).label
        slots: list[_ParsedSlot] = []
        for idx, raw_s in enumerate(raw_slots, start=1):
            if not isinstance(raw_s, dict):
                continue
            st_parsed = _parse_hm(raw_s.get('start'))
            en_parsed = _parse_hm(raw_s.get('end'))
            if st_parsed is None or en_parsed is None:
                raise BoardSyncError(
                    f'{day_label} {idx}. ders için geçerli bir başlangıç ve bitiş saati girin (SS:DD).',
                    title='Geçersiz saat formatı',
                    field='days',
                    day_of_week=dow,
                )
            st_min, st_t = st_parsed
            en_min, en_t = en_parsed
            if en_min <= st_min:
                raise BoardSyncError(
                    f'{day_label} {idx}. dersin bitiş saati ({_fmt_min(en_min)}), '
                    f'başlangıç saatinden ({_fmt_min(st_min)}) sonra olmalıdır.',
                    title='Saat sırası hatalı',
                    field='days',
                    day_of_week=dow,
                )
            raw_id = raw_s.get('id')
            slot_id = int(raw_id) if isinstance(raw_id, int) and raw_id > 0 else None
            slots.append(_ParsedSlot(slot_id=slot_id, start_min=st_min, end_min=en_min, start_time=st_t, end_time=en_t))

        slots.sort(key=lambda s: (s.start_min, s.end_min))
        for i in range(1, len(slots)):
            prev, curr = slots[i - 1], slots[i]
            if curr.start_min < prev.end_min:
                raise BoardSyncError(
                    f'{day_label} gününde {prev.start_hm}–{prev.end_hm} ile '
                    f'{curr.start_hm}–{curr.end_hm} saatleri çakışıyor. '
                    'Saatleri düzeltip tekrar kaydedin.',
                    title='Çakışan ders saatleri',
                    field='days',
                    day_of_week=dow,
                )
        parsed_days[dow] = (True, slots)

    for dow in range(7):
        parsed_days.setdefault(dow, (False, []))

    if not any(enabled for enabled, _ in parsed_days.values()):
        raise BoardSyncError(
            'En az bir günü açık yapın ve ders saatlerini ekleyin.',
            title='Açık gün seçilmedi',
            field='days',
        )

    return name, program_tipi, is_default, parsed_days


def _sync_template_slots_in_place(template: ScheduleTemplate, lessons: list[_ParsedSlot]) -> None:
    """Update LESSON rows in place (preserving PKs/FKs) and rebuild break rows safely."""
    all_active = list(
        TimeSlot.objects.select_for_update()
        .filter(schedule_template=template, is_active=True)
        .order_by('order', 'id')
    )
    existing_lessons = [s for s in all_active if s.slot_type == SlotType.LESSON]
    existing_lunches = [
        (
            s.start_time.hour * 60 + s.start_time.minute,
            s.end_time.hour * 60 + s.end_time.minute,
            s.name or 'Öğle Arası',
        )
        for s in all_active
        if s.slot_type == SlotType.LUNCH_BREAK and s.start_time and s.end_time
    ]
    break_specs = _build_break_specs(lessons, existing_lunches)
    breaks_after = {after_idx: (stype, st_t, en_t, lbl) for after_idx, stype, st_t, en_t, lbl in break_specs}

    # Match incoming lessons to existing LESSON rows (by id first, then unused index)
    existing_by_id = {s.id: s for s in existing_lessons}
    matched_targets: list[TimeSlot | None] = [None] * len(lessons)
    used_ids: set[int] = set()

    for idx, draft in enumerate(lessons):
        if draft.slot_id and draft.slot_id in existing_by_id and draft.slot_id not in used_ids:
            matched_targets[idx] = existing_by_id[draft.slot_id]
            used_ids.add(draft.slot_id)

    unused_existing = [s for s in existing_lessons if s.id not in used_ids]
    unused_cursor = 0
    for idx in range(len(lessons)):
        if matched_targets[idx] is None and unused_cursor < len(unused_existing):
            target = unused_existing[unused_cursor]
            unused_cursor += 1
            matched_targets[idx] = target
            used_ids.add(target.id)

    # Deactivate old breaks and surplus LESSON rows (bypasses transient clean conflicts)
    TimeSlot.objects.filter(schedule_template=template, is_active=True).exclude(
        pk__in=used_ids
    ).update(is_active=False, updated_at=timezone.now())

    # Move kept LESSON rows to non-colliding temporary orders so final order writes never hit unique constraint
    now = timezone.now()
    for tmp_idx, slot_obj in enumerate(existing_lessons):
        if slot_obj.id in used_ids:
            TimeSlot.objects.filter(pk=slot_obj.id).update(order=_TEMP_ORDER_BASE + tmp_idx)

    # Build final sequential order (1, 2, 3, ...) across lessons + breaks
    new_rows: list[TimeSlot] = []
    order_seq = 1
    for idx, draft in enumerate(lessons):
        lesson_order = order_seq
        order_seq += 1
        lesson_name = f'{idx + 1}. Ders'
        target = matched_targets[idx]
        if target is not None:
            TimeSlot.objects.filter(pk=target.id).update(
                name=lesson_name,
                order=lesson_order,
                start_time=draft.start_time,
                end_time=draft.end_time,
                slot_type=SlotType.LESSON,
                is_active=True,
                updated_at=now,
            )
        else:
            new_rows.append(
                TimeSlot(
                    schedule_template=template,
                    slot_type=SlotType.LESSON,
                    name=lesson_name,
                    start_time=draft.start_time,
                    end_time=draft.end_time,
                    order=lesson_order,
                    is_active=True,
                )
            )

        brk = breaks_after.get(idx + 1)
        if brk is not None:
            stype, st_t, en_t, lbl = brk
            new_rows.append(
                TimeSlot(
                    schedule_template=template,
                    slot_type=stype,
                    name=lbl[:50],
                    start_time=st_t,
                    end_time=en_t,
                    order=order_seq,
                    is_active=True,
                )
            )
            order_seq += 1

    if new_rows:
        TimeSlot.objects.bulk_create(new_rows)


def _create_template_with_slots(
    *,
    kurum_id: int,
    sube_id: int | None,
    name: str,
    description: str,
    lessons: list[_ParsedSlot],
) -> ScheduleTemplate:
    template = ScheduleTemplate.objects.create(
        kurum_id=kurum_id,
        sube_id=sube_id,
        name=name[:100],
        description=description,
        is_active=True,
        is_default=False,
    )
    break_specs = _build_break_specs(lessons, [])
    breaks_after = {after_idx: (stype, st_t, en_t, lbl) for after_idx, stype, st_t, en_t, lbl in break_specs}
    rows: list[TimeSlot] = []
    order_seq = 1
    for idx, draft in enumerate(lessons):
        rows.append(
            TimeSlot(
                schedule_template=template,
                slot_type=SlotType.LESSON,
                name=f'{idx + 1}. Ders',
                start_time=draft.start_time,
                end_time=draft.end_time,
                order=order_seq,
                is_active=True,
            )
        )
        order_seq += 1
        brk = breaks_after.get(idx + 1)
        if brk is not None:
            stype, st_t, en_t, lbl = brk
            rows.append(
                TimeSlot(
                    schedule_template=template,
                    slot_type=stype,
                    name=lbl[:50],
                    start_time=st_t,
                    end_time=en_t,
                    order=order_seq,
                    is_active=True,
                )
            )
            order_seq += 1
    TimeSlot.objects.bulk_create(rows)
    return template


def _build_day_slot_remap(
    *,
    day_lessons: list[_ParsedSlot],
    target_template_id: int,
) -> dict[int, int]:
    """Map incoming draft.slot_id -> active LESSON TimeSlot.id in target_template_id."""
    if not any(d.slot_id for d in day_lessons):
        return {}
    ordered_new = list(
        TimeSlot.objects.filter(
            schedule_template_id=target_template_id,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        .order_by('order', 'id')
        .values_list('id', flat=True)
    )
    remap: dict[int, int] = {}
    for idx, draft in enumerate(day_lessons):
        if draft.slot_id and idx < len(ordered_new):
            remap[draft.slot_id] = ordered_new[idx]
    return remap


def _ensure_bound_version_cells(
    cycle: WeeklyCycle,
    active_versions: list[ScheduleVersion],
    bound_classrooms_by_version: dict[int, list[int]],
) -> None:
    """Create missing EMPTY grid cells for already-bound classrooms after hours/days expand."""
    if not active_versions:
        return
    from apps.academic.services.grid_engine import GridEngine

    engine = GridEngine(cycle)
    day_slot_pairs = list(engine.iter_day_slot_pairs())
    if not day_slot_pairs:
        return

    for version in active_versions:
        sinif_ids = bound_classrooms_by_version.get(version.id) or []
        if not sinif_ids:
            continue
        existing_keys = set(
            ProgramGridCell.objects.filter(
                schedule_version=version,
                sinif_id__in=sinif_ids,
                is_active=True,
            ).values_list('sinif_id', 'weekly_day_id', 'timeslot_id')
        )
        to_create: list[ProgramGridCell] = []
        for sid in sinif_ids:
            for day, slot, tpl in day_slot_pairs:
                key = (sid, day.id, slot.id)
                if key in existing_keys:
                    continue
                existing_keys.add(key)
                to_create.append(
                    ProgramGridCell(
                        schedule_template=tpl or version.schedule_template,
                        weekly_cycle=cycle,
                        schedule_version=version,
                        weekly_day=day,
                        timeslot=slot,
                        sinif_id=sid,
                        status=CellStatus.EMPTY,
                        is_active=True,
                    )
                )
        if to_create:
            ProgramGridCell.objects.bulk_create(to_create)


def sync_weekly_board(
    *,
    kurum_id: int,
    sube_id: int | None,
    cycle: WeeklyCycle | None,
    body: dict[str, Any],
) -> WeeklyCycle:
    """Validate and atomically persist a 7-day weekly hour board."""
    name, program_tipi, is_default, parsed_days = _validate_payload(body)

    # Check unique active WeeklyCycle name inside (kurum, sube)
    name_qs = WeeklyCycle.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        name__iexact=name,
        is_active=True,
    )
    if cycle is not None:
        name_qs = name_qs.exclude(pk=cycle.pk)
    conflict = name_qs.first()
    if conflict:
        raise BoardSyncError(
            f'"{conflict.name}" adında aktif bir saat programı zaten var. '
            'Farklı bir ad yazın veya listedeki programı düzenleyin.',
            title='Bu ad zaten kullanılıyor',
            field='name',
        )

    active_dows = [dow for dow in range(7) if parsed_days[dow][0]]

    try:
        with transaction.atomic():
            active_versions: list[ScheduleVersion] = []
            bound_classrooms_by_version: dict[int, list[int]] = {}
            if cycle is not None:
                active_versions = list(
                    ScheduleVersion.objects.filter(weekly_cycle=cycle, is_active=True)
                    .select_related('schedule_template')
                )
                for ver in active_versions:
                    bound_classrooms_by_version[ver.id] = list(
                        dict.fromkeys(
                            ProgramGridCell.objects.filter(
                                schedule_version=ver,
                                is_active=True,
                                sinif_id__isnull=False,
                            )
                            .order_by('sinif_id')
                            .values_list('sinif_id', flat=True)
                            .distinct()
                        )
                    )

            # Templates referenced by OTHER cycles/versions must never be mutated in place
            other_used_ids: set[int] = set()
            other_cycles_qs = WeeklyCycle.objects.filter(kurum_id=kurum_id, sube_id=sube_id)
            if cycle is not None:
                other_cycles_qs = other_cycles_qs.exclude(pk=cycle.pk)
            for t_id in other_cycles_qs.filter(schedule_template_id__isnull=False).values_list(
                'schedule_template_id', flat=True
            ):
                other_used_ids.add(t_id)
            for t_id in WeeklyDay.objects.filter(
                weekly_cycle__in=other_cycles_qs,
                schedule_template_id__isnull=False,
            ).values_list('schedule_template_id', flat=True):
                other_used_ids.add(t_id)
            other_versions_qs = ScheduleVersion.objects.filter(
                weekly_cycle__kurum_id=kurum_id,
                weekly_cycle__sube_id=sube_id,
                schedule_template_id__isnull=False,
            )
            if cycle is not None:
                other_versions_qs = other_versions_qs.exclude(weekly_cycle_id=cycle.pk)
            for t_id in other_versions_qs.values_list('schedule_template_id', flat=True):
                other_used_ids.add(t_id)

            original_day_tpl: dict[int, int] = {}
            if cycle is not None:
                for d in cycle.weekly_days.filter(is_active=True, schedule_template_id__isnull=False):
                    if d.schedule_template_id:
                        original_day_tpl[d.day_of_week] = d.schedule_template_id

            # Group active days with identical lesson time signatures
            groups: list[tuple[tuple[tuple[int, int], ...], list[int], list[_ParsedSlot]]] = []
            sig_to_idx: dict[tuple[tuple[int, int], ...], int] = {}
            for dow in active_dows:
                slots = parsed_days[dow][1]
                sig = _signature(slots)
                if sig in sig_to_idx:
                    groups[sig_to_idx[sig]][1].append(dow)
                else:
                    sig_to_idx[sig] = len(groups)
                    groups.append((sig, [dow], slots))

            reused_ids: set[int] = set()
            day_to_template_id: dict[int, int] = {}

            for sig, dows, slots in groups:
                assigned_id: int | None = None

                # 1. If a day already points to a shared template whose hours are UNCHANGED,
                #    keep that link read-only (zero unnecessary cloning, zero FK churn).
                if cycle is not None:
                    for dow in dows:
                        cand_id = original_day_tpl.get(dow)
                        if not cand_id or cand_id in reused_ids:
                            continue
                        if cand_id in other_used_ids:
                            cand_exists = ScheduleTemplate.objects.filter(
                                pk=cand_id,
                                kurum_id=kurum_id,
                                sube_id=sube_id,
                                is_active=True,
                            ).exists()
                            if cand_exists and _template_lesson_signature(cand_id) == sig:
                                assigned_id = cand_id
                                break

                # 2. Otherwise reuse an exclusive active template owned by this cycle and update in place
                if assigned_id is None and cycle is not None:
                    for dow in dows:
                        cand_id = original_day_tpl.get(dow)
                        if not cand_id or cand_id in other_used_ids or cand_id in reused_ids:
                            continue
                        cand_tpl = (
                            ScheduleTemplate.objects.select_for_update()
                            .filter(pk=cand_id, kurum_id=kurum_id, sube_id=sube_id, is_active=True)
                            .first()
                        )
                        if cand_tpl is not None:
                            _sync_template_slots_in_place(cand_tpl, slots)
                            assigned_id = cand_tpl.id
                            break

                # 3. Otherwise create a brand-new template inside the same atomic transaction
                if assigned_id is None:
                    suffix = (
                        'Saatleri'
                        if len(groups) == 1
                        else ', '.join(_SHORT_DAY_LABELS[d] for d in dows)
                    )
                    tpl_name = _unique_template_name(
                        f'{name} — {suffix}',
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                    )
                    created_tpl = _create_template_with_slots(
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                        name=tpl_name,
                        description=f'{name} haftalık programından otomatik oluşturuldu',
                        lessons=slots,
                    )
                    assigned_id = created_tpl.id

                reused_ids.add(assigned_id)
                for dow in dows:
                    day_to_template_id[dow] = assigned_id

            if cycle is None:
                cycle = WeeklyCycle.objects.create(
                    kurum_id=kurum_id,
                    sube_id=sube_id,
                    schedule_template=None,
                    name=name,
                    program_tipi=program_tipi,
                    is_default=is_default,
                    is_active=True,
                    color='#7c3aed' if program_tipi == ProgramTipi.BIREBIR else '#0262a7',
                    icon='calendar',
                )
            else:
                cycle.name = name
                cycle.program_tipi = program_tipi
                cycle.is_default = is_default
                cycle.is_active = True
                cycle.save(update_fields=['name', 'program_tipi', 'is_default', 'is_active', 'updated_at'])

            cycle.ensure_default_unique()

            existing_days = {d.day_of_week: d for d in cycle.weekly_days.select_for_update().all()}
            now = timezone.now()
            for dow in range(7):
                is_active = parsed_days[dow][0]
                tpl_id = day_to_template_id[dow] if is_active else None
                day_label = DayOfWeek(dow).label
                if dow in existing_days:
                    d_obj = existing_days[dow]
                    d_obj.name = day_label
                    d_obj.order = dow + 1
                    d_obj.is_active = is_active
                    d_obj.schedule_template_id = tpl_id
                    d_obj.save(update_fields=['name', 'order', 'is_active', 'schedule_template', 'updated_at'])
                else:
                    d_obj = WeeklyDay.objects.create(
                        weekly_cycle=cycle,
                        day_of_week=dow,
                        name=day_label,
                        order=dow + 1,
                        is_active=is_active,
                        schedule_template_id=tpl_id,
                        note='',
                    )
                if is_active and tpl_id:
                    day_remap = _build_day_slot_remap(
                        day_lessons=parsed_days[dow][1],
                        target_template_id=tpl_id,
                    )
                    relink_day_cells_to_template(
                        d_obj,
                        tpl_id,
                        slot_id_remap=day_remap,
                        deactivate_unmatched=True,
                    )
                elif not is_active:
                    closed_ids = list(
                        ProgramGridCell.objects.filter(
                            weekly_day=d_obj,
                            is_active=True,
                        ).values_list('id', flat=True)
                    )
                    if closed_ids:
                        ProgramGridCell.objects.filter(pk__in=closed_ids).update(
                            is_active=False,
                            status=CellStatus.EMPTY,
                            ders=None,
                            ogretmen=None,
                            class_lesson_plan=None,
                            is_double_block_start=False,
                            double_block_partner=None,
                            updated_at=now,
                        )

            _ensure_bound_version_cells(cycle, active_versions, bound_classrooms_by_version)
    except IntegrityError as exc:
        err_text = str(exc)
        if 'unique_work_calendar_name' in err_text:
            raise BoardSyncError(
                f'"{name}" adında aktif bir saat programı zaten var. '
                'Farklı bir ad yazın veya listedeki programı düzenleyin.',
                title='Bu ad zaten kullanılıyor',
                field='name',
            ) from exc
        if 'unique_order_per_template_active' in err_text:
            raise BoardSyncError(
                'Ders saatleri sıralanırken çakışma oluştu. Sayfayı yenileyip tekrar deneyin.',
                title='Saat sırası çakışması',
                field='days',
            ) from exc
        raise

    return (
        WeeklyCycle.objects.select_related('schedule_template')
        .prefetch_related('weekly_days__schedule_template')
        .get(pk=cycle.pk)
    )
