from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Optional

from django.db import transaction
from django.utils import timezone

from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirHaftalikSlot,
    BirebirHakedis,
    HakedisDurumu,
    OturumDurumu,
    OturumTuru,
    ProgramDurumu,
)
from apps.ozel_ders.services.conflict_service import (
    ConflictPreloader,
    blocked_holiday_dates,
    check_all_for_occurrence,
    iter_dates_for_weekday,
    list_holidays,
)
from apps.ozel_ders.services.closure_marks import is_marked
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.program_service import get_program
from apps.ozel_ders.services.quota_service import (
    resolve_ders_hedef_dakika,
    trim_excess_planlandi,
    used_quota_minutes,
)


def _parse_date(value) -> date:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, str):
        return date.fromisoformat(value[:10])
    raise OzelDersError('Geçersiz tarih.', 'date')


_LOCKED_HAKEDIS = (HakedisDurumu.ONAYLANDI, HakedisDurumu.BORDOYA_ISLENDI)
_TAUGHT_STATUSES = (OturumDurumu.ISLENDI, OturumDurumu.ONLINE)


def _week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def _taught_week_keys(slot_ids, start: date, end: date) -> set[tuple[int, date]]:
    """İşlenmiş oturumu olan (slot, ISO hafta pazartesi) çiftleri."""
    if not slot_ids:
        return set()
    window_start = _week_start(start)
    window_end = _week_start(end) + timedelta(days=6)
    rows = BirebirDersOturumu.objects.filter(
        source_slot_id__in=slot_ids,
        is_active=True,
        oturum_turu=OturumTuru.OZEL,
        durum__in=_TAUGHT_STATUSES,
        session_date__gte=window_start,
        session_date__lte=window_end,
    ).values_list('source_slot_id', 'session_date')
    return {(slot_id, _week_start(session_date)) for slot_id, session_date in rows}
_FUTURE_SYNC_DAYS = 62
# Eğitim yılı + kısa pay; daha uzun aralık tek istekte binlerce kayıt üretir.
_MAX_MATERIALIZE_DAYS = 400


def _oturum_can_follow_slot(oturum: BirebirDersOturumu, today: date | None = None) -> bool:
    """Henüz işlem görmemiş planlı özel ders oturumları (geçmiş tarihler dahil)."""
    if not oturum.is_active:
        return False
    if oturum.durum != OturumDurumu.PLANLANDI:
        return False
    if oturum.oturum_turu != OturumTuru.OZEL:
        return False
    if BirebirHakedis.objects.filter(oturum_id=oturum.id, durum__in=_LOCKED_HAKEDIS).exists():
        return False
    return True


def _apply_slot_fields(
    oturum: BirebirDersOturumu,
    slot: BirebirHaftalikSlot,
    *,
    keep_teacher: bool = False,
) -> bool:
    """Şablon alanlarını oturuma yazar. Çakışmada False (oturum olduğu gibi kalır).

    keep_teacher: o tarihe elle atanmış yedek öğretmen şablon öğretmeniyle ezilmesin.
    """
    ogretmen_id = oturum.ogretmen_id if keep_teacher else slot.ogretmen_id
    changed = (
        oturum.start_time != slot.baslangic
        or oturum.end_time != slot.bitis
        or oturum.ders_id != slot.ders_id
        or oturum.ogretmen_id != ogretmen_id
        or oturum.oda_id != slot.oda_id
    )
    if not changed:
        return False
    try:
        check_all_for_occurrence(
            ogretmen_id=ogretmen_id,
            ogrenci_id=oturum.ogrenci_id,
            oda_id=slot.oda_id,
            kurum_id=oturum.kurum_id,
            sube_id=oturum.sube_id,
            session_date=oturum.session_date,
            start=slot.baslangic,
            end=slot.bitis,
            exclude_id=oturum.id,
            skip_holiday=False,
        )
    except OzelDersError:
        return False
    oturum.start_time = slot.baslangic
    oturum.end_time = slot.bitis
    oturum.ders_id = slot.ders_id
    oturum.ogretmen_id = ogretmen_id
    oturum.oda_id = slot.oda_id
    oturum.save(update_fields=[
        'start_time', 'end_time', 'ders_id', 'ogretmen_id', 'oda_id', 'updated_at',
    ])
    return True


