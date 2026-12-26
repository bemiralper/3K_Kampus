"""
Manuel Ödev Atama - API Views
"""
import json
from datetime import datetime

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.authentication import SessionAuthentication
from rest_framework.parsers import JSONParser, FormParser, MultiPartParser
from django.http import HttpResponse
from django.conf import settings
from django.db.models import Q, Count, Prefetch, F
from django.db import transaction
from django.utils import timezone


def _parse_assignment_due_datetime(raw):
    """ISO tarihini timezone-aware datetime'a çevir. Hata metni veya (dt, None)."""
    try:
        parsed = datetime.fromisoformat(str(raw).replace('Z', '+00:00'))
    except (ValueError, AttributeError, TypeError):
        return None, 'Geçersiz tarih formatı'
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
    return parsed, None


from .models import (
    ManualAssignment,
    AssignmentLesson,
    AssignmentTask,
    AssignmentPackage,
    AssignmentPackageItem,
)

# PDF / plan gruplaması için ünite → konu → sira erişimi
ASSIGNMENT_TASKS_PREFETCH = Prefetch(
    'tasks',
    queryset=AssignmentTask.objects.select_related(
        'content',
        'content__topic',
        'content__topic__unit',
    ).order_by('order', 'id'),
)


def _resolve_assignment_pdf_filename(pk, kurum_id, notify_type: str) -> str:
    from .assignment_notify_utils import build_assignment_pdf_filename

    assignment = ManualAssignment.objects.select_related('student').filter(
        id=pk,
        student__kurum_id=kurum_id,
        is_active=True,
    ).first()
    if assignment:
        return build_assignment_pdf_filename(assignment, notify_type)
    fallback = 'Odev-Raporu' if notify_type == 'report' else 'Odev-Plani'
    return f'{fallback}-{pk}.pdf'
from .serializers import (
    ManualAssignmentListSerializer,
    ManualAssignmentDetailSerializer,
    ManualAssignmentCreateSerializer,
    ManualAssignmentDeletedSerializer,
    AssignmentLessonSerializer,
    AssignmentTaskSerializer,
    StudentResourceFilterSerializer,
    AssignmentPackageListSerializer,
    AssignmentPackageDetailSerializer,
    AssignmentPackageWriteSerializer,
)
from apps.coaching.services.coach_access import (
    filter_manual_assignments,
    filter_by_assignment_scope,
    user_can_access_student,
    is_resource_admin,
)
from apps.coaching.interfaces.sube_context import (
    assert_coaching_student_sube_access,
    filter_queryset_by_student_sube,
    mandatory_coaching_context,
)
from .lock_utils import (
    CONTROL_LOCK_MESSAGE,
    apply_new_control_date,
    assignment_control_date_passed,
    can_override_assignment_control_lock,
    can_request_assignment_unlock,
    can_set_new_control_date,
    clear_unlock_request,
    get_control_lock_grace_days,
    is_assignment_control_locked,
)
from shared.context import get_secili_kurum_id
from .read_models import with_effective_status

VALID_NON_SUBMISSION_REASONS = frozenset(
    choice[0]
    for choice in ManualAssignment._meta.get_field('non_submission_reason').choices
)

KONTROL_BADGE_STATUSES = (
    ManualAssignment.Status.ASSIGNED,
    ManualAssignment.Status.IN_PROGRESS,
    ManualAssignment.Status.OVERDUE,
)


def control_lock_response(assignment, user=None):
    """Kontrol günü kilidi aktifse 403 Response döner. Yönetici kilidi aşabilir."""
    if can_override_assignment_control_lock(user):
        return None
    if is_assignment_control_locked(assignment):
        return Response({
            'success': False,
            'error': CONTROL_LOCK_MESSAGE,
        }, status=status.HTTP_403_FORBIDDEN)
    return None


def reset_task_evaluation(task):
    """Görev değerlendirme alanlarını sıfırla ve kaydet."""
    task.completion_status = 'PENDING'
    task.task_completion_percent = 0
    task.evaluated_at = None
    task.completed_at = None
    task.completed_question_count = 0
    task.completed_page_count = 0
    task.status = AssignmentTask.TaskStatus.NOT_STARTED
    task.save()


def update_assignment_completion_from_tasks(assignment):
    """Ödevin toplam tamamlanma yüzdesini ve durumunu görevlere göre güncelle."""
    from django.db.models import Count, Q

    from .completion_utils import compute_weighted_completion_percent

    tasks = AssignmentTask.objects.filter(lesson_block__assignment=assignment)
    stats = tasks.aggregate(
        total=Count('id'),
        evaluated=Count('id', filter=~Q(completion_status='PENDING')),
    )

    total = stats['total'] or 0
    evaluated = stats['evaluated'] or 0

    assignment.completion_percent = compute_weighted_completion_percent(tasks)
    prior_status = assignment.status

    if evaluated > 0 and assignment.status in ['ASSIGNED', 'OVERDUE']:
        assignment.status = ManualAssignment.Status.IN_PROGRESS

    if evaluated == total and total > 0:
        assignment.status = ManualAssignment.Status.COMPLETED
        if not assignment.completed_date:
            assignment.completed_date = timezone.now()
        assignment.save()

        if prior_status != ManualAssignment.Status.COMPLETED:
            pass  # WhatsApp gönderimi manuel "Gönder" butonu ile yapılır

        from .services.progress_sync import sync_source_assignment_progress
        sync_source_assignment_progress(assignment)
        return
    elif assignment.status == ManualAssignment.Status.COMPLETED:
        assignment.completed_date = None
        if evaluated > 0:
            assignment.status = ManualAssignment.Status.IN_PROGRESS
        elif assignment.due_date:
            due = assignment.due_date
            due_day = (
                timezone.localtime(due).date()
                if timezone.is_aware(due)
                else due.date()
            )
            if due_day < timezone.localdate():
                assignment.status = ManualAssignment.Status.OVERDUE
            else:
                assignment.status = ManualAssignment.Status.ASSIGNED
        else:
            assignment.status = ManualAssignment.Status.ASSIGNED

    assignment.save()

    from .services.progress_sync import sync_source_assignment_progress

    sync_source_assignment_progress(assignment)


def _notify_assignment_pdf_whatsapp(assignment):
    try:
        from apps.communication.application.integration_hooks import send_assignment_report_pdf

        kurum_id = assignment.student.kurum_id
        send_assignment_report_pdf(kurum_id, assignment.id)
    except Exception as e:
        import logging
        logging.getLogger('communication.integration').error(
            f'Ödev PDF WhatsApp bildirim hatası: {e}'
        )


class CsrfExemptSessionAuthentication(SessionAuthentication):
    """CSRF kontrolünü devre dışı bırakan SessionAuthentication."""
    def enforce_csrf(self, request):
        return  # CSRF kontrolü yapma


def _resource_book_zorluk_display(resource):
    if resource.zorluk_min is not None and resource.zorluk_max is not None:
        return f"{resource.zorluk_min}-{resource.zorluk_max}"
    if resource.zorluk_min is not None:
        return f"{resource.zorluk_min}+"
    if resource.zorluk_max is not None:
        return f"0-{resource.zorluk_max}"
    return None


def serialize_pool_resource_book(resource):
    """Öğrenci havuzundaki ResourceBook → API dict (güncel şema)."""
    book_type = resource.book_type
    ders = resource.ders
    sinif_seviyesi = resource.sinif_seviyesi
    book_type_kod = book_type.kod if book_type else None
    book_type_ad = book_type.ad if book_type else None

    return {
        'id': resource.id,
        'ad': resource.ad,
        'kod': resource.kod,
        'ders_id': resource.ders_id,
        'ders_ad': ders.ad if ders else None,
        'sinif_seviyesi_id': resource.sinif_seviyesi_id,
        'sinif_seviyesi_ad': sinif_seviyesi.ad if sinif_seviyesi else None,
        'book_type_id': resource.book_type_id,
        'book_type': book_type_kod,
        'book_type_display': book_type_ad,
        'book_type_renk': book_type.renk if book_type else None,
        'yayinevi': resource.yayinevi or '',
        'yazar': resource.yazar or '',
        'yayin_yili': resource.yayin_yili,
        'zorluk_min': resource.zorluk_min,
        'zorluk_max': resource.zorluk_max,
        'zorluk_display': _resource_book_zorluk_display(resource),
        # Eski istemciler için geriye dönük alias'lar
        'kaynak_turu': book_type_kod,
        'kaynak_turu_display': book_type_ad,
    }


class ManualAssignmentPagination(PageNumberPagination):
    """Ödev Kontrol listesi için isteğe bağlı sayfalama (page/page_size verilirse aktif olur)."""
    page_size = 50
    page_size_query_param = 'page_size'
    max_page_size = 200


