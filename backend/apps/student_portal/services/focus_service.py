"""Server-authoritative focus sessions and isolated gamification-v2 ledger."""
from __future__ import annotations

from datetime import datetime, time, timedelta
from uuid import UUID

from django.db import IntegrityError, transaction
from django.db.models import Sum
from django.utils import timezone

from apps.coaching.assignment_manual.models import AssignmentTask
from apps.coaching.study_program.models import ProgramBlock

from ..auth import ISTANBUL, StudentPortalError
from ..models import (
    StudentFocusSession,
    StudentMissionCompletion,
    StudentXpTransaction,
)

DAILY_FOCUS_MISSION_CODE = 'daily_verified_focus'
DAILY_FOCUS_THRESHOLD_MINUTES = 25
DAILY_FOCUS_XP = 25
MAX_TARGET_MINUTES = 180
FINISH_GRACE_MINUTES = 2
MAX_DAILY_VERIFIED_MINUTES = 600
ALLOWED_MODES = {'focus', 'pomodoro', 'deep_work'}


def _now():
    return timezone.now()


def _local_day_bounds(value):
    local_day = timezone.localtime(value, ISTANBUL).date()
    start = timezone.make_aware(datetime.combine(local_day, time.min), ISTANBUL)
    return local_day, start, start + timedelta(days=1)


def _validate_context(scope: dict, context_type: str, context_id) -> int | None:
    if context_type == StudentFocusSession.ContextType.GENERAL:
        if context_id not in (None, ''):
            raise StudentPortalError(
                'validation_error', 'Genel odak oturumunda context_id gönderilemez.', 400,
            )
        return None

    try:
        normalized_id = int(context_id)
    except (TypeError, ValueError):
        raise StudentPortalError('validation_error', 'Geçerli bir context_id gereklidir.', 400)
    if normalized_id <= 0:
        raise StudentPortalError('validation_error', 'Geçerli bir context_id gereklidir.', 400)

    student_id = scope['ogrenci'].id
    if context_type == StudentFocusSession.ContextType.STUDY_BLOCK:
        owned = ProgramBlock.objects.filter(
            pk=normalized_id,
            day__program__student_id=student_id,
            day__program__is_template=False,
        ).exists()
    elif context_type == StudentFocusSession.ContextType.HOMEWORK_TASK:
        owned = AssignmentTask.objects.filter(
            pk=normalized_id,
            lesson_block__assignment__student_id=student_id,
        ).exists()
    else:
        raise StudentPortalError('validation_error', 'Geçersiz odak bağlamı.', 400)

    if not owned:
        raise StudentPortalError('not_found', 'Odak bağlamı bulunamadı.', 404)
    return normalized_id


def _serialize_session(session: StudentFocusSession, *, idempotent: bool = False) -> dict:
    return {
        'session_id': str(session.id),
        'status': session.status,
        'context_type': session.context_type,
        'context_id': session.context_id,
        'mode': session.mode,
        'target_minutes': session.target_minutes,
        'started_at': session.started_at.isoformat(),
        'finished_at': session.finished_at.isoformat() if session.finished_at else None,
        'cancelled_at': session.cancelled_at.isoformat() if session.cancelled_at else None,
        'verified_minutes': session.verified_minutes,
        'idempotent': idempotent,
    }


def _serialize_mission(
    *,
    mission_date,
    verified_minutes: int,
    completion: StudentMissionCompletion | None,
) -> dict:
    return {
        'code': DAILY_FOCUS_MISSION_CODE,
        'date': mission_date.isoformat(),
        'threshold_minutes': DAILY_FOCUS_THRESHOLD_MINUTES,
        'verified_minutes': verified_minutes,
        'remaining_minutes': max(0, DAILY_FOCUS_THRESHOLD_MINUTES - verified_minutes),
        'completed': completion is not None,
        'completed_at': completion.completed_at.isoformat() if completion else None,
        'xp_awarded': DAILY_FOCUS_XP if completion else 0,
        'xp_ledger_only': True,
    }


