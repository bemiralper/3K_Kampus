from __future__ import annotations

from datetime import datetime, date, time
from typing import Any, Optional

from django.db import transaction
from django.db.models import Q

from apps.ozel_ders.domain.models import BirebirHaftalikSlot, BirebirOgrenciProgrami, ProgramDurumu
from apps.ozel_ders.services.conflict_service import validate_slot_window
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.ogrenci_ozel_ders_dashboard import GUN_LABELS
from apps.ozel_ders.services.program_service import get_program
from apps.ozel_ders.services.scope_guard import ensure_ders, ensure_oda, ensure_ogretmen
from apps.ozel_ders.services.quota_service import (
    close_future_planlandi,
    consumed_quota_minutes,
    parse_hedef_dakika,
)


def serialize_slot(s: BirebirHaftalikSlot) -> dict:
    ders = s.ders
    ders_ad = getattr(ders, 'ad', None) or str(s.ders_id)
    ders_kisa = (getattr(ders, 'kisa_ad', None) or '').strip()
    return {
        'id': s.id,
        'program': s.program_id,
        'gun': s.gun,
        'baslangic': s.baslangic.strftime('%H:%M'),
        'bitis': s.bitis.strftime('%H:%M'),
        'sure_dk': s.resolved_sure_dk(),
        'ders': s.ders_id,
        'ders_ad': ders_ad,
        'ders_kisa_ad': ders_kisa,
        'ogretmen': s.ogretmen_id,
        'ogretmen_ad': getattr(s.ogretmen, 'tam_ad', str(s.ogretmen_id)),
        'oda': s.oda_id,
        'oda_ad': s.oda.ad if s.oda_id else None,
        'aktif': s.aktif,
        'baslangic_tarihi': s.baslangic_tarihi.isoformat() if s.baslangic_tarihi else None,
        'bitis_tarihi': s.bitis_tarihi.isoformat() if s.bitis_tarihi else None,
        'hedef_dakika': s.hedef_dakika,
    }


def _parse_time(value) -> time:
    if isinstance(value, time):
        return value
    if isinstance(value, str):
        for fmt in ('%H:%M:%S', '%H:%M'):
            try:
                return datetime.strptime(value, fmt).time()
            except ValueError:
                continue
    raise OzelDersError('Geçersiz saat formatı.', 'time')


def _slot_overlap(a_start: time, a_end: time, b_start: time, b_end: time) -> bool:
    return a_start < b_end and a_end > b_start


def _inherit_ders_plan(program: BirebirOgrenciProgrami, ders_id: int) -> dict:
    from django.utils import timezone

    today = timezone.localdate()
    sibling = (
        BirebirHaftalikSlot.objects.filter(
            aktif=True,
            ders_id=ders_id,
            program__ogrenci_id=program.ogrenci_id,
            program__durum=ProgramDurumu.AKTIF,
        )
        .filter(Q(bitis_tarihi__isnull=True) | Q(bitis_tarihi__gte=today))
        .exclude(baslangic_tarihi__isnull=True, bitis_tarihi__isnull=True, hedef_dakika__isnull=True)
        .order_by('-id')
        .first()
    )
    if not sibling:
        return {}
    return {
        'baslangic_tarihi': sibling.baslangic_tarihi,
        'bitis_tarihi': sibling.bitis_tarihi,
        'hedef_dakika': sibling.hedef_dakika,
    }


