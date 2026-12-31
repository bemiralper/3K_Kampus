import logging
import re
from collections import defaultdict
from copy import deepcopy
from datetime import date, datetime, time, timedelta
from uuid import uuid4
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

logger = logging.getLogger(__name__)

ISTANBUL = ZoneInfo('Europe/Istanbul')
PARENT_EVENT = 'sinif.yoklama.gunluk_ozet'
ABSENT_EVENT = 'sinif.yoklama.gelmedi'
TIME_FIELDS = ('parent_time', 'daily_time', 'weekly_time', 'monthly_time')

AUDIENCES = ('manager', 'coach', 'parent')
KINDS = ('daily', 'weekly', 'monthly')
SCHOOL_DAYS = [0, 1, 2, 3, 4, 5]
MORNING_CUTOFF = time(12)
COACH_NAME_LIMIT = 10
KIND_LABEL = {'daily': 'Günlük', 'weekly': 'Haftalık', 'monthly': 'Aylık'}

DEFAULT_SCHEDULE = {
    'manager': {
        'daily': {'enabled': False, 'time': '19:00', 'days': SCHOOL_DAYS},
        'weekly': {'enabled': False, 'time': '08:30', 'weekday': 0},
        'monthly': {'enabled': False, 'time': '08:30', 'month_day': 1},
        'recipients': [],
    },
    'coach': {
        'daily': {'enabled': False, 'time': '08:15', 'days': SCHOOL_DAYS},
        'weekly': {'enabled': False, 'time': '08:15', 'weekday': 0},
        'monthly': {'enabled': False, 'time': '08:15', 'month_day': 1},
    },
    'parent': {
        'daily': {'enabled': False, 'time': '18:30', 'days': SCHOOL_DAYS},
        'weekly': {'enabled': False, 'time': '18:30', 'weekday': 5},
        'monthly': {'enabled': False, 'time': '18:30', 'month_day': 'last'},
        'include_student': False,
        'ranges': [],
    },
}
MAX_RANGES = 12
RANGE_MAX_MONTHS = 18
RANGE_GRACE_DAYS = 2
RANGE_ID = re.compile(r'^[a-z0-9]{1,16}$')
RANGE_KEY_PREFIX = 'parent_range_'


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


def _manager_allowed(user, sube):
    return bool(
        user and user.is_active and can_manage_automation(user)
        and get_allowed_subeler_for_user(user, kurum_id=sube.kurum_id).filter(pk=sube.pk).exists()
    )


def _coach_rosters(sube, students, today):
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
            yield user, list(roster.values())


def _report_recipients(setting, students, today):
    sube = setting.sube
    if _manager_allowed(setting.manager, sube):
        yield setting.manager.pk, 'PERSONEL', students, '/admin/yoklama/takip'
    if not setting.coach_reports:
        return
    for user, roster in _coach_rosters(sube, students, today):
        yield user.pk, 'OGRETMEN', roster, '/coach/yoklama-takibi'


def _report_scope(sube, start, end):
    scope = resolve_followup_scope(
        kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, start_date=start, end_date=end,
    )
    students = followup_roster_students(
        kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, scope=scope,
    )
    students = [student for student in students if student.kurum_id == sube.kurum_id and student.sube_id == sube.pk]
    return scope, students


def _daily_operations(sube, scope, day):
    if not scope.year_id:
        return ''
    context = build_coach_period_attendance_context(
        user=None, kurum_id=sube.kurum_id, sube_id=sube.pk,
        session_date=day, egitim_yili_id=scope.year_id,
    )
    pending = sum(
        not period['taken'] for classroom in context['classrooms'] for period in classroom['periods']
    )
    day_sessions = ClassPeriodAttendanceSession.objects.filter(
        sinif__sube=sube, session_date=day, is_active=True,
    )
    failed = ClassAttendanceNotificationLog.objects.filter(
        source_type=ClassAttendanceNotifySource.PERIOD, source_id__in=day_sessions.values('pk'),
        message__status='FAILED',
    ).values('message_id').distinct().count()
    return f' {pending} periyodun yoklaması bekliyor, {failed} veli veya öğrenci mesajı hatalı.'