class ManualAssignmentViewSet(viewsets.ModelViewSet):
    """
    Manuel Ödev Atama ViewSet
    
    list: GET /api/coaching/manual-assignments/assignments/
    retrieve: GET /api/coaching/manual-assignments/assignments/{id}/
    create: POST /api/coaching/manual-assignments/assignments/
    update: PUT /api/coaching/manual-assignments/assignments/{id}/
    partial_update: PATCH /api/coaching/manual-assignments/assignments/{id}/
    delete: DELETE /api/coaching/manual-assignments/assignments/{id}/
    
    Custom Actions:
    - student_assignments: Öğrenciye ait ödevler
    - coach_assignments: Koça ait ödevler
    - student_resources: Öğrenci kaynak havuzu filtreleme
    - assign: Taslaktan ödev atama
    - update_risk_status: Risk durumu güncelleme
    """
    
    queryset = ManualAssignment.objects.all()
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]
    pagination_class = ManualAssignmentPagination
    
    def get_serializer_class(self):
        if self.action == 'list':
            return ManualAssignmentListSerializer
        if self.action in ('create', 'update', 'partial_update'):
            return ManualAssignmentCreateSerializer
        return ManualAssignmentDetailSerializer

    @action(detail=False, methods=['get'])
    def capabilities(self, request):
        return Response({'success': True, 'data': {
            'operation_ledger_enabled': getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False),
        }})
    
    def _build_list_enrichment_context(self, assignments) -> dict:
        """
        Sayfadaki ödevler için (en fazla 20-50 satır) tek seferde:
        1) Öğrenci aktif sınıf / alan etiketi (`student_classroom_map`)
        2) Öğrencinin portalda 'Hazır' işaretlediği görev sayısı (`student_prepared_map`)
        """
        items = list(assignments)
        if not items:
            return {'student_classroom_map': {}, 'student_prepared_map': {}}

        student_ids = {a.student_id for a in items if a.student_id}
        assignment_ids = [a.id for a in items]

        student_classroom_map: dict[int, str] = {}
        if student_ids:
            from apps.ogrenci.domain.models import OgrenciKayit

            kayitlar = (
                OgrenciKayit.objects.filter(ogrenci_id__in=student_ids, aktif_mi=True)
                .select_related('sinif', 'sinif_seviyesi', 'alan', 'egitim_yili')
                .order_by('-egitim_yili__aktif_mi', '-egitim_yili__baslangic_yil', '-id')
            )
            for k in kayitlar:
                if k.ogrenci_id in student_classroom_map:
                    continue
                parts = []
                if k.sinif and getattr(k.sinif, 'ad', None):
                    parts.append(k.sinif.ad)
                elif k.sinif_seviyesi and getattr(k.sinif_seviyesi, 'ad', None):
                    parts.append(k.sinif_seviyesi.ad)
                if k.alan and getattr(k.alan, 'ad', None):
                    alan_ad = k.alan.ad
                    if not parts or alan_ad.lower() not in parts[0].lower():
                        parts.append(alan_ad)
                if parts:
                    student_classroom_map[k.ogrenci_id] = ' · '.join(parts)

        student_prepared_map: dict[int, int] = {}
        if student_ids and assignment_ids:
            try:
                from apps.student_portal.models import StudentPortalAccount

                prepared_by_student: dict[int, set[int]] = {}
                for ogrenci_id, prefs in StudentPortalAccount.objects.filter(
                    ogrenci_id__in=student_ids,
                    is_enabled=True,
                ).values_list('ogrenci_id', 'preferences'):
                    if isinstance(prefs, dict):
                        raw_ids = prefs.get('prepared_task_ids')
                        if isinstance(raw_ids, list) and raw_ids:
                            prepared_by_student[ogrenci_id] = {
                                int(x) for x in raw_ids if isinstance(x, int) or (isinstance(x, str) and x.isdigit())
                            }

                if prepared_by_student:
                    student_by_assignment = {a.id: a.student_id for a in items}
                    for aid, tid in AssignmentTask.objects.filter(
                        lesson_block__assignment_id__in=assignment_ids,
                    ).values_list('lesson_block__assignment_id', 'id'):
                        sid = student_by_assignment.get(aid)
                        if sid and tid in prepared_by_student.get(sid, ()):
                            student_prepared_map[aid] = student_prepared_map.get(aid, 0) + 1
            except Exception:
                pass

        return {
            'student_classroom_map': student_classroom_map,
            'student_prepared_map': student_prepared_map,
        }

    def get_queryset(self):
        queryset = ManualAssignment.objects.select_related(
            'coach', 'student', 'control_opened_by', 'unlock_requested_by'
        ).filter(is_active=True)

        if self.action == 'list':
            # Liste ekranı yalnızca sayıları kullanır; binlerce görev nesnesini belleğe
            # prefetch etmek yerine SQL Count ile hesapla.
            queryset = queryset.annotate(
                _lesson_count=Count('lessons', distinct=True),
                _task_count=Count('lessons__tasks', distinct=True),
                _pending_task_count=Count(
                    'lessons__tasks',
                    filter=Q(lessons__tasks__completion_status=AssignmentTask.CompletionStatus.PENDING),
                    distinct=True,
                ),
                _evaluated_task_count=Count(
                    'lessons__tasks',
                    filter=~Q(lessons__tasks__completion_status=AssignmentTask.CompletionStatus.PENDING),
                    distinct=True,
                ),
            )
        elif self.action in ('notify_preview', 'notify_send', 'notify_job', 'plan_pdf', 'report_pdf', 'render_report_pdf'):
            queryset = queryset.select_related('student__kurum')
        else:
            queryset = queryset.prefetch_related(
                Prefetch(
                    'lessons',
                    queryset=AssignmentLesson.objects.select_related(
                        'lesson', 'resource_book', 'resource_book__ders',
                    ).prefetch_related(ASSIGNMENT_TASKS_PREFETCH)
                )
            )

        if self.action in ('list', 'student_assignments', 'coach_assignments', 'kontrol_badge'):
            queryset = with_effective_status(queryset)
        queryset = filter_manual_assignments(queryset, self.request.user)

        ctx = getattr(self, '_coaching_ctx', None)
        if ctx:
            queryset = filter_queryset_by_student_sube(queryset, ctx['sube_id'])

        # Filtreler
        student_id = self.request.query_params.get('student_id')
        coach_id = self.request.query_params.get('coach_id')
        status_filter = self.request.query_params.get('status')
        risk_status = self.request.query_params.get('risk_status')
        
        if student_id:
            queryset = queryset.filter(student_id=student_id)
        
        if coach_id:
            # Öğrenci geçmişi görünümünde varsayılan: tüm koçların kayıtları
            filter_by_coach = self.request.query_params.get('filter_by_coach', 'false')
            if not student_id or filter_by_coach.lower() in ['true', '1', 'yes']:
                queryset = queryset.filter(coach_id=coach_id)
        
        if status_filter:
            field = 'effective_status' if self.action in ('list', 'student_assignments', 'coach_assignments', 'kontrol_badge') else 'status'
            queryset = queryset.filter(**{field: status_filter})
        
        if risk_status:
            queryset = queryset.filter(risk_status=risk_status)

        due_today = (self.request.query_params.get('due_today') or '').lower()
        due_range = (self.request.query_params.get('due_range') or '').strip().lower()
        if due_today in ('1', 'true', 'yes'):
            due_range = 'today'
        if due_range in ('today', 'tomorrow', 'next_7_days'):
            from datetime import timedelta
            from django.db.models.functions import TruncDate
            from django.utils import timezone as dj_tz
            today = dj_tz.localdate()
            tz = dj_tz.get_current_timezone()
            queryset = (
                queryset.exclude(due_date__isnull=True)
                .exclude(status__in=(
                    ManualAssignment.Status.COMPLETED,
                    ManualAssignment.Status.CANCELLED,
                    ManualAssignment.Status.DRAFT,
                ))
                .annotate(due_day=TruncDate('due_date', tzinfo=tz))
            )
            if due_range == 'today':
                queryset = queryset.filter(due_day=today)
            elif due_range == 'tomorrow':
                queryset = queryset.filter(due_day=today + timedelta(days=1))
            elif due_range == 'next_7_days':
                queryset = queryset.filter(due_day__gte=today, due_day__lte=today + timedelta(days=6))

        opened_for_coach = (self.request.query_params.get('opened_for_coach') or '').lower()
        if opened_for_coach in ('1', 'true', 'yes'):
            queryset = queryset.filter(control_opened_for_coach=True)

        unlock_requested = (self.request.query_params.get('unlock_requested') or '').lower()
        if unlock_requested in ('1', 'true', 'yes'):
            queryset = queryset.filter(unlock_requested_at__isnull=False)

        # Takvim birleşimi: kontrol günü aralığı (YYYY-MM-DD)
        due_from = (self.request.query_params.get('due_from') or '').strip()
        due_to = (self.request.query_params.get('due_to') or '').strip()
        if due_from or due_to:
            from datetime import date as date_cls, datetime as dt_cls, time as time_cls
            from django.utils import timezone as dj_tz

            tz = dj_tz.get_current_timezone()

            def _parse_day(raw: str):
                try:
                    return date_cls.fromisoformat(raw[:10])
                except ValueError:
                    return None

            start_d = _parse_day(due_from) if due_from else None
            end_d = _parse_day(due_to) if due_to else None
            queryset = queryset.exclude(due_date__isnull=True)
            if start_d:
                start_dt = dj_tz.make_aware(dt_cls.combine(start_d, time_cls.min), tz)
                queryset = queryset.filter(due_date__gte=start_dt)
            if end_d:
                end_dt = dj_tz.make_aware(dt_cls.combine(end_d, time_cls.max), tz)
                queryset = queryset.filter(due_date__lte=end_dt)

        search_q = (self.request.query_params.get('q') or '').strip()
        if search_q:
            from django.db.models import Value
            from django.db.models.functions import Concat

            queryset = queryset.annotate(
                _student_full_name=Concat('student__ad', Value(' '), 'student__soyad'),
                _coach_full_name=Concat('coach__first_name', Value(' '), 'coach__last_name'),
            )
            tokens = [tok for tok in search_q.split() if tok]
            for tok in tokens:
                queryset = queryset.filter(
                    Q(_student_full_name__icontains=tok)
                    | Q(title__icontains=tok)
                    | Q(_coach_full_name__icontains=tok)
                )

        sort = self.request.query_params.get('sort', 'created')
        direction = '' if self.request.query_params.get('direction') == 'asc' else '-'
        fields = {'created': ['created_at'], 'due_date': ['due_date'],
                  'progress': ['completion_percent'], 'student': ['student__ad', 'student__soyad']}
        ordering = [direction + field for field in fields.get(sort, ['created_at'])]
        return queryset.order_by(*ordering, direction + 'id')

    def get_object(self):
        obj = super().get_object()
        if self.action in ('update', 'partial_update', 'destroy', 'assign', 'update_risk_status', 'postpone', 'reactivate', 'open_for_coach', 'set_control_date', 'update_late_note', 'mark_all_not_done', 'reset_all_tasks'):
            obj = ManualAssignment.objects.select_for_update().get(pk=obj.pk)
        gate = assert_coaching_student_sube_access(
            self.request, obj.student.kurum_id, obj.student.sube_id,
        )
        if gate:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail=gate.data.get('error', 'Forbidden'))
        return obj

    def list(self, request, *args, **kwargs):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        self._coaching_ctx = ctx



        queryset = self.filter_queryset(self.get_queryset())

        # Geriye dönük uyumluluk: page parametresi verilmezse sayfalama uygulanmaz
        # (dashboard/rapor gibi tüm veriyi bekleyen çağrılar bozulmasın).
        if request.query_params.get('page') or request.query_params.get('page_size'):
            page = self.paginate_queryset(queryset)
            context = self.get_serializer_context()
            context.update(self._build_list_enrichment_context(page))
            serializer = self.get_serializer(page, many=True, context=context)
            paginated = self.paginator.get_paginated_response(serializer.data)
            return Response({
                'success': True,
                'data': serializer.data,
                'count': paginated.data.get('count'),
                'next': paginated.data.get('next'),
                'previous': paginated.data.get('previous'),
            })

        items = list(queryset)
        context = self.get_serializer_context()
        context.update(self._build_list_enrichment_context(items))
        serializer = self.get_serializer(items, many=True, context=context)
        return Response({'success': True, 'data': serializer.data})
    
    def create(self, request, *args, **kwargs):
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        self._coaching_ctx = ctx
        return self._create_assignment_response(request, request.data, request.headers.get('Idempotency-Key'))

    @transaction.atomic
    def _create_assignment_response(self, request, payload, key=None):
        from apps.ogrenci.domain.models import Ogrenci
        from .operations import get_operation
        from .models import AssignmentOperation
        operation = None
        if key and getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False):
            try:
                operation, _ = get_operation(
                    kurum_id=self._coaching_ctx['kurum_id'], actor_id=request.user.pk,
                    kind='create', key=key, payload={
                        'data': payload, 'scope': self._coaching_ctx,
                    },
                )
                operation = AssignmentOperation.objects.select_for_update().get(pk=operation.pk)
            except ValueError as exc:
                return Response({'success': False, 'error': str(exc)}, status=409)
        # Shared student lock serializes duplicate-content checks across distinct
        # operation keys. All assignment/task model save and signal paths remain.
        try:
            student_id = int(payload.get('student'))
        except (ValueError, TypeError):
            student_id = None
        student = Ogrenci.objects.select_for_update().filter(
            pk=student_id, kurum_id=self._coaching_ctx['kurum_id'],
        ).first()
        if student:
            gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
            if gate:
                return gate
            if not user_can_access_student(request.user, student.pk):
                return Response({'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'}, status=403)
        if operation and operation.status == 'SUCCEEDED':
            if not student:
                return Response({'success': False, 'error': 'Öğrenciye erişim yok.'}, status=403)
            return Response(operation.result, status=201)
        serializer = ManualAssignmentCreateSerializer(data=payload, context=self.get_serializer_context())
        serializer.is_valid(raise_exception=True)
        validated_student = serializer.validated_data.get('student')
        if not student or validated_student.pk != student.pk:
            return Response({'success': False, 'error': 'Öğrenciye erişim yok.'}, status=403)
        assignment = serializer.save()
        self._sync_to_calendar(assignment, request.user.id)
        # Existing response contract, with relations loaded once for serialization.
        assignment = ManualAssignment.objects.select_related('student', 'coach').prefetch_related(
            Prefetch('lessons', queryset=AssignmentLesson.objects.select_related(
                'lesson', 'resource_book', 'resource_book__ders',
            ).prefetch_related(ASSIGNMENT_TASKS_PREFETCH))
        ).get(pk=assignment.pk)
        result = {'success': True, 'data': ManualAssignmentDetailSerializer(assignment).data,
                  'message': 'Ödev başarıyla oluşturuldu.'}
        if operation:
            operation.assignment = assignment
            operation.result = result
            operation.status = 'SUCCEEDED'
            operation.save(update_fields=['assignment', 'result', 'status', 'updated_at'])
        return Response(result, status=201)

    @action(detail=False, methods=['post'], url_path='batch-create')
    def batch_create(self, request):
        """Per-student atomic results; successful items are replayable by key."""
        from rest_framework.exceptions import ValidationError
        if not getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False):
            return Response({'success': False, 'error': 'Toplu işlem altyapısı henüz etkinleştirilmedi.'}, status=503)
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        self._coaching_ctx = ctx
        items = request.data.get('items')
        if (not isinstance(items, list) or not items or len(items) > 50
                or any(not isinstance(item, dict) or not isinstance(item.get('payload'), dict)
                       or not isinstance(item.get('key'), str) or not item['key'] for item in items)):
            return Response({'success': False, 'error': 'En fazla 50 geçerli öğrenci işlemi gönderilebilir.'}, status=400)
        results = []
        for item in items:
            try:
                response = self._create_assignment_response(request, item['payload'], item['key'])
                results.append({'key': item['key'], 'http_status': response.status_code, **response.data})
            except ValidationError as exc:
                results.append({'key': item['key'], 'http_status': 400, 'success': False, 'error': str(exc.detail)})
        return Response({'success': True, 'data': results})

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        """Ödev güncelle"""
        instance = self.get_object()
        locked = control_lock_response(instance, request.user)
        if locked:
            return locked
        partial = kwargs.pop('partial', False)
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        assignment = serializer.save()

        # ── Takvim Entegrasyonu ──
        self._sync_to_calendar(assignment, request.user.id)
        
        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': 'Ödev başarıyla güncellendi.'
        })
    
    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        """Ödev sil (soft delete) — silme sebebi zorunlu."""
        deletion_reason = (request.data.get('deletion_reason') or '').strip()
        if len(deletion_reason) < 10:
            return Response({
                'success': False,
                'error': 'Silme sebebi en az 10 karakter olmalıdır.',
            }, status=status.HTTP_400_BAD_REQUEST)

        instance = self.get_object()
        locked = control_lock_response(instance, request.user)
        if locked:
            return locked

        instance.is_active = False
        instance.deleted_at = timezone.now()
        instance.deleted_by = request.user
        instance.deletion_reason = deletion_reason
        # Önceden silinip geri yüklenmiş bir kayıt tekrar siliniyorsa, eski
        # restore damgası yeni silme olayı için audit'i yanıltmasın diye temizlenir.
        instance.restored_at = None
        instance.restored_by = None
        instance.save(update_fields=[
            'is_active', 'deleted_at', 'deleted_by', 'deletion_reason',
            'restored_at', 'restored_by', 'updated_at',
        ])

        # ── Takvimden kaldır ──
        self._remove_from_calendar(instance)

        return Response({
            'success': True,
            'message': 'Ödev başarıyla silindi.'
        })

    def _sync_to_calendar(self, assignment, user_id):
        """Ödevi takvime senkronize et"""
        try:
            kurum_id = self._get_kurum_id()
            if kurum_id and assignment.due_date:
                from apps.takvim.application.integration_service import CalendarIntegrationService
                CalendarIntegrationService().sync_assignment(kurum_id, assignment, user_id)
        except Exception as e:
            import logging
            logging.getLogger('takvim.integration').error(f'Ödev takvim sync hatası: {e}')

    def _remove_from_calendar(self, assignment):
        """Ödevi takvimden kaldır"""
        try:
            kurum_id = self._get_kurum_id()
            if kurum_id:
                from apps.takvim.application.integration_service import CalendarIntegrationService, KaynakModul
                CalendarIntegrationService().remove_event(kurum_id, KaynakModul.ODEV, str(assignment.id))
        except Exception as e:
            import logging
            logging.getLogger('takvim.integration').error(f'Ödev takvim remove hatası: {e}')

    def _get_kurum_id(self):
        """Seçili kurum ID (header, middleware, session veya varsayılan)."""
        return get_secili_kurum_id(self.request)

    def get_permissions(self):
        if self.action in ('report', 'retrieve'):
            print_token = (
                self.request.headers.get('X-Print-Token')
                or self.request.query_params.get('print_token')
            )
            if print_token:
                return [AllowAny()]
        return super().get_permissions()

    def _get_assignment_for_print_token(self, pk, *, expected_type: str | None = None):
        """Normal oturum veya print token ile ödev kaydı."""
        print_token = (
            self.request.headers.get('X-Print-Token')
            or self.request.query_params.get('print_token')
        )
        if print_token:
            from .print_token import validate_print_token

            payload = validate_print_token(print_token)
            if not payload or int(payload['assignment_id']) != int(pk):
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied('Geçersiz print token.')
            if expected_type and payload.get('notify_type') != expected_type:
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied('Print token türü uyuşmuyor.')
            assignment = ManualAssignment.objects.filter(
                id=pk,
                is_active=True,
                student__kurum_id=payload['kurum_id'],
            ).select_related('coach', 'student').prefetch_related(
                Prefetch(
                    'lessons',
                    queryset=AssignmentLesson.objects.select_related(
                        'lesson', 'resource_book', 'resource_book__ders',
                    ).prefetch_related(ASSIGNMENT_TASKS_PREFETCH),
                )
            ).first()
            if not assignment:
                from rest_framework.exceptions import NotFound
                raise NotFound('Ödev bulunamadı.')
            return assignment
        return self.get_object()

    def _get_assignment_for_report(self, pk):
        return self._get_assignment_for_print_token(pk, expected_type='report')

    def retrieve(self, request, *args, **kwargs):
        print_token = (
            request.headers.get('X-Print-Token')
            or request.query_params.get('print_token')
        )
        if print_token:
            instance = self._get_assignment_for_print_token(kwargs['pk'], expected_type='plan')
            serializer = ManualAssignmentDetailSerializer(
                instance, context=self.get_serializer_context(),
            )
            return Response({'success': True, 'data': serializer.data})
        instance = self.get_object()
        serializer = ManualAssignmentDetailSerializer(
            instance, context=self.get_serializer_context(),
        )
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def stats(self, request):
        """
        Ödev Kontrol liste sayfası üst filtre çipleri için durum bazlı toplamlar.
        GET /api/coaching/manual-assignments/assignments/stats/

        Not: `status`/`risk_status`/`q` filtreleri kasıtlı olarak yok sayılır —
        çipler her zaman kullanıcının erişim kapsamındaki TÜM ödevlerin
        toplamını gösterir (aktif filtreden bağımsız).
        """
        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        self._coaching_ctx = ctx



        from datetime import timedelta
        from django.db.models.functions import TruncDate
        from django.utils import timezone as dj_tz

        queryset = with_effective_status(ManualAssignment.objects.filter(is_active=True))
        queryset = filter_manual_assignments(queryset, request.user)
        queryset = filter_queryset_by_student_sube(queryset, ctx['sube_id'])

        today = dj_tz.localdate()
        tomorrow = today + timedelta(days=1)
        next_7_end = today + timedelta(days=6)
        tz = dj_tz.get_current_timezone()
        active_due_qs = (
            queryset.exclude(due_date__isnull=True)
            .exclude(status__in=(
                ManualAssignment.Status.COMPLETED,
                ManualAssignment.Status.CANCELLED,
                ManualAssignment.Status.DRAFT,
            ))
            .annotate(due_day=TruncDate('due_date', tzinfo=tz))
        )
        due_counts = active_due_qs.aggregate(
            due_today=Count('id', filter=Q(due_day=today)),
            due_tomorrow=Count('id', filter=Q(due_day=tomorrow)),
            due_next_7_days=Count('id', filter=Q(due_day__gte=today, due_day__lte=next_7_end)),
        )
        counts = queryset.aggregate(
            total=Count('id'),
            **{key: Count('id', filter=Q(effective_status=value)) for key, value in (
                ('draft', 'DRAFT'), ('assigned', 'ASSIGNED'), ('in_progress', 'IN_PROGRESS'),
                ('completed', 'COMPLETED'), ('overdue', 'OVERDUE'),
            )},
            at_risk=Count('id', filter=Q(risk_status=ManualAssignment.RiskStatus.AT_RISK)),
            opened_for_coach=Count('id', filter=Q(control_opened_for_coach=True)),
            unlock_requested=Count('id', filter=Q(unlock_requested_at__isnull=False)),
        )
        counts['due_today'] = due_counts['due_today']
        counts['due_tomorrow'] = due_counts['due_tomorrow']
        counts['due_next_7_days'] = due_counts['due_next_7_days']
        return Response({'success': True, 'data': counts})

    @action(detail=False, methods=['get'])
    def student_assignments(self, request):
        """
        Öğrenciye ait tüm ödevler
        GET /api/coaching/manual-assignments/student_assignments/?student_id={id}
        """
        from apps.ogrenci.domain.models import Ogrenci

        student_id = request.query_params.get('student_id')
        if not student_id:
            return Response({
                'success': False,
                'error': 'student_id parametresi gerekli'
            }, status=status.HTTP_400_BAD_REQUEST)

        student = Ogrenci.objects.filter(pk=student_id).only('id', 'kurum_id', 'sube_id').first()
        if not student:
            return Response({
                'success': False,
                'error': 'Öğrenci bulunamadı.'
            }, status=status.HTTP_404_NOT_FOUND)

        gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
        if gate:
            return gate
        if not user_can_access_student(request.user, student.id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)


        assignments = self.get_queryset().filter(student_id=student_id)
        serializer = ManualAssignmentListSerializer(assignments, many=True)
        
        # İstatistikler
        stats = {
            'total': assignments.count(),
            'draft': assignments.filter(effective_status=ManualAssignment.Status.DRAFT).count(),
            'assigned': assignments.filter(effective_status=ManualAssignment.Status.ASSIGNED).count(),
            'in_progress': assignments.filter(effective_status=ManualAssignment.Status.IN_PROGRESS).count(),
            'completed': assignments.filter(effective_status=ManualAssignment.Status.COMPLETED).count(),
            'overdue': assignments.filter(effective_status=ManualAssignment.Status.OVERDUE).count(),
            'at_risk': assignments.filter(risk_status=ManualAssignment.RiskStatus.AT_RISK).count(),
        }
        
        return Response({
            'success': True,
            'data': serializer.data,
            'stats': stats
        })
    
    @action(detail=False, methods=['get'])
    def coach_assignments(self, request):
        """
        Koça ait tüm ödevler
        GET /api/coaching/manual-assignments/coach_assignments/
        """

        kurum_id = get_secili_kurum_id(request)

        coach = request.user
        assignments = self.get_queryset().filter(coach=coach)
        if kurum_id:
            assignments = assignments.filter(student__kurum_id=kurum_id)
        serializer = ManualAssignmentListSerializer(assignments, many=True)
        
        return Response({
            'success': True,
            'data': serializer.data,
            'count': assignments.count()
        })

    @action(detail=False, methods=['get'])
    def kontrol_badge(self, request):
        """
        Sidebar Ödev Kontrol badge — yalnızca kontrol günü (due_date) bugün olanlar.
        overdue/pending alanları dashboard özeti için tüm bekleyenleri içerir.
        GET /api/coaching/manual-assignments/assignments/kontrol_badge/
        """
        from django.db.models.functions import TruncDate
        from django.utils import timezone as dj_tz

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        self._coaching_ctx = ctx
        queryset = self.get_queryset().filter(effective_status__in=KONTROL_BADGE_STATUSES)
        overdue = queryset.filter(effective_status=ManualAssignment.Status.OVERDUE).count()
        pending = queryset.filter(
            effective_status__in=(
                ManualAssignment.Status.ASSIGNED,
                ManualAssignment.Status.IN_PROGRESS,
            )
        ).count()

        today = dj_tz.localdate()
        tz = dj_tz.get_current_timezone()
        due_today = (
            queryset.exclude(due_date__isnull=True)
            .annotate(due_day=TruncDate('due_date', tzinfo=tz))
            .filter(due_day=today)
            .count()
        )

        return Response({
            'success': True,
            'data': {
                'count': due_today,
                'due_today': due_today,
                'overdue': overdue,
                'pending': pending,
            },
        })

    @action(detail=False, methods=['get'])
    def deleted_assignments(self, request):
        """
        Silinmiş ödev arşivi (yalnızca admin).
        GET /api/coaching/manual-assignments/assignments/deleted_assignments/
        """
        if not is_resource_admin(request.user):
            return Response({
                'success': False,
                'error': 'Bu listeye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        queryset = ManualAssignment.objects.filter(
            is_active=False,
        ).select_related(
            'student', 'coach', 'deleted_by',
        ).order_by('-deleted_at')

        queryset = filter_queryset_by_student_sube(queryset, ctx['sube_id'])
        queryset = filter_manual_assignments(queryset, request.user)
        serializer = ManualAssignmentDeletedSerializer(queryset, many=True)

        return Response({
            'success': True,
            'data': serializer.data,
            'count': queryset.count(),
        })

    @action(detail=True, methods=['post'])
    def restore(self, request, pk=None):
        """
        Yanlışlıkla silinen ödevi geri yükle (yalnızca admin).
        POST /api/coaching/manual-assignments/assignments/{id}/restore/
        """
        if not is_resource_admin(request.user):
            return Response({
                'success': False,
                'error': 'Bu işlem için yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        assignment = ManualAssignment.objects.filter(
            pk=pk, is_active=False,
        ).select_related('student').first()
        if not assignment:
            return Response({
                'success': False,
                'error': 'Silinmiş ödev bulunamadı.',
            }, status=status.HTTP_404_NOT_FOUND)

        gate = assert_coaching_student_sube_access(
            request, assignment.student.kurum_id, assignment.student.sube_id,
        )
        if gate:
            return gate

        # Silme kaydı (deleted_at/deleted_by/deletion_reason) audit görünürlüğü için
        # BİLEREK temizlenmiyor — "kim, ne zaman, neden sildi" bilgisi kalıcı olarak
        # kaybolmasın. Sadece is_active tekrar True yapılır ve kim/ne zaman geri
        # yüklediği ayrı alanlarda (restored_at/restored_by) kayıt altına alınır.
        assignment.is_active = True
        assignment.restored_at = timezone.now()
        assignment.restored_by = request.user
        assignment.save(update_fields=[
            'is_active', 'restored_at', 'restored_by', 'updated_at',
        ])

        # ── Takvim Entegrasyonu — silme sırasında kaldırılan etkinliği geri ekle ──
        self._sync_to_calendar(assignment, request.user.id)

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': 'Ödev geri yüklendi.',
        })

    @action(detail=False, methods=['get'])
    def last_quota_defaults(self, request):
        """Son paragraf/problem ödevindeki kitap ve günlük soru sayısı."""
        from apps.ogrenci.domain.models import Ogrenci
        from apps.student_resources.services.routine_quota import last_quota_defaults_for_student

        student_id = request.query_params.get('student_id')
        if not student_id:
            return Response({
                'success': False,
                'error': 'student_id parametresi gerekli',
            }, status=status.HTTP_400_BAD_REQUEST)

        student = Ogrenci.objects.filter(pk=student_id).only('id', 'kurum_id', 'sube_id').first()
        if not student:
            return Response({
                'success': False,
                'error': 'Öğrenci bulunamadı.',
            }, status=status.HTTP_404_NOT_FOUND)

        gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
        if gate:
            return gate
        if not user_can_access_student(request.user, student.id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        return Response({
            'success': True,
            'data': last_quota_defaults_for_student(student.id),
        })

    @action(detail=False, methods=['get'])
    def content_task_history(self, request):
        """
        Öğrencinin daha önce verilen görevlerin content bazlı geçmişi.
        GET /api/coaching/manual-assignments/assignments/content_task_history/?student_id={id}
        
        Döndürür: content_id → {completion_status, task_completion_percent, completed_question_count, assignment_title, ...}
        Aynı content birden fazla ödevde varsa EN SON (en güncel) durumu döner.
        Eski ödev raporları ETKİLENMEZ — sadece frontend bilgi amaçlı kullanır.
        """
        from apps.ogrenci.domain.models import Ogrenci

        student_id = request.query_params.get('student_id')
        if not student_id:
            return Response({
                'success': False,
                'error': 'student_id parametresi gerekli'
            }, status=status.HTTP_400_BAD_REQUEST)

        student = Ogrenci.objects.filter(pk=student_id).only('id', 'kurum_id', 'sube_id').first()
        if not student:
            return Response({
                'success': False,
                'error': 'Öğrenci bulunamadı.'
            }, status=status.HTTP_404_NOT_FOUND)

        gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
        if gate:
            return gate
        if not user_can_access_student(request.user, student.id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        # Bu öğrencinin aktif, DRAFT olmayan ödevlerindeki tüm görevleri çek.
        # content SET_NULL olmuş (kitap yeniden yapılandırılmış) görevler de dahil —
        # bunlar content_resolve ile güncel içeriğe eşlenir.
        from .content_resolve import resolve_content_for_orphan_task

        tasks = AssignmentTask.objects.filter(
            lesson_block__assignment__student_id=student_id,
            lesson_block__assignment__is_active=True,
        ).exclude(
            lesson_block__assignment__status=ManualAssignment.Status.DRAFT
        ).filter(
            Q(content__isnull=False) | Q(lesson_block__resource_book_id__isnull=False)
        ).select_related(
            'lesson_block__assignment',
            'lesson_block__resource_book',
            'content',
            'content__topic',
            'content__topic__unit',
        ).order_by('lesson_block__assignment__created_at')  # Eskiden yeniye

        def _resolved_content(task):
            if task.content_id and task.content:
                return task.content
            return resolve_content_for_orphan_task(task)

        def _scope_ids(task, content):
            if content and content.topic_id:
                topic = content.topic
                unit_id = topic.unit_id
                book_id = topic.unit.book_id if topic.unit_id else None
                return unit_id, book_id
            # Orphan / eşlenemeyen görevlerde kitap ilerlemesi için lesson_block fallback
            book_id = getattr(task.lesson_block, 'resource_book_id', None)
            return None, book_id

        def _history_row(task, assignment, content_id, unit_id, book_id):
            return {
                'content_id': content_id,
                'completion_status': task.completion_status,
                'task_completion_percent': task.task_completion_percent,
                'completed_question_count': task.completed_question_count or 0,
                'question_count': task.question_count or 0,
                'assignment_id': assignment.id,
                'assignment_title': assignment.title,
                'assignment_status': assignment.status,
                'evaluated_at': task.evaluated_at.isoformat() if task.evaluated_at else None,
                'unit_id': unit_id,
                'book_id': book_id,
            }

        # content_id bazlı grupla — aynı content birden fazla ödevde varsa
        # Sadece DEĞERLENDİRİLMİŞ görevleri dikkate al (PENDING olanlarda henüz değerlendirme yok)
        # En son değerlendirilen durumu al
        history = {}
        for task in tasks:
            content = _resolved_content(task)
            cid = content.id if content else task.content_id
            if not cid:
                continue

            assignment = task.lesson_block.assignment
            unit_id, book_id = _scope_ids(task, content)

            # PENDING = henüz değerlendirilmemiş, bunu atla (eğer daha önce değerlendirilmiş varsa)
            if task.completion_status == 'PENDING':
                # Eğer bu content için daha önce bir kayıt yoksa yine de ekle (ama PENDING olarak)
                if cid not in history:
                    history[cid] = _history_row(task, assignment, cid, unit_id, book_id)
                continue

            # Değerlendirilmiş görev — her zaman güncelle (eskiden yeniye sıralı olduğu için en son kalır)
            history[cid] = _history_row(task, assignment, cid, unit_id, book_id)

        def _effective_pct(row):
            status = row.get('completion_status')
            if status == 'DONE':
                return 100
            if status == 'NOT_DONE':
                return 0
            if status == 'PARTIAL':
                try:
                    return max(0, min(100, int(row.get('task_completion_percent') or 0)))
                except (TypeError, ValueError):
                    return 0
            return 0  # PENDING — ödev verilmiş, henüz kontrol yok

        by_book = {}
        by_unit = {}
        for row in history.values():
            pct = _effective_pct(row)
            for key, bucket in (('book_id', by_book), ('unit_id', by_unit)):
                scope_id = row.get(key)
                if not scope_id:
                    continue
                agg = bucket.setdefault(scope_id, {'sum': 0, 'assigned': 0})
                agg['sum'] += pct
                agg['assigned'] += 1

        # Kitap yüzdesi: tüm kitabın aktif içerik sayısına göre
        # (ödev verilmemiş içerikler %0 — payda = kitaptaki toplam içerik)
        book_totals = {}
        book_ids = [sid for sid in by_book.keys() if sid]
        if book_ids:
            from django.db.models import Count
            from apps.resources.models import ResourceContent

            for row in (
                ResourceContent.objects.filter(
                    aktif_mi=True,
                    topic__unit__book_id__in=book_ids,
                )
                .values('topic__unit__book_id')
                .annotate(total=Count('id'))
            ):
                book_totals[row['topic__unit__book_id']] = row['total'] or 0

        by_book_out = {}
        for sid, agg in by_book.items():
            assigned = agg['assigned']
            total = book_totals.get(sid) or 0
            if total > 0:
                percent = round(agg['sum'] / total)
            else:
                # İçerik sayısı bulunamazsa atanmış ortalamasına düş
                percent = round(agg['sum'] / assigned) if assigned else 0
            by_book_out[str(sid)] = {
                'assigned': assigned,
                'total': total,
                'percent': max(0, min(100, percent)),
            }

        by_unit_out = {}
        for sid, agg in by_unit.items():
            assigned = agg['assigned']
            by_unit_out[str(sid)] = {
                'assigned': assigned,
                'percent': round(agg['sum'] / assigned) if assigned else 0,
            }

        return Response({
            'success': True,
            'data': history,
            'by_book': by_book_out,
            'by_unit': by_unit_out,
            'count': len(history),
        })

    @action(detail=False, methods=['post'])
    def student_resources(self, request):
        """
        Öğrenci Kaynak Havuzu Filtreleme
        POST /api/coaching/manual-assignments/student_resources/
        
        Body: {
            "student_id": 1,
            "lesson_id": 2  (optional),
            "resource_type": "SORU_BANKASI"  (optional)
        }
        """
        serializer = StudentResourceFilterSerializer(data=request.data)
        if not serializer.is_valid():
            return Response({
                'success': False,
                'error': serializer.errors
            }, status=status.HTTP_400_BAD_REQUEST)
        
        student_id = serializer.validated_data['student_id']
        lesson_id = serializer.validated_data.get('lesson_id')
        resource_type = serializer.validated_data.get('resource_type')
        publisher = serializer.validated_data.get('publisher')

        if not user_can_access_student(request.user, student_id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.'
            }, status=status.HTTP_403_FORBIDDEN)

        # Öğrencinin kaynak havuzundan kaynakları getir
        from apps.student_resources.models import StudentResourceAssignment
        from apps.resources.models import ResourceBook
        from apps.resources.scoping import filter_books_for_request

        # Öğrenciye atanmış kaynaklar
        assigned_resources = StudentResourceAssignment.objects.filter(
            student_id=student_id,
            is_active=True
        ).values_list('resource_book_id', flat=True)

        resources = filter_books_for_request(
            ResourceBook.objects.filter(
                id__in=assigned_resources,
                aktif_mi=True
            ).select_related('ders', 'book_type', 'sinif_seviyesi'),
            request,
        )

        if lesson_id:
            resources = resources.filter(ders_id=lesson_id)

        from apps.student_resources.filters import filter_resource_books_by_type_publisher
        resources = filter_resource_books_by_type_publisher(
            resources,
            resource_type=resource_type,
            publisher=publisher,
        )

        resources_data = [serialize_pool_resource_book(resource) for resource in resources]

        return Response({
            'success': True,
            'data': resources_data,
            'count': len(resources_data)
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def assign(self, request, pk=None):
        """
        Taslak ödevi öğrenciye ata
        POST /api/coaching/manual-assignments/{id}/assign/
        """
        assignment = self.get_object()
        
        if assignment.status != ManualAssignment.Status.DRAFT:
            return Response({
                'success': False,
                'error': 'Sadece taslak ödevler atanabilir'
            }, status=status.HTTP_400_BAD_REQUEST)
        
        # Durumu güncelle
        assignment.status = ManualAssignment.Status.ASSIGNED
        assignment.risk_status = ManualAssignment.RiskStatus.PENDING_START
        assignment.assigned_date = timezone.now()
        assignment.save()
        
        # ── Takvim Entegrasyonu — Atanan ödev takvime eklenir ──
        self._sync_to_calendar(assignment, request.user.id)
        
        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': 'Ödev başarıyla atandı'
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def update_risk_status(self, request, pk=None):
        """
        Risk durumu güncelle
        POST /api/coaching/manual-assignments/{id}/update_risk_status/
        Body: {"risk_status": "AT_RISK"}
        """
        assignment = self.get_object()
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked
        risk_status = request.data.get('risk_status')
        
        if not risk_status or risk_status not in dict(ManualAssignment.RiskStatus.choices):
            return Response({
                'success': False,
                'error': 'Geçersiz risk durumu'
            }, status=status.HTTP_400_BAD_REQUEST)
        
        assignment.risk_status = risk_status
        assignment.save()
        
        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': 'Risk durumu güncellendi'
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def postpone(self, request, pk=None):
        """
        \u00d6devi ertele
        POST /api/coaching/manual-assignments/{id}/postpone/
        Body: {"new_due_date": "2026-03-01T23:59:00Z", "reason": "..."}
        """
        assignment = self.get_object()
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked
        new_due_date = request.data.get('new_due_date')
        reason = request.data.get('reason', '')
        
        if not new_due_date:
            return Response({
                'success': False,
                'error': 'Yeni teslim tarihi gerekli'
            }, status=status.HTTP_400_BAD_REQUEST)
        
        parsed_date, parse_error = _parse_assignment_due_datetime(new_due_date)
        if parse_error:
            return Response({
                'success': False,
                'error': parse_error,
            }, status=status.HTTP_400_BAD_REQUEST)
        if timezone.localtime(parsed_date).date() <= timezone.localdate():
            return Response({
                'success': False,
                'error': 'Yeni teslim tarihi bugünden sonra olmalıdır'
            }, status=status.HTTP_400_BAD_REQUEST)
        
        if assignment.postpone_count >= assignment.max_postpone:
            return Response({
                'success': False,
                'error': f'Bu \u00f6dev en fazla {assignment.max_postpone} kez ertelenebilir'
            }, status=status.HTTP_400_BAD_REQUEST)
        
        # Orijinal tarihi kaydet (ilk ertelemede)
        if not assignment.original_due_date:
            assignment.original_due_date = assignment.due_date
        
        assignment.due_date = parsed_date
        assignment.postpone_count += 1
        assignment.postpone_reason = reason
        
        # E\u011fer s\u00fcresi ge\u00e7mi\u015fse durumu g\u00fcncelle
        if assignment.status == ManualAssignment.Status.OVERDUE:
            assignment.status = ManualAssignment.Status.ASSIGNED
        
        assignment.save()
        self._sync_to_calendar(assignment, request.user.id)
        
        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(
                assignment, context={'request': request},
            ).data,
            'message': f'Ödev ertelendi ({assignment.postpone_count}/{assignment.max_postpone})'
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reactivate(self, request, pk=None):
        """
        Kontrol günü geçmiş ödevi yönetici yeniden aktif eder.
        Erteleme hakkını tüketmez; yeni kontrol günü verilir.

        POST /api/coaching/manual-assignments/assignments/{id}/reactivate/
        Body: {"new_due_date": "2026-08-27T23:59:00", "reason": "..."}
        """
        assignment = self.get_object()
        if not can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Kontrol günü geçmiş ödevi yalnızca yönetici yeniden aktif edebilir.',
            }, status=status.HTTP_403_FORBIDDEN)

        new_due_date = request.data.get('new_due_date')
        reason = (request.data.get('reason') or '').strip()
        if not new_due_date:
            return Response({
                'success': False,
                'error': 'Yeni kontrol günü gerekli',
            }, status=status.HTTP_400_BAD_REQUEST)

        parsed_date, parse_error = _parse_assignment_due_datetime(new_due_date)
        if parse_error:
            return Response({
                'success': False,
                'error': parse_error,
            }, status=status.HTTP_400_BAD_REQUEST)

        parsed_local = timezone.localtime(parsed_date)
        if parsed_local.date() < timezone.localdate():
            return Response({
                'success': False,
                'error': 'Yeni kontrol günü bugünden önce olamaz',
            }, status=status.HTTP_400_BAD_REQUEST)

        apply_new_control_date(assignment, parsed_date, reason)
        assignment.save()
        self._sync_to_calendar(assignment, request.user.id)

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(
                assignment, context={'request': request},
            ).data,
            'message': 'Ödev yeniden aktif edildi. Kontrol günü güncellendi.',
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def open_for_coach(self, request, pk=None):
        """
        Kontrol tarihi geçmiş ödevi yönetici koça açar.
        Koç yeni kontrol tarihi belirleyebilir; değerlendirme kilidi durur.

        POST /api/coaching/manual-assignments/assignments/{id}/open_for_coach/
        """
        assignment = self.get_object()
        if not can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Kontrol tarihi geçmiş ödevi yalnızca yönetici koça açabilir.',
            }, status=status.HTTP_403_FORBIDDEN)

        if assignment.control_opened_for_coach:
            return Response({
                'success': True,
                'data': ManualAssignmentDetailSerializer(
                    assignment, context={'request': request},
                ).data,
                'message': 'Ödev zaten koça açık.',
            })

        if not assignment_control_date_passed(assignment):
            return Response({
                'success': False,
                'error': 'Kontrol tarihi henüz geçmemiş ödev koça açılamaz.',
            }, status=status.HTTP_400_BAD_REQUEST)

        assignment.control_opened_for_coach = True
        assignment.control_opened_at = timezone.now()
        assignment.control_opened_by = request.user
        clear_unlock_request(assignment)
        assignment.save(update_fields=[
            'control_opened_for_coach',
            'control_opened_at',
            'control_opened_by',
            'unlock_requested_at',
            'unlock_requested_by',
            'unlock_request_reason',
            'updated_at',
        ])

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(
                assignment, context={'request': request},
            ).data,
            'message': 'Ödev koça açıldı. Koç yeni kontrol tarihi belirleyebilir.',
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def request_unlock(self, request, pk=None):
        """
        Koç, kontrol günü geçmiş (kilitli) ödev için yöneticiye kilit açma talebi gönderir.

        POST /api/coaching/manual-assignments/assignments/{id}/request_unlock/
        Body: {"reason": "..."} (opsiyonel)
        """
        assignment = self.get_object()
        if can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Yöneticiler talep göndermeden kilidi doğrudan açabilir.',
            }, status=status.HTTP_400_BAD_REQUEST)

        if assignment.control_opened_for_coach:
            return Response({
                'success': True,
                'data': ManualAssignmentDetailSerializer(
                    assignment, context={'request': request},
                ).data,
                'message': 'Bu ödev zaten koça açılmış. Yeni kontrol tarihi belirleyebilirsiniz.',
            })

        if assignment.unlock_requested_at:
            return Response({
                'success': True,
                'data': ManualAssignmentDetailSerializer(
                    assignment, context={'request': request},
                ).data,
                'message': 'Açma talebi zaten yöneticiye iletildi.',
            })

        if not is_assignment_control_locked(assignment):
            return Response({
                'success': False,
                'error': 'Kilitli olmayan ödev için açma talebi gönderilemez.',
            }, status=status.HTTP_400_BAD_REQUEST)

        reason = (request.data.get('reason') or '').strip()[:500]
        assignment.unlock_requested_at = timezone.now()
        assignment.unlock_requested_by = request.user
        assignment.unlock_request_reason = reason
        assignment.save(update_fields=[
            'unlock_requested_at',
            'unlock_requested_by',
            'unlock_request_reason',
            'updated_at',
        ])

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(
                assignment, context={'request': request},
            ).data,
            'message': 'Açma talebi yöneticiye gönderildi.',
        })

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def bulk_open_for_coach(self, request):
        """
        Yönetici birden fazla gecikmiş/kilitli ödevi tek seferde koça açar.

        POST /api/coaching/manual-assignments/assignments/bulk_open_for_coach/
        Body: {"ids": [1, 2, 3]}
        """
        if not can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Toplu kilit açma işlemini yalnızca yönetici yapabilir.',
            }, status=status.HTTP_403_FORBIDDEN)

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        raw_ids = request.data.get('ids') or []
        if not isinstance(raw_ids, list) or not raw_ids:
            return Response({
                'success': False,
                'error': 'En az bir ödev seçilmelidir.',
            }, status=status.HTTP_400_BAD_REQUEST)

        qs = filter_manual_assignments(
            ManualAssignment.objects.select_related('student').filter(is_active=True, id__in=raw_ids),
            request.user,
        )
        qs = filter_queryset_by_student_sube(qs, ctx['sube_id'])

        updated_ids = []
        skipped_count = 0
        now = timezone.now()
        grace = get_control_lock_grace_days(ctx.get('kurum_id'))
        for assignment in qs:
            if assignment.control_opened_for_coach or not assignment_control_date_passed(assignment, grace_days=grace):
                skipped_count += 1
                continue
            assignment.control_opened_for_coach = True
            assignment.control_opened_at = now
            assignment.control_opened_by = request.user
            clear_unlock_request(assignment)
            assignment.save(update_fields=[
                'control_opened_for_coach',
                'control_opened_at',
                'control_opened_by',
                'unlock_requested_at',
                'unlock_requested_by',
                'unlock_request_reason',
                'updated_at',
            ])
            updated_ids.append(assignment.id)

        return Response({
            'success': True,
            'data': {
                'updated_count': len(updated_ids),
                'skipped_count': skipped_count,
                'updated_ids': updated_ids,
            },
            'message': f'{len(updated_ids)} ödev koça açıldı.',
        })

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def bulk_set_control_date(self, request):
        """
        Yönetici birden fazla gecikmiş/kilitli ödeve tek seferde yeni kontrol tarihi verir.

        POST /api/coaching/manual-assignments/assignments/bulk_set_control_date/
        Body: {"ids": [1, 2, 3], "new_due_date": "2026-12-25T23:59:00", "reason": "..."}
        """
        if not can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Toplu kontrol tarihi verme işlemini yalnızca yönetici yapabilir.',
            }, status=status.HTTP_403_FORBIDDEN)

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err

        raw_ids = request.data.get('ids') or []
        new_due_date = request.data.get('new_due_date')
        reason = (request.data.get('reason') or '').strip()
        if not isinstance(raw_ids, list) or not raw_ids:
            return Response({
                'success': False,
                'error': 'En az bir ödev seçilmelidir.',
            }, status=status.HTTP_400_BAD_REQUEST)
        if not new_due_date:
            return Response({
                'success': False,
                'error': 'Yeni kontrol tarihi gerekli.',
            }, status=status.HTTP_400_BAD_REQUEST)

        parsed_date, parse_error = _parse_assignment_due_datetime(new_due_date)
        if parse_error:
            return Response({
                'success': False,
                'error': parse_error,
            }, status=status.HTTP_400_BAD_REQUEST)

        if timezone.localtime(parsed_date).date() < timezone.localdate():
            return Response({
                'success': False,
                'error': 'Yeni kontrol günü bugünden önce olamaz.',
            }, status=status.HTTP_400_BAD_REQUEST)

        qs = filter_manual_assignments(
            ManualAssignment.objects.select_related('student').filter(is_active=True, id__in=raw_ids),
            request.user,
        )
        qs = filter_queryset_by_student_sube(qs, ctx['sube_id'])

        updated_ids = []
        skipped_count = 0
        grace = get_control_lock_grace_days(ctx.get('kurum_id'))
        for assignment in qs:
            if not (assignment.control_opened_for_coach or assignment_control_date_passed(assignment, grace_days=grace)):
                skipped_count += 1
                continue
            apply_new_control_date(assignment, parsed_date, reason)
            assignment.save()
            self._sync_to_calendar(assignment, request.user.id)
            updated_ids.append(assignment.id)

        return Response({
            'success': True,
            'data': {
                'updated_count': len(updated_ids),
                'skipped_count': skipped_count,
                'updated_ids': updated_ids,
            },
            'message': f'{len(updated_ids)} ödevin kontrol tarihi güncellendi.',
        })

    @action(detail=False, methods=['get', 'post', 'patch'])
    def lock_settings(self, request):
        """
        Kurum bazlı ödev kontrol kilit tolerans süresi (gün).
        GET /api/coaching/manual-assignments/assignments/lock_settings/
        PATCH /api/coaching/manual-assignments/assignments/lock_settings/
        Body: {"grace_days": 0 | 1 | 2 | ... (0-14)}
        """
        from apps.coaching.models import AssignmentControlLockSetting

        ctx, err = mandatory_coaching_context(request)
        if err:
            return err
        kurum_id = ctx.get('kurum_id')
        if not kurum_id:
            return Response({
                'success': False,
                'error': 'Kurum bağlamı gerekli.',
            }, status=status.HTTP_400_BAD_REQUEST)

        if request.method == 'GET':
            return Response({
                'success': True,
                'data': {
                    'grace_days': get_control_lock_grace_days(kurum_id),
                    'can_edit': can_override_assignment_control_lock(request.user),
                },
            })

        if not can_override_assignment_control_lock(request.user):
            return Response({
                'success': False,
                'error': 'Kilit tolerans ayarını yalnızca yönetici değiştirebilir.',
            }, status=status.HTTP_403_FORBIDDEN)

        raw_days = request.data.get('grace_days')
        try:
            grace_days = int(raw_days)
        except (TypeError, ValueError):
            return Response({
                'success': False,
                'error': 'Tolerans süresi 0 ile 14 arasında tam sayı olmalıdır.',
            }, status=status.HTTP_400_BAD_REQUEST)

        if grace_days < 0 or grace_days > 14:
            return Response({
                'success': False,
                'error': 'Tolerans süresi 0 ile 14 arasında olmalıdır.',
            }, status=status.HTTP_400_BAD_REQUEST)

        setting, _ = AssignmentControlLockSetting.objects.update_or_create(
            kurum_id=kurum_id,
            defaults={
                'grace_days': grace_days,
                'updated_by': request.user,
            },
        )
        return Response({
            'success': True,
            'data': {
                'grace_days': setting.grace_days,
                'can_edit': True,
            },
            'message': f'Kilit tolerans süresi {setting.grace_days} gün olarak kaydedildi.',
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def set_control_date(self, request, pk=None):
        """
        Gecikmiş / koça açılmış ödev için yeni kontrol tarihi.
        Erteleme hakkını tüketmez.

        POST /api/coaching/manual-assignments/assignments/{id}/set_control_date/
        Body: {"new_due_date": "2026-08-29T23:59:00", "reason": "..."}
        """
        assignment = self.get_object()
        if not can_set_new_control_date(assignment, request.user):
            return Response({
                'success': False,
                'error': (
                    'Yeni kontrol tarihi belirlemek için yöneticinin '
                    'bu ödevi koça açması gerekir.'
                ),
            }, status=status.HTTP_403_FORBIDDEN)

        new_due_date = request.data.get('new_due_date')
        reason = (request.data.get('reason') or '').strip()
        if not new_due_date:
            return Response({
                'success': False,
                'error': 'Yeni kontrol günü gerekli',
            }, status=status.HTTP_400_BAD_REQUEST)

        parsed_date, parse_error = _parse_assignment_due_datetime(new_due_date)
        if parse_error:
            return Response({
                'success': False,
                'error': parse_error,
            }, status=status.HTTP_400_BAD_REQUEST)

        parsed_local = timezone.localtime(parsed_date)
        if parsed_local.date() < timezone.localdate():
            return Response({
                'success': False,
                'error': 'Yeni kontrol günü bugünden önce olamaz',
            }, status=status.HTTP_400_BAD_REQUEST)

        apply_new_control_date(assignment, parsed_date, reason)
        assignment.save()
        self._sync_to_calendar(assignment, request.user.id)

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(
                assignment, context={'request': request},
            ).data,
            'message': 'Yeni kontrol tarihi kaydedildi.',
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def update_late_note(self, request, pk=None):
        """
        Geç teslim notu ekle/güncelle
        POST /api/coaching/manual-assignments/{id}/update_late_note/
        Body: {"late_submission_note": "Hastalık nedeniyle..."}
        """
        assignment = self.get_object()
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked
        note = request.data.get('late_submission_note', '')
        assignment.late_submission_note = note
        assignment.save(update_fields=['late_submission_note', 'updated_at'])
        
        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': 'Geç teslim notu güncellendi'
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def mark_all_not_done(self, request, pk=None):
        """
        Tüm görevleri Yapmadı olarak işaretle (öğrenci gelmedi / ödev getirilmedi)
        POST /api/coaching/manual-assignments/{id}/mark_all_not_done/
        Body: {"reason": "NOT_BROUGHT", "note": "..."}
        """
        assignment = self.get_object()
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked
        reason = request.data.get('reason', 'OTHER')
        if not reason:
            reason = 'OTHER'
        if reason not in VALID_NON_SUBMISSION_REASONS:
            return Response({
                'success': False,
                'error': (
                    'Geçersiz ödev getirilmeme sebebi. '
                    f'Geçerli değerler: {", ".join(sorted(VALID_NON_SUBMISSION_REASONS))}'
                ),
            }, status=status.HTTP_400_BAD_REQUEST)

        note = request.data.get('note', '')
        
        # Tüm görevleri NOT_DONE yap
        tasks = AssignmentTask.objects.filter(lesson_block__assignment=assignment)
        updated = tasks.update(
            completion_status='NOT_DONE',
            task_completion_percent=0,
            completed_question_count=0,
            completed_page_count=0,
            status=AssignmentTask.TaskStatus.NOT_DONE,
            completed_at=None,
            evaluated_at=timezone.now(),
        )
        
        # Assignment'a sebep ve notu kaydet
        assignment.non_submission_reason = reason
        assignment.non_submission_note = note
        assignment.completion_percent = 0
        assignment.status = ManualAssignment.Status.COMPLETED
        assignment.completed_date = timezone.now()
        assignment.save(update_fields=[
            'non_submission_reason', 'non_submission_note',
            'completion_percent', 'status', 'completed_date', 'updated_at'
        ])

        # Bağlı kaynak atamasının ilerlemesi de güncellensin — aksi halde
        # kaynak havuzu "devam ediyor" gösterirken ödev "tamamlandı (%0)" olur.
        from .services.progress_sync import sync_source_assignment_progress
        sync_source_assignment_progress(assignment)

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'message': f'Tüm görevler ({updated} adet) Yapmadı olarak işaretlendi'
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reset_all_tasks(self, request, pk=None):
        """
        Tüm değerlendirilmiş görevleri sıfırla.
        POST /api/coaching/manual-assignments/assignments/{id}/reset_all_tasks/
        """
        assignment = self.get_object()
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked

        tasks = AssignmentTask.objects.filter(
            lesson_block__assignment=assignment,
        ).exclude(completion_status='PENDING')

        reset_count = 0
        with transaction.atomic():
            for task in tasks:
                reset_task_evaluation(task)
                reset_count += 1

            update_fields = []
            if assignment.non_submission_reason:
                assignment.non_submission_reason = ''
                update_fields.append('non_submission_reason')
            if assignment.non_submission_note:
                assignment.non_submission_note = ''
                update_fields.append('non_submission_note')
            if update_fields:
                update_fields.append('updated_at')
                assignment.save(update_fields=update_fields)

            update_assignment_completion_from_tasks(assignment)

        return Response({
            'success': True,
            'data': ManualAssignmentDetailSerializer(assignment).data,
            'reset_count': reset_count,
            'message': f'{reset_count} görev sıfırlandı.',
        })
    
    @action(detail=True, methods=['get'])
    def report(self, request, pk=None):
        """
        Ödev sonuç raporu verileri (zenginleştirilmiş)
        GET /api/coaching/manual-assignments/{id}/report/
        
        İçerir:
        - Ödev detay verisi + report_summary
        - overall_stats: Öğrencinin TÜM ödev istatistikleri
        - topic_cumulative: Aynı konudan tüm ödevlerdeki kümülatif soru/sayfa
        - lesson_cumulative: Ders bazlı kümülatif istatistik
        - recent_trend: Son 8 ödevin tamamlanma trendi
        """
        from collections import defaultdict
        from django.db.models import Sum, Avg, F

        from .completion_utils import (
            build_assignment_outcome_stats,
            compute_weighted_completion_percent,
        )

        assignment = self._get_assignment_for_report(pk)
        detail_data = ManualAssignmentDetailSerializer(assignment).data
        
        # ═══ 1) Öğrencinin TÜM ödevlerinden genel istatistik ═══
        all_assignments = ManualAssignment.objects.filter(
            student=assignment.student,
            is_active=True
        ).exclude(status='DRAFT')
        
        all_tasks = AssignmentTask.objects.filter(
            lesson_block__assignment__in=all_assignments
        ).select_related('lesson_block')
        all_tasks = list(all_tasks)

        tasks_by_assignment = defaultdict(list)
        for task in all_tasks:
            tasks_by_assignment[task.lesson_block.assignment_id].append(task)

        all_assignments_list = list(all_assignments)
        total_assignments = len(all_assignments_list)
        completed_assignments = sum(
            1 for a in all_assignments_list if a.status == 'COMPLETED'
        )
        total_tasks_all = len(all_tasks)
        done_tasks_all = sum(t.completion_status == 'DONE' for t in all_tasks)
        partial_tasks_all = sum(t.completion_status == 'PARTIAL' for t in all_tasks)
        not_done_tasks_all = sum(t.completion_status == 'NOT_DONE' for t in all_tasks)
        pending_tasks_all = sum(t.completion_status == 'PENDING' for t in all_tasks)

        total_questions_all = sum(t.question_count or 0 for t in all_tasks)
        completed_questions_all = sum(t.completed_question_count or 0 for t in all_tasks)
        total_pages_all = sum(t.page_count or 0 for t in all_tasks)
        completed_pages_all = sum(t.completed_page_count or 0 for t in all_tasks)

        avg_completion = compute_weighted_completion_percent(all_tasks)

        outcome_stats = build_assignment_outcome_stats(
            all_assignments_list, tasks_by_assignment
        )

        overall_stats = {
            'total_assignments': total_assignments,
            'completed_assignments': completed_assignments,
            'in_progress_assignments': sum(
                1 for a in all_assignments_list if a.status == 'IN_PROGRESS'
            ),
            'overdue_assignments': sum(
                1 for a in all_assignments_list if a.status == 'OVERDUE'
            ),
            **outcome_stats,
            'total_tasks_all': total_tasks_all,
            'done_tasks_all': done_tasks_all,
            'partial_tasks_all': partial_tasks_all,
            'not_done_tasks_all': not_done_tasks_all,
            'pending_tasks_all': pending_tasks_all,
            'total_questions_all': total_questions_all,
            'completed_questions_all': completed_questions_all,
            'total_pages_all': total_pages_all,
            'completed_pages_all': completed_pages_all,
            'overall_completion_percent': avg_completion,
            'assignment_completion_percent': round(
                (completed_assignments / total_assignments * 100)
                if total_assignments > 0 else 0
            ),
            'question_completion_percent_all': round(
                (completed_questions_all / total_questions_all * 100)
                if total_questions_all > 0 else 0
            ),
        }
        
        # ═══ 2) Konu bazlı kümülatif istatistik ═══
        # Bu ödevdeki her konu için, o konudan o güne kadar toplam ne kadar çözülmüş
        current_lessons = assignment.lessons.all()
        topic_cumulative = []
        
        for lesson in current_lessons:
            # Bu konuyla aynı topic_name'e sahip tüm ödevlerdeki görevleri bul
            topic = lesson.topic_name
            ders_id = lesson.lesson_id
            
            if not topic and not ders_id:
                continue
            
            # Aynı ders + konu kombinasyonundaki TÜM görevler (tüm ödevlerden)
            filter_q = Q(
                lesson_block__assignment__student=assignment.student,
                lesson_block__assignment__is_active=True,
            )
            # Konu ve/veya ders filtresi
            if topic:
                filter_q &= Q(lesson_block__topic_name=topic)
            if ders_id:
                filter_q &= Q(lesson_block__lesson_id=ders_id)
            
            cumulative_tasks = AssignmentTask.objects.filter(filter_q)
            
            cum_total_q = sum(t.question_count or 0 for t in cumulative_tasks)
            cum_done_q = sum(t.completed_question_count or 0 for t in cumulative_tasks)
            cum_total_p = sum(t.page_count or 0 for t in cumulative_tasks)
            cum_done_p = sum(t.completed_page_count or 0 for t in cumulative_tasks)
            cum_task_count = cumulative_tasks.count()
            cum_done_task_count = cumulative_tasks.filter(completion_status='DONE').count()
            cum_assignment_count = cumulative_tasks.values('lesson_block__assignment').distinct().count()
            
            # Bu ödevdeki konu istatistikleri
            current_tasks = lesson.tasks.all()
            cur_total_q = sum(t.question_count or 0 for t in current_tasks)
            cur_done_q = sum(t.completed_question_count or 0 for t in current_tasks)
            cur_total_p = sum(t.page_count or 0 for t in current_tasks)
            cur_done_p = sum(t.completed_page_count or 0 for t in current_tasks)
            
            topic_cumulative.append({
                'lesson_id': lesson.id,
                'lesson_name': lesson.lesson.ad if lesson.lesson else '',
                'topic_name': topic or '',
                'resource_book_name': lesson.resource_book.ad if lesson.resource_book else '',
                # Bu ödevdeki
                'current_total_questions': cur_total_q,
                'current_completed_questions': cur_done_q,
                'current_total_pages': cur_total_p,
                'current_completed_pages': cur_done_p,
                # Kümülatif (tüm ödevlerden)
                'cumulative_total_questions': cum_total_q,
                'cumulative_completed_questions': cum_done_q,
                'cumulative_total_pages': cum_total_p,
                'cumulative_completed_pages': cum_done_p,
                'cumulative_task_count': cum_task_count,
                'cumulative_done_task_count': cum_done_task_count,
                'cumulative_assignment_count': cum_assignment_count,
                'cumulative_completion_percent': round(
                    (cum_done_q / cum_total_q * 100) if cum_total_q > 0 else
                    (cum_done_p / cum_total_p * 100) if cum_total_p > 0 else
                    (cum_done_task_count / cum_task_count * 100) if cum_task_count > 0 else 0
                ),
            })
        
        # ═══ 3) Ders bazlı kümülatif istatistik (toplam) ═══
        lesson_cumulative = {}
        for tc in topic_cumulative:
            lname = tc['lesson_name']
            if lname not in lesson_cumulative:
                lesson_cumulative[lname] = {
                    'lesson_name': lname,
                    'total_questions': 0,
                    'completed_questions': 0,
                    'total_pages': 0,
                    'completed_pages': 0,
                    'total_topics': 0,
                }
            lesson_cumulative[lname]['total_questions'] += tc['cumulative_total_questions']
            lesson_cumulative[lname]['completed_questions'] += tc['cumulative_completed_questions']
            lesson_cumulative[lname]['total_pages'] += tc['cumulative_total_pages']
            lesson_cumulative[lname]['completed_pages'] += tc['cumulative_completed_pages']
            lesson_cumulative[lname]['total_topics'] += 1
        
        for v in lesson_cumulative.values():
            v['question_completion_percent'] = round(
                (v['completed_questions'] / v['total_questions'] * 100) if v['total_questions'] > 0 else 0
            )

        # ═══ 3b) Paragraf/problem kitabı — o güne kadar çözülen soru ═══
        book_cumulative = []
        seen_quota_books = set()
        as_of = assignment.created_at or timezone.now()
        for lesson in current_lessons:
            book_id = lesson.resource_book_id
            if not book_id:
                continue
            kinds = [
                (t.quota_kind or '').strip()
                for t in lesson.tasks.all()
                if (t.quota_kind or '').strip()
            ]
            if not kinds:
                continue
            kind = kinds[0]
            key = (book_id, kind)
            if key in seen_quota_books:
                continue
            seen_quota_books.add(key)

            book_tasks = AssignmentTask.objects.filter(
                quota_kind=kind,
                lesson_block__resource_book_id=book_id,
                lesson_block__assignment__student=assignment.student,
                lesson_block__assignment__is_active=True,
                lesson_block__assignment__created_at__lte=as_of,
            ).exclude(lesson_block__assignment__status='DRAFT')
            current_book_tasks = [t for t in lesson.tasks.all() if (t.quota_kind or '').strip() == kind]
            cum_total_q = sum(t.question_count or 0 for t in book_tasks)
            cum_done_q = sum(t.completed_question_count or 0 for t in book_tasks)
            book_cumulative.append({
                'resource_book': book_id,
                'resource_book_name': lesson.resource_book.ad if lesson.resource_book else '',
                'quota_kind': kind,
                'current_total_questions': sum(t.question_count or 0 for t in current_book_tasks),
                'current_completed_questions': sum(t.completed_question_count or 0 for t in current_book_tasks),
                'cumulative_total_questions': cum_total_q,
                'cumulative_completed_questions': cum_done_q,
                'cumulative_assignment_count': book_tasks.values(
                    'lesson_block__assignment'
                ).distinct().count(),
            })
        
        # ═══ 4) Son 8 ödevin tamamlanma trendi ═══
        recent_assignments = all_assignments.exclude(
            status='DRAFT'
        ).order_by('-created_at')[:8]
        
        recent_trend = []
        for ra in reversed(list(recent_assignments)):
            ra_tasks = tasks_by_assignment.get(ra.id, [])
            ra_total = len(ra_tasks)
            ra_done = sum(t.completion_status == 'DONE' for t in ra_tasks)
            ra_total_q = sum(t.question_count or 0 for t in ra_tasks)
            ra_done_q = sum(t.completed_question_count or 0 for t in ra_tasks)
            
            recent_trend.append({
                'id': ra.id,
                'title': ra.title,
                'assigned_date': ra.assigned_date.isoformat() if ra.assigned_date else None,
                'due_date': ra.due_date.isoformat() if ra.due_date else None,
                'status': ra.status,
                'completion_percent': ra.completion_percent,
                'total_tasks': ra_total,
                'done_tasks': ra_done,
                'total_questions': ra_total_q,
                'completed_questions': ra_done_q,
                'is_current': ra.id == assignment.id,
            })
        
        return Response({
            'success': True,
            'data': detail_data,
            'overall_stats': overall_stats,
            'topic_cumulative': topic_cumulative,
            'book_cumulative': book_cumulative,
            'lesson_cumulative': list(lesson_cumulative.values()),
            'recent_trend': recent_trend,
        })

    @action(detail=True, methods=['get'], url_path='notify-preview')
    def notify_preview(self, request, pk=None):
        """Ödev planı / rapor gönderim önizlemesi."""
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        notify_type = (request.query_params.get('type') or 'plan').strip().lower()
        if notify_type not in ('plan', 'report'):
            return Response({'success': False, 'error': 'type plan veya report olmalı.'}, status=400)

        kurum_id = self._get_kurum_id()
        if not kurum_id:
            return Response({'success': False, 'error': 'Kurum seçilmedi.'}, status=400)

        try:
            from .notification_service import AssignmentNotificationService

            preview = AssignmentNotificationService().preview(kurum_id, int(pk), notify_type, assignment=assignment)
        except ValueError as exc:
            return Response({'success': False, 'error': str(exc)}, status=400)

        return Response({
            'success': True,
            'data': {
                'notify_type': preview.notify_type,
                'assignment_id': preview.assignment_id,
                'assignment_title': preview.assignment_title,
                'operation_ledger_enabled': getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False),
                'student_name': preview.student_name,
                'pdf_title': preview.pdf_title,
                'send_mode': preview.send_mode,
                'meta_template_veli': preview.meta_template_veli,
                'meta_template_ogrenci': preview.meta_template_ogrenci,
                'recipients': [
                    {
                        'recipient_type': r.recipient_type,
                        'ogrenci_id': r.ogrenci_id,
                        'veli_id': r.veli_id,
                        'display_name': r.display_name,
                        'telefon': r.telefon,
                        'body': r.body,
                        'skip_reason': r.skip_reason,
                        'send_count': r.send_count,
                        'last_sent_at': r.last_sent_at,
                        'send_history': r.send_history,
                    }
                    for r in preview.recipients
                ],
            },
        })

    @action(detail=True, methods=['get'], url_path='notify-job')
    def notify_job(self, request, pk=None):
        if not getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False):
            return Response({'success': False, 'error': 'İşlem takibi henüz etkinleştirilmedi.'}, status=503)
        from .models import AssignmentOperation
        from .operations import operation_data
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({'success': False, 'error': 'Erişim yok.'}, status=403)
        from uuid import UUID
        try:
            job_id = UUID(request.query_params.get('job_id', ''))
        except (ValueError, TypeError, AttributeError):
            return Response({'success': False, 'error': 'Geçersiz işlem kimliği.'}, status=400)
        operation = AssignmentOperation.objects.filter(
            pk=job_id, assignment=assignment,
            kurum_id=self._get_kurum_id(), actor_id=request.user.pk, kind='notify',
        ).first()
        if not operation:
            return Response({'success': False, 'error': 'İşlem bulunamadı.'}, status=404)
        return Response({'success': True, 'data': operation_data(operation)})

    @action(detail=True, methods=['get'], url_path='report-pdf')
    def report_pdf(self, request, pk=None):
        """Sunucu tarafı: gerçek React print route → PDF."""
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        kurum_id = self._get_kurum_id()
        if not kurum_id:
            return Response({'success': False, 'error': 'Kurum seçilmedi.'}, status=400)

        orientation = (request.query_params.get('orientation') or 'portrait').strip().lower()
        if orientation not in ('portrait', 'landscape'):
            orientation = 'portrait'

        try:
            from .report_pdf_service import render_assignment_report_pdf

            pdf_bytes = render_assignment_report_pdf(
                int(pk),
                kurum_id,
                orientation=orientation,
            )
        except RuntimeError as exc:
            return Response({'success': False, 'error': str(exc)}, status=400)

        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        filename = _resolve_assignment_pdf_filename(pk, kurum_id, 'report')
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        return response

    @action(detail=True, methods=['get'], url_path='plan-pdf')
    def plan_pdf(self, request, pk=None):
        """Sunucu tarafı: ödev planı React print route → PDF (sonradan yeniden indirilebilir)."""
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        kurum_id = self._get_kurum_id()
        if not kurum_id:
            return Response({'success': False, 'error': 'Kurum seçilmedi.'}, status=400)

        orientation = (request.query_params.get('orientation') or 'portrait').strip().lower()
        if orientation not in ('portrait', 'landscape'):
            orientation = 'portrait'

        try:
            from .report_pdf_service import render_assignment_plan_pdf

            pdf_bytes = render_assignment_plan_pdf(
                int(pk),
                kurum_id,
                orientation=orientation,
            )
        except RuntimeError as exc:
            return Response({'success': False, 'error': str(exc)}, status=400)

        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        filename = _resolve_assignment_pdf_filename(pk, kurum_id, 'plan')
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        return response

    @action(detail=True, methods=['post'], url_path='render-report-pdf')
    def render_report_pdf(self, request, pk=None):
        """Ekran HTML'inden vektörel PDF üretir."""
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({'success': False, 'error': 'Bu öğrenciye erişim yetkiniz yok.'}, status=403)
        report_html = request.data.get('report_html')
        if not isinstance(report_html, str) or not report_html.strip():
            return Response({'success': False, 'error': 'report_html gerekli.'}, status=400)
        try:
            from apps.communication.application.html_to_pdf import render_html_to_pdf

            pdf_bytes = render_html_to_pdf(report_html.strip())
        except RuntimeError as exc:
            return Response({'success': False, 'error': str(exc)}, status=400)

        notify_type = (request.data.get('notify_type') or 'report').strip().lower()
        filename = _resolve_assignment_pdf_filename(pk, self._get_kurum_id(), notify_type)
        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        return response

    @action(
        detail=True,
        methods=['post'],
        url_path='notify-send',
        parser_classes=[MultiPartParser, FormParser, JSONParser],
    )
    def notify_send(self, request, pk=None):
        """Seçili veli / öğrenciye ödev planı veya rapor PDF gönder."""
        assignment = self.get_object()
        if not user_can_access_student(request.user, assignment.student_id):
            return Response({
                'success': False,
                'error': 'Bu öğrenciye erişim yetkiniz yok.',
            }, status=status.HTTP_403_FORBIDDEN)

        data = request.data
        notify_type = (data.get('notify_type') or data.get('type') or 'plan').strip().lower()
        if notify_type not in ('plan', 'report'):
            return Response({'success': False, 'error': 'notify_type plan veya report olmalı.'}, status=400)

        kurum_id = self._get_kurum_id()
        if not kurum_id:
            return Response({'success': False, 'error': 'Kurum seçilmedi.'}, status=400)

        veli_ids_raw = data.get('veli_ids') or '[]'
        if isinstance(veli_ids_raw, str):
            try:
                veli_ids = json.loads(veli_ids_raw)
            except json.JSONDecodeError:
                veli_ids = []
        elif isinstance(veli_ids_raw, list):
            veli_ids = veli_ids_raw
        else:
            veli_ids = []

        include_student = data.get('include_student') in (True, 'true', '1', 1)
        pdf_bytes = None
        pdf_filename = None
        orientation = (data.get('orientation') or 'portrait').strip().lower()
        if orientation not in ('portrait', 'landscape'):
            orientation = 'portrait'

        # New clients opt in; the legacy synchronous PDF contract remains available.
        if (getattr(settings, 'ASSIGNMENT_OPERATION_LEDGER_ENABLED', False)
                and data.get('async') in (True, 'true', '1', 1)):
            from .operations import get_operation, schedule_operation, operation_data
            from .notification_service import AssignmentNotificationService
            try:
                selected = sorted(set(int(v) for v in veli_ids if v))
                payload = {
                    'assignment_id': int(pk), 'notify_type': notify_type,
                    'veli_ids': selected, 'include_student': include_student,
                    'orientation': orientation,
                    'sube_id': assignment.student.sube_id,
                    'education_year': request.headers.get('X-Egitim-Yili-ID', ''),
                }
                with transaction.atomic():
                    operation, created = get_operation(
                        kurum_id=kurum_id, actor_id=request.user.pk, kind='notify',
                        key=request.headers.get('Idempotency-Key') or data.get('idempotency_key'),
                        payload=payload, assignment=assignment,
                    )
                    if created:
                        preview = AssignmentNotificationService().preview(kurum_id, int(pk), notify_type, assignment=assignment)
                        if not any(not r.skip_reason and (
                            (r.recipient_type == 'veli' and r.veli_id in selected)
                            or (r.recipient_type == 'ogrenci' and include_student)
                        ) for r in preview.recipients):
                            raise ValueError('Gönderilebilir alıcı seçilmedi.')
                        schedule_operation(operation.pk)
                    elif data.get('retry') is True:
                        from .models import AssignmentOperation
                        operation = AssignmentOperation.objects.select_for_update().get(pk=operation.pk)
                        if operation.status == 'FAILED':
                            operation.status = 'PENDING'
                            operation.error = ''
                            operation.save(update_fields=['status', 'error', 'updated_at'])
                            schedule_operation(operation.pk)
                return Response({'success': True, 'data': operation_data(operation)}, status=202)
            except (ValueError, TypeError):
                return Response({'success': False, 'error': 'Alıcı seçimi, ödev durumu veya işlem anahtarı geçersiz.'}, status=400)

        uploaded = request.FILES.get('pdf')
        if uploaded:
            pdf_bytes = uploaded.read()
            if len(pdf_bytes) < 2500 or not pdf_bytes.startswith(b'%PDF'):
                return Response(
                    {'success': False, 'error': 'Geçersiz veya boş PDF dosyası.'},
                    status=400,
                )
            pdf_filename = uploaded.name or _resolve_assignment_pdf_filename(pk, kurum_id, notify_type)
        elif notify_type == 'report':
            try:
                from .report_pdf_service import render_assignment_report_pdf

                pdf_bytes = render_assignment_report_pdf(
                    int(pk),
                    kurum_id,
                    orientation=orientation,
                )
                pdf_filename = _resolve_assignment_pdf_filename(pk, kurum_id, 'report')
            except RuntimeError as exc:
                return Response({'success': False, 'error': str(exc)}, status=400)
            except Exception as exc:
                import logging
                logging.getLogger(__name__).exception(
                    'Report PDF generation failed for assignment %s', pk,
                )
                return Response(
                    {'success': False, 'error': f'PDF oluşturulamadı: {exc}'},
                    status=400,
                )
        elif notify_type == 'plan':
            try:
                from .report_pdf_service import render_assignment_plan_pdf

                pdf_bytes = render_assignment_plan_pdf(
                    int(pk),
                    kurum_id,
                    orientation=orientation,
                )
                pdf_filename = _resolve_assignment_pdf_filename(pk, kurum_id, 'plan')
            except RuntimeError as exc:
                return Response({'success': False, 'error': str(exc)}, status=400)
            except Exception as exc:
                import logging
                logging.getLogger(__name__).exception(
                    'Plan PDF generation failed for assignment %s', pk,
                )
                return Response(
                    {'success': False, 'error': f'PDF oluşturulamadı: {exc}'},
                    status=400,
                )

        try:
            from .notification_service import AssignmentNotificationService

            # Not: gönderim her zaman koçun bilinçli "Gönder" tıklamasıyla tetiklenir ve
            # alıcılar (veli_ids) modalda elle seçilir — geçmiş gönderimler preview'da
            # (_recipient_send_history) zaten gösterilir, bu yüzden otomatik "zaten
            # gönderildi, atla" davranışına gerek yok; her zaman gönderilir.
            result = AssignmentNotificationService().send(
                kurum_id,
                int(pk),
                notify_type,
                veli_ids=[int(v) for v in veli_ids if v],
                include_student=include_student,
                sent_by_user_id=request.user.id if request.user.is_authenticated else None,
                pdf_bytes=pdf_bytes,
                pdf_filename=pdf_filename,
                orientation=orientation,
            )
        except ValueError as exc:
            return Response({'success': False, 'error': str(exc)}, status=400)

        if result['sent'] == 0 and result.get('errors'):
            return Response({
                'success': False,
                'error': result['errors'][0],
                'data': result,
            }, status=400)

        if result.get('errors') and result['sent'] > 0:
            return Response({
                'success': True,
                'data': result,
                'warning': result['errors'][0],
            })

        return Response({'success': True, 'data': result})


