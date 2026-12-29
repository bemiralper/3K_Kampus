"""Ders programı toplu dışa aktarma API."""
from __future__ import annotations

import logging

from django.views.decorators.csrf import csrf_exempt
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.authentication import SessionAuthentication
from apps.academic.interfaces.permissions import AcademicModulePermission
from rest_framework.response import Response

from apps.academic.interfaces.sube_context import (
    gate_sinif_drf,
    gate_term_drf,
    mandatory_academic_context_drf,
)
from apps.academic.services.schedule_export_service import (
    COLOR_BY_MODES,
    TEACHER_DISPLAY_MODES,
    ScheduleExportError,
    apply_lesson_display,
    apply_teacher_display,
    build_classroom_schedule_payload,
    build_teacher_schedule_payload,
    export_schedule_csv,
    export_schedule_pdf,
    export_schedule_xlsx,
)
from apps.sinif.domain.models import Sinif

logger = logging.getLogger(__name__)


@csrf_exempt
@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def schedule_export_api(request):
    """
    GET /api/academic/schedule/export/
    ?term_id=&version_id=&classroom_ids=1,2&all=1&teacher_id=
    &export_format=csv|xlsx|json|pdf&layout=stacked|per_class_sheet
    &teacher_display=full|initials|hidden
    &color_by=ders|ogretmen|none
    Not: DRF `format` query'si renderer seçimiyle çakışır; bu yüzden export_format kullanılır.
    """
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err

    try:
        term_id = int(request.query_params.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)

    _, _, gate_err = gate_term_drf(request, term_id)
    if gate_err:
        return gate_err

    version_id = request.query_params.get('version_id')
    try:
        version_id = int(version_id) if version_id else None
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz program bilgisi.'}, status=400)

    teacher_id_raw = request.query_params.get('teacher_id')
    try:
        teacher_id = int(teacher_id_raw) if teacher_id_raw else None
    except (TypeError, ValueError):
        return Response({'error': 'Geçersiz teacher_id.'}, status=400)

    all_flag = str(request.query_params.get('all') or '').lower() in ('1', 'true', 'yes')
    ids_raw = request.query_params.get('classroom_ids') or ''
    classroom_ids: list[int] = []

    if teacher_id:
        from apps.personel.domain.models import Personel, PersonelGorevlendirme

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
    else:
        if all_flag:
            classroom_ids = list(
                Sinif.objects.filter(
                    kurum_id=ctx['kurum_id'],
                    sube_id=ctx['sube_id'],
                    aktif_mi=True,
                ).order_by('ad').values_list('id', flat=True)
            )
        else:
            try:
                classroom_ids = [int(x) for x in ids_raw.split(',') if x.strip()]
            except ValueError:
                return Response({'error': 'Geçersiz classroom_ids.'}, status=400)

        if not classroom_ids:
            return Response({'error': 'En az bir sınıf seçin veya all=1 kullanın.'}, status=400)

        for cid in classroom_ids:
            _, _, gate_err = gate_sinif_drf(request, cid)
            if gate_err:
                return gate_err

    fmt = (
        request.query_params.get('export_format')
        or request.query_params.get('file_format')
        or 'xlsx'
    ).lower()
    raw_layout = (request.query_params.get('layout') or '').lower()
    layout = raw_layout if raw_layout in ('stacked', 'per_class_sheet') else 'stacked'
    pdf_layout = raw_layout if raw_layout in ('stacked', 'per_class_sheet') else 'per_class_sheet'

    teacher_display = (request.query_params.get('teacher_display') or 'full').lower()
    if teacher_display not in TEACHER_DISPLAY_MODES:
        teacher_display = 'full'

    color_by = (request.query_params.get('color_by') or 'ders').lower()
    if color_by not in COLOR_BY_MODES:
        color_by = 'ders'

    hide_lesson_numbers = str(request.query_params.get('hide_lesson_numbers') or '').lower() in (
        '1', 'true', 'yes',
    )

    try:
        if teacher_id:
            payload = build_teacher_schedule_payload(
                term_id=term_id,
                teacher_id=teacher_id,
                sube_id=ctx['sube_id'],
                version_id=version_id,
            )
        else:
            payload = build_classroom_schedule_payload(
                term_id=term_id,
                version_id=version_id,
                classroom_ids=classroom_ids,
                sube_id=ctx['sube_id'],
            )
        payload = apply_lesson_display(payload, hide_numbers=hide_lesson_numbers)
        payload = apply_teacher_display(payload, teacher_display)
    except ScheduleExportError as e:
        return Response({'error': e.message, 'field': e.field}, status=400)

    # Content-Disposition başlığı ASCII kalmalı; tarayıcılar UTF-8 MIME
    # encoded filename değerlerini farklı yorumlayabiliyor.
    groups = payload.get('groups') or []
    today = f'{timezone.localdate():%d.%m.%Y}'
    if teacher_id:
        teacher_name = (groups[0].get('classroom_name') if groups else '') or 'Ogretmen'
        filename = f'Ogretmen Programi {teacher_name} {today}'
    elif len(groups) == 1:
        filename = f"Sinif Programi {groups[0].get('classroom_name') or 'Sinif'} {today}"
    else:
        filename = f'Sinif Programlari ({len(groups)}) {today}'

    if fmt == 'json':
        return Response(payload)

    if fmt == 'csv':
        return export_schedule_csv(payload, filename=filename)

    if fmt == 'xlsx':
        return export_schedule_xlsx(
            payload, filename=filename, layout=layout, color_by=color_by,
        )

    if fmt == 'pdf':
        try:
            return export_schedule_pdf(
                payload, filename=filename, color_by=color_by, layout=pdf_layout,
            )
        except Exception:
            logger.exception('schedule_export_api PDF export failed')
            return Response({'error': 'PDF oluşturulamadı.'}, status=500)

    return Response({'error': 'export_format csv, xlsx, json veya pdf olmalı.'}, status=400)