def _report_url(path, kind, start, end):
    if kind == 'daily':
        return f'{path}?date={end}'
    return f'{path}?mode=custom&start_date={start}&end_date={end}'


def _send_reports(setting, kind, today):
    start, end = report_period(kind, today)
    sube = setting.sube
    scope, students = _report_scope(sube, start, end)
    label = KIND_LABEL[kind]
    daily_operations = _daily_operations(sube, scope, end) if kind == 'daily' else ''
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
            'url': _report_url(path, kind, start, end),
            'ekran_mesaji': False,
        })
        count += 1
    return {'notified': count}


def _run_legacy(setting, local):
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
    return changed


# --- Alıcı bazlı plan -------------------------------------------------------


def _hhmm(value):
    return value.strftime('%H:%M') if value else None


def _parse_hhmm(value):
    if not isinstance(value, str):
        raise ValueError('Saatleri SS:DD biçiminde girin.')
    try:
        parsed = datetime.strptime(value.strip(), '%H:%M').time()
    except ValueError as exc:
        raise ValueError('Saatleri SS:DD biçiminde girin.') from exc
    return parsed.strftime('%H:%M')


def schedule_from_legacy(setting):
    """Eski saat alanlarını yeni plan biçiminde gösterir; davranış aynı kalır."""
    plan = deepcopy(DEFAULT_SCHEDULE)
    if setting is None:
        return plan
    every_day = list(range(7))
    staff = {
        'daily': (setting.daily_time, {'days': every_day}),
        'weekly': (setting.weekly_time, {'weekday': 0}),
        'monthly': (setting.monthly_time, {'month_day': 1}),
    }
    for kind, (value, extra) in staff.items():
        if value is None:
            continue
        slot = {'enabled': True, 'time': _hhmm(value), **extra}
        plan['manager'][kind] = dict(slot)
        if setting.coach_reports:
            plan['coach'][kind] = dict(slot)
    if setting.manager_id:
        plan['manager']['recipients'] = [setting.manager_id]
    if setting.parent_time is not None:
        plan['parent']['daily'] = {'enabled': True, 'time': _hhmm(setting.parent_time), 'days': every_day}
    return plan


def effective_schedule(setting):
    if setting is not None and setting.schedule:
        plan = setting.schedule
        return {**plan, 'parent': {'ranges': [], **(plan.get('parent') or {})}}
    return schedule_from_legacy(setting)


def normalize_schedule(raw):
    if not isinstance(raw, dict):
        raise ValueError('Plan biçimi geçersiz.')
    plan = deepcopy(DEFAULT_SCHEDULE)
    for audience in AUDIENCES:
        section = raw.get(audience) or {}
        if not isinstance(section, dict):
            raise ValueError('Plan biçimi geçersiz.')
        for kind in KINDS:
            slot = section.get(kind) or {}
            if not isinstance(slot, dict):
                raise ValueError('Plan biçimi geçersiz.')
            base = plan[audience][kind]
            enabled = slot.get('enabled', False)
            if not isinstance(enabled, bool):
                raise ValueError('Açık/kapalı tercihi geçersiz.')
            clean = {'enabled': enabled, 'time': _parse_hhmm(slot.get('time') or base['time'])}
            if kind == 'daily':
                days = slot.get('days', base['days'])
                if not isinstance(days, list) or any(isinstance(d, bool) or not isinstance(d, int) or d not in range(7) for d in days):
                    raise ValueError('Gün seçimi geçersiz.')
                if enabled and not days:
                    raise ValueError(f'{_audience_label(audience)} günlük raporu için en az bir gün seçin.')
                clean['days'] = sorted(set(days))
            elif kind == 'weekly':
                weekday = slot.get('weekday', base['weekday'])
                if isinstance(weekday, bool) or not isinstance(weekday, int) or weekday not in range(7):
                    raise ValueError('Haftalık rapor günü geçersiz.')
                clean['weekday'] = weekday
            else:
                month_day = slot.get('month_day', base['month_day'])
                if month_day != 'last' and (isinstance(month_day, bool) or not isinstance(month_day, int) or not 1 <= month_day <= 28):
                    raise ValueError('Aylık rapor günü 1–28 arası ya da ayın son günü olmalı.')
                clean['month_day'] = month_day
            plan[audience][kind] = clean
    recipients = (raw.get('manager') or {}).get('recipients', [])
    if not isinstance(recipients, list) or any(isinstance(r, bool) or not isinstance(r, int) for r in recipients):
        raise ValueError('Yönetici alıcıları geçersiz.')
    plan['manager']['recipients'] = sorted(set(recipients))
    include_student = (raw.get('parent') or {}).get('include_student', False)
    if not isinstance(include_student, bool):
        raise ValueError('Öğrenciye gönderim tercihi geçersiz.')
    plan['parent']['include_student'] = include_student
    plan['parent']['ranges'] = _normalize_ranges((raw.get('parent') or {}).get('ranges', []))
    if any(plan['manager'][k]['enabled'] for k in KINDS) and not plan['manager']['recipients']:
        raise ValueError('Yönetici raporu için en az bir alıcı seçin.')
    return plan


