"""
Grid Engine Service

Program Grid oluşturma servisi.
WeeklyDay × TimeSlot(LESSON türleri) = ProgramGridCell

BREAK slotları grid'e dahil edilmez, sadece LESSON slot_type grid hücresi üretir.
"""

from dataclasses import dataclass
from typing import List, Optional

from apps.academic.domain import (
    WeeklyCycle, 
    WeeklyDay, 
    TimeSlot, 
    ProgramGridCell,
    CellStatus,
    SlotType,
)


@dataclass
class GridCellPreview:
    """Grid hücresi önizleme verisi."""
    weekly_day_id: int
    weekly_day_name: str
    day_of_week: int
    timeslot_id: int
    timeslot_name: str
    start_time: str
    end_time: str
    order: int


@dataclass  
class GridPreviewResult:
    """Grid önizleme sonucu."""
    schedule_template_id: int
    schedule_template_name: str
    weekly_cycle_id: int
    weekly_cycle_name: str
    total_days: int
    total_slots: int
    total_cells: int
    cells: List[GridCellPreview]


@dataclass
class GridGenerateResult:
    """Grid oluşturma sonucu."""
    schedule_template_id: int
    weekly_cycle_id: int
    created_count: int
    skipped_count: int
    cells: List[ProgramGridCell]


@dataclass
class VersionGridEnsureResult:
    """Versiyon + sınıf için grid iskeleti sonucu."""
    schedule_version_id: int
    classroom_id: int
    created_count: int
    existing_count: int
    total_cells: int


@dataclass
class VersionGridUnbindResult:
    """Sınıfı çalışma takviminden ayırma sonucu."""
    schedule_version_id: int
    classroom_id: int
    cell_count: int
    filled_count: int
    deactivated_count: int


