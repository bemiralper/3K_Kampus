"""
Günlük sınıf yoklama — sabah / öğle / akşam periyot tespiti ve roster.
"""
from __future__ import annotations

from datetime import date, time
from typing import Any, Optional

from django.db import transaction
from django.db.models import Count, F as models_F
from django.utils import timezone

import logging
logger = logging.getLogger('academic.class_period_attendance')

from apps.academic.domain.class_period_attendance import (
    ClassPeriodAttendanceRecord,
    ClassPeriodAttendanceSession,
    ClassPeriodCode,
)
from apps.academic.domain.lesson_attendance import (
    StudentAttendanceStatus,
    format_late_time,
    late_time_or_now,
    parse_late_time,
)
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.placement_queries import active_student_placements
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_day import WeeklyDay
from apps.academic.services.lesson_session_service import LessonSessionError, _active_year
from apps.sinif.domain.models import Sinif
from apps.term.domain.models import Term

NOON = time(12, 0)
# Kütüphane ders programındaki akşam oturumu 17:00'da başlar.
EVENING_START = time(17, 0)


def _resolve_version(
    term_id: int,
    version_id: Optional[int],
    classroom_id: Optional[int] = None,
) -> ScheduleVersion:
    """
    Sınıfın günlük yoklamasında kullanılacak programı bulur.

    Program belirtilmezse önce **sınıfın kendi programı** aranır: bir kurumda
    normal ve hafta sonu gibi birden fazla çalışma takvimi olabiliyor ve dönemin
    aktif programına bakmak, başka takvimdeki sınıflar için "bu gün ders yok"
    sonucu veriyordu. Sınıfa ait program yoksa dönemin aktif programına düşer.
    """
    qs = ScheduleVersion.objects.select_related('weekly_cycle', 'schedule_template', 'term')
    if version_id:
        version = qs.get(pk=version_id)
    else:
        version = None
        if classroom_id:
            version = (
                qs.filter(
                    term_id=term_id,
                    weekly_cycle__isnull=False,
                    grid_cells__sinif_id=classroom_id,
                    grid_cells__is_active=True,
                    grid_cells__status=CellStatus.FILLED,
                )
                .order_by('-is_active', '-id')
                .first()
            )
        if not version:
            active = ScheduleVersion.get_active_for_term(term_id=term_id)
            if not active:
                raise LessonSessionError('Bu dönem için program bulunamadı.', 'version_id')
            version = qs.get(pk=active.id)
    if version.term_id != term_id:
        raise LessonSessionError('Program seçili döneme ait değil.', 'version_id')
    return version


def _versions_for_classroom_on_date(
    term_id: int,
    version_id: Optional[int],
    classroom_id: Optional[int],
    session_date: date,
) -> list[ScheduleVersion]:
    """Sınıfın o gün dersi olan programları.

    Aynı sınıf birden fazla çalışma takviminde durabiliyor. Tek program
    (en yüksek id) seçilince diğer takvimin günü "ders yok" kalıyordu.
    """
    if version_id or not classroom_id:
        return [_resolve_version(term_id, version_id, classroom_id)]

    ids = list(
        ScheduleVersion.objects.filter(
            term_id=term_id,
            weekly_cycle__isnull=False,
            grid_cells__sinif_id=classroom_id,
            grid_cells__is_active=True,
            grid_cells__status=CellStatus.FILLED,
            grid_cells__ders__isnull=False,
            grid_cells__weekly_day__day_of_week=session_date.weekday(),
            grid_cells__weekly_day__is_active=True,
            grid_cells__weekly_day__weekly_cycle_id=models_F('weekly_cycle_id'),
        ).values_list('id', flat=True).distinct()
    )
    if not ids:
        return [_resolve_version(term_id, None, classroom_id)]
    return list(
        ScheduleVersion.objects.select_related('weekly_cycle', 'schedule_template', 'term')
        .filter(pk__in=ids)
        .order_by('-is_active', '-id')
    )


def _periods_on_version(
    version: ScheduleVersion,
    session_date: date,
    classroom_id: int,
) -> set[str]:
    day = WeeklyDay.objects.filter(
        weekly_cycle=version.weekly_cycle,
        day_of_week=session_date.weekday(),
        is_active=True,
    ).first()
    if not day:
        return set()
    lunch = lunch_split_time(version.schedule_template_id)
    cells = ProgramGridCell.objects.filter(
        schedule_version=version,
        weekly_day=day,
        is_active=True,
        status=CellStatus.FILLED,
        sinif_id=classroom_id,
        ders__isnull=False,
        timeslot__isnull=False,
    ).select_related('timeslot')
    present: set[str] = set()
    for cell in cells:
        st = getattr(cell.timeslot, 'start_time', None)
        if not st:
            continue
        present.add(classify_period(st, lunch_start=lunch))
    return present


def lunch_split_time(schedule_template_id: int | None) -> time | None:
    """Şablondaki ilk LUNCH_BREAK başlangıcı; yoksa None."""
    if not schedule_template_id:
        return None
    slot = (
        TimeSlot.objects.filter(
            schedule_template_id=schedule_template_id,
            slot_type=SlotType.LUNCH_BREAK,
            is_active=True,
        )
        .order_by('order', 'start_time')
        .first()
    )
    return slot.start_time if slot and slot.start_time else None