def _iso_day(value, message):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(message) from exc


def _normalize_ranges(items):
    if not isinstance(items, list):
        raise ValueError('Tarih aralıkları geçersiz.')
    if len(items) > MAX_RANGES:
        raise ValueError(f'En fazla {MAX_RANGES} tarih aralığı eklenebilir.')
    clean, seen = [], set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('Tarih aralığı geçersiz.')
        enabled = item.get('enabled', False)
        if not isinstance(enabled, bool):
            raise ValueError('Açık/kapalı tercihi geçersiz.')
        start = _iso_day(item.get('start'), 'Aralığın başlangıç tarihi geçersiz.')
        end = _iso_day(item.get('end'), 'Aralığın bitiş tarihi geçersiz.')
        send_on = _iso_day(item.get('send_on'), 'Gönderim tarihi geçersiz.')
        if end < start:
            raise ValueError('Aralığın bitişi başlangıcından önce olamaz.')
        if send_on < end:
            raise ValueError('Gönderim tarihi aralığın bitişinden önce olamaz.')
        if (end.year - start.year) * 12 + end.month - start.month + 1 > RANGE_MAX_MONTHS:
            raise ValueError(f'Tarih aralığı en fazla {RANGE_MAX_MONTHS} ay olabilir.')
        range_id = item.get('id')
        if not isinstance(range_id, str) or not RANGE_ID.match(range_id) or range_id in seen:
            range_id = uuid4().hex[:10]
        seen.add(range_id)
        clean.append({
            'id': range_id,
            'enabled': enabled,
            'start': start.isoformat(),
            'end': end.isoformat(),
            'send_on': send_on.isoformat(),
            'time': _parse_hhmm(item.get('time') or '18:30'),
        })
    return clean


def legacy_fields_from_schedule(plan):
    """Kod geri alınırsa eski zamanlayıcı yakın davranışla sürsün diye eski alanlar da yazılır."""
    def slot_time(audience, kind):
        slot = plan[audience][kind]
        return datetime.strptime(slot['time'], '%H:%M').time() if slot['enabled'] else None

    return {
        'parent_time': slot_time('parent', 'daily'),
        'daily_time': slot_time('manager', 'daily'),
        'weekly_time': slot_time('manager', 'weekly'),
        'monthly_time': slot_time('manager', 'monthly'),
        'coach_reports': any(plan['coach'][k]['enabled'] for k in KINDS),
    }


def _audience_label(audience):
    return {'manager': 'Yönetici', 'coach': 'Koç', 'parent': 'Veli'}[audience]


