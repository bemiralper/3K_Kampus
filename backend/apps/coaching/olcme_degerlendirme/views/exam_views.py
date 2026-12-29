"""
Ölçme & Değerlendirme — Exam Views
"""
import logging

from django.db import connection, transaction
from django.db.models import F, Func, TextField, Value
from django.db.models.lookups import Contains
from rest_framework import viewsets, status
from rest_framework.authentication import SessionAuthentication
from rest_framework.exceptions import ValidationError as DrfValidationError
from rest_framework.decorators import action, api_view, authentication_classes, permission_classes
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from shared.permissions import OlcmeModulePermission

logger = logging.getLogger(__name__)

from ..models import Exam, ExamSection, ExamSessionModel
from ..serializers.exam import (
    ExamListSerializer,
    ExamDetailSerializer,
    ExamCreateSerializer,
    ExamUpdateSerializer,
    ExamSessionSerializer,
)
from ..services.exam_templates import (
    get_template_sections,
    get_template_sub_sections,
    get_default_duration,
    create_sections_from_template,
    ensure_sub_sections,
    _auto_link_subjects,
    _reassign_subjects_and_items,
    _resolve_payload_subject,
    purge_empty_exam_type_stubs,
    slide_adjacent_sibling_ranges,
    sync_optional_philosophy_section,
)
from shared.context import get_secili_egitim_yili_id
from ..interfaces.sube_context import (
    assert_olcme_exam_access,
    locked_exam_error,
    mandatory_olcme_context,
)

_TR_SRC = 'İIıĞğÜüŞşÖöÇç'
_TR_DST = 'iiigguussoocc'
_TR_TRANS = str.maketrans(_TR_SRC, _TR_DST)


class _PgTrFold(Func):
    function = 'TRANSLATE'
    template = "lower(%(function)s(%(expressions)s, 'İIıĞğÜüŞşÖöÇç', 'iiigguussoocc'))"
    output_field = TextField()


def _filter_exam_search(qs, search: str):
    terms = search.split()
    if not terms:
        return qs
    if connection.vendor == 'postgresql':
        for term in terms:
            folded = term.translate(_TR_TRANS).lower()
            if folded:
                qs = qs.filter(Contains(_PgTrFold(F('name')), Value(folded)))
        return qs
    for term in terms:
        qs = qs.filter(name__icontains=term)
    return qs


def _sync_exam_date_from_sessions(exam):
    """
    Sınav tarihi oturumlardan türetilir (en erken oturum günü).

    Takvim entegrasyonu, sınav listesi sıralaması ve karne başlığı
    exam.exam_date alanına bakar; tarih yalnızca oturum formunda
    girildiği için bu alan aksi halde boş kalır.
    """
    first_date = (
        exam.exam_sessions.filter(session_date__isnull=False)
        .order_by('session_date')
        .values_list('session_date', flat=True)
        .first()
    )
    # Oturumların hiçbirinde tarih yoksa elle girilmiş exam_date korunur.
    if first_date and first_date != exam.exam_date:
        exam.exam_date = first_date
        exam.save(update_fields=['exam_date'])
    return exam.exam_date


def _validate_question_range(start, end):
    """(question_start, end, None) veya (None, None, hata mesajı)."""
    try:
        start = int(start)
        end = int(end)
    except (TypeError, ValueError):
        return None, None, 'Soru aralığı sayısal olmalıdır.'
    if start < 1:
        return None, None, 'Başlangıç sorusu 1 veya daha büyük olmalıdır.'
    if end < start:
        return None, None, 'Bitiş sorusu, başlangıç sorusundan küçük olamaz.'
    return start, end, None


def _range_overlap_error(exam, start, end, parent=None, exclude_pk=None):
    """Aynı düzeydeki bölümlerin soru aralıkları çakışamaz."""
    siblings = ExamSection.objects.filter(exam=exam)
    if parent is not None:
        siblings = siblings.filter(parent_section=parent)
    else:
        siblings = siblings.filter(is_sub_section=False)
    if exclude_pk:
        siblings = siblings.exclude(pk=exclude_pk)
    clash = siblings.filter(
        question_start__lte=end, question_end__gte=start,
    ).order_by('question_start').first()
    if clash:
        return (
            f'Soru aralığı {start}–{end}, "{clash.name}" bölümünün '
            f'{clash.question_start}–{clash.question_end} aralığıyla çakışıyor.'
        )
    return None


def _fresh_exam_payload(exam):
    """Prefetch önbelleğini atıp güncel detayı döner (eklenen bölüm görünsün)."""
    fresh = (
        Exam.objects.select_related(
            'kurum', 'sube', 'egitim_yili',
            'deneme_hizmeti', 'deneme_paketi',
            'linked_tyt_exam',
        )
        .prefetch_related(
            'siniflar', 'sections__sub_sections', 'exam_sessions',
            'audiences', 'rooms',
        )
        .get(pk=exam.pk)
    )
    return ExamDetailSerializer(fresh).data