def classify_period(
    start: time,
    *,
    lunch_start: time | None,
    evening_start: time | None = None,
) -> str:
    """Ders başlangıcına göre sabah / öğle / akşam.

    Öğle, öğle arasından (yoksa 12:00) 17:00'a kadardır.
    17:00 ve sonrası akşam yoklamasıdır.
    """
    evening = evening_start or EVENING_START
    if start >= evening:
        return ClassPeriodCode.EVENING
    boundary = lunch_start or NOON
    if start < boundary:
        return ClassPeriodCode.MORNING
    return ClassPeriodCode.AFTERNOON


def _adopt_misclassified_evening_session(
    *,
    classroom_id: int,
    session_date: date,
    present: set[str],
) -> None:
    """Yalnızca 17:00 sonrası dersi olan günde eski öğleden sonra oturumunu akşama taşır.

    Öğle dersi de varsa oturum öğlede kalır; akşam ayrı açılır.
    """
    if ClassPeriodCode.EVENING not in present or ClassPeriodCode.AFTERNOON in present:
        return
    if ClassPeriodAttendanceSession.objects.filter(
        is_active=True,
        sinif_id=classroom_id,
        session_date=session_date,
        period=ClassPeriodCode.EVENING,
    ).exists():
        return
    stale = ClassPeriodAttendanceSession.objects.filter(
        is_active=True,
        sinif_id=classroom_id,
        session_date=session_date,
        period=ClassPeriodCode.AFTERNOON,
    ).first()
    if not stale:
        return
    stale.period = ClassPeriodCode.EVENING
    stale.save(update_fields=['period', 'updated_at'])
    from apps.academic.services.kutuphane_izin import _apply_to_record

    for rec in stale.records.all():
        _apply_to_record(
            rec,
            tarih=session_date,
            periyot=ClassPeriodCode.EVENING,
            ogrenci_id=rec.student_id,
        )


def periods_available_for_date(
    *,
    term_id: int,
    session_date: date,
    classroom_id: int,
    version_id: Optional[int] = None,
    allow_adopt: bool = False,
) -> list[dict[str, Any]]:
    """O gün sınıfta ders olan periyotları döner (oturum yoksa da planlanır)."""
    versions = _versions_for_classroom_on_date(
        term_id, version_id, classroom_id, session_date,
    )
    present: set[str] = set()
    for version in versions:
        present |= _periods_on_version(version, session_date, classroom_id)

    # Ders yoksa tabloya hiç bakma — boş liste + bilgilendirme UI tarafında
    if not present:
        return []

    if allow_adopt:
        _adopt_misclassified_evening_session(
            classroom_id=classroom_id,
            session_date=session_date,
            present=present,
        )

    existing = {
        s.period: s
        for s in ClassPeriodAttendanceSession.objects.filter(
            is_active=True,
            sinif_id=classroom_id,
            session_date=session_date,
            period__in=list(present),
        )
    }

    order = [ClassPeriodCode.MORNING, ClassPeriodCode.AFTERNOON, ClassPeriodCode.EVENING]
    rows = []
    for code in order:
        if code not in present:
            continue
        sess = existing.get(code)
        rows.append({
            'period': code,
            'period_label': dict(ClassPeriodCode.choices)[code],
            'session_id': sess.id if sess else None,
            'has_lessons': True,
        })
    return rows


@transaction.atomic
def ensure_period_session(
    *,
    term_id: int,
    session_date: date,
    classroom_id: int,
    period: str,
    version_id: Optional[int] = None,
    user=None,
) -> ClassPeriodAttendanceSession:
    if period not in ClassPeriodCode.values:
        raise LessonSessionError('Geçersiz periyot.', 'period')

    available = periods_available_for_date(
        term_id=term_id,
        session_date=session_date,
        classroom_id=classroom_id,
        version_id=version_id,
        allow_adopt=True,
    )
    if not any(r['period'] == period for r in available):
        raise LessonSessionError(
            'Bu gün/sınıf için seçilen periyotta ders yok.',
            'period',
        )

    try:
        term = Term.objects.select_related('egitim_yili').get(pk=term_id)
        sinif = Sinif.objects.get(pk=classroom_id)
    except (Term.DoesNotExist, Sinif.DoesNotExist) as exc:
        raise LessonSessionError('Dönem veya sınıf bulunamadı.') from exc
    year = term.egitim_yili or _active_year()

    versions = _versions_for_classroom_on_date(
        term_id, version_id, classroom_id, session_date,
    )
    version = versions[0]
    for candidate in versions:
        if period in _periods_on_version(candidate, session_date, classroom_id):
            version = candidate
            break
    session, _ = ClassPeriodAttendanceSession.objects.get_or_create(
        sinif=sinif,
        session_date=session_date,
        period=period,
        is_active=True,
        defaults={
            'egitim_yili': year,
            'term': term,
            'schedule_version': version,
            'created_by': user if getattr(user, 'is_authenticated', False) else None,
        },
    )
    return session


