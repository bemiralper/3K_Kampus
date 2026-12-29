"""
Program Grid Views

Grid Engine API'leri ve ProgramGridCell CRUD.
"""

import logging

from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, authentication_classes
from rest_framework.authentication import SessionAuthentication
from apps.academic.interfaces.permissions import AcademicModulePermission
from rest_framework.response import Response

from apps.academic.domain import WeeklyCycle, ProgramGridCell, ScheduleVersion
from apps.academic.interfaces.sube_context import (
    gate_schedule_template_drf,
    gate_sinif_drf,
    gate_weekly_cycle_drf,
    mandatory_academic_context_drf,
)
from apps.academic.services.grid_engine import (
    GridEngine,
    ensure_version_classroom_grid,
    unbind_classroom_calendar_grid,
    CalendarUnbindNeedsConfirm,
    generate_preview,
    generate_cells,
    get_grid_matrix,
)
from apps.academic.services.manual_placement_service import (
    ManualPlacementError,
    clear_cell,
    clear_placements,
    fill_cell,
    restore_placements,
    swap_cells,
)
from apps.academic.interfaces.serializers import (
    ProgramGridCellSerializer,
    ProgramGridCellListSerializer,
    GridPreviewSerializer,
    GridGenerateInputSerializer,
)

logger = logging.getLogger(__name__)


# ============================================
# Grid Engine API
# ============================================

@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_generate_preview_api(request):
    """
    Grid önizlemesi oluştur.
    
    POST body:
    {
        "schedule_template_id": 1,
        "weekly_cycle_id": 1
    }
    
    Returns:
        Grid önizleme verisi (days × lesson slots)
    """
    serializer = GridGenerateInputSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
    
    weekly_cycle_id = serializer.validated_data['weekly_cycle_id']

    _, _, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
    if gate_err:
        return gate_err
    
    try:
        result = generate_preview(weekly_cycle_id)
    except WeeklyCycle.DoesNotExist:
        return Response(
            {'detail': 'Haftalık döngü bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    return Response({
        'schedule_template_id': result.schedule_template_id,
        'schedule_template_name': result.schedule_template_name,
        'weekly_cycle_id': result.weekly_cycle_id,
        'weekly_cycle_name': result.weekly_cycle_name,
        'total_days': result.total_days,
        'total_slots': result.total_slots,
        'total_cells': result.total_cells,
        'cells': [
            {
                'weekly_day_id': cell.weekly_day_id,
                'weekly_day_name': cell.weekly_day_name,
                'day_of_week': cell.day_of_week,
                'timeslot_id': cell.timeslot_id,
                'timeslot_name': cell.timeslot_name,
                'start_time': cell.start_time,
                'end_time': cell.end_time,
                'order': cell.order,
            }
            for cell in result.cells
        ]
    })


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_generate_create_api(request):
    """
    Grid hücrelerini oluştur.
    
    POST body:
    {
        "weekly_cycle_id": 1,
        "overwrite": false  // true ise mevcut hücreleri sil ve yeniden oluştur
    }
    
    Returns:
        Oluşturma sonucu
    """
    serializer = GridGenerateInputSerializer(data=request.data)
    if not serializer.is_valid():
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)
    
    weekly_cycle_id = serializer.validated_data['weekly_cycle_id']
    overwrite = serializer.validated_data.get(
        'overwrite_existing',
        serializer.validated_data.get('overwrite', False),
    )

    _, _, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
    if gate_err:
        return gate_err
    
    try:
        result = generate_cells(weekly_cycle_id, overwrite=overwrite)
    except WeeklyCycle.DoesNotExist:
        return Response(
            {'detail': 'Haftalık döngü bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    return Response({
        'schedule_template_id': result.schedule_template_id,
        'weekly_cycle_id': result.weekly_cycle_id,
        'created_count': result.created_count,
        'skipped_count': result.skipped_count,
        'message': f'{result.created_count} hücre oluşturuldu, {result.skipped_count} hücre atlandı.'
    }, status=status.HTTP_201_CREATED)