class ExamViewSet(viewsets.ModelViewSet):
    """Sınav CRUD + yardımcı action'lar."""

    authentication_classes = [SessionAuthentication]
    permission_classes = [IsAuthenticated, OlcmeModulePermission]

    def _apply_tenant_scope(self, qs):
        ctx = getattr(self, '_olcme_ctx', None)
        if ctx:
            qs = qs.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
        return qs

    def _apply_list_filters(self, qs, *, include_status=True):
        ey_id = get_secili_egitim_yili_id(self.request)
        if ey_id:
            qs = qs.filter(egitim_yili_id=ey_id)

        exam_type = self.request.query_params.get('exam_type')
        if exam_type:
            qs = qs.filter(exam_type=exam_type)

        if include_status:
            exam_status = self.request.query_params.get('status')
            if exam_status:
                qs = qs.filter(status=exam_status)

        is_template = self.request.query_params.get('is_template')
        if is_template is not None:
            qs = qs.filter(is_template=is_template in ('true', '1', 'True'))

        search = (self.request.query_params.get('search') or '').strip()
        if search:
            qs = _filter_exam_search(qs, search)

        return qs

    def get_queryset(self):
        is_list = self.action == 'list'
        qs = Exam.objects.filter(is_active=True).select_related(
            'kurum', 'sube', 'egitim_yili',
            'deneme_hizmeti', 'deneme_paketi',
            'linked_tyt_exam', 'linked_ayt_exam',
        )
        if is_list:
            # Liste görünümü section/session sayılarını subquery ile alır;
            # hedef kitle (audiences) tek prefetch ile N+1 olmadan yüklenir.
            qs = qs.prefetch_related(
                'siniflar',
                'audiences__sinif_seviyesi',
                'audiences__deneme_paketi',
            )
        else:
            qs = qs.prefetch_related('siniflar', 'sections', 'exam_sessions')

        qs = self._apply_tenant_scope(qs)
        if is_list:
            qs = self._apply_list_filters(qs, include_status=True)
            qs = self._annotate_list_counts(qs)
            has_unmatched = (self.request.query_params.get('has_unmatched') or '').strip().lower()
            if has_unmatched in ('1', 'true'):
                qs = qs.filter(ann_answer_count__gt=0).exclude(ann_matched_count=F('ann_answer_count'))
            qs = self._apply_ordering(qs)
        else:
            # Detay/güncelleme vb. aksiyonlar: sayısal alanları tek sorguda ekle.
            if self.action in ('retrieve', 'update', 'partial_update'):
                qs = self._annotate_list_counts(qs)
            exam_type = self.request.query_params.get('exam_type')
            if exam_type:
                qs = qs.filter(exam_type=exam_type)
            exam_status = self.request.query_params.get('status')
            if exam_status:
                qs = qs.filter(status=exam_status)
            is_template = self.request.query_params.get('is_template')
            if is_template is not None:
                qs = qs.filter(is_template=is_template in ('true', '1', 'True'))
            search = (self.request.query_params.get('search') or '').strip()
            if search:
                qs = _filter_exam_search(qs, search)

        return qs

    # Liste sıralaması — istemciden gelen serbest alan adları kabul edilmez.
    ORDERING_FIELDS = {
        'name': 'name',
        'exam_date': 'exam_date',
        'created_at': 'created_at',
        'status': 'status',
        'exam_type': 'exam_type',
        'total_questions': 'ann_total_questions',
        'answer_count': 'ann_answer_count',
    }

    def _apply_ordering(self, qs):
        raw = (self.request.query_params.get('ordering') or '').strip()
        if not raw:
            # En yeni oluşturulan üstte; tarihi olmayan satırlar kaybolmasın.
            return qs.order_by('-created_at', '-id')

        descending = raw.startswith('-')
        field = self.ORDERING_FIELDS.get(raw.lstrip('-'))
        if not field:
            return qs

        if field == 'exam_date':
            # Tarihi olmayan sınavlar her iki yönde de sona düşsün.
            expr = F('exam_date').desc(nulls_last=True) if descending \
                else F('exam_date').asc(nulls_last=True)
        else:
            expr = f'-{field}' if descending else field

        return qs.order_by(expr, '-created_at')

    def get_object(self):
        obj = super().get_object()
        err = assert_olcme_exam_access(self.request, obj)
        if err:
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied(detail=err.data.get('error', 'Forbidden'))
        return obj

    def list(self, request, *args, **kwargs):
        ctx, err = mandatory_olcme_context(request)
        if err:
            return err
        self._olcme_ctx = ctx
        qs = self.filter_queryset(self.get_queryset())

        paginate_raw = (request.query_params.get('paginate') or '').strip().lower()
        page_param = request.query_params.get('page')
        if paginate_raw in ('1', 'true') or page_param is not None:
            try:
                page = max(1, int(page_param or 1))
            except (TypeError, ValueError):
                page = 1
            try:
                page_size = min(100, max(1, int(request.query_params.get('page_size') or 25)))
            except (TypeError, ValueError):
                page_size = 25
            total = qs.count()
            total_pages = max(1, (total + page_size - 1) // page_size)
            if page > total_pages:
                page = total_pages
            offset = (page - 1) * page_size
            items = list(qs[offset:offset + page_size])
            serializer = self.get_serializer(items, many=True)
            return Response({
                'results': serializer.data,
                'count': total,
                'page': page,
                'page_size': page_size,
                'total_pages': total_pages,
            })

        serializer = self.get_serializer(qs, many=True)
        return Response(serializer.data)

    @action(detail=False, methods=['get'])
    def summary(self, request):
        """Durum filtresinden bağımsız liste KPI ve durum çip sayaçları."""
        from django.db.models import Count

        from ..models import StudentAnswer

        ctx, err = mandatory_olcme_context(request)
        if err:
            return err
        self._olcme_ctx = ctx

        base_qs = self._apply_tenant_scope(Exam.objects.filter(is_active=True))
        base_qs = self._apply_list_filters(base_qs, include_status=False)

        status_counts = {
            'DRAFT': 0,
            'ANSWER_KEY_READY': 0,
            'RESULTS_UPLOADED': 0,
            'COMPLETED': 0,
        }
        for row in base_qs.values('status').annotate(c=Count('id')):
            st = row['status']
            if st in status_counts:
                status_counts[st] = row['c']
            else:
                status_counts[st] = row['c']

        total = sum(status_counts.values())
        unmatched_answers = StudentAnswer.objects.filter(
            session__exam__in=base_qs,
            student__isnull=True,
        )
        unmatched_count = unmatched_answers.count()
        unmatched_exam_count = unmatched_answers.values('session__exam_id').distinct().count()

        return Response({
            'total': total,
            'status_counts': status_counts,
            'unmatched_count': unmatched_count,
            'unmatched_exam_count': unmatched_exam_count,
        })

    @staticmethod
    def _annotate_list_counts(qs):
        """
        Liste sayısal alanlarını satır başına ek sorgu açmadan hesaplar.

        Tek annotate içinde birden çok çoklu-ilişki saymak kartezyen çarpım
        ürettiği için her değer ayrı subquery ile alınır. Modelde aynı adlı
        property'ler olduğundan annotation adları ann_* öneklidir.
        """
        from django.db.models import Count, DateField, IntegerField, OuterRef, Subquery, Sum
        from django.db.models.functions import Coalesce

        from ..models import StudentAnswer

        def scalar(inner):
            return Coalesce(Subquery(inner, output_field=IntegerField()), 0)

        main_sections = (
            ExamSection.objects
            .filter(exam=OuterRef('pk'), is_sub_section=False)
            .order_by().values('exam')
        )
        sessions = (
            ExamSessionModel.objects
            .filter(exam=OuterRef('pk'))
            .order_by().values('exam')
        )
        answers = (
            StudentAnswer.objects
            .filter(session__exam=OuterRef('pk'))
            .order_by().values('session__exam')
        )
        first_session_date = (
            ExamSessionModel.objects
            .filter(exam=OuterRef('pk'), session_date__isnull=False)
            .order_by('session_date')
            .values('session_date')[:1]
        )

        return qs.annotate(
            ann_section_count=scalar(main_sections.annotate(v=Count('id')).values('v')[:1]),
            ann_total_questions=scalar(
                main_sections.annotate(v=Sum('question_count')).values('v')[:1],
            ),
            ann_session_count=scalar(sessions.annotate(v=Count('id')).values('v')[:1]),
            ann_answer_count=scalar(answers.annotate(v=Count('id')).values('v')[:1]),
            ann_matched_count=scalar(
                answers.filter(student__isnull=False)
                .annotate(v=Count('id')).values('v')[:1],
            ),
            ann_list_date=Subquery(first_session_date, output_field=DateField()),
        )

    def get_serializer_class(self):
        if self.action == 'list':
            return ExamListSerializer
        if self.action == 'create':
            return ExamCreateSerializer
        if self.action in ('update', 'partial_update'):
            return ExamUpdateSerializer
        return ExamDetailSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        exam = serializer.save()

        # ── Takvim Entegrasyonu ──
        try:
            self._sync_to_calendar(exam, request.user.id)
        except Exception:
            logger.exception('_sync_to_calendar failed for exam_id=%s', exam.id)

        try:
            from apps.gorev.application.rule_engine import hook_exam_created
            hook_exam_created(exam)
        except Exception:
            logger.exception('hook_exam_created failed for exam_id=%s', exam.id)

        try:
            from apps.coaching.application.olcme_publish import sync_dispatches_from_exam
            sync_dispatches_from_exam(exam)
        except Exception:
            logger.exception('sync_dispatches_from_exam failed for exam_id=%s', exam.id)
        return Response(
            ExamDetailSerializer(exam).data,
            status=status.HTTP_201_CREATED,
        )

    def perform_update(self, serializer):
        old_instance = self.get_object()
        old_status = old_instance.status
        old_puan_yili = old_instance.puan_yili
        exam = serializer.save()
        if exam.puan_yili != old_puan_yili:
            from ..services.stored_scores import refresh_exam_scores
            refresh_exam_scores(exam)
        self._sync_to_calendar(exam, self.request.user.id)
        try:
            from apps.coaching.application.olcme_publish import sync_dispatches_from_exam
            sync_dispatches_from_exam(exam)
        except Exception:
            logger.exception('sync_dispatches_from_exam failed on update for exam_id=%s', exam.id)
        self._notify_exam_results_if_published(exam, old_status)

    @staticmethod
    def _notify_exam_results_if_published(exam, old_status):
        """Koç görev kancası — WhatsApp artık yayın saatinde karne PDF ile gider."""
        newly_ready = (
            exam.status in ('COMPLETED', 'RESULTS_UPLOADED')
            and exam.status != old_status
        )
        if not newly_ready or not exam.kurum_id:
            return
        try:
            from apps.gorev.application.rule_engine import hook_exam_results_published
            hook_exam_results_published(exam)
        except Exception:
            logger.exception('hook_exam_results_published failed for exam_id=%s', exam.id)

    def perform_destroy(self, instance):
        if instance.is_locked:
            raise DrfValidationError({'error': 'Kilitli sınav silinemez — önce kilidi açın.'})
        kurum_id = instance.kurum_id
        self._remove_from_calendar(kurum_id, instance.id)
        instance.is_active = False
        instance.save(update_fields=['is_active'])

    @staticmethod
    def _locked_exam_error(exam):
        return locked_exam_error(exam)

    @staticmethod
    def _fill_session_roster(exam):
        """Yeni oturum eklenince otomatik kitleyi oturum kurallarına göre yenile."""
        from ..services.exam_roster import (
            place_unassigned, replace_auto_participants, resolve_exam_candidates,
        )

        seviye_ids = [a.sinif_seviyesi_id for a in exam.audiences.all() if a.sinif_seviyesi_id]
        paket_ids = [a.deneme_paketi_id for a in exam.audiences.all() if a.deneme_paketi_id]
        sinif_ids = list(exam.siniflar.values_list('id', flat=True))
        if not sinif_ids and not seviye_ids and not paket_ids:
            return
        candidates = resolve_exam_candidates(
            kurum_id=exam.kurum_id,
            sube_id=exam.sube_id,
            egitim_yili_id=exam.egitim_yili_id,
            sinif_ids=sinif_ids,
            seviye_ids=seviye_ids,
            paket_ids=paket_ids,
        )
        replace_auto_participants(exam, candidates)
        if exam.rooms.exists():
            place_unassigned(exam)

    @staticmethod
    def _copy_manual_participants(original, exam, session_map):
        """Otomatik kitlenin dışında elle eklenen öğrencileri yeni oturumlara taşır."""
        from ..models import ExamParticipant

        existing = {
            (student_id, session_id)
            for student_id, session_id in ExamParticipant.objects.filter(exam=exam)
            .values_list('student_id', 'exam_session_id')
        }
        rows = []
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        # Tek deneme kaydı yalnız alındığı sınavda kalır. Yeni kopyaya taşınmaz.
        manuals = original.participants.filter(
            source=ExamParticipant.Source.MANUAL,
        ).exclude(student__kayit_turu=GUNU_BIRLIK_CODE)
        for participant in manuals.iterator():
            new_session = session_map.get(participant.exam_session_id) if participant.exam_session_id else None
            new_session_id = new_session.id if new_session else None
            key = (participant.student_id, new_session_id)
            if key in existing:
                continue
            rows.append(ExamParticipant(
                exam=exam,
                student_id=participant.student_id,
                exam_session_id=new_session_id,
                source=ExamParticipant.Source.MANUAL,
                sinif_seviyesi_id=participant.sinif_seviyesi_id,
                attendance=ExamParticipant.Attendance.PRESENT,
            ))
            existing.add(key)
        if rows:
            ExamParticipant.objects.bulk_create(rows)

    def _sync_to_calendar(self, exam, user_id):
        """Sınavı takvime senkronize et"""
        try:
            if exam.kurum_id and exam.exam_date:
                from apps.takvim.application.integration_service import CalendarIntegrationService
                CalendarIntegrationService().sync_exam(exam.kurum_id, exam, user_id)
        except Exception as e:
            import logging
            logging.getLogger('takvim.integration').error(f'Exam takvim sync hatası: {e}')

    def _remove_from_calendar(self, kurum_id, exam_id):
        """Sınavı takvimden kaldır"""
        try:
            if kurum_id:
                from apps.takvim.application.integration_service import CalendarIntegrationService, KaynakModul
                CalendarIntegrationService().remove_event(kurum_id, KaynakModul.OLCME, str(exam_id))
        except Exception as e:
            import logging
            logging.getLogger('takvim.integration').error(f'Exam takvim remove hatası: {e}')

    # ── BÖLÜM YÖNETİMİ ──────────────────────────────────────────────────────

    @action(detail=True, methods=['post'], url_path='add_section')
    def add_section(self, request, pk=None):
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        name = (request.data.get('name') or '').strip()
        if not name:
            return Response({'error': 'Bölüm adı zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

        parent_id = request.data.get('parent_section') or request.data.get('parent_section_id')
        parent = None
        if parent_id not in (None, ''):
            try:
                parent = ExamSection.objects.get(
                    exam=exam, pk=parent_id, is_sub_section=False,
                )
            except (ExamSection.DoesNotExist, TypeError, ValueError):
                return Response({'error': 'Üst ders bulunamadı.'}, status=status.HTTP_400_BAD_REQUEST)

        start_raw = request.data.get('question_start')
        end_raw = request.data.get('question_end')
        count_raw = request.data.get('question_count')
        if start_raw in (None, '') or end_raw in (None, ''):
            try:
                count = int(count_raw) if count_raw not in (None, '') else 1
            except (TypeError, ValueError):
                return Response({'error': 'Soru sayısı sayısal olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
            if count < 1:
                return Response({'error': 'Soru sayısı 1 veya daha büyük olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
            if parent:
                last = parent.sub_sections.order_by('question_end', 'id').last()
                start = (last.question_end + 1) if last else parent.question_start
            else:
                last_main = exam.sections.filter(is_sub_section=False).order_by('question_end', 'id').last()
                start = (last_main.question_end + 1) if last_main else 1
            end = start + count - 1
        else:
            start, end, err = _validate_question_range(start_raw, end_raw)
            if err:
                return Response({'error': err}, status=status.HTTP_400_BAD_REQUEST)

        overlap = _range_overlap_error(exam, start, end, parent)
        if overlap:
            return Response({'error': overlap}, status=status.HTTP_400_BAD_REQUEST)

        clash = ExamSection.objects.filter(exam=exam, name=name)
        if parent:
            clash = clash.filter(parent_section=parent)
        else:
            clash = clash.filter(parent_section__isnull=True)
        if clash.exists():
            return Response(
                {'error': f'"{name}" adlı bölüm bu sınavda zaten var.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if request.data.get('order') not in (None, ''):
            try:
                order = int(request.data.get('order'))
            except (TypeError, ValueError):
                return Response({'error': 'Sıra sayısal olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
        elif parent:
            order = parent.sub_sections.count()
        else:
            order = exam.sections.filter(is_sub_section=False).count()

        try:
            subject = _resolve_payload_subject(exam, request.data)
        except DrfValidationError as exc:
            return Response(exc.detail, status=status.HTTP_400_BAD_REQUEST)
        section = ExamSection.objects.create(
            exam=exam,
            name=name,
            order=order,
            question_start=start,
            question_end=end,
            is_sub_section=bool(parent),
            parent_section=parent,
            subject=subject,
        )
        if parent and end > parent.question_end:
            parent.question_end = end
            parent.save()
        _auto_link_subjects(exam, [section])
        return Response(_fresh_exam_payload(exam))

    @action(detail=True, methods=['post'], url_path='remove_section')
    def remove_section(self, request, pk=None):
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        section_id = request.data.get('section_id')
        section = ExamSection.objects.filter(exam=exam, id=section_id).first()
        if section is None:
            return Response({'error': 'Bölüm bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        if section.answer_key_items.exists():
            return Response(
                {'error': 'Bu bölüme bağlı cevap anahtarı satırları var. '
                          'Önce cevap anahtarını güncelleyin.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        section.delete()
        return Response(_fresh_exam_payload(exam))

    @action(detail=True, methods=['post'], url_path='update_section')
    def update_section(self, request, pk=None):
        """Bölüm bilgilerini güncelle (soru aralığı, isim, subject vb.)."""
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        section_id = request.data.get('section_id')
        try:
            section = ExamSection.objects.get(exam=exam, id=section_id)
        except ExamSection.DoesNotExist:
            return Response({'error': 'Bölüm bulunamadı.'}, status=404)

        if 'name' in request.data:
            new_name = (request.data['name'] or '').strip()
            if not new_name:
                return Response({'error': 'Bölüm adı boş olamaz.'}, status=status.HTTP_400_BAD_REQUEST)
            clash = ExamSection.objects.filter(
                exam=exam, name=new_name, parent_section=section.parent_section,
            ).exclude(pk=section.pk).exists()
            if clash:
                return Response(
                    {'error': f'"{new_name}" adlı bölüm bu sınavda zaten var.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            section.name = new_name

        range_changed = False
        if 'question_start' in request.data or 'question_end' in request.data:
            start, end, err = _validate_question_range(
                request.data.get('question_start', section.question_start),
                request.data.get('question_end', section.question_end),
            )
            if err:
                return Response({'error': err}, status=status.HTTP_400_BAD_REQUEST)
            old_start, old_end = section.question_start, section.question_end
            if (
                section.is_sub_section
                and section.parent_section_id
                and (start != old_start or end != old_end)
            ):
                slide_err = slide_adjacent_sibling_ranges(section, start, end)
                if slide_err:
                    return Response({'error': slide_err}, status=status.HTTP_400_BAD_REQUEST)
                section.refresh_from_db()
                range_changed = True
            else:
                overlap = _range_overlap_error(
                    exam, start, end, section.parent_section, exclude_pk=section.pk,
                )
                if overlap:
                    return Response({'error': overlap}, status=status.HTTP_400_BAD_REQUEST)
                section.question_start = start
                section.question_end = end
                range_changed = start != old_start or end != old_end

        if 'order' in request.data:
            try:
                section.order = int(request.data['order'])
            except (TypeError, ValueError):
                return Response({'error': 'Sıra sayısal olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
        if 'subject' in request.data:
            if request.data['subject'] in (None, ''):
                section.subject = None
            else:
                try:
                    section.subject = _resolve_payload_subject(exam, request.data)
                except DrfValidationError as exc:
                    return Response(exc.detail, status=status.HTTP_400_BAD_REQUEST)
        section.save()
        if range_changed:
            _reassign_subjects_and_items(exam)
            from ..services.exam_rescore import rescore_exam_results
            rescore_exam_results(exam)
        return Response(_fresh_exam_payload(exam))

    @action(detail=True, methods=['post'], url_path='reorder_sections')
    def reorder_sections(self, request, pk=None):
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        section_ids = request.data.get('section_ids', [])
        for idx, sid in enumerate(section_ids):
            ExamSection.objects.filter(exam=exam, id=sid).update(order=idx)
        return Response(_fresh_exam_payload(exam))

    @action(detail=True, methods=['post'], url_path='apply_template')
    def apply_template(self, request, pk=None):
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        exam.sections.all().delete()
        create_sections_from_template(exam)
        return Response({
            'message': 'Şablon uygulandı.',
            'data': _fresh_exam_payload(exam),
        })

    @action(detail=True, methods=['post'], url_path='ensure_sub_sections')
    def ensure_sub_sections_action(self, request, pk=None):
        """Mevcut ana bölümlere eksik alt bölümleri ekler."""
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        created = ensure_sub_sections(exam)
        return Response({
            'message': f'{len(created)} alt bölüm eklendi.',
            'data': _fresh_exam_payload(exam),
        })

    @action(detail=True, methods=['post'], url_path='set_optional_philosophy')
    def set_optional_philosophy(self, request, pk=None):
        """TYT / AYT seçmeli felsefe bloğunu aç/kapat ve bölümleri senkronize et."""
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        include = request.data.get('include', True)
        if isinstance(include, str):
            include = include.lower() in ('1', 'true', 'yes', 'on')
        exam.include_optional_philosophy = bool(include)
        exam.save(update_fields=['include_optional_philosophy'])
        sync_optional_philosophy_section(exam)
        return Response(ExamDetailSerializer(exam).data)

    @action(detail=True, methods=['post'], url_path='link_subjects')
    def link_subjects_action(self, request, pk=None):
        """
        Mevcut sınav bölümlerine müfredat derslerini (Subject) otomatik bağlar.
        Boş TYT/AYT kopyasına bağlı bölümleri asıl müfredat dersine taşır.
        """
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        from ..models.exam import ExamSection
        sync_optional_philosophy_section(exam)
        all_sections = list(ExamSection.objects.filter(exam=exam))
        _auto_link_subjects(exam, all_sections)
        purge_empty_exam_type_stubs()
        from ..services.exam_templates import realign_section_bindings
        realign_section_bindings(exam)

        linked_count = ExamSection.objects.filter(
            exam=exam, subject__isnull=False
        ).count()
        return Response({
            'message': f'{linked_count} bölüme müfredat dersi bağlandı.',
            'data': ExamDetailSerializer(exam).data,
        })

    @action(detail=True, methods=['post'], url_path='update_status')
    def update_status(self, request, pk=None):
        """Sınav durumunu günceller."""
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        new_status = request.data.get('status')
        valid = [c[0] for c in Exam.Status.choices]
        if new_status not in valid:
            return Response(
                {'error': f'Geçersiz durum. Geçerli: {valid}'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        old_status = exam.status
        exam.status = new_status
        exam.save(update_fields=['status'])
        self._notify_exam_results_if_published(exam, old_status)
        return Response(ExamDetailSerializer(exam).data)

    # ── OTURUM YÖNETİMİ ─────────────────────────────────────────────────────

    @staticmethod
    def _blank_to_null(data):
        """Boş string gelen tarih/saat/sayı alanlarını null'a çevirir."""
        nullable = ('session_date', 'start_time', 'end_time', 'duration_minutes')
        cleaned = {k: v for k, v in data.items()}
        for key in nullable:
            if cleaned.get(key) == '':
                cleaned[key] = None
        return cleaned

    @action(detail=True, methods=['post'], url_path='add_session')
    def add_session(self, request, pk=None):
        exam = self.get_object()
        serializer = ExamSessionSerializer(data=self._blank_to_null(request.data))
        serializer.is_valid(raise_exception=True)

        # (exam, name) unique_together — çakışma DB'ye düşmeden 400 dönsün
        name = serializer.validated_data.get('name', '')
        if ExamSessionModel.objects.filter(exam=exam, name=name).exists():
            return Response(
                {'name': [f'"{name}" adlı oturum bu sınavda zaten var.']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        session = ExamSessionModel.objects.create(
            exam=exam,
            name=serializer.validated_data.get('name', ''),
            order=serializer.validated_data.get('order', exam.session_count),
            session_date=serializer.validated_data.get('session_date'),
            start_time=serializer.validated_data.get('start_time'),
            end_time=serializer.validated_data.get('end_time'),
            duration_minutes=serializer.validated_data.get('duration_minutes'),
            schedule_preference=serializer.validated_data.get(
                'schedule_preference', 'FARKETMEZ',
            ),
            description=serializer.validated_data.get('description', ''),
        )
        section_objs = serializer.validated_data.get('sections', [])
        if section_objs:
            session.sections.set(section_objs)
        _sync_exam_date_from_sessions(exam)
        self._sync_to_calendar(exam, request.user.id)
        self._fill_session_roster(exam)
        return Response(
            ExamDetailSerializer(exam).data,
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'], url_path='remove_session')
    def remove_session(self, request, pk=None):
        exam = self.get_object()
        session_id = request.data.get('session_id')
        ExamSessionModel.objects.filter(exam=exam, id=session_id).delete()
        _sync_exam_date_from_sessions(exam)
        self._sync_to_calendar(exam, request.user.id)
        return Response(ExamDetailSerializer(exam).data)

    @action(detail=True, methods=['post'], url_path='update_session')
    def update_session(self, request, pk=None):
        exam = self.get_object()
        session_id = request.data.get('session_id')
        try:
            session = ExamSessionModel.objects.get(exam=exam, id=session_id)
        except ExamSessionModel.DoesNotExist:
            return Response(
                {'error': 'Oturum bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        payload = self._blank_to_null(request.data)
        serializer = ExamSessionSerializer(session, data=payload, partial=True)
        serializer.is_valid(raise_exception=True)

        new_name = serializer.validated_data.get('name')
        if new_name and ExamSessionModel.objects.filter(
            exam=exam, name=new_name,
        ).exclude(pk=session.pk).exists():
            return Response(
                {'name': [f'"{new_name}" adlı oturum bu sınavda zaten var.']},
                status=status.HTTP_400_BAD_REQUEST,
            )

        serializer.save()

        section_ids = request.data.get('section_ids')
        if section_ids is not None:
            sections = ExamSection.objects.filter(exam=exam, id__in=section_ids)
            session.sections.set(sections)

        _sync_exam_date_from_sessions(exam)
        self._sync_to_calendar(exam, request.user.id)
        return Response(ExamDetailSerializer(exam).data)

    # ── ŞABLON BİLGİLERİ ────────────────────────────────────────────────────

    @action(detail=False, methods=['get'], url_path='templates')
    def templates(self, request):
        """Her sınav türü için şablon bilgisi (ana + alt bölümler dahil)."""
        include_opt = request.query_params.get('include_optional_philosophy', 'true')
        include_opt = str(include_opt).lower() in ('1', 'true', 'yes', 'on')
        data = {}
        for choice in Exam.ExamType.choices:
            key = choice[0]
            sections = get_template_sections(key, include_opt)
            sub_sections = get_template_sub_sections(key, include_opt)
            data[key] = {
                'label': choice[1],
                'duration': get_default_duration(key),
                'sections': sections,
                'sub_sections': sub_sections,
            }
        return Response(data)

    # ── LOOKUP ENDPOINTLERİ ──────────────────────────────────────────────────

    @action(detail=False, methods=['get'], url_path='siniflar')
    def siniflar(self, request):
        """Aktif tenant'a ait sınıf listesi."""
        from apps.sinif.domain.models import Sinif

        ctx, err = mandatory_olcme_context(request)
        if err:
            return err

        ey_id = get_secili_egitim_yili_id(request)
        qs = Sinif.objects.filter(
            aktif_mi=True,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        ).select_related('sinif_seviyesi')
        if ey_id:
            qs = qs.filter(egitim_yili_id=ey_id)

        data = list(qs.values(
            'id', 'ad', 'kod',
            'sinif_seviyesi__id', 'sinif_seviyesi__ad',
        ).order_by('ad'))
        # Düzleştir
        from ..services.exam_roster import compute_audience_counts
        counts = compute_audience_counts(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ey_id,
        )['by_sinif']

        result = []
        for d in data:
            result.append({
                'id': d['id'],
                'ad': d['ad'],
                'kod': d['kod'],
                'seviye_id': d['sinif_seviyesi__id'],
                'seviye_ad': d['sinif_seviyesi__ad'] or '',
                'student_count': counts.get(d['id'], 0),
            })
        return Response(result)

    @action(detail=False, methods=['get'], url_path='deneme-hizmetleri')
    def deneme_hizmetleri(self, request):
        """Aktif deneme türündeki ek hizmetler."""
        from apps.egitim_paketleri.models import EkHizmet

        ctx, err = mandatory_olcme_context(request)
        if err:
            return err

        qs = EkHizmet.objects.filter(
            hizmet_turu='deneme',
            aktif_mi=True,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        )

        data = list(qs.values('id', 'ad', 'kod').order_by('ad'))
        return Response(data)

    @action(detail=False, methods=['get'], url_path='deneme-paketleri')
    def deneme_paketleri(self, request):
        """Aktif deneme paketleri."""
        from apps.egitim_paketleri.models import Deneme

        ctx, err = mandatory_olcme_context(request)
        if err:
            return err

        qs = Deneme.objects.filter(
            aktif_mi=True,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        ).prefetch_related('sinif_seviyeleri')
        ey_id = get_secili_egitim_yili_id(request)
        if ey_id:
            qs = qs.filter(egitim_yili_id=ey_id)
        seviye_id = request.query_params.get('seviye_id')
        if seviye_id:
            qs = qs.filter(sinif_seviyeleri__id=seviye_id).distinct()

        items = list(qs.order_by('ad'))
        from ..services.exam_roster import compute_audience_counts
        counts = compute_audience_counts(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ey_id,
            paket_ids=[d.id for d in items],
        )['by_paket']

        data = []
        for d in items:
            data.append({
                'id': d.id,
                'ad': d.ad,
                'kod': d.kod,
                'deneme_sayisi': d.deneme_sayisi,
                'seviye_ids': list(d.sinif_seviyeleri.values_list('id', flat=True)),
                'student_count': counts.get(d.id, 0),
            })
        return Response(data)

    @action(detail=False, methods=['get'], url_path='sinif-seviyeleri')
    def sinif_seviyeleri(self, request):
        """Aktif tenant'a ait sınıf seviyesi listesi (9, 10, 11, 12 gibi)."""
        from apps.egitim_tanimlari.models import SinifSeviyesi

        ctx, err = mandatory_olcme_context(request)
        if err:
            return err
        qs = SinifSeviyesi.objects.filter(
            aktif_mi=True,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        )
        ey_id = get_secili_egitim_yili_id(request)
        from ..services.exam_roster import compute_audience_counts
        counts = compute_audience_counts(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ey_id,
        )['by_seviye']
        data = [
            {
                'id': row['id'],
                'ad': (row['ad'] or '').strip(),
                'kod': row['kod'],
                'student_count': counts.get(row['id'], 0),
            }
            for row in qs.values('id', 'ad', 'kod').order_by('sira', 'ad')
        ]
        return Response(data)

    # ── KİLİT ────────────────────────────────────────────────────────────────

    @action(detail=True, methods=['post'])
    def lock(self, request, pk=None):
        exam = self.get_object()
        exam.is_locked = True
        exam.save(update_fields=['is_locked'])
        return Response({'message': 'Sınav kilitlendi.'})

    @action(detail=True, methods=['post'])
    def unlock(self, request, pk=None):
        exam = self.get_object()
        exam.is_locked = False
        exam.save(update_fields=['is_locked'])
        return Response({'message': 'Kilit kaldırıldı.'})

    # ── TYT SINAV LİSTESİ (AYT BAĞLANTISI İÇİN) ─────────────────────────────

    @action(detail=False, methods=['get'], url_path='tyt-exams')
    def tyt_exams(self, request):
        """
        AYT sınavına bağlanabilecek TYT sınavlarını listele.
        Sonuç yüklenmiş TYT sınavları döner.
        """
        ctx, err = mandatory_olcme_context(request)
        if err:
            return err

        ey_id = get_secili_egitim_yili_id(request)
        qs = Exam.objects.filter(
            exam_type='YKS_TYT',
            is_active=True,
            status__in=['RESULTS_UPLOADED', 'COMPLETED'],
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
        ).select_related('kurum', 'sube', 'egitim_yili')

        if ey_id:
            qs = qs.filter(egitim_yili_id=ey_id)

        data = []
        for exam in qs.order_by('-exam_date', '-created_at'):
            # Zaten başka bir AYT'ye bağlı mı?
            already_linked = hasattr(exam, 'linked_ayt_exam') and exam.linked_ayt_exam is not None
            data.append({
                'id': exam.id,
                'name': exam.name,
                'exam_date': str(exam.exam_date) if exam.exam_date else None,
                'status': exam.status,
                'already_linked': already_linked,
            })
        return Response(data)

    @action(detail=True, methods=['post'], url_path='link-tyt')
    def link_tyt(self, request, pk=None):
        """
        AYT sınavına bir TYT sınavı bağla.
        POST body: { "tyt_exam_id": 123 }  veya { "tyt_exam_id": null } (bağlantıyı kaldır)
        """
        exam = self.get_object()
        if err := self._locked_exam_error(exam):
            return err
        if exam.exam_type != 'YKS_AYT':
            return Response(
                {'error': 'Bu işlem sadece AYT sınavları için geçerlidir.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        tyt_exam_id = request.data.get('tyt_exam_id')

        if tyt_exam_id is None:
            # Bağlantıyı kaldır
            exam.linked_tyt_exam = None
            exam.save(update_fields=['linked_tyt_exam'])
            from ..services.stored_scores import refresh_exam_scores
            refresh_exam_scores(exam)
            return Response({
                'message': 'TYT bağlantısı kaldırıldı.',
                'data': ExamDetailSerializer(exam).data,
            })

        tyt_exam = Exam.objects.filter(
            pk=tyt_exam_id,
            exam_type='YKS_TYT',
            kurum_id=exam.kurum_id,
            sube_id=exam.sube_id,
        ).first()
        if not tyt_exam:
            return Response(
                {'error': 'TYT sınavı bulunamadı.'},
                status=status.HTTP_404_NOT_FOUND,
            )

        exam.linked_tyt_exam = tyt_exam
        exam.save(update_fields=['linked_tyt_exam'])
        from ..services.stored_scores import refresh_exam_scores
        refresh_exam_scores(exam)
        return Response({
            'message': f'TYT sınavı bağlandı: {tyt_exam.name}',
            'data': ExamDetailSerializer(exam).data,
        })

    # ── KOPYALAMA ────────────────────────────────────────────────────────────

    @action(detail=True, methods=['post'])
    def copy(self, request, pk=None):
        original = self.get_object()
        ctx, err = mandatory_olcme_context(request)
        if err:
            return err
        raw_name = request.data.get('name') if 'name' in request.data else f'{original.name} (Kopya)'
        new_name = (str(raw_name) if raw_name is not None else '').strip()
        if not new_name:
            return Response({'name': ['Sınav adı boş bırakılmamalı.']}, status=status.HTTP_400_BAD_REQUEST)
        with transaction.atomic():
            exam = Exam.objects.create(
                name=new_name,
                exam_type=original.exam_type,
                description=original.description,
                duration_minutes=original.duration_minutes,
                wrong_answer_count=original.wrong_answer_count,
                per_section_penalty=original.per_section_penalty,
                score_coefficients=original.score_coefficients,
                puan_yili=original.puan_yili,
                booklet_type=original.booklet_type,
                booklet_auto_detect=original.booklet_auto_detect,
                curriculum_band=original.curriculum_band,
                include_optional_philosophy=original.include_optional_philosophy,
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                egitim_yili=original.egitim_yili,
            )
            # Sınıf kopyalama
            exam.siniflar.set(original.siniflar.all())
            # Bölüm kopyalama (ana + alt bölümler)
            parent_map: dict[int, ExamSection] = {}  # orijinal id → yeni section
            for section in original.sections.filter(is_sub_section=False).order_by('order'):
                new_section = ExamSection.objects.create(
                    exam=exam,
                    name=section.name,
                    order=section.order,
                    question_start=section.question_start,
                    question_end=section.question_end,
                    subject=section.subject,
                )
                parent_map[section.id] = new_section
            # Alt bölümleri kopyala
            for sub in original.sections.filter(is_sub_section=True).order_by('order'):
                new_parent = parent_map.get(sub.parent_section_id)
                ExamSection.objects.create(
                    exam=exam,
                    name=sub.name,
                    order=sub.order,
                    question_start=sub.question_start,
                    question_end=sub.question_end,
                    is_sub_section=True,
                    parent_section=new_parent,
                    subject=sub.subject,
                )

            # Kitle (seviye / deneme paketi) kopyalanır.
            from ..models import ExamAudience

            ExamAudience.objects.bulk_create([
                ExamAudience(
                    exam=exam,
                    sinif_seviyesi_id=a.sinif_seviyesi_id,
                    deneme_paketi_id=a.deneme_paketi_id,
                )
                for a in original.audiences.all()
            ])

            # Oturum yapısı kopyalanır; tarih/saat yeni sınavda yeniden girilir.
            session_map: dict[int, ExamSessionModel] = {}
            for sess in original.exam_sessions.order_by('order', 'id'):
                new_sess = ExamSessionModel.objects.create(
                    exam=exam,
                    name=sess.name,
                    order=sess.order,
                    duration_minutes=sess.duration_minutes,
                    schedule_preference=sess.schedule_preference,
                    description=sess.description,
                )
                session_map[sess.id] = new_sess
                old_names = list(sess.sections.values_list('name', flat=True))
                if old_names:
                    new_sess.sections.set(
                        ExamSection.objects.filter(exam=exam, name__in=old_names),
                    )

            # Sınıf / seviye / paket kopyalandı; otomatik liste oturum kurallarına göre kurulur.
            self._fill_session_roster(exam)
            self._copy_manual_participants(original, exam, session_map)

        return Response(
            _fresh_exam_payload(exam),
            status=status.HTTP_201_CREATED,
        )


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_list_pdf(request):
    """Filtrelenmiş sınav listesini PDF olarak indirir."""
    from django.http import HttpResponse

    from apps.coaching.application.olcme_exam_list_pdf import render_exam_list_pdf

    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    view = ExamViewSet()
    view.request = request
    view.args = ()
    view.kwargs = {}
    view.action = 'list'
    view.format_kwarg = None
    view._olcme_ctx = ctx
    qs = view.get_queryset()
    rows = ExamListSerializer(qs, many=True).data
    filters = {
        'search': request.query_params.get('search') or '',
        'exam_type': request.query_params.get('exam_type') or '',
        'status': request.query_params.get('status') or '',
    }
    response = HttpResponse(
        render_exam_list_pdf(rows, filters=filters),
        content_type='application/pdf',
    )
    response['Content-Disposition'] = 'attachment; filename="sinav-listesi.pdf"'
    return response