def _first_lesson_start_for_session(session: ClassPeriodAttendanceSession) -> str | None:
    if not session.schedule_version_id or not session.sinif_id:
        return None
    version = ScheduleVersion.objects.select_related('weekly_cycle', 'schedule_template').filter(
        pk=session.schedule_version_id,
    ).first()
    if not version or not version.weekly_cycle_id:
        return None
    day = WeeklyDay.objects.filter(
        weekly_cycle=version.weekly_cycle,
        day_of_week=session.session_date.weekday(),
        is_active=True,
    ).first()
    if not day:
        return None
    lunch = lunch_split_time(version.schedule_template_id)
    starts = [
        st for st in ProgramGridCell.objects.filter(
            schedule_version=version,
            weekly_day=day,
            is_active=True,
            status=CellStatus.FILLED,
            sinif_id=session.sinif_id,
            ders__isnull=False,
            timeslot__isnull=False,
        ).values_list('timeslot__start_time', flat=True)
        if st and classify_period(st, lunch_start=lunch) == session.period
    ]
    if not starts:
        return None
    return min(starts).strftime('%H:%M')


def serialize_period_session(session: ClassPeriodAttendanceSession) -> dict[str, Any]:
    taken = ClassPeriodAttendanceRecord.objects.filter(session=session).exists()
    return {
        'id': session.id,
        'term_id': session.term_id,
        'sinif_id': session.sinif_id,
        'sinif_name': getattr(session.sinif, 'ad', '') if session.sinif_id else '',
        'session_date': session.session_date.isoformat(),
        'period': session.period,
        'period_label': session.period_label,
        'schedule_version_id': session.schedule_version_id,
        'taken': taken,
        'first_lesson_start': _first_lesson_start_for_session(session),
    }


def get_or_build_period_roster(session: ClassPeriodAttendanceSession) -> list[dict[str, Any]]:
    existing = {
        r.student_id: r
        for r in ClassPeriodAttendanceRecord.objects.filter(session=session).select_related('student')
    }
    placements = active_student_placements(
        classroom_id=session.sinif_id,
        term_id=session.term_id,
        on_date=session.session_date,
    ).select_related('student').order_by('student__ad', 'student__soyad')

    from apps.academic.services.kutuphane_izin import (
        bulk_library_izins_for_academic,
        virtual_izin_status,
    )

    students = []
    for p in placements:
        st = p.student
        if not st or not st.aktif_mi:
            continue
        students.append(st)
    student_ids = [st.id for st in students]
    extras = _period_roster_extras(
        student_ids,
        on_date=session.session_date,
        exclude_sinif_id=session.sinif_id,
    )
    izins_by_student = bulk_library_izins_for_academic(
        student_ids,
        session.session_date,
        session.period,
    )

    rows: list[dict[str, Any]] = []
    for st in students:
        rec = existing.get(st.id)
        izin_fields = virtual_izin_status(
            ogrenci_id=st.id,
            tarih=session.session_date,
            periyot_kodu=session.period,
            rec=rec,
            prefetched_izin=izins_by_student.get(st.id),
        )
        extra = extras.get(st.id) or {}
        rows.append({
            'student_id': st.id,
            'student_name': f'{st.ad} {st.soyad}'.strip(),
            'status': izin_fields['status'],
            'status_display': izin_fields['status_display'],
            'note': rec.note if rec else izin_fields['note'],
            'late_time': format_late_time(rec.late_time) if rec else None,
            'exit_time': format_late_time(rec.exit_time) if rec else None,
            'record_id': rec.id if rec else None,
            'izinli_mi': izin_fields['izinli_mi'],
            'izin_sebep': izin_fields['izin_sebep'],
            'profil_foto': extra.get('profil_foto'),
            'veli_ad': extra.get('veli_ad') or '',
            'veli_telefon': extra.get('veli_telefon') or '',
            'canli_ders': extra.get('canli_ders'),
        })
    return rows


def _period_roster_extras(ogrenci_ids: list[int], on_date, exclude_sinif_id=None) -> dict[int, dict[str, Any]]:
    from apps.kutuphane.application.live_lesson import live_lessons_for_students
    from apps.ogrenci.application.veli_contact import default_veli_contacts_map
    from apps.ogrenci.domain.models import Ogrenci

    extras: dict[int, dict[str, Any]] = {}
    if not ogrenci_ids:
        return extras
    fotolar = {}
    for o in Ogrenci.objects.filter(id__in=ogrenci_ids).values('id', 'profil_foto'):
        raw = (o.get('profil_foto') or '').strip()
        fotolar[o['id']] = f'/media/{raw}' if raw else None
    contacts = default_veli_contacts_map(ogrenci_ids, create_if_missing=False)
    live = live_lessons_for_students(
        ogrenci_ids,
        on_date=on_date,
        exclude_sinif_ids=[exclude_sinif_id] if exclude_sinif_id else None,
    )
    for oid in ogrenci_ids:
        contact = contacts.get(oid) or {}
        extras[oid] = {
            'profil_foto': fotolar.get(oid),
            'veli_ad': contact.get('ad') or '',
            'veli_telefon': contact.get('telefon') or '',
            'canli_ders': live.get(oid),
        }
    return extras


_EXIT_STATUSES = {StudentAttendanceStatus.PRESENT, StudentAttendanceStatus.LATE}