def _planlandi_qs(slot: BirebirHaftalikSlot, today: date | None = None):
    """İşlenmemiş planlı oturumlar — geçmiş tarihler de şablonu izler."""
    return BirebirDersOturumu.objects.filter(
        source_slot_id=slot.id,
        is_active=True,
        durum=OturumDurumu.PLANLANDI,
        oturum_turu=OturumTuru.OZEL,
    )


def release_followable_sessions(slots: list[BirebirHaftalikSlot]) -> int:
    """Şablonu izleyen (işlem görmemiş, kilitsiz) planlı dersleri bugünden itibaren kapatır.

    Ardından yapılan yeniden üretim aynı (slot, gün) kaydını yeni saatle geri açar.
    """
    today = timezone.localdate()
    qs = BirebirDersOturumu.objects.filter(
        source_slot_id__in=[s.id for s in slots],
        is_active=True,
        durum=OturumDurumu.PLANLANDI,
        oturum_turu=OturumTuru.OZEL,
        session_date__gte=today,
    ).exclude(hakedis__durum__in=_LOCKED_HAKEDIS)
    return qs.update(is_active=False, updated_at=timezone.now())


def sync_future_sessions_for_slot(
    slot: BirebirHaftalikSlot,
    *,
    user=None,
    rematerialize: bool = True,
    previous_ogretmen_id: int | None = None,
) -> dict:
    """
    Şablon değişince işlem görmemiş planlı oturumları hizalar.

    Yoklaması alınmış / işlenmiş kayıtlar, telafi/ek ders ve kilitli
    hakedişler dokunulmaz. Geçmiş PLANLANDI oturumlar da taşınabilir.
    """
    today = timezone.localdate()
    program = slot.program
    updated = 0
    deactivated = 0

    qs = _planlandi_qs(slot)
    locked_ids = set(
        BirebirHakedis.objects.filter(
            oturum__source_slot_id=slot.id,
            durum__in=_LOCKED_HAKEDIS,
        ).values_list('oturum_id', flat=True)
    )
    if locked_ids:
        qs = qs.exclude(pk__in=locked_ids)

    slot_start = slot.baslangic_tarihi or program.baslangic_tarihi
    slot_end = slot.bitis_tarihi or program.bitis_tarihi

    for oturum in qs:
        if not slot.aktif:
            oturum.is_active = False
            oturum.save(update_fields=['is_active', 'updated_at'])
            deactivated += 1
            continue

        wrong_day = oturum.session_date.isoweekday() != slot.gun
        before_window = slot_start and oturum.session_date < slot_start
        after_window = slot_end and oturum.session_date > slot_end
        if wrong_day or before_window or after_window:
            oturum.is_active = False
            oturum.save(update_fields=['is_active', 'updated_at'])
            deactivated += 1
            continue

        if (oturum.source_slot_id, _week_start(oturum.session_date)) in _taught_week_keys(
            [slot.id], oturum.session_date, oturum.session_date,
        ):
            oturum.is_active = False
            oturum.save(update_fields=['is_active', 'updated_at'])
            deactivated += 1
            continue

        keep_teacher = (
            previous_ogretmen_id is not None
            and oturum.ogretmen_id != previous_ogretmen_id
        )
        if _apply_slot_fields(oturum, slot, keep_teacher=keep_teacher):
            updated += 1

    trimmed = trim_excess_planlandi(
        ogrenci_id=program.ogrenci_id,
        ders_id=slot.ders_id,
        hedef_dakika=resolve_ders_hedef_dakika(
            ogrenci_id=program.ogrenci_id, ders_id=slot.ders_id,
        ),
        kurum_id=program.kurum_id,
        today=today,
    )
    deactivated += trimmed

    created = 0
    if rematerialize and slot.aktif and program.durum == ProgramDurumu.AKTIF:
        created = _rematerialize_slot_window(slot, user=user)

    return {
        'updated': updated,
        'deactivated': deactivated,
        'created': created,
    }


