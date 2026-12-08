from collections import defaultdict
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db import transaction
from django.utils import timezone

from apps.academic.application.period_notification_plan import eligible_guardians
from apps.academic.domain.class_period_attendance import (
    AttendanceAutomationSetting,
    ClassAttendanceNotificationLog,
    ClassAttendanceNotifySource,
    ClassPeriodAttendanceSession,
    PeriodAttendanceNotificationPlan,
)
from apps.academic.services.class_period_attendance_service import build_coach_period_attendance_context
from apps.coaching.models import CoachStudentAssignment
from apps.coaching.services.attendance_followup import (
    followup_payload_for_students,
    followup_roster_students,
    resolve_followup_scope,
)
from apps.communication.application.communication_service import MessageSource
from apps.communication.application.notification_dispatcher import NotificationRecipient, dispatch_event
from apps.ogrenci.domain.models import OgrenciVeli
from apps.takvim.domain.enums import RecipientType
from apps.takvim.infrastructure.repository import AppNotificationRepository
from shared.permissions import user_has_any_permission
from shared.sube_access import get_allowed_subeler_for_user

ISTANBUL = ZoneInfo('Europe/Istanbul')
PARENT_EVENT = 'sinif.yoklama.gunluk_ozet'
ABSENT_EVENT = 'sinif.yoklama.gelmedi'
TIME_FIELDS = ('parent_time', 'daily_time', 'weekly_time', 'monthly_time')


def can_manage_automation(user):
    return user_has_any_permission(user, 'sistem.admin', 'sinif.manage', 'egitim_tanimlari.manage')


def parent_candidates(sube, day, *, lock=False):
    sessions = ClassPeriodAttendanceSession.objects.filter(
        is_active=True, session_date=day, sinif__kurum_id=sube.kurum_id, sinif__sube=sube,
    ).select_related('sinif').order_by('pk')
    if lock:
        sessions = sessions.select_for_update(of=('self',))
    groups = defaultdict(list)
    for session in sessions:
        allowed = eligible_guardians(session)
        planned = PeriodAttendanceNotificationPlan.objects.filter(
            session=session, finished_at__isnull=True,
        ).values_list('guardian_ids', flat=True).first()
        for guardian_id in allowed - set(planned or []):
            groups[guardian_id].append(session)
    return groups


def _parent_messages(sube, day, *, lock=False):
    groups = parent_candidates(sube, day, lock=lock)
    for guardian in OgrenciVeli.objects.filter(pk__in=groups, ogrenci__sube=sube).select_related(
        'ogrenci',
    ).order_by('ogrenci__soyad', 'ogrenci__ad', 'pk'):
        sessions = groups[guardian.pk]
        params = {
            'recipient': NotificationRecipient.veli(guardian.pk),
            'context': {
                'ogrenci_ad': guardian.ogrenci.tam_ad,
                'tarih': day.strftime('%d.%m.%Y'),
                'oturumlar': ', '.join(f'{s.sinif.ad} {s.get_period_display()}' for s in sessions),
            },
            'sube_id': sube.pk,
            'source': MessageSource(module='yoklama_gunluk', ref_id=f'{day}:{guardian.pk}'),
        }
        preview = dispatch_event(sube.kurum_id, PARENT_EVENT, dry_run=True, **params)
        yield guardian, sessions, params, preview


def preview_parent_digest(sube, day):
    return [
        {
            'id': guardian.pk,
            'student': guardian.ogrenci.tam_ad,
            'guardian': guardian.tam_ad,
            'body': preview.body,
            'blocked': (
                preview.blocked_reason or 'Onaylı WhatsApp şablonu gerekli.'
                if not preview.would_send or not preview.uses_meta else ''
            ),
        }
        for guardian, _, _, preview in _parent_messages(sube, day)
    ]


def _send_parent_digest(sube, day):
    queued = skipped = 0
    # Per-period logs share manual-send deduplication keys.
    for guardian, sessions, params, preview in _parent_messages(sube, day, lock=True):
        if not preview.would_send or not preview.uses_meta:
            skipped += 1
            continue
        result = dispatch_event(sube.kurum_id, PARENT_EVENT, require_meta=True, **params)
        if not result or not result.success:
            skipped += 1
            continue
        ClassAttendanceNotificationLog.objects.bulk_create([
            ClassAttendanceNotificationLog(
                source_type=ClassAttendanceNotifySource.PERIOD, source_id=session.pk,
                ogrenci_id=guardian.ogrenci_id, recipient_type='VELI', recipient_id=guardian.pk,
                event_key=ABSENT_EVENT, message_id=result.message_id,
            ) for session in sessions
        ])
        queued += 1
    return {'queued': queued, 'skipped': skipped}


def report_period(kind, day):
    if kind == 'weekly':
        monday = day - timedelta(days=day.weekday())
        return monday - timedelta(days=7), monday - timedelta(days=1)
    if kind == 'monthly':
        last = day.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last
    return day, day