def _parse_exit_time(value: Any, late_time):
    if value in (None, ''):
        return None
    parsed = parse_late_time(value)
    if parsed is None:
        raise LessonSessionError('Çıkış saatini SS:DD biçiminde girin.', 'exit_time')
    if late_time and parsed < late_time:
        raise LessonSessionError('Çıkış saati geliş saatinden önce olamaz.', 'exit_time')
    return parsed.replace(second=0, microsecond=0)


@transaction.atomic
def save_period_attendance(
    *,
    session_id: int,
    records: list[dict[str, Any]],
    user=None,
) -> list[dict[str, Any]]:
    try:
        session = ClassPeriodAttendanceSession.objects.select_for_update(of=('self',)).select_related('sinif').get(
            pk=session_id, is_active=True,
        )
    except ClassPeriodAttendanceSession.DoesNotExist as exc:
        raise LessonSessionError('Günlük yoklama oturumu bulunamadı.') from exc

    if session.session_date > timezone.localdate():
        raise LessonSessionError('Gelecek tarihli güne yoklama girilemez.', 'session_date')

    allowed_students = set(
        active_student_placements(
            classroom_id=session.sinif_id,
            term_id=session.term_id,
            on_date=session.session_date,
        ).values_list('student_id', flat=True)
    )
    for item in records:
        if not isinstance(item, dict):
            raise LessonSessionError('Geçersiz yoklama satırı.', 'records')
        raw_sid = item.get('student_id')
        status = item.get('status') or StudentAttendanceStatus.PRESENT
        if status not in StudentAttendanceStatus.values:
            raise LessonSessionError(f'Geçersiz yoklama durumu: {status}', 'status')
        if not raw_sid:
            continue
        if isinstance(raw_sid, bool):
            raise LessonSessionError('Geçersiz öğrenci kimliği.', 'student_id')
        try:
            sid = int(raw_sid)
        except (TypeError, ValueError) as exc:
            raise LessonSessionError('Geçersiz öğrenci kimliği.', 'student_id') from exc
        if sid not in allowed_students:
            raise LessonSessionError('Öğrenci bu sınıfın yoklama listesinde değil.', 'student_id')
        raw_late = item.get('late_time')
        late_time = None
        if status == StudentAttendanceStatus.LATE:
            if raw_late in (None, ''):
                late_time = late_time_or_now(None)
            else:
                late_time = parse_late_time(raw_late)
                if late_time is None:
                    raise LessonSessionError('Geç kalma saati geçersiz.', 'late_time')
        raw_note = item.get('note')
        note_text = '' if raw_note is None else str(raw_note)
        if len(note_text) > 255:
            raise LessonSessionError('Not en fazla 255 karakter olabilir.', 'note')
        from apps.academic.services.kutuphane_izin import apply_izin_badge_on_save

        defaults = apply_izin_badge_on_save(
            student_id=sid,
            session_date=session.session_date,
            periyot_kodu=session.period,
            status=status,
            defaults={
                'status': status,
                'note': note_text,
                'late_time': late_time,
                'marked_by': user if getattr(user, 'is_authenticated', False) else None,
            },
        )
        # Alanı göndermeyen eski istemciler kayıtlı çıkış saatini silmesin.
        if status not in _EXIT_STATUSES:
            defaults['exit_time'] = None
        elif 'exit_time' in item:
            defaults['exit_time'] = _parse_exit_time(item.get('exit_time'), late_time)
        ClassPeriodAttendanceRecord.objects.update_or_create(
            session=session,
            student_id=sid,
            defaults=defaults,
        )
    from apps.coaching.services.attendance_followup import schedule_period_followup

    schedule_period_followup(session.id)
    return get_or_build_period_roster(session)


def list_period_sessions_for_date(
    *,
    term_id: int,
    session_date: date,
    classroom_id: int,
    version_id: Optional[int] = None,
    user=None,
    ensure: bool = True,
) -> dict[str, Any]:
    """Mevcut/üretilmiş periyot oturumlarını listeler."""
    available = periods_available_for_date(
        term_id=term_id,
        session_date=session_date,
        classroom_id=classroom_id,
        version_id=version_id,
        allow_adopt=ensure,
    )
    sessions = []
    for row in available:
        if ensure:
            sess = ensure_period_session(
                term_id=term_id,
                session_date=session_date,
                classroom_id=classroom_id,
                period=row['period'],
                version_id=version_id,
                user=user,
            )
            sessions.append(serialize_period_session(sess))
        else:
            sessions.append({
                **row,
                'id': row.get('session_id'),
            })
    info = ''
    if not available:
        info = (
            'Bu sınıfın seçilen günde programda dersi yok. '
            'Günlük yoklama yalnızca sabah, öğle veya akşam dersi olan günlerde açılır.'
        )
    return {
        'date': session_date.isoformat(),
        'classroom_id': classroom_id,
        'periods': available,
        'sessions': sessions,
        'info': info,
        'yoklama_kapali': not available,
    }