def _sync_ders_plan_to_siblings(slot: BirebirHaftalikSlot) -> None:
    siblings = BirebirHaftalikSlot.objects.filter(
        aktif=True,
        ders_id=slot.ders_id,
        program__ogrenci_id=slot.program.ogrenci_id,
        program__durum=ProgramDurumu.AKTIF,
    ).exclude(pk=slot.id).select_related('program')
    from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
    for s in siblings:
        if (
            s.baslangic_tarihi == slot.baslangic_tarihi
            and s.bitis_tarihi == slot.bitis_tarihi
            and s.hedef_dakika == slot.hedef_dakika
        ):
            continue
        if (
            s.baslangic_tarihi != slot.baslangic_tarihi
            or s.bitis_tarihi != slot.bitis_tarihi
        ):
            _check_template_conflicts(
                s.program,
                gun=s.gun,
                baslangic=s.baslangic,
                bitis=s.bitis,
                ogretmen_id=s.ogretmen_id,
                oda_id=s.oda_id,
                exclude_id=s.id,
                window=(slot.baslangic_tarihi, slot.bitis_tarihi),
            )
        s.baslangic_tarihi = slot.baslangic_tarihi
        s.bitis_tarihi = slot.bitis_tarihi
        s.hedef_dakika = slot.hedef_dakika
        s.save(update_fields=['baslangic_tarihi', 'bitis_tarihi', 'hedef_dakika', 'updated_at'])
        sync_future_sessions_for_slot(s)


def _slot_window(s: BirebirHaftalikSlot) -> tuple[Optional[date], Optional[date]]:
    program = s.program
    return (
        s.baslangic_tarihi or getattr(program, 'baslangic_tarihi', None),
        s.bitis_tarihi or getattr(program, 'bitis_tarihi', None),
    )


def _conflict_detail(slot: BirebirHaftalikSlot) -> str:
    """Çakışan dersin bulunacağı program: öğrenci, ders, gün-saat ve şube."""
    program = slot.program
    student = program.ogrenci
    name = f'{student.ad} {student.soyad}'.strip()
    ders = (getattr(slot.ders, 'kisa_ad', None) or getattr(slot.ders, 'ad', None) or '').strip()
    when = (
        f"{GUN_LABELS.get(slot.gun, str(slot.gun))} "
        f"{slot.baslangic.strftime('%H:%M')}–{slot.bitis.strftime('%H:%M')}"
    )
    branch = (getattr(program.sube, 'ad', None) or '').strip()
    return ', '.join(part for part in (name, ders, when, branch) if part)


def _windows_overlap(
    a: tuple[Optional[date], Optional[date]],
    b: tuple[Optional[date], Optional[date]],
) -> bool:
    a_start, a_end = a
    b_start, b_end = b
    if a_end and b_start and a_end < b_start:
        return False
    if b_end and a_start and b_end < a_start:
        return False
    return True


def _check_template_conflicts(
    program: BirebirOgrenciProgrami,
    *,
    gun: int,
    baslangic: time,
    bitis: time,
    ogretmen_id: int,
    oda_id: Optional[int],
    exclude_id: Optional[int] = None,
    exclude_ids: Optional[list[int]] = None,
    window: tuple[Optional[date], Optional[date]] = (None, None),
) -> None:
    """Aynı program + diğer aktif program şablonlarıyla öğretmen/öğrenci/oda çakışması.

    Tarih pencereleri kesişmeyen (ör. bitmiş) slotlar çakışma sayılmaz.
    """
    from django.utils import timezone

    excluded = set(exclude_ids or [])
    if exclude_id:
        excluded.add(exclude_id)
    today = timezone.localdate()
    own_start = window[0] or program.baslangic_tarihi
    own_end = window[1] or program.bitis_tarihi
    own_window = (max(own_start, today) if own_start else today, own_end)

    def clashes(s: BirebirHaftalikSlot) -> bool:
        return _slot_overlap(baslangic, bitis, s.baslangic, s.bitis) and _windows_overlap(
            own_window, _slot_window(s),
        )

    # Aynı öğrencinin diğer program slotları (kurum kapsamı dahil)
    slot_with = ('program', 'program__ogrenci', 'program__sube', 'ders')
    other_slots = BirebirHaftalikSlot.objects.filter(
        aktif=True,
        gun=gun,
        program__kurum_id=program.kurum_id,
        program__ogrenci_id=program.ogrenci_id,
        program__durum='AKTIF',
    ).exclude(program_id=program.id).select_related(*slot_with)
    if excluded:
        other_slots = other_slots.exclude(pk__in=excluded)
    for s in other_slots:
        if clashes(s):
            raise OzelDersError(
                f'Öğrenci şablon çakışması: {_conflict_detail(s)}.',
                'student_template_conflict',
            )

    # Aynı program içi
    same = program.slots.filter(aktif=True, gun=gun).select_related(*slot_with)
    if excluded:
        same = same.exclude(pk__in=excluded)
    for s in same:
        if clashes(s):
            raise OzelDersError(
                f'Program içi saat çakışması: {_conflict_detail(s)}.',
                'program_slot_conflict',
            )

    # Öğretmen — tüm aktif programlar
    teacher_slots = BirebirHaftalikSlot.objects.filter(
        aktif=True,
        gun=gun,
        ogretmen_id=ogretmen_id,
        program__durum='AKTIF',
        program__kurum_id=program.kurum_id,
    ).select_related(*slot_with)
    if excluded:
        teacher_slots = teacher_slots.exclude(pk__in=excluded)
    for s in teacher_slots:
        if s.program_id == program.id:
            continue
        if clashes(s):
            raise OzelDersError(
                f'Öğretmen şablon çakışması: {_conflict_detail(s)}.',
                'teacher_template_conflict',
            )

    if oda_id:
        room_slots = BirebirHaftalikSlot.objects.filter(
            aktif=True,
            gun=gun,
            oda_id=oda_id,
            program__durum='AKTIF',
            program__kurum_id=program.kurum_id,
        ).select_related(*slot_with)
        if excluded:
            room_slots = room_slots.exclude(pk__in=excluded)
        for s in room_slots:
            if s.program_id == program.id:
                continue
            if clashes(s):
                raise OzelDersError(
                    f'Derslik şablon çakışması: {_conflict_detail(s)}.',
                    'room_template_conflict',
                )