def _daily_verified_minutes(scope: dict, day_start, day_end) -> int:
    value = StudentFocusSession.objects.filter(
        account_id=scope['account'].id,
        student_id=scope['ogrenci'].id,
        kurum_id=scope['kurum_id'],
        sube_id=scope['sube_id'],
        egitim_yili_id=scope['egitim_yili_id'],
        status=StudentFocusSession.Status.FINISHED,
        finished_at__gte=day_start,
        finished_at__lt=day_end,
    ).aggregate(total=Sum('verified_minutes'))['total']
    return int(value or 0)


def _get_or_create_daily_mission(scope: dict, *, now, total_minutes: int):
    local_day, _, _ = _local_day_bounds(now)
    completion = StudentMissionCompletion.objects.filter(
        student_id=scope['ogrenci'].id,
        mission_code=DAILY_FOCUS_MISSION_CODE,
        mission_date=local_day,
    ).first()
    awarded_now = False
    if total_minutes >= DAILY_FOCUS_THRESHOLD_MINUTES and completion is None:
        try:
            completion, created = StudentMissionCompletion.objects.get_or_create(
                student_id=scope['ogrenci'].id,
                mission_code=DAILY_FOCUS_MISSION_CODE,
                mission_date=local_day,
                defaults={
                    'account_id': scope['account'].id,
                    'kurum_id': scope['kurum_id'],
                    'sube_id': scope['sube_id'],
                    'egitim_yili_id': scope['egitim_yili_id'],
                    'threshold_minutes': DAILY_FOCUS_THRESHOLD_MINUTES,
                    'verified_minutes': total_minutes,
                    'completed_at': now,
                },
            )
        except IntegrityError:
            completion = StudentMissionCompletion.objects.get(
                student_id=scope['ogrenci'].id,
                mission_code=DAILY_FOCUS_MISSION_CODE,
                mission_date=local_day,
            )
            created = False
        if created:
            StudentXpTransaction.objects.get_or_create(
                event_key=f'mission_completion:{completion.id}',
                defaults={
                    'account_id': scope['account'].id,
                    'student_id': scope['ogrenci'].id,
                    'kurum_id': scope['kurum_id'],
                    'sube_id': scope['sube_id'],
                    'egitim_yili_id': scope['egitim_yili_id'],
                    'mission_completion': completion,
                    'event_type': DAILY_FOCUS_MISSION_CODE,
                    'xp_amount': DAILY_FOCUS_XP,
                    'metadata': {
                        'mission_date': local_day.isoformat(),
                        'verified_minutes': total_minutes,
                    },
                    'occurred_at': now,
                },
            )
            awarded_now = True
    return completion, awarded_now


@transaction.atomic
def start_focus_session(
    scope: dict,
    *,
    context_type: str,
    context_id,
    mode: str,
    target_minutes,
) -> dict:
    context_type = str(context_type or '').strip().lower()
    normalized_context_id = _validate_context(scope, context_type, context_id)
    mode = str(mode or 'focus').strip().lower()
    if mode not in ALLOWED_MODES:
        raise StudentPortalError('validation_error', 'Geçersiz odak modu.', 400)
    try:
        target = int(target_minutes)
    except (TypeError, ValueError):
        raise StudentPortalError('validation_error', 'Hedef süre sayısal olmalıdır.', 400)
    if target < 1 or target > MAX_TARGET_MINUTES:
        raise StudentPortalError('validation_error', 'Hedef süre 1-180 dakika olmalıdır.', 400)

    active = StudentFocusSession.objects.filter(
        account_id=scope['account'].id,
        status=StudentFocusSession.Status.ACTIVE,
    ).first()
    if active is not None:
        raise StudentPortalError('active_session_exists', 'Devam eden bir odak oturumu var.', 409)

    try:
        with transaction.atomic():
            session = StudentFocusSession.objects.create(
                account_id=scope['account'].id,
                student_id=scope['ogrenci'].id,
                kurum_id=scope['kurum_id'],
                sube_id=scope['sube_id'],
                egitim_yili_id=scope['egitim_yili_id'],
                context_type=context_type,
                context_id=normalized_context_id,
                mode=mode,
                target_minutes=target,
                started_at=_now(),
            )
    except IntegrityError:
        raise StudentPortalError(
            'active_session_exists', 'Devam eden bir odak oturumu var.', 409,
        )
    return _serialize_session(session)