class GridEngine:
    """
    Program Grid oluşturma motoru.
    
    WeeklyDay × (o güne ait TimeSlot LESSON) = ProgramGridCell.
    BREAK slotları dahil edilmez.
    Şablon önce gün satırından, yoksa cycle.schedule_template (legacy) alınır.
    """
    
    def __init__(self, weekly_cycle: WeeklyCycle, template_fallback=None):
        self.weekly_cycle = weekly_cycle
        self.template_fallback = template_fallback
        self.schedule_template = (
            weekly_cycle.primary_schedule_template()
            or template_fallback
        )
    
    def get_active_days(self) -> List[WeeklyDay]:
        """Aktif günleri getir."""
        return list(
            self.weekly_cycle.weekly_days
            .filter(is_active=True)
            .select_related('schedule_template')
            .order_by('order')
        )

    def resolve_day_template(self, day: WeeklyDay):
        """Günün ders saati şablonu (gün → cycle → primary/fallback)."""
        if day.schedule_template_id and day.schedule_template and day.schedule_template.is_active:
            return day.schedule_template
        cycle_tpl = self.weekly_cycle.schedule_template
        if cycle_tpl is not None and getattr(cycle_tpl, 'is_active', True):
            return cycle_tpl
        if self.schedule_template is not None and getattr(self.schedule_template, 'is_active', True):
            return self.schedule_template
        return self.template_fallback

    def get_lesson_slots_for_day(self, day: WeeklyDay) -> List[TimeSlot]:
        template = self.resolve_day_template(day)
        if not template:
            return []
        return list(
            TimeSlot.objects
            .filter(
                schedule_template=template,
                is_active=True,
                slot_type=SlotType.LESSON,
            )
            .order_by('order')
        )
    
    def get_lesson_slots(self) -> List[TimeSlot]:
        """
        Birincil şablonun LESSON slotları (legacy / tek şablon görünümü).
        """
        if not self.schedule_template:
            return []
        return list(
            TimeSlot.objects
            .filter(
                schedule_template=self.schedule_template,
                is_active=True,
                slot_type=SlotType.LESSON,
            )
            .order_by('order')
        )

    def iter_day_slot_pairs(self):
        for day in self.get_active_days():
            for slot in self.get_lesson_slots_for_day(day):
                yield day, slot, self.resolve_day_template(day)
    
    def generate_preview(self) -> GridPreviewResult:
        """
        Grid önizlemesi oluştur.
        
        Returns:
            GridPreviewResult: Önizleme verisi
        """
        if not self.schedule_template:
            raise ValueError('Çalışma takviminde aktif günlere bağlı ders saati şablonu yok.')

        cells = []
        day_ids = set()
        slot_ids = set()
        for day, slot, _tpl in self.iter_day_slot_pairs():
            day_ids.add(day.id)
            slot_ids.add(slot.id)
            cells.append(GridCellPreview(
                weekly_day_id=day.id,
                weekly_day_name=day.name,
                day_of_week=day.day_of_week,
                timeslot_id=slot.id,
                timeslot_name=slot.name,
                start_time=slot.start_time.strftime('%H:%M'),
                end_time=slot.end_time.strftime('%H:%M'),
                order=slot.order,
            ))
        
        return GridPreviewResult(
            schedule_template_id=self.schedule_template.id,
            schedule_template_name=self.schedule_template.name,
            weekly_cycle_id=self.weekly_cycle.id,
            weekly_cycle_name=self.weekly_cycle.name,
            total_days=len(day_ids),
            total_slots=len(slot_ids),
            total_cells=len(cells),
            cells=cells,
        )
    
    def generate_cells(self, overwrite: bool = False) -> GridGenerateResult:
        """
        Grid hücrelerini oluştur.
        
        Args:
            overwrite: True ise mevcut hücreleri sil ve yeniden oluştur
            
        Returns:
            GridGenerateResult: Oluşturma sonucu
        """
        if not self.schedule_template:
            raise ValueError('Çalışma takviminde aktif günlere bağlı ders saati şablonu yok.')

        created_count = 0
        skipped_count = 0
        created_cells = []
        
        # Overwrite modunda önce mevcut hücreleri sil
        if overwrite:
            ProgramGridCell.objects.filter(
                weekly_cycle=self.weekly_cycle,
                schedule_version__isnull=True,
            ).delete()
        
        for day, slot, template in self.iter_day_slot_pairs():
            if not template:
                continue
            existing = ProgramGridCell.objects.filter(
                weekly_cycle=self.weekly_cycle,
                weekly_day=day,
                timeslot=slot,
                schedule_version__isnull=True,
                is_active=True,
            ).first()
            
            if existing:
                skipped_count += 1
                continue
            
            cell = ProgramGridCell.objects.create(
                schedule_template=template,
                weekly_cycle=self.weekly_cycle,
                weekly_day=day,
                timeslot=slot,
                status=CellStatus.EMPTY,
            )
            created_cells.append(cell)
            created_count += 1
        
        return GridGenerateResult(
            schedule_template_id=self.schedule_template.id,
            weekly_cycle_id=self.weekly_cycle.id,
            created_count=created_count,
            skipped_count=skipped_count,
            cells=created_cells,
        )
    
    def clear_cells(self) -> int:
        """
        Bu döngüye ait tüm grid hücrelerini sil.
        
        Returns:
            int: Silinen hücre sayısı
        """
        deleted_count, _ = ProgramGridCell.objects.filter(
            weekly_cycle=self.weekly_cycle,
            schedule_version__isnull=True,
        ).delete()
        return deleted_count
    
    def get_grid_matrix(self) -> dict:
        """
        Grid'i matris formatında döndür.
        
        Returns:
            {
                'days': [{'id': 1, 'name': 'Pazartesi', ...}, ...],
                'slots': [{'id': 1, 'name': '1. Ders', ...}, ...],
                'matrix': {
                    'day_1': {
                        'slot_1': {'cell_id': 1, 'status': 'EMPTY', ...},
                        'slot_2': {...},
                    },
                    ...
                }
            }
        """
        days = self.get_active_days()
        slots_by_id = {}
        for day in days:
            for slot in self.get_lesson_slots_for_day(day):
                slots_by_id[slot.id] = slot
        slots = sorted(slots_by_id.values(), key=lambda s: (s.order, s.id))
        
        # Mevcut hücreleri getir
        cells = ProgramGridCell.objects.filter(
            weekly_cycle=self.weekly_cycle,
            schedule_version__isnull=True,
        ).select_related('weekly_day', 'timeslot')
        
        # Cell lookup dict
        cell_lookup = {}
        for cell in cells:
            key = (cell.weekly_day_id, cell.timeslot_id)
            cell_lookup[key] = cell
        
        # Build matrix
        matrix = {}
        for day in days:
            day_key = f'day_{day.id}'
            matrix[day_key] = {}
            day_slot_ids = {s.id for s in self.get_lesson_slots_for_day(day)}
            
            for slot in slots:
                slot_key = f'slot_{slot.id}'
                if slot.id not in day_slot_ids:
                    matrix[day_key][slot_key] = None
                    continue
                cell = cell_lookup.get((day.id, slot.id))
                
                if cell:
                    matrix[day_key][slot_key] = {
                        'cell_id': cell.id,
                        'status': cell.status,
                        'notes': cell.notes,
                        'is_active': cell.is_active,
                    }
                else:
                    matrix[day_key][slot_key] = None
        
        return {
            'days': [
                {
                    'id': day.id,
                    'name': day.name,
                    'day_of_week': day.day_of_week,
                    'order': day.order,
                }
                for day in days
            ],
            'slots': [
                {
                    'id': slot.id,
                    'name': slot.name,
                    'start_time': slot.start_time.strftime('%H:%M'),
                    'end_time': slot.end_time.strftime('%H:%M'),
                    'order': slot.order,
                }
                for slot in slots
            ],
            'matrix': matrix,
        }