def active_on_date_q(ref_date: date) -> Q:
    """Tarih penceresi ref_date gününü kapsayan haftalık slotlar."""
    start_ok = (
        Q(baslangic_tarihi__lte=ref_date)
        | (
            Q(baslangic_tarihi__isnull=True)
            & (
                Q(program__baslangic_tarihi__lte=ref_date)
                | Q(program__baslangic_tarihi__isnull=True)
            )
        )
    )
    end_ok = (
        Q(bitis_tarihi__gte=ref_date)
        | (
            Q(bitis_tarihi__isnull=True)
            & (
                Q(program__bitis_tarihi__gte=ref_date)
                | Q(program__bitis_tarihi__isnull=True)
            )
        )
    )
    return start_ok & end_ok


def list_active_teacher_slots(
    *,
    teacher_id: int,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: int,
    ref_date: Optional[date] = None,
    select_related: tuple[str, ...] = ('ders', 'program', 'program__ogrenci'),
) -> list[BirebirHaftalikSlot]:
    """Öğretmenin ref_date günü geçerli birebir haftalık slotlarını tekilleştirerek döner."""
    from django.utils import timezone

    day = ref_date or timezone.localdate()
    qs = (
        BirebirHaftalikSlot.objects.filter(
            ogretmen_id=teacher_id,
            aktif=True,
            program__durum=ProgramDurumu.AKTIF,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
            program__egitim_yili_id=egitim_yili_id,
        )
        .filter(active_on_date_q(day))
        .select_related(*select_related)
        .order_by('gun', 'baslangic', '-id')
    )
    seen: set[tuple] = set()
    result: list[BirebirHaftalikSlot] = []
    for slot in qs:
        key = (slot.gun, slot.baslangic, slot.bitis, slot.ders_id, slot.program.ogrenci_id)
        if key in seen:
            continue
        seen.add(key)
        result.append(slot)
    result.sort(key=lambda s: (s.gun, s.baslangic, s.id))
    return result


def list_slots(program_id: int, *, kurum_id: int, sube_id: int) -> list[dict]:
    program = get_program(program_id, kurum_id=kurum_id, sube_id=sube_id)
    slots = program.slots.select_related('ders', 'ogretmen', 'oda').all()
    return [serialize_slot(s) for s in slots]


