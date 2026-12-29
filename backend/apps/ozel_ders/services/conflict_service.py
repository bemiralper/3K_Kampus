"""Çakışma kontrolleri — öğretmen, öğrenci, derslik, tatil, izin."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
import logging
from typing import Iterable, Optional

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


class ConflictPreloader:
    """Toplu oturum üretiminde (materialize_program) çakışma/izin kontrollerini O(1) sorguyla ön-yükler."""

    def __init__(
        self,
        *,
        kurum_id: int,
        sube_id: Optional[int],
        start_date: date,
        end_date: date,
        ogretmen_ids: Iterable[int],
        ogrenci_ids: Iterable[int],
        oda_ids: Iterable[int] = (),
    ) -> None:
        self.kurum_id = kurum_id
        self.sube_id = sube_id
        teacher_ids = {int(x) for x in ogretmen_ids if x}
        student_ids = {int(x) for x in ogrenci_ids if x}
        room_ids = {int(x) for x in oda_ids if x}

        self._oturum_teacher: dict[tuple[int, date], list[tuple[int, time, time]]] = defaultdict(list)
        self._oturum_student: dict[tuple[int, date], list[tuple[int, time, time]]] = defaultdict(list)
        self._oturum_room: dict[tuple[int, date], list[tuple[int, time, time]]] = defaultdict(list)

        scope_q = Q()
        if teacher_ids:
            scope_q |= Q(ogretmen_id__in=teacher_ids)
        if student_ids:
            scope_q |= Q(ogrenci_id__in=student_ids)
        if room_ids:
            scope_q |= Q(oda_id__in=room_ids)

        if scope_q and end_date >= start_date:
            for row in (
                _active_oturum_qs()
                .filter(session_date__gte=start_date, session_date__lte=end_date)
                .filter(scope_q)
                .values('id', 'session_date', 'start_time', 'end_time', 'ogretmen_id', 'ogrenci_id', 'oda_id')
            ):
                item = (row['id'], row['start_time'], row['end_time'])
                day = row['session_date']
                if row['ogretmen_id'] in teacher_ids:
                    self._oturum_teacher[(row['ogretmen_id'], day)].append(item)
                if row['ogrenci_id'] in student_ids:
                    self._oturum_student[(row['ogrenci_id'], day)].append(item)
                if row['oda_id'] and row['oda_id'] in room_ids:
                    self._oturum_room[(row['oda_id'], day)].append(item)

        self._class_sessions: dict[tuple[int, date], list[tuple[int, time, time]]] = defaultdict(list)
        if teacher_ids and end_date >= start_date:
            try:
                from apps.academic.domain.lesson_session import LessonSession, SessionStatus

                for ls in (
                    LessonSession.objects
                    .filter(
                        is_active=True,
                        ogretmen_id__in=teacher_ids,
                        session_date__gte=start_date,
                        session_date__lte=end_date,
                    )
                    .exclude(status__in=[SessionStatus.CANCELLED, SessionStatus.POSTPONED])
                    .values('id', 'ogretmen_id', 'session_date', 'start_time', 'end_time')
                ):
                    self._class_sessions[(ls['ogretmen_id'], ls['session_date'])].append(
                        (ls['id'], ls['start_time'], ls['end_time']),
                    )
            except ImportError:
                pass

        self._contracts_by_teacher: dict[int, list] = defaultdict(list)
        if teacher_ids and end_date >= start_date:
            try:
                from apps.personel.domain.sozlesme_models import PersonelSozlesme, SozlesmeDurumu

                for soz in (
                    PersonelSozlesme.objects
                    .filter(
                        personel_id__in=teacher_ids,
                        durum=SozlesmeDurumu.AKTIF,
                        baslangic_tarihi__lte=end_date,
                        bitis_tarihi__gte=start_date,
                    )
                    .prefetch_related('mesai_saatleri')
                    .order_by('-id')
                ):
                    soz._mesai_by_gun = {m.gun: m for m in soz.mesai_saatleri.all()}
                    self._contracts_by_teacher[soz.personel_id].append(soz)
            except ImportError:
                pass
            except Exception:
                logger.exception('Toplu sözleşme ön-yüklemesi başarısız')

        self._avail_sets_by_teacher: dict[int, list] = defaultdict(list)
        self._wd_by_cycle_dow: dict[tuple[int, int], list] = defaultdict(list)
        self._open_cells: set[tuple[int, int, int, int]] = set()
        if teacher_ids:
            try:
                from apps.academic.domain.teacher_availability import (
                    SlotAvailabilityStatus,
                    TeacherAvailabilityCell,
                    TeacherAvailabilitySet,
                )
                from apps.academic.domain.weekly_day import WeeklyDay

                sets = list(
                    TeacherAvailabilitySet.objects
                    .filter(personel_id__in=teacher_ids, is_active=True)
                    .prefetch_related('calendar_links', 'calendar_links__weekly_cycle')
                    .order_by('-valid_from', '-id')
                )
                all_cycle_ids: set[int] = set()
                for av_set in sets:
                    self._avail_sets_by_teacher[av_set.personel_id].append(av_set)
                    for ln in av_set.calendar_links.all():
                        all_cycle_ids.add(ln.weekly_cycle_id)

                if all_cycle_ids:
                    for wd in (
                        WeeklyDay.objects
                        .filter(weekly_cycle_id__in=all_cycle_ids, is_active=True)
                        .select_related('schedule_template')
                        .prefetch_related('schedule_template__time_slots')
                    ):
                        self._wd_by_cycle_dow[(wd.weekly_cycle_id, wd.day_of_week)].append(wd)

                if sets:
                    for row in (
                        TeacherAvailabilityCell.objects
                        .filter(
                            availability_set_id__in=[s.id for s in sets],
                            status__in=(
                                SlotAvailabilityStatus.AVAILABLE,
                                SlotAvailabilityStatus.PREFERRED,
                            ),
                        )
                        .values_list('availability_set_id', 'day_of_week', 'weekly_cycle_id', 'timeslot_id')
                    ):
                        self._open_cells.add((row[0], row[1], row[2], row[3]))
            except ImportError:
                pass
            except Exception:
                logger.exception('Toplu öğretmen uygunluğu ön-yüklemesi başarısız')

    def record_session(self, oturum: BirebirDersOturumu) -> None:
        if not oturum.is_active or oturum.durum in INACTIVE_STATUSES:
            return
        item = (oturum.id, oturum.start_time, oturum.end_time)
        day = oturum.session_date
        if oturum.ogretmen_id:
            self._oturum_teacher[(oturum.ogretmen_id, day)].append(item)
        if oturum.ogrenci_id:
            self._oturum_student[(oturum.ogrenci_id, day)].append(item)
        if oturum.oda_id:
            self._oturum_room[(oturum.oda_id, day)].append(item)

    @staticmethod
    def _find_overlap(
        entries: list[tuple[int, time, time]],
        start: time,
        end: time,
        exclude_id: Optional[int] = None,
    ) -> Optional[tuple[int, time, time]]:
        for pk, s_time, e_time in entries:
            if exclude_id and pk == exclude_id:
                continue
            if s_time < end and e_time > start:
                return (pk, s_time, e_time)
        return None

    def check_all_for_occurrence(
        self,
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
        skip_holiday: bool = False,
        hard_block_class_sessions: bool = False,
    ) -> list[dict]:
        validate_slot_window(start, end)
        if skip_holiday and is_holiday(kurum_id, sube_id, session_date):
            raise OzelDersError('Seçilen tarih tatil günü.', 'holiday')

        warnings: list[dict] = []

        hit = self._find_overlap(self._oturum_teacher.get((ogretmen_id, session_date), []), start, end, exclude_id)
        if hit:
            raise OzelDersError(
                f'Öğretmen çakışması: {hit[1]}-{hit[2]} (oturum #{hit[0]})',
                'teacher_conflict',
            )

        class_hit = self._find_overlap(self._class_sessions.get((ogretmen_id, session_date), []), start, end)
        if class_hit:
            msg = (
                f'Sınıf dersi ile örtüşme: {class_hit[1]}-{class_hit[2]} '
                f'(lesson_session #{class_hit[0]})'
            )
            if hard_block_class_sessions:
                raise OzelDersError(msg, 'teacher_class_conflict')
            warnings.append({'type': 'teacher_class', 'message': msg})

        student_hit = self._find_overlap(self._oturum_student.get((ogrenci_id, session_date), []), start, end, exclude_id)
        if student_hit:
            raise OzelDersError(
                f'Öğrenci çakışması: {student_hit[1]}-{student_hit[2]} (oturum #{student_hit[0]})',
                'student_conflict',
            )

        if oda_id:
            room_hit = self._find_overlap(self._oturum_room.get((oda_id, session_date), []), start, end, exclude_id)
            if room_hit:
                raise OzelDersError(
                    f'Derslik çakışması: {room_hit[1]}-{room_hit[2]} (oturum #{room_hit[0]})',
                    'room_conflict',
                )

        # Sözleşme mesai / izin kontrolleri
        weekday = session_date.isoweekday()
        dow = weekday - 1
        gun_labels = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']
        day_label = gun_labels[dow]

        soz = next(
            (
                s for s in self._contracts_by_teacher.get(ogretmen_id, [])
                if s.baslangic_tarihi <= session_date <= s.bitis_tarihi
            ),
            None,
        )
        if soz:
            if soz.haftalik_izin_gunleri and weekday in soz.haftalik_izin_gunleri:
                warnings.append({
                    'type': 'weekly_off',
                    'message': f'{day_label} öğretmenin sözleşmede haftalık izin günü.',
                })
            elif soz._mesai_by_gun:
                row = soz._mesai_by_gun.get(weekday)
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

        # Öğretmen uygunluk kontrolü
        teacher_sets = self._avail_sets_by_teacher.get(ogretmen_id, [])
        if teacher_sets:
            try:
                from apps.academic.domain.teacher_availability import AvailabilityKind
                from apps.academic.domain.timeslot import SlotType

                temp_set = next(
                    (
                        s for s in teacher_sets
                        if s.kind == AvailabilityKind.TEMPORARY
                        and s.valid_from and s.valid_until
                        and s.valid_from <= session_date <= s.valid_until
                    ),
                    None,
                )
                chosen_set = temp_set or next(
                    (s for s in teacher_sets if s.kind == AvailabilityKind.DEFAULT),
                    None,
                )
                if chosen_set:
                    links = list(chosen_set.calendar_links.all())
                    birebir_links = [
                        ln.weekly_cycle_id
                        for ln in links
                        if getattr(ln.weekly_cycle, 'program_tipi', None) == 'BIREBIR'
                    ]
                    target_cycle_ids = birebir_links or [ln.weekly_cycle_id for ln in links]
                    if target_cycle_ids:
                        matching_slots: list[tuple[int, int]] = []
                        for cycle_id in target_cycle_ids:
                            for wd in self._wd_by_cycle_dow.get((cycle_id, dow), []):
                                if not wd.schedule_template_id:
                                    continue
                                for ts in wd.schedule_template.time_slots.all():
                                    if not ts.is_active or ts.slot_type != SlotType.LESSON:
                                        continue
                                    if start and end and not (ts.start_time < end and ts.end_time > start):
                                        continue
                                    matching_slots.append((wd.weekly_cycle_id, ts.id))
                        if matching_slots and not any(
                            (chosen_set.id, dow, pair[0], pair[1]) in self._open_cells
                            for pair in matching_slots
                        ):
                            warnings.append({
                                'type': 'unavailable',
                                'message': f'Öğretmen uygunlukta {day_label} bu saatte kapalı.',
                            })
            except ImportError:
                pass

        return warnings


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