def _coach_list_year(egitim_yili_id: int | None):
    """Eğitim tanımlarıyla aynı yıl: istekteki seçili yıl, yoksa işaretli aktif yıl."""
    from apps.academic.services.active_academic_year import get_active_academic_year
    from apps.egitim_yili.domain.models import EgitimYili

    if egitim_yili_id:
        year = EgitimYili.objects.filter(pk=egitim_yili_id).first()
        if year is not None:
            return year
    return get_active_academic_year()


def _bulk_periods_by_classroom(
    *,
    classroom_ids: list[int],
    term_ids: set[int],
    session_date: date,
) -> dict[tuple[int, int], set[str]]:
    """Tüm sınıflar için o günkü ders periyotlarını tek toplu sorguda çözer (N+1 yok)."""
    if not classroom_ids or not term_ids:
        return {}
    cells = ProgramGridCell.objects.filter(
        schedule_version__term_id__in=term_ids,
        schedule_version__weekly_cycle__isnull=False,
        weekly_day__day_of_week=session_date.weekday(),
        weekly_day__is_active=True,
        weekly_day__weekly_cycle_id=models_F('schedule_version__weekly_cycle_id'),
        is_active=True,
        status=CellStatus.FILLED,
        sinif_id__in=classroom_ids,
        ders__isnull=False,
        timeslot__isnull=False,
    ).values_list(
        'sinif_id',
        'schedule_version__term_id',
        'schedule_version__schedule_template_id',
        'timeslot__start_time',
    )
    rows = list(cells)
    if not rows:
        return {}
    template_ids = {tpl_id for _, _, tpl_id, _ in rows if tpl_id}
    lunch_map: dict[int, time] = {}
    if template_ids:
        for tpl_id, start_time in TimeSlot.objects.filter(
            schedule_template_id__in=template_ids,
            slot_type=SlotType.LUNCH_BREAK,
            is_active=True,
        ).order_by('order', 'start_time').values_list('schedule_template_id', 'start_time'):
            if tpl_id not in lunch_map and start_time:
                lunch_map[tpl_id] = start_time
    result: dict[tuple[int, int], set[str]] = {}
    for sinif_id, term_id, tpl_id, start_time in rows:
        if not start_time:
            continue
        key = (sinif_id, term_id)
        result.setdefault(key, set()).add(
            classify_period(start_time, lunch_start=lunch_map.get(tpl_id)),
        )
    return result


