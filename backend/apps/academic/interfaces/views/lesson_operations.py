"""
Ders Operasyonları API — oturum, yoklama, ücret, revizyon.
"""
from __future__ import annotations

import logging
from datetime import date, timedelta
from django.utils import timezone

from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.authentication import SessionAuthentication
from apps.academic.interfaces.permissions import (
    AcademicModulePermission,
    ClassPeriodAttendancePermission,
    user_can_access_classroom_attendance,
    user_can_write_academic,
)
from apps.academic.interfaces.teacher_write_scope import (
    owns_session,
    teacher_personel_id,
    user_administers_academic,
)
from rest_framework.response import Response

from apps.academic.interfaces.sube_context import (
    assert_academic_sube_access_drf,
    gate_lesson_session_drf,
    gate_sinif_drf,
    gate_term_drf,
    mandatory_academic_context_drf,
)
from apps.academic.services.lesson_session_service import (
    LessonSessionError,
    create_session,
    get_or_build_student_roster,
    list_change_logs,
    list_sessions,
    materialize_sessions_for_date,
    pay_summary,
    save_student_attendance,
    serialize_session,
    set_teacher_attendance,
    teacher_attendance_summary,
    transition_session,
)
from apps.academic.domain.lesson_session import (
    LessonSession,
    SessionKind,
    SessionStatus,
    TeacherAttendanceStatus,
)
from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
from apps.academic.domain.class_period_attendance import (
    ClassPeriodAttendanceSession,
    ClassPeriodCode,
    ClassAttendanceNotifySource,
)
from apps.academic.services.class_period_attendance_service import (
    build_coach_period_attendance_context,
    build_coach_period_day_roster,
    export_coach_period_day_roster,
    get_or_build_period_roster,
    list_period_sessions_for_date,
    save_period_attendance,
    serialize_period_session,
)
from apps.academic.application.class_attendance_notify_service import (
    ClassAttendanceNotificationService,
)
from apps.personel.domain.models import Personel

logger = logging.getLogger(__name__)


def _parse_date(value, field='date'):
    if not value:
        return None
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise LessonSessionError(f'Geçersiz tarih ({field}). YYYY-MM-DD kullanın.', field) from exc