def _rematerialize_slot_window(slot: BirebirHaftalikSlot, *, user=None) -> int:
    """Pencerenin başından (geçmiş dahil) ufka kadar oturum üretir."""
    program = slot.program
    today = timezone.localdate()
    start = slot.baslangic_tarihi or program.baslangic_tarihi or today
    horizon = today + timedelta(days=_FUTURE_SYNC_DAYS)
    end = min(slot.bitis_tarihi or program.bitis_tarihi or horizon, horizon)
    start = max(start, end - timedelta(days=_MAX_MATERIALIZE_DAYS))
    if end < start:
        return 0
    result = materialize_program(
        program.id,
        kurum_id=program.kurum_id,
        sube_id=program.sube_id,
        start_date=start,
        end_date=end,
        user=user,
        slot_id=slot.id,
    )
    return result.get('created') or 0


@transaction.atomic
def materialize_program(
    program_id: int,
    *,
    kurum_id: int,
    sube_id: int,
    start_date: date | str,
    end_date: date | str,
    user=None,
    slot_id: int | None = None,
) -> dict:
    program = get_program(program_id, kurum_id=kurum_id, sube_id=sube_id)
    if program.durum != ProgramDurumu.AKTIF:
        raise OzelDersError('Pasif program için oturum üretilemez.', 'program_passive')

    start = _parse_date(start_date)
    end = _parse_date(end_date)
    if end < start:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'date_range')
    if (end - start).days > _MAX_MATERIALIZE_DAYS:
        raise OzelDersError(
            f'Tek seferde en fazla {_MAX_MATERIALIZE_DAYS} günlük ders üretilebilir.',
            'date_range',
        )

    # Clamp to program window
    if start < program.baslangic_tarihi:
        start = program.baslangic_tarihi
    if program.bitis_tarihi and end > program.bitis_tarihi:
        end = program.bitis_tarihi

    created = 0
    updated = 0
    skipped_holiday = 0
    skipped_existing = 0
    skipped_conflict = 0
    skipped_quota = 0
    holiday_dates: set[str] = set()
    warnings: list[dict] = []

    slots_qs = program.slots.filter(aktif=True)
    if slot_id:
        slots_qs = slots_qs.filter(pk=slot_id)
    slots = list(slots_qs.select_related('ders', 'ogretmen', 'oda'))
    candidates: list[tuple[date, BirebirHaftalikSlot]] = []
    for slot in slots:
        slot_start = slot.baslangic_tarihi or program.baslangic_tarihi
        slot_end = slot.bitis_tarihi or program.bitis_tarihi or end
        range_start = max(start, slot_start)
        range_end = min(end, slot_end)
        if range_end < range_start:
            continue
        for day in iter_dates_for_weekday(range_start, range_end, slot.gun):
            candidates.append((day, slot))
    candidates.sort(key=lambda item: (item[0], item[1].id))
    taught_weeks = _taught_week_keys([slot.id for slot in slots], start, end)

    used_by_ders: dict[int, int] = {}
    hedef_by_ders: dict[int, Optional[int]] = {}

    def _hedef_for(slot: BirebirHaftalikSlot) -> Optional[int]:
        if slot.ders_id not in hedef_by_ders:
            hedef_by_ders[slot.ders_id] = resolve_ders_hedef_dakika(
                ogrenci_id=program.ogrenci_id, ders_id=slot.ders_id,
            )
        return hedef_by_ders[slot.ders_id]

    def _used_for(slot: BirebirHaftalikSlot) -> int:
        if slot.ders_id not in used_by_ders:
            used_by_ders[slot.ders_id] = used_quota_minutes(
                ogrenci_id=program.ogrenci_id,
                ders_id=slot.ders_id,
                kurum_id=kurum_id,
            )
        return used_by_ders[slot.ders_id]

    blocked_dates = (
        blocked_holiday_dates(
            kurum_id,
            sube_id,
            candidates[0][0],
            candidates[-1][0],
            holidays=list_holidays(kurum_id, sube_id, candidates[0][0], candidates[-1][0]),
        )
        if candidates
        else set()
    )

    existing_map: dict[tuple[int, date], BirebirDersOturumu] = {}
    if candidates:
        for row in (
            BirebirDersOturumu.objects
            .filter(
                source_slot_id__in=[s.id for s in slots],
                session_date__gte=candidates[0][0],
                session_date__lte=candidates[-1][0],
            )
            .order_by('-is_active', '-id')
        ):
            key = (row.source_slot_id, row.session_date)
            if key not in existing_map:
                existing_map[key] = row

    preloader = (
        ConflictPreloader(
            kurum_id=kurum_id,
            sube_id=sube_id,
            start_date=candidates[0][0],
            end_date=candidates[-1][0],
            ogretmen_ids=[s.ogretmen_id for s in slots if s.ogretmen_id],
            ogrenci_ids=[program.ogrenci_id],
            oda_ids=[s.oda_id for s in slots if s.oda_id],
        )
        if candidates
        else None
    )

    for day, slot in candidates:
        if day in blocked_dates:
            skipped_holiday += 1
            holiday_dates.add(day.isoformat())
            continue
        if (slot.id, _week_start(day)) in taught_weeks:
            skipped_existing += 1
            continue

        existing = existing_map.get((slot.id, day))
        if existing:
            if not existing.is_active:
                if (
                    existing.durum == OturumDurumu.PLANLANDI
                    and existing.oturum_turu == OturumTuru.OZEL
                    and not is_marked(existing)
                ):
                    hedef = _hedef_for(slot)
                    sure = slot.resolved_sure_dk()
                    if hedef and _used_for(slot) + sure > hedef:
                        skipped_quota += 1
                        continue
                    try:
                        warnings.extend(preloader.check_all_for_occurrence(
                            ogretmen_id=slot.ogretmen_id,
                            ogrenci_id=program.ogrenci_id,
                            oda_id=slot.oda_id,
                            kurum_id=kurum_id,
                            sube_id=sube_id,
                            session_date=day,
                            start=slot.baslangic,
                            end=slot.bitis,
                            exclude_id=existing.id,
                            skip_holiday=False,
                        ))
                    except OzelDersError:
                        skipped_conflict += 1
                        continue
                    existing.is_active = True
                    existing.start_time = slot.baslangic
                    existing.end_time = slot.bitis
                    existing.ders_id = slot.ders_id
                    existing.ogretmen_id = slot.ogretmen_id
                    existing.oda_id = slot.oda_id
                    existing.program_id = program.id
                    existing.ogrenci_id = program.ogrenci_id
                    existing.kurum_id = kurum_id
                    existing.sube_id = sube_id
                    existing.egitim_yili_id = program.egitim_yili_id
                    existing.save(update_fields=[
                        'is_active', 'start_time', 'end_time', 'ders_id', 'ogretmen_id',
                        'oda_id', 'program_id', 'ogrenci_id', 'kurum_id', 'sube_id',
                        'egitim_yili_id', 'updated_at',
                    ])
                    if preloader:
                        preloader.record_session(existing)
                    created += 1
                    if hedef:
                        used_by_ders[slot.ders_id] = _used_for(slot) + sure
                    continue
                skipped_existing += 1
                continue
            today = timezone.localdate()
            if _oturum_can_follow_slot(existing, today) and _apply_slot_fields(
                existing, slot, keep_teacher=True,
            ):
                updated += 1
            else:
                skipped_existing += 1
            continue

        hedef = _hedef_for(slot)
        sure = slot.resolved_sure_dk()
        if hedef and _used_for(slot) + sure > hedef:
            skipped_quota += 1
            continue

        try:
            w = preloader.check_all_for_occurrence(
                ogretmen_id=slot.ogretmen_id,
                ogrenci_id=program.ogrenci_id,
                oda_id=slot.oda_id,
                kurum_id=kurum_id,
                sube_id=sube_id,
                session_date=day,
                start=slot.baslangic,
                end=slot.bitis,
                skip_holiday=False,
            )
            warnings.extend(w)
        except OzelDersError:
            skipped_conflict += 1
            continue

        created_oturum = BirebirDersOturumu.objects.create(
            program=program,
            source_slot=slot,
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=program.egitim_yili_id,
            session_date=day,
            start_time=slot.baslangic,
            end_time=slot.bitis,
            ogrenci_id=program.ogrenci_id,
            ders_id=slot.ders_id,
            ogretmen_id=slot.ogretmen_id,
            oda_id=slot.oda_id,
            oturum_turu=OturumTuru.OZEL,
            durum=OturumDurumu.PLANLANDI,
            created_by=user if user and getattr(user, 'is_authenticated', False) else None,
        )
        if preloader:
            preloader.record_session(created_oturum)
        created += 1
        if hedef:
            used_by_ders[slot.ders_id] = _used_for(slot) + sure

    return {
        'created': created,
        'updated': updated,
        'skipped_holiday': skipped_holiday,
        'skipped_existing': skipped_existing,
        'skipped_conflict': skipped_conflict,
        'skipped_quota': skipped_quota,
        'holiday_dates': sorted(holiday_dates),
        'warnings': warnings,
    }


