"""
Çalışma Takvimi (WeeklyCycle) Views
"""

import json

from django.db import transaction
from django.views.decorators.http import require_http_methods
from django.http import JsonResponse
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, authentication_classes
from rest_framework.authentication import SessionAuthentication
from rest_framework.response import Response

from apps.academic.domain import WeeklyCycle, WeeklyDay, DayOfWeek
from apps.academic.interfaces.permissions import AcademicModulePermission, academic_view_permission
from apps.academic.interfaces.sube_context import (
    gate_weekly_cycle,
    gate_weekly_cycle_drf,
    gate_weekly_day_drf,
    mandatory_academic_context,
)
from apps.academic.interfaces.serializers.weekly_cycle import (
    WeeklyCycleListSerializer,
    WeeklyCycleDetailSerializer,
    WeeklyCycleCreateSerializer,
    WeeklyCycleUpdateSerializer,
    WeeklyDaySerializer,
    WeeklyDayUpdateSerializer,
    WeeklyDayPlanInputSerializer,
    save_weekly_plan,
)


def _gate_cycle(request, cycle_id, *, active_only=False):
    return gate_weekly_cycle(request, cycle_id, is_active=active_only)


@require_http_methods(["GET"])
@academic_view_permission
def weekly_cycle_list_api(request):
    """GET /api/academic/weekly-cycles/"""
    ctx, err = mandatory_academic_context(request)
    if err:
        return err

    queryset = WeeklyCycle.objects.filter(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    ).select_related('schedule_template').prefetch_related(
        'weekly_days__schedule_template__time_slots',
    ).order_by('-is_active', '-is_default', 'name')

    data = WeeklyCycleListSerializer(queryset, many=True).data
    return JsonResponse({'success': True, 'data': data, 'count': len(data)})


@require_http_methods(["POST"])
@academic_view_permission
def weekly_cycle_create_api(request):
    """POST /api/academic/weekly-cycles/create/"""
    ctx, err = mandatory_academic_context(request)
    if err:
        return err

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    body.pop('kurum', None)
    body.pop('sube', None)

    serializer = WeeklyCycleCreateSerializer(
        data=body,
        context={'kurum_id': ctx['kurum_id'], 'sube_id': ctx['sube_id']},
    )
    if not serializer.is_valid():
        return JsonResponse({'success': False, 'errors': serializer.errors}, status=400)

    try:
        cycle = serializer.save(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
    except Exception as e:
        from django.db import IntegrityError
        if isinstance(e, IntegrityError) and 'unique_work_calendar_name' in str(e):
            return JsonResponse({
                'success': False,
                'error': f'"{body.get("name", "")}" adında aktif bir çalışma takvimi zaten var.',
            }, status=400)
        raise
    return JsonResponse({
        'success': True,
        'message': 'Çalışma takvimi oluşturuldu.',
        'data': WeeklyCycleDetailSerializer(cycle).data,
    }, status=201)


@require_http_methods(["GET"])
@academic_view_permission
def weekly_cycle_detail_api(request, pk):
    """GET /api/academic/weekly-cycles/<id>/"""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    cycle = WeeklyCycle.objects.select_related('schedule_template').prefetch_related(
        'weekly_days__schedule_template',
    ).get(pk=cycle.pk)

    return JsonResponse({
        'success': True,
        'data': WeeklyCycleDetailSerializer(cycle).data,
    })


@require_http_methods(["PUT", "PATCH"])
@academic_view_permission
def weekly_cycle_update_api(request, pk):
    """PUT/PATCH /api/academic/weekly-cycles/<id>/update/"""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    serializer = WeeklyCycleUpdateSerializer(cycle, data=body, partial=(request.method == 'PATCH'))
    if not serializer.is_valid():
        return JsonResponse({'success': False, 'errors': serializer.errors}, status=400)

    try:
        cycle = serializer.save()
    except Exception as e:
        from django.db import IntegrityError
        if isinstance(e, IntegrityError) and 'unique_work_calendar_name' in str(e):
            return JsonResponse({
                'success': False,
                'error': f'"{body.get("name", "")}" adında aktif bir çalışma takvimi zaten var.',
            }, status=400)
        raise
    return JsonResponse({
        'success': True,
        'message': 'Çalışma takvimi güncellendi.',
        'data': WeeklyCycleDetailSerializer(cycle).data,
    })


@require_http_methods(["DELETE"])
@academic_view_permission
def weekly_cycle_delete_api(request, pk):
    """DELETE /api/academic/weekly-cycles/<id>/delete/"""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    if cycle.is_active:
        cycle.soft_delete()
        return JsonResponse({
            'success': True,
            'action': 'deactivated',
            'message': 'Çalışma takvimi pasif yapıldı.',
        })

    try:
        cycle.hard_delete()
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)

    return JsonResponse({
        'success': True,
        'action': 'deleted',
        'message': 'Çalışma takvimi kalıcı olarak silindi.',
    })


