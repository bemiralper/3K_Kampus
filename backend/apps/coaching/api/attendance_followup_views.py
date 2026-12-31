"""Koç yoklama takibi ve yönetici eşik ayarları."""
from datetime import date, datetime, timedelta
from urllib.parse import quote

from django.db import transaction
from django.utils import timezone
from django.http import HttpResponse
from rest_framework import status
from rest_framework.authentication import SessionAuthentication
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.coaching.api.risk_report_views import user_can_manage_risk_reports
from apps.coaching.interfaces.sube_context import (
    assert_coaching_student_sube_access,
    mandatory_coaching_context,
)
from apps.coaching.services.attendance_followup import (
    analysis_payload,
    followup_payload_for_students,
    followup_roster_students,
    get_or_create_thresholds,
    resolve_followup_scope,
    serialize_thresholds,
    student_history_payload,
)
from apps.coaching.services.coach_access import scoped_student_ids, user_can_access_student
from apps.ogrenci.domain.models import Ogrenci


def _parse_date(raw: str | None) -> date:
    if not raw:
        return timezone.localdate()
    try:
        return datetime.strptime(raw[:10], '%Y-%m-%d').date()
    except ValueError:
        return timezone.localdate()


def _parse_optional_date(raw: str | None) -> date | None:
    if not raw:
        return None
    try:
        return datetime.strptime(raw[:10], '%Y-%m-%d').date()
    except ValueError:
        return None


def _range_params(request, on_date: date) -> dict:
    preset = (request.query_params.get('range') or '').strip()
    start = _parse_optional_date(request.query_params.get('start_date'))
    end = _parse_optional_date(request.query_params.get('end_date'))
    if preset == 'today':
        start = on_date
        end = on_date
    elif preset == 'week' and not start:
        start = on_date - timedelta(days=6)
        end = end or on_date
    elif preset == 'month' and not start:
        start = on_date.replace(day=1)
        end = end or on_date
    return {
        'start_date': start,
        'end_date': end,
        'all_time': preset == 'all',
    }


def _gated_student(request, student_id):
    ctx, err = mandatory_coaching_context(request)
    if err:
        return None, None, err
    if not user_can_access_student(request.user, student_id):
        return None, None, Response(
            {'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'},
            status=status.HTTP_403_FORBIDDEN,
        )
    try:
        student = Ogrenci.objects.get(pk=student_id, aktif_mi=True)
    except Ogrenci.DoesNotExist:
        return None, None, Response(
            {'success': False, 'error': 'Öğrenci bulunamadı.'},
            status=status.HTTP_404_NOT_FOUND,
        )
    gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
    if gate:
        return None, None, gate
    if student.kurum_id != ctx['kurum_id'] or student.sube_id != ctx['sube_id']:
        return None, None, Response(
            {'success': False, 'error': 'Kayıt bu şubeye ait değil.'},
            status=status.HTTP_403_FORBIDDEN,
        )
    return ctx, student, None