def _err(exc: LessonSessionError):
    body = {'error': exc.message}
    if exc.field:
        body['field'] = exc.field
    return Response(body, status=status.HTTP_400_BAD_REQUEST)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_materialize_api(request):
    """POST /api/academic/lesson-sessions/materialize/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.data.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    classroom_id = request.data.get('classroom_id')
    if classroom_id:
        _, sinif, class_gate = gate_sinif_drf(request, classroom_id)
        if class_gate:
            return class_gate
        if sinif.term_id and sinif.term_id != term_id:
            return Response({'error': 'Sınıf seçili döneme ait değil.'}, status=400)
    try:
        session_date = _parse_date(request.data.get('date') or timezone.localdate().isoformat())
        version_id = request.data.get('version_id')
        weekly_cycle_id = request.data.get('weekly_cycle_id')
        scope_teacher = None
        if not user_administers_academic(request.user):
            scope_teacher = teacher_personel_id(request.user)
            if not scope_teacher:
                return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)
        result = materialize_sessions_for_date(
            term_id=term_id,
            session_date=session_date,
            version_id=int(version_id) if version_id else None,
            weekly_cycle_id=int(weekly_cycle_id) if weekly_cycle_id else None,
            classroom_id=int(classroom_id) if classroom_id else None,
            sube_id=ctx['sube_id'],
            user=request.user,
            ogretmen_id=scope_teacher,
        )
        return Response(result, status=status.HTTP_201_CREATED if result['created_count'] else status.HTTP_200_OK)
    except LessonSessionError as e:
        return _err(e)
    except Exception:
        logger.exception('lesson_session_materialize_api')
        return Response(
            {'error': 'Oturumlar üretilirken hata oluştu. Tekrar deneyin.'},
            status=500,
        )


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_list_api(request):
    """GET /api/academic/lesson-sessions/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.query_params.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate

    try:
        rows = list_sessions(
            term_id=term_id,
            session_date=_parse_date(request.query_params.get('date'), 'date'),
            date_from=_parse_date(request.query_params.get('date_from'), 'date_from'),
            date_to=_parse_date(request.query_params.get('date_to'), 'date_to'),
            version_id=int(request.query_params['version_id']) if request.query_params.get('version_id') else None,
            classroom_id=int(request.query_params['classroom_id']) if request.query_params.get('classroom_id') else None,
            teacher_id=int(request.query_params['teacher_id']) if request.query_params.get('teacher_id') else None,
            session_kind=request.query_params.get('session_kind') or None,
            status=request.query_params.get('status') or None,
            sube_id=ctx['sube_id'],
        )
        return Response({'sessions': rows, 'count': len(rows)})
    except LessonSessionError as e:
        return _err(e)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_create_api(request):
    """POST /api/academic/lesson-sessions/create/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    data = dict(request.data)
    try:
        term_id = int(data.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    if data.get('sinif_id'):
        _, sinif, gate = gate_sinif_drf(request, data['sinif_id'])
        if gate:
            return gate
        if sinif.term_id and sinif.term_id != term_id:
            return Response({'error': 'Sınıf seçili döneme ait değil.'}, status=400)
    if not user_administers_academic(request.user):
        personel_id = teacher_personel_id(request.user)
        try:
            requested = int(data.get('ogretmen_id'))
        except (TypeError, ValueError):
            requested = None
        if not personel_id or requested != personel_id:
            return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)
    try:
        session = create_session(data=data, user=request.user)
        session = LessonSession.objects.select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student',
        ).get(pk=session.id)
        return Response(serialize_session(session), status=status.HTTP_201_CREATED)
    except LessonSessionError as e:
        return _err(e)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_create_batch_api(request):
    """POST /api/academic/lesson-sessions/create-batch/

    Birden fazla ek/telafi dersini atomik oluşturur.
    İki biçim desteklenir:
      - `entries`: [{ session_date, start_time, end_time, timeslot_id? }, ...] (manuel tarih/saat)
      - `timeslot_ids`: [id, ...] + ortak `session_date` (eski şablon bazlı biçim)
    """
    from django.db import transaction

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    data = dict(request.data)
    raw_entries = data.get('entries')
    raw_slots = data.get('timeslot_ids')

    batch_items: list[dict] = []
    if isinstance(raw_entries, list) and raw_entries:
        if len(raw_entries) > 12:
            return Response({'error': 'Tek seferde en fazla 12 ders eklenebilir.'}, status=400)
        for item in raw_entries:
            if not isinstance(item, dict):
                return Response({'error': 'Geçersiz ders satırı.'}, status=400)
            s_date = item.get('session_date') or data.get('session_date')
            s_start = item.get('start_time')
            s_end = item.get('end_time')
            if not s_date or not s_start or not s_end:
                return Response({'error': 'Her ders satırında tarih, başlangıç ve bitiş saati zorunludur.'}, status=400)
            entry_payload = {
                'session_date': str(s_date),
                'start_time': str(s_start)[:5],
                'end_time': str(s_end)[:5],
            }
            if item.get('timeslot_id'):
                entry_payload['timeslot_id'] = int(item['timeslot_id'])
            batch_items.append(entry_payload)
    elif isinstance(raw_slots, list) and raw_slots:
        if len(raw_slots) > 12:
            return Response({'error': 'Tek seferde en fazla 12 ders eklenebilir.'}, status=400)
        try:
            batch_items = [{'timeslot_id': int(sid)} for sid in raw_slots]
        except (TypeError, ValueError):
            return Response({'error': 'Ders saati kimliği geçersiz.'}, status=400)
    else:
        return Response({'error': 'En az bir ders saati seçin.'}, status=400)

    try:
        term_id = int(data.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    if data.get('sinif_id'):
        _, sinif, gate = gate_sinif_drf(request, data['sinif_id'])
        if gate:
            return gate
        if sinif.term_id and sinif.term_id != term_id:
            return Response({'error': 'Sınıf seçili döneme ait değil.'}, status=400)
    if not user_administers_academic(request.user):
        personel_id = teacher_personel_id(request.user)
        try:
            requested = int(data.get('ogretmen_id'))
        except (TypeError, ValueError):
            requested = None
        if not personel_id or requested != personel_id:
            return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)

    raw_replaces_ids = data.get('replaces_session_ids')
    replaces_ids: list[int] = []
    if isinstance(raw_replaces_ids, list) and raw_replaces_ids:
        try:
            seen_rep: set[int] = set()
            for rid in raw_replaces_ids:
                val = int(rid)
                if val not in seen_rep:
                    seen_rep.add(val)
                    replaces_ids.append(val)
        except (TypeError, ValueError):
            return Response({'error': 'Telafi edilecek ders kimliği geçersiz.'}, status=400)

    created_ids: list[int] = []
    try:
        with transaction.atomic():
            for idx, entry in enumerate(batch_items):
                payload = {**data, **entry}
                payload.pop('timeslot_ids', None)
                payload.pop('entries', None)
                payload.pop('replaces_session_ids', None)
                if replaces_ids:
                    if idx < len(replaces_ids):
                        payload['replaces_session_id'] = replaces_ids[idx]
                    else:
                        payload.pop('replaces_session_id', None)
                if 'timeslot_id' not in entry:
                    payload.pop('timeslot_id', None)
                created = create_session(data=payload, user=request.user)
                created_ids.append(created.id)
    except (TypeError, ValueError):
        return Response({'error': 'Ders saati kimliği geçersiz.'}, status=400)
    except LessonSessionError as e:
        return _err(e)

    qs = LessonSession.objects.filter(id__in=created_ids).select_related(
        'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student', 'replaces_session',
    ).order_by('session_date', 'start_time', 'id')
    return Response(
        {'sessions': [serialize_session(s) for s in qs], 'count': len(created_ids)},
        status=status.HTTP_201_CREATED,
    )


def _tr_lower(text: str) -> str:
    return (text or '').replace('İ', 'i').replace('I', 'ı').lower()


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_makeup_candidates_api(request):
    """GET /api/academic/lesson-sessions/makeup-candidates/?term_id=&sinif_id=

    Seçili sınıfta henüz telafisi planlanmamış `Gelmedi` veya `Tatil` derslerini döndürür.
    Opsiyonel filtreler: `q`, `ders_id`, `reason` (`absent`|`holiday`), `date_from`, `date_to`, `limit` (varsayılan 30, maks 100).
    """
    from apps.academic.services.lesson_session_service import get_holiday_name_map

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.query_params.get('term_id'))
        sinif_id = int(request.query_params.get('sinif_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id ve sinif_id zorunludur.'}, status=400)
    _, term, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    _, sinif, sinif_gate = gate_sinif_drf(request, sinif_id)
    if sinif_gate:
        return sinif_gate

    q_raw = (request.query_params.get('q') or '').strip()
    q_norm = _tr_lower(q_raw)
    reason_filter = (request.query_params.get('reason') or '').strip().lower()
    ders_filter = None
    if request.query_params.get('ders_id'):
        try:
            ders_filter = int(request.query_params.get('ders_id'))
        except (TypeError, ValueError):
            ders_filter = None
    try:
        limit = max(1, min(int(request.query_params.get('limit') or 30), 100))
    except (TypeError, ValueError):
        limit = 30
    try:
        date_from = date.fromisoformat(request.query_params['date_from']) if request.query_params.get('date_from') else None
    except ValueError:
        date_from = None
    try:
        date_to = date.fromisoformat(request.query_params['date_to']) if request.query_params.get('date_to') else None
    except ValueError:
        date_to = None

    today = timezone.localdate()
    effective_to = min(date_to, today) if date_to else today
    holiday_map = get_holiday_name_map(
        kurum_id=term.kurum_id,
        sube_id=sinif.sube_id or ctx['sube_id'],
        date_from=date_from or term.start_date or (today - timedelta(days=365)),
        date_to=effective_to,
    )
    already_made_up = set(
        LessonSession.objects.filter(
            term_id=term_id,
            sinif_id=sinif_id,
            session_kind=SessionKind.MAKEUP,
            is_active=True,
            replaces_session_id__isnull=False,
        ).exclude(status=SessionStatus.CANCELLED).values_list('replaces_session_id', flat=True)
    )

    qs = (
        LessonSession.objects.filter(
            term_id=term_id,
            sinif_id=sinif_id,
            session_kind=SessionKind.REGULAR,
            is_active=True,
            session_date__lte=effective_to,
        )
        .exclude(status=SessionStatus.CANCELLED)
        .select_related('ders', 'ogretmen', 'substitute_ogretmen', 'sinif', 'timeslot')
        .order_by('-session_date', 'start_time', 'id')
    )
    if ders_filter:
        qs = qs.filter(ders_id=ders_filter)
    if date_from:
        qs = qs.filter(session_date__gte=date_from)

    all_matching = []
    absent_count = 0
    substitute_count = 0
    holiday_count = 0
    dismissed_count = 0
    only_dismissed = str(request.query_params.get('only_dismissed') or '').strip() in ('1', 'true', 'yes')
    for s in qs:
        if s.id in already_made_up:
            continue
        holiday_name = holiday_map.get(s.session_date)
        reason_code = None
        reason_label = None
        if s.teacher_attendance == TeacherAttendanceStatus.ABSENT:
            reason_code = 'absent'
            reason_label = 'Gelmedi'
        elif s.teacher_attendance == TeacherAttendanceStatus.SUBSTITUTE:
            reason_code = 'substitute'
            sub_name = f'{s.substitute_ogretmen.ad} {s.substitute_ogretmen.soyad}'.strip() if s.substitute_ogretmen_id else ''
            reason_label = f'Yedek ({sub_name})' if sub_name else 'Yedek'
        elif holiday_name and s.teacher_attendance == TeacherAttendanceStatus.PENDING:
            reason_code = 'holiday'
            reason_label = f'Tatil ({holiday_name})'
        if not reason_code:
            continue

        if s.makeup_dismissed:
            dismissed_count += 1
            if not only_dismissed:
                continue
        elif only_dismissed:
            continue

        ders_name = s.ders.ad if s.ders_id else ''
        ogretmen_name = f'{s.ogretmen.ad} {s.ogretmen.soyad}'.strip() if s.ogretmen_id else ''
        dot_date = s.session_date.strftime('%d.%m.%Y')
        iso_date = s.session_date.isoformat()
        if q_norm:
            haystack = _tr_lower(f'{ders_name} {ogretmen_name} {s.notes or ""} {dot_date} {iso_date} {reason_label}')
            if q_norm not in haystack:
                continue

        if reason_code == 'absent':
            absent_count += 1
        elif reason_code == 'substitute':
            substitute_count += 1
        else:
            holiday_count += 1

        if not only_dismissed and reason_filter in ('absent', 'substitute', 'holiday') and reason_code != reason_filter:
            continue

        all_matching.append({
            'id': s.id,
            'session_date': iso_date,
            'start_time': s.start_time.strftime('%H:%M') if s.start_time else None,
            'end_time': s.end_time.strftime('%H:%M') if s.end_time else None,
            'timeslot_id': s.timeslot_id,
            'ders_id': s.ders_id,
            'ders_name': ders_name,
            'ogretmen_id': s.ogretmen_id,
            'ogretmen_name': ogretmen_name,
            'sinif_id': s.sinif_id,
            'sinif_name': s.sinif.ad if s.sinif_id else '',
            'reason_code': reason_code,
            'reason': reason_label,
            'notes': s.notes or '',
            'makeup_dismissed': bool(s.makeup_dismissed),
        })

    total_count = len(all_matching)
    sliced = all_matching[:limit]
    return Response({
        'candidates': sliced,
        'count': len(sliced),
        'total_count': total_count,
        'absent_count': absent_count,
        'substitute_count': substitute_count,
        'holiday_count': holiday_count,
        'dismissed_count': dismissed_count,
        'has_more': total_count > len(sliced),
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_makeup_dismiss_api(request, pk):
    """POST /api/academic/lesson-sessions/<id>/makeup-dismiss/

    Gelmedi veya tatil dersini telafi kuyruğundan çıkarır veya geri alır.
    Body: `{ "dismissed": true | false }`
    """
    _, session, err = gate_lesson_session_drf(request, pk)
    if err:
        return err
    if not user_administers_academic(request.user) and not owns_session(request.user, session):
        return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)
    raw = request.data.get('dismissed', True)
    dismissed = raw if isinstance(raw, bool) else str(raw).strip().lower() in ('1', 'true', 'yes')
    session.makeup_dismissed = dismissed
    session.save(update_fields=['makeup_dismissed', 'updated_at'])
    session = LessonSession.objects.select_related(
        'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student',
    ).get(pk=session.id)
    return Response(serialize_session(session))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_detail_api(request, pk):
    ctx, session, err = gate_lesson_session_drf(request, pk)
    if err:
        return err
    data = serialize_session(session)
    data['roster'] = get_or_build_student_roster(session)
    return Response(data)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_session_action_api(request, pk, action):
    """POST .../lesson-sessions/<id>/<action>/  action in start|complete|cancel|no_show"""
    _, session, err = gate_lesson_session_drf(request, pk)
    if err:
        return err
    if not owns_session(request.user, session):
        return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)
    try:
        session = transition_session(
            session_id=pk,
            action=action,
            user=request.user,
            cancel_reason=request.data.get('cancel_reason') or '',
        )
        session = LessonSession.objects.select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student', 'replaces_session',
        ).get(pk=session.id)
        return Response(serialize_session(session))
    except LessonSessionError as e:
        return _err(e)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_teacher_attendance_api(request, pk):
    _, session, err = gate_lesson_session_drf(request, pk)
    if err:
        return err
    if not owns_session(request.user, session):
        return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)
    try:
        session = set_teacher_attendance(
            session_id=pk,
            status=request.data.get('status'),
            substitute_ogretmen_id=request.data.get('substitute_ogretmen_id'),
            notes=request.data.get('notes'),
            user=request.user,
        )
        session = LessonSession.objects.select_related(
            'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student', 'replaces_session',
        ).get(pk=session.id)
        return Response(serialize_session(session))
    except LessonSessionError as e:
        return _err(e)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_bulk_teacher_attendance_api(request):
    """POST /api/academic/lesson-sessions/bulk-teacher-attendance/

    Birden fazla ders oturumuna atomik olarak aynı öğretmen yoklama durumunu uygular.
    Hem "Kalanları Geldi Onayla" hem "Hocanın bugünkü tüm derslerine uygula" için kullanılır.
    """
    from django.db import transaction
    from django.db.models import Q

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    raw_ids = request.data.get('session_ids')
    if not isinstance(raw_ids, list) or not raw_ids:
        return Response({'error': 'En az bir ders oturumu seçin.'}, status=400)
    if len(raw_ids) > 200:
        return Response({'error': 'Tek seferde en fazla 200 ders güncellenebilir.'}, status=400)
    try:
        session_ids = list(dict.fromkeys(int(x) for x in raw_ids))
    except (TypeError, ValueError):
        return Response({'error': 'Oturum kimliği geçersiz.'}, status=400)

    sessions = list(
        LessonSession.objects.filter(id__in=session_ids, is_active=True, term__kurum_id=ctx['kurum_id']).filter(
            Q(sinif__sube_id=ctx['sube_id']) | Q(sinif__isnull=True, term__sube_id=ctx['sube_id'])
        ).select_related('sinif', 'term')
    )
    if len(sessions) != len(session_ids):
        return Response({'error': 'Seçilen derslerden bazıları bulunamadı veya bu şubeye ait değil.'}, status=404)
    for s in sessions:
        if not owns_session(request.user, s):
            return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)

    target_status = request.data.get('status')
    substitute_id = request.data.get('substitute_ogretmen_id')
    notes = request.data.get('notes')

    updated_ids: list[int] = []
    try:
        with transaction.atomic():
            for sid in session_ids:
                updated = set_teacher_attendance(
                    session_id=sid,
                    status=target_status,
                    substitute_ogretmen_id=substitute_id,
                    notes=notes,
                    user=request.user,
                )
                updated_ids.append(updated.id)
    except LessonSessionError as e:
        return _err(e)

    qs = LessonSession.objects.filter(id__in=updated_ids).select_related(
        'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student', 'replaces_session',
    ).order_by('session_date', 'start_time', 'id')
    return Response({'sessions': [serialize_session(s) for s in qs], 'updated_count': len(updated_ids)})


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_student_attendance_api(request, pk):
    _, session, err = gate_lesson_session_drf(request, pk)
    if err:
        return err

    if request.method == 'GET':
        return Response({
            'session': serialize_session(
                LessonSession.objects.select_related(
                    'ders', 'ogretmen', 'sinif', 'timeslot', 'substitute_ogretmen', 'private_student',
                ).get(pk=pk)
            ),
            'roster': get_or_build_student_roster(session),
            'status_options': [
                {'value': v, 'label': l} for v, l in StudentAttendanceStatus.choices
            ],
        })

    if not owns_session(request.user, session):
        return Response({'error': 'Bu işlem için yetkiniz yok.'}, status=403)

    try:
        records = request.data.get('records') or []
        roster = save_student_attendance(
            session_id=pk,
            records=records,
            user=request.user,
        )
        return Response({'roster': roster, 'saved': len(records)})
    except LessonSessionError as e:
        return _err(e)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_teacher_attendance_summary_api(request):
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.query_params.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate

    today = timezone.localdate()
    date_from = _parse_date(request.query_params.get('date_from')) or today.replace(day=1)
    date_to = _parse_date(request.query_params.get('date_to')) or today
    if date_to < date_from:
        return Response({'error': 'Bitiş tarihi başlangıç tarihinden önce olamaz.'}, status=400)
    teacher_raw = request.query_params.get('teacher_id')
    teacher_id = None
    if teacher_raw:
        try:
            teacher_id = int(teacher_raw)
        except (TypeError, ValueError):
            return Response({'error': 'teacher_id geçersiz.'}, status=400)
    try:
        data = teacher_attendance_summary(
            term_id=term_id,
            date_from=date_from,
            date_to=date_to,
            teacher_id=teacher_id,
            sube_id=ctx['sube_id'],
        )
        return Response(data)
    except LessonSessionError as e:
        return _err(e)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_pay_summary_api(request):
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.query_params.get('term_id'))
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, _, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate

    today = timezone.localdate()
    date_from = _parse_date(request.query_params.get('date_from')) or today.replace(day=1)
    date_to = _parse_date(request.query_params.get('date_to')) or today
    teacher_id = request.query_params.get('teacher_id')
    try:
        data = pay_summary(
            term_id=term_id,
            date_from=date_from,
            date_to=date_to,
            teacher_id=int(teacher_id) if teacher_id else None,
            sube_id=ctx['sube_id'],
        )
        return Response(data)
    except LessonSessionError as e:
        return _err(e)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def schedule_revision_list_api(request):
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    term_raw = request.query_params.get('term_id')
    if not term_raw:
        return Response({'logs': [], 'count': 0})
    try:
        term_id = int(term_raw)
    except (TypeError, ValueError):
        return Response({'error': 'term_id zorunludur.'}, status=400)
    _, term, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    version_raw = request.query_params.get('version_id')
    version_id = None
    if version_raw:
        try:
            version_id = int(version_raw)
        except (TypeError, ValueError):
            return Response({'error': 'Program bulunamadı.'}, status=404)
        from apps.academic.domain.schedule_version import ScheduleVersion
        version = ScheduleVersion.objects.filter(pk=version_id, term_id=term.id).first()
        if not version:
            return Response({'error': 'Program bulunamadı.'}, status=404)
    limit = int(request.query_params.get('limit') or 100)
    rows = list_change_logs(
        term_id=term.id,
        version_id=version_id,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        limit=min(limit, 500),
    )
    return Response({'logs': rows, 'count': len(rows)})


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([AcademicModulePermission])
def lesson_operations_meta_api(request):
    """Filtre seçenekleri — tür/durum enumları + görevli öğretmen / ders / saat / tatil listesi."""
    from apps.academic.domain.timeslot import SlotType, TimeSlot
    from apps.academic.services.lesson_session_service import get_holiday_name_map
    from apps.academic.services.teacher_availability_service import list_teachers
    from apps.egitim_tanimlari.models import Ders

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    teacher_rows = list_teachers(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=ctx.get('egitim_yili_id'),
        aktif_only=True,
    )
    teachers = [
        {
            'id': t['id'],
            'name': (t.get('tam_ad') or f"{t.get('ad', '')} {t.get('soyad', '')}").strip(),
        }
        for t in teacher_rows
    ]
    ders_qs = Ders.objects.filter(aktif_mi=True, kurum_id=ctx['kurum_id'])
    dersler = list(
        ders_qs.filter(sube_id=ctx['sube_id']).order_by('ad').values('id', 'ad', 'kod', 'kisa_ad')[:500]
    )
    if not dersler:
        dersler = list(ders_qs.order_by('ad').values('id', 'ad', 'kod', 'kisa_ad')[:500])

    timeslots_qs = (
        TimeSlot.objects.filter(
            is_active=True,
            slot_type=SlotType.LESSON,
            schedule_template__kurum_id=ctx['kurum_id'],
            schedule_template__sube_id=ctx['sube_id'],
            schedule_template__is_active=True,
        )
        .select_related('schedule_template')
        .order_by('start_time', 'end_time', 'order', 'id')
    )
    timeslots = [
        {
            'id': ts.id,
            'name': ts.name,
            'order': ts.order,
            'start_time': ts.start_time.strftime('%H:%M') if ts.start_time else '',
            'end_time': ts.end_time.strftime('%H:%M') if ts.end_time else '',
            'template_id': ts.schedule_template_id,
            'template_name': ts.schedule_template.name if ts.schedule_template_id else '',
        }
        for ts in timeslots_qs[:250]
    ]

    # Program şablonundan varsayılan ders ve teneffüs sürelerini hesapla
    from collections import Counter, defaultdict

    lesson_durs: list[int] = []
    by_tpl: dict[int, list[tuple[int, int]]] = defaultdict(list)
    for ts in timeslots_qs[:250]:
        if ts.start_time and ts.end_time:
            s_m = ts.start_time.hour * 60 + ts.start_time.minute
            e_m = ts.end_time.hour * 60 + ts.end_time.minute
            if e_m > s_m:
                lesson_durs.append(e_m - s_m)
                by_tpl[ts.schedule_template_id].append((s_m, e_m))
    break_durs: list[int] = []
    for rows in by_tpl.values():
        rows.sort()
        for (_, prev_end), (next_start, _) in zip(rows, rows[1:]):
            gap = next_start - prev_end
            if 0 < gap <= 45:
                break_durs.append(gap)
    default_lesson_minutes = (
        Counter(lesson_durs).most_common(1)[0][0] if lesson_durs else 40
    )
    default_break_minutes = (
        Counter(break_durs).most_common(1)[0][0] if break_durs else 10
    )

    today = timezone.localdate()
    holiday_map = get_holiday_name_map(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        date_from=today - timedelta(days=365),
        date_to=today + timedelta(days=365),
    )

    return Response({
        'session_kinds': [{'value': v, 'label': l} for v, l in SessionKind.choices],
        'session_statuses': [{'value': v, 'label': l} for v, l in SessionStatus.choices],
        'student_attendance_statuses': [
            {'value': v, 'label': l} for v, l in StudentAttendanceStatus.choices
        ],
        'period_codes': [{'value': v, 'label': l} for v, l in ClassPeriodCode.choices],
        'teachers': teachers,
        'timeslots': timeslots,
        'default_lesson_minutes': default_lesson_minutes,
        'default_break_minutes': default_break_minutes,
        'holiday_dates': {d.isoformat(): name for d, name in sorted(holiday_map.items())},
        'dersler': [
            {
                'id': d['id'],
                'ad': d['ad'],
                'kod': d['kod'] or '',
                'kisa_ad': (d.get('kisa_ad') or '').strip(),
            }
            for d in dersler
        ],
    })


def _forbid_classroom(request, classroom_id: int):
    if user_can_access_classroom_attendance(request.user, classroom_id):
        return None
    return Response({'error': 'Bu sınıfa erişim yok.'}, status=403)


def _forbid_notify_source(request, ctx, source_type: str, source_id: int):
    if source_type == ClassAttendanceNotifySource.LESSON:
        _, _, denied = gate_lesson_session_drf(request, source_id)
    else:
        source = ClassPeriodAttendanceSession.objects.filter(
            pk=source_id, is_active=True, sinif__kurum_id=ctx['kurum_id'],
        ).values('sinif__sube_id').first()
        denied = Response({'error': 'Oturum bulunamadı.'}, status=404) if source is None else (
            assert_academic_sube_access_drf(
                request, ctx['kurum_id'], source['sinif__sube_id'], allow_null_sube=True,
            )
        )
    return denied or _forbid_coach_notify(request, source_type, source_id)


def _forbid_coach_notify(request, source_type: str, source_id: int):
    """Koç, kurumunun aktif yılındaki sınıfların günlük yoklama bildirimini gönderir."""
    if user_can_write_academic(request.user):
        return None
    if source_type != ClassAttendanceNotifySource.PERIOD:
        return Response(
            {'error': 'Koç portalı yalnızca günlük sınıf yoklaması bildirimi gönderebilir.'},
            status=403,
        )
    try:
        session = ClassPeriodAttendanceSession.objects.only('sinif_id').get(
            pk=source_id, is_active=True,
        )
    except ClassPeriodAttendanceSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)
    return _forbid_classroom(request, session.sinif_id)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_period_attendance_coach_context_api(request):
    """GET /api/academic/class-period-attendance/coach-context/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    raw_date = request.query_params.get('date')
    session_date = None
    if raw_date:
        try:
            session_date = date.fromisoformat(str(raw_date))
        except ValueError:
            return Response({'error': 'Geçersiz tarih biçimi (YYYY-AA-GG).'}, status=400)
    return Response(build_coach_period_attendance_context(
        user=request.user,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        session_date=session_date,
        egitim_yili_id=ctx.get('egitim_yili_id'),
    ))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_period_attendance_coach_day_roster_api(request):
    """GET /api/academic/class-period-attendance/coach-day-roster/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    raw_date = request.query_params.get('date')
    session_date = None
    if raw_date:
        try:
            session_date = date.fromisoformat(str(raw_date))
        except ValueError:
            return Response({'error': 'Geçersiz tarih biçimi (YYYY-AA-GG).'}, status=400)
    return Response(build_coach_period_day_roster(
        user=request.user,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        session_date=session_date,
        egitim_yili_id=ctx.get('egitim_yili_id'),
    ))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_period_attendance_coach_day_roster_export_api(request):
    """GET /api/academic/class-period-attendance/coach-day-roster/export/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    raw_date = request.query_params.get('date')
    session_date = None
    if raw_date:
        try:
            session_date = date.fromisoformat(str(raw_date))
        except ValueError:
            return Response({'error': 'Geçersiz tarih biçimi (YYYY-AA-GG).'}, status=400)
    fmt = str(request.query_params.get('file_format') or request.query_params.get('fmt') or 'xlsx').lower()
    if fmt not in ('xlsx', 'csv'):
        fmt = 'xlsx'
    statuses = [
        part.strip().upper()
        for part in str(request.query_params.get('statuses') or '').split(',')
        if part.strip()
    ]
    classroom_ids = []
    for part in str(request.query_params.get('classroom_ids') or '').split(','):
        part = part.strip()
        if not part:
            continue
        try:
            classroom_ids.append(int(part))
        except ValueError:
            continue
    period = str(request.query_params.get('period') or '').upper() or None
    source = str(request.query_params.get('source') or '').upper() or None
    library_ids = [
        part.strip()
        for part in str(request.query_params.get('library_ids') or '').split(',')
        if part.strip()
    ]
    return export_coach_period_day_roster(
        user=request.user,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        session_date=session_date,
        egitim_yili_id=ctx.get('egitim_yili_id'),
        fmt=fmt,
        statuses=statuses,
        classroom_ids=classroom_ids,
        library_ids=library_ids,
        period=period,
        source=source,
    )


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_period_attendance_list_api(request):
    """GET/POST /api/academic/class-period-attendance/ — günlük sabah/öğle/akşam."""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        term_id = int(request.data.get('term_id') or request.query_params.get('term_id'))
        classroom_id = int(
            request.data.get('classroom_id') or request.query_params.get('classroom_id')
        )
    except (TypeError, ValueError):
        return Response({'error': 'term_id ve classroom_id zorunludur.'}, status=400)

    _, sinif, class_gate = gate_sinif_drf(request, classroom_id)
    if class_gate:
        return class_gate
    _, term, term_gate = gate_term_drf(request, term_id)
    if term_gate:
        return term_gate
    if sinif.kurum_id != ctx['kurum_id']:
        return Response({'error': 'Sınıf bulunamadı.'}, status=404)
    if sinif.egitim_yili_id and term.egitim_yili_id and sinif.egitim_yili_id != term.egitim_yili_id:
        return Response({'error': 'Sınıf bu eğitim yılına ait değil.'}, status=400)
    if sinif.term_id and sinif.term_id != term.id:
        return Response({'error': 'Sınıf seçili döneme ait değil.'}, status=400)
    denied = _forbid_classroom(request, classroom_id)
    if denied:
        return denied

    raw_date = request.data.get('date') or request.query_params.get('date')
    try:
        session_date = _parse_date(raw_date) or timezone.localdate()
    except LessonSessionError as e:
        return _err(e)

    version_raw = request.data.get('version_id') or request.query_params.get('version_id')
    try:
        version_id = int(version_raw) if version_raw else None
    except (TypeError, ValueError):
        return Response({'error': 'version_id sayısal olmalıdır.'}, status=400)
    # GET yalnızca okur. Oturum oluşturmak POST ister.
    ensure = request.method == 'POST'

    try:
        data = list_period_sessions_for_date(
            term_id=term_id,
            session_date=session_date,
            classroom_id=classroom_id,
            version_id=version_id,
            user=request.user,
            ensure=ensure,
        )
        return Response(data)
    except LessonSessionError as e:
        return _err(e)
    except Exception:
        logger.exception('class_period_attendance_list_api')
        return Response(
            {'error': 'Günlük yoklama yüklenirken hata oluştu. Tekrar deneyin.'},
            status=500,
        )


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_period_student_attendance_api(request, pk):
    """GET/POST /api/academic/class-period-attendance/<id>/student-attendance/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    try:
        session = ClassPeriodAttendanceSession.objects.select_related('sinif').get(
            pk=pk, is_active=True, sinif__kurum_id=ctx['kurum_id'],
        )
    except ClassPeriodAttendanceSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)

    # Şube izolasyonu
    from apps.academic.interfaces.sube_context import assert_academic_sube_access_drf
    gate = assert_academic_sube_access_drf(
        request, ctx['kurum_id'], session.sinif.sube_id if session.sinif_id else None,
        allow_null_sube=False,
    )
    if gate:
        return gate
    denied = _forbid_classroom(request, session.sinif_id)
    if denied:
        return denied

    if request.method == 'GET':
        return Response({
            'session': serialize_period_session(session),
            'roster': get_or_build_period_roster(session),
            'status_options': [
                {'value': v, 'label': l} for v, l in StudentAttendanceStatus.choices
            ],
        })

    try:
        records = request.data.get('records')
        if records is None:
            records = []
        if not isinstance(records, list):
            return Response({'error': 'records alanı liste olmalı.'}, status=400)
        roster = save_period_attendance(
            session_id=pk,
            records=records,
            user=request.user,
        )
        saved_count = sum(1 for item in records if isinstance(item, dict) and item.get('student_id'))
        return Response({'roster': roster, 'saved': saved_count})
    except LessonSessionError as e:
        return _err(e)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_attendance_notify_preview_api(request):
    """POST /api/academic/class-attendance/notify/preview/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    source_type = (request.data.get('source_type') or '').upper()
    try:
        source_id = int(request.data.get('source_id'))
    except (TypeError, ValueError):
        return Response({'error': 'source_id zorunludur.'}, status=400)
    if source_type not in ClassAttendanceNotifySource.values:
        return Response({'error': 'source_type LESSON veya PERIOD olmalı.'}, status=400)
    denied = _forbid_notify_source(request, ctx, source_type, source_id)
    if denied:
        return denied

    recipient_types = request.data.get('recipient_types') or ['VELI']
    try:
        preview = ClassAttendanceNotificationService().preview(
            ctx['kurum_id'],
            source_type=source_type,
            source_id=source_id,
            recipient_types=recipient_types,
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)

    return Response({
        'source_type': preview.source_type,
        'source_id': preview.source_id,
        'oturum_ad': preview.oturum_ad,
        'pending_count': preview.pending_count,
        'recipients': [
            {
                'ogrenci_id': r.ogrenci_id,
                'ogrenci_ad': r.ogrenci_ad,
                'recipient_type': r.recipient_type,
                'recipient_id': r.recipient_id,
                'recipient_ad': r.recipient_ad,
                'telefon': r.telefon,
                'event_key': r.event_key,
                'status': r.status,
                'body': r.body,
                'skip_reason': r.skip_reason,
                'delivery_status': r.delivery_status,
            }
            for r in preview.recipients
        ],
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def class_attendance_notify_send_api(request):
    """POST /api/academic/class-attendance/notify/send/"""
    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    source_type = (request.data.get('source_type') or '').upper()
    try:
        source_id = int(request.data.get('source_id'))
    except (TypeError, ValueError):
        return Response({'error': 'source_id zorunludur.'}, status=400)
    if source_type not in ClassAttendanceNotifySource.values:
        return Response({'error': 'source_type LESSON veya PERIOD olmalı.'}, status=400)
    denied = _forbid_notify_source(request, ctx, source_type, source_id)
    if denied:
        return denied

    raw_rt = request.data.get('recipient_types')
    if raw_rt is None:
        recipient_types = ['VELI']
    elif isinstance(raw_rt, list):
        recipient_types = raw_rt
    else:
        return Response({'error': 'recipient_types liste olmalı.'}, status=400)
    raw_force = request.data.get('force_resend')
    force = raw_force if isinstance(raw_force, bool) else str(raw_force or '').strip().lower() in ('1', 'true', 'yes')
    raw_keys = request.data.get('recipient_keys')
    only_keys = {str(k) for k in raw_keys if k} if isinstance(raw_keys, list) else None
    try:
        result = ClassAttendanceNotificationService().send(
            ctx['kurum_id'],
            source_type=source_type,
            source_id=source_id,
            recipient_types=recipient_types,
            sent_by_user_id=getattr(request.user, 'id', None),
            force_resend=force,
            only_keys=only_keys,
        )
    except ValueError as exc:
        return Response({'error': str(exc)}, status=400)

    return Response({
        'sent': result.sent,
        'skipped': result.skipped,
        'errors': result.errors,
    })


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([ClassPeriodAttendancePermission])
def period_attendance_notification_plan_api(request, pk):
    from zoneinfo import ZoneInfo

    from django.db import transaction
    from django.utils import timezone
    from django.utils.dateparse import parse_datetime

    from apps.academic.application.period_notification_plan import eligible_guardians
    from apps.academic.domain.class_period_attendance import PeriodAttendanceNotificationPlan

    ctx, err = mandatory_academic_context_drf(request)
    if err:
        return err
    with transaction.atomic():
        session = ClassPeriodAttendanceSession.objects.select_for_update(of=('self',)).select_related('sinif').filter(
            pk=pk, is_active=True, sinif__kurum_id=ctx['kurum_id'], sinif__sube_id=ctx['sube_id'],
        ).first()
        if session is None:
            return Response({'error': 'Oturum bulunamadı.'}, status=404)
        denied = _forbid_classroom(request, session.sinif_id)
        if denied and not user_can_write_academic(request.user):
            return denied

        plans = PeriodAttendanceNotificationPlan.objects.filter(session=session)
        plan = plans.first()
        if request.method == 'DELETE':
            if plan is not None and plan.finished_at is not None:
                return Response({'error': 'Bu plan işlendi. Durumu görmek için ekranı yenileyin.'}, status=409)
            plans.delete()
            return Response({'plan': None})
        if request.method == 'PUT':
            value = request.data.get('scheduled_for')
            try:
                when = parse_datetime(value) if isinstance(value, str) else None
            except ValueError:
                when = None
            if when is not None and timezone.is_naive(when):
                when = timezone.make_aware(when, ZoneInfo('Europe/Istanbul'))
            if when is None or when <= timezone.now():
                return Response({'error': 'İleri bir tarih ve saat seçin.'}, status=400)
            if timezone.localtime(when, ZoneInfo('Europe/Istanbul')).date() < session.session_date:
                return Response({'error': 'Gönderim tarihi yoklama gününden önce olamaz.'}, status=400)
            guardians = eligible_guardians(session)
            if not guardians:
                return Response({
                    'error': 'Yoklama listesi tamamlanmalı ve bildirime uygun bir veli bulunmalı.',
                }, status=400)
            plan, _ = PeriodAttendanceNotificationPlan.objects.update_or_create(
                session=session, defaults={
                    'scheduled_for': when, 'guardian_ids': sorted(guardians),
                    'requested_by': request.user, 'finished_at': None,
                    'queued': 0, 'skipped': 0, 'errors': [],
                },
            )
        return Response({'plan': {
            'scheduled_for': timezone.localtime(plan.scheduled_for, ZoneInfo('Europe/Istanbul')).isoformat(),
            'recipient_count': len(plan.guardian_ids), 'finished': plan.finished_at is not None,
            'queued': plan.queued, 'skipped': plan.skipped, 'errors': plan.errors,
        } if plan else None})