@require_http_methods(["POST"])
@academic_view_permission
def weekly_cycle_copy_api(request, pk):
    """POST /api/academic/weekly-cycles/<id>/copy/"""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        body = {}

    raw_name = body.get('name')
    copy_name = (raw_name.strip() if isinstance(raw_name, str) else '') or f'{cycle.name} (Kopya)'
    base_name = copy_name
    suffix = 2
    while WeeklyCycle.objects.filter(
        kurum_id=cycle.kurum_id,
        sube_id=cycle.sube_id,
        name__iexact=copy_name,
        is_active=True,
    ).exists():
        copy_name = f'{base_name} {suffix}'
        suffix += 1

    with transaction.atomic():
        new_cycle = WeeklyCycle.objects.create(
            kurum_id=cycle.kurum_id,
            sube_id=cycle.sube_id,
            name=copy_name,
            description=cycle.description,
            is_active=True,
            is_default=False,
            color=cycle.color,
            icon=cycle.icon,
            program_tipi=cycle.program_tipi,
        )

        WeeklyDay.objects.bulk_create([
            WeeklyDay(
                weekly_cycle=new_cycle,
                day_of_week=day.day_of_week,
                name=day.name,
                order=day.order,
                is_active=day.is_active,
                schedule_template_id=day.schedule_template_id if day.is_active else None,
                note=day.note,
            )
            for day in cycle.weekly_days.all().order_by('order')
        ])

    return JsonResponse({
        'success': True,
        'message': 'Çalışma takvimi kopyalandı.',
        'data': WeeklyCycleDetailSerializer(new_cycle).data,
    }, status=201)


@require_http_methods(["GET"])
@academic_view_permission
def weekly_cycle_usage_api(request, pk):
    """GET /api/academic/weekly-cycles/<id>/usage/"""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    from django.db.models import Count, Q
    from apps.academic.domain.schedule_version import ScheduleVersion

    versions = ScheduleVersion.objects.filter(
        weekly_cycle=cycle,
    ).select_related('term', 'egitim_yili', 'schedule_template').annotate(
        _filled_cell_count=Count('grid_cells', filter=Q(grid_cells__status='FILLED')),
    ).order_by('-updated_at')

    # Takvimin kendisi zaten belli; kullanıcıya dönem ve kullanılan ders saati
    # şablonu gösterilir (versiyon adı değil).
    data = [{
        'id': v.id,
        'term_name': v.term.name if v.term_id else None,
        'template_name': v.schedule_template.name if v.schedule_template_id else None,
        'egitim_yili_name': str(v.egitim_yili) if v.egitim_yili_id else None,
        'filled_cell_count': v._filled_cell_count,
        'is_locked': v.is_locked,
    } for v in versions]

    return JsonResponse({'success': True, 'data': data, 'count': len(data)})


@require_http_methods(["PUT", "PATCH"])
@academic_view_permission
def weekly_cycle_plan_save_api(request, pk):
    """PUT /api/academic/weekly-cycles/<id>/plan/ — haftalık gün planını kaydet."""
    ctx, cycle, gate_err = _gate_cycle(request, pk)
    if gate_err:
        return gate_err

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    days_raw = body.get('days', [])
    day_serializer = WeeklyDayPlanInputSerializer(data=days_raw, many=True)
    if not day_serializer.is_valid():
        return JsonResponse({'success': False, 'errors': day_serializer.errors}, status=400)

    try:
        from rest_framework.exceptions import ValidationError
        save_weekly_plan(cycle, day_serializer.validated_data, sube_id=ctx['sube_id'])
    except ValidationError as exc:
        detail = exc.detail
        if isinstance(detail, dict):
            first = next(iter(detail.values()))
            msg = first[0] if isinstance(first, list) else str(first)
        else:
            msg = str(detail)
        return JsonResponse({'success': False, 'error': msg}, status=400)

    cycle.refresh_from_db()
    return JsonResponse({
        'success': True,
        'message': 'Haftalık plan kaydedildi.',
        'data': WeeklyCycleDetailSerializer(cycle).data,
    })


