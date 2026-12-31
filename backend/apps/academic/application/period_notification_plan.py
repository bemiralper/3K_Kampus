from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from apps.academic.application.class_attendance_notify_service import ClassAttendanceNotificationService
from apps.academic.domain.class_period_attendance import (
    ClassAttendanceNotifySource,
    ClassPeriodAttendanceSession,
    PeriodAttendanceNotificationPlan,
)
from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
from apps.academic.services.class_period_attendance_service import get_or_build_period_roster

PLAN_RETRY_WINDOW = timedelta(minutes=30)


def eligible_guardians(session):
    roster = get_or_build_period_roster(session)
    if not roster or any(not row['record_id'] for row in roster):
        return set()
    absent = {
        row['student_id'] for row in roster
        if row['status'] == StudentAttendanceStatus.ABSENT and not row['izinli_mi']
    }
    if not absent:
        return set()
    preview = ClassAttendanceNotificationService().preview(
        session.sinif.kurum_id, source_type=ClassAttendanceNotifySource.PERIOD,
        source_id=session.pk, recipient_types=['VELI'],
    )
    return {
        row.recipient_id for row in preview.recipients
        if row.ogrenci_id in absent and row.recipient_id and not row.skip_reason
    }


@transaction.atomic
def run_due_plan(session_id, *, now):
    session = ClassPeriodAttendanceSession.objects.select_for_update(of=('self',)).select_related('sinif').get(
        pk=session_id,
    )
    plan = PeriodAttendanceNotificationPlan.objects.filter(
        session=session, finished_at__isnull=True, scheduled_for__lte=now,
    ).first()
    if plan is None:
        return
    allowed = eligible_guardians(session) & set(plan.guardian_ids) if session.is_active else set()
    if allowed:
        result = ClassAttendanceNotificationService().send(
            session.sinif.kurum_id, source_type=ClassAttendanceNotifySource.PERIOD,
            source_id=session.pk, recipient_types=['VELI'],
            sent_by_user_id=plan.requested_by_id, eligible_guardian_ids=allowed,
        )
        plan.queued = result.sent
        plan.errors = list(dict.fromkeys(result.errors))
        if result.sent == 0 and plan.errors and (now - plan.scheduled_for) < PLAN_RETRY_WINDOW:
            plan.skipped = max(0, len(plan.guardian_ids) - plan.queued)
            plan.save(update_fields=['queued', 'skipped', 'errors'])
            return
    plan.skipped = max(0, len(plan.guardian_ids) - plan.queued)
    plan.finished_at = timezone.now()
    plan.save(update_fields=['finished_at', 'queued', 'skipped', 'errors'])