class AssignmentLessonViewSet(viewsets.ReadOnlyModelViewSet):
    """Ders Bloğu ViewSet"""
    queryset = AssignmentLesson.objects.all()
    serializer_class = AssignmentLessonSerializer
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]
    
    def get_queryset(self):
        queryset = super().get_queryset().select_related(
            'assignment', 'assignment__student', 'lesson', 'resource_book'
        ).prefetch_related(ASSIGNMENT_TASKS_PREFETCH)

        queryset = filter_by_assignment_scope(
            queryset,
            self.request.user,
            assignment_prefix='assignment',
        )
        ctx, err = mandatory_coaching_context(self.request)
        if err:
            return queryset.none()
        queryset = queryset.filter(
            assignment__is_active=True, assignment__student__kurum_id=ctx['kurum_id'],
            assignment__student__sube_id=ctx['sube_id'],
        )

        assignment_id = self.request.query_params.get('assignment_id')
        if assignment_id:
            queryset = queryset.filter(assignment_id=assignment_id)

        return queryset.order_by('order')

    def get_object(self):
        obj = super().get_object()
        student = obj.assignment.student
        gate = assert_coaching_student_sube_access(
            self.request, student.kurum_id, student.sube_id,
        )
        if gate:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail=gate.data.get('error', 'Forbidden'))
        if not user_can_access_student(self.request.user, student.id):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail='Bu öğrenciye erişim yetkiniz yok.')
        return obj