def generate_preview(weekly_cycle_id: int) -> GridPreviewResult:
    """
    Grid önizlemesi oluştur (convenience function).
    """
    weekly_cycle = WeeklyCycle.objects.select_related(
        'schedule_template'
    ).prefetch_related('weekly_days__schedule_template').get(
        pk=weekly_cycle_id, is_active=True,
    )
    
    engine = GridEngine(weekly_cycle)
    return engine.generate_preview()


def generate_cells(weekly_cycle_id: int, overwrite: bool = False) -> GridGenerateResult:
    """
    Grid hücrelerini oluştur (convenience function).
    """
    weekly_cycle = WeeklyCycle.objects.select_related(
        'schedule_template'
    ).prefetch_related('weekly_days__schedule_template').get(
        pk=weekly_cycle_id, is_active=True,
    )
    
    engine = GridEngine(weekly_cycle)
    return engine.generate_cells(overwrite=overwrite)


def get_grid_matrix(weekly_cycle_id: int) -> dict:
    """
    Grid matrisini getir (convenience function).
    """
    weekly_cycle = WeeklyCycle.objects.select_related(
        'schedule_template'
    ).prefetch_related('weekly_days__schedule_template').get(
        pk=weekly_cycle_id, is_active=True,
    )
    
    engine = GridEngine(weekly_cycle)
    return engine.get_grid_matrix()


