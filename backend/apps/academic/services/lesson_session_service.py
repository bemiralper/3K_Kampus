"""
Ders oturumu operasyon servisi — materialize, lifecycle, yoklama, ücret özeti.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Optional

from django.db import transaction
from django.db.models import Q, QuerySet
from django.utils import timezone

from apps.academic.domain.lesson_attendance import (
    LessonAttendanceRecord,
    StudentAttendanceStatus,
    format_late_time,
    late_time_or_now,
)
from apps.academic.domain.lesson_session import (
    LessonSession,
    SessionKind,
    SessionStatus,
    TeacherAttendanceStatus,
)
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_change_log import (
    ScheduleChangeAction,
    ScheduleChangeLog,
)
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.placement_queries import active_student_placements
from apps.academic.domain.weekly_day import WeeklyDay
from apps.egitim_yili.domain.models import EgitimYili
from apps.personel.domain.models import Personel
from apps.sinif.domain.models import Sinif
from apps.term.domain.models import Term


class LessonSessionError(Exception):
    def __init__(self, message: str, field: Optional[str] = None):
        self.message = message
        self.field = field
        super().__init__(message)


def _active_year() -> EgitimYili:
    year = EgitimYili.objects.filter(aktif_mi=True).first()
    if not year:
        raise LessonSessionError('Aktif eğitim yılı bulunamadı.')
    return year


def log_schedule_change(
    *,
    action: str,
    summary: str,
    detail: Optional[dict] = None,
    term: Optional[Term] = None,
    schedule_version: Optional[ScheduleVersion] = None,
    lesson_session: Optional[LessonSession] = None,
    user=None,
) -> ScheduleChangeLog:
    year = _active_year()
    return ScheduleChangeLog.objects.create(
        egitim_yili=year,
        term=term or (schedule_version.term if schedule_version else None),
        schedule_version=schedule_version,
        lesson_session=lesson_session,
        action=action,
        summary=summary[:500],
        detail=detail or {},
        created_by=user if getattr(user, 'is_authenticated', False) else None,
    )


def _check_teacher_slot_conflict(
    *,
    ogretmen_id: int,
    session_date: date,
    start_time: time,
    end_time: time,
    exclude_id: Optional[int] = None,
) -> None:
    qs = LessonSession.objects.filter(
        is_active=True,
        ogretmen_id=ogretmen_id,
        session_date=session_date,
        status__in=[
            SessionStatus.SCHEDULED,
            SessionStatus.IN_PROGRESS,
            SessionStatus.COMPLETED,
        ],
    ).filter(
        Q(start_time__lt=end_time) & Q(end_time__gt=start_time)
    )
    if exclude_id:
        qs = qs.exclude(pk=exclude_id)
    # Also check substitute teaching that slot
    sub_qs = LessonSession.objects.filter(
        is_active=True,
        substitute_ogretmen_id=ogretmen_id,
        teacher_attendance=TeacherAttendanceStatus.SUBSTITUTE,
        session_date=session_date,
        status__in=[
            SessionStatus.SCHEDULED,
            SessionStatus.IN_PROGRESS,
            SessionStatus.COMPLETED,
        ],
    ).filter(Q(start_time__lt=end_time) & Q(end_time__gt=start_time))
    if exclude_id:
        sub_qs = sub_qs.exclude(pk=exclude_id)
    hit = qs.select_related('sinif', 'ders').first() or sub_qs.select_related('sinif', 'ders').first()
    if hit:
        sinif_ad = hit.sinif.ad if hit.sinif_id else 'özel'
        raise LessonSessionError(
            f'Öğretmen aynı saatte başka derste ({sinif_ad} · {hit.ders.ad}).',
            'ogretmen_id',
        )


def _serialize_makeup_info(session: LessonSession) -> Optional[dict[str, Any]]:
    if session.session_kind == SessionKind.MAKEUP:
        return None
    if hasattr(session, '_active_makeups'):
        makeups = list(session._active_makeups)
    elif session.teacher_attendance == TeacherAttendanceStatus.ABSENT or session.status == SessionStatus.POSTPONED:
        makeups = list(
            session.makeup_sessions.filter(
                is_active=True,
                session_kind=SessionKind.MAKEUP,
            )
            .exclude(status=SessionStatus.CANCELLED)
            .order_by('session_date', 'start_time', 'id')
        )
    else:
        return None
    if not makeups:
        return None
    done_any = any(
        m.teacher_attendance in (TeacherAttendanceStatus.PRESENT, TeacherAttendanceStatus.SUBSTITUTE)
        or m.status == SessionStatus.COMPLETED
        for m in makeups
    )
    missed_all = all(m.teacher_attendance == TeacherAttendanceStatus.ABSENT for m in makeups)
    if done_any:
        agg_status = 'done'
    elif missed_all:
        agg_status = 'missed'
    else:
        agg_status = 'planned'
    return {
        'status': agg_status,
        'count': len(makeups),
        'sessions': [
            {
                'id': m.id,
                'session_date': m.session_date.isoformat(),
                'start_time': m.start_time.strftime('%H:%M') if m.start_time else None,
                'end_time': m.end_time.strftime('%H:%M') if m.end_time else None,
                'teacher_attendance': m.teacher_attendance,
                'status': m.status,
            }
            for m in makeups
        ],
    }


def serialize_session(session: LessonSession) -> dict[str, Any]:
    teacher = session.effective_teacher
    replaces_info = None
    if session.replaces_session_id:
        rep = session.replaces_session
        replaces_info = {
            'id': rep.id,
            'session_date': rep.session_date.isoformat(),
            'start_time': rep.start_time.strftime('%H:%M') if rep.start_time else None,
            'end_time': rep.end_time.strftime('%H:%M') if rep.end_time else None,
        }
    return {
        'id': session.id,
        'session_date': session.session_date.isoformat(),
        'start_time': session.start_time.strftime('%H:%M') if session.start_time else None,
        'end_time': session.end_time.strftime('%H:%M') if session.end_time else None,
        'duration_minutes': session.resolved_duration_minutes(),
        'session_kind': session.session_kind,
        'session_kind_display': session.get_session_kind_display(),
        'status': session.status,
        'status_display': session.get_status_display(),
        'teacher_attendance': session.teacher_attendance,
        'teacher_attendance_display': session.get_teacher_attendance_display(),
        'payable': session.payable,
        'notes': session.notes,
        'cancel_reason': session.cancel_reason,
        'term_id': session.term_id,
        'schedule_version_id': session.schedule_version_id,
        'source_grid_cell_id': session.source_grid_cell_id,
        'class_lesson_plan_id': session.class_lesson_plan_id,
        'timeslot_id': session.timeslot_id,
        'timeslot_name': session.timeslot.name if session.timeslot_id else None,
        'weekly_day_id': session.weekly_day_id,
        'sinif': (
            {'id': session.sinif_id, 'name': session.sinif.ad}
            if session.sinif_id else None
        ),
        'ders': (
            {'id': session.ders_id, 'name': session.ders.ad}
            if session.ders_id else None
        ),
        'ogretmen': (
            {
                'id': session.ogretmen_id,
                'name': f'{session.ogretmen.ad} {session.ogretmen.soyad}'.strip(),
            }
            if session.ogretmen_id else None
        ),
        'effective_teacher': (
            {
                'id': teacher.id,
                'name': f'{teacher.ad} {teacher.soyad}'.strip(),
            }
            if teacher else None
        ),
        'substitute_ogretmen': (
            {
                'id': session.substitute_ogretmen_id,
                'name': f'{session.substitute_ogretmen.ad} {session.substitute_ogretmen.soyad}'.strip(),
            }
            if session.substitute_ogretmen_id else None
        ),
        'private_student': (
            {
                'id': session.private_student_id,
                'name': f'{session.private_student.ad} {session.private_student.soyad}'.strip(),
            }
            if session.private_student_id else None
        ),
        'replaces_session_id': session.replaces_session_id,
        'replaces_info': replaces_info,
        'makeup_info': _serialize_makeup_info(session),
        'makeup_dismissed': bool(session.makeup_dismissed),
        'attendance_count': getattr(session, '_attendance_count', None),
        'created_at': session.created_at.isoformat() if session.created_at else None,
        'updated_at': session.updated_at.isoformat() if session.updated_at else None,
    }


@transaction.atomic
def materialize_sessions_for_date(
    *,
    term_id: int,
    session_date: date,
    version_id: Optional[int] = None,
    weekly_cycle_id: Optional[int] = None,
    classroom_id: Optional[int] = None,
    sube_id: Optional[int] = None,
    user=None,
    ogretmen_id: Optional[int] = None,
) -> dict[str, Any]:
    """
    FILLED grid hücrelerinden o güne REGULAR oturum üret (idempotent).

    Program belirtilmezse dönemin **tüm** çalışma takvimleri işlenir: bir kurumda
    normal ve hafta sonu takvimi gibi birden fazla program olabiliyor ve tek
    programla üretim yapmak diğer takvimin derslerini eksik bırakıyordu.
    `weekly_cycle_id` verilirse yalnızca o takvimin programı işlenir.
    """
    try:
        term = Term.objects.get(pk=term_id)
    except Term.DoesNotExist:
        raise LessonSessionError('Dönem bulunamadı.', 'term_id')

    if not term.start_date <= session_date <= term.end_date:
        raise LessonSessionError('Ders tarihi dönem aralığında olmalıdır.', 'session_date')

    versions_qs = ScheduleVersion.objects.select_related(
        'weekly_cycle', 'schedule_template', 'term',
    )
    if version_id:
        versions = list(versions_qs.filter(pk=version_id))
        if not versions:
            raise LessonSessionError('Program bulunamadı.', 'version_id')
        if versions[0].term_id != term.id:
            raise LessonSessionError('Program seçili döneme ait değil.', 'version_id')
    else:
        versions = list(
            versions_qs.filter(
                term_id=term.id,
                weekly_cycle__isnull=False,
                **({'weekly_cycle_id': weekly_cycle_id} if weekly_cycle_id else {}),
            ).order_by('-is_active', 'weekly_cycle_id', '-id')
        )
        # Takvim başına tek program: aktif olan, yoksa en yenisi
        by_cycle: dict[int, ScheduleVersion] = {}
        for v in versions:
            by_cycle.setdefault(v.weekly_cycle_id, v)
        versions = list(by_cycle.values())
        if not versions:
            raise LessonSessionError('Bu dönem için program bulunamadı.', 'version_id')

    results = [
        _materialize_one_version(
            term=term,
            version=v,
            session_date=session_date,
            classroom_id=classroom_id,
            sube_id=sube_id,
            user=user,
            ogretmen_id=ogretmen_id,
        )
        for v in versions
    ]

    sessions: list[dict[str, Any]] = []
    for r in results:
        sessions.extend(r['sessions'])
    sessions.sort(
        key=lambda s: (s.get('start_time') or '', (s.get('sinif') or {}).get('name') or ''),
    )

    day_names = [r['day_name'] for r in results if r.get('day_name')]
    infos = [r['info'] for r in results if r.get('info')]
    return {
        'date': session_date.isoformat(),
        'day_name': day_names[0] if day_names else None,
        # Geriye uyumluluk: tek program beklendiği yerler için ilk program
        'version': {'id': versions[0].id, 'name': versions[0].name},
        'versions': [
            {
                'id': v.id,
                'name': v.name,
                'calendar_name': v.weekly_cycle.name if v.weekly_cycle_id else None,
            }
            for v in versions
        ],
        'created_count': sum(r['created_count'] for r in results),
        'existing_count': sum(r['existing_count'] for r in results),
        'skipped_count': sum(r['skipped_count'] for r in results),
        'info': ' '.join(infos) if infos and not sessions else None,
        'sessions': sessions,
    }


def _materialize_one_version(
    *,
    term: Term,
    version: ScheduleVersion,
    session_date: date,
    classroom_id: Optional[int],
    sube_id: Optional[int],
    user,
    ogretmen_id: Optional[int] = None,
) -> dict[str, Any]:
    """Tek programın o güne ait hücrelerini oturuma çevirir."""
    year = _active_year()
    weekday = session_date.weekday()
    day = WeeklyDay.objects.filter(
        weekly_cycle=version.weekly_cycle,
        day_of_week=weekday,
        is_active=True,
    ).first()
    if not day:
        cycle_name = version.weekly_cycle.name if version.weekly_cycle_id else version.name
        return {
            'day_name': None,
            'created_count': 0,
            'existing_count': 0,
            'skipped_count': 0,
            'info': f'{cycle_name} takviminde bu gün aktif değil.',
            'sessions': [],
        }

    cells = ProgramGridCell.objects.filter(
        schedule_version=version,
        weekly_day=day,
        is_active=True,
        status=CellStatus.FILLED,
        ders__isnull=False,
        ogretmen__isnull=False,
        sinif__isnull=False,
    ).select_related('ders', 'ogretmen', 'sinif', 'timeslot', 'class_lesson_plan')

    if classroom_id:
        cells = cells.filter(sinif_id=classroom_id)
    if sube_id:
        cells = cells.filter(sinif__sube_id=sube_id)
    if ogretmen_id:
        cells = cells.filter(ogretmen_id=ogretmen_id)

    created = 0
    existing = 0
    skipped = 0
    session_ids = []

    for cell in cells.order_by('timeslot__order', 'sinif_id'):
        found = LessonSession.objects.filter(
            is_active=True,
            session_kind=SessionKind.REGULAR,
            schedule_version=version,
            session_date=session_date,
            timeslot_id=cell.timeslot_id,
            sinif_id=cell.sinif_id,
        ).first()
        if found:
            existing += 1
            session_ids.append(found.id)
            continue
        if not cell.timeslot_id or not cell.timeslot.start_time or not cell.timeslot.end_time:
            skipped += 1
            continue
        try:
            session = LessonSession.objects.create(
                egitim_yili=year,
                term=term,
                schedule_version=version,
                source_grid_cell=cell,
                class_lesson_plan_id=cell.class_lesson_plan_id,
                session_date=session_date,
                weekly_day=day,
                timeslot=cell.timeslot,
                start_time=cell.timeslot.start_time,
                end_time=cell.timeslot.end_time,
                sinif=cell.sinif,
                ders=cell.ders,
                ogretmen=cell.ogretmen,
                session_kind=SessionKind.REGULAR,
                status=SessionStatus.SCHEDULED,
                teacher_attendance=TeacherAttendanceStatus.PENDING,
                payable=True,
                created_by=user if getattr(user, 'is_authenticated', False) else None,
            )
            created += 1
            session_ids.append(session.id)
        except Exception:
            skipped += 1

    if created:
        log_schedule_change(
            action=ScheduleChangeAction.SESSION_CREATE,
            summary=f'{session_date.isoformat()} için {created} oturum üretildi',
            detail={'created': created, 'existing': existing, 'version_id': version.id},
            term=term,
            schedule_version=version,
            user=user,
        )

    sessions = list(
        LessonSession.objects.filter(id__in=session_ids)
        .select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student',
        )
        .order_by('start_time', 'sinif__ad')
    )
    return {
        'day_name': day.name,
        'created_count': created,
        'existing_count': existing,
        'skipped_count': skipped,
        'info': None,
        'sessions': [serialize_session(s) for s in sessions],
    }


def list_sessions(
    *,
    term_id: int,
    session_date: Optional[date] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    version_id: Optional[int] = None,
    classroom_id: Optional[int] = None,
    teacher_id: Optional[int] = None,
    session_kind: Optional[str] = None,
    status: Optional[str] = None,
    sube_id: Optional[int] = None,
) -> list[dict[str, Any]]:
    from django.db.models import Prefetch

    qs = (
        LessonSession.objects.filter(is_active=True, term_id=term_id)
        .select_related(
            'ders',
            'ogretmen',
            'sinif',
            'timeslot',
            'substitute_ogretmen',
            'private_student',
            'replaces_session',
        )
        .prefetch_related(
            Prefetch(
                'makeup_sessions',
                queryset=LessonSession.objects.filter(
                    is_active=True,
                    session_kind=SessionKind.MAKEUP,
                )
                .exclude(status=SessionStatus.CANCELLED)
                .order_by('session_date', 'start_time', 'id'),
                to_attr='_active_makeups',
            )
        )
    )
    if session_date:
        qs = qs.filter(session_date=session_date)
    if date_from:
        qs = qs.filter(session_date__gte=date_from)
    if date_to:
        qs = qs.filter(session_date__lte=date_to)
    if version_id:
        qs = qs.filter(schedule_version_id=version_id)
    if classroom_id:
        qs = qs.filter(sinif_id=classroom_id)
    if teacher_id:
        qs = qs.filter(
            Q(ogretmen_id=teacher_id)
            | Q(substitute_ogretmen_id=teacher_id, teacher_attendance=TeacherAttendanceStatus.SUBSTITUTE)
        )
    if session_kind:
        qs = qs.filter(session_kind=session_kind)
    if status:
        qs = qs.filter(status=status)
    if sube_id:
        qs = qs.filter(
            Q(sinif__sube_id=sube_id) | Q(sinif__isnull=True, term__sube_id=sube_id)
        )
    return [serialize_session(s) for s in qs.order_by('session_date', 'start_time', 'id')]


def _require_same_branch(term, obj, label: str, field: str, *, allow_null_sube: bool = False) -> None:
    """Kayıt, oturumun dönemiyle aynı kurum ve şubede olmalı."""
    if obj is None:
        raise LessonSessionError(f'{label} bulunamadı.', field)
    kurum_id = getattr(obj, 'kurum_id', None)
    if kurum_id and kurum_id != term.kurum_id:
        raise LessonSessionError(f'{label} bu kuruma ait değil.', field)
    sube_id = getattr(obj, 'sube_id', None)
    if sube_id is None and allow_null_sube:
        return
    if sube_id != term.sube_id:
        raise LessonSessionError(f'{label} bu şubeye ait değil.', field)


@transaction.atomic
def create_session(*, data: dict[str, Any], user=None) -> LessonSession:
    year = _active_year()
    try:
        term = Term.objects.get(pk=data['term_id'])
    except (KeyError, Term.DoesNotExist):
        raise LessonSessionError('Dönem zorunlu.', 'term_id')

    kind = data.get('session_kind') or SessionKind.EXTRA
    if kind not in SessionKind.values:
        raise LessonSessionError('Geçersiz oturum türü.', 'session_kind')

    try:
        session_date = date.fromisoformat(data['session_date'])
    except Exception:
        raise LessonSessionError('Geçerli tarih gerekli (YYYY-MM-DD).', 'session_date')

    try:
        from apps.academic.domain.timeslot import SlotType, TimeSlot
        if data.get('timeslot_id'):
            timeslot = TimeSlot.objects.select_related('schedule_template').get(
                pk=data['timeslot_id'], is_active=True,
            )
        else:
            if not data.get('start_time') or not data.get('end_time'):
                raise LessonSessionError('Başlangıç ve bitiş saati zorunludur.', 'start_time')
            try:
                req_start = time.fromisoformat(str(data['start_time']))
            except ValueError:
                raise LessonSessionError('Geçerli başlangıç saati girin (SS:DD).', 'start_time')
            req_mins = req_start.hour * 60 + req_start.minute
            candidates_qs = TimeSlot.objects.select_related('schedule_template').filter(
                is_active=True,
                slot_type=SlotType.LESSON,
                schedule_template__kurum_id=term.kurum_id,
                schedule_template__sube_id=term.sube_id,
                schedule_template__is_active=True,
            )
            timeslot = candidates_qs.filter(start_time=req_start).first()
            if timeslot is None:
                all_slots = list(candidates_qs)
                if not all_slots:
                    raise LessonSessionError('Şubede aktif ders saati şablonu bulunamadı.', 'start_time')
                timeslot = min(
                    all_slots,
                    key=lambda ts: abs((ts.start_time.hour * 60 + ts.start_time.minute) - req_mins),
                )
    except LessonSessionError:
        raise
    except Exception:
        raise LessonSessionError('Ders saati bulunamadı.', 'timeslot_id')

    try:
        from apps.egitim_tanimlari.models import Ders
        ders = Ders.objects.get(pk=data['ders_id'], aktif_mi=True)
    except Exception:
        raise LessonSessionError('Ders bulunamadı.', 'ders_id')

    try:
        ogretmen = Personel.objects.get(pk=data['ogretmen_id'], aktif_mi=True)
    except Exception:
        raise LessonSessionError('Öğretmen bulunamadı.', 'ogretmen_id')

    sinif = None
    if data.get('sinif_id'):
        try:
            sinif = Sinif.objects.get(pk=data['sinif_id'], aktif_mi=True)
        except Sinif.DoesNotExist:
            raise LessonSessionError('Sınıf bulunamadı.', 'sinif_id')

    if kind == SessionKind.PRIVATE and not data.get('private_student_id'):
        raise LessonSessionError('Özel ders için öğrenci seçin.', 'private_student_id')
    if kind != SessionKind.PRIVATE and not sinif:
        raise LessonSessionError('Sınıf seçimi zorunlu.', 'sinif_id')

    if sinif:
        _require_same_branch(term, sinif, 'Sınıf', 'sinif_id')
    if sinif and sinif.egitim_yili_id and term.egitim_yili_id and sinif.egitim_yili_id != term.egitim_yili_id:
        raise LessonSessionError('Sınıf bu eğitim yılına ait değil.', 'sinif_id')
    if sinif and sinif.term_id and sinif.term_id != term.id:
        raise LessonSessionError('Sınıf seçili döneme ait değil.', 'sinif_id')
    _require_same_branch(term, ders, 'Ders', 'ders_id', allow_null_sube=True)
    _require_same_branch(term, ogretmen, 'Öğretmen', 'ogretmen_id')
    _require_same_branch(
        term, getattr(timeslot, 'schedule_template', None), 'Ders saati', 'timeslot_id',
    )

    private_student = None
    if data.get('private_student_id'):
        from apps.ogrenci.domain.models import Ogrenci
        try:
            private_student = Ogrenci.objects.get(pk=data['private_student_id'], aktif_mi=True)
        except Ogrenci.DoesNotExist:
            raise LessonSessionError('Öğrenci bulunamadı.', 'private_student_id')
        _require_same_branch(term, private_student, 'Öğrenci', 'private_student_id')

    replaces = None
    if data.get('replaces_session_id'):
        try:
            replaces = LessonSession.objects.select_related('sinif', 'term').get(
                pk=data['replaces_session_id'], is_active=True,
            )
        except LessonSession.DoesNotExist:
            raise LessonSessionError('Telafi edilecek oturum bulunamadı.', 'replaces_session_id')
        if replaces.term_id != term.id or replaces.term.kurum_id != term.kurum_id or replaces.term.sube_id != term.sube_id:
            raise LessonSessionError(
                'Telafi kaynağı bu dönem ve şubeye ait değil.',
                'replaces_session_id',
            )

    start_time = timeslot.start_time
    end_time = timeslot.end_time
    custom_times_supplied = bool(data.get('start_time') or data.get('end_time'))
    if data.get('start_time'):
        try:
            start_time = time.fromisoformat(str(data['start_time']))
        except ValueError:
            raise LessonSessionError('Geçerli başlangıç saati girin (SS:DD).', 'start_time')
    if data.get('end_time'):
        try:
            end_time = time.fromisoformat(str(data['end_time']))
        except ValueError:
            raise LessonSessionError('Geçerli bitiş saati girin (SS:DD).', 'end_time')
    start_mins = start_time.hour * 60 + start_time.minute
    end_mins = end_time.hour * 60 + end_time.minute
    if end_mins <= start_mins:
        raise LessonSessionError('Bitiş saati başlangıç saatinden sonra olmalıdır.', 'end_time')
    resolved_dur = int(data.get('duration_minutes') or 0)
    if resolved_dur <= 0 and custom_times_supplied:
        resolved_dur = end_mins - start_mins

    _check_teacher_slot_conflict(
        ogretmen_id=ogretmen.id,
        session_date=session_date,
        start_time=start_time,
        end_time=end_time,
    )

    version = None
    if data.get('schedule_version_id'):
        version = ScheduleVersion.objects.filter(pk=data['schedule_version_id']).first()
        if not version or version.term_id != term.id:
            raise LessonSessionError('Program seçili döneme ait değil.', 'schedule_version_id')

    session = LessonSession.objects.create(
        egitim_yili=year,
        term=term,
        schedule_version=version,
        session_date=session_date,
        timeslot=timeslot,
        start_time=start_time,
        end_time=end_time,
        sinif=sinif,
        ders=ders,
        ogretmen=ogretmen,
        session_kind=kind,
        status=SessionStatus.SCHEDULED,
        private_student=private_student,
        replaces_session=replaces,
        notes=data.get('notes') or '',
        payable=bool(data.get('payable', True)),
        duration_minutes=resolved_dur,
        created_by=user if getattr(user, 'is_authenticated', False) else None,
    )

    if replaces and replaces.status not in (SessionStatus.CANCELLED, SessionStatus.POSTPONED, SessionStatus.NO_SHOW):
        replaces.status = SessionStatus.POSTPONED
        replaces.save(update_fields=['status', 'updated_at'])

    log_schedule_change(
        action=ScheduleChangeAction.SESSION_CREATE,
        summary=f'{session.get_session_kind_display()} oluşturuldu · {session.session_date}',
        detail={'session_id': session.id, 'kind': kind},
        term=term,
        schedule_version=version,
        lesson_session=session,
        user=user,
    )
    return session


@transaction.atomic
def transition_session(
    *,
    session_id: int,
    action: str,
    user=None,
    cancel_reason: str = '',
) -> LessonSession:
    try:
        session = LessonSession.objects.select_for_update(of=('self',)).select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'term', 'schedule_version',
        ).get(pk=session_id, is_active=True)
    except LessonSession.DoesNotExist:
        raise LessonSessionError('Oturum bulunamadı.')

    action = action.lower()
    if action in ('start', 'complete', 'no_show') and session.session_date > timezone.localdate():
        raise LessonSessionError('Gelecek tarihli derse gerçekleşme/yoklama girilemez.', 'session_date')
    if action == 'start':
        if session.status != SessionStatus.SCHEDULED:
            raise LessonSessionError('Yalnızca planlı oturum başlatılabilir.')
        session.status = SessionStatus.IN_PROGRESS
        if session.teacher_attendance == TeacherAttendanceStatus.PENDING:
            session.teacher_attendance = TeacherAttendanceStatus.PRESENT
        session.save(update_fields=['status', 'teacher_attendance', 'updated_at'])
    elif action == 'complete':
        if session.status not in (SessionStatus.SCHEDULED, SessionStatus.IN_PROGRESS):
            raise LessonSessionError('Bu oturum tamamlanamaz.')
        session.status = SessionStatus.COMPLETED
        if session.teacher_attendance == TeacherAttendanceStatus.PENDING:
            session.teacher_attendance = TeacherAttendanceStatus.PRESENT
        session.save(update_fields=['status', 'teacher_attendance', 'updated_at'])
        log_schedule_change(
            action=ScheduleChangeAction.SESSION_COMPLETE,
            summary=f'Oturum tamamlandı · {session.session_date} {session.ders.ad}',
            term=session.term,
            schedule_version=session.schedule_version,
            lesson_session=session,
            user=user,
        )
    elif action == 'cancel':
        if session.status in (SessionStatus.COMPLETED, SessionStatus.CANCELLED):
            raise LessonSessionError('Bu oturum iptal edilemez.')
        session.status = SessionStatus.CANCELLED
        session.cancel_reason = cancel_reason or session.cancel_reason
        session.payable = False
        session.save(update_fields=['status', 'cancel_reason', 'payable', 'updated_at'])
        # Bu telafi iptal edildiyse ve kaynak derse bağlı başka aktif telafi kalmadıysa kaynak durumu geri alınsın
        if session.session_kind == SessionKind.MAKEUP and session.replaces_session_id:
            rep = session.replaces_session
            still_linked = LessonSession.objects.filter(
                is_active=True,
                session_kind=SessionKind.MAKEUP,
                replaces_session_id=rep.id,
            ).exclude(status=SessionStatus.CANCELLED).exists()
            if not still_linked and rep.status == SessionStatus.POSTPONED:
                rep.status = SessionStatus.SCHEDULED
                rep.save(update_fields=['status', 'updated_at'])
        log_schedule_change(
            action=ScheduleChangeAction.SESSION_CANCEL,
            summary=f'Oturum iptal · {session.session_date} {session.ders.ad}',
            detail={'reason': session.cancel_reason},
            term=session.term,
            schedule_version=session.schedule_version,
            lesson_session=session,
            user=user,
        )
    elif action == 'no_show':
        if session.status in (SessionStatus.COMPLETED, SessionStatus.CANCELLED):
            raise LessonSessionError('Tamamlanmış veya iptal edilmiş oturum gerçekleşmedi olarak işaretlenemez.')
        session.status = SessionStatus.NO_SHOW
        session.teacher_attendance = TeacherAttendanceStatus.ABSENT
        session.payable = False
        session.save(update_fields=['status', 'teacher_attendance', 'payable', 'updated_at'])
        log_schedule_change(
            action=ScheduleChangeAction.SESSION_CANCEL,
            summary=f'Oturum gerçekleşmedi · {session.session_date} {session.ders.ad}',
            term=session.term,
            schedule_version=session.schedule_version,
            lesson_session=session,
            user=user,
        )
    else:
        raise LessonSessionError('Geçersiz işlem.', 'action')

    return session


@transaction.atomic
def set_teacher_attendance(
    *,
    session_id: int,
    status: str,
    substitute_ogretmen_id: Optional[int] = None,
    notes: Optional[str] = None,
    user=None,
) -> LessonSession:
    try:
        session = LessonSession.objects.select_for_update(of=('self',)).select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'term',
        ).get(pk=session_id, is_active=True)
    except LessonSession.DoesNotExist:
        raise LessonSessionError('Oturum bulunamadı.')

    if status not in TeacherAttendanceStatus.values:
        raise LessonSessionError('Geçersiz öğretmen yoklama durumu.', 'status')
    if session.status == SessionStatus.CANCELLED:
        raise LessonSessionError('İptal edilmiş oturuma öğretmen yoklaması girilemez.')
    if session.session_date > timezone.localdate():
        raise LessonSessionError('Gelecek tarihli derse yoklama girilemez.', 'session_date')

    if status == TeacherAttendanceStatus.SUBSTITUTE:
        if not substitute_ogretmen_id:
            raise LessonSessionError('Yedek öğretmen seçin.', 'substitute_ogretmen_id')
        try:
            sub = Personel.objects.get(pk=substitute_ogretmen_id, aktif_mi=True)
        except Personel.DoesNotExist:
            raise LessonSessionError('Yedek öğretmen bulunamadı.', 'substitute_ogretmen_id')
        if not session.term_id:
            raise LessonSessionError('Oturumun dönemi yok.', 'substitute_ogretmen_id')
        if sub.kurum_id != session.term.kurum_id or sub.sube_id != session.term.sube_id:
            raise LessonSessionError('Yedek öğretmen bu şubeye ait değil.', 'substitute_ogretmen_id')
        _check_teacher_slot_conflict(
            ogretmen_id=sub.id,
            session_date=session.session_date,
            start_time=session.start_time,
            end_time=session.end_time,
            exclude_id=session.id,
        )
        session.substitute_ogretmen = sub
    else:
        session.substitute_ogretmen = None

    session.teacher_attendance = status
    if status == TeacherAttendanceStatus.ABSENT and session.status == SessionStatus.SCHEDULED:
        session.status = SessionStatus.NO_SHOW
        session.payable = False
    elif status == TeacherAttendanceStatus.PRESENT and session.status == SessionStatus.NO_SHOW:
        session.status = SessionStatus.SCHEDULED
        session.payable = True
    elif status == TeacherAttendanceStatus.SUBSTITUTE and session.status == SessionStatus.NO_SHOW:
        session.status = SessionStatus.SCHEDULED
        session.payable = True

    update_fields = ['teacher_attendance', 'substitute_ogretmen', 'status', 'payable', 'updated_at']
    if notes is not None:
        session.notes = str(notes).strip()[:500]
        update_fields.append('notes')

    session.save(update_fields=update_fields)
    return session


def get_holiday_name_map(
    *,
    kurum_id: int,
    sube_id: Optional[int],
    date_from: date,
    date_to: date,
) -> dict[date, str]:
    """Takvim resmi tatil günlerini {tarih: ad} olarak döndürür.

    `OzelDersTatilKarari.ozel_ders_aktif=True` olan günler tatil olarak işaretlenmez
    (kurum o gün "Devam" kararı vermiştir).
    """
    try:
        from apps.ozel_ders.domain.models import OzelDersTatilKarari
        from apps.takvim.application.integration_service import KaynakModul
        from apps.takvim.domain.models import Event
    except ImportError:
        return {}

    active_override_dates = set(
        OzelDersTatilKarari.objects.filter(
            kurum_id=kurum_id,
            tarih__gte=date_from,
            tarih__lte=date_to,
            ozel_ders_aktif=True,
        )
        .filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True) if sube_id else Q(sube_id__isnull=True))
        .values_list('tarih', flat=True)
    )

    events = (
        Event.objects.filter(
            kurum_id=kurum_id,
            kaynak_modul=KaynakModul.RESMI_TATIL,
            is_deleted=False,
            baslangic__date__lte=date_to,
            bitis__date__gte=date_from,
        )
        .values_list('baslangic', 'bitis', 'baslik')
    )
    out: dict[date, str] = {}
    for start_dt, end_dt, title in events:
        if not start_dt:
            continue
        cur = max(start_dt.date(), date_from)
        last = min((end_dt.date() if end_dt else start_dt.date()), date_to)
        while cur <= last:
            if cur not in active_override_dates and cur not in out:
                out[cur] = title or 'Resmi Tatil'
            cur = cur + timedelta(days=1)
    return out


def teacher_attendance_summary(
    *,
    term_id: int,
    date_from: date,
    date_to: date,
    teacher_id: Optional[int] = None,
    sube_id: Optional[int] = None,
) -> dict[str, Any]:
    """İstisna odaklı öğretmen yoklama, tatil, telafi ve ek ders özeti.

    Net (Ücretli) = Planlanan (tatil hariç) - Gelmedi - Yedeğe Devretti
                    + Yedek Girdi + Telafi Yaptı + Ek Ders
    """
    today = timezone.localdate()
    effective_to = min(date_to, today)

    term = Term.objects.filter(pk=term_id).only('id', 'kurum_id', 'sube_id').first()
    holiday_map = (
        get_holiday_name_map(
            kurum_id=term.kurum_id,
            sube_id=sube_id or term.sube_id,
            date_from=date_from,
            date_to=effective_to,
        )
        if term
        else {}
    )

    qs = LessonSession.objects.filter(
        is_active=True,
        term_id=term_id,
        session_date__gte=date_from,
        session_date__lte=effective_to,
    ).exclude(
        status=SessionStatus.CANCELLED,
    ).exclude(
        session_kind=SessionKind.PRIVATE,
    ).select_related(
        'ogretmen', 'substitute_ogretmen', 'ders', 'sinif', 'timeslot',
    ).order_by('session_date', 'start_time', 'id')

    if sube_id:
        qs = qs.filter(Q(sinif__sube_id=sube_id) | Q(sinif__isnull=True, term__sube_id=sube_id))
    if teacher_id:
        qs = qs.filter(Q(ogretmen_id=teacher_id) | Q(substitute_ogretmen_id=teacher_id))

    by_teacher: dict[int, dict[str, Any]] = {}

    def _bucket(person) -> dict[str, Any]:
        return by_teacher.setdefault(person.id, {
            'teacher_id': person.id,
            'teacher_name': f'{person.ad} {person.soyad}'.strip(),
            'planned_count': 0,
            'planned_minutes': 0,
            'holiday_count': 0,
            'holiday_minutes': 0,
            'absent_count': 0,
            'absent_minutes': 0,
            'substitute_out_count': 0,
            'substitute_out_minutes': 0,
            'substitute_given_count': 0,
            'substitute_given_minutes': 0,
            'makeup_count': 0,
            'makeup_minutes': 0,
            'extra_count': 0,
            'extra_minutes': 0,
            'present_confirmed_count': 0,
            'pending_count': 0,
            'absent_sessions': [],
            'substitute_sessions': [],
            'makeup_sessions': [],
            'extra_sessions': [],
            'holiday_sessions': [],
        })

    for s in qs:
        mins = s.resolved_duration_minutes()
        owner = s.ogretmen
        sub = s.substitute_ogretmen if s.teacher_attendance == TeacherAttendanceStatus.SUBSTITUTE else None
        holiday_name = holiday_map.get(s.session_date)
        payload = {
            'id': s.id,
            'date': s.session_date.isoformat(),
            'start_time': s.start_time.strftime('%H:%M') if s.start_time else None,
            'end_time': s.end_time.strftime('%H:%M') if s.end_time else None,
            'minutes': mins,
            'ders': s.ders.ad if s.ders_id else None,
            'sinif': s.sinif.ad if s.sinif_id else None,
            'notes': s.notes or '',
            'status': s.teacher_attendance,
            'session_kind': s.session_kind,
            'holiday_name': holiday_name,
        }

        is_regular = s.session_kind == SessionKind.REGULAR
        is_makeup = s.session_kind == SessionKind.MAKEUP
        is_extra = s.session_kind == SessionKind.EXTRA

        # Tatil gününde işaretlenmemiş normal ders devamsızlık veya ücretli sayılmaz.
        if is_regular and holiday_name and s.teacher_attendance == TeacherAttendanceStatus.PENDING:
            if owner and (not teacher_id or owner.id == teacher_id):
                b = _bucket(owner)
                b['holiday_count'] += 1
                b['holiday_minutes'] += mins
                b['holiday_sessions'].append(payload)
            continue

        if owner and (not teacher_id or owner.id == teacher_id):
            b = _bucket(owner)
            if is_regular:
                b['planned_count'] += 1
                b['planned_minutes'] += mins
                if s.teacher_attendance == TeacherAttendanceStatus.ABSENT:
                    b['absent_count'] += 1
                    b['absent_minutes'] += mins
                    b['absent_sessions'].append(payload)
                elif s.teacher_attendance == TeacherAttendanceStatus.SUBSTITUTE and sub:
                    b['substitute_out_count'] += 1
                    b['substitute_out_minutes'] += mins
                    b['absent_sessions'].append({
                        **payload,
                        'substitute_name': f'{sub.ad} {sub.soyad}'.strip(),
                    })
                elif s.teacher_attendance == TeacherAttendanceStatus.PRESENT:
                    b['present_confirmed_count'] += 1
                else:
                    b['pending_count'] += 1
            elif is_makeup:
                if s.teacher_attendance == TeacherAttendanceStatus.ABSENT:
                    b['absent_count'] += 1
                    b['absent_minutes'] += mins
                    b['absent_sessions'].append(payload)
                elif s.teacher_attendance == TeacherAttendanceStatus.SUBSTITUTE and sub:
                    pass
                else:
                    b['makeup_count'] += 1
                    b['makeup_minutes'] += mins
                    b['makeup_sessions'].append(payload)
            elif is_extra:
                if s.teacher_attendance == TeacherAttendanceStatus.ABSENT:
                    b['absent_count'] += 1
                    b['absent_minutes'] += mins
                    b['absent_sessions'].append(payload)
                elif s.teacher_attendance == TeacherAttendanceStatus.SUBSTITUTE and sub:
                    pass
                else:
                    b['extra_count'] += 1
                    b['extra_minutes'] += mins
                    b['extra_sessions'].append(payload)

        if sub and (not teacher_id or sub.id == teacher_id):
            sb = _bucket(sub)
            sb['substitute_given_count'] += 1
            sb['substitute_given_minutes'] += mins
            sb['substitute_sessions'].append({
                **payload,
                'original_teacher_name': f'{owner.ad} {owner.soyad}'.strip() if owner else None,
            })

    teachers: list[dict[str, Any]] = []
    totals = {
        'planned_count': 0,
        'planned_minutes': 0,
        'holiday_count': 0,
        'holiday_minutes': 0,
        'absent_count': 0,
        'absent_minutes': 0,
        'substitute_given_count': 0,
        'substitute_given_minutes': 0,
        'makeup_count': 0,
        'makeup_minutes': 0,
        'extra_count': 0,
        'extra_minutes': 0,
        'net_taught_count': 0,
        'net_taught_minutes': 0,
    }

    for b in by_teacher.values():
        net_count = (
            b['planned_count']
            - b['absent_count']
            - b['substitute_out_count']
            + b['substitute_given_count']
            + b['makeup_count']
            + b['extra_count']
        )
        net_minutes = (
            b['planned_minutes']
            - b['absent_minutes']
            - b['substitute_out_minutes']
            + b['substitute_given_minutes']
            + b['makeup_minutes']
            + b['extra_minutes']
        )
        b['net_taught_count'] = max(0, net_count)
        b['net_taught_minutes'] = max(0, net_minutes)
        b['planned_hours'] = round(b['planned_minutes'] / 60, 2)
        b['absent_hours'] = round(b['absent_minutes'] / 60, 2)
        b['substitute_out_hours'] = round(b['substitute_out_minutes'] / 60, 2)
        b['substitute_given_hours'] = round(b['substitute_given_minutes'] / 60, 2)
        b['makeup_hours'] = round(b['makeup_minutes'] / 60, 2)
        b['extra_hours'] = round(b['extra_minutes'] / 60, 2)
        b['net_taught_hours'] = round(b['net_taught_minutes'] / 60, 2)
        teachers.append(b)

        for key in (
            'planned_count', 'planned_minutes',
            'holiday_count', 'holiday_minutes',
            'absent_count', 'absent_minutes',
            'substitute_given_count', 'substitute_given_minutes',
            'makeup_count', 'makeup_minutes',
            'extra_count', 'extra_minutes',
            'net_taught_count', 'net_taught_minutes',
        ):
            totals[key] += b[key]

    teachers.sort(key=lambda x: (-x['absent_minutes'], x['teacher_name']))
    totals['planned_hours'] = round(totals['planned_minutes'] / 60, 2)
    totals['absent_hours'] = round(totals['absent_minutes'] / 60, 2)
    totals['substitute_given_hours'] = round(totals['substitute_given_minutes'] / 60, 2)
    totals['makeup_hours'] = round(totals['makeup_minutes'] / 60, 2)
    totals['extra_hours'] = round(totals['extra_minutes'] / 60, 2)
    totals['net_taught_hours'] = round(totals['net_taught_minutes'] / 60, 2)

    return {
        'term_id': term_id,
        'date_from': date_from.isoformat(),
        'date_to': date_to.isoformat(),
        'effective_to': effective_to.isoformat(),
        'holiday_dates': {d.isoformat(): name for d, name in sorted(holiday_map.items())},
        'teachers': teachers,
        'totals': totals,
    }


def get_or_build_student_roster(session: LessonSession) -> list[dict[str, Any]]:
    """Sınıf yerleşiminden yoklama listesi; mevcut kayıtları birleştir."""
    existing = {
        r.student_id: r
        for r in LessonAttendanceRecord.objects.filter(session=session).select_related('student')
    }
    rows: list[dict[str, Any]] = []

    if session.session_kind == SessionKind.PRIVATE and session.private_student_id:
        st = session.private_student
        students = [st] if st and getattr(st, 'aktif_mi', True) else []
    elif session.sinif_id:
        placements = active_student_placements(
            classroom_id=session.sinif_id,
            term_id=session.term_id,
            on_date=session.session_date,
        ).select_related('student').order_by('student__ad', 'student__soyad')
        students = [p.student for p in placements if p.student_id]
    else:
        students = []

    from apps.academic.services.kutuphane_izin import lesson_academic_period, virtual_izin_status

    periyot = lesson_academic_period(session)
    for st in students:
        rec = existing.get(st.id)
        izin = virtual_izin_status(
            ogrenci_id=st.id,
            tarih=session.session_date,
            periyot_kodu=periyot,
            rec=rec,
        )
        rows.append({
            'student_id': st.id,
            'student_name': f'{st.ad} {st.soyad}'.strip(),
            'status': izin['status'],
            'status_display': izin['status_display'],
            'note': rec.note if rec else izin['note'],
            'late_time': format_late_time(rec.late_time) if rec else None,
            'record_id': rec.id if rec else None,
            'izinli_mi': izin['izinli_mi'],
            'izin_sebep': izin['izin_sebep'],
        })
    return rows


def _session_roster_student_ids(session: LessonSession) -> set[int]:
    if session.session_kind == SessionKind.PRIVATE and session.private_student_id:
        return {session.private_student_id}
    if session.sinif_id:
        return set(
            active_student_placements(
                classroom_id=session.sinif_id,
                term_id=session.term_id,
                on_date=session.session_date,
            ).values_list('student_id', flat=True)
        )
    return set()


@transaction.atomic
def save_student_attendance(
    *,
    session_id: int,
    records: list[dict[str, Any]],
    user=None,
) -> list[dict[str, Any]]:
    try:
        session = LessonSession.objects.select_for_update(of=('self',)).get(pk=session_id, is_active=True)
    except LessonSession.DoesNotExist:
        raise LessonSessionError('Oturum bulunamadı.')

    if session.status == SessionStatus.CANCELLED:
        raise LessonSessionError('İptal oturuma yoklama girilemez.')
    if session.session_date > timezone.localdate():
        raise LessonSessionError('Gelecek tarihli derse yoklama girilemez.', 'session_date')

    allowed_student_ids = _session_roster_student_ids(session)
    for item in records:
        sid = item.get('student_id')
        status = item.get('status') or StudentAttendanceStatus.PRESENT
        if status not in StudentAttendanceStatus.values:
            raise LessonSessionError(f'Geçersiz yoklama durumu: {status}', 'status')
        if not sid:
            continue
        if int(sid) not in allowed_student_ids:
            raise LessonSessionError('Öğrenci bu oturumun sınıfında değil.', 'student_id')
        late_time = None
        if status == StudentAttendanceStatus.LATE:
            late_time = late_time_or_now(item.get('late_time'))
        from apps.academic.services.kutuphane_izin import (
            apply_izin_badge_on_save,
            lesson_academic_period,
        )

        defaults = apply_izin_badge_on_save(
            student_id=sid,
            session_date=session.session_date,
            periyot_kodu=lesson_academic_period(session),
            status=status,
            defaults={
                'status': status,
                'note': item.get('note') or '',
                'late_time': late_time,
                'marked_by': user if getattr(user, 'is_authenticated', False) else None,
            },
        )
        LessonAttendanceRecord.objects.update_or_create(
            session=session,
            student_id=sid,
            defaults=defaults,
        )

    if session.status == SessionStatus.SCHEDULED:
        session.status = SessionStatus.IN_PROGRESS
        session.save(update_fields=['status', 'updated_at'])

    return get_or_build_student_roster(session)


def pay_summary(
    *,
    term_id: int,
    date_from: date,
    date_to: date,
    teacher_id: Optional[int] = None,
    sube_id: Optional[int] = None,
) -> dict[str, Any]:
    qs = LessonSession.objects.filter(
        is_active=True,
        term_id=term_id,
        session_date__gte=date_from,
        session_date__lte=date_to,
        status=SessionStatus.COMPLETED,
        payable=True,
        teacher_attendance__in=[TeacherAttendanceStatus.PRESENT, TeacherAttendanceStatus.SUBSTITUTE],
    ).select_related('ogretmen', 'substitute_ogretmen', 'ders', 'sinif', 'term')

    if teacher_id:
        qs = qs.filter(
            Q(ogretmen_id=teacher_id, teacher_attendance__in=[
                TeacherAttendanceStatus.PRESENT, TeacherAttendanceStatus.PENDING,
            ])
            | Q(
                substitute_ogretmen_id=teacher_id,
                teacher_attendance=TeacherAttendanceStatus.SUBSTITUTE,
            )
        )
    if sube_id:
        qs = qs.filter(Q(sinif__sube_id=sube_id) | Q(sinif__isnull=True, term__sube_id=sube_id))

    by_teacher: dict[int, dict[str, Any]] = {}
    for s in qs:
        teacher = s.effective_teacher
        if not teacher:
            continue
        bucket = by_teacher.setdefault(teacher.id, {
            'teacher_id': teacher.id,
            'teacher_name': f'{teacher.ad} {teacher.soyad}'.strip(),
            'session_count': 0,
            'total_minutes': 0,
            'by_kind': defaultdict(int),
            'sessions': [],
            '_rates': set(),
            '_amount': Decimal('0'),
            'unpriced_session_count': 0,
        })
        mins = s.resolved_duration_minutes()
        bucket['session_count'] += 1
        bucket['total_minutes'] += mins
        bucket['by_kind'][s.session_kind] += 1
        from apps.personel.application.lesson_pay_service import active_lesson_contract
        from apps.ozel_ders.services.ucret_engine import _unit_rate, _calc_amount
        contract = active_lesson_contract(
            teacher.id, s.session_date, s.term.kurum_id, s.term.sube_id, s.egitim_yili_id,
        )
        rate = _unit_rate(contract, s.ders) if contract else Decimal('0')
        if rate > 0:
            bucket['_rates'].add(rate)
            bucket['_amount'] += _calc_amount(contract, rate, mins, s.ders)
        else:
            bucket['unpriced_session_count'] += 1
        bucket['sessions'].append({
            'id': s.id,
            'date': s.session_date.isoformat(),
            'ders': s.ders.ad if s.ders_id else None,
            'sinif': s.sinif.ad if s.sinif_id else None,
            'kind': s.session_kind,
            'minutes': mins,
        })

    teachers = []
    for b in by_teacher.values():
        b['by_kind'] = dict(b['by_kind'])
        b['total_hours'] = round(b['total_minutes'] / 60, 2)
        rates = b.pop('_rates')
        amount = b.pop('_amount')
        b['unit_rate'] = float(next(iter(rates))) if len(rates) == 1 else None
        b['estimated_amount'] = float(amount) if not b['unpriced_session_count'] else None
        teachers.append(b)

    teachers.sort(key=lambda x: x['teacher_name'])
    return {
        'date_from': date_from.isoformat(),
        'date_to': date_to.isoformat(),
        'term_id': term_id,
        'teachers': teachers,
        'totals': {
            'session_count': sum(t['session_count'] for t in teachers),
            'total_minutes': sum(t['total_minutes'] for t in teachers),
            'total_hours': round(sum(t['total_minutes'] for t in teachers) / 60, 2),
        },
    }


def list_change_logs(
    *,
    term_id: Optional[int] = None,
    version_id: Optional[int] = None,
    kurum_id: Optional[int] = None,
    sube_id: Optional[int] = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    qs = ScheduleChangeLog.objects.select_related(
        'schedule_version', 'schedule_version__weekly_cycle',
        'term', 'created_by', 'lesson_session',
    )
    if kurum_id is not None:
        qs = qs.filter(term__kurum_id=kurum_id)
    if sube_id is not None:
        qs = qs.filter(term__sube_id=sube_id)
    if not term_id and kurum_id is None and sube_id is None:
        return []
    if term_id:
        qs = qs.filter(term_id=term_id)
    if version_id:
        qs = qs.filter(schedule_version_id=version_id)
    rows = []
    for log in qs[:limit]:
        rows.append({
            'id': log.id,
            'action': log.action,
            'action_display': log.get_action_display(),
            'summary': log.summary,
            'detail': log.detail,
            'term_id': log.term_id,
            'schedule_version_id': log.schedule_version_id,
            # Programın adı = çalışma takvimi; versiyon adı kullanıcıya gitmez.
            'calendar_name': (
                log.schedule_version.weekly_cycle.name
                if log.schedule_version_id and log.schedule_version.weekly_cycle_id
                else None
            ),
            'lesson_session_id': log.lesson_session_id,
            'created_at': log.created_at.isoformat() if log.created_at else None,
            'created_by': (
                log.created_by.get_username()
                if log.created_by_id else None
            ),
        })
    return rows