def _notify_dates(raw_start, raw_end):
    start = _parse_optional_date(raw_start)
    end = _parse_optional_date(raw_end)
    if not start or not end:
        return None, None, Response(
            {'success': False, 'error': 'Başlangıç ve bitiş tarihi seçin.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return start, end, None


def _scoped_students(request, ctx, on_date, scope=None):
    return followup_roster_students(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        on_date=on_date,
        egitim_yili_id=ctx.get('egitim_yili_id'),
        allowed_ids=scoped_student_ids(request.user),
        scope=scope,
    )


class AttendanceFollowupView(APIView):
    """GET /api/coaching/attendance-followup/?date=YYYY-MM-DD"""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        on_date = _parse_date(request.query_params.get('date'))
        range_kwargs = _range_params(request, on_date)
        scope = resolve_followup_scope(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            on_date=on_date,
            egitim_yili_id=ctx.get('egitim_yili_id'),
            **range_kwargs,
        )
        view = (request.query_params.get('view') or '').strip()
        student_id = request.query_params.get('student_id')
        if student_id:
            try:
                return AttendanceFollowupStudentView().get(request, int(student_id))
            except (TypeError, ValueError):
                return Response(
                    {'success': False, 'error': 'Geçersiz öğrenci.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        students = _scoped_students(request, ctx, on_date, scope=scope)
        if view == 'analysis':
            payload = analysis_payload(
                students,
                on_date=on_date,
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                egitim_yili_id=ctx.get('egitim_yili_id'),
                scope=scope,
            )
            return Response({'success': True, 'data': payload})
        payload = followup_payload_for_students(
            students,
            on_date=on_date,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ctx.get('egitim_yili_id'),
            scope=scope,
        )
        return Response({'success': True, 'data': payload})


class AttendanceFollowupAnalyticsView(APIView):
    """GET /api/coaching/attendance-followup/analytics/

    Parametreler:
      start_date, end_date, date, range (today|7d|30d|term|custom),
      source (all|class|library), class_id, library_id, coach_id.
    """

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from apps.coaching.services.attendance_analytics import build_attendance_analytics
        from apps.term.domain.models import Term

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        on_date = _parse_date(request.query_params.get('date'))
        preset = (request.query_params.get('range') or '30d').strip()
        start = _parse_optional_date(request.query_params.get('start_date'))
        end = _parse_optional_date(request.query_params.get('end_date')) or on_date

        term_qs = Term.objects.filter(kurum_id=ctx['kurum_id'], is_active=True)
        if ctx.get('sube_id'):
            term_qs = term_qs.filter(sube_id=ctx['sube_id'])
        if ctx.get('egitim_yili_id'):
            term_qs = term_qs.filter(egitim_yili_id=ctx['egitim_yili_id'])
        active_term = term_qs.order_by('-start_date', '-id').first()

        if preset == 'all':
            scope = resolve_followup_scope(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                on_date=on_date,
                egitim_yili_id=ctx.get('egitim_yili_id'),
                term=None,
                start_date=None,
                end_date=end,
                all_time=True,
            )
        elif preset == 'term':
            scope = resolve_followup_scope(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                on_date=on_date,
                egitim_yili_id=ctx.get('egitim_yili_id'),
                term=active_term,
                start_date=None,
                end_date=None,
                all_time=False,
            )
        else:
            if preset == 'today':
                start, end = on_date, on_date
            elif preset in {'7d', 'week'} and not start:
                start = end - timedelta(days=6)
            elif preset in {'30d', 'month'} and not start:
                start = end - timedelta(days=29)
            scope = resolve_followup_scope(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                on_date=end,
                egitim_yili_id=ctx.get('egitim_yili_id'),
                term=active_term,
                start_date=start,
                end_date=end,
                all_time=False,
            )
        raw_class = request.query_params.get('class_id')
        raw_coach = request.query_params.get('coach_id')
        class_id = int(raw_class) if raw_class and raw_class.isdigit() else None
        coach_id = int(raw_coach) if raw_coach and raw_coach.isdigit() else None
        library_id = (request.query_params.get('library_id') or '').strip() or None
        source = (request.query_params.get('source') or 'all').strip().lower()

        students = _scoped_students(request, ctx, scope.end, scope=scope)
        payload = build_attendance_analytics(
            students,
            scope=scope,
            source=source,
            class_id=class_id,
            library_id=library_id,
            coach_id=coach_id,
        )
        payload['active_term'] = (
            {
                'id': active_term.id,
                'name': active_term.name,
                'code': active_term.code,
                'start_date': active_term.start_date.isoformat(),
                'end_date': active_term.end_date.isoformat(),
            }
            if active_term
            else None
        )
        return Response({'success': True, 'data': payload})


class AttendanceFollowupAnalysisView(APIView):
    """GET /api/coaching/attendance-followup/analysis/?date=YYYY-MM-DD"""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        on_date = _parse_date(request.query_params.get('date'))
        range_kwargs = _range_params(request, on_date)
        scope = resolve_followup_scope(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            on_date=on_date,
            egitim_yili_id=ctx.get('egitim_yili_id'),
            **range_kwargs,
        )
        payload = analysis_payload(
            _scoped_students(request, ctx, on_date, scope=scope),
            on_date=on_date,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ctx.get('egitim_yili_id'),
            scope=scope,
        )
        return Response({'success': True, 'data': payload})


def _attendance_calendar_pdf(payload: dict):
    start = datetime.strptime(payload['start_date'], '%Y-%m-%d').date()
    end = datetime.strptime(payload['end_date'], '%Y-%m-%d').date()
    if end < start:
        start, end = end, start
    months = (end.year - start.year) * 12 + (end.month - start.month) + 1
    if months > 18:
        return Response(
            {'success': False, 'error': 'PDF için en fazla 18 ay seçin.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        from apps.coaching.services.attendance_calendar_pdf import (
            attendance_calendar_filename,
            render_attendance_calendar_pdf,
        )

        pdf_bytes = render_attendance_calendar_pdf(payload, start, end)
        filename = attendance_calendar_filename(payload.get('student_name') or '')
    except Exception:
        import logging
        logging.getLogger('coaching.attendance_followup').exception('attendance_calendar_pdf failed')
        return Response(
            {'success': False, 'error': 'PDF oluşturulamadı. Lütfen tekrar deneyin.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    ascii_name = filename.encode('ascii', 'ignore').decode() or 'devamsizlik.pdf'
    quoted = quote(filename)
    response['Content-Disposition'] = (
        f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quoted}"
    )
    return response


class AttendanceFollowupStudentView(APIView):
    """GET /api/coaching/attendance-followup/students/<id>/?date=YYYY-MM-DD"""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        ctx, student, err = _gated_student(request, student_id)
        if err:
            return err
        payload = student_history_payload(
            student,
            on_date=_parse_date(request.query_params.get('date')),
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ctx.get('egitim_yili_id'),
            **_range_params(request, _parse_date(request.query_params.get('date'))),
        )
        if (request.query_params.get('export') or '').strip() == 'pdf':
            return _attendance_calendar_pdf(payload)
        return Response({'success': True, 'data': payload})


class AttendanceCalendarNotifyPreviewView(APIView):
    """GET .../students/<id>/notify-preview/?start_date=&end_date="""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        ctx, student, err = _gated_student(request, student_id)
        if err:
            return err
        start, end, date_err = _notify_dates(
            request.query_params.get('start_date'),
            request.query_params.get('end_date'),
        )
        if date_err:
            return date_err
        from apps.coaching.services.attendance_calendar_notify import (
            preview_attendance_calendar_notify,
        )
        try:
            data = preview_attendance_calendar_notify(
                student,
                start=start,
                end=end,
                kurum_id=ctx['kurum_id'],
                egitim_yili_id=ctx.get('egitim_yili_id'),
            )
        except ValueError as exc:
            return Response({'success': False, 'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': data})


class AttendanceCalendarNotifySendView(APIView):
    """POST .../students/<id>/notify-send/"""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request, student_id):
        ctx, student, err = _gated_student(request, student_id)
        if err:
            return err
        body = request.data or {}
        start, end, date_err = _notify_dates(body.get('start_date'), body.get('end_date'))
        if date_err:
            return date_err
        raw_ids = body.get('veli_ids') or []
        veli_ids = []
        for item in raw_ids:
            try:
                veli_ids.append(int(item))
            except (TypeError, ValueError):
                continue
        include_student = bool(body.get('include_student'))
        from apps.coaching.services.attendance_calendar_notify import (
            send_attendance_calendar_notify,
        )
        try:
            data = send_attendance_calendar_notify(
                student,
                start=start,
                end=end,
                kurum_id=ctx['kurum_id'],
                egitim_yili_id=ctx.get('egitim_yili_id'),
                veli_ids=veli_ids,
                include_student=include_student,
                sent_by_user_id=request.user.id,
            )
        except ValueError as exc:
            return Response({'success': False, 'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'success': True, 'data': data})


PARENT_REPORT_PREVIEW_LIMIT = 500
PARENT_REPORT_SEND_LIMIT = 10
PARENT_REPORT_MAX_MONTHS = 18


class AttendanceParentReportView(APIView):
    """POST .../attendance-followup/parent-report/

    Gövde: start_date, end_date, student_ids, include_student, dry_run.
    Yalnız aralıkta devamsızlığı, geç kalması veya çıkışı olan öğrencilere gider; aynı aralık iki kez gitmez.
    """

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        body = request.data or {}
        start, end, date_err = _notify_dates(body.get('start_date'), body.get('end_date'))
        if date_err:
            return date_err
        if end < start:
            return _bad('Bitiş tarihi başlangıçtan önce olamaz.')
        if end > timezone.localdate():
            return _bad('Aralık bugünden sonra bitemez.')
        if (end.year - start.year) * 12 + end.month - start.month + 1 > PARENT_REPORT_MAX_MONTHS:
            return _bad(f'En fazla {PARENT_REPORT_MAX_MONTHS} aylık rapor gönderilebilir.')
        raw_ids = body.get('student_ids')
        if not isinstance(raw_ids, list) or any(not isinstance(i, int) or isinstance(i, bool) for i in raw_ids):
            return _bad('Öğrenci listesi geçersiz.')
        dry_run = body.get('dry_run', False)
        include_student = body.get('include_student', False)
        if not isinstance(dry_run, bool) or not isinstance(include_student, bool):
            return _bad('Gönderim tercihi geçersiz.')
        ids = set(raw_ids)
        limit = PARENT_REPORT_PREVIEW_LIMIT if dry_run else PARENT_REPORT_SEND_LIMIT
        if not ids or len(ids) > limit:
            return _bad(f'Tek seferde 1–{limit} öğrenci seçin.')
        scope = resolve_followup_scope(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            on_date=end,
            egitim_yili_id=ctx.get('egitim_yili_id'),
            start_date=start,
            end_date=end,
        )
        students = [
            student for student in _scoped_students(request, ctx, end, scope=scope)
            if student.pk in ids and student.kurum_id == ctx['kurum_id'] and student.sube_id == ctx['sube_id']
        ]
        from apps.academic.application.attendance_automation import send_parent_reports

        if dry_run:
            with transaction.atomic():
                result = send_parent_reports(
                    students, start, end,
                    kurum_id=ctx['kurum_id'],
                    sube_id=ctx['sube_id'],
                    scope=scope,
                    include_student=include_student,
                    dry_run=True,
                    sent_by_user_id=request.user.id,
                    require_meta=False,
                )
                # Ortak yoklama okuyucusu eski izin kayıtlarını normalleştirebilir.
                transaction.set_rollback(True)
        else:
            result = send_parent_reports(
                students, start, end,
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                scope=scope,
                include_student=include_student,
                dry_run=False,
                sent_by_user_id=request.user.id,
                require_meta=False,
            )
        return Response({'success': True, 'data': {
            'start_date': start.isoformat(),
            'end_date': end.isoformat(),
            'out_of_scope': len(ids) - len(students),
            **result,
        }})


def _bad(message):
    return Response({'success': False, 'error': message}, status=status.HTTP_400_BAD_REQUEST)


_KURUM_THRESHOLD_ADMIN_ROLES = ('super_admin', 'kurum_yoneticisi', 'admin')


def user_can_edit_attendance_thresholds(user) -> bool:
    """Kurum geneli yoklama eşiklerini yalnız kurum yöneticisi / süper admin günceller."""
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser:
        return True
    try:
        return user.user_role.role.code in _KURUM_THRESHOLD_ADMIN_ROLES
    except Exception:
        return False


class AttendanceThresholdView(APIView):
    """GET/PUT /api/coaching/attendance-thresholds/"""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated]

    INT_FIELDS = (
        'absence_attention',
        'absence_alarm',
        'late_attention',
        'late_alarm',
        'consecutive_absent_alarm',
    )
    TEXT_FIELDS = (
        'recommended_action_attention',
        'recommended_action_alarm',
    )

    def get(self, request):
        if not user_can_manage_risk_reports(request.user):
            return Response(
                {'success': False, 'error': 'Bu işlem için yetkiniz yok.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        setting = get_or_create_thresholds(ctx['kurum_id'])
        data = serialize_thresholds(setting)
        data['can_edit'] = user_can_edit_attendance_thresholds(request.user)
        return Response({'success': True, 'data': data})

    def put(self, request):
        if not user_can_edit_attendance_thresholds(request.user):
            return Response(
                {'success': False, 'error': 'Kurum geneli yoklama eşiklerini yalnızca kurum yöneticisi veya süper admin güncelleyebilir.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        from django.db import transaction
        from apps.coaching.models import AttendanceThresholdSetting

        data = request.data or {}
        updates = {}
        for field in self.INT_FIELDS:
            if field not in data:
                continue
            raw_val = data[field]
            if isinstance(raw_val, bool):
                return Response(
                    {'success': False, 'error': f'Geçersiz değer: {field}'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            try:
                value = int(raw_val)
            except (TypeError, ValueError):
                return Response(
                    {'success': False, 'error': f'Geçersiz değer: {field}'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if value < 1 or value > 60:
                return Response(
                    {'success': False, 'error': f'{field} 1–60 arasında olmalı.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            updates[field] = value
        for field in self.TEXT_FIELDS:
            if field not in data:
                continue
            text = str(data[field] or '').strip()[:160]
            if not text:
                return Response(
                    {'success': False, 'error': f'{field} boş olamaz.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            updates[field] = text

        with transaction.atomic():
            get_or_create_thresholds(ctx['kurum_id'])
            setting = AttendanceThresholdSetting.objects.select_for_update().get(kurum_id=ctx['kurum_id'])
            absence_attention = updates.get('absence_attention', setting.absence_attention)
            absence_alarm = updates.get('absence_alarm', setting.absence_alarm)
            late_attention = updates.get('late_attention', setting.late_attention)
            late_alarm = updates.get('late_alarm', setting.late_alarm)
            if absence_alarm < absence_attention or late_alarm < late_attention:
                return Response(
                    {'success': False, 'error': 'Alarm eşiği dikkat eşiğinden küçük olamaz.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            for key, value in updates.items():
                setattr(setting, key, value)
            setting.updated_by = request.user
            setting.save()
        return Response({
            'success': True,
            'data': serialize_thresholds(setting),
            'message': 'Yoklama eşikleri kaydedildi.',
        })