def ensure_version_classroom_grid(
    *,
    schedule_version_id: int,
    classroom_id: int,
) -> VersionGridEnsureResult:
    """
    Belirli program versiyonu + sınıf için boş (EMPTY) grid iskeleti oluştur.
    Mevcut hücrelere dokunmaz.
    Gün bazlı ders saati şablonlarını kullanır (Yaz Kursu vb. yeni takvimler).
    """
    from apps.academic.domain.schedule_version import ScheduleVersion
    from apps.sinif.domain.models import Sinif

    version = ScheduleVersion.objects.select_related(
        'schedule_template', 'weekly_cycle', 'term',
    ).prefetch_related('weekly_cycle__weekly_days__schedule_template').get(
        pk=schedule_version_id,
    )
    sinif = Sinif.objects.get(pk=classroom_id, aktif_mi=True)

    if version.schedule_template.sube_id != sinif.sube_id:
        raise ValueError('Sınıf ve program aynı şubede olmalıdır.')
    if version.term.sube_id != sinif.sube_id:
        raise ValueError('Sınıf ve dönem aynı şubede olmalıdır.')
    if version.term.egitim_yili_id != sinif.egitim_yili_id:
        raise ValueError('Sınıf ve dönem aynı eğitim yılında olmalıdır.')

    engine = GridEngine(
        version.weekly_cycle,
        template_fallback=version.schedule_template,
    )
    active_days = engine.get_active_days()
    if not active_days:
        raise ValueError(
            f'"{version.weekly_cycle.name}" çalışma takviminde aktif gün yok. '
            'Tanımlar → Çalışma Takvimi’nden en az bir günü aktif yapın.'
        )

    day_slot_pairs = list(engine.iter_day_slot_pairs())
    if not day_slot_pairs:
        tpl = engine.schedule_template or version.schedule_template
        tpl_name = tpl.name if tpl else 'şablon'
        raise ValueError(
            f'"{tpl_name}" ders saati şablonunda tanımlı ders saati (LESSON) yok. '
            'Tanımlar → Ders Saatleri’nden bu şablona saat ekleyin veya üretin.'
        )

    from django.db import transaction

    with transaction.atomic():
        _release_other_term_calendars(sinif_id=sinif.id, version=version)

        existing_qs = ProgramGridCell.objects.filter(
            schedule_version_id=version.id,
            sinif_id=sinif.id,
            is_active=True,
        )
        existing_keys = {
            (c.weekly_day_id, c.timeslot_id)
            for c in existing_qs.only('weekly_day_id', 'timeslot_id')
        }
        existing_count = len(existing_keys)
        created_count = 0

        for day, slot, template in day_slot_pairs:
            key = (day.id, slot.id)
            if key in existing_keys:
                continue
            ProgramGridCell.objects.create(
                schedule_template=template or version.schedule_template,
                weekly_cycle=version.weekly_cycle,
                schedule_version=version,
                weekly_day=day,
                timeslot=slot,
                sinif=sinif,
                status=CellStatus.EMPTY,
            )
            created_count += 1

    return VersionGridEnsureResult(
        schedule_version_id=version.id,
        classroom_id=sinif.id,
        created_count=created_count,
        existing_count=existing_count,
        total_cells=existing_count + created_count,
    )


class CalendarUnbindNeedsConfirm(Exception):
    """Dolu hücre varken force olmadan ayırma denendi."""

    def __init__(self, filled_count: int, cell_count: int):
        self.filled_count = filled_count
        self.cell_count = cell_count
        super().__init__(
            f'Bu sınıfta {filled_count} yerleştirilmiş ders var. '
            'Ayırmak bu takvimdeki dersleri kaldırır.'
        )


def class_schedule_version_ids_batch(
    pairs: list[tuple[int, int]] | set[tuple[int, int]],
) -> dict[tuple[int, int], int]:
    """Birden çok (term_id, sinif_id) çifti için toplu takvim sürümü seçimi.

    class_schedule_version_id ile aynı öncelik: en çok dolu dersi olan (eşitlikte
    en yeni) sürüm kazanır; dolu ders yoksa en son bağlanan aktif iskelet seçilir.
    """
    from collections import defaultdict
    from django.db.models import Count, Q

    unique_pairs = {(int(tid), int(sid)) for tid, sid in pairs if tid and sid}
    if not unique_pairs:
        return {}

    def _pair_filter(target_pairs: set[tuple[int, int]]) -> Q:
        by_term: dict[int, list[int]] = defaultdict(list)
        for tid, sid in target_pairs:
            by_term[tid].append(sid)
        q = Q()
        for tid, sids in by_term.items():
            q |= Q(schedule_version__term_id=tid, sinif_id__in=sids)
        return q

    result: dict[tuple[int, int], int] = {}
    filled_rows = (
        ProgramGridCell.objects.filter(
            _pair_filter(unique_pairs),
            is_active=True,
            status=CellStatus.FILLED,
        )
        .values('schedule_version__term_id', 'sinif_id', 'schedule_version_id')
        .annotate(n=Count('id'))
        .order_by(
            'schedule_version__term_id',
            'sinif_id',
            '-n',
            '-schedule_version_id',
        )
    )
    for row in filled_rows:
        key = (row['schedule_version__term_id'], row['sinif_id'])
        if key not in result:
            result[key] = row['schedule_version_id']

    missing_pairs = unique_pairs - result.keys()
    if missing_pairs:
        skeleton_rows = (
            ProgramGridCell.objects.filter(
                _pair_filter(missing_pairs),
                is_active=True,
            )
            .values('schedule_version__term_id', 'sinif_id', 'schedule_version_id')
            .distinct()
            .order_by(
                'schedule_version__term_id',
                'sinif_id',
                '-schedule_version_id',
            )
        )
        for row in skeleton_rows:
            key = (row['schedule_version__term_id'], row['sinif_id'])
            if key not in result:
                result[key] = row['schedule_version_id']

    return result


