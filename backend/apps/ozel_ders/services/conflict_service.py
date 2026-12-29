"""Çakışma kontrolleri — öğretmen, öğrenci, derslik, tatil, izin."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
import logging
from typing import Optional

from django.db.models import F, Q

from apps.ozel_ders.domain.models import BirebirDersOturumu, OturumDurumu
from apps.ozel_ders.services.errors import OzelDersError

logger = logging.getLogger(__name__)


INACTIVE_STATUSES = {OturumDurumu.IPTAL}


def _overlap_q(start: time, end: time) -> Q:
    return Q(start_time__lt=end, end_time__gt=start)


def _active_oturum_qs():
    return BirebirDersOturumu.objects.filter(is_active=True).exclude(
        durum__in=INACTIVE_STATUSES,
    )


def check_teacher_conflict(
    *,
    ogretmen_id: int,
    session_date: date,
    start: time,
    end: time,
    exclude_id: Optional[int] = None,
    hard_block_class_sessions: bool = False,
) -> list[dict]:
    warnings: list[dict] = []
    qs = _active_oturum_qs().filter(
        ogretmen_id=ogretmen_id,
        session_date=session_date,
    ).filter(_overlap_q(start, end))
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    hit = qs.first()
    if hit:
        raise OzelDersError(
            f'Öğretmen çakışması: {hit.start_time}-{hit.end_time} '
            f'(oturum #{hit.pk})',
            'teacher_conflict',
        )

    try:
        from apps.academic.domain.lesson_session import LessonSession, SessionStatus
        class_qs = LessonSession.objects.filter(
            is_active=True,
            ogretmen_id=ogretmen_id,
            session_date=session_date,
        ).exclude(
            status__in=[SessionStatus.CANCELLED, SessionStatus.POSTPONED],
        ).filter(start_time__lt=end, end_time__gt=start)
        class_hit = class_qs.first()
        if class_hit:
            msg = (
                f'Sınıf dersi ile örtüşme: {class_hit.start_time}-{class_hit.end_time} '
                f'(lesson_session #{class_hit.pk})'
            )
            if hard_block_class_sessions:
                raise OzelDersError(msg, 'teacher_class_conflict')
            warnings.append({'type': 'teacher_class', 'message': msg})
    except ImportError:
        pass

    return warnings


def check_student_conflict(
    *,
    ogrenci_id: int,
    session_date: date,
    start: time,
    end: time,
    exclude_id: Optional[int] = None,
) -> None:
    qs = _active_oturum_qs().filter(
        ogrenci_id=ogrenci_id,
        session_date=session_date,
    ).filter(_overlap_q(start, end))
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    hit = qs.first()
    if hit:
        raise OzelDersError(
            f'Öğrenci çakışması: {hit.start_time}-{hit.end_time} '
            f'(oturum #{hit.pk})',
            'student_conflict',
        )


def check_room_conflict(
    *,
    oda_id: Optional[int],
    session_date: date,
    start: time,
    end: time,
    exclude_id: Optional[int] = None,
) -> None:
    if not oda_id:
        return
    qs = _active_oturum_qs().filter(
        oda_id=oda_id,
        session_date=session_date,
    ).filter(_overlap_q(start, end))
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    hit = qs.first()
    if hit:
        raise OzelDersError(
            f'Derslik çakışması: {hit.start_time}-{hit.end_time} '
            f'(oturum #{hit.pk})',
            'room_conflict',
        )


def _holiday_event_qs(kurum_id: int, sube_id: Optional[int]):
    from apps.takvim.domain.models import Event
    from apps.takvim.domain.enums import EventCategory

    qs = Event.objects.filter(
        kurum_id=kurum_id,
        event_type__kategori=EventCategory.TATIL,
        is_deleted=False,
    )
    if sube_id:
        qs = qs.filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True))
    return qs


def _day_bounds(start: date, end: date) -> tuple[datetime, datetime]:
    """Yerel saat diliminde [start 00:00, end 23:59:59] — naive datetime uyarısı ve UTC kayması olmasın."""
    from django.utils import timezone

    tz = timezone.get_current_timezone()
    return (
        timezone.make_aware(datetime.combine(start, time.min), tz),
        timezone.make_aware(datetime.combine(end, time.max), tz),
    )


def _event_local_days(ev) -> tuple[date, date]:
    """Etkinliğin yerel takvimde kapsadığı ilk ve son gün.

    Tüm gün etkinliği gece yarısında (ertesi gün 00:00) bitiyorsa o gün dahil edilmez.
    """
    from django.utils import timezone

    def local(value):
        if timezone.is_aware(value):
            return timezone.localtime(value)
        return value

    start = local(ev.baslangic)
    end = local(ev.bitis) if ev.bitis else start
    last = end.date()
    if end > start and end.time() == time.min:
        last = last - timedelta(days=1)
    return start.date(), max(last, start.date())


def _ozel_ders_aktif_on(kurum_id: int, sube_id: Optional[int], day: date) -> bool:
    """Kurum kararı: bu günde özel ders devam edecek mi?"""
    try:
        from apps.ozel_ders.domain.models import OzelDersTatilKarari

        qs = OzelDersTatilKarari.objects.filter(kurum_id=kurum_id, tarih=day)
        if sube_id:
            sube_kararlari = list(qs.filter(sube_id=sube_id).values_list('ozel_ders_aktif', flat=True))
            if sube_kararlari:
                return any(sube_kararlari)
        return qs.filter(sube_id__isnull=True, ozel_ders_aktif=True).exists()
    except Exception:
        logger.exception(
            'OzelDersTatilKarari sorgusu başarısız (kurum_id=%s, sube_id=%s, day=%s)',
            kurum_id, sube_id, day,
        )
        return False


def _catalog_covers(day: date) -> bool:
    try:
        from apps.takvim.data.resmi_tatiller_tr import holidays_for_year

        return any(h.start <= day <= h.end for h in holidays_for_year(day.year))
    except ImportError:
        return False
    except Exception:
        logger.exception('Resmi tatil kataloğu okunamadı (day=%s)', day)
        return False


def is_holiday(kurum_id: int, sube_id: Optional[int], day: date) -> bool:
    """
    Özel ders için tatil mi?
    - Manuel TATIL event → her zaman tatil
    - Sadece resmi_tatil event + ozel_ders_aktif → devam (False)
    - Resmi tatil, karar yok → tatil
    """
    try:
        from apps.takvim.application.integration_service import KaynakModul

        start_dt, end_dt = _day_bounds(day, day)
        events = list(
            _holiday_event_qs(kurum_id, sube_id)
            .filter(baslangic__lte=end_dt, bitis__gt=start_dt)
            .only('kaynak_modul', 'kaynak_id', 'baslik')
        )
        if not events:
            if not _catalog_covers(day):
                return False
            if _ozel_ders_aktif_on(kurum_id, sube_id, day):
                return False
            return True

        has_manual = any(
            (e.kaynak_modul or '') != KaynakModul.RESMI_TATIL for e in events
        )
        if has_manual:
            return True

        # Yalnızca resmi tatil event(ler)i
        if _ozel_ders_aktif_on(kurum_id, sube_id, day):
            return False
        return True
    except ImportError:
        return False
    except Exception:
        logger.exception(
            'is_holiday kontrolü başarısız (kurum_id=%s, sube_id=%s, day=%s)',
            kurum_id, sube_id, day,
        )
        return False


def list_holidays(
    kurum_id: int,
    sube_id: Optional[int],
    start_date: date,
    end_date: date,
) -> list[dict]:
    """Aralıktaki tatil günleri: date, title, bitis, holiday_key, source, ozel_ders_aktif."""
    if end_date < start_date:
        return []
    try:
        from apps.takvim.application.integration_service import KaynakModul

        start_dt, end_dt = _day_bounds(start_date, end_date)
        events = list(
            _holiday_event_qs(kurum_id, sube_id)
            .filter(baslangic__lte=end_dt, bitis__gt=start_dt)
            .order_by('baslangic')
        )
        resmi_modul = KaynakModul.RESMI_TATIL
    except ImportError:
        events = []
        resmi_modul = 'resmi_tatil'
    except Exception:
        logger.exception(
            'list_holidays etkinlik sorgusu başarısız (kurum_id=%s, sube_id=%s, start=%s, end=%s)',
            kurum_id, sube_id, start_date, end_date,
        )
        events = []
        resmi_modul = 'resmi_tatil'

    by_day: dict[date, dict] = {}
    for ev in events:
        ev_first, ev_last = _event_local_days(ev)
        day0 = max(ev_first, start_date)
        day1 = min(ev_last, end_date)
        if day1 < day0:
            continue
        is_resmi = (ev.kaynak_modul or '') == resmi_modul
        is_cevre = (ev.kaynak_modul or '') == getattr(KaynakModul, 'OZEL_DERS_CEVRE', 'ozel_ders_cevre')
        source = 'resmi' if is_resmi else ('cevre' if is_cevre else 'manuel')
        cur = day0
        while cur <= day1:
            prev = by_day.get(cur)
            # Manuel/çevre tatil resmi üzerine yazılır
            if prev and prev.get('source') in ('manuel', 'cevre'):
                cur += timedelta(days=1)
                continue
            by_day[cur] = {
                'date': cur.isoformat(),
                'title': ev.baslik or 'Tatil',
                'bitis': ev_last.isoformat(),
                'holiday_key': (ev.kaynak_id or '') if (is_resmi or is_cevre) else '',
                'source': source,
                'ozel_ders_aktif': False,
            }
            cur += timedelta(days=1)

    try:
        from apps.takvim.data.resmi_tatiller_tr import holidays_in_range

        for h in holidays_in_range(start_date, end_date):
            for d in h.iter_days():
                if d < start_date or d > end_date or d in by_day:
                    continue
                by_day[d] = {
                    'date': d.isoformat(),
                    'title': h.title,
                    'bitis': h.end.isoformat(),
                    'holiday_key': h.key,
                    'source': 'katalog',
                    'ozel_ders_aktif': False,
                }
    except ImportError:
        pass
    except Exception:
        logger.exception(
            'Resmi tatil kataloğu aralık sorgusu başarısız (start=%s, end=%s)',
            start_date, end_date,
        )

    # Override kararları
    try:
        from apps.ozel_ders.domain.models import OzelDersTatilKarari

        karar_qs = OzelDersTatilKarari.objects.filter(
            kurum_id=kurum_id,
            tarih__gte=start_date,
            tarih__lte=end_date,
        )
        if sube_id:
            karar_qs = karar_qs.filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True))
        else:
            karar_qs = karar_qs.filter(sube_id__isnull=True)
        # Kurum geneli önce, şube kararı sonra — şube kararı geçerli olsun.
        for k in karar_qs.order_by(F('sube_id').asc(nulls_first=True), 'id'):
            row = by_day.get(k.tarih)
            if not row:
                continue
            # Manuel / çevre tatilde override uygulanmaz
            if row.get('source') in ('manuel', 'cevre'):
                row['ozel_ders_aktif'] = False
            else:
                row['ozel_ders_aktif'] = bool(k.ozel_ders_aktif)
                if k.holiday_key and not row.get('holiday_key'):
                    row['holiday_key'] = k.holiday_key
    except Exception:
        logger.exception(
            'OzelDersTatilKarari aralık sorgusu başarısız (kurum_id=%s, sube_id=%s, start=%s, end=%s)',
            kurum_id, sube_id, start_date, end_date,
        )

    return [by_day[d] for d in sorted(by_day.keys())]


def blocked_holiday_dates(
    kurum_id: int,
    sube_id: Optional[int],
    start_date: date,
    end_date: date,
    *,
    holidays: Optional[list[dict]] = None,
) -> set[date]:
    """Aralıktaki özel dersin tatil olduğu (ozel_ders_aktif=False) tarih kümesi — tek geçiş."""
    rows = holidays if holidays is not None else list_holidays(kurum_id, sube_id, start_date, end_date)
    return {
        date.fromisoformat(row['date'])
        for row in rows
        if row.get('date') and not row.get('ozel_ders_aktif')
    }


def check_teacher_off_day(
    ogretmen_id: int,
    day: date,
    *,
    start: Optional[time] = None,
    end: Optional[time] = None,
    sube_id: Optional[int] = None,
) -> list[dict]:
    """
    Sözleşme (haftalık izin günü, çalışma günü, mesai saati) ve öğretmen uygunluğu
    (eksik = kapalı kuralına uygun) yumuşak uyarıları.
    """
    warnings: list[dict] = []
    weekday = day.isoweekday()  # 1=Mon … 7=Sun
    dow = weekday - 1  # akademik: 0=Pzt … 6=Paz
    gun_labels = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']
    day_label = gun_labels[dow]

    try:
        from apps.personel.domain.sozlesme_models import PersonelSozlesme, SozlesmeDurumu
        soz_qs = PersonelSozlesme.objects.filter(
            personel_id=ogretmen_id,
            durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi__lte=day,
            bitis_tarihi__gte=day,
        ).prefetch_related('mesai_saatleri')
        if sube_id:
            soz_qs = soz_qs.filter(Q(sube_id=sube_id) | Q(sube__isnull=True))
        soz = soz_qs.order_by('-id').first()
        if soz:
            if soz.haftalik_izin_gunleri and weekday in soz.haftalik_izin_gunleri:
                warnings.append({
                    'type': 'weekly_off',
                    'message': f'{day_label} öğretmenin sözleşmede haftalık izin günü.',
                })
            else:
                mesai_by_gun = {m.gun: m for m in soz.mesai_saatleri.all()}
                if mesai_by_gun:
                    row = mesai_by_gun.get(weekday)
                    if row is None or not row.aktif:
                        warnings.append({
                            'type': 'contract_day',
                            'message': f'{day_label} öğretmenin sözleşmede çalışma günü değil.',
                        })
                    elif start and end and row.baslangic and row.bitis:
                        if start < row.baslangic or end > row.bitis:
                            warnings.append({
                                'type': 'contract_hours',
                                'message': (
                                    f'{day_label} sözleşme mesai saati '
                                    f'({row.baslangic.strftime("%H:%M")}–{row.bitis.strftime("%H:%M")}) dışında.'
                                ),
                            })
    except ImportError:
        pass
    except Exception:
        logger.exception(
            'Sözleşme mesai/izin sorgusu başarısız (ogretmen_id=%s, day=%s)',
            ogretmen_id, day,
        )

    try:
        from apps.academic.domain.teacher_availability import (
            AvailabilityKind,
            SlotAvailabilityStatus,
            TeacherAvailabilityCell,
            TeacherAvailabilitySet,
        )
        from apps.academic.domain.timeslot import SlotType
        from apps.academic.domain.weekly_day import WeeklyDay

        sets_qs = TeacherAvailabilitySet.objects.filter(
            personel_id=ogretmen_id,
            is_active=True,
        ).prefetch_related('calendar_links', 'calendar_links__weekly_cycle')
        if sube_id:
            sets_qs = sets_qs.filter(sube_id=sube_id)

        temp_set = (
            sets_qs.filter(
                kind=AvailabilityKind.TEMPORARY,
                valid_from__lte=day,
                valid_until__gte=day,
            )
            .order_by('-valid_from', '-id')
            .first()
        )
        chosen_set = temp_set or sets_qs.filter(kind=AvailabilityKind.DEFAULT).first()

        if chosen_set:
            links = list(chosen_set.calendar_links.all())
            birebir_links = [
                ln.weekly_cycle_id
                for ln in links
                if getattr(ln.weekly_cycle, 'program_tipi', None) == 'BIREBIR'
            ]
            target_cycle_ids = birebir_links or [ln.weekly_cycle_id for ln in links]

            if target_cycle_ids:
                wd_qs = WeeklyDay.objects.filter(
                    weekly_cycle_id__in=target_cycle_ids,
                    day_of_week=dow,
                    is_active=True,
                ).select_related('schedule_template').prefetch_related('schedule_template__time_slots')

                matching_slots: list[tuple[int, int]] = []
                for wd in wd_qs:
                    if not wd.schedule_template_id:
                        continue
                    for ts in wd.schedule_template.time_slots.all():
                        if not ts.is_active or ts.slot_type != SlotType.LESSON:
                            continue
                        if start and end:
                            if not (ts.start_time < end and ts.end_time > start):
                                continue
                        matching_slots.append((wd.weekly_cycle_id, ts.id))

                if matching_slots:
                    # save_availability_set UNAVAILABLE hücreleri sildiği için,
                    # eşleşen slotların hiçbiri AVAILABLE/PREFERRED değilse öğretmen kapalıdır.
                    open_pairs = set(
                        TeacherAvailabilityCell.objects.filter(
                            availability_set=chosen_set,
                            day_of_week=dow,
                            status__in=(
                                SlotAvailabilityStatus.AVAILABLE,
                                SlotAvailabilityStatus.PREFERRED,
                            ),
                            weekly_cycle_id__in={p[0] for p in matching_slots},
                            timeslot_id__in={p[1] for p in matching_slots},
                        ).values_list('weekly_cycle_id', 'timeslot_id')
                    )
                    if not any(pair in open_pairs for pair in matching_slots):
                        warnings.append({
                            'type': 'unavailable',
                            'message': f'Öğretmen uygunlukta {day_label} bu saatte kapalı.',
                        })
    except ImportError:
        pass
    except Exception:
        logger.exception(
            'Öğretmen uygunluk sorgusu başarısız (ogretmen_id=%s, day=%s)',
            ogretmen_id, day,
        )

    return warnings


def validate_slot_window(start: time, end: time) -> None:
    if start >= end:
        raise OzelDersError('Başlangıç saati bitişten önce olmalı.', 'time_range')


def check_all_for_occurrence(
    *,
    ogretmen_id: int,
    ogrenci_id: int,
    oda_id: Optional[int],
    kurum_id: int,
    sube_id: int,
    session_date: date,
    start: time,
    end: time,
    exclude_id: Optional[int] = None,
    skip_holiday: bool = True,
    hard_block_class_sessions: bool = False,
) -> list[dict]:
    validate_slot_window(start, end)
    if skip_holiday and is_holiday(kurum_id, sube_id, session_date):
        raise OzelDersError('Seçilen tarih tatil günü.', 'holiday')

    warnings = []
    warnings.extend(
        check_teacher_conflict(
            ogretmen_id=ogretmen_id,
            session_date=session_date,
            start=start,
            end=end,
            exclude_id=exclude_id,
            hard_block_class_sessions=hard_block_class_sessions,
        )
    )
    check_student_conflict(
        ogrenci_id=ogrenci_id,
        session_date=session_date,
        start=start,
        end=end,
        exclude_id=exclude_id,
    )
    check_room_conflict(
        oda_id=oda_id,
        session_date=session_date,
        start=start,
        end=end,
        exclude_id=exclude_id,
    )
    warnings.extend(check_teacher_off_day(ogretmen_id, session_date, start=start, end=end))
    return warnings


def iter_dates_for_weekday(
    start: date,
    end: date,
    weekday: int,
):
    """weekday: 1=Mon … 7=Sun"""
    if end < start:
        return
    cur = start
    while cur.isoweekday() != weekday:
        cur += timedelta(days=1)
        if cur > end:
            return
    while cur <= end:
        yield cur
        cur += timedelta(days=7)
