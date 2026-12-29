"""
Müfredat (Kazanım) View'ları

CRUD İşlemleri:
  - Subject  (Ders)         → list / create / update / delete
  - Topic    (Konu)         → list / create / update / delete
  - Outcome  (Kazanım)      → list / create / update / delete
  - SubOutcome (Alt Kazanım) → list / create / update / delete

Toplu İşlemler:
  - bulk_import  → JSON formatında toplu ekleme
  - bulk_text_import → Kopyala-yapıştır metin formatında toplu ekleme

Eşleştirme:
  - match_outcomes → Girilen metinleri konu/kazanım/alt kazanım ile eşleştir

Bağlama:
  - link_subject_to_section → Dersi sınav bölümüne bağla
"""
import json
import logging
import re
import unicodedata

from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.db.models.deletion import ProtectedError
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeManagePermission, OlcmeModulePermission

OlcmeGlobalCurriculumPermission = OlcmeManagePermission

from ..models.curriculum import Subject, Topic, Outcome, SubOutcome
from ..models.exam import ExamSection
from ..serializers.curriculum import (
    SubjectListSerializer,
    SubjectDetailSerializer,
    SubjectCreateSerializer,
    TopicSerializer,
    OutcomeSerializer,
    SubOutcomeSerializer,
    BulkCurriculumImportSerializer,
    BulkTextImportSerializer,
)
from rest_framework.authentication import SessionAuthentication
from ..interfaces.sube_context import get_exam_or_response

logger = logging.getLogger(__name__)


def _curriculum_program(value: str | None) -> str:
    value = (value or '').strip()
    if value in (Topic.Program.PROGRAM_2018, Topic.Program.MAARIF):
        return value
    return ''


def _scoped_exam_sections_prefetch(request=None):
    """Çapraz kurum sınav adı sızıntısını önlemek için exam_sections prefetche yetki filtresi uygular."""
    if request is None or not getattr(request, 'user', None) or not request.user.is_authenticated:
        return Prefetch('exam_sections', queryset=ExamSection.objects.none())
    from shared.context import get_secili_kurum_id
    from shared.sube_access import get_allowed_subeler_for_user
    kurum_id = get_secili_kurum_id(request)
    allowed_qs = get_allowed_subeler_for_user(request.user, kurum_id=kurum_id)
    allowed_ids = list(allowed_qs.values_list('id', flat=True))
    if not allowed_ids:
        return Prefetch('exam_sections', queryset=ExamSection.objects.none())
    qs = ExamSection.objects.filter(exam__sube_id__in=allowed_ids)
    if kurum_id:
        qs = qs.filter(exam__kurum_id=kurum_id)
    return Prefetch(
        'exam_sections',
        queryset=qs.select_related('exam').order_by('-exam__exam_date', '-id'),
    )


def _parse_pos_smallint(raw, default=None, field_label='Sıra'):
    if raw is None or raw == '':
        return default, None
    if isinstance(raw, bool):
        return None, f'{field_label} tam sayı olmalıdır.'
    try:
        val = int(raw)
    except (TypeError, ValueError):
        return None, f'{field_label} tam sayı olmalıdır.'
    if val < 0 or val > 32767:
        return None, f'{field_label} 0 ile 32767 arasında olmalıdır.'
    return val, None


def _parse_bool_flag(raw, default=True):
    if isinstance(raw, bool):
        return raw
    if isinstance(raw, str):
        low = raw.strip().lower()
        if low in ('true', '1', 'yes', 'evet'):
            return True
        if low in ('false', '0', 'no', 'hayir', 'hayır'):
            return False
    return default


def _parse_int_id(raw):
    if isinstance(raw, bool):
        return None
    try:
        val = int(raw)
        return val if val > 0 else None
    except (TypeError, ValueError):
        return None