def class_schedule_version_id(term_id: int, sinif_id: int) -> int | None:
    """Sınıfın bu dönemdeki tek takvimi.

    Dolu dersi olan program kazanır. Dolu ders yoksa en son bağlanan iskelet.
    """
    from django.db.models import Count

    filled = (
        ProgramGridCell.objects.filter(
            schedule_version__term_id=term_id,
            sinif_id=sinif_id,
            is_active=True,
            status=CellStatus.FILLED,
        )
        .values('schedule_version_id')
        .annotate(n=Count('id'))
        .order_by('-n', '-schedule_version_id')
        .first()
    )
    if filled:
        return filled['schedule_version_id']
    return (
        ProgramGridCell.objects.filter(
            schedule_version__term_id=term_id,
            sinif_id=sinif_id,
            is_active=True,
        )
        .order_by('-schedule_version_id')
        .values_list('schedule_version_id', flat=True)
        .first()
    )


def dedupe_classroom_calendars(*, term_id: int | None = None, dry_run: bool = False) -> dict:
    """Dolu dersi olan sınıfın aynı dönemdeki boş takvim iskeletlerini düşürür.

    İki takvimde de dolu ders varsa ikisine de dokunulmaz.
    """
    filled_qs = ProgramGridCell.objects.filter(
        is_active=True,
        status=CellStatus.FILLED,
        sinif_id__isnull=False,
    )
    if term_id:
        filled_qs = filled_qs.filter(schedule_version__term_id=term_id)
    pairs = filled_qs.values_list('schedule_version__term_id', 'sinif_id').distinct()

    released_cells = 0
    classrooms = 0
    kept_filled = 0
    for tid, sid in pairs:
        if not tid or not sid:
            continue
        winner = class_schedule_version_id(tid, sid)
        if not winner:
            continue
        other_ids = list(
            ProgramGridCell.objects.filter(
                sinif_id=sid,
                is_active=True,
                schedule_version__term_id=tid,
            )
            .exclude(schedule_version_id=winner)
            .values_list('schedule_version_id', flat=True)
            .distinct()
        )
        touched = False
        for other_id in other_ids:
            has_filled = ProgramGridCell.objects.filter(
                schedule_version_id=other_id,
                sinif_id=sid,
                is_active=True,
                status=CellStatus.FILLED,
            ).exists()
            if has_filled:
                kept_filled += 1
                continue
            touched = True
            if dry_run:
                released_cells += ProgramGridCell.objects.filter(
                    schedule_version_id=other_id,
                    sinif_id=sid,
                    is_active=True,
                ).count()
                continue
            result = unbind_classroom_calendar_grid(
                schedule_version_id=other_id,
                classroom_id=sid,
                force=False,
            )
            released_cells += result.deactivated_count
        if touched:
            classrooms += 1
    return {
        'classrooms': classrooms,
        'released_cells': released_cells,
        'kept_filled_calendars': kept_filled,
        'dry_run': dry_run,
    }