def _slot_has_gap(
    slot: BirebirHaftalikSlot,
    *,
    start: date,
    end: date,
    existing: set[tuple[int, date]],
    taught: set[tuple[int, date]],
    holidays: set[date],
) -> bool:
    """Bu aralıkta slotun üretilecek bir günü var mı? Varsa programı baştan gez."""
    program = slot.program
    slot_start = slot.baslangic_tarihi or program.baslangic_tarihi
    slot_end = slot.bitis_tarihi or program.bitis_tarihi or end
    range_start = max(start, slot_start)
    range_end = min(end, slot_end)
    if program.baslangic_tarihi:
        range_start = max(range_start, program.baslangic_tarihi)
    if program.bitis_tarihi:
        range_end = min(range_end, program.bitis_tarihi)
    if range_end < range_start:
        return False
    for day in iter_dates_for_weekday(range_start, range_end, slot.gun):
        if day in holidays:
            continue
        if (slot.id, _week_start(day)) in taught:
            continue
        if (slot.id, day) not in existing:
            return True
    return False


def materialize_active_programs(
    *,
    kurum_id: int,
    sube_id: int,
    start_date: date | str,
    end_date: date | str,
    user=None,
    max_days: int = 62,
    ogrenci_id: int | None = None,
) -> dict:
    """Aktif programların şablon slotlarından tarih aralığı için oturum üretir (idempotent).

    Aralık zaten doluysa program program dolaşmaz; yalnızca eksiği olan programları üretir.
    """
    start = _parse_date(start_date)
    end = _parse_date(end_date)
    if end < start:
        return {'created': 0, 'updated': 0, 'programs': 0}
    if (end - start).days > max_days:
        end = start + timedelta(days=max_days)

    slot_qs = BirebirHaftalikSlot.objects.filter(
        aktif=True,
        program__kurum_id=kurum_id,
        program__sube_id=sube_id,
        program__durum=ProgramDurumu.AKTIF,
    ).select_related('program')
    if ogrenci_id:
        slot_qs = slot_qs.filter(program__ogrenci_id=ogrenci_id)
    slots = list(slot_qs)
    if not slots:
        return {'created': 0, 'updated': 0, 'programs': 0}

    slot_ids = [slot.id for slot in slots]
    existing = set(
        BirebirDersOturumu.objects.filter(
            source_slot_id__in=slot_ids,
            is_active=True,
            session_date__gte=start,
            session_date__lte=end,
        ).values_list('source_slot_id', 'session_date')
    )
    taught = _taught_week_keys(slot_ids, start, end)
    holidays = {
        date.fromisoformat(row['date'])
        for row in list_holidays(kurum_id, sube_id, start, end)
        if not row.get('ozel_ders_aktif')
    }
    needed = {
        slot.program_id
        for slot in slots
        if _slot_has_gap(
            slot, start=start, end=end, existing=existing, taught=taught, holidays=holidays,
        )
    }
    created = 0
    updated = 0
    for program_id in needed:
        result = materialize_program(
            program_id,
            kurum_id=kurum_id,
            sube_id=sube_id,
            start_date=start,
            end_date=end,
            user=user,
        )
        created += result.get('created') or 0
        updated += result.get('updated') or 0
    return {'created': created, 'updated': updated, 'programs': len(needed)}
