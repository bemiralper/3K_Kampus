"""
Koç portalı — öğrenci listesi ve profil BFF API.
"""
from datetime import date

from django.utils import timezone
from rest_framework import status
from rest_framework.authentication import SessionAuthentication
from rest_framework.permissions import IsAuthenticated
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.coaching.models import CoachStudentAssignment, CoachingEvent, GorusmeKaydi
from apps.coaching.services.coach_access import (
    get_coach_profile,
    user_can_access_student,
)
from apps.communication.application.birthday_wish_service import list_staff_birthdays
from apps.coaching.services.coach_student_service import (
    build_coach_student_list,
    build_coach_student_profile,
)
from apps.coaching.interfaces.sube_context import (
    assert_coaching_student_sube_access,
    mandatory_coaching_context,
)
from apps.ogrenci.domain.models import Ogrenci
from shared.context import get_secili_kurum_id
from shared.export.drf_renderers import CsvRenderer, XlsxRenderer


class CsrfExemptSessionAuthentication(SessionAuthentication):
    def enforce_csrf(self, request):
        return


class CoachStudentListView(APIView):
    """
    GET /api/coaching/students/
    Koç kapsamındaki öğrenci listesi.
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        data = build_coach_student_list(request.user, request, sube_id=ctx['sube_id'])
        return Response({
            'success': True,
            'data': data,
            'count': len(data),
        })


class CoachBirthdayListView(APIView):
    """GET /api/coaching/birthdays/ — kurumdaki bugünkü ve yaklaşan doğum günleri."""

    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        focus = None
        raw = (request.query_params.get('dogum-gunu') or '').strip()
        if raw:
            from datetime import datetime
            try:
                focus = datetime.strptime(raw, '%Y-%m-%d').date()
            except ValueError:
                focus = None
        from apps.coaching.services.coach_student_visibility import (
            portal_visible_student_ids,
            release_hidden_coach_assignments,
        )

        from apps.coaching.services.coach_access import scoped_student_ids

        rows = list_staff_birthdays(ctx['kurum_id'], focus_date=focus)
        birthday_ids = [row['ogrenci_id'] for row in rows]
        release_hidden_coach_assignments(birthday_ids)
        visible_ids = portal_visible_student_ids(birthday_ids)
        rows = [row for row in rows if row['ogrenci_id'] in visible_ids]
        allowed = scoped_student_ids(request.user)
        for row in rows:
            row['can_open'] = True if allowed is None else row['ogrenci_id'] in allowed
        return Response({
            'success': True,
            'data': rows,
            'count': len(rows),
        })


class CoachStudentExportView(APIView):
    """
    GET /api/coaching/students/export/
    Koç kapsamındaki öğrenci listesi — JSON, CSV veya Excel (?format=xlsx|csv).
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]
    renderer_classes = [JSONRenderer, XlsxRenderer, CsvRenderer]

    def get(self, request):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        rows = build_coach_student_list(request.user, request, sube_id=ctx['sube_id'])

        ids_raw = request.query_params.get('ids')
        if ids_raw:
            try:
                id_set = {int(x) for x in ids_raw.split(',') if x.strip()}
                rows = [r for r in rows if r['id'] in id_set]
            except ValueError:
                pass

        fmt = (request.query_params.get('format') or 'json').lower()

        if fmt in ('csv', 'xlsx'):
            from apps.coaching.application.coach_student_export import (
                build_export_columns,
                build_export_meta,
                build_export_rows,
                build_export_stats,
            )

            export_rows = build_export_rows(rows)
            columns = build_export_columns()
            meta = build_export_meta(request)

            if fmt == 'xlsx':
                from shared.export import ExcelExportService

                stats = build_export_stats(rows)
                return ExcelExportService.export(
                    export_rows, columns, meta=meta, stats=stats, filename='koc_ogrenci_listesi',
                )
            from shared.export import CsvExportService

            return CsvExportService.export(export_rows, columns, meta=meta, filename='koc_ogrenci_listesi')

        return Response({
            'success': True,
            'data': rows,
            'count': len(rows),
        })