def _release_other_term_calendars(*, sinif_id: int, version) -> None:
    """Sınıfı aynı dönemdeki diğer takvimlerden düşürür.

    Dolu dersi olan başka takvim varsa bağlama durur. Boş iskelet sessizce ayrılır.
    """
    other_ids = list(
        ProgramGridCell.objects.filter(
            sinif_id=sinif_id,
            is_active=True,
            schedule_version__term_id=version.term_id,
        )
        .exclude(schedule_version_id=version.id)
        .values_list('schedule_version_id', flat=True)
        .distinct()
    )
    if not other_ids:
        return

    filled_other_id = (
        ProgramGridCell.objects.filter(
            sinif_id=sinif_id,
            is_active=True,
            schedule_version_id__in=other_ids,
            status=CellStatus.FILLED,
        )
        .values_list('schedule_version_id', flat=True)
        .first()
    )
    if filled_other_id:
        from apps.academic.domain.schedule_version import ScheduleVersion

        other = (
            ScheduleVersion.objects.select_related('weekly_cycle')
            .filter(pk=filled_other_id)
            .first()
        )
        name = ''
        if other and other.weekly_cycle_id:
            name = other.weekly_cycle.name
        elif other:
            name = other.name
        label = f'«{name}»' if name else 'başka bir takvim'
        raise ValueError(
            f'Bu sınıf zaten {label} takviminde. '
            'Bir sınıf yalnızca bir takvime bağlanır. Önce o takvimden ayırın.'
        )

    for other_id in other_ids:
        unbind_classroom_calendar_grid(
            schedule_version_id=other_id,
            classroom_id=sinif_id,
            force=False,
        )


def unbind_classroom_calendar_grid(
    *,
    schedule_version_id: int,
    classroom_id: int,
    force: bool = False,
) -> VersionGridUnbindResult:
    """
    Sınıfın bu programdaki aktif grid hücrelerini pasife alır.

    Ayrı bir atama kaydı yok; bağ = aktif hücre. Ayırınca sınıf bu takvimden
    düşer. force=False ve dolu hücre varsa onay ister.
    """
    qs = ProgramGridCell.objects.filter(
        schedule_version_id=schedule_version_id,
        sinif_id=classroom_id,
        is_active=True,
    )
    cell_count = qs.count()
    filled_count = qs.filter(status=CellStatus.FILLED).count()
    if filled_count and not force:
        raise CalendarUnbindNeedsConfirm(filled_count, cell_count)

    deactivated_count = qs.update(
        is_active=False,
        status=CellStatus.EMPTY,
        ders=None,
        ogretmen=None,
        class_lesson_plan=None,
        is_double_block_start=False,
        double_block_partner=None,
    )
    return VersionGridUnbindResult(
        schedule_version_id=schedule_version_id,
        classroom_id=classroom_id,
        cell_count=cell_count,
        filled_count=filled_count,
        deactivated_count=deactivated_count,
    )


def collect_calendar_slots(version):
    """Çalışma takvimindeki günlerin gerçek LESSON saatleri.

    Versiyonun birincil/eski şablonu ayrıca eklenmez.
    Dönüş: (TimeSlot queryset, {(day_id, timeslot_id)})
    """
    from apps.academic.domain.timeslot import TimeSlot

    engine = GridEngine(
        version.weekly_cycle,
        template_fallback=version.schedule_template,
    )
    slots_by_id = {}
    valid_keys = set()
    for day, slot, _tpl in engine.iter_day_slot_pairs():
        slots_by_id[slot.id] = slot
        valid_keys.add((day.id, slot.id))
    if not slots_by_id:
        return TimeSlot.objects.none(), valid_keys
    return (
        TimeSlot.objects.filter(id__in=list(slots_by_id.keys())).order_by(
            'start_time', 'end_time', 'order', 'id',
        ),
        valid_keys,
    )


def collapse_lesson_slots_by_time(slots):
    """
    Aynı giriş-çıkış saatine sahip LESSON slotlarını tek satırda birleştir.

    Çalışma takviminde günler farklı şablon kullansa da saatler aynıysa
    (ör. iki şablonda da 1. Ders 08:00–08:40) tabloda iki satır görünmesin.
    Dönüş: (görünen slot listesi, gerçek_timeslot_id → kanonik_id).
    """
    from datetime import time as dt_time

    slot_list = list(slots)
    canonical_by_time = {}
    for slot in sorted(slot_list, key=lambda s: (s.order, s.id)):
        key = (slot.start_time, slot.end_time)
        if key not in canonical_by_time:
            canonical_by_time[key] = slot
    id_map = {
        slot.id: canonical_by_time[(slot.start_time, slot.end_time)].id
        for slot in slot_list
    }
    display = sorted(
        canonical_by_time.values(),
        key=lambda s: (s.start_time or dt_time.min, s.end_time or dt_time.min, s.order, s.id),
    )
    return display, id_map