def build_coach_period_attendance_context(
    *,
    user,
    kurum_id: int,
    sube_id: int,
    session_date: date | None = None,
    egitim_yili_id: int | None = None,
) -> dict[str, Any]:
    """Koç portalı: şubenin seçili eğitim yılındaki sınıfları + günün yoklama durumu.

    Liste, Eğitim Tanımları → Sınıflar ile aynı yıl ve şubedeki aktif sınıflardır.
    Yıl başlığı yoksa işaretli aktif yıla düşer. Koçun kendi öğrencisiyle sınırlı
    değildir; kurumdaki her koç aynı şubenin bütün sınıflarını görür.
    """
    from apps.sinif.domain.models import Sinif
    from apps.term.domain.models import Term

    del user
    year = _coach_list_year(egitim_yili_id)
    terms = list(Term.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili=year,
    ).order_by('order_no', 'start_date'))
    term_ids = [t.id for t in terms]
    active_term = next((t for t in terms if t.is_active), terms[0] if terms else None)

    placement_qs = active_student_placements(academic_year=year)
    if term_ids:
        placement_qs = placement_qs.filter(term_id__in=term_ids)
    counts = dict(
        placement_qs.values('classroom_id').annotate(
            n=Count('student_id', distinct=True),
        ).values_list('classroom_id', 'n')
    )
    placement_terms: dict[int, int] = {}
    for classroom_id, term_id in placement_qs.values_list('classroom_id', 'term_id').distinct():
        current = placement_terms.get(classroom_id)
        if current is None or (active_term and term_id == active_term.id):
            placement_terms[classroom_id] = term_id
    term_names = {t.id: t.name for t in terms}

    classroom_qs = Sinif.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili=year,
        aktif_mi=True,
    ).select_related('term', 'sinif_seviyesi')

    day = session_date or timezone.localdate()
    classrooms = list(classroom_qs.order_by('sinif_seviyesi__ad', 'ad'))
    classroom_ids = [s.id for s in classrooms]
    session_rows = list(
        ClassPeriodAttendanceSession.objects.filter(
            is_active=True,
            session_date=day,
            sinif_id__in=classroom_ids,
        ).values_list('id', 'sinif_id', 'period')
    )
    session_by_key = {(sinif_id, period): sid for sid, sinif_id, period in session_rows}
    session_ids = [sid for sid, _, _ in session_rows]

    taken_keys: set[tuple[int, str]] = set()
    eligible_by_session: dict[int, list[tuple[int, str]]] = {}
    if session_ids:
        for sid, sinif_id, period, student_id, status in (
            ClassPeriodAttendanceRecord.objects.filter(
                session_id__in=session_ids,
            ).values_list('session_id', 'session__sinif_id', 'session__period', 'student_id', 'status')
        ):
            taken_keys.add((sinif_id, period))
            if status == StudentAttendanceStatus.ABSENT:
                eligible_by_session.setdefault(sid, []).append((student_id, 'sinif.yoklama.gelmedi'))
            elif status == StudentAttendanceStatus.LATE:
                eligible_by_session.setdefault(sid, []).append((student_id, 'sinif.yoklama.gec'))

    sent_pairs: set[tuple[int, int, str]] = set()
    planned_time_map: dict[int, str] = {}
    if session_ids:
        from apps.academic.domain.class_period_attendance import (
            ClassAttendanceNotificationLog,
            ClassAttendanceNotifySource,
            PeriodAttendanceNotificationPlan,
        )
        sent_pairs = set(
            ClassAttendanceNotificationLog.objects.filter(
                source_type=ClassAttendanceNotifySource.PERIOD,
                source_id__in=session_ids,
            )
            .exclude(message__status__in=('FAILED', 'CANCELLED'))
            .values_list('source_id', 'ogrenci_id', 'event_key')
        )
        for sid, sched in (
            PeriodAttendanceNotificationPlan.objects.filter(
                session_id__in=session_ids,
                finished_at__isnull=True,
            ).values_list('session_id', 'scheduled_for')
        ):
            if sched:
                planned_time_map[sid] = timezone.localtime(sched).strftime('%H:%M')

    resolved_terms = {
        s.id: (s.term_id or placement_terms.get(s.id) or (active_term.id if active_term else None))
        for s in classrooms
    }
    term_id_set = {tid for tid in resolved_terms.values() if tid}
    bulk_periods = _bulk_periods_by_classroom(
        classroom_ids=classroom_ids,
        term_ids=term_id_set,
        session_date=day,
    )
    period_order = [ClassPeriodCode.MORNING, ClassPeriodCode.AFTERNOON, ClassPeriodCode.EVENING]
    period_labels = dict(ClassPeriodCode.choices)

    last_attendance_date = (
        ClassPeriodAttendanceSession.objects.filter(
            is_active=True,
            sinif_id__in=classroom_ids,
            session_date__lt=day,
            records__isnull=False,
        )
        .order_by('-session_date')
        .values_list('session_date', flat=True)
        .first()
        if classroom_ids
        else None
    )

    classroom_rows = []
    for s in classrooms:
        term_id = resolved_terms[s.id]
        present = bulk_periods.get((s.id, term_id), set()) if term_id else set()
        periods = []
        cls_eligible = 0
        cls_sent = 0
        cls_pending = 0
        cls_scheduled: str | None = None
        for code in period_order:
            if code not in present:
                continue
            sid = session_by_key.get((s.id, code))
            ev_list = eligible_by_session.get(sid, []) if sid else []
            p_eligible = len(ev_list)
            p_sent = sum(1 for student_id, ev_key in ev_list if (sid, student_id, ev_key) in sent_pairs) if sid else 0
            p_pending = max(0, p_eligible - p_sent)
            p_scheduled = planned_time_map.get(sid) if sid else None
            cls_eligible += p_eligible
            cls_sent += p_sent
            cls_pending += p_pending
            if p_scheduled and (cls_scheduled is None or p_scheduled < cls_scheduled):
                cls_scheduled = p_scheduled
            periods.append({
                'period': code,
                'period_label': period_labels[code],
                'has_lessons': True,
                'taken': (s.id, code) in taken_keys,
                'notify_eligible': p_eligible,
                'notify_sent': p_sent,
                'notify_pending': p_pending,
                'notify_scheduled_time': p_scheduled,
            })
        if not periods:
            state = 'no_lesson'
        elif all(item['taken'] for item in periods):
            state = 'done'
        elif any(item['taken'] for item in periods):
            state = 'partial'
        else:
            state = 'pending'
        classroom_rows.append({
            'id': s.id,
            'ad': s.ad,
            'kod': s.kod or '',
            'ogrenci_sayisi': counts.get(s.id, 0),
            'term_id': term_id,
            'term_name': (
                s.term.name if s.term_id and s.term
                else term_names.get(term_id, active_term.name if active_term else '')
            ),
            'seviye': s.sinif_seviyesi.ad if s.sinif_seviyesi_id else '',
            'attendance_state': state,
            'notify_summary': {
                'eligible': cls_eligible,
                'sent': cls_sent,
                'pending': cls_pending,
                'scheduled_time': cls_scheduled,
            },
            'periods': periods,
        })

    term_rows = [{
        'id': t.id,
        'name': t.name,
        'code': t.code,
        'is_active': t.is_active,
        'order_no': t.order_no,
    } for t in terms]
    return {
        'active_year': {
            'id': year.id,
            'yil_str': str(year),
        },
        'terms': term_rows,
        'active_term_id': active_term.id if active_term else None,
        'date': day.isoformat(),
        'last_attendance_date': last_attendance_date.isoformat() if last_attendance_date else None,
        'classrooms': classroom_rows,
    }