def _subject_tree_qs(program: str = '', request=None):
    """Konu → kazanım → alt kazanım ağacını tek seferde yükler (N+1 yok)."""
    topics = Topic.objects.order_by('order')
    topic_filter = Q()
    outcome_filter = Q(topics__outcomes__is_active=True)
    if program:
        topics = topics.filter(program=program)
        topic_filter = Q(topics__program=program)
        outcome_filter &= Q(topics__program=program)
    return Subject.objects.prefetch_related(
        Prefetch(
            'topics',
            queryset=topics.prefetch_related(
                Prefetch(
                    'outcomes',
                    queryset=Outcome.objects.filter(is_active=True).order_by('order').prefetch_related(
                        Prefetch(
                            'sub_outcomes',
                            queryset=SubOutcome.objects.filter(is_active=True).order_by('order'),
                        ),
                    ),
                ),
            ),
        ),
        _scoped_exam_sections_prefetch(request),
    ).annotate(
        topic_count=Count('topics', filter=topic_filter, distinct=True),
        outcome_count=Count(
            'topics__outcomes',
            filter=outcome_filter,
            distinct=True,
        ),
    )


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  OTOMATİK KOD OLUŞTURMA YARDIMCILARI
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _detect_code_prefix(subject: Subject) -> str:
    """Ders kodundan sayısal prefix belirle (ör: MAT_TYT → '9', FIZ_AYT → '11' vb.)"""
    # Mevcut konulardan prefix algıla
    first_topic = subject.topics.exclude(code='').order_by('order').first()
    if first_topic and first_topic.code:
        parts = first_topic.code.split('.')
        if parts:
            return parts[0]
    # Varsayılan: '9'
    return '9'


def _next_topic_code(subject: Subject) -> str:
    """Ders altındaki bir sonraki konu kodunu hesapla (ör: 9.3)."""
    prefix = _detect_code_prefix(subject)
    existing = list(
        subject.topics.exclude(code='')
        .values_list('code', flat=True)
    )
    max_num = 0
    for code in existing:
        parts = code.split('.')
        if len(parts) >= 2:
            try:
                max_num = max(max_num, int(parts[1]))
            except ValueError:
                pass
    return f'{prefix}.{max_num + 1}'


def _next_topic_order(subject: Subject) -> int:
    """Ders altındaki bir sonraki sıra numarasını hesapla."""
    last = subject.topics.order_by('-order').first()
    return (last.order + 1) if last else 0


def _next_outcome_code(topic: Topic) -> str:
    """Konu altındaki bir sonraki kazanım kodunu hesapla (ör: 9.1.3)."""
    topic_code = topic.code or ''
    existing = list(
        topic.outcomes.exclude(code='')
        .values_list('code', flat=True)
    )
    max_num = 0
    for code in existing:
        parts = code.split('.')
        if len(parts) >= 3:
            try:
                max_num = max(max_num, int(parts[2]))
            except ValueError:
                pass
    if topic_code:
        return f'{topic_code}.{max_num + 1}'
    return ''


def _next_outcome_order(topic: Topic) -> int:
    last = topic.outcomes.order_by('-order').first()
    return (last.order + 1) if last else 0


def _next_sub_outcome_code(outcome: Outcome) -> str:
    """Kazanım altındaki bir sonraki alt kazanım kodunu hesapla (ör: 9.1.1.3)."""
    outcome_code = outcome.code or ''
    existing = list(
        outcome.sub_outcomes.exclude(code='')
        .values_list('code', flat=True)
    )
    max_num = 0
    for code in existing:
        parts = code.split('.')
        if len(parts) >= 4:
            try:
                max_num = max(max_num, int(parts[3]))
            except ValueError:
                pass
    if outcome_code:
        return f'{outcome_code}.{max_num + 1}'
    return ''


def _next_sub_outcome_order(outcome: Outcome) -> int:
    last = outcome.sub_outcomes.order_by('-order').first()
    return (last.order + 1) if last else 0