@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_matrix_api(request, cycle_pk):
    """
    Grid matrisini getir.
    
    Returns:
        {
            'days': [...],
            'slots': [...],
            'matrix': {...}
        }
    """
    _, _, gate_err = gate_weekly_cycle_drf(request, cycle_pk)
    if gate_err:
        return gate_err

    try:
        matrix = get_grid_matrix(cycle_pk)
    except WeeklyCycle.DoesNotExist:
        return Response(
            {'detail': 'Haftalık döngü bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    return Response(matrix)


@csrf_exempt
@api_view(['DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_clear_api(request, cycle_pk):
    """
    Bir döngüye ait tüm grid hücrelerini sil.
    """
    _, weekly_cycle, gate_err = gate_weekly_cycle_drf(request, cycle_pk)
    if gate_err:
        return gate_err

    weekly_cycle = WeeklyCycle.objects.select_related(
        'schedule_template'
    ).get(pk=cycle_pk, is_active=True)

    engine = GridEngine(weekly_cycle)
    deleted_count = engine.clear_cells()
    
    return Response({
        'deleted_count': deleted_count,
        'message': f'{deleted_count} hücre silindi.'
    })


# ============================================
# Versiyonlu sınıf grid iskeleti + elle yerleştirme
# ============================================

def _serialize_placement_cell(cell: ProgramGridCell) -> dict:
    from apps.egitim_tanimlari.display import serialize_lesson_label

    plan = getattr(cell, 'class_lesson_plan', None)
    teacher = None
    if plan is not None and getattr(plan, 'ogretmen_id', None):
        teacher = plan.ogretmen
    elif cell.ogretmen_id:
        teacher = cell.ogretmen

    return {
        'id': cell.id,
        'day_id': cell.weekly_day_id,
        'timeslot_id': cell.timeslot_id,
        'status': cell.status,
        'status_display': cell.get_status_display(),
        'schedule_version_id': cell.schedule_version_id,
        'classroom_id': cell.sinif_id,
        'class_lesson_plan_id': cell.class_lesson_plan_id,
        'lesson': serialize_lesson_label(
            ders=cell.ders if cell.ders_id else None,
            plan=plan,
        ),
        'teacher': (
            {
                'id': teacher.id,
                'name': f'{teacher.ad} {teacher.soyad}',
            }
            if teacher else None
        ),
        'is_double_block_start': cell.is_double_block_start,
        'notes': cell.notes,
    }


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_ensure_version_api(request):
    """
    POST /api/academic/program-grid/ensure-version/

    Body: { "version_id": 1, "classroom_id": 1 }
       veya { "term_id": 2, "weekly_cycle_id": 1, "classroom_id": 1 }

    Sınıf için EMPTY grid iskeleti oluşturur (mevcut hücrelere dokunmaz).
    version_id verilmezse dönem + çalışma takvimi programı bulunur, yoksa oluşturulur.
    """
    version_id = request.data.get('version_id')
    classroom_id = request.data.get('classroom_id')
    term_id = request.data.get('term_id')
    weekly_cycle_id = request.data.get('weekly_cycle_id')
    if not classroom_id:
        return Response(
            {'error': 'classroom_id zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not version_id and not (term_id and weekly_cycle_id):
        return Response(
            {'error': 'version_id veya (term_id + weekly_cycle_id) zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        classroom_id = int(classroom_id)
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz classroom_id.'}, status=status.HTTP_400_BAD_REQUEST)

    _, _, gate_err = gate_sinif_drf(request, classroom_id)
    if gate_err:
        return gate_err

    if version_id:
        try:
            version_id = int(version_id)
        except (TypeError, ValueError):
            return Response({'error': 'Geçersiz version_id.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            version = ScheduleVersion.objects.select_related('schedule_template', 'term').get(
                pk=version_id,
            )
        except ScheduleVersion.DoesNotExist:
            return Response({'error': 'Program bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        _, _, gate_err = gate_schedule_template_drf(request, version.schedule_template_id)
        if gate_err:
            return gate_err
    else:
        from apps.academic.interfaces.sube_context import gate_term_drf

        try:
            term_id = int(term_id)
            weekly_cycle_id = int(weekly_cycle_id)
        except (TypeError, ValueError):
            return Response(
                {'error': 'Geçersiz term_id veya weekly_cycle_id.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        _, term, gate_err = gate_term_drf(request, term_id)
        if gate_err:
            return gate_err
        _, weekly_cycle, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
        if gate_err:
            return gate_err
        try:
            version = ScheduleVersion.resolve_default(term=term, weekly_cycle=weekly_cycle)
        except ValueError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        _, _, gate_err = gate_schedule_template_drf(request, version.schedule_template_id)
        if gate_err:
            return gate_err

    if version.is_locked:
        return Response(
            {'error': 'Program kilitli; iskelet oluşturulamaz.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if version.term_id and version.term.schedule_locked:
        return Response(
            {'error': 'Dönem programı kilitli; iskelet oluşturulamaz.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        result = ensure_version_classroom_grid(
            schedule_version_id=version.id,
            classroom_id=int(classroom_id),
        )
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception:
        logger.exception('grid_ensure_version_api failed')
        return Response(
            {'error': 'Grid iskeleti oluşturulurken bir hata oluştu.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'schedule_version_id': result.schedule_version_id,
        'classroom_id': result.classroom_id,
        'created_count': result.created_count,
        'existing_count': result.existing_count,
        'total_cells': result.total_cells,
        'message': (
            f'{result.created_count} hücre oluşturuldu, '
            f'{result.existing_count} hücre zaten vardı.'
        ),
    }, status=status.HTTP_201_CREATED if result.created_count else status.HTTP_200_OK)


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def grid_unbind_classroom_api(request):
    """
    POST /api/academic/program-grid/unbind-classroom/

    Body: {
      "classroom_id": 1,
      "term_id": 2,
      "weekly_cycle_id": 3,
      "force": false
    }

    Sınıfı seçili dönem + çalışma takviminden ayırır (aktif grid hücrelerini
    pasife alır). Dolu hücre varsa force=true gerekir.
    """
    classroom_id = request.data.get('classroom_id')
    term_id = request.data.get('term_id')
    weekly_cycle_id = request.data.get('weekly_cycle_id')
    version_id = request.data.get('version_id')
    force = bool(request.data.get('force'))
    if not classroom_id:
        return Response(
            {'error': 'classroom_id zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not version_id and not (term_id and weekly_cycle_id):
        return Response(
            {'error': 'version_id veya (term_id + weekly_cycle_id) zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        classroom_id = int(classroom_id)
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz classroom_id.'}, status=status.HTTP_400_BAD_REQUEST)

    _, _, gate_err = gate_sinif_drf(request, classroom_id)
    if gate_err:
        return gate_err

    if version_id:
        try:
            version_id = int(version_id)
        except (TypeError, ValueError):
            return Response({'error': 'Geçersiz version_id.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            version = ScheduleVersion.objects.select_related('schedule_template', 'term').get(
                pk=version_id,
            )
        except ScheduleVersion.DoesNotExist:
            return Response({'error': 'Program bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    else:
        from apps.academic.interfaces.sube_context import gate_term_drf

        try:
            term_id = int(term_id)
            weekly_cycle_id = int(weekly_cycle_id)
        except (TypeError, ValueError):
            return Response(
                {'error': 'Geçersiz term_id veya weekly_cycle_id.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        _, term, gate_err = gate_term_drf(request, term_id)
        if gate_err:
            return gate_err
        _, weekly_cycle, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
        if gate_err:
            return gate_err
        version = ScheduleVersion.resolve_default(
            term=term, weekly_cycle=weekly_cycle, create=False,
        )
        if version is None:
            return Response(
                {
                    'schedule_version_id': None,
                    'classroom_id': classroom_id,
                    'cell_count': 0,
                    'filled_count': 0,
                    'deactivated_count': 0,
                    'message': 'Bu sınıf bu takvime bağlı değil.',
                }
            )

    _, _, gate_err = gate_schedule_template_drf(request, version.schedule_template_id)
    if gate_err:
        return gate_err

    if version.is_locked:
        return Response(
            {'error': 'Program kilitli; bağ ayrılamaz.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if version.term_id and version.term.schedule_locked:
        return Response(
            {'error': 'Dönem programı kilitli; bağ ayrılamaz.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        result = unbind_classroom_calendar_grid(
            schedule_version_id=version.id,
            classroom_id=int(classroom_id),
            force=force,
        )
    except CalendarUnbindNeedsConfirm as e:
        return Response(
            {
                'error': str(e),
                'requires_confirm': True,
                'filled_count': e.filled_count,
                'cell_count': e.cell_count,
            },
            status=status.HTTP_409_CONFLICT,
        )
    except Exception:
        logger.exception('grid_unbind_classroom_api failed')
        return Response(
            {'error': 'Sınıf takvim bağı ayrılırken bir hata oluştu.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'schedule_version_id': result.schedule_version_id,
        'classroom_id': result.classroom_id,
        'cell_count': result.cell_count,
        'filled_count': result.filled_count,
        'deactivated_count': result.deactivated_count,
        'message': (
            f'{result.deactivated_count} hücre kaldırıldı.'
            if result.deactivated_count
            else 'Bu sınıf bu takvime bağlı değil.'
        ),
    })


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_fill_api(request, pk):
    """
    POST /api/academic/program-grid/cells/<id>/fill/

    Body: { "class_lesson_plan_id": 1, "ogretmen_id": 1?, "notes": "..."? }
    """
    try:
        cell = ProgramGridCell.objects.select_related(
            'schedule_version__schedule_template',
        ).get(pk=pk, is_active=True)
    except ProgramGridCell.DoesNotExist:
        return Response({'error': 'Hücre bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    if cell.schedule_version_id:
        _, _, gate_err = gate_schedule_template_drf(
            request, cell.schedule_version.schedule_template_id,
        )
        if gate_err:
            return gate_err
    else:
        _, _, gate_err = gate_weekly_cycle_drf(request, cell.weekly_cycle_id)
        if gate_err:
            return gate_err

    plan_id = request.data.get('class_lesson_plan_id')
    if not plan_id:
        return Response(
            {'error': 'class_lesson_plan_id zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        plan_id = int(plan_id)
    except (TypeError, ValueError):
        return Response(
            {'error': 'Geçersiz class_lesson_plan_id.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    raw_teacher_id = request.data.get('ogretmen_id')
    parsed_teacher_id = None
    if raw_teacher_id not in (None, ''):
        try:
            parsed_teacher_id = int(raw_teacher_id)
        except (TypeError, ValueError):
            return Response(
                {'error': 'Geçersiz ogretmen_id.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

    resolve_conflicts = bool(request.data.get('resolve_conflicts'))
    cleared_conflicts: list[dict] = []
    try:
        updated = fill_cell(
            cell_id=pk,
            class_lesson_plan_id=plan_id,
            ogretmen_id=parsed_teacher_id,
            notes=request.data.get('notes'),
            resolve_conflicts=resolve_conflicts,
            cleared_out=cleared_conflicts,
        )
    except ManualPlacementError as e:
        return Response(
            {
                'error': e.message,
                'field': e.field,
                **({'conflicts': e.conflicts} if e.conflicts else {}),
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    from apps.academic.services.teacher_availability_service import (
        evaluate_cells_teacher_warnings,
    )
    payload = _serialize_placement_cell(updated)
    warnings = evaluate_cells_teacher_warnings([updated]).get(updated.id, [])
    if warnings:
        payload['warnings'] = warnings
    if cleared_conflicts:
        payload['cleared_conflicts'] = cleared_conflicts
    return Response(payload)


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_clear_api(request, pk):
    """
    POST /api/academic/program-grid/cells/<id>/clear/
    """
    try:
        cell = ProgramGridCell.objects.select_related(
            'schedule_version__schedule_template',
        ).get(pk=pk, is_active=True)
    except ProgramGridCell.DoesNotExist:
        return Response({'error': 'Hücre bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    if cell.schedule_version_id:
        _, _, gate_err = gate_schedule_template_drf(
            request, cell.schedule_version.schedule_template_id,
        )
        if gate_err:
            return gate_err
    else:
        _, _, gate_err = gate_weekly_cycle_drf(request, cell.weekly_cycle_id)
        if gate_err:
            return gate_err

    try:
        updated = clear_cell(cell_id=pk)
    except ManualPlacementError as e:
        return Response(
            {'error': e.message, 'field': e.field},
            status=status.HTTP_400_BAD_REQUEST,
        )

    from apps.academic.services.teacher_availability_service import (
        evaluate_cells_teacher_warnings,
    )
    payload = _serialize_placement_cell(updated)
    warnings = evaluate_cells_teacher_warnings([updated]).get(updated.id, [])
    if warnings:
        payload['warnings'] = warnings
    return Response(payload)


def _resolve_schedule_version(request):
    version_id = request.data.get('version_id')
    term_id = request.data.get('term_id')
    weekly_cycle_id = request.data.get('weekly_cycle_id')
    if version_id:
        try:
            return ScheduleVersion.objects.select_related('schedule_template', 'term').get(
                pk=int(version_id),
            ), None
        except (ScheduleVersion.DoesNotExist, TypeError, ValueError):
            return None, Response({'error': 'Program bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    if not (term_id and weekly_cycle_id):
        return None, Response(
            {'error': 'version_id veya (term_id + weekly_cycle_id) zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    from apps.academic.domain.weekly_cycle import WeeklyCycle
    from apps.term.domain.models import Term

    try:
        term = Term.objects.select_related('egitim_yili').get(pk=int(term_id))
        weekly_cycle = WeeklyCycle.objects.get(pk=int(weekly_cycle_id))
    except (Term.DoesNotExist, WeeklyCycle.DoesNotExist, TypeError, ValueError):
        return None, Response(
            {'error': 'Dönem veya çalışma takvimi bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND,
        )
    version = ScheduleVersion.resolve_default(term=term, weekly_cycle=weekly_cycle, create=False)
    if version is None:
        return None, Response({'error': 'Program bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    return version, None


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_clear_placements_api(request):
    """
    POST /api/academic/program-grid/clear-placements/
    Body: { term_id, weekly_cycle_id, classroom_id?, classroom_ids? }
    """
    version, err = _resolve_schedule_version(request)
    if err:
        return err

    _, _, gate_err = gate_schedule_template_drf(request, version.schedule_template_id)
    if gate_err:
        return gate_err

    classroom_ids_raw = request.data.get('classroom_ids')
    classroom_ids = None
    classroom_id = None
    if classroom_ids_raw is not None:
        if not isinstance(classroom_ids_raw, list):
            return Response({'error': 'classroom_ids liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
        parsed_ids: list[int] = []
        seen_ids: set[int] = set()
        for raw in classroom_ids_raw:
            try:
                cid = int(raw)
            except (TypeError, ValueError):
                return Response({'error': 'Geçersiz sınıf listesi.'}, status=status.HTTP_400_BAD_REQUEST)
            if cid not in seen_ids:
                seen_ids.add(cid)
                _, _, gate_err = gate_sinif_drf(request, cid)
                if gate_err:
                    return gate_err
                parsed_ids.append(cid)
        classroom_ids = parsed_ids
    else:
        classroom_id_raw = request.data.get('classroom_id')
        if classroom_id_raw not in (None, ''):
            try:
                classroom_id = int(classroom_id_raw)
            except (TypeError, ValueError):
                return Response({'error': 'Geçersiz sınıf.'}, status=status.HTTP_400_BAD_REQUEST)
            _, _, gate_err = gate_sinif_drf(request, classroom_id)
            if gate_err:
                return gate_err

    try:
        result = clear_placements(
            schedule_version_id=version.id,
            classroom_id=classroom_id,
            classroom_ids=classroom_ids,
        )
    except ManualPlacementError as e:
        return Response(
            {'error': e.message, 'field': e.field},
            status=status.HTTP_400_BAD_REQUEST,
        )

    return Response({
        'schedule_version_id': version.id,
        'classroom_id': classroom_id,
        **result,
    })


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_restore_placements_api(request):
    """
    POST /api/academic/program-grid/restore-placements/
    Body: {
      term_id,
      items: [{ cell_id, class_lesson_plan_id }],
      clear_cell_ids?: number[],
      clear_version_id?: number,
      clear_classroom_ids?: number[],
      clear_all_in_version?: boolean
    }
    """
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err

    try:
        term_id = int(request.data.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

    from apps.academic.interfaces.sube_context import gate_term_drf
    _, _, gate_err = gate_term_drf(request, term_id)
    if gate_err:
        return gate_err

    raw_items = request.data.get('items') or []
    if not isinstance(raw_items, list):
        return Response({'error': 'items liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
    items: list[dict] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            return Response({'error': 'Geçersiz öğe.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            items.append({
                'cell_id': int(raw.get('cell_id')),
                'class_lesson_plan_id': int(raw.get('class_lesson_plan_id')),
            })
        except (TypeError, ValueError):
            return Response({'error': 'Geçersiz hücre veya plan kimliği.'}, status=status.HTTP_400_BAD_REQUEST)

    raw_clear_cells = request.data.get('clear_cell_ids') or []
    if not isinstance(raw_clear_cells, list):
        return Response({'error': 'clear_cell_ids liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        clear_cell_ids = [int(cid) for cid in raw_clear_cells]
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz hücre kimliği.'}, status=status.HTTP_400_BAD_REQUEST)

    clear_version_id = request.data.get('clear_version_id')
    if clear_version_id not in (None, ''):
        try:
            clear_version_id = int(clear_version_id)
        except (TypeError, ValueError):
            return Response({'error': 'Geçersiz program kimliği.'}, status=status.HTTP_400_BAD_REQUEST)
        ver = ScheduleVersion.objects.filter(pk=clear_version_id).first()
        if not ver:
            return Response({'error': 'Program bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        _, _, gate_err = gate_schedule_template_drf(request, ver.schedule_template_id)
        if gate_err:
            return gate_err
        if ver.term_id != term_id:
            return Response({'error': 'Program seçili döneme ait değil.'}, status=status.HTTP_400_BAD_REQUEST)
    else:
        clear_version_id = None

    raw_clear_classrooms = request.data.get('clear_classroom_ids')
    clear_classroom_ids = None
    if raw_clear_classrooms is not None:
        if not isinstance(raw_clear_classrooms, list):
            return Response({'error': 'clear_classroom_ids liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
        clear_classroom_ids = []
        for raw_cid in raw_clear_classrooms:
            try:
                cid = int(raw_cid)
            except (TypeError, ValueError):
                return Response({'error': 'Geçersiz sınıf kimliği.'}, status=status.HTTP_400_BAD_REQUEST)
            _, _, gate_err = gate_sinif_drf(request, cid)
            if gate_err:
                return gate_err
            clear_classroom_ids.append(cid)

    all_referenced_cell_ids = list({*(it['cell_id'] for it in items), *clear_cell_ids})
    if all_referenced_cell_ids:
        valid_count = ProgramGridCell.objects.filter(
            pk__in=all_referenced_cell_ids,
            is_active=True,
            sinif__sube_id=ctx['sube_id'],
            sinif__kurum_id=ctx['kurum_id'],
            schedule_version__term_id=term_id,
        ).count()
        if valid_count != len(all_referenced_cell_ids):
            return Response(
                {'error': 'Yetkisiz veya bulunamayan hücreler mevcut.'},
                status=status.HTTP_403_FORBIDDEN,
            )

    try:
        result = restore_placements(
            term_id=term_id,
            items=items,
            clear_cell_ids=clear_cell_ids,
            clear_version_id=clear_version_id,
            clear_classroom_ids=clear_classroom_ids,
            clear_all_in_version=bool(request.data.get('clear_all_in_version')),
        )
    except ManualPlacementError as e:
        return Response(
            {'error': e.message, 'field': e.field},
            status=status.HTTP_400_BAD_REQUEST,
        )

    return Response(result)


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cells_swap_api(request):
    """
    POST /api/academic/program-grid/cells/swap/
    Body: { "source_cell_id": 1, "target_cell_id": 2 }
    """
    source_id = request.data.get('source_cell_id')
    target_id = request.data.get('target_cell_id')
    if not source_id or not target_id:
        return Response(
            {'error': 'source_cell_id ve target_cell_id zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        source_id = int(source_id)
        target_id = int(target_id)
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz hücre kimliği.'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        source = ProgramGridCell.objects.select_related(
            'schedule_version__schedule_template',
        ).get(pk=source_id, is_active=True)
    except ProgramGridCell.DoesNotExist:
        return Response({'error': 'Kaynak hücre bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    if source.schedule_version_id:
        _, _, gate_err = gate_schedule_template_drf(
            request, source.schedule_version.schedule_template_id,
        )
        if gate_err:
            return gate_err
    else:
        _, _, gate_err = gate_weekly_cycle_drf(request, source.weekly_cycle_id)
        if gate_err:
            return gate_err

    try:
        target = ProgramGridCell.objects.select_related(
            'schedule_version__schedule_template',
        ).get(pk=target_id, is_active=True)
    except ProgramGridCell.DoesNotExist:
        return Response({'error': 'Hedef hücre bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    if target.schedule_version_id:
        _, _, gate_err = gate_schedule_template_drf(
            request, target.schedule_version.schedule_template_id,
        )
        if gate_err:
            return gate_err
    else:
        _, _, gate_err = gate_weekly_cycle_drf(request, target.weekly_cycle_id)
        if gate_err:
            return gate_err

    resolve_conflicts = bool(request.data.get('resolve_conflicts'))
    cleared_conflicts: list[dict] = []
    try:
        source_cell, target_cell = swap_cells(
            source_cell_id=source_id,
            target_cell_id=target_id,
            resolve_conflicts=resolve_conflicts,
            cleared_out=cleared_conflicts,
        )
    except ManualPlacementError as e:
        return Response(
            {
                'error': e.message,
                'field': e.field,
                **({'conflicts': e.conflicts} if e.conflicts else {}),
            },
            status=status.HTTP_400_BAD_REQUEST,
        )

    from apps.academic.services.teacher_availability_service import (
        evaluate_cells_teacher_warnings,
    )
    warnings_by_id = evaluate_cells_teacher_warnings([source_cell, target_cell])
    source_payload = _serialize_placement_cell(source_cell)
    target_payload = _serialize_placement_cell(target_cell)
    src_warnings = warnings_by_id.get(source_cell.id, [])
    tgt_warnings = warnings_by_id.get(target_cell.id, [])
    if src_warnings:
        source_payload['warnings'] = src_warnings
    if tgt_warnings:
        target_payload['warnings'] = tgt_warnings
    combined_warnings = []
    seen_warn = set()
    for w in (*src_warnings, *tgt_warnings):
        key = (w['type'], w['message'])
        if key not in seen_warn:
            seen_warn.add(key)
            combined_warnings.append(w)

    return Response({
        'source': source_payload,
        'target': target_payload,
        **({'warnings': combined_warnings} if combined_warnings else {}),
        **({'cleared_conflicts': cleared_conflicts} if cleared_conflicts else {}),
    })


# ============================================
# ProgramGridCell CRUD
# ============================================

@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_list_api(request):
    """
    Grid hücrelerini listele.
    
    Query params:
        - weekly_cycle_id (required)
        - status (optional): EMPTY, LOCKED, FILLED, etc.
    """
    cycle_id = request.query_params.get('weekly_cycle_id')
    if not cycle_id:
        return Response(
            {'detail': 'weekly_cycle_id parametresi zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST
        )
    
    _, _, gate_err = gate_weekly_cycle_drf(request, cycle_id)
    if gate_err:
        return gate_err
    
    queryset = ProgramGridCell.objects.filter(
        weekly_cycle_id=cycle_id
    ).select_related(
        'schedule_template', 'weekly_cycle', 'weekly_day', 'timeslot'
    ).order_by('weekly_day__order', 'timeslot__order')
    
    # Filter by status if provided
    cell_status = request.query_params.get('status')
    if cell_status:
        queryset = queryset.filter(status=cell_status)
    
    serializer = ProgramGridCellListSerializer(queryset, many=True)
    return Response(serializer.data)


@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_detail_api(request, pk):
    """
    Grid hücresi detayı.
    """
    try:
        cell = ProgramGridCell.objects.select_related(
            'schedule_template', 'weekly_cycle', 'weekly_day', 'timeslot'
        ).get(pk=pk)
    except ProgramGridCell.DoesNotExist:
        return Response(
            {'detail': 'Grid hücresi bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND
        )

    _, _, gate_err = gate_weekly_cycle_drf(request, cell.weekly_cycle_id)
    if gate_err:
        return gate_err
    
    serializer = ProgramGridCellSerializer(cell)
    return Response(serializer.data)


@csrf_exempt
@api_view(['PUT', 'PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_update_api(request, pk):
    """
    Grid hücresi güncelle.
    
    Örnek: Status değiştir, lesson/teacher/classroom ata.
    """
    try:
        cell = ProgramGridCell.objects.get(pk=pk)
    except ProgramGridCell.DoesNotExist:
        return Response(
            {'detail': 'Grid hücresi bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND
        )

    _, _, gate_err = gate_weekly_cycle_drf(request, cell.weekly_cycle_id)
    if gate_err:
        return gate_err
    
    # Update allowed fields (direct placement changes go through /fill/)
    from apps.academic.domain.program_grid_cell import CellStatus

    allowed_fields = ['status', 'notes', 'is_active']
    update_data = {k: v for k, v in request.data.items() if k in allowed_fields}
    if 'status' in update_data and update_data['status'] not in CellStatus.values:
        return Response(
            {'detail': 'Geçersiz hücre durumu.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    for field, value in update_data.items():
        setattr(cell, field, value)

    if update_data:
        cell.save(update_fields=list(update_data.keys()) + ['updated_at'])
    
    serializer = ProgramGridCellSerializer(cell)
    return Response(serializer.data)


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_cell_bulk_update_api(request):
    """
    Grid hücrelerini toplu güncelle.
    
    POST body:
    {
        "cell_ids": [1, 2, 3],
        "status": "LOCKED"
    }
    """
    cell_ids = request.data.get('cell_ids', [])
    new_status = request.data.get('status')

    if not isinstance(cell_ids, list) or not cell_ids:
        return Response(
            {'detail': 'cell_ids listesi zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST
        )
    try:
        cell_ids = [int(cid) for cid in cell_ids]
    except (TypeError, ValueError):
        return Response(
            {'detail': 'cell_ids yalnız tam sayı kimlikler içermelidir.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    if not new_status:
        return Response(
            {'detail': 'status alanı zorunludur.'},
            status=status.HTTP_400_BAD_REQUEST
        )

    from apps.academic.domain.program_grid_cell import CellStatus
    if new_status not in CellStatus.values:
        return Response(
            {'detail': 'Geçersiz hücre durumu.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if new_status == CellStatus.FILLED:
        return Response(
            {'detail': 'FILLED durumu toplu güncellemeyle atanamaz; /fill/ kullanın.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err

    target_qs = ProgramGridCell.objects.filter(
        id__in=cell_ids,
        is_active=True,
        schedule_template__kurum_id=ctx['kurum_id'],
        schedule_template__sube_id=ctx['sube_id'],
    )
    has_locked_version = target_qs.filter(schedule_version__is_locked=True).exists()
    has_locked_term = target_qs.filter(schedule_version__term__schedule_locked=True).exists()
    if has_locked_version or has_locked_term:
        return Response(
            {'detail': 'Kilitli program veya dönem hücreleri toplu güncellenemez.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    updated_count = target_qs.update(status=new_status)

    return Response({
        'updated_count': updated_count,
        'message': f'{updated_count} hücre güncellendi.'
    })


@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_fill_summary_api(request):
    """
    GET /api/academic/program-grid/fill-summary/?term_id=&weekly_cycle_id=
    Seçili saat programındaki tüm sınıfların dolu/toplam hücre sayıları.
    """
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err

    try:
        term_id = int(request.query_params.get('term_id'))
        weekly_cycle_id = int(request.query_params.get('weekly_cycle_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id ve weekly_cycle_id zorunludur.'}, status=400)

    from apps.academic.interfaces.sube_context import gate_term_drf

    _, _, gate_err = gate_term_drf(request, term_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
    if gate_err:
        return gate_err

    from apps.academic.services.manual_placement_service import get_fill_summary
    counts = get_fill_summary(
        term_id=term_id,
        weekly_cycle_id=weekly_cycle_id,
        sube_id=ctx['sube_id'],
    )
    return Response({'counts': counts})


@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_teacher_slot_preview_api(request):
    """
    GET /api/academic/program-grid/teacher-slot-preview/?term_id=&weekly_cycle_id=&classroom_id=&teacher_id=
    Seçili öğretmen için yerleştirmeden önce hücre bazlı çakışma ve uyarı önizlemesi.
    """
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err

    try:
        term_id = int(request.query_params.get('term_id'))
        weekly_cycle_id = int(request.query_params.get('weekly_cycle_id'))
        classroom_id = int(request.query_params.get('classroom_id'))
        teacher_id = int(request.query_params.get('teacher_id'))
    except (TypeError, ValueError):
        return Response(
            {'error': 'term_id, weekly_cycle_id, classroom_id ve teacher_id zorunludur.'},
            status=400,
        )

    from apps.academic.interfaces.sube_context import gate_term_drf
    from apps.personel.domain.models import Personel, PersonelGorevlendirme

    _, _, gate_err = gate_term_drf(request, term_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_sinif_drf(request, classroom_id)
    if gate_err:
        return gate_err

    teacher = Personel.objects.filter(pk=teacher_id, kurum_id=ctx['kurum_id']).first()
    if not teacher:
        return Response({'error': 'Öğretmen bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    if teacher.sube_id not in (None, ctx['sube_id']):
        has_gorev = PersonelGorevlendirme.objects.filter(
            personel_id=teacher.id,
            kurum_id=ctx['kurum_id'],
            gorev_sube_id=ctx['sube_id'],
            aktif_mi=True,
        ).exists()
        if not has_gorev:
            return Response({'error': 'Öğretmen bu şubede görevli değil.'}, status=status.HTTP_403_FORBIDDEN)

    from apps.academic.services.manual_placement_service import get_teacher_slot_preview
    hints = get_teacher_slot_preview(
        term_id=term_id,
        weekly_cycle_id=weekly_cycle_id,
        classroom_id=classroom_id,
        teacher_id=teacher_id,
    )
    return Response({'cell_hints': hints})


@csrf_exempt
@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def program_grid_copy_placements_api(request):
    """
    POST /api/academic/program-grid/copy-placements/
    Body: { source_classroom_id, target_classroom_id, term_id, weekly_cycle_id, mode: 'fill_empty'|'replace' }
    """
    _, err = mandatory_academic_context_drf(request)
    if err:
        return err

    try:
        source_id = int(request.data.get('source_classroom_id'))
        target_id = int(request.data.get('target_classroom_id'))
        term_id = int(request.data.get('term_id'))
        weekly_cycle_id = int(request.data.get('weekly_cycle_id'))
    except (TypeError, ValueError):
        return Response(
            {'error': 'source_classroom_id, target_classroom_id, term_id ve weekly_cycle_id zorunludur.'},
            status=400,
        )

    from apps.academic.interfaces.sube_context import gate_term_drf

    _, _, gate_err = gate_term_drf(request, term_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_weekly_cycle_drf(request, weekly_cycle_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_sinif_drf(request, source_id)
    if gate_err:
        return gate_err
    _, _, gate_err = gate_sinif_drf(request, target_id)
    if gate_err:
        return gate_err

    mode = str(request.data.get('mode') or 'fill_empty')
    from apps.academic.services.manual_placement_service import copy_classroom_placements
    try:
        result = copy_classroom_placements(
            source_classroom_id=source_id,
            target_classroom_id=target_id,
            term_id=term_id,
            weekly_cycle_id=weekly_cycle_id,
            mode=mode,
        )
    except ManualPlacementError as e:
        return Response({'error': e.message, 'field': e.field}, status=400)

    return Response(result)