def build_coach_period_day_roster(
    *,
    user,
    kurum_id: int,
    sube_id: int,
    session_date: date | None = None,
    egitim_yili_id: int | None = None,
) -> dict[str, Any]:
    """Seçilen günde, seçili şubedeki sınıf ve kütüphane yoklama durumları."""
    from apps.kutuphane.domain.models import AttendanceRecord as LibraryAttendanceRecord
    from apps.ogrenci.domain.models import Ogrenci
    from apps.sinif.domain.models import Sinif

    del user
    year = _coach_list_year(egitim_yili_id)
    classroom_ids = list(Sinif.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili=year,
        aktif_mi=True,
    ).values_list('id', flat=True))

    day = session_date or timezone.localdate()
    records = ClassPeriodAttendanceRecord.objects.filter(
        session__is_active=True,
        session__session_date=day,
        session__sinif_id__in=classroom_ids,
    ).select_related('student', 'session', 'session__sinif')
    status_counts = {
        StudentAttendanceStatus.PRESENT: 0,
        StudentAttendanceStatus.LATE: 0,
        StudentAttendanceStatus.ABSENT: 0,
        StudentAttendanceStatus.EXCUSED: 0,
        'NOT_AT_DESK': 0,
    }
    rows: list[dict[str, Any]] = []
    classrooms: dict[int, str] = {}
    for rec in records.order_by(
        'session__sinif__ad', 'session__period', 'student__ad', 'student__soyad',
    ):
        status = rec.status
        if status in status_counts:
            status_counts[status] += 1
        sinif = rec.session.sinif
        classrooms[sinif.id] = sinif.ad
        student = rec.student
        rows.append({
            'record_id': rec.id,
            'source': 'CLASS',
            'source_label': 'Sınıf',
            'group_key': f'class:{rec.session.sinif_id}',
            'library_id': None,
            'student_id': rec.student_id,
            'student_name': f'{student.ad} {student.soyad}'.strip() if student else '',
            'classroom_id': rec.session.sinif_id,
            'classroom_ad': sinif.ad if sinif else '',
            'period': rec.session.period,
            'period_label': rec.session.period_label,
            'status': status,
            'status_display': rec.get_status_display(),
            'late_time': format_late_time(rec.late_time),
            'exit_time': format_late_time(rec.exit_time),
            'note': rec.note or '',
            'izinli_mi': rec.izinli_mi,
        })

    # Kütüphane yoklamaları (tek toplu sorgu + öğrenci adları bulk)
    lib_records = list(
        LibraryAttendanceRecord.objects.select_related(
            'attendance_session', 'attendance_session__library',
        ).filter(
            attendance_session__tarih=day,
            attendance_session__library__kurum_id=kurum_id,
            attendance_session__library__sube_id=sube_id,
            attendance_session__library__is_deleted=False,
        )
    )
    libraries: dict[str, str] = {}
    if lib_records:
        lib_student_ids = {r.ogrenci_id for r in lib_records if r.ogrenci_id}
        name_map = {
            o['id']: f"{(o['ad'] or '').strip()} {(o['soyad'] or '').strip()}".strip()
            for o in Ogrenci.objects.filter(id__in=lib_student_ids).values('id', 'ad', 'soyad')
        }
        lib_period_labels = {
            'MORNING': 'Sabah', 'AFTERNOON': 'Öğle', 'EVENING': 'Akşam', 'CUSTOM': 'Özel',
        }
        lib_status_labels = {
            'PRESENT': 'Var',
            'LATE': 'Geç',
            'ABSENT': 'Yok',
            'EXCUSED': 'İzinli',
            'NOT_AT_DESK': 'Masada Değil',
        }
        for rec in lib_records:
            sess = rec.attendance_session
            lib = sess.library
            lib_id = str(lib.id)
            libraries[lib_id] = lib.ad
            status = rec.durum
            if status in status_counts:
                status_counts[status] += 1
            rows.append({
                'record_id': f'lib:{rec.id}',
                'source': 'LIBRARY',
                'source_label': 'Kütüphane',
                'group_key': f'library:{lib_id}',
                'library_id': lib_id,
                'student_id': rec.ogrenci_id,
                'student_name': name_map.get(rec.ogrenci_id, f'Öğrenci #{rec.ogrenci_id}'),
                'classroom_id': 0,
                'classroom_ad': lib.ad,
                'period': sess.periyot_kodu or 'CUSTOM',
                'period_label': lib_period_labels.get(sess.periyot_kodu, sess.periyot_kodu or ''),
                'status': status,
                'status_display': lib_status_labels.get(status, status),
                'late_time': format_late_time(rec.giris_saati),
                'exit_time': format_late_time(rec.cikis_saati),
                'note': rec.notlar or '',
                'izinli_mi': bool(rec.izinli_mi),
            })

    period_rank = {
        ClassPeriodCode.MORNING: 0,
        ClassPeriodCode.AFTERNOON: 1,
        ClassPeriodCode.EVENING: 2,
    }
    rows.sort(
        key=lambda r: (
            0 if r['source'] == 'CLASS' else 1,
            r['classroom_ad'].lower(),
            r['student_name'].lower(),
            period_rank.get(r['period'], 9),
        )
    )

    return {
        'date': day.isoformat(),
        'rows': rows,
        'counts': {
            'present': status_counts[StudentAttendanceStatus.PRESENT],
            'late': status_counts[StudentAttendanceStatus.LATE],
            'absent': status_counts[StudentAttendanceStatus.ABSENT],
            'excused': status_counts[StudentAttendanceStatus.EXCUSED],
            'not_at_desk': status_counts['NOT_AT_DESK'],
            'total': len(rows),
        },
        'classrooms': [
            {'id': cid, 'ad': ad}
            for cid, ad in sorted(classrooms.items(), key=lambda item: item[1])
        ],
        'libraries': [
            {'id': lid, 'ad': ad}
            for lid, ad in sorted(libraries.items(), key=lambda item: item[1])
        ],
    }