@transaction.atomic
def finish_focus_session(scope: dict, session_id: UUID) -> dict:
    session = (
        StudentFocusSession.objects.select_for_update()
        .filter(
            id=session_id,
            account_id=scope['account'].id,
            student_id=scope['ogrenci'].id,
            kurum_id=scope['kurum_id'],
            sube_id=scope['sube_id'],
            egitim_yili_id=scope['egitim_yili_id'],
        )
        .first()
    )
    if session is None:
        raise StudentPortalError('not_found', 'Odak oturumu bulunamadı.', 404)
    if session.status == StudentFocusSession.Status.CANCELLED:
        raise StudentPortalError('invalid_state', 'İptal edilmiş oturum tamamlanamaz.', 409)

    idempotent = session.status == StudentFocusSession.Status.FINISHED
    now = session.finished_at if idempotent else _now()
    local_day, day_start, day_end = _local_day_bounds(now)
    if not idempotent:
        elapsed_seconds = max(0, int((now - session.started_at).total_seconds()))
        elapsed_minutes = elapsed_seconds // 60
        already_verified = _daily_verified_minutes(scope, day_start, day_end)
        remaining_daily = max(0, MAX_DAILY_VERIFIED_MINUTES - already_verified)
        verified = min(
            elapsed_minutes,
            session.target_minutes + FINISH_GRACE_MINUTES,
            remaining_daily,
        )
        session.status = StudentFocusSession.Status.FINISHED
        session.finished_at = now
        session.verified_minutes = verified
        session.save(update_fields=['status', 'finished_at', 'verified_minutes', 'updated_at'])

    total_minutes = _daily_verified_minutes(scope, day_start, day_end)
    completion, awarded_now = _get_or_create_daily_mission(
        scope, now=now, total_minutes=total_minutes,
    )
    return {
        'session': _serialize_session(session, idempotent=idempotent),
        'mission': _serialize_mission(
            mission_date=local_day,
            verified_minutes=total_minutes,
            completion=completion,
        ),
        'xp_awarded_now': DAILY_FOCUS_XP if awarded_now else 0,
    }


@transaction.atomic
def cancel_focus_session(scope: dict, session_id: UUID) -> dict:
    session = (
        StudentFocusSession.objects.select_for_update()
        .filter(
            id=session_id,
            account_id=scope['account'].id,
            student_id=scope['ogrenci'].id,
            kurum_id=scope['kurum_id'],
            sube_id=scope['sube_id'],
            egitim_yili_id=scope['egitim_yili_id'],
        )
        .first()
    )
    if session is None:
        raise StudentPortalError('not_found', 'Odak oturumu bulunamadı.', 404)
    if session.status == StudentFocusSession.Status.FINISHED:
        raise StudentPortalError('invalid_state', 'Tamamlanmış oturum iptal edilemez.', 409)
    idempotent = session.status == StudentFocusSession.Status.CANCELLED
    if not idempotent:
        session.status = StudentFocusSession.Status.CANCELLED
        session.cancelled_at = _now()
        session.verified_minutes = 0
        session.save(update_fields=['status', 'cancelled_at', 'verified_minutes', 'updated_at'])
    return _serialize_session(session, idempotent=idempotent)


def get_today_mission(scope: dict) -> dict:
    now = _now()
    local_day, day_start, day_end = _local_day_bounds(now)
    total_minutes = _daily_verified_minutes(scope, day_start, day_end)
    completion = StudentMissionCompletion.objects.filter(
        student_id=scope['ogrenci'].id,
        mission_code=DAILY_FOCUS_MISSION_CODE,
        mission_date=local_day,
        kurum_id=scope['kurum_id'],
        sube_id=scope['sube_id'],
        egitim_yili_id=scope['egitim_yili_id'],
    ).first()
    return _serialize_mission(
        mission_date=local_day,
        verified_minutes=total_minutes,
        completion=completion,
    )