class AssignmentTaskViewSet(viewsets.ReadOnlyModelViewSet):
    """Görev ViewSet"""
    queryset = AssignmentTask.objects.all()
    serializer_class = AssignmentTaskSerializer
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]
    
    def get_queryset(self):
        queryset = super().get_queryset().select_related(
            'lesson_block',
            'lesson_block__assignment',
            'lesson_block__assignment__student',
        )

        queryset = filter_by_assignment_scope(
            queryset,
            self.request.user,
            assignment_prefix='lesson_block__assignment',
        )
        ctx, err = mandatory_coaching_context(self.request)
        if err:
            return queryset.none()
        queryset = queryset.filter(
            lesson_block__assignment__is_active=True,
            lesson_block__assignment__student__kurum_id=ctx['kurum_id'],
            lesson_block__assignment__student__sube_id=ctx['sube_id'],
        )

        lesson_id = self.request.query_params.get('lesson_id')
        if lesson_id:
            queryset = queryset.filter(lesson_block_id=lesson_id)
        
        return queryset.order_by('order')

    def get_object(self):
        obj = super().get_object()
        student = obj.lesson_block.assignment.student
        gate = assert_coaching_student_sube_access(
            self.request, student.kurum_id, student.sube_id,
        )
        if gate:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail=gate.data.get('error', 'Forbidden'))
        if not user_can_access_student(self.request.user, student.id):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail='Bu öğrenciye erişim yetkiniz yok.')
        if self.action in ('update_task_status', 'mark_completed', 'reset_task_status', 'evaluation_note'):
            assignment = ManualAssignment.objects.select_for_update().get(pk=obj.lesson_block.assignment_id)
            # Read task after obtaining the shared parent lock, not before it.
            block = obj.lesson_block
            obj.refresh_from_db()
            obj.lesson_block = block
            obj.lesson_block.assignment = assignment
        return obj
    
    def _assignment_summary(self, assignment):
        from .completion_utils import build_report_summary_counts
        tasks = list(AssignmentTask.objects.filter(lesson_block__assignment=assignment))
        return {
            'id': assignment.id, 'status': assignment.status,
            'status_display': assignment.get_status_display(),
            'risk_status': assignment.risk_status,
            'risk_status_display': assignment.get_risk_status_display(),
            'completion_percent': assignment.completion_percent,
            'completed_date': assignment.completed_date.isoformat() if assignment.completed_date else None,
            'report_summary': build_report_summary_counts(tasks),
            'updated_at': assignment.updated_at.isoformat(),
            'is_control_locked': is_assignment_control_locked(assignment),
        }

    @action(detail=False, methods=['post'], url_path='batch-status')
    @transaction.atomic
    def batch_status(self, request):
        """All-or-nothing; only DONE/NOT_DONE, max 200 tasks of one assignment."""
        raw_ids = request.data.get('task_ids')
        target = request.data.get('completion_status')
        if (not isinstance(raw_ids, list) or not raw_ids or len(raw_ids) > 200
                or any(type(value) is not int or value <= 0 for value in raw_ids)
                or target not in ('DONE', 'NOT_DONE')):
            return Response({'success': False, 'error': 'Görev listesi veya durum geçersiz.'}, status=400)
        ids = set(raw_ids)
        tasks = list(self.get_queryset().filter(pk__in=ids))
        if len(tasks) != len(ids):
            return Response({'success': False, 'error': 'Görev bulunamadı veya erişim yok.'}, status=404)
        assignment_ids = {t.lesson_block.assignment_id for t in tasks}
        if len(assignment_ids) != 1:
            return Response({'success': False, 'error': 'Görevler aynı ödeve ait olmalı.'}, status=400)
        assignment = ManualAssignment.objects.select_for_update().get(pk=assignment_ids.pop())
        student = tasks[0].lesson_block.assignment.student
        gate = assert_coaching_student_sube_access(request, student.kurum_id, student.sube_id)
        if gate:
            return gate
        if not user_can_access_student(request.user, student.pk):
            return Response({'success': False, 'error': 'Erişim yok.'}, status=403)
        tasks = list(self.get_queryset().filter(pk__in=ids))
        if all(task.completion_status == target for task in tasks):
            return Response({'success': True, 'data': {
                'tasks': AssignmentTaskSerializer(tasks, many=True).data,
                'assignment_summary': self._assignment_summary(assignment),
            }})
        locked = control_lock_response(assignment, request.user)
        if locked:
            return locked
        for task in tasks:
            if task.completion_status != target:
                self._apply_task_completion_status(task, target)
                task.save()  # Preserve existing model/signal side effects.
        self._update_assignment_completion(assignment)
        return Response({'success': True, 'data': {
            'tasks': AssignmentTaskSerializer(tasks, many=True).data,
            'assignment_summary': self._assignment_summary(assignment),
        }})

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def mark_completed(self, request, pk=None):
        """
        Görevi tamamlandı olarak işaretle
        POST /api/coaching/assignment-tasks/{id}/mark_completed/
        """
        task = self.get_object()
        locked = control_lock_response(task.lesson_block.assignment, request.user)
        if locked:
            return locked
        actual_duration = (
            request.data['actual_duration_minutes']
            if 'actual_duration_minutes' in request.data
            else None
        )
        self._apply_task_completion_status(
            task,
            'DONE',
            actual_duration_minutes=actual_duration,
        )
        task.save()
        self._update_assignment_completion(task.lesson_block.assignment)

        return Response({
            'success': True,
            'data': AssignmentTaskSerializer(task).data,
            'message': 'G\u00f6rev tamamland\u0131 olarak i\u015faretlendi'
        })
    
    @action(detail=True, methods=['post'])
    @transaction.atomic
    def update_task_status(self, request, pk=None):
        """
        G\u00f6rev tamamlanma durumunu g\u00fcncelle (Yapt\u0131/Yapmad\u0131/Eksik)
        POST /api/coaching/manual-assignments/tasks/{id}/update_task_status/
        Body: {
            "completion_status": "DONE" | "NOT_DONE" | "PARTIAL",
            "task_completion_percent": 70,  (PARTIAL i\u00e7in, %10 dilimler)
            "coach_evaluation_note": "iyi \u00e7al\u0131\u015fm\u0131\u015f"
        }
        """
        task = self.get_object()
        locked = control_lock_response(task.lesson_block.assignment, request.user)
        if locked:
            return locked
        completion_status = request.data.get('completion_status')
        
        valid_statuses = ['DONE', 'NOT_DONE', 'PARTIAL']
        if not completion_status or completion_status not in valid_statuses:
            return Response({
                'success': False,
                'error': 'Ge\u00e7ersiz tamamlanma durumu. DONE, NOT_DONE veya PARTIAL olmal\u0131.'
            }, status=status.HTTP_400_BAD_REQUEST)

        if (
            completion_status == 'PARTIAL'
            and getattr(task, 'quota_kind', '')
            and request.data.get('completed_question_count') is None
        ):
            return Response({
                'success': False,
                'error': 'Eksik için çözülen soru sayısı girilmeli.',
            }, status=status.HTTP_400_BAD_REQUEST)

        note = request.data.get('coach_evaluation_note', '')
        self._apply_task_completion_status(
            task,
            completion_status,
            task_completion_percent=request.data.get('task_completion_percent'),
            completed_question_count=request.data.get('completed_question_count'),
            coach_evaluation_note=note if note else None,
        )
        task.save()
        self._update_assignment_completion(task.lesson_block.assignment)
        
        return Response({
            'success': True,
            'data': AssignmentTaskSerializer(task).data,
            'assignment_summary': self._assignment_summary(task.lesson_block.assignment),
            'message': f'G\u00f6rev durumu g\u00fcncellendi: {task.get_completion_status_display()}'
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reset_task_status(self, request, pk=None):
        """
        Görev değerlendirmesini sıfırla (PENDING).
        POST /api/coaching/manual-assignments/tasks/{id}/reset_task_status/
        """
        task = self.get_object()
        locked = control_lock_response(task.lesson_block.assignment, request.user)
        if locked:
            return locked

        if task.completion_status == 'PENDING':
            return Response({
                'success': False,
                'error': 'Görev zaten değerlendirilmemiş durumda.',
            }, status=status.HTTP_400_BAD_REQUEST)

        reset_task_evaluation(task)
        update_assignment_completion_from_tasks(task.lesson_block.assignment)

        return Response({
            'success': True,
            'data': AssignmentTaskSerializer(task).data,
            'assignment_summary': self._assignment_summary(task.lesson_block.assignment),
            'message': 'Görev değerlendirmesi sıfırlandı.',
        })

    @action(detail=True, methods=['post', 'patch'])
    @transaction.atomic
    def evaluation_note(self, request, pk=None):
        """
        Koç değerlendirme notunu güncelle (durum değiştirmeden).
        PATCH/POST /api/coaching/manual-assignments/tasks/{id}/evaluation_note/
        Body: {"coach_evaluation_note": "..."}
        """
        task = self.get_object()
        locked = control_lock_response(task.lesson_block.assignment, request.user)
        if locked:
            return locked
        note = request.data.get('coach_evaluation_note', '')
        task.coach_evaluation_note = note
        task.save(update_fields=['coach_evaluation_note', 'updated_at'])

        return Response({
            'success': True,
            'data': AssignmentTaskSerializer(task).data,
            'message': 'Değerlendirme notu kaydedildi.',
        })

    def _apply_task_completion_status(
        self,
        task,
        completion_status,
        *,
        task_completion_percent=None,
        completed_question_count=None,
        coach_evaluation_note=None,
        actual_duration_minutes=None,
    ):
        """G\u00f6rev tamamlanma alanlar\u0131n\u0131 tek yerden g\u00fcncelle (kaydetmez)."""
        if completion_status == 'PARTIAL' and completed_question_count is not None:
            try:
                solved = int(completed_question_count)
            except (TypeError, ValueError):
                solved = None
            if solved is not None and task.question_count:
                if solved <= 0:
                    completion_status = 'NOT_DONE'
                elif solved >= task.question_count:
                    completion_status = 'DONE'
                    completed_question_count = task.question_count
                else:
                    completed_question_count = solved

        task.completion_status = completion_status
        task.evaluated_at = timezone.now()

        if coach_evaluation_note:
            task.coach_evaluation_note = coach_evaluation_note

        if completion_status == 'DONE':
            task.task_completion_percent = 100
            task.status = AssignmentTask.TaskStatus.COMPLETED
            task.completed_at = timezone.now()
            task.completed_question_count = task.question_count
            task.completed_page_count = task.page_count

        elif completion_status == 'NOT_DONE':
            task.task_completion_percent = 0
            task.status = AssignmentTask.TaskStatus.NOT_DONE
            task.completed_at = None
            task.completed_question_count = 0
            task.completed_page_count = 0

        elif completion_status == 'PARTIAL':
            task.status = AssignmentTask.TaskStatus.PARTIAL
            task.completed_at = None

            if completed_question_count is not None and task.question_count:
                try:
                    solved = int(completed_question_count)
                except (TypeError, ValueError):
                    solved = None
                if solved is not None:
                    solved = max(1, min(task.question_count - 1, solved))
                    task.completed_question_count = solved
                    task.task_completion_percent = max(
                        1, min(99, round(solved * 100 / task.question_count))
                    )
                    if task.page_count:
                        task.completed_page_count = round(
                            task.page_count * task.task_completion_percent / 100
                        )
                    else:
                        task.completed_page_count = None
                    if actual_duration_minutes is not None:
                        task.actual_duration_minutes = actual_duration_minutes
                    return

            pct = task_completion_percent if task_completion_percent is not None else 50
            pct = max(10, min(90, round(pct / 10) * 10))
            task.task_completion_percent = pct

            if task.question_count:
                task.completed_question_count = round(task.question_count * pct / 100)
            else:
                task.completed_question_count = None

            if task.page_count:
                task.completed_page_count = round(task.page_count * pct / 100)
            else:
                task.completed_page_count = None

        if actual_duration_minutes is not None:
            task.actual_duration_minutes = actual_duration_minutes
    
    def _update_assignment_completion(self, assignment):
        """Ödevin toplam tamamlanma yüzdesini güncelle."""
        update_assignment_completion_from_tasks(assignment)


class AssignmentPackageViewSet(viewsets.ModelViewSet):
    """
    Ödev Paketi ViewSet

    list: GET /api/coaching/manual-assignments/packages/
    retrieve: GET /api/coaching/manual-assignments/packages/{id}/
    create: POST /api/coaching/manual-assignments/packages/
    update: PUT /api/coaching/manual-assignments/packages/{id}/
    partial_update: PATCH /api/coaching/manual-assignments/packages/{id}/
    delete: DELETE /api/coaching/manual-assignments/packages/{id}/

    Custom Actions:
    - duplicate: Paketi kopyala
    - increment_usage: Kullanım sayısını artır
    """

    queryset = AssignmentPackage.objects.all()
    authentication_classes = [CsrfExemptSessionAuthentication]
    permission_classes = [IsAuthenticated]

    def get_serializer_class(self):
        if self.action == 'list':
            return AssignmentPackageListSerializer
        if self.action in ('create', 'update', 'partial_update'):
            return AssignmentPackageWriteSerializer
        return AssignmentPackageDetailSerializer

    def get_queryset(self):
        queryset = AssignmentPackage.objects.prefetch_related('items').filter(is_active=True)

        # Kurum izolasyonu: yalnızca seçili kurumun paketleri + geçmişte kurum
        # ataması yapılmadan oluşturulmuş eski kayıtlar (kurum_id=NULL, geriye
        # dönük uyumluluk) görünür. Bu, staff/admin dahil TÜM kullanıcılar için
        # geçerlidir — aksi halde bir kurumun admini başka kurumların paketlerini
        # görebilirdi.
        kurum_id = get_secili_kurum_id(self.request)
        if kurum_id:
            queryset = queryset.filter(Q(kurum_id=kurum_id) | Q(kurum_id__isnull=True))

        user = self.request.user
        if user.is_staff or user.is_superuser:
            return queryset.order_by('-updated_at')
        return queryset.filter(created_by=user).order_by('-updated_at')

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        package = serializer.save()
        return Response({
            'success': True,
            'data': AssignmentPackageDetailSerializer(package).data,
            'message': 'Ödev paketi başarıyla oluşturuldu.',
        }, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        package = serializer.save()
        return Response({
            'success': True,
            'data': AssignmentPackageDetailSerializer(package).data,
            'message': 'Ödev paketi başarıyla güncellendi.',
        })

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        instance.is_active = False
        instance.save(update_fields=['is_active', 'updated_at'])
        return Response({
            'success': True,
            'message': 'Ödev paketi başarıyla silindi.',
        })

    @action(detail=True, methods=['post'])
    def duplicate(self, request, pk=None):
        """Paketi ve kalemlerini kopyala."""
        source = self.get_object()
        with transaction.atomic():
            new_package = AssignmentPackage.objects.create(
                name=f'{source.name} (Kopya)',
                description=source.description,
                ders_ad=source.ders_ad,
                sinif_seviyesi=source.sinif_seviyesi,
                usage_count=0,
                is_active=True,
                created_by=request.user,
                kurum_id=get_secili_kurum_id(request) or source.kurum_id,
            )
            for item in source.items.all():
                AssignmentPackageItem.objects.create(
                    package=new_package,
                    book_id=item.book_id,
                    book_name=item.book_name,
                    content_id=item.content_id,
                    content_name=item.content_name,
                    content_type=item.content_type,
                    topic_id=item.topic_id,
                    topic_name=item.topic_name,
                    unit_id=item.unit_id,
                    unit_name=item.unit_name,
                    question_count=item.question_count,
                    page_start=item.page_start,
                    page_end=item.page_end,
                    k3_mode=item.k3_mode,
                    k3_target_minutes=item.k3_target_minutes,
                    order=item.order,
                )
        return Response({
            'success': True,
            'data': AssignmentPackageDetailSerializer(new_package).data,
            'message': 'Ödev paketi başarıyla kopyalandı.',
        }, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'])
    def increment_usage(self, request, pk=None):
        """Paket kullanım sayısını bir artır."""
        package = self.get_object()
        AssignmentPackage.objects.filter(pk=package.pk).update(usage_count=F('usage_count') + 1)
        package.refresh_from_db()
        return Response({
            'success': True,
            'data': AssignmentPackageDetailSerializer(package).data,
            'message': 'Kullanım sayısı güncellendi.',
        })