def export_coach_period_day_roster(
    *,
    user,
    kurum_id: int,
    sube_id: int,
    session_date: date | None = None,
    egitim_yili_id: int | None = None,
    fmt: str = 'xlsx',
    statuses: list[str] | None = None,
    classroom_ids: list[int] | None = None,
    library_ids: list[str] | None = None,
    period: str | None = None,
    source: str | None = None,
):
    """Kurumsal Excel/CSV — günlük durum listesi (sınıf + kütüphane)."""
    from apps.kurum.domain.models import Kurum
    from apps.sube.domain.models import Sube
    from shared.export import CsvExportService, ExcelExportService
    from shared.export.style_manager import ExportColumn, ExportStat, ReportMeta

    data = build_coach_period_day_roster(
        user=user,
        kurum_id=kurum_id,
        sube_id=sube_id,
        session_date=session_date,
        egitim_yili_id=egitim_yili_id,
    )
    wanted_status = {s.upper() for s in (statuses or []) if s}
    wanted_classes = {int(i) for i in (classroom_ids or []) if i}
    wanted_libraries = {str(i) for i in (library_ids or []) if i}
    wanted_period = (period or '').upper()
    wanted_source = (source or '').upper()
    rows = []
    for row in data['rows']:
        if wanted_source in {'CLASS', 'LIBRARY'} and row['source'] != wanted_source:
            continue
        if wanted_status and row['status'] not in wanted_status:
            continue
        if wanted_classes and (row['source'] != 'CLASS' or row['classroom_id'] not in wanted_classes):
            continue
        if wanted_libraries and (row['source'] != 'LIBRARY' or row['library_id'] not in wanted_libraries):
            continue
        if wanted_period in {
            ClassPeriodCode.MORNING,
            ClassPeriodCode.AFTERNOON,
            ClassPeriodCode.EVENING,
        } and row['period'] != wanted_period:
            continue
        rows.append(row)

    day = data['date']
    status_labels = {
        StudentAttendanceStatus.PRESENT: 'Var',
        StudentAttendanceStatus.LATE: 'Geç',
        StudentAttendanceStatus.ABSENT: 'Yok',
        StudentAttendanceStatus.EXCUSED: 'İzinli',
        'NOT_AT_DESK': 'Masada Değil',
    }
    counts = {key: 0 for key in status_labels}
    for row in rows:
        if row['status'] in counts:
            counts[row['status']] += 1

    kurum = Kurum.objects.filter(id=kurum_id).first()
    sube = Sube.objects.filter(id=sube_id).first()
    selected_year = _coach_list_year(egitim_yili_id)
    title_prefix = (
        'SINIF YOKLAMASI' if wanted_source == 'CLASS'
        else 'KÜTÜPHANE YOKLAMASI' if wanted_source == 'LIBRARY'
        else 'GÜNLÜK YOKLAMA'
    )
    meta = ReportMeta(
        report_title=f'{title_prefix} — {day}',
        kurum_ad=getattr(kurum, 'ad', '') or '',
        sube_ad=getattr(sube, 'ad', '') or '',
        egitim_yili=str(selected_year) if selected_year else '',
        generated_by=(
            getattr(user, 'get_full_name', lambda: '')() or getattr(user, 'username', '') or ''
        ),
    )
    columns = [
        ExportColumn(key='source_label', label='Kaynak', width=13),
        ExportColumn(key='classroom_ad', label='Sınıf / Salon', width=22),
        ExportColumn(key='period_label', label='Periyot', width=14),
        ExportColumn(key='student_name', label='Öğrenci', width=28),
        ExportColumn(key='status_display', label='Durum', width=14),
        ExportColumn(key='late_time', label='Saat', width=10),
        ExportColumn(key='exit_time', label='Çıkış', width=10),
        ExportColumn(key='note', label='Not', width=32, wrap=True),
    ]
    stats = [
        ExportStat(label='Toplam', value=len(rows), type='integer'),
        ExportStat(label='Var', value=counts[StudentAttendanceStatus.PRESENT], type='integer'),
        ExportStat(label='Geç', value=counts[StudentAttendanceStatus.LATE], type='integer'),
        ExportStat(label='Yok', value=counts[StudentAttendanceStatus.ABSENT], type='integer'),
        ExportStat(label='İzinli', value=counts[StudentAttendanceStatus.EXCUSED], type='integer'),
    ]
    if counts['NOT_AT_DESK']:
        stats.append(ExportStat(label='Masada Değil', value=counts['NOT_AT_DESK'], type='integer'))
    filename = f'gunluk_yoklama_{day.replace("-", "")}'
    if fmt == 'csv':
        return CsvExportService.export(rows, columns, meta=meta, filename=filename)
    return ExcelExportService.export(
        rows,
        columns,
        meta=meta,
        stats=stats,
        orientation='landscape',
        sheet_name='Yoklama',
        filename=filename,
    )