@transaction.atomic
def create_slot(
    program_id: int,
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
) -> BirebirHaftalikSlot:
    program = get_program(program_id, kurum_id=kurum_id, sube_id=sube_id)
    gun = int(data.get('gun') or 0)
    if gun < 1 or gun > 7:
        raise OzelDersError('Gün 1-7 arasında olmalı.', 'gun')
    baslangic = _parse_time(data.get('baslangic'))
    bitis = _parse_time(data.get('bitis'))
    validate_slot_window(baslangic, bitis)
    if not data.get('ders_id'):
        raise OzelDersError('Ders seçimi zorunlu.', 'ders_id')
    if not data.get('ogretmen_id'):
        raise OzelDersError('Öğretmen seçimi zorunlu.', 'ogretmen_id')
    data = dict(data)
    data['ders_id'] = ensure_ders(data['ders_id'], kurum_id=kurum_id)
    data['ogretmen_id'] = ensure_ogretmen(data['ogretmen_id'], kurum_id=kurum_id)
    data['oda_id'] = ensure_oda(data.get('oda_id'), kurum_id=kurum_id)

    sure_dk = int(data.get('sure_dk') or 0)
    if not sure_dk:
        start_dt = datetime.combine(date.today(), baslangic)
        end_dt = datetime.combine(date.today(), bitis)
        sure_dk = max(int((end_dt - start_dt).total_seconds() // 60), 0)

    # Boş (null) gönderilen plan alanları "değiştirme" demektir: kardeş slottan miras alınır.
    # Aksi halde yeni slot aynı dersin diğer slotlarının pencere / kotasını silerdi.
    inherited = _inherit_ders_plan(program, data['ders_id'])
    plan_keys = [
        k for k in ('baslangic_tarihi', 'bitis_tarihi', 'hedef_dakika')
        if data.get(k) not in (None, '')
    ]
    baslangic_tarihi = data['baslangic_tarihi'] if 'baslangic_tarihi' in plan_keys else inherited.get('baslangic_tarihi')
    bitis_tarihi = data['bitis_tarihi'] if 'bitis_tarihi' in plan_keys else inherited.get('bitis_tarihi')
    if 'hedef_dakika' in plan_keys:
        hedef_dakika = parse_hedef_dakika(data.get('hedef_dakika'))
    else:
        hedef_dakika = inherited.get('hedef_dakika')
    if baslangic_tarihi and bitis_tarihi and bitis_tarihi < baslangic_tarihi:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'bitis_tarihi')

    _check_template_conflicts(
        program,
        gun=gun,
        baslangic=baslangic,
        bitis=bitis,
        ogretmen_id=data['ogretmen_id'],
        oda_id=data.get('oda_id'),
        window=(baslangic_tarihi, bitis_tarihi),
    )

    slot = BirebirHaftalikSlot.objects.create(
        program=program,
        gun=gun,
        baslangic=baslangic,
        bitis=bitis,
        sure_dk=sure_dk,
        ders_id=data['ders_id'],
        ogretmen_id=data['ogretmen_id'],
        oda_id=data.get('oda_id'),
        aktif=data.get('aktif', True),
        baslangic_tarihi=baslangic_tarihi,
        bitis_tarihi=bitis_tarihi,
        hedef_dakika=hedef_dakika,
    )
    from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
    sync_future_sessions_for_slot(slot)
    if plan_keys:
        _sync_ders_plan_to_siblings(slot)
    return slot


@transaction.atomic
def update_slot(
    slot_id: int,
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
) -> BirebirHaftalikSlot:
    try:
        slot = BirebirHaftalikSlot.objects.select_related('program').get(
            pk=slot_id,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
        )
    except BirebirHaftalikSlot.DoesNotExist:
        raise OzelDersError('Slot bulunamadı.', 'not_found', 404)
    previous_ogretmen_id = slot.ogretmen_id

    gun = int(data['gun']) if 'gun' in data else slot.gun
    if gun < 1 or gun > 7:
        raise OzelDersError('Gün 1-7 arasında olmalı.', 'gun')
    baslangic = _parse_time(data['baslangic']) if 'baslangic' in data else slot.baslangic
    bitis = _parse_time(data['bitis']) if 'bitis' in data else slot.bitis
    validate_slot_window(baslangic, bitis)
    ogretmen_id = (
        ensure_ogretmen(data['ogretmen_id'], kurum_id=kurum_id)
        if data.get('ogretmen_id') else slot.ogretmen_id
    )
    oda_id = ensure_oda(data['oda_id'], kurum_id=kurum_id) if 'oda_id' in data else slot.oda_id
    if data.get('ders_id'):
        data = dict(data)
        data['ders_id'] = ensure_ders(data['ders_id'], kurum_id=kurum_id)

    _check_template_conflicts(
        slot.program,
        gun=gun,
        baslangic=baslangic,
        bitis=bitis,
        ogretmen_id=ogretmen_id,
        oda_id=oda_id,
        exclude_id=slot.id,
        window=(
            data['baslangic_tarihi'] if 'baslangic_tarihi' in data else slot.baslangic_tarihi,
            data['bitis_tarihi'] if 'bitis_tarihi' in data else slot.bitis_tarihi,
        ),
    )

    slot.gun = gun
    slot.baslangic = baslangic
    slot.bitis = bitis
    if 'sure_dk' in data:
        slot.sure_dk = int(data['sure_dk'] or 0)
    elif 'baslangic' in data or 'bitis' in data:
        start_dt = datetime.combine(date.today(), baslangic)
        end_dt = datetime.combine(date.today(), bitis)
        slot.sure_dk = max(int((end_dt - start_dt).total_seconds() // 60), 0)
    if data.get('ders_id'):
        slot.ders_id = data['ders_id']
    slot.ogretmen_id = ogretmen_id
    slot.oda_id = oda_id
    if 'aktif' in data:
        slot.aktif = bool(data['aktif'])
    if 'baslangic_tarihi' in data:
        slot.baslangic_tarihi = data['baslangic_tarihi']
    if 'bitis_tarihi' in data:
        slot.bitis_tarihi = data['bitis_tarihi']
    if 'hedef_dakika' in data:
        slot.hedef_dakika = parse_hedef_dakika(data.get('hedef_dakika'))
    if slot.baslangic_tarihi and slot.bitis_tarihi and slot.bitis_tarihi < slot.baslangic_tarihi:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'bitis_tarihi')
    slot.save()
    if 'bitis_tarihi' in data:
        from apps.ozel_ders.domain.models import BirebirDersOturumu, OturumDurumu
        from apps.ozel_ders.services import closure_marks

        reopen_qs = BirebirDersOturumu.objects.filter(
            source_slot=slot,
            is_active=False,
            durum=OturumDurumu.PLANLANDI,
            sebep_aciklama=closure_marks.ERKEN_BITIR,
        )
        if slot.bitis_tarihi:
            reopen_qs = reopen_qs.filter(session_date__lte=slot.bitis_tarihi)
        for closed_oturum in reopen_qs:
            fields = closure_marks.clear_mark_fields(closed_oturum)
            if fields:
                closed_oturum.save(update_fields=[*fields, 'updated_at'])
    from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
    sync_future_sessions_for_slot(slot, previous_ogretmen_id=previous_ogretmen_id)
    if any(k in data for k in ('baslangic_tarihi', 'bitis_tarihi', 'hedef_dakika')):
        _sync_ders_plan_to_siblings(slot)
    return slot


@transaction.atomic
def end_slot_early(
    slot_id: int,
    *,
    kurum_id: int,
    sube_id: int,
    bitis_tarihi=None,
) -> BirebirHaftalikSlot:
    """Dersi seçilen günden itibaren kapatır: o gün ve sonrası planlı oturumlar kapanır."""
    from django.utils import timezone

    try:
        slot = BirebirHaftalikSlot.objects.select_related('program').get(
            pk=slot_id,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
        )
    except BirebirHaftalikSlot.DoesNotExist:
        raise OzelDersError('Slot bulunamadı.', 'not_found', 404)

    today = timezone.localdate()
    end_day = bitis_tarihi or today
    if isinstance(end_day, str):
        end_day = date.fromisoformat(end_day[:10])
    start = slot.baslangic_tarihi or slot.program.baslangic_tarihi
    if start and end_day < start:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'bitis_tarihi')

    consumed = consumed_quota_minutes(
        ogrenci_id=slot.program.ogrenci_id,
        ders_id=slot.ders_id,
        kurum_id=kurum_id,
    )
    slot.bitis_tarihi = end_day
    if slot.hedef_dakika:
        slot.hedef_dakika = consumed
    slot.save(update_fields=['bitis_tarihi', 'hedef_dakika', 'updated_at'])

    from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
    sync_future_sessions_for_slot(slot, rematerialize=False)
    _sync_ders_plan_to_siblings(slot)
    close_future_planlandi(
        ogrenci_id=slot.program.ogrenci_id,
        ders_id=slot.ders_id,
        kurum_id=kurum_id,
        today=end_day,
    )
    return slot


@transaction.atomic
def delete_slot(slot_id: int, *, kurum_id: int, sube_id: int) -> None:
    try:
        slot = BirebirHaftalikSlot.objects.get(
            pk=slot_id,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
        )
    except BirebirHaftalikSlot.DoesNotExist:
        raise OzelDersError('Slot bulunamadı.', 'not_found', 404)
    slot.aktif = False
    slot.save(update_fields=['aktif', 'updated_at'])
    from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
    sync_future_sessions_for_slot(slot, rematerialize=False)


@transaction.atomic
def swap_slots(
    slot_a_id: int,
    slot_b_id: int,
    *,
    kurum_id: int,
    sube_id: int,
) -> tuple[BirebirHaftalikSlot, BirebirHaftalikSlot]:
    """İki aktif dersin gün/saatini atomik olarak yer değiştir."""
    try:
        a = BirebirHaftalikSlot.objects.select_related('program').get(
            pk=slot_a_id,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
            aktif=True,
        )
        b = BirebirHaftalikSlot.objects.select_related('program').get(
            pk=slot_b_id,
            program__kurum_id=kurum_id,
            program__sube_id=sube_id,
            aktif=True,
        )
    except BirebirHaftalikSlot.DoesNotExist:
        raise OzelDersError('Ders bulunamadı.', 'not_found', 404)

    if a.id == b.id:
        raise OzelDersError('Aynı ders yer değiştiremez.', 'swap_same')

    if a.program_id != b.program_id:
        raise OzelDersError('Yalnızca aynı program içindeki dersler yer değiştirebilir.', 'swap_program')

    a_gun, a_start, a_end, a_sure = a.gun, a.baslangic, a.bitis, a.sure_dk
    b_gun, b_start, b_end, b_sure = b.gun, b.baslangic, b.bitis, b.sure_dk
    both = [a.id, b.id]

    # A → B'nin yeri
    _check_template_conflicts(
        a.program,
        gun=b_gun,
        baslangic=b_start,
        bitis=b_end,
        ogretmen_id=a.ogretmen_id,
        oda_id=a.oda_id,
        exclude_ids=both,
        window=(a.baslangic_tarihi, a.bitis_tarihi),
    )
    # B → A'nın yeri
    _check_template_conflicts(
        b.program,
        gun=a_gun,
        baslangic=a_start,
        bitis=a_end,
        ogretmen_id=b.ogretmen_id,
        oda_id=b.oda_id,
        exclude_ids=both,
        window=(b.baslangic_tarihi, b.bitis_tarihi),
    )

    from apps.ozel_ders.services.materialize_service import (
        _rematerialize_slot_window,
        release_followable_sessions,
        sync_future_sessions_for_slot,
    )

    # İki slotun planlı dersleri önce serbest bırakılır; yoksa birbirinin eski
    # yerini "dolu" görüp taşınamazlar.
    release_followable_sessions([a, b])
    a.gun, a.baslangic, a.bitis, a.sure_dk = b_gun, b_start, b_end, b_sure
    b.gun, b.baslangic, b.bitis, b.sure_dk = a_gun, a_start, a_end, a_sure
    a.save()
    b.save()
    for slot in (a, b):
        sync_future_sessions_for_slot(slot, rematerialize=False)
    for slot in (a, b):
        _rematerialize_slot_window(slot)
    return a, b