def _renumber_all_codes(subject: Subject, prefix: str | None = None, program: str = ''):
    """
    Bir derse (ve belirtilmişse yalnız o programa) ait konu, kazanım, alt kazanım
    kodlarını mevcut sıralarına (order) göre yeniden numaralar.
    """
    if prefix is None:
        prefix = _detect_code_prefix(subject)

    topics_qs = subject.topics.order_by('order', 'id')
    if program:
        topics_qs = topics_qs.filter(program=program)
    topics = list(topics_qs.prefetch_related('outcomes__sub_outcomes'))
    to_update_topics = []
    to_update_outcomes = []
    to_update_subs = []
    for t_idx, topic in enumerate(topics, start=1):
        new_topic_code = f'{prefix}.{t_idx}'
        topic.code = new_topic_code
        topic.order = t_idx - 1
        to_update_topics.append(topic)

        for o_idx, outcome in enumerate(sorted(topic.outcomes.all(), key=lambda x: (x.order, x.id)), start=1):
            new_outcome_code = f'{new_topic_code}.{o_idx}'
            outcome.code = new_outcome_code
            outcome.order = o_idx - 1
            to_update_outcomes.append(outcome)

            for s_idx, sub in enumerate(sorted(outcome.sub_outcomes.all(), key=lambda x: (x.order, x.id)), start=1):
                sub.code = f'{new_outcome_code}.{s_idx}'
                sub.order = s_idx - 1
                to_update_subs.append(sub)
    if to_update_topics:
        Topic.objects.bulk_update(to_update_topics, ['code', 'order'])
    if to_update_outcomes:
        Outcome.objects.bulk_update(to_update_outcomes, ['code', 'order'])
    if to_update_subs:
        SubOutcome.objects.bulk_update(to_update_subs, ['code', 'order'])


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SUBJECT (Ders)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def subject_list(request):
    """
    GET  → Ders listesi (özet)
    POST → Yeni ders oluştur
    """
    if request.method == 'GET':
        exam_type = request.query_params.get('exam_type', None)
        band = (request.query_params.get('band') or '').strip().upper()
        program = _curriculum_program(request.query_params.get('program'))
        topic_filter = Q(topics__program=program) if program else Q()
        outcome_filter = Q(topics__outcomes__is_active=True)
        if program:
            outcome_filter &= Q(topics__program=program)
        qs = Subject.objects.annotate(
            topic_count=Count('topics', filter=topic_filter, distinct=True),
            outcome_count=Count(
                'topics__outcomes',
                filter=outcome_filter,
                distinct=True,
            ),
        ).prefetch_related(
            _scoped_exam_sections_prefetch(request),
        ).order_by('order', 'name')
        if exam_type and not band:
            from ..services.curriculum_band import subject_filters_for_exam_type
            qs = qs.filter(exam_type_filter__in=subject_filters_for_exam_type(exam_type))
        # Boş TYT/AYT/LGS kopyalarını listede gösterme — asıl müfredat kısa kodda.
        qs = qs.exclude(
            Q(code__endswith='_TYT') | Q(code__endswith='_AYT') | Q(code__endswith='_LGS'),
            topic_count=0,
        )
        if band in ('YKS', 'LGS'):
            from ..services.curriculum_band import subjects_for_band
            allowed_ids = [s.id for s in subjects_for_band(band)]
            qs = qs.filter(id__in=allowed_ids)
        serializer = SubjectListSerializer(qs, many=True)
        return Response(serializer.data)

    # POST
    serializer = SubjectCreateSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    subject = serializer.save()
    return Response(
        SubjectDetailSerializer(subject).data,
        status=status.HTTP_201_CREATED,
    )


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def subject_detail(request, subject_pk):
    """
    GET    → Ders detayı (tüm konu/kazanım ağacı)
    PUT    → Ders güncelle
    DELETE → Ders sil
    """
    subject = get_object_or_404(Subject, pk=subject_pk)

    if request.method == 'GET':
        subject = _subject_tree_qs(
            _curriculum_program(request.query_params.get('program')),
            request=request,
        ).get(pk=subject.pk)
        serializer = SubjectDetailSerializer(subject)
        return Response(serializer.data)

    if request.method == 'PUT':
        serializer = SubjectCreateSerializer(subject, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(SubjectDetailSerializer(_subject_tree_qs(request=request).get(pk=subject.pk)).data)

    # DELETE
    try:
        subject.delete()
    except ProtectedError:
        return Response(
            {'error': 'Bu ders, işlenen konu veya kazanım kayıtlarında kullanıldığı için silinemez.'},
            status=status.HTTP_409_CONFLICT,
        )
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  TOPIC (Konu)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def topic_list(request, subject_pk):
    """
    GET  → Derse ait konu listesi
    POST → Yeni konu oluştur
    """
    subject = get_object_or_404(Subject, pk=subject_pk)

    if request.method == 'GET':
        qs = subject.topics.order_by('order').prefetch_related('outcomes__sub_outcomes')
        serializer = TopicSerializer(qs, many=True)
        return Response(serializer.data)

    # POST
    data = request.data
    name = (data.get('name') or '').strip() if isinstance(data.get('name', ''), str) else ''
    if not name:
        return Response({'error': 'Konu adı zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)
    if len(name) > 200:
        return Response({'error': 'Konu adı en fazla 200 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
    raw_code = (data.get('code') or '').strip() if isinstance(data.get('code', ''), str) else ''
    if len(raw_code) > 30:
        return Response({'error': 'Konu kodu en fazla 30 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
    auto_code = raw_code or _next_topic_code(subject)
    auto_order, order_err = _parse_pos_smallint(data.get('order'), default=None, field_label='Sıra')
    if order_err:
        return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
    if auto_order is None:
        auto_order = _next_topic_order(subject)
    outcomes_data = data.get('outcomes', [])
    if not isinstance(outcomes_data, list):
        return Response({'error': 'outcomes alanı liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
    with transaction.atomic():
        topic = Topic.objects.create(
            subject=subject,
            program=_curriculum_program(data.get('program')) or Topic.Program.PROGRAM_2018,
            code=auto_code,
            name=name,
            order=auto_order,
        )
        _create_outcomes_for_topic(topic, outcomes_data)

    serializer = TopicSerializer(topic)
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def topic_detail(request, subject_pk, topic_pk):
    """
    GET    → Konu detayı (kazanımlar dahil)
    PUT    → Konu güncelle
    DELETE → Konu sil
    """
    topic = get_object_or_404(
        Topic.objects.prefetch_related('outcomes__sub_outcomes'),
        pk=topic_pk, subject_id=subject_pk,
    )

    if request.method == 'GET':
        serializer = TopicSerializer(topic)
        return Response(serializer.data)

    if request.method == 'PUT':
        data = request.data
        if 'code' in data:
            code = (data.get('code') or '').strip() if isinstance(data.get('code'), str) else ''
            if len(code) > 30:
                return Response({'error': 'Konu kodu en fazla 30 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
            topic.code = code
        if 'name' in data:
            name = (data.get('name') or '').strip() if isinstance(data.get('name'), str) else ''
            if not name:
                return Response({'error': 'Konu adı boş olamaz.'}, status=status.HTTP_400_BAD_REQUEST)
            if len(name) > 200:
                return Response({'error': 'Konu adı en fazla 200 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
            topic.name = name
        if 'order' in data:
            order_val, order_err = _parse_pos_smallint(data.get('order'), default=topic.order, field_label='Sıra')
            if order_err:
                return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
            topic.order = order_val
        topic.save()
        return Response(TopicSerializer(topic).data)

    # DELETE
    try:
        topic.delete()
    except ProtectedError:
        return Response(
            {'error': 'Bu konu, işlenen konu veya kazanım kayıtlarında kullanıldığı için silinemez.'},
            status=status.HTTP_409_CONFLICT,
        )
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  OUTCOME (Kazanım)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def outcome_list(request, subject_pk, topic_pk):
    """
    GET  → Konuya ait kazanım listesi
    POST → Yeni kazanım oluştur
    """
    topic = get_object_or_404(Topic, pk=topic_pk, subject_id=subject_pk)

    if request.method == 'GET':
        qs = topic.outcomes.filter(is_active=True).order_by('order').prefetch_related('sub_outcomes')
        serializer = OutcomeSerializer(qs, many=True)
        return Response(serializer.data)

    # POST
    data = request.data
    text = (data.get('text') or '').strip() if isinstance(data.get('text', ''), str) else ''
    if not text:
        return Response({'error': 'Kazanım metni zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)
    raw_code = (data.get('code') or '').strip() if isinstance(data.get('code', ''), str) else ''
    if len(raw_code) > 50:
        return Response({'error': 'Kazanım kodu en fazla 50 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
    auto_code = raw_code or _next_outcome_code(topic)
    auto_order, order_err = _parse_pos_smallint(data.get('order'), default=None, field_label='Sıra')
    if order_err:
        return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
    if auto_order is None:
        auto_order = _next_outcome_order(topic)
    sub_outcomes_data = data.get('sub_outcomes', [])
    if not isinstance(sub_outcomes_data, list):
        return Response({'error': 'sub_outcomes alanı liste olmalıdır.'}, status=status.HTTP_400_BAD_REQUEST)
    with transaction.atomic():
        outcome = Outcome.objects.create(
            topic=topic,
            code=auto_code,
            text=text,
            order=auto_order,
        )
        for idx, so_data in enumerate(sub_outcomes_data):
            if not isinstance(so_data, dict):
                continue
            so_code = (so_data.get('code') or '').strip()[:50] if isinstance(so_data.get('code', ''), str) else ''
            so_text = (so_data.get('text') or '').strip() if isinstance(so_data.get('text', ''), str) else ''
            if not so_text:
                continue
            so_order, _ = _parse_pos_smallint(so_data.get('order'), default=idx)
            SubOutcome.objects.create(
                outcome=outcome,
                code=so_code,
                text=so_text,
                order=so_order if so_order is not None else idx,
            )

    serializer = OutcomeSerializer(outcome)
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def outcome_detail(request, subject_pk, topic_pk, outcome_pk):
    """
    GET    → Kazanım detayı (alt kazanımlar dahil)
    PUT    → Kazanım güncelle
    DELETE → Kazanım sil
    """
    outcome = get_object_or_404(
        Outcome.objects.prefetch_related('sub_outcomes'),
        pk=outcome_pk, topic_id=topic_pk, topic__subject_id=subject_pk,
    )

    if request.method == 'GET':
        serializer = OutcomeSerializer(outcome)
        return Response(serializer.data)

    if request.method == 'PUT':
        data = request.data
        if 'code' in data:
            code = (data.get('code') or '').strip() if isinstance(data.get('code'), str) else ''
            if len(code) > 50:
                return Response({'error': 'Kazanım kodu en fazla 50 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
            outcome.code = code
        if 'text' in data:
            text = (data.get('text') or '').strip() if isinstance(data.get('text'), str) else ''
            if not text:
                return Response({'error': 'Kazanım metni boş olamaz.'}, status=status.HTTP_400_BAD_REQUEST)
            outcome.text = text
        if 'order' in data:
            order_val, order_err = _parse_pos_smallint(data.get('order'), default=outcome.order, field_label='Sıra')
            if order_err:
                return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
            outcome.order = order_val
        if 'is_active' in data:
            outcome.is_active = _parse_bool_flag(data.get('is_active'), default=outcome.is_active)
        outcome.save()
        return Response(OutcomeSerializer(outcome).data)

    # DELETE
    try:
        outcome.delete()
    except ProtectedError:
        return Response(
            {'error': 'Bu kazanım, işlenen kazanım kayıtlarında kullanıldığı için silinemez.'},
            status=status.HTTP_409_CONFLICT,
        )
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SUB-OUTCOME (Alt Kazanım)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def sub_outcome_create(request, subject_pk, topic_pk, outcome_pk):
    """Alt kazanım ekle."""
    outcome = get_object_or_404(
        Outcome, pk=outcome_pk, topic_id=topic_pk, topic__subject_id=subject_pk,
    )
    data = request.data
    text = (data.get('text') or '').strip() if isinstance(data.get('text', ''), str) else ''
    if not text:
        return Response({'error': 'Alt kazanım metni zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)
    raw_code = (data.get('code') or '').strip() if isinstance(data.get('code', ''), str) else ''
    if len(raw_code) > 50:
        return Response({'error': 'Alt kazanım kodu en fazla 50 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
    auto_code = raw_code or _next_sub_outcome_code(outcome)
    auto_order, order_err = _parse_pos_smallint(data.get('order'), default=None, field_label='Sıra')
    if order_err:
        return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
    if auto_order is None:
        auto_order = _next_sub_outcome_order(outcome)
    sub = SubOutcome.objects.create(
        outcome=outcome,
        code=auto_code,
        text=text,
        order=auto_order,
    )
    return Response(SubOutcomeSerializer(sub).data, status=status.HTTP_201_CREATED)


@api_view(['PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def sub_outcome_detail(request, subject_pk, topic_pk, outcome_pk, sub_outcome_pk):
    """
    PUT    → Alt kazanım güncelle
    DELETE → Alt kazanım sil
    """
    sub = get_object_or_404(
        SubOutcome,
        pk=sub_outcome_pk,
        outcome_id=outcome_pk,
        outcome__topic_id=topic_pk,
        outcome__topic__subject_id=subject_pk,
    )

    if request.method == 'PUT':
        data = request.data
        if 'code' in data:
            code = (data.get('code') or '').strip() if isinstance(data.get('code'), str) else ''
            if len(code) > 50:
                return Response({'error': 'Alt kazanım kodu en fazla 50 karakter olabilir.'}, status=status.HTTP_400_BAD_REQUEST)
            sub.code = code
        if 'text' in data:
            text = (data.get('text') or '').strip() if isinstance(data.get('text'), str) else ''
            if not text:
                return Response({'error': 'Alt kazanım metni boş olamaz.'}, status=status.HTTP_400_BAD_REQUEST)
            sub.text = text
        if 'order' in data:
            order_val, order_err = _parse_pos_smallint(data.get('order'), default=sub.order, field_label='Sıra')
            if order_err:
                return Response({'error': order_err}, status=status.HTTP_400_BAD_REQUEST)
            sub.order = order_val
        if 'is_active' in data:
            sub.is_active = _parse_bool_flag(data.get('is_active'), default=sub.is_active)
        sub.save()
        return Response(SubOutcomeSerializer(sub).data)

    # DELETE
    sub.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  TOPLU İÇE AKTARIM
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def bulk_import(request):
    """
    JSON formatında toplu müfredat içe aktarımı.

    POST /curriculum/bulk-import/
    {
      "subject_id": 1,
      "topics": [
        {
          "code": "9.1",
          "name": "MANTIK",
          "outcomes": [
            {
              "code": "9.1.1",
              "text": "Mantıksal önermeleri tanır ve değerlendirir.",
              "sub_outcomes": [
                { "code": "9.1.1.1", "text": "Önermeleri doğru/yanlış değerleri ile belirler." }
              ]
            }
          ]
        }
      ]
    }
    """
    ser = BulkCurriculumImportSerializer(data=request.data)
    ser.is_valid(raise_exception=True)

    subject_id = ser.validated_data['subject_id']
    topics_data = ser.validated_data['topics']

    try:
        subject = Subject.objects.get(pk=subject_id)
    except Subject.DoesNotExist:
        return Response(
            {'error': f'Ders bulunamadı (id={subject_id}).'},
            status=status.HTTP_404_NOT_FOUND,
        )

    stats = {'topics': 0, 'outcomes': 0, 'sub_outcomes': 0}

    try:
        with transaction.atomic():
            existing_topic_count = subject.topics.count()
            for t_idx, t_data in enumerate(topics_data):
                topic = Topic.objects.create(
                    subject=subject,
                    code=t_data.get('code', ''),
                    name=t_data['name'],
                    order=t_data.get('order', existing_topic_count + t_idx),
                )
                stats['topics'] += 1
                _create_outcomes_for_topic(topic, t_data.get('outcomes', []), stats)

    except Exception:
        logger.exception('Bulk curriculum import error')
        return Response(
            {'error': 'Toplu içe aktarım sırasında beklenmeyen bir hata oluştu.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'message': (
            f"Başarıyla eklendi: {stats['topics']} konu, "
            f"{stats['outcomes']} kazanım, "
            f"{stats['sub_outcomes']} alt kazanım"
        ),
        'stats': stats,
        'subject': SubjectDetailSerializer(_subject_tree_qs(request=request).get(pk=subject.pk)).data,
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def bulk_text_import(request):
    """
    Metin formatında toplu müfredat içe aktarımı (kopyala-yapıştır).

    POST /curriculum/bulk-text-import/
    {
      "subject_id": 1,
      "text": "9.1. MANTIK\n9.1.1. Mantıksal önermeleri tanır...\n9.1.1.1 Önermeleri..."
    }

    Ayrıştırma kuralları:
      - X.Y.  → Konu  (2 parçalı numara)
      - X.Y.Z.  → Kazanım  (3 parçalı numara, 2018)
      - X.Y.Z.W  → 2018 alt kazanım (üst kazanım 3 parçalıysa) ya da Maarif kazanımı
      - X.Y.Z.W.V  → Açıklama / alt kazanım (Maarif süreç bileşeni)
    """
    ser = BulkTextImportSerializer(data=request.data)
    ser.is_valid(raise_exception=True)

    subject_id = ser.validated_data['subject_id']
    text = ser.validated_data['text']

    try:
        subject = Subject.objects.get(pk=subject_id)
    except Subject.DoesNotExist:
        return Response(
            {'error': f'Ders bulunamadı (id={subject_id}).'},
            status=status.HTTP_404_NOT_FOUND,
        )

    topics_data = _parse_curriculum_text(text)

    stats = {'topics': 0, 'outcomes': 0, 'sub_outcomes': 0}

    try:
        with transaction.atomic():
            program = _curriculum_program(ser.validated_data.get('program')) or Topic.Program.PROGRAM_2018
            existing_topic_count = subject.topics.count()
            for t_idx, t_data in enumerate(topics_data):
                topic = Topic.objects.create(
                    subject=subject,
                    program=program,
                    code=t_data['code'],
                    name=t_data['name'],
                    order=t_data.get('order', existing_topic_count + t_idx),
                )
                stats['topics'] += 1
                _create_outcomes_for_topic(topic, t_data.get('outcomes', []), stats)

    except Exception:
        logger.exception('Bulk text import error')
        return Response(
            {'error': 'Metin aktarımı sırasında beklenmeyen bir hata oluştu.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'message': (
            f"Başarıyla eklendi: {stats['topics']} konu, "
            f"{stats['outcomes']} kazanım, "
            f"{stats['sub_outcomes']} alt kazanım"
        ),
        'stats': stats,
        'subject': SubjectDetailSerializer(_subject_tree_qs(program=program, request=request).get(pk=subject.pk)).data,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  KONU SIRALAMA (Drag & Drop)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeGlobalCurriculumPermission])
def reorder_topics(request, subject_pk):
    """
    Konuları yeniden sırala ve tüm kodları otomatik yeniden numarala.

    POST /curriculum/subjects/{subject_pk}/reorder-topics/
    { "topic_ids": [5, 3, 7, 1, ...] }

    topic_ids: istenen sıradaki konu ID listesi.
    Tüm konu, kazanım ve alt kazanım kodları yeni sıraya göre yeniden numaralanır.
    """
    subject = get_object_or_404(Subject, pk=subject_pk)
    topic_ids = request.data.get('topic_ids', [])
    program = _curriculum_program(request.data.get('program'))

    if not isinstance(topic_ids, list) or not topic_ids:
        return Response(
            {'error': 'topic_ids listesi gerekli.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if any(isinstance(tid, bool) or not isinstance(tid, int) for tid in topic_ids):
        return Response(
            {'error': 'topic_ids yalnız tam sayı ID içermelidir.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(topic_ids) != len(set(topic_ids)):
        return Response(
            {'error': 'topic_ids içinde mükerrer kayıt bulunamaz.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Geçerlilik kontrolü (program verildiyse yalnız o programın konuları)
    scope_qs = subject.topics.filter(program=program) if program else subject.topics.all()
    existing_ids = set(scope_qs.values_list('id', flat=True))
    if set(topic_ids) != existing_ids:
        return Response(
            {'error': 'topic_ids listesi mevcut konularla eşleşmiyor.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    renumber = _parse_bool_flag(request.data.get('renumber'), default=False)
    try:
        with transaction.atomic():
            for idx, tid in enumerate(topic_ids):
                Topic.objects.filter(pk=tid, subject_id=subject_pk).update(order=idx)
            if renumber:
                _renumber_all_codes(subject, program=program)
    except Exception:
        logger.exception('Reorder topics error')
        return Response(
            {'error': 'Konu sıralaması güncellenemedi.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    refreshed = _subject_tree_qs(program=program, request=request).get(pk=subject.pk)
    return Response(SubjectDetailSerializer(refreshed).data)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  DERS ↔ SINAV BÖLÜMÜ BAĞLAMA
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def link_subject_to_section(request):
    """
    Dersi sınav bölümüne bağla.

    POST /curriculum/link-section/
    { "subject_id": 1, "section_id": 5 }
    """
    subject_id = _parse_int_id(request.data.get('subject_id'))
    section_id = _parse_int_id(request.data.get('section_id'))
    if not subject_id or not section_id:
        return Response({'error': 'Geçerli ders ve bölüm kimliği girin.'}, status=status.HTTP_400_BAD_REQUEST)

    subject = get_object_or_404(Subject, pk=subject_id)
    section = ExamSection.objects.filter(pk=section_id).select_related('exam').first()
    if section is None:
        return Response({'error': 'Bölüm bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    _, err = get_exam_or_response(request, section.exam_id)
    if err:
        return Response({'error': 'Bölüm bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    section.subject = subject
    section.save(update_fields=['subject'])

    return Response({
        'message': f'"{subject.name}" dersi "{section}" bölümüne bağlandı.',
        'section_id': section.id,
        'subject_id': subject.id,
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def unlink_subject_from_section(request):
    """
    Sınav bölümünden ders bağlantısını kaldır.

    POST /curriculum/unlink-section/
    { "section_id": 5 }
    """
    section_id = _parse_int_id(request.data.get('section_id'))
    if not section_id:
        return Response({'error': 'Geçerli bölüm kimliği girin.'}, status=status.HTTP_400_BAD_REQUEST)
    section = ExamSection.objects.filter(pk=section_id).select_related('exam').first()
    if section is None:
        return Response({'error': 'Bölüm bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
    _, err = get_exam_or_response(request, section.exam_id)
    if err:
        return Response({'error': 'Bölüm bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

    old_subject = section.subject
    section.subject = None
    section.save(update_fields=['subject'])

    return Response({
        'message': f'"{section}" bölümünden ders bağlantısı kaldırıldı.',
        'section_id': section.id,
        'old_subject': str(old_subject) if old_subject else None,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  YARDIMCI FONKSİYONLAR
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _create_outcomes_for_topic(topic, outcomes_data, stats=None):
    """Kazanım ve alt kazanımları toplu oluştur."""
    for o_idx, o_data in enumerate(outcomes_data):
        outcome = Outcome.objects.create(
            topic=topic,
            code=o_data.get('code', ''),
            text=o_data.get('text', ''),
            order=o_data.get('order', o_idx),
        )
        if stats:
            stats['outcomes'] += 1

        sub_outcomes_data = o_data.get('sub_outcomes', [])
        for s_idx, s_data in enumerate(sub_outcomes_data):
            SubOutcome.objects.create(
                outcome=outcome,
                code=s_data.get('code', ''),
                text=s_data.get('text', ''),
                order=s_data.get('order', s_idx),
            )
            if stats:
                stats['sub_outcomes'] += 1




# ── Modüler ayrıştırılan yardımcı ve katalog uç noktaları (geri uyumlu re-export) ──
from .curriculum_matching import (
    _parse_curriculum_text,
    _normalize_turkish,
    _simple_stem,
    _extract_keywords,
    _extract_stems,
    _keyword_score,
    _partial_keyword_score,
    _is_dotted_code,
    _dotted_segment_count,
    _is_heading_code,
    _dotted_parts,
    _norm_outcome_code,
    _subject_name_tokens,
    _topic_name_belongs_elsewhere,
    _code_query_hits,
    search_subject_outcomes,
    _code_is_under,
    _heading_owns_code,
    _match_heading_as_itself,
    topic_is_bulk_dump,
    _resolve_topic_for_import,
    outcome_prose,
    text_belongs_to_other_subject,
    _program_for_section,
    _stamp_catalog,
    _is_yks_identity_match,
    resolve_subject_match,
    _section_subjects,
    match_text_for_section,
    section_text_is_foreign,
    _section_allowed_subject_ids,
    _cached_match_single_text,
    relink_dump_answer_key,
    detach_polluted_text_binds,
    heal_answer_key_curriculum,
    detach_foreign_outcome_binds,
    detach_false_heading_binds,
    relink_unbound_answer_key,
    _topic_display_name,
    _topic_affinity,
    _match_exact_codes,
    _match_single_text,
)
from .curriculum_catalog_views import (
    catalog_export,
    _excel_text,
    curriculum_excel,
    catalog_import,
    _is_xlsx_name,
    _read_catalog_payload,
    _import_okulizyon_upload,
    _xlsx_as_temp,
)

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def match_outcomes(request, subject_pk):
    """
    Toplu kazanım eşleştirme.
    
    POST /curriculum/subjects/<subject_pk>/match-outcomes/
    Body: { "texts": ["Sayı Problemleri", "Mutlak Değer", ...] }
    
    Response: {
      "results": [
        {
          "input_text": "Sayı Problemleri",
          "outcome_id": 42,
          "outcome_code": "9.15.1",
          "outcome_text": "Sayı ve kesir problemlerini çözer.",
          "topic_name": "SAYI VE KESİR PROBLEMLERİ",
          "match_score": 85,
          "match_type": "topic"
        },
        {
          "input_text": "Bilinmeyen Konu",
          "outcome_id": null,
          "outcome_code": null,
          "outcome_text": null,
          "topic_name": null,
          "match_score": 0,
          "match_type": null
        }
      ]
    }
    """
    subject = get_object_or_404(Subject, pk=subject_pk)
    texts = request.data.get('texts', [])
    program = _curriculum_program(
        request.data.get('program') if hasattr(request.data, 'get') else None
    ) or _curriculum_program(request.query_params.get('program'))
    
    if not isinstance(texts, list):
        return Response(
            {'error': 'texts alanı bir liste olmalıdır.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(texts) > 500:
        return Response(
            {'error': 'Tek istekte en fazla 500 metin eşleştirilebilir.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    
    results = []
    for text in texts:
        text_str = str(text).strip() if text else ''
        if not text_str:
            results.append({
                'input_text': text_str,
                'outcome_id': None,
                'sub_outcome_id': None,
                'outcome_code': None,
                'outcome_text': None,
                'topic_name': None,
                'match_score': 0,
                'match_type': None,
            })
            continue
        
        match = resolve_subject_match(subject, text_str, program=program)
        if match:
            results.append({
                'input_text': text_str,
                **match,
            })
        else:
            results.append({
                'input_text': text_str,
                'outcome_id': None,
                'sub_outcome_id': None,
                'outcome_code': None,
                'outcome_text': None,
                'topic_name': None,
                'match_score': 0,
                'match_type': None,
            })
    
    return Response({'results': results})


