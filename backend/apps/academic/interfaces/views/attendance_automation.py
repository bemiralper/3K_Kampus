from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_time
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from apps.academic.application.attendance_automation import (
    ISTANBUL,
    TIME_FIELDS,
    can_manage_automation,
    preview_parent_digest,
)
from apps.academic.domain.class_period_attendance import AttendanceAutomationSetting
from apps.academic.interfaces.sube_context import mandatory_academic_context_drf
from apps.sube.domain.models import Sube


@api_view(['GET', 'PUT'])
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
    if request.method == 'GET' and request.query_params.get('preview') == '1':
        day = timezone.localdate(timezone=ISTANBUL)
        with transaction.atomic():
            recipients = preview_parent_digest(sube, day)
            # The shared roster reader can normalize legacy leave records.
            transaction.set_rollback(True)
        return Response({
            'preview': {'date': day.isoformat(), 'recipients': recipients},
        })
    if request.method == 'PUT':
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
            sube=sube, defaults={**values, 'coach_reports': coach_reports, 'manager': request.user},
        )
    else:
        setting = AttendanceAutomationSetting.objects.filter(sube=sube).first()
    return Response({
        'sube': sube.ad,
        **{
            field: value.strftime('%H:%M') if value else None
            for field in TIME_FIELDS for value in [getattr(setting, field, None)]
        },
        'coach_reports': setting.coach_reports if setting else False,
        'manager': setting.manager.get_username() if setting and setting.manager else None,
        'last_runs': setting.last_runs if setting else {},
    })