class CoachStudentProfileView(APIView):
    """
    GET /api/coaching/students/{id}/profile/
    Tek öğrenci için birleşik profil (BFF).
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get(self, request, student_id):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        from django.db.models import Prefetch
        from apps.coaching.services.coach_student_visibility import (
            release_hidden_coach_assignments,
            visible_coach_student_queryset,
        )
        from apps.ogrenci.domain.models import OgrenciVeli

        student = (
            visible_coach_student_queryset()
            .select_related('kurum', 'sube')
            .prefetch_related(
                Prefetch(
                    'veliler',
                    queryset=OgrenciVeli.objects.order_by('-varsayilan', '-id'),
                )
            )
            .filter(pk=student_id)
            .first()
        )
        if student is None:
            release_hidden_coach_assignments([student_id])
            return Response(
                {'success': False, 'error': 'Öğrenci bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if (
            student.kurum_id != ctx['kurum_id']
            or student.sube_id is None
            or int(student.sube_id) != int(ctx['sube_id'])
        ):
            gate = assert_coaching_student_sube_access(
                request, student.kurum_id, student.sube_id,
            )
            if gate:
                return gate

        from apps.coaching.models import CoachStudentAssignment
        from apps.coaching.services.coach_access import get_coach_profile, is_resource_admin

        coach_profile = None
        primary_assignment = None
        if is_resource_admin(request.user):
            pass
        else:
            coach_profile = get_coach_profile(request.user)
            if coach_profile is not None:
                open_assignments = list(
                    CoachStudentAssignment.objects.filter(
                        student_id=student_id,
                        end_date__isnull=True,
                    )
                    .select_related('coach', 'coach__teacher')
                    .order_by('-is_primary', '-start_date')
                )
                has_access = any(
                    a.coach_id == coach_profile.id and a.is_primary
                    for a in open_assignments
                )
                if not has_access:
                    return Response(
                        {'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'},
                        status=status.HTTP_403_FORBIDDEN,
                    )
                primary_assignment = open_assignments[0] if open_assignments else None
            elif not user_can_access_student(
                request.user, student_id, visibility_verified=True,
            ):
                return Response(
                    {'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'},
                    status=status.HTTP_403_FORBIDDEN,
                )

        profile = build_coach_student_profile(
            request.user,
            request,
            student_id,
            student=student,
            egitim_yili_id=ctx['egitim_yili_id'],
            primary_assignment=(
                primary_assignment if coach_profile is not None else None
            ),
            primary_assignment_loaded=(coach_profile is not None),
        )
        if profile is None:
            return Response(
                {'success': False, 'error': 'Öğrenci bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        return Response({'success': True, 'data': profile})


def _resolve_coach_for_risk_report(user, student_id):
    """Risk bildirimi için koç profili — oturum koçu veya birincil atama."""
    coach_profile = get_coach_profile(user)
    if coach_profile:
        return coach_profile
    assignment = (
        CoachStudentAssignment.objects.filter(
            student_id=student_id,
            end_date__isnull=True,
        )
        .order_by('-is_primary', '-start_date')
        .select_related('coach')
        .first()
    )
    return assignment.coach if assignment else None


class CoachStudentRiskReportView(APIView):
    """
    POST /api/coaching/students/{id}/risk-report/
    Koç risk bildirimi — CoachingEvent RISK (+ opsiyonel görüşme taslağı).
    """
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request, student_id):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        from apps.coaching.services.coach_student_visibility import (
            is_student_visible_in_coach_portal,
            release_hidden_coach_assignments,
        )

        release_hidden_coach_assignments([student_id])
        if not is_student_visible_in_coach_portal(student_id):
            return Response(
                {'success': False, 'error': 'Öğrenci bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        if not user_can_access_student(request.user, student_id):
            return Response(
                {'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        try:
            student = Ogrenci.objects.get(pk=student_id, aktif_mi=True)
        except Ogrenci.DoesNotExist:
            return Response(
                {'success': False, 'error': 'Öğrenci bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
        if gate:
            return gate

        coach_profile = _resolve_coach_for_risk_report(request.user, student_id)
        if not coach_profile:
            return Response(
                {'success': False, 'error': 'Risk bildirimi için koç profili bulunamadı.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        reason = (request.data.get('reason') or '').strip()
        if not reason:
            return Response(
                {'success': False, 'error': 'Risk nedeni zorunludur.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        notes = (request.data.get('notes') or '').strip()
        create_meeting_draft = bool(request.data.get('create_meeting_draft', False))

        description_parts = [f'Neden: {reason}']
        if notes:
            description_parts.append(notes)
        description = '\n'.join(description_parts)

        event = CoachingEvent.objects.create(
            student=student,
            coach=coach_profile,
            event_type='RISK',
            title=f'Risk Bildirimi — {reason}',
            description=description,
            event_date=timezone.now(),
            status='pending',
            event_source='risk_report',
            metadata={
                'reason': reason,
                'notes': notes,
                'reported_by': request.user.id,
            },
        )

        meeting_draft_id = None
        if create_meeting_draft:
            kurum_id = get_secili_kurum_id(request) or student.kurum_id
            meeting = GorusmeKaydi.objects.create(
                kurum_id=kurum_id,
                ogrenci=student,
                koc=coach_profile,
                gorusme_turu='ogrenci',
                durum='planlandi',
                oncelik='acil',
                gorusme_tarihi=date.today(),
                konu=f'Risk takibi: {reason}',
                notlar=notes,
                olusturan=request.user,
            )
            meeting_draft_id = meeting.id
            event.reference_id = meeting_draft_id
            event.metadata['meeting_draft_id'] = meeting_draft_id
            event.save(update_fields=['reference_id', 'metadata'])

        kurum_id = get_secili_kurum_id(request) or student.kurum_id
        try:
            from apps.coaching.services.risk_notification import CoachingRiskNotificationService
            CoachingRiskNotificationService().notify_admins_of_risk_report(
                event,
                kurum_id=int(kurum_id),
                reported_by_user_id=request.user.id,
            )
        except Exception:
            import logging
            logging.getLogger(__name__).exception(
                'Risk bildirimi admin notifikasyonu gönderilemedi (event_id=%s)',
                event.id,
            )

        return Response({
            'success': True,
            'data': {
                'event_id': event.id,
                'meeting_draft_id': meeting_draft_id,
                'detail': 'Risk bildirimi kaydedildi. Yönetici bilgilendirildi.',
            },
        }, status=status.HTTP_201_CREATED)
