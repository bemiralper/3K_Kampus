from datetime import date

from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_time
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.academic.application.attendance_automation import (
    AUDIENCES,
    ISTANBUL,
    KINDS,
    RANGE_KEY_PREFIX,
    TIME_FIELDS,
    can_manage_automation,
    effective_schedule,
    find_range,
    legacy_fields_from_schedule,
    manager_candidates,
    missed_runs,
    normalize_schedule,
    preview_parent_digest,
    run_range,
    run_range_now,
    run_slot,
    run_slot_now,
)
from apps.academic.domain.class_period_attendance import AttendanceAutomationSetting
from apps.academic.interfaces.sube_context import mandatory_academic_context_drf
from apps.sube.domain.models import Sube


def _parse_slot_key(value):
    audience, _, kind = str(value or '').partition('_')
    if audience not in AUDIENCES or kind not in KINDS:
        return None
    return audience, kind


def _payload(sube, setting):
    plan = effective_schedule(setting)
    extra_ids = list(plan['manager'].get('recipients', []))
    if setting and setting.manager_id:
        extra_ids.append(setting.manager_id)
    return {
        'sube': sube.ad,
        **{
            field: value.strftime('%H:%M') if value else None
            for field in TIME_FIELDS for value in [getattr(setting, field, None)]
        },
        'coach_reports': setting.coach_reports if setting else False,
        'manager': setting.manager.get_username() if setting and setting.manager else None,
        'last_runs': setting.last_runs if setting else {},
        'schedule': plan,
        'schedule_active': bool(setting and setting.schedule),
        'manager_candidates': manager_candidates(sube, extra_ids),
        'missed': missed_runs(setting, timezone.localtime(timezone.now(), ISTANBUL)),
    }


@api_view(['GET', 'PUT', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated])
def attendance_automation_api(request):
    if not can_manage_automation(request.user):
        return Response({'error': 'Yoklama otomasyonunu yönetme yetkiniz yok.'}, status=403)
    ctx, error = mandatory_academic_context_drf(request)
    if error:
        return error
    sube = Sube.objects.filter(pk=ctx['sube_id'], kurum_id=ctx['kurum_id'], aktif_mi=True).first()
    if sube is None:
        return Response({'error': 'Aktif şube bulunamadı.'}, status=404)
    preview_key = request.query_params.get('preview') if request.method == 'GET' else None
    if preview_key == '1':
        day = timezone.localdate(timezone=ISTANBUL)
        with transaction.atomic():
            recipients = preview_parent_digest(sube, day)
            # The shared roster reader can normalize legacy leave records.
            transaction.set_rollback(True)
        return Response({
            'preview': {'date': day.isoformat(), 'recipients': recipients},
        })
    if preview_key and preview_key.startswith(RANGE_KEY_PREFIX):
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).select_related('sube', 'manager').first()
        item = find_range(setting.schedule or {}, preview_key.removeprefix(RANGE_KEY_PREFIX)) if setting else None
        if item is None:
            return Response({'error': 'Tarih aralığı bulunamadı. Önce planı kaydedin.'}, status=400)
        with transaction.atomic():
            result = run_range(setting, item, dry_run=True)
            transaction.set_rollback(True)
        return Response({'preview': {'key': preview_key, 'date': item['send_on'], **result}})
    if preview_key:
        slot = _parse_slot_key(preview_key)
        if slot is None:
            return Response({'error': 'Rapor türü geçersiz.'}, status=400)
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).select_related('sube', 'manager').first()
        if setting is None:
            setting = AttendanceAutomationSetting(sube=sube)
        day = timezone.localdate(timezone=ISTANBUL)
        with transaction.atomic():
            result = run_slot(setting, *slot, day, dry_run=True)
            transaction.set_rollback(True)
        return Response({'preview': {'key': preview_key, 'date': day.isoformat(), **result}})
    run_key = str(request.data.get('run') or '') if request.method == 'POST' else ''
    if run_key.startswith(RANGE_KEY_PREFIX):
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).first()
        if setting is None or not setting.schedule:
            return Response({'error': 'Önce gönderim planını kaydedin.'}, status=400)
        try:
            stats = run_range_now(setting.pk, run_key.removeprefix(RANGE_KEY_PREFIX))
        except ValueError as exc:
            return Response({'error': str(exc)}, status=400)
        setting.refresh_from_db()
        return Response({**_payload(sube, setting), 'run_result': stats})
    if request.method == 'POST':
        slot = _parse_slot_key(request.data.get('run'))
        if slot is None:
            return Response({'error': 'Rapor türü geçersiz.'}, status=400)
        today = timezone.localdate(timezone=ISTANBUL)
        try:
            due_day = date.fromisoformat(request.data.get('date') or today.isoformat())
        except (TypeError, ValueError):
            return Response({'error': 'Tarih geçersiz.'}, status=400)
        if due_day > today or (today - due_day).days > 40:
            return Response({'error': 'Yalnız son 40 günün raporu gönderilebilir.'}, status=400)
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).first()
        if setting is None or not setting.schedule:
            return Response({'error': 'Önce gönderim planını kaydedin.'}, status=400)
        stats = run_slot_now(setting.pk, *slot, due_day)
        setting.refresh_from_db()
        return Response({**_payload(sube, setting), 'run_result': stats})
    if request.method == 'PUT':
        if 'schedule' in request.data:
            try:
                plan = normalize_schedule(request.data.get('schedule'))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=400)
            allowed = {row['id'] for row in manager_candidates(sube, plan['manager']['recipients'])}
            if set(plan['manager']['recipients']) - allowed:
                return Response({'error': 'Seçilen yöneticilerden biri bu şubeye rapor alamaz.'}, status=400)
            manager_id = plan['manager']['recipients'][0] if plan['manager']['recipients'] else request.user.pk
            setting, _ = AttendanceAutomationSetting.objects.update_or_create(
                sube=sube,
                defaults={**legacy_fields_from_schedule(plan), 'schedule': plan, 'manager_id': manager_id},
            )
            setting = AttendanceAutomationSetting.objects.select_related('manager').get(pk=setting.pk)
            return Response(_payload(sube, setting))
        values = {}
        for field in TIME_FIELDS:
            value = request.data.get(field)
            if value is None or value == '':
                values[field] = None
                continue
            try:
                parsed = parse_time(value) if isinstance(value, str) else None
            except ValueError:
                parsed = None
            if parsed is None or parsed.tzinfo is not None or parsed.second or parsed.microsecond:
                return Response({'error': 'Saatleri HH:MM biçiminde girin.'}, status=400)
            values[field] = parsed
        coach_reports = request.data.get('coach_reports', False)
        if not isinstance(coach_reports, bool):
            return Response({'error': 'Koç raporu tercihi geçersiz.'}, status=400)
        setting, _ = AttendanceAutomationSetting.objects.update_or_create(
            sube=sube, defaults={
                **values, 'coach_reports': coach_reports, 'manager': request.user, 'schedule': {},
            },
        )
    else:
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).select_related('manager').first()
    return Response(_payload(sube, setting))