def _last_day_of_month(day):
    return (day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def slot_due_on(kind, slot, day):
    if kind == 'daily':
        return day.weekday() in slot.get('days', [])
    if kind == 'weekly':
        return day.weekday() == slot.get('weekday')
    if slot.get('month_day') == 'last':
        return day == _last_day_of_month(day)
    return day.day == slot.get('month_day')


def slot_window(kind, slot, due_day):
    """Öğleden önceki gönderim bir önceki günü anlatır; pazar okul günü sayılmaz."""
    send_time = datetime.strptime(slot['time'], '%H:%M').time()
    ref = due_day - timedelta(days=1) if send_time < MORNING_CUTOFF else due_day
    if kind == 'daily':
        if ref.weekday() == 6:
            ref -= timedelta(days=1)
        return ref, ref
    if kind == 'weekly':
        return ref - timedelta(days=6), ref
    return ref.replace(day=1), ref


def last_due_day(kind, slot, local_now, *, lookback=40):
    send_time = datetime.strptime(slot['time'], '%H:%M').time()
    day = local_now.date()
    if local_now.time() < send_time:
        day -= timedelta(days=1)
    for _ in range(lookback):
        if slot_due_on(kind, slot, day):
            return day
        day -= timedelta(days=1)
    return None


def _staff_counts_text(counts):
    parts = [
        f"{counts['total_students']} öğrenci, {counts['absent_students']} devamsızlığı olan",
    ]
    if counts.get('total_absent_days'):
        parts[0] += f" ({counts['total_absent_days']} tam gün)"
    if counts.get('partial_students'):
        parts.append(f"{counts['partial_students']} kısmi devamsız")
    parts.append(f"{counts['late_students']} geç kalan")
    if counts.get('exit_students'):
        parts.append(f"{counts['exit_students']} çıkış yapan")
    if counts.get('excused_students'):
        parts.append(f"{counts['excused_students']} izinli")
    parts.append(f"{counts['followup_pending']} takip bekleyen")
    return ', '.join(parts) + '.'


def _coach_names_text(rows):
    flagged = [
        row for row in rows
        if row['severity'] in ('alarm', 'attention') or row['absent_days'] or row.get('partial_absent_days')
    ]
    if not flagged:
        return ''
    flagged.sort(key=lambda r: (r['severity'] != 'alarm', r['severity'] != 'attention', -r['absent_days'], r['student_name']))
    names = []
    for row in flagged[:COACH_NAME_LIMIT]:
        bits = []
        if row['absent_days']:
            bits.append(f"{row['absent_days']} gün gelmedi")
        if row.get('partial_absent_days'):
            bits.append(f"{row['partial_absent_days']} kısmi")
        if row['late_days']:
            bits.append(f"{row['late_days']} geç")
        names.append(f"{row['student_name']} ({', '.join(bits)})" if bits else row['student_name'])
    extra = len(flagged) - COACH_NAME_LIMIT
    text = ' Görüşülecek: ' + '; '.join(names)
    if extra > 0:
        text += f' ve {extra} öğrenci daha'
    return text + '.'


def _staff_report(setting, audience, kind, start, end, *, dry_run, plan):
    sube = setting.sube
    scope, students = _report_scope(sube, start, end)
    if audience == 'manager':
        targets = []
        users = {u.pk: u for u in _user_model().objects.filter(pk__in=plan['manager']['recipients'])}
        for user_id in plan['manager']['recipients']:
            user = users.get(user_id)
            if _manager_allowed(user, sube):
                targets.append((user, 'PERSONEL', students, '/admin/yoklama/takip'))
        operations = _daily_operations(sube, scope, end) if kind == 'daily' else ''
    else:
        targets = [
            (user, 'OGRETMEN', roster, '/coach/yoklama-takibi')
            for user, roster in _coach_rosters(sube, students, end)
        ]
        operations = ''
    messages = []
    for user, recipient_type, roster, path in targets:
        payload = followup_payload_for_students(
            roster, kurum_id=sube.kurum_id, sube_id=sube.pk, on_date=end, scope=scope,
        )
        counts = payload['range_counts']
        body = f'{start:%d.%m.%Y} – {end:%d.%m.%Y} · ' + _staff_counts_text(counts) + operations
        if kind != 'daily' and counts.get('repeated_absent'):
            body += f" {counts['repeated_absent']} tekrar eden devamsızlık."
        if audience == 'coach':
            body += _coach_names_text(payload['students'])
        messages.append({
            'user_id': user.pk,
            'name': user.get_full_name() or user.get_username(),
            'recipient_type': recipient_type,
            'title': f'{KIND_LABEL[kind]} yoklama raporu · {sube.ad}',
            'body': body,
            'url': _report_url(path, kind, start, end),
        })
    if dry_run:
        return {'messages': messages}
    for message in messages:
        AppNotificationRepository.create({
            'kurum_id': sube.kurum_id, 'user_id': message['user_id'], 'alici_tip': message['recipient_type'],
            'sube_id': sube.pk, 'sube_ad': sube.ad,
            'baslik': message['title'], 'mesaj': message['body'], 'url': message['url'],
            'ekran_mesaji': False,
        })
    return {'notified': len(messages)}


def _user_model():
    from django.contrib.auth import get_user_model

    return get_user_model()


REPORT_DEAD_STATUSES = ('FAILED', 'CANCELLED')


def _report_messages(start, end, student_id=None, *, kurum_id=None):
    from apps.communication.application.integration_hooks import SOURCE_DEVAMSIZLIK
    from apps.communication.domain.models import Message

    messages = Message.objects.filter(source_module=SOURCE_DEVAMSIZLIK).exclude(status__in=REPORT_DEAD_STATUSES)
    if kurum_id is not None:
        messages = messages.filter(conversation__kurum_id=kurum_id)
    if student_id is not None:
        return messages.filter(source_ref_id__startswith=f'takvim:{student_id}:{start.isoformat()}:{end.isoformat()}:')
    return messages.filter(
        source_ref_id__startswith='takvim:', source_ref_id__contains=f':{start.isoformat()}:{end.isoformat()}:',
    )


def pdf_sent_student_ids(start, end, *, kurum_id=None):
    """Aynı aralığın takvim PDF'i elle ya da otomatik gönderilmiş öğrenciler; başarısız gönderim sayılmaz."""
    ids = set()
    for ref in _report_messages(start, end, kurum_id=kurum_id).values_list('source_ref_id', flat=True):
        parts = (ref or '').split(':')
        if len(parts) > 1 and parts[1].isdigit():
            ids.add(int(parts[1]))
    return ids


def _lock_student_report(student_id, start, end):
    from django.db import connection

    with connection.cursor() as cursor:
        cursor.execute(
            'SELECT pg_advisory_xact_lock(hashtext(%s))',
            [f'devam-rapor:{student_id}:{start.isoformat()}:{end.isoformat()}'],
        )


def flagged_student_ids(rows):
    return {
        row['student_id'] for row in rows
        if row['absent_days'] or row.get('partial_absent_days') or row['late_days'] or row['exit_days']
    }


def send_parent_reports(students, start, end, *, kurum_id, sube_id, scope, include_student, dry_run,
                        sent_by_user_id=None, require_meta=True):
    """Aralıkta devamsızlığı, geç kalması veya çıkışı olan öğrencilerin takvim PDF'ini velilere gönderir."""
    from apps.coaching.services.attendance_calendar_notify import (
        preview_attendance_calendar_notify,
        send_attendance_calendar_notify,
    )

    payload = followup_payload_for_students(
        students, kurum_id=kurum_id, sube_id=sube_id, on_date=end, scope=scope,
    )
    flagged = flagged_student_ids(payload['students'])
    already_sent = pdf_sent_student_ids(start, end, kurum_id=kurum_id) if flagged else set()
    queued = skipped = failed = duplicate = 0
    rows = []
    for student in students:
        if student.pk not in flagged:
            continue
        if student.pk in already_sent:
            duplicate += 1
            continue
        try:
            preview = preview_attendance_calendar_notify(
                student, start=start, end=end, kurum_id=kurum_id, egitim_yili_id=scope.year_id,
            )
        except ValueError:
            failed += 1
            continue
        veli_ids = [
            r['veli_id'] for r in preview['recipients']
            if r['recipient_type'] == 'veli' and r['veli_id'] and not r['skip_reason']
        ]
        student_ok = include_student and any(
            r['recipient_type'] == 'ogrenci' and not r['skip_reason'] for r in preview['recipients']
        )
        if dry_run:
            rows.append({
                'student_id': student.pk,
                'student': preview['student_name'],
                'absent': preview['gelmedigi_gun_sayisi'],
                'late': preview['gec_geldigi_gun_sayisi'],
                'recipients': len(veli_ids) + int(student_ok),
                'blocked': '' if veli_ids or student_ok else 'Gönderilebilir veli yok',
            })
            continue
        if not veli_ids and not student_ok:
            skipped += 1
            continue
        try:
            # Ağır Chromium PDF render işlemini DB transaction / advisory lock dışında çalıştır.
            from apps.coaching.services.attendance_calendar_notify import _history
            from apps.coaching.services.attendance_calendar_pdf import render_attendance_calendar_pdf

            hist_payload, norm_start, norm_end, _absent, _late = _history(
                student, start, end, kurum_id=kurum_id, egitim_yili_id=scope.year_id,
            )
            pdf_bytes = render_attendance_calendar_pdf(hist_payload, norm_start, norm_end)
            if not pdf_bytes or not pdf_bytes.startswith(b'%PDF'):
                raise ValueError('PDF oluşturulamadı.')

            with transaction.atomic():
                _lock_student_report(student.pk, start, end)
                if _report_messages(start, end, student.pk, kurum_id=kurum_id).exists():
                    duplicate += 1
                    continue
                result = send_attendance_calendar_notify(
                    student, start=start, end=end, kurum_id=kurum_id, egitim_yili_id=scope.year_id,
                    veli_ids=veli_ids, include_student=student_ok, require_meta=require_meta,
                    sent_by_user_id=sent_by_user_id, pdf_bytes=pdf_bytes,
                )
        except Exception:
            logger.exception('Devamsızlık PDF raporu gönderilemedi. Öğrenci %s', student.pk)
            failed += 1
            continue
        queued += result['sent']
        skipped += result['skipped']
    if dry_run:
        return {'students': rows, 'already_sent': duplicate}
    return {'queued': queued, 'skipped': skipped, 'failed': failed, 'already_sent': duplicate}


def _parent_pdf_report(setting, start, end, *, dry_run, plan):
    sube = setting.sube
    scope, students = _report_scope(sube, start, end)
    return send_parent_reports(
        students, start, end, kurum_id=sube.kurum_id, sube_id=sube.pk, scope=scope,
        include_student=plan['parent']['include_student'], dry_run=dry_run,
    )


def run_slot(setting, audience, kind, due_day, *, dry_run=False, plan=None):
    plan = plan or effective_schedule(setting)
    slot = plan[audience][kind]
    start, end = slot_window(kind, slot, due_day)
    if audience == 'parent' and kind == 'daily':
        if dry_run:
            return {'start': start.isoformat(), 'end': end.isoformat(),
                    'parents': preview_parent_digest(setting.sube, end)}
        stats = _send_parent_digest(setting.sube, end)
    elif audience == 'parent':
        stats = _parent_pdf_report(setting, start, end, dry_run=dry_run, plan=plan)
    else:
        stats = _staff_report(setting, audience, kind, start, end, dry_run=dry_run, plan=plan)
    return {'start': start.isoformat(), 'end': end.isoformat(), **stats}


def _run_schedule(setting, local):
    plan = setting.schedule
    day = local.date()
    changed = False
    for audience in AUDIENCES:
        for kind in KINDS:
            slot = plan.get(audience, {}).get(kind) or {}
            if not slot.get('enabled') or not slot_due_on(kind, slot, day):
                continue
            if local.time() < datetime.strptime(slot['time'], '%H:%M').time():
                continue
            key = f'{audience}_{kind}'
            if setting.last_runs.get(key, {}).get('date') == day.isoformat():
                continue
            with transaction.atomic():
                stats = run_slot(setting, audience, kind, day, plan=plan)
            setting.last_runs[key] = {'date': day.isoformat(), **stats}
            changed = True
    for item in (plan.get('parent') or {}).get('ranges', []):
        if not item.get('enabled') or not range_due(item, local) or range_already_run(setting, item):
            continue
        with transaction.atomic():
            stats = run_range(setting, item, plan=plan)
        setting.last_runs[range_run_key(item)] = {'date': day.isoformat(), **stats}
        changed = True
    return changed


def range_run_key(item):
    return f"{RANGE_KEY_PREFIX}{item['id']}"


def find_range(plan, range_id):
    return next(
        (item for item in (plan.get('parent') or {}).get('ranges', []) if item.get('id') == range_id),
        None,
    )


def range_due(item, local):
    """Gönderim günü saati geçince ya da sonraki iki gün içinde gider; daha eski aralık kendiliğinden gitmez."""
    send_on = date.fromisoformat(item['send_on'])
    day = local.date()
    if day < send_on or (day - send_on).days > RANGE_GRACE_DAYS:
        return False
    return day > send_on or local.time() >= datetime.strptime(item['time'], '%H:%M').time()


def range_already_run(setting, item):
    run = setting.last_runs.get(range_run_key(item)) or {}
    return run.get('start') == item['start'] and run.get('end') == item['end']


def run_range(setting, item, *, dry_run=False, plan=None):
    plan = plan or effective_schedule(setting)
    start, end = date.fromisoformat(item['start']), date.fromisoformat(item['end'])
    stats = _parent_pdf_report(setting, start, end, dry_run=dry_run, plan=plan)
    return {'start': item['start'], 'end': item['end'], **stats}


def missed_runs(setting, local_now):
    """Gün değişmiş ve hiç gönderilmemiş son planlı raporlar; kendiliğinden basılmaz."""
    if setting is None or not setting.schedule:
        return []
    today = local_now.date()
    missed = []
    for audience in AUDIENCES:
        for kind in KINDS:
            slot = setting.schedule.get(audience, {}).get(kind) or {}
            if not slot.get('enabled'):
                continue
            due = last_due_day(kind, slot, local_now)
            if due is None or due >= today:
                continue
            last = setting.last_runs.get(f'{audience}_{kind}', {}).get('date')
            if last and last >= due.isoformat():
                continue
            missed.append({'key': f'{audience}_{kind}', 'date': due.isoformat()})
    for item in (setting.schedule.get('parent') or {}).get('ranges', []):
        if not item.get('enabled') or range_already_run(setting, item):
            continue
        if (today - date.fromisoformat(item['send_on'])).days > RANGE_GRACE_DAYS:
            missed.append({'key': range_run_key(item), 'date': item['send_on']})
    return missed


@transaction.atomic
def run_automation(setting_id, *, now):
    setting = AttendanceAutomationSetting.objects.select_for_update(of=('self',)).select_related(
        'sube', 'manager',
    ).get(pk=setting_id)
    if not setting.sube.aktif_mi:
        return
    local = timezone.localtime(now, ISTANBUL)
    changed = _run_schedule(setting, local) if setting.schedule else _run_legacy(setting, local)
    if changed:
        setting.save(update_fields=['last_runs'])


@transaction.atomic
def run_slot_now(setting_id, audience, kind, due_day):
    setting = AttendanceAutomationSetting.objects.select_for_update(of=('self',)).select_related(
        'sube', 'manager',
    ).get(pk=setting_id)
    stats = run_slot(setting, audience, kind, due_day)
    key = f'{audience}_{kind}'
    previous = setting.last_runs.get(key, {}).get('date')
    if not previous or previous <= due_day.isoformat():
        setting.last_runs[key] = {'date': due_day.isoformat(), 'manual': True, **stats}
        setting.save(update_fields=['last_runs'])
    return stats


@transaction.atomic
def run_range_now(setting_id, range_id):
    setting = AttendanceAutomationSetting.objects.select_for_update(of=('self',)).select_related(
        'sube', 'manager',
    ).get(pk=setting_id)
    item = find_range(setting.schedule or {}, range_id)
    if item is None:
        raise ValueError('Tarih aralığı bulunamadı. Önce planı kaydedin.')
    if date.fromisoformat(item['end']) > timezone.localdate(timezone=ISTANBUL):
        raise ValueError('Aralık henüz bitmedi; bitiş gününden sonra gönderin.')
    stats = run_range(setting, item)
    setting.last_runs[range_run_key(item)] = {
        'date': timezone.localdate(timezone=ISTANBUL).isoformat(), 'manual': True, **stats,
    }
    setting.save(update_fields=['last_runs'])
    return stats


def manager_candidates(sube, extra_ids=()):
    from apps.communication.application.staff_recipient_service import _yonetici_user_ids

    ids = set(_yonetici_user_ids(sube.kurum_id)) | {i for i in extra_ids if i}
    users = _user_model().objects.filter(pk__in=ids, is_active=True).order_by('first_name', 'last_name', 'username')
    return [
        {'id': user.pk, 'name': user.get_full_name() or user.get_username(), 'username': user.get_username()}
        for user in users if _manager_allowed(user, sube)
    ]