@require_http_methods(["POST"])
@academic_view_permission
def weekly_cycle_sync_board_api(request):
    """POST /api/academic/weekly-cycles/sync-board/

    7 günlük saat tablosunu tek veritabanı işleminde (atomik) kaydeder;
    hata durumunda hiçbir ara kayıt / yetim şablon bırakmaz.
    """
    from apps.academic.services.weekly_board_sync import BoardSyncError, sync_weekly_board

    ctx, err = mandatory_academic_context(request)
    if err:
        return err

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({
            'success': False,
            'error_title': 'Geçersiz istek',
            'error': 'Gönderilen veri okunamadı. Sayfayı yenileyip tekrar deneyin.',
        }, status=400)

    cycle = None
    cycle_id = body.get('id')
    if cycle_id is not None:
        _, cycle, gate_err = _gate_cycle(request, cycle_id)
        if gate_err:
            return gate_err

    try:
        saved_cycle = sync_weekly_board(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            cycle=cycle,
            body=body,
        )
    except BoardSyncError as exc:
        return JsonResponse(exc.to_payload(), status=exc.status_code)

    return JsonResponse({
        'success': True,
        'message': 'Haftalık saat programı kaydedildi.',
        'data': WeeklyCycleDetailSerializer(saved_cycle).data,
    }, status=200 if cycle is not None else 201)


# ---- DRF endpoints (legacy weekly day CRUD) ----

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_list_api(request):
    cycle_id = request.query_params.get('weekly_cycle_id')
    if not cycle_id:
        return Response({'detail': 'weekly_cycle_id zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

    _, _, gate_err = _gate_cycle_drf(request, cycle_id)
    if gate_err:
        return gate_err

    queryset = WeeklyDay.objects.filter(weekly_cycle_id=cycle_id).order_by('order')
    return Response(WeeklyDaySerializer(queryset, many=True).data)


def _gate_cycle_drf(request, cycle_id, *, active_only=False):
    return gate_weekly_cycle_drf(request, cycle_id, is_active=active_only)


@api_view(['PATCH', 'PUT'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_update_api(request, pk):
    try:
        day = WeeklyDay.objects.select_related('weekly_cycle').get(pk=pk)
    except WeeklyDay.DoesNotExist:
        return Response({'detail': 'Gün kaydı bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    _, _, gate_err = _gate_cycle_drf(request, day.weekly_cycle_id)
    if gate_err:
        return gate_err

    serializer = WeeklyDayUpdateSerializer(day, data=request.data, partial=(request.method == 'PATCH'))
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    day = serializer.save()
    return Response(WeeklyDaySerializer(day).data)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_create_defaults_api(request, cycle_pk):
    _, cycle, gate_err = _gate_cycle_drf(request, cycle_pk)
    if gate_err:
        return gate_err

    if cycle.weekly_days.exists():
        return Response({'detail': 'Bu takvimde zaten günler mevcut.'}, status=status.HTTP_400_BAD_REQUEST)

    created = cycle.create_default_days()
    return Response(WeeklyDaySerializer(created, many=True).data, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_create_api(request):
    return Response({'detail': 'Haftalık plan kaydı için /weekly-cycles/<id>/plan/ kullanın.'}, status=400)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_detail_api(request, pk):
    _, _, gate_err = gate_weekly_day_drf(request, pk)
    if gate_err:
        return gate_err
    try:
        day = WeeklyDay.objects.get(pk=pk)
    except WeeklyDay.DoesNotExist:
        return Response({'detail': 'Gün kaydı bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    return Response(WeeklyDaySerializer(day).data)


@api_view(['DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def weekly_day_delete_api(request, pk):
    _, _, gate_err = gate_weekly_day_drf(request, pk)
    if gate_err:
        return gate_err
    try:
        day = WeeklyDay.objects.get(pk=pk)
    except WeeklyDay.DoesNotExist:
        return Response({'detail': 'Gün kaydı bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    day.is_active = False
    day.schedule_template_id = None
    day.save(update_fields=['is_active', 'schedule_template_id', 'updated_at'])
    return Response(status=status.HTTP_204_NO_CONTENT)