def _report_recipients(setting, students, today):
    manager = setting.manager
    sube = setting.sube
    if (
        manager and manager.is_active and can_manage_automation(manager)
        and get_allowed_subeler_for_user(manager, kurum_id=sube.kurum_id).filter(pk=sube.pk).exists()
    ):
        yield manager.pk, 'PERSONEL', students, '/admin/yoklama/takip'
    if not setting.coach_reports:
        return
    by_id = {student.pk: student for student in students}
    assignments = CoachStudentAssignment.objects.filter(
        student_id__in=by_id, is_primary=True, start_date__lte=today, end_date__isnull=True,
        coach__is_active=True, coach__is_coach=True, coach__teacher__user__is_active=True,
        coach__teacher__kurum_id=sube.kurum_id,
    ).select_related('coach__teacher__user')
    grouped = defaultdict(dict)
    for assignment in assignments:
        user = assignment.coach.teacher.user
        grouped[user][assignment.student_id] = by_id[assignment.student_id]
    for user, roster in grouped.items():
        if get_allowed_subeler_for_user(user, kurum_id=sube.kurum_id).filter(pk=sube.pk).exists():
            yield user.pk, 'OGRETMEN', list(roster.values()), '/coach/yoklama-takibi'


def _send_reports(setting, kind, today):
    start, end = report_period(kind, today)
    sube = setting.sube
    scope = resolve_followup_scope(
        kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, start_date=start, end_date=end,
    )
    students = followup_roster_students(
        kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, scope=scope,
    )
    students = [student for student in students if student.kurum_id == sube.kurum_id and student.sube_id == sube.pk]
    label = {'daily': 'Günlük', 'weekly': 'Haftalık', 'monthly': 'Aylık'}[kind]
    daily_operations = ''
    if kind == 'daily' and scope.year_id:
        context = build_coach_period_attendance_context(
            user=None, kurum_id=sube.kurum_id, sube_id=sube.pk,
            session_date=end, egitim_yili_id=scope.year_id,
        )
        pending = sum(
            not period['taken'] for classroom in context['classrooms'] for period in classroom['periods']
        )
        day_sessions = ClassPeriodAttendanceSession.objects.filter(
            sinif__sube=sube, session_date=end, is_active=True,
        )
        failed = ClassAttendanceNotificationLog.objects.filter(
            source_type=ClassAttendanceNotifySource.PERIOD, source_id__in=day_sessions.values('pk'),
            message__status='FAILED',
        ).values('message_id').distinct().count()
        daily_operations = f' {pending} periyodun yoklaması bekliyor, {failed} veli veya öğrenci mesajı hatalı.'
    count = 0
    for user_id, recipient_type, roster, path in _report_recipients(setting, students, today):
        counts = followup_payload_for_students(
            roster, kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, scope=scope,
        )['range_counts']
        AppNotificationRepository.create({
            'kurum_id': sube.kurum_id, 'user_id': user_id, 'alici_tip': recipient_type,
            'sube_id': sube.pk, 'sube_ad': sube.ad,
            'baslik': f'{label} yoklama raporu · {sube.ad}',
            'mesaj': (
                f'{start:%d.%m.%Y} – {end:%d.%m.%Y} · '
                f"{counts['total_students']} öğrenci, {counts['absent_students']} devamsızlığı olan, "
                f"{counts['late_students']} geç kalan, {counts['followup_pending']} takip bekleyen."
                + (daily_operations if recipient_type == 'PERSONEL' else '')
                + (f" {counts['repeated_absent']} tekrar eden devamsızlık." if kind != 'daily' else '')
            ),
            'url': f'{path}?date={end}&range=custom&start_date={start}&end_date={end}',
            'ekran_mesaji': False,
        })
        count += 1
    return {'notified': count}


@transaction.atomic
def run_automation(setting_id, *, now):
    setting = AttendanceAutomationSetting.objects.select_for_update(of=('self',)).select_related(
        'sube', 'manager',
    ).get(pk=setting_id)
    if not setting.sube.aktif_mi:
        return
    local = timezone.localtime(now, ISTANBUL)
    day = local.date()
    changed = False
    for field in TIME_FIELDS:
        send_time = getattr(setting, field)
        if send_time is None or local.time() < send_time:
            continue
        kind = field.removesuffix('_time')
        if (kind == 'weekly' and day.weekday() != 0) or (kind == 'monthly' and day.day != 1):
            continue
        previous = setting.last_runs.get(kind, {})
        if previous.get('date') == day.isoformat():
            continue
        stats = _send_parent_digest(setting.sube, day) if kind == 'parent' else _send_reports(setting, kind, day)
        setting.last_runs[kind] = {'date': day.isoformat(), **stats}
        changed = True
    if changed:
        setting.save(update_fields=['last_runs'])
