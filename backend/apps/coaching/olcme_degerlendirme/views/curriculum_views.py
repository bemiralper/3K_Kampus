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
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeModulePermission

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


def _subject_tree_qs(program: str = ''):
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
        Prefetch(
            'exam_sections',
            queryset=ExamSection.objects.select_related('exam').order_by('-exam__exam_date', '-id'),
        ),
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


def _renumber_all_codes(subject: Subject, prefix: str | None = None):
    """
    Bir derse ait tüm konu, kazanım, alt kazanım kodlarını
    mevcut sıralarına (order) göre yeniden numaralar.

    9.1, 9.2, 9.3 ... şeklinde konular
    9.1.1, 9.1.2 ... şeklinde kazanımlar
    9.1.1.1, 9.1.1.2 ... şeklinde alt kazanımlar
    """
    if prefix is None:
        prefix = _detect_code_prefix(subject)

    topics = subject.topics.order_by('order')
    for t_idx, topic in enumerate(topics, start=1):
        new_topic_code = f'{prefix}.{t_idx}'
        topic.code = new_topic_code
        topic.order = t_idx - 1
        topic.save(update_fields=['code', 'order'])

        outcomes = topic.outcomes.order_by('order')
        for o_idx, outcome in enumerate(outcomes, start=1):
            new_outcome_code = f'{new_topic_code}.{o_idx}'
            outcome.code = new_outcome_code
            outcome.order = o_idx - 1
            outcome.save(update_fields=['code', 'order'])

            sub_outcomes = outcome.sub_outcomes.order_by('order')
            for s_idx, sub in enumerate(sub_outcomes, start=1):
                sub.code = f'{new_outcome_code}.{s_idx}'
                sub.order = s_idx - 1
                sub.save(update_fields=['code', 'order'])


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SUBJECT (Ders)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def subject_list(request):
    """
    GET  → Ders listesi (özet)
    POST → Yeni ders oluştur
    """
    if request.method == 'GET':
        from ..services.curriculum_heal import uygula_karisan_kazanim_temizligi
        from ..services.exam_templates import purge_empty_exam_type_stubs
        uygula_karisan_kazanim_temizligi()
        purge_empty_exam_type_stubs()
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
            Prefetch(
                'exam_sections',
                queryset=ExamSection.objects.select_related('exam').order_by('-exam__exam_date', '-id'),
            ),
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
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def subject_detail(request, subject_pk):
    """
    GET    → Ders detayı (tüm konu/kazanım ağacı)
    PUT    → Ders güncelle
    DELETE → Ders sil
    """
    subject = get_object_or_404(Subject, pk=subject_pk)

    if request.method == 'GET':
        from ..services.curriculum_heal import uygula_karisan_kazanim_temizligi
        uygula_karisan_kazanim_temizligi()
        subject = _subject_tree_qs(_curriculum_program(request.query_params.get('program'))).get(pk=subject.pk)
        serializer = SubjectDetailSerializer(subject)
        return Response(serializer.data)

    if request.method == 'PUT':
        serializer = SubjectCreateSerializer(subject, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        return Response(SubjectDetailSerializer(_subject_tree_qs().get(pk=subject.pk)).data)

    # DELETE
    subject.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  TOPIC (Konu)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def topic_list(request, subject_pk):
    """
    GET  → Derse ait konu listesi
    POST → Yeni konu oluştur
    """
    subject = get_object_or_404(Subject, pk=subject_pk)

    if request.method == 'GET':
        qs = subject.topics.order_by('order')
        serializer = TopicSerializer(qs, many=True)
        return Response(serializer.data)

    # POST
    data = request.data.copy()
    # Otomatik kod ve sıra ataması
    auto_code = data.get('code', '') or _next_topic_code(subject)
    auto_order = data.get('order', None)
    if auto_order is None:
        auto_order = _next_topic_order(subject)
    topic = Topic.objects.create(
        subject=subject,
        program=_curriculum_program(data.get('program')) or Topic.Program.PROGRAM_2018,
        code=auto_code,
        name=data.get('name', ''),
        order=auto_order,
    )
    # Eğer kazanımlar da geldiyse (alt kazanımlarıyla birlikte)
    outcomes_data = data.get('outcomes', [])
    _create_outcomes_for_topic(topic, outcomes_data)

    serializer = TopicSerializer(topic)
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def topic_detail(request, subject_pk, topic_pk):
    """
    GET    → Konu detayı (kazanımlar dahil)
    PUT    → Konu güncelle
    DELETE → Konu sil
    """
    topic = get_object_or_404(Topic, pk=topic_pk, subject_id=subject_pk)

    if request.method == 'GET':
        serializer = TopicSerializer(topic)
        return Response(serializer.data)

    if request.method == 'PUT':
        data = request.data
        if 'code' in data:
            topic.code = data['code']
        if 'name' in data:
            topic.name = data['name']
        if 'order' in data:
            topic.order = data['order']
        topic.save()
        return Response(TopicSerializer(topic).data)

    # DELETE
    topic.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  OUTCOME (Kazanım)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def outcome_list(request, subject_pk, topic_pk):
    """
    GET  → Konuya ait kazanım listesi
    POST → Yeni kazanım oluştur
    """
    topic = get_object_or_404(Topic, pk=topic_pk, subject_id=subject_pk)

    if request.method == 'GET':
        qs = topic.outcomes.filter(is_active=True).order_by('order')
        serializer = OutcomeSerializer(qs, many=True)
        return Response(serializer.data)

    # POST
    data = request.data
    # Otomatik kod ve sıra ataması
    auto_code = data.get('code', '') or _next_outcome_code(topic)
    auto_order = data.get('order', None)
    if auto_order is None:
        auto_order = _next_outcome_order(topic)
    outcome = Outcome.objects.create(
        topic=topic,
        code=auto_code,
        text=data.get('text', ''),
        order=auto_order,
    )
    # Alt kazanımlar
    sub_outcomes_data = data.get('sub_outcomes', [])
    for idx, so_data in enumerate(sub_outcomes_data):
        SubOutcome.objects.create(
            outcome=outcome,
            code=so_data.get('code', ''),
            text=so_data.get('text', ''),
            order=so_data.get('order', idx),
        )

    serializer = OutcomeSerializer(outcome)
    return Response(serializer.data, status=status.HTTP_201_CREATED)


@api_view(['GET', 'PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def outcome_detail(request, subject_pk, topic_pk, outcome_pk):
    """
    GET    → Kazanım detayı (alt kazanımlar dahil)
    PUT    → Kazanım güncelle
    DELETE → Kazanım sil
    """
    outcome = get_object_or_404(
        Outcome, pk=outcome_pk, topic_id=topic_pk, topic__subject_id=subject_pk,
    )

    if request.method == 'GET':
        serializer = OutcomeSerializer(outcome)
        return Response(serializer.data)

    if request.method == 'PUT':
        data = request.data
        if 'code' in data:
            outcome.code = data['code']
        if 'text' in data:
            outcome.text = data['text']
        if 'order' in data:
            outcome.order = data['order']
        if 'is_active' in data:
            outcome.is_active = data['is_active']
        outcome.save()
        return Response(OutcomeSerializer(outcome).data)

    # DELETE
    outcome.delete()
    return Response(status=status.HTTP_204_NO_CONTENT)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SUB-OUTCOME (Alt Kazanım)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def sub_outcome_create(request, subject_pk, topic_pk, outcome_pk):
    """Alt kazanım ekle."""
    outcome = get_object_or_404(
        Outcome, pk=outcome_pk, topic_id=topic_pk, topic__subject_id=subject_pk,
    )
    data = request.data
    # Otomatik kod ve sıra ataması
    auto_code = data.get('code', '') or _next_sub_outcome_code(outcome)
    auto_order = data.get('order', None)
    if auto_order is None:
        auto_order = _next_sub_outcome_order(outcome)
    sub = SubOutcome.objects.create(
        outcome=outcome,
        code=auto_code,
        text=data.get('text', ''),
        order=auto_order,
    )
    return Response(SubOutcomeSerializer(sub).data, status=status.HTTP_201_CREATED)


@api_view(['PUT', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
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
            sub.code = data['code']
        if 'text' in data:
            sub.text = data['text']
        if 'order' in data:
            sub.order = data['order']
        if 'is_active' in data:
            sub.is_active = data['is_active']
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
@permission_classes([IsAuthenticated, OlcmeModulePermission])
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

    except Exception as e:
        logger.exception('Bulk curriculum import error')
        return Response(
            {'error': f'İçe aktarım hatası: {str(e)}'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'message': (
            f"Başarıyla eklendi: {stats['topics']} konu, "
            f"{stats['outcomes']} kazanım, "
            f"{stats['sub_outcomes']} alt kazanım"
        ),
        'stats': stats,
        'subject': SubjectDetailSerializer(subject).data,
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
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

    except Exception as e:
        logger.exception('Bulk text import error')
        return Response(
            {'error': f'Metin ayrıştırma/aktarım hatası: {str(e)}'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response({
        'message': (
            f"Başarıyla eklendi: {stats['topics']} konu, "
            f"{stats['outcomes']} kazanım, "
            f"{stats['sub_outcomes']} alt kazanım"
        ),
        'stats': stats,
        'subject': SubjectDetailSerializer(subject).data,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  KONU SIRALAMA (Drag & Drop)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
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

    if not topic_ids:
        return Response(
            {'error': 'topic_ids listesi gerekli.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    # Geçerlilik kontrolü
    existing_ids = set(subject.topics.values_list('id', flat=True))
    given_ids = set(topic_ids)
    if given_ids != existing_ids:
        return Response(
            {'error': 'topic_ids listesi mevcut konularla eşleşmiyor.'},
            status=status.HTTP_400_BAD_REQUEST,
        )

    try:
        with transaction.atomic():
            # Önce order değerlerini güncelle
            for idx, tid in enumerate(topic_ids):
                Topic.objects.filter(pk=tid).update(order=idx)

            # Tüm kodları yeniden numarala
            subject.refresh_from_db()
            _renumber_all_codes(subject)

    except Exception as e:
        logger.exception('Reorder topics error')
        return Response(
            {'error': f'Sıralama hatası: {str(e)}'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    return Response(SubjectDetailSerializer(subject).data)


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
    subject_id = request.data.get('subject_id')
    section_id = request.data.get('section_id')

    subject = get_object_or_404(Subject, pk=subject_id)
    section = get_object_or_404(ExamSection, pk=section_id)
    _, err = get_exam_or_response(request, section.exam_id)
    if err:
        return err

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
    section_id = request.data.get('section_id')
    section = get_object_or_404(ExamSection, pk=section_id)
    _, err = get_exam_or_response(request, section.exam_id)
    if err:
        return err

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


def _parse_curriculum_text(text: str) -> list[dict]:
    """
    Metin formatındaki müfredatı yapılandırılmış veriye dönüştürür.

    Ayrıştırma kuralları:
      - X.Y. → Konu (ör: 9.1. MANTIK, 9.21. Sayılar)
      - X.Y.Z. → Kazanım (ör: 9.1.1. Mantıksal önermeleri...)
      - X.Y.Z.W → 2018 alt kazanımı (üst satır 3 parçalıysa) ya da Maarif kazanımı
        (ör: 9.21.1.1 Gerçek sayıların üslü gösterimi...)
      - X.Y.Z.W.V → Açıklama / alt kazanım (ör: 9.21.1.1.5 Üslü gösterimlerin...)
    """
    lines = text.strip().split('\n')
    topics = []
    current_topic = None
    current_outcome = None

    # Regex desenleri
    # Konu: 9.2. KÜMELER veya 9.2 KÜMELER — yalnız "21.10" da başlık kabul
    topic_pattern = re.compile(
        r'^\s*(\d+\.\d+)\.?(?:\s+(.+))?$'
    )
    # Kazanım: 9.2.1. Küme kavramını...
    outcome_pattern = re.compile(
        r'^\s*(\d+\.\d+\.\d+)\.?\s+(.+)$'
    )
    # 4 parçalı: 2018 alt kazanımı (9.2.1.1) ya da Maarif kazanımı (9.21.1.1)
    sub_outcome_pattern = re.compile(
        r'^\s*(\d+\.\d+\.\d+\.\d+)\s+(.+)$'
    )
    # Maarif açıklaması: 9.21.1.1.5 süreç bileşeni
    deep_sub_pattern = re.compile(
        r'^\s*((?:\d+\.){4,}\d+)\s+(.+)$'
    )
    # Başlık satırı (büyük harf, numarasız) — ör: "RUTİN OLMAYAN PROBLEMLER"
    heading_pattern = re.compile(r'^\s*[A-ZÇĞİÖŞÜ\s–\-]+$')

    pending_heading = None

    for line in lines:
        line = line.strip()
        if not line:
            continue

        # Maarif açıklaması (5+ parça) → alt kazanım
        m_deep = deep_sub_pattern.match(line)
        if m_deep:
            code = m_deep.group(1)
            text_val = m_deep.group(2).strip()
            parent_code = '.'.join(code.split('.')[:-1])
            if (
                current_outcome is None
                or (current_outcome.get('code') or '') != parent_code
            ):
                current_outcome = {
                    'code': parent_code,
                    'text': parent_code,
                    'sub_outcomes': [],
                }
                if current_topic is not None:
                    current_topic['outcomes'].append(current_outcome)
            if current_outcome is not None:
                current_outcome['sub_outcomes'].append({
                    'code': code,
                    'text': text_val,
                })
            continue

        # 4 parçalı numara: 2018 alt kazanımı ya da Maarif kazanımı
        m_sub = sub_outcome_pattern.match(line)
        if m_sub:
            code = m_sub.group(1)
            text_val = m_sub.group(2).strip()
            parent = (current_outcome or {}).get('code') or ''
            parent_parts = [p for p in parent.split('.') if p]
            if len(parent_parts) == 3 and code.startswith(parent + '.'):
                current_outcome['sub_outcomes'].append({
                    'code': code,
                    'text': text_val,
                })
                continue
            current_outcome = {
                'code': code,
                'text': text_val,
                'sub_outcomes': [],
            }
            if current_topic is not None:
                current_topic['outcomes'].append(current_outcome)
            continue

        # Kazanım mı? (3 parçalı numara)
        m_out = outcome_pattern.match(line)
        if m_out:
            code = m_out.group(1)
            text_val = m_out.group(2).strip()
            current_outcome = {
                'code': code,
                'text': text_val,
                'sub_outcomes': [],
            }
            if current_topic is not None:
                current_topic['outcomes'].append(current_outcome)
            continue

        # Konu mu? (2 parçalı numara)
        m_topic = topic_pattern.match(line)
        if m_topic:
            code = m_topic.group(1)
            name = (m_topic.group(2) or '').strip() or code
            current_topic = {
                'code': code,
                'name': name,
                'outcomes': [],
            }
            current_outcome = None
            topics.append(current_topic)
            pending_heading = None
            continue

        # Numarasız büyük harf başlığı (ör: "RUTİN OLMAYAN PROBLEMLER")
        if heading_pattern.match(line):
            pending_heading = line
            continue

        # Hiçbirine uymayan satır — önceki heading varsa konu başlığı olarak kullan
        if pending_heading and not current_topic:
            # Tek başına heading → konu başlığı olarak oluştur
            current_topic = {
                'code': '',
                'name': pending_heading,
                'outcomes': [],
            }
            current_outcome = None
            topics.append(current_topic)
            pending_heading = None

    return topics


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  KAZANIM EŞLEŞTİRME
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

# ── Türkçe metin normalizasyonu ──────────────────────────────────────────────

_TR_MAP = str.maketrans({
    'ç': 'c', 'Ç': 'c',
    'ğ': 'g', 'Ğ': 'g',
    'ı': 'i', 'I': 'i',
    'İ': 'i',
    'ö': 'o', 'Ö': 'o',
    'ş': 's', 'Ş': 's',
    'ü': 'u', 'Ü': 'u',
    'â': 'a', 'Â': 'a',
    'î': 'i', 'Î': 'i',
    'û': 'u', 'Û': 'u',
})

_STOP_WORDS = frozenset({
    've', 'ile', 'icin', 'bir', 'de', 'da', 'den', 'dan',
    'ki', 'mi', 'mu', 'nin', 'nun', 'ya', 'ye',
    'bu', 'su', 'o', 'her', 'en', 'daha', 'cok',
})

# Yaygın Türkçe çoğul/hal ekleri (basit stemming için, uzundan kısaya sıralı)
_TR_SUFFIXES = [
    'liklari', 'luklari', 'likleri', 'lukleri',  # çoğul isim yapım
    'larini', 'lerini', 'larina', 'lerine',       # çoğul belirtme/yönelme
    'lari', 'leri', 'lar', 'ler',                 # çoğul
    'ndan', 'nden', 'nda', 'nde',                 # bulunma/ayrılma
    'dan', 'den',                                  # ayrılma
    'daki', 'deki',                                # sıfat eki
    'ini', 'unu', 'inu',                           # belirtme
    'nin', 'nun',                                  # genitif
    'na', 'ne',                                    # yönelme
    'yi', 'yu',                                    # belirtme
    'si', 'su',                                    # iyelik
    'dir', 'dur',                                  # bildirme
    'sel', 'sal',                                  # sıfat yapım
]


def _normalize_turkish(text: str) -> str:
    """Türkçe metni normalize et: küçük harf + ASCII benzeri + noktalama temizle."""
    s = text.lower().translate(_TR_MAP)
    # NFD normalizasyonu ile aksan/diyakritik işaretlerini kaldır
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    # Noktalama ve özel karakterleri boşlukla değiştir
    s = re.sub(r'[^\w\s]', ' ', s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s


def _simple_stem(word: str) -> str:
    """Basit Türkçe stemming: en uzun eşleşen eki kaldır (min 4 karakter kök)."""
    for suffix in _TR_SUFFIXES:  # zaten uzundan kısaya sıralı
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[:-len(suffix)]
    return word


def _extract_keywords(text: str) -> set:
    """Metinden anahtar kelimeleri çıkar (stop words hariç, 2+ karakter)."""
    words = _normalize_turkish(text).split()
    return {w for w in words if w not in _STOP_WORDS and len(w) > 2}


def _extract_stems(text: str) -> set:
    """Metinden kelime köklerini çıkar."""
    keywords = _extract_keywords(text)
    return {_simple_stem(w) for w in keywords}


def _keyword_score(input_keywords: set, target_keywords: set) -> float:
    """İki kelime seti arasındaki benzerlik skoru (0.0 - 1.0).
    Hem tam kelime hem de kök eşleşmesini dikkate alır."""
    if not input_keywords or not target_keywords:
        return 0.0
    
    # Önce tam kelime eşleşmesi
    common = input_keywords & target_keywords
    if common:
        union = input_keywords | target_keywords
        return len(common) / len(union)
    
    # Kök eşleşmesi dene
    input_stems = {_simple_stem(w) for w in input_keywords}
    target_stems = {_simple_stem(w) for w in target_keywords}
    common_stems = input_stems & target_stems
    if common_stems:
        union_stems = input_stems | target_stems
        return len(common_stems) / len(union_stems) * 0.85  # Kök eşleşmesi biraz düşük
    
    return 0.0


def _partial_keyword_score(input_keywords: set, target_keywords: set) -> float:
    """Kısmi kelime eşleşme skoru — kelimelerin başlangıçları eşleşiyor mu?"""
    if not input_keywords or not target_keywords:
        return 0.0
    matches = 0
    for ik in input_keywords:
        for tk in target_keywords:
            # Kelime başı eşleşme (min 3 karakter)
            min_len = min(len(ik), len(tk))
            if min_len >= 3 and (ik.startswith(tk[:3]) or tk.startswith(ik[:3])):
                # Daha uzun eşleşme daha iyi
                common_prefix = 0
                for i in range(min_len):
                    if ik[i] == tk[i]:
                        common_prefix += 1
                    else:
                        break
                if common_prefix >= 3:
                    matches += common_prefix / max(len(ik), len(tk))
                    break
    return matches / max(len(input_keywords), len(target_keywords))


_DOTTED_CODE_RE = re.compile(r'^\d+(?:\.\d+)+$')


def _is_dotted_code(text: str) -> bool:
    """MEB tarzı kod mu? örn. 10.3.1, 10.3.1.3"""
    return bool(_DOTTED_CODE_RE.match((text or '').strip()))


def _dotted_segment_count(text: str) -> int:
    return len([p for p in (text or '').strip().rstrip('.').split('.') if p])


def _is_heading_code(text: str) -> bool:
    """İki parçalı kod (21.10, 9.1) ünite / konu başlığıdır, tek kazanım değil."""
    stripped = (text or '').strip().rstrip('.')
    return _is_dotted_code(stripped) and _dotted_segment_count(stripped) == 2


def _dotted_parts(text: str) -> list[str]:
    return [p for p in (text or '').strip().rstrip('.').lower().split('.') if p]


def _norm_outcome_code(code: str) -> str:
    return (code or '').strip().rstrip('.').lower()


def _subject_name_tokens(name: str) -> set[str]:
    return {
        w for w in _normalize_turkish(name or '').split()
        if w not in _STOP_WORDS and len(w) >= 4
    }


def _topic_name_belongs_elsewhere(topic, home_subject) -> bool:
    """
    Konu adı başka dersin adını taşıyorsa (Felsefe ağacındaki
    'TÜRK DİLİ VE EDEBİYATINA GİRİŞ') ev dersine ait değildir.

    Kodların başka derste de durması normaldir (10.1.1 birden fazla derste
    vardır); bu yüzden yalnızca ada bakılır.
    """
    title = _normalize_turkish(
        _topic_display_name(getattr(topic, 'name', '') or '') or getattr(topic, 'name', '') or ''
    )
    title_tokens = _subject_name_tokens(title)
    home_tokens = _subject_name_tokens(getattr(home_subject, 'name', '') or '') | _subject_name_tokens(
        getattr(home_subject, 'display_name', '') or ''
    )
    if home_tokens and any(
        any(tt == ht or tt.startswith(ht) or ht.startswith(tt) for tt in title_tokens)
        for ht in home_tokens
    ):
        return False
    home_id = getattr(home_subject, 'pk', None)
    others = Subject.objects.exclude(pk=home_id).only('name', 'display_name') if home_id else Subject.objects.none()
    for other in others:
        other_tokens = _subject_name_tokens(other.name) | _subject_name_tokens(other.display_name or '')
        if len(other_tokens) < 2:
            continue
        matched = 0
        for ot in other_tokens:
            if any(tt == ot or tt.startswith(ot) or ot.startswith(tt) for tt in title_tokens):
                matched += 1
        if matched >= 2:
            return True
    return False


def _code_query_hits(code: str, query: str) -> bool:
    """21.1 → 21.1.2 evet; 21.1 → 21.10.2 hayır. Serbest metinde substring."""
    q = (query or '').strip().rstrip('.').lower()
    c = _norm_outcome_code(code)
    if not q or not c:
        return False
    if _is_dotted_code(q):
        return c == q or _code_is_under(c, q)
    return q in c


def search_subject_outcomes(subject, query: str) -> list[dict]:
    """
    Tek ders içinde ara. Cevap anahtarına bağlı olmayan (unmatched) kodlar da döner.
    Başka dersin kazanımı asla gelmez.
    """
    q = (query or '').strip()
    if not q or not subject:
        return []
    q_norm = _normalize_turkish(q)
    results = []
    topics = Topic.objects.filter(subject=subject).prefetch_related(
        Prefetch(
            'outcomes',
            queryset=Outcome.objects.filter(is_active=True).order_by('order').prefetch_related(
                Prefetch('sub_outcomes', queryset=SubOutcome.objects.filter(is_active=True).order_by('order')),
            ),
        ),
    ).order_by('order')
    for topic in topics:
        if topic_is_bulk_dump(topic) or _topic_name_belongs_elsewhere(topic, subject):
            continue
        topic_hit = (
            _code_query_hits(topic.code or '', q)
            or q.lower() in (topic.name or '').lower()
            or (q_norm and q_norm in _normalize_turkish(topic.name or ''))
        )
        for outcome in topic.outcomes.all():
            outcome_hit = (
                _code_query_hits(outcome.code or '', q)
                or q_norm in _normalize_turkish(outcome.text or '')
            )
            sub_hits = []
            for sub in outcome.sub_outcomes.all():
                if _code_query_hits(sub.code or '', q) or q_norm in _normalize_turkish(sub.text or ''):
                    sub_hits.append(sub)
            if not topic_hit and not outcome_hit and not sub_hits:
                continue
            results.append({
                'topic_id': topic.id,
                'topic_code': topic.code or '',
                'topic_name': _topic_display_name(topic.name) or topic.name,
                'outcome_id': outcome.id,
                'outcome_code': outcome.code or '',
                'outcome_text': outcome.text or '',
                'sub_outcome_ids': [s.id for s in sub_hits],
            })
    return results


def _code_is_under(code: str, parent: str) -> bool:
    """21.1 → 21.1.2 evet; 21.1 → 21.10.2 hayır (string prefix değil, segment)."""
    child = _dotted_parts(code)
    root = _dotted_parts(parent)
    return bool(root) and len(child) > len(root) and child[:len(root)] == root


def _heading_owns_code(topic, query_lower: str) -> bool:
    """Konu kodu 21.10 veya çocuk kazanımlar 21.10.* ise bu başlığa aittir."""
    topic_code = (topic.code or '').strip().rstrip('.').lower()
    if topic_code == query_lower:
        return True
    outcomes = topic.outcomes.all()
    return any(
        (o.code or '').strip().rstrip('.').lower() == query_lower or _code_is_under(o.code or '', query_lower)
        for o in outcomes
    )


def _match_heading_as_itself(query_stripped: str, query_lower: str, topics, home_subject=None):
    """Başlık kodunu çocuk kazanıma düşürmeden konu olarak eşleştir."""
    for topic in topics:
        if home_subject and _topic_name_belongs_elsewhere(topic, home_subject):
            continue
        if not _heading_owns_code(topic, query_lower):
            continue
        title = _topic_display_name(topic.name) or query_stripped
        return {
            'outcome_id': None,
            'sub_outcome_id': None,
            'outcome_code': query_stripped,
            'outcome_text': title,
            'topic_name': title,
            'match_score': 100,
            'match_type': 'topic',
        }
    return None


DUMP_TOPIC_NAME = 'Toplu Yükleme'
DUMP_TOPIC_CODE = 'TOPLU'


def topic_is_bulk_dump(topic) -> bool:
    if not topic:
        return False
    return (
        (topic.name or '').strip() == DUMP_TOPIC_NAME
        or (topic.code or '').strip().upper() == DUMP_TOPIC_CODE
    )


def _resolve_topic_for_import(subject, text, program: str = ''):
    """Girilen kodun gerçek konusunu bul; Toplu Yükleme asla dönmez."""
    query = (text or '').strip().rstrip('.')
    if not subject or not query:
        return None
    query_lower = query.lower()
    from ..services.curriculum_band import topic_program_q

    topics = list(subject.topics.filter(topic_program_q(program)).order_by('order'))
    for topic in topics:
        if topic_is_bulk_dump(topic) or _topic_name_belongs_elsewhere(topic, subject):
            continue
        if _heading_owns_code(topic, query_lower):
            return topic
        topic_code = (topic.code or '').strip().rstrip('.').lower()
        parts = _dotted_parts(query_lower)
        if len(parts) >= 2 and topic_code == '.'.join(parts[:2]):
            return topic
    match = _match_single_text(query, subject, program=program)
    if match and match.get('outcome_id'):
        try:
            outcome = Outcome.objects.select_related('topic').get(pk=match['outcome_id'])
        except Outcome.DoesNotExist:
            return None
        if topic_is_bulk_dump(outcome.topic) or _topic_name_belongs_elsewhere(outcome.topic, subject):
            return None
        return outcome.topic
    return None


def outcome_prose(text: str) -> str:
    """Baştaki noktalı kodu atıp yalnız kazanım metnini döner."""
    stripped = (text or '').strip()
    match = re.match(r'^\s*\d+(?:\.\d+)+\.?\s*', stripped)
    return (stripped[match.end():] if match else stripped).strip()


def text_belongs_to_other_subject(text: str, home_subject, allowed_subject_ids=(), program: str = '') -> bool:
    """Yapıştırılan metin başka bir dersin kazanımı mı?

    Kodlar dersler arasında meşru biçimde tekrar ettiği için yalnız metne
    bakılır. Metin ev dersinde de varsa karar verilemez, serbest bırakılır.
    Bu kontrol olmadan yanlış bölüme yapıştırılan satırlar, paylaşılan
    müfredat ağacına o dersin kazanımı olarak yazılıyor ve tüm kurumlarda
    dersler birbirine karışıyordu.
    """
    prose = outcome_prose(text)
    home_id = getattr(home_subject, 'pk', None)
    # Kısa metin ayırt edici değil (ör. "Kümeler"); yalnız kod girilmişse boş.
    if not home_id or len(prose) < 12:
        return False

    from ..services.curriculum_band import topic_program_q

    home_ids = {home_id, *[sid for sid in allowed_subject_ids if sid]}
    outcome_q = topic_program_q(program, 'topic__')
    sub_q = topic_program_q(program, 'outcome__topic__')
    in_home = (
        Outcome.objects.filter(
            outcome_q, topic__subject_id__in=home_ids, text__iexact=prose, is_active=True,
        ).exists()
        or SubOutcome.objects.filter(
            sub_q, outcome__topic__subject_id__in=home_ids, text__iexact=prose, is_active=True,
        ).exists()
    )
    if in_home:
        return False

    return (
        Outcome.objects.exclude(topic__subject_id__in=home_ids)
        .filter(outcome_q, text__iexact=prose, is_active=True).exists()
        or SubOutcome.objects.exclude(outcome__topic__subject_id__in=home_ids)
        .filter(sub_q, text__iexact=prose, is_active=True).exists()
    )


def _program_for_section(section) -> str:
    from ..services.curriculum_band import curriculum_program_for_exam_type

    exam = getattr(section, 'exam', None) if section is not None else None
    return curriculum_program_for_exam_type(getattr(exam, 'exam_type', None))


# Maarif taramasında kalan satır yalnız birebir YKS kaydına düşer.
# Konu başlığı veya kelime benzerliği 2018 kazanımına yapışmaz.
_YKS_CATALOG = Topic.Program.PROGRAM_2018
_YKS_FALLBACK_MIN_SCORE = 95
_YKS_FALLBACK_TYPES = frozenset({'outcome', 'sub_outcome'})


def _stamp_catalog(match: dict | None, catalog: str) -> dict | None:
    if not match:
        return None
    stamped = dict(match)
    stamped['catalog'] = catalog or ''
    return stamped


def _is_yks_identity_match(match) -> bool:
    """YKS yedeği: tam kod veya normalleştirilmiş metin. Bulanık eşleşme değil."""
    if not match or not match.get('outcome_id'):
        return False
    if match.get('match_type') not in _YKS_FALLBACK_TYPES:
        return False
    try:
        score = int(match.get('match_score') or 0)
    except (TypeError, ValueError):
        return False
    return score >= _YKS_FALLBACK_MIN_SCORE


def resolve_subject_match(subject, text: str, program: str = ''):
    """İstenen programda ara. Maarif boşsa birebir YKS (2018) kazanımını döndür.

    Maarif bir konu başlığı veya kazanım döndürdüyse YKS'ye düşülmez.
    YKS sınavı Maarif kataloğuna düşmez.
    """
    primary = _match_single_text(text, subject, program=program)
    if primary and primary.get('outcome_id'):
        return _stamp_catalog(primary, program)
    if primary or program != Topic.Program.MAARIF:
        return _stamp_catalog(primary, program)
    fallback = _match_single_text(text, subject, program=_YKS_CATALOG)
    if _is_yks_identity_match(fallback):
        return _stamp_catalog(fallback, _YKS_CATALOG)
    return None


def _section_subjects(section) -> list:
    from ..services.exam_templates import companion_subjects_for_section

    subjects = []
    home = getattr(section, 'subject', None)
    if home is not None:
        subjects.append(home)
    for extra in companion_subjects_for_section(section):
        if all(extra.id != row.id for row in subjects):
            subjects.append(extra)
    return subjects


def match_text_for_section(section, text: str):
    """Önce bölümün kendi dersi, yoksa kardeş ders.

    11. sınıf Maarif sınavında sıra: Maarif kataloğu, sonra aynı dersin
    YKS (2018) kataloğunda birebir kod veya metin.
    """
    if section is None:
        return None
    program = _program_for_section(section)
    subjects = _section_subjects(section)
    saw_primary = False
    for subject in subjects:
        match = _match_single_text(text, subject, program=program)
        if match and match.get('outcome_id'):
            return _stamp_catalog(match, program)
        if match:
            saw_primary = True
    if saw_primary or program != Topic.Program.MAARIF:
        return None
    for subject in subjects:
        match = _match_single_text(text, subject, program=_YKS_CATALOG)
        if _is_yks_identity_match(match):
            return _stamp_catalog(match, _YKS_CATALOG)
    return None


def section_text_is_foreign(section, text: str) -> bool:
    """Metin bu bölümün dersinde yok, başka derste var.

    Maarif sınavında YKS metni de yabancı sayılır; eksik diye o dersin
    ağacına kopyalanmaz. Ev dersinin kendi YKS kaydı yabancı değildir.
    """
    home = getattr(section, 'subject', None) if section is not None else None
    if home is None:
        return False
    allowed = _section_allowed_subject_ids(section)
    programs = [_program_for_section(section)]
    if programs[0] == Topic.Program.MAARIF and _YKS_CATALOG not in programs:
        programs.append(_YKS_CATALOG)
    return any(
        text_belongs_to_other_subject(text, home, allowed, program=program)
        for program in programs
    )


def _section_allowed_subject_ids(section, cache: dict | None = None) -> set[int]:
    from ..services.exam_templates import companion_subjects_for_section

    home = getattr(section, 'subject', None) if section is not None else None
    allowed = {home.id} if home is not None and home.id else set()
    if section is not None:
        allowed.update(row.id for row in companion_subjects_for_section(section, cache))
    return allowed


def _cached_match_single_text(cache: dict, text: str, subject, program: str = ''):
    key = (getattr(subject, 'pk', None), program, text)
    if key not in cache:
        cache[key] = _match_single_text(text, subject, program=program)
    return cache[key]


def relink_dump_answer_key(answer_key) -> int:
    """Toplu Yükleme'ye düşmüş satırları gerçek müfredata geri bağla."""
    items = answer_key.items.select_related(
        'outcome__topic', 'section', 'section__subject', 'section__exam',
    )
    updated = 0
    for item in items:
        topic = getattr(getattr(item, 'outcome', None), 'topic', None)
        if not topic_is_bulk_dump(topic):
            continue
        text = (item.imported_outcome_text or '').strip()
        if not text and item.outcome_id:
            text = (item.outcome.text or '').strip()
        section = item.section if item.section_id else None
        match = match_text_for_section(section, text) if text and section and section.subject_id else None
        if match and match.get('outcome_id'):
            item.outcome_id = match['outcome_id']
            item.sub_outcome_id = match.get('sub_outcome_id')
        else:
            item.outcome_id = None
            item.sub_outcome_id = None
        if text and not item.imported_outcome_text:
            item.imported_outcome_text = text
        item.save(update_fields=['outcome_id', 'sub_outcome_id', 'imported_outcome_text'])
        updated += 1
    return updated


def detach_polluted_text_binds(answer_key) -> int:
    """FK aynı derste olsa bile metni başka dersten kopyalanmış bağı çöz.

    create_if_missing Türkçe metnini Matematik Outcome'u olarak yazınca
    detach_foreign_outcome_binds göremez (subject_id ev dersiyle aynı).
    Temizlik kopyayı pasifleştirdikten sonra bu fonksiyon bağı koparır.
    """
    items = list(
        answer_key.items.select_related(
            'outcome__topic__subject', 'section__subject', 'section__exam',
        ).exclude(outcome_id=None)
    )
    updated = 0
    allowed_cache: dict = {}
    for item in items:
        outcome = item.outcome
        if not outcome:
            continue
        section = getattr(item, 'section', None)
        home = getattr(section, 'subject', None)
        allowed = _section_allowed_subject_ids(section, allowed_cache)
        from ..services.curriculum_band import topic_program
        bound_program = topic_program(getattr(outcome, 'topic', None))
        stale = (not outcome.is_active) or (
            home is not None and text_belongs_to_other_subject(
                outcome.text, home, allowed, program=bound_program,
            )
        )
        if not stale:
            continue
        if not (item.imported_outcome_text or '').strip():
            item.imported_outcome_text = outcome.text
        item.outcome_id = None
        item.sub_outcome_id = None
        item.save(update_fields=['imported_outcome_text', 'outcome_id', 'sub_outcome_id'])
        updated += 1
    return updated


def heal_answer_key_curriculum(answer_key) -> None:
    """GET sırasında canlı kirliliği temizle: kopya → pasif, yanlış bağ → kopar."""
    from ..services.curriculum_heal import uygula_karisan_kazanim_temizligi
    uygula_karisan_kazanim_temizligi()
    relink_dump_answer_key(answer_key)
    detach_false_heading_binds(answer_key)
    detach_foreign_outcome_binds(answer_key)
    detach_polluted_text_binds(answer_key)
    relink_unbound_answer_key(answer_key)


def detach_foreign_outcome_binds(answer_key) -> int:
    """Bölüm dersinin Subject FK'sı dışındaki kazanım bağını çöz."""
    items = list(
        answer_key.items.select_related(
            'outcome__topic__subject', 'section__subject', 'section__exam',
        ).exclude(outcome_id=None)
    )
    updated = 0
    allowed_cache: dict = {}
    for item in items:
        section = getattr(item, 'section', None)
        home = getattr(section, 'subject', None)
        topic = getattr(getattr(item, 'outcome', None), 'topic', None)
        if not home or not topic:
            continue
        allowed = _section_allowed_subject_ids(section, allowed_cache)
        if topic.subject_id in allowed and topic.subject_id != home.id:
            continue
        leaked = _topic_name_belongs_elsewhere(topic, home)
        if (topic.subject_id and topic.subject_id != home.id) or leaked:
            item.outcome_id = None
            item.sub_outcome_id = None
            item.save(update_fields=['outcome_id', 'sub_outcome_id'])
            updated += 1
    return updated


def detach_false_heading_binds(answer_key) -> int:
    """Başlık koduna (21.1) yanlış bağlanmış çocuk kazanımı (21.10.1) çöz."""
    items = list(
        answer_key.items.select_related('outcome').exclude(outcome_id=None)
    )
    updated = 0
    for item in items:
        text = (item.imported_outcome_text or '').strip().rstrip('.')
        if not _is_heading_code(text):
            continue
        bound = (getattr(item.outcome, 'code', None) or '').strip().rstrip('.')
        if bound.lower() == text.lower():
            continue
        item.outcome_id = None
        item.sub_outcome_id = None
        item.save(update_fields=['outcome_id', 'sub_outcome_id'])
        updated += 1
    return updated


def relink_unbound_answer_key(answer_key) -> int:
    """Boş satırları yalnızca tam kazanım/alt kazanım kodu veya metniyle bağla."""
    items = list(
        answer_key.items.select_related('section', 'section__subject', 'section__exam')
        .filter(outcome_id__isnull=True)
    )
    updated = 0
    for item in items:
        text = (item.imported_outcome_text or '').strip()
        if not text:
            continue
        section = item.section if item.section_id else None
        if not section or not section.subject_id:
            continue
        match = match_text_for_section(section, text)
        if not match or not match.get('outcome_id'):
            continue
        if match.get('match_type') not in ('outcome', 'sub_outcome'):
            continue
        if _is_heading_code(text):
            bound = (match.get('outcome_code') or '').strip().rstrip('.')
            if bound.lower() != text.lower():
                continue
        item.outcome_id = match['outcome_id']
        item.sub_outcome_id = match.get('sub_outcome_id')
        item.save(update_fields=['outcome_id', 'sub_outcome_id'])
        updated += 1
    return updated


def _topic_display_name(name: str) -> str:
    """'SHG21 · SAYILAR' / '9. sınıf · KÜMELER' → asıl konu başlığı."""
    from ..services.curriculum_band import topic_display_name
    return topic_display_name(name)


def _topic_affinity(query_norm: str, query_kw: set, query_stems: set, topic_name: str) -> int:
    """
    Aynı kazanım adı birden fazla konuda durunca (SHG21 vs 9. sınıf)
    konu başlığına yakın olanı öne al.
    """
    display = _topic_display_name(topic_name)
    topic_norm = _normalize_turkish(display)
    if not query_norm or not topic_norm:
        return 0
    if query_norm == topic_norm:
        return 40
    if query_norm in topic_norm or topic_norm in query_norm:
        return 25
    topic_kw = _extract_keywords(display)
    if query_kw and topic_kw:
        common = query_kw & topic_kw
        if common:
            return 10 + int(20 * len(common) / max(len(query_kw), len(topic_kw)))
    topic_stems = _extract_stems(display)
    if query_stems and topic_stems:
        common = query_stems & topic_stems
        if common:
            return 8 + int(15 * len(common) / max(len(query_stems), len(topic_stems)))
    return 0


def _match_exact_codes(topics, subject, codes: list[str]):
    """Verilen kodlardan ilki birebir duran kazanımı döner."""
    rank: dict[str, int] = {}
    for code in codes:
        key = (code or '').strip().rstrip('.').lower()
        if key and key not in rank:
            rank[key] = len(rank)
    if not rank:
        return None
    best = None
    for topic in topics:
        if _topic_name_belongs_elsewhere(topic, subject):
            continue
        for outcome in topic.outcomes.all():
            oc = (outcome.code or '').strip().rstrip('.').lower()
            if oc in rank and (best is None or rank[oc] < best[0]):
                best = (rank[oc], outcome, None)
            for sub in outcome.sub_outcomes.all():
                sc = (sub.code or '').strip().rstrip('.').lower()
                if sc in rank and (best is None or rank[sc] < best[0]):
                    best = (rank[sc], outcome, sub)
    if best is None:
        return None
    _, outcome, sub = best
    topic_name = ''
    try:
        topic_name = _topic_display_name(outcome.topic.name)
    except Exception:
        pass
    return {
        'outcome_id': outcome.id,
        'sub_outcome_id': sub.id if sub is not None else None,
        'outcome_code': (sub.code if sub is not None else outcome.code) or '',
        'outcome_text': (sub.text if sub is not None else outcome.text) or '',
        'topic_name': topic_name,
        'match_score': 100,
        'match_type': 'sub_outcome' if sub is not None else 'outcome',
    }


def _match_single_text(query: str, subject: Subject, program: str = ''):
    """
    Tek bir metin girdisini Subject'in tüm konu/kazanım/alt kazanımlarıyla eşleştir.
    
    Arama sırası:
      1. Outcome / SubOutcome code ile tam eşleşme (en yüksek öncelik)
      2. Alt kazanım text ile eşleşme
      3. Kazanım text ile eşleşme
      4. Konu başlığı ile eşleşme → konunun son kazanımını ata
    
    Birden fazla eşleşme → en yüksek skorlu; isim eşleşmesinde konu yakınlığı
    skora eklenir.     Noktalı kod girilince yalnızca tam eşleşme geçer: 9.4.1.3 → 9.4.1
    düşmez. İki parçalı başlık (21.10) çocuk kazanıma (21.10.2) da
    düşmez; başlığın kendi metni döner.
    
    Returns: dict { outcome_id, sub_outcome_id, outcome_code, outcome_text, topic_name, match_score, match_type }
    """
    query_stripped = query.strip().rstrip('.')
    if not query_stripped:
        return None

    query_lower = query_stripped.lower()
    query_norm = _normalize_turkish(query_stripped)
    query_kw = _extract_keywords(query_stripped)
    query_stems = _extract_stems(query_stripped)
    query_is_code = _is_dotted_code(query_stripped)

    from ..services.curriculum_band import topic_program_q

    topics = list(
        Topic.objects.filter(topic_program_q(program), subject=subject)
        .prefetch_related(
            Prefetch(
                'outcomes',
                queryset=Outcome.objects.filter(is_active=True).order_by('order').prefetch_related(
                    Prefetch(
                        'sub_outcomes',
                        queryset=SubOutcome.objects.filter(is_active=True).order_by('order'),
                    ),
                ),
            ),
        )
        .order_by('order')
    )
    from ..services.maarif_numeric import official_stored_codes, prefix_fits_subject
    official = official_stored_codes(query_stripped)
    if official is not None:
        # MAT.11.3.1 içindeki 11.3.1, 2018 kazanımına yapışmasın.
        prefix = official[0].split('.', 1)[0]
        if not prefix_fits_subject(prefix, getattr(subject, 'code', '') or ''):
            return None
        return _match_exact_codes(topics, subject, official)

    # İki parçalı başlık (21.1) asla 21.10.* çocuğuna veya ilk kazanıma düşmez.
    if query_is_code and _is_heading_code(query_stripped):
        heading = _match_heading_as_itself(
            query_stripped, query_lower, topics, subject,
        )
        if heading:
            return heading

    candidates = []  # [(score, order_key, outcome, match_type, sub_or_none)]
    
    for topic in topics:
        if _topic_name_belongs_elsewhere(topic, subject):
            continue
        topic_norm = _normalize_turkish(topic.name)
        topic_kw = _extract_keywords(topic.name)
        
        outcomes = list(topic.outcomes.all())
        
        # ── 1. Konu başlığı eşleşmesi ──
        # Konu başlığı eşleşirse → o konunun son kazanımını ata
        topic_score = 0
        
        # Tam eşleşme
        if query_norm == topic_norm:
            topic_score = 85
        else:
            # Kelime bazlı eşleşme (tam + kök)
            kw_score = _keyword_score(query_kw, topic_kw)
            if kw_score > 0:
                topic_score = max(topic_score, int(kw_score * 80))
            
            # Kök bazlı ek kontrol — çift yönlü kapsama oranı (F1 benzeri)
            topic_stems = _extract_stems(topic.name)
            common_stems = query_stems & topic_stems
            if common_stems and topic_stems and query_stems:
                # Precision: sorgu köklerinin ne kadarı konu köklerinde var?
                precision = len(common_stems) / len(query_stems)
                # Recall: konu köklerinin ne kadarı sorgu köklerinde var?
                recall = len(common_stems) / len(topic_stems)
                # F1 skoru (harmonic mean)
                if precision + recall > 0:
                    f1 = 2 * precision * recall / (precision + recall)
                    topic_score = max(topic_score, int(f1 * 80))
            
            # Kısmi kelime eşleşme
            partial = _partial_keyword_score(query_kw, topic_kw)
            if partial > 0:
                topic_score = max(topic_score, int(partial * 70))
            
            # İçerme kontrolü (normalize edilmiş)
            if query_norm in topic_norm or topic_norm in query_norm:
                overlap = min(len(query_norm), len(topic_norm)) / max(len(query_norm), len(topic_norm))
                topic_score = max(topic_score, int(overlap * 80))
        
        if topic_score >= 30 and outcomes and not query_is_code:
            # Konu eşleşmesi → konunun SON kazanımını ata
            last_outcome = outcomes[-1]
            candidates.append((
                topic_score,
                (topic.order, last_outcome.order, 0),
                last_outcome,
                'topic',
                None,
            ))
        
        # ── 2. Kazanım eşleşmesi ──
        for outcome in outcomes:
            outcome_code_lower = (outcome.code or '').lower()
            outcome_norm = _normalize_turkish(outcome.text)
            outcome_kw = _extract_keywords(outcome.text)
            
            out_score = 0
            match_type = 'outcome'
            
            # Code tam eşleşme. Noktayı silerek kıyaslama 7.21.1 ile 7.2.1.1'i
            # aynı sayar; noktalı kodda yalnızca birebir kod geçerlidir.
            if outcome_code_lower and query_lower == outcome_code_lower:
                out_score = 100
            elif (
                not query_is_code
                and outcome_code_lower
                and query_lower.replace('.', '') == outcome_code_lower.replace('.', '')
            ):
                out_score = 98
            elif query_is_code:
                out_score = 0
            # Text tam eşleşme (normalize)
            elif query_norm == outcome_norm:
                out_score = 95
            else:
                # Code kısmi eşleşme (yalnızca serbest metin)
                if outcome_code_lower and (
                    outcome_code_lower in query_lower or query_lower in outcome_code_lower
                ):
                    out_score = max(out_score, 75)
                
                # Kelime bazlı eşleşme (tam + kök)
                kw_score = _keyword_score(query_kw, outcome_kw)
                if kw_score > 0:
                    out_score = max(out_score, int(kw_score * 90))
                
                # Kök bazlı kapsama
                outcome_stems = _extract_stems(outcome.text)
                common_stems = query_stems & outcome_stems
                if common_stems and outcome_stems:
                    coverage = len(common_stems) / len(outcome_stems)
                    out_score = max(out_score, int(coverage * 85))
                
                # Kısmi kelime eşleşme
                partial = _partial_keyword_score(query_kw, outcome_kw)
                if partial > 0:
                    out_score = max(out_score, int(partial * 75))
                
                # İçerme kontrolü
                if query_norm in outcome_norm:
                    overlap = len(query_norm) / len(outcome_norm) if outcome_norm else 0
                    out_score = max(out_score, int(overlap * 85))
                elif outcome_norm in query_norm:
                    overlap = len(outcome_norm) / len(query_norm) if query_norm else 0
                    out_score = max(out_score, int(overlap * 80))
            
            if out_score >= 30:
                if not query_is_code:
                    out_score += _topic_affinity(
                        query_norm, query_kw, query_stems, topic.name,
                    )
                candidates.append((
                    out_score,
                    (topic.order, outcome.order, 0),
                    outcome,
                    match_type,
                    None,
                ))
            
            # ── 3. Alt kazanım eşleşmesi ──
            sub_outcomes = list(outcome.sub_outcomes.all())
            for sub in sub_outcomes:
                sub_code_lower = (sub.code or '').lower()
                sub_norm = _normalize_turkish(sub.text)
                sub_kw = _extract_keywords(sub.text)
                
                sub_score = 0
                
                # Code tam eşleşme. Noktalı kodda 7.21.11, 7.21.1.1 sayılmaz.
                if sub_code_lower and query_lower == sub_code_lower:
                    sub_score = 100
                elif (
                    not query_is_code
                    and sub_code_lower
                    and query_lower.replace('.', '') == sub_code_lower.replace('.', '')
                ):
                    sub_score = 98
                elif query_is_code:
                    sub_score = 0
                # Text tam eşleşme
                elif query_norm == sub_norm:
                    sub_score = 95
                else:
                    # Kelime bazlı (tam + kök)
                    kw_score = _keyword_score(query_kw, sub_kw)
                    if kw_score > 0:
                        sub_score = max(sub_score, int(kw_score * 90))
                    
                    # Kök bazlı kapsama
                    sub_stems = _extract_stems(sub.text)
                    common_stems = query_stems & sub_stems
                    if common_stems and sub_stems:
                        coverage = len(common_stems) / len(sub_stems)
                        sub_score = max(sub_score, int(coverage * 85))
                    
                    # Kısmi kelime
                    partial = _partial_keyword_score(query_kw, sub_kw)
                    if partial > 0:
                        sub_score = max(sub_score, int(partial * 75))
                    
                    # İçerme
                    if query_norm in sub_norm:
                        overlap = len(query_norm) / len(sub_norm) if sub_norm else 0
                        sub_score = max(sub_score, int(overlap * 85))
                    elif sub_norm in query_norm:
                        overlap = len(sub_norm) / len(query_norm) if query_norm else 0
                        sub_score = max(sub_score, int(overlap * 80))
                
                if sub_score >= 30:
                    if not query_is_code:
                        sub_score += _topic_affinity(
                            query_norm, query_kw, query_stems, topic.name,
                        )
                    candidates.append((
                        sub_score,
                        (topic.order, outcome.order, sub.order),
                        outcome,
                        'sub_outcome',
                        sub,
                    ))
    
    if not candidates:
        if query_is_code and _is_heading_code(query_stripped):
            return _match_heading_as_itself(
                query_stripped, query_lower, topics, subject,
            )
        return None
    
    # Eşleşme tipi önceliği: sub_outcome > outcome > topic (spesifik > genel)
    _type_priority = {'sub_outcome': 2, 'outcome': 1, 'topic': 0}
    
    # Sıralama: skor (büyük), tip önceliği (büyük), order_key (büyük → en son kazanım)
    candidates.sort(
        key=lambda c: (c[0], _type_priority.get(c[3], 0), c[1]),
        reverse=True,
    )
    best_score, _, best_outcome, match_type, best_sub = candidates[0]
    
    # Konu adını bul
    topic_name = ''
    try:
        topic_name = _topic_display_name(best_outcome.topic.name)
    except Exception:
        pass
    
    return {
        'outcome_id': best_outcome.id,
        'sub_outcome_id': best_sub.id if best_sub is not None else None,
        'outcome_code': (best_sub.code if best_sub is not None else best_outcome.code) or '',
        'outcome_text': (best_sub.text if best_sub is not None else best_outcome.text) or '',
        'topic_name': topic_name,
        'match_score': min(best_score, 100),
        'match_type': match_type,  # 'topic' | 'outcome' | 'sub_outcome'
    }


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


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def catalog_export(request):
    """Tüm (veya seçili) kazanım kataloğunu ID'siz JSON olarak indirir."""
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import (
        catalog_filename,
        export_catalog,
    )

    raw = request.query_params.get('codes') or request.query_params.get('subject_codes') or ''
    codes = [c.strip() for c in raw.split(',') if c.strip()] or None
    payload = export_catalog(subject_codes=codes)
    data = json.dumps(payload, ensure_ascii=False, indent=2)
    response = HttpResponse(data, content_type='application/json; charset=utf-8')
    response['Content-Disposition'] = f'attachment; filename="{catalog_filename()}"'
    return response


_EXCEL_ILLEGAL = re.compile(r'[\000-\010]|[\013-\014]|[\016-\037]')


def _excel_text(value) -> str:
    """Excel hücrelerine yazılamayan kontrol karakterlerini ayıklar."""
    return _EXCEL_ILLEGAL.sub('', '' if value is None else str(value))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def curriculum_excel(request):
    """Seçilen programın kazanım ağacını Excel olarak indirir."""
    from io import BytesIO
    from openpyxl import Workbook

    program = _curriculum_program(request.query_params.get('program')) or Topic.Program.PROGRAM_2018
    label = Topic.Program(program).label
    subject_codes = [
        code.strip()
        for code in (request.query_params.get('subjects') or '').split(',')
        if code.strip()
    ]
    wb = Workbook()
    ws = wb.active
    ws.title = label[:31]
    ws.append([
        'Ders kodu', 'Ders', 'Program', 'Konu kodu', 'Konu',
        'Kazanım kodu', 'Kazanım', 'Alt kod', 'Alt metin',
    ])
    topics = (
        Topic.objects
        .filter(program=program)
        .select_related('subject')
        .prefetch_related('outcomes__sub_outcomes')
        .order_by('subject__order', 'subject__name', 'order', 'id')
    )
    if subject_codes:
        topics = topics.filter(subject__code__in=subject_codes)
    for topic in topics:
        ders_kodu = _excel_text(topic.subject.code)
        ders = _excel_text(topic.subject.display_name or topic.subject.name)
        konu = _excel_text(topic.name)
        outcomes = [o for o in topic.outcomes.all() if o.is_active]
        if not outcomes:
            ws.append([ders_kodu, ders, label, topic.code, konu, '', '', '', ''])
            continue
        for outcome in outcomes:
            kazanım = _excel_text(outcome.text)
            subs = [s for s in outcome.sub_outcomes.all() if s.is_active]
            if not subs:
                ws.append([ders_kodu, ders, label, topic.code, konu, outcome.code, kazanım, '', ''])
                continue
            for sub in subs:
                ws.append([
                    ders_kodu, ders, label, topic.code, konu,
                    outcome.code, kazanım, sub.code, _excel_text(sub.text),
                ])
    buf = BytesIO()
    wb.save(buf)
    filename = 'kazanimlar-maarif-modeli.xlsx' if program == Topic.Program.MAARIF else 'kazanimlar-2018-programi.xlsx'
    response = HttpResponse(
        buf.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def catalog_import(request):
    """Kazanım kataloğu JSON (veya Okulizyon Excel) yükler."""
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import (
        MODE_REPLACE,
        import_catalog,
    )

    mode = (request.data.get('mode') or MODE_REPLACE).strip()
    dry_run = str(request.data.get('dry_run') or request.query_params.get('dry_run') or '') in (
        '1', 'true', 'True',
    )
    upload = request.FILES.get('file') or request.FILES.get('catalog')
    try:
        if upload and _is_xlsx_name(upload.name):
            from ..services.curriculum_excel_import import (
                import_outcomes_workbook,
                outcomes_header_map,
            )
            path = _xlsx_as_temp(upload)
            try:
                from openpyxl import load_workbook
                wb = load_workbook(path, read_only=True, data_only=True)
                try:
                    header = next(wb[wb.sheetnames[0]].iter_rows(values_only=True), None)
                finally:
                    wb.close()
                if outcomes_header_map(header):
                    if dry_run:
                        raise ValueError('Kazanım tablosu önizlemesi yok. Yükleme dosyayı doğrudan yazar.')
                    program = _curriculum_program(
                        request.data.get('program') if hasattr(request.data, 'get') else None
                    ) or _curriculum_program(request.query_params.get('program'))
                    raw_subjects = ''
                    if hasattr(request.data, 'get'):
                        raw_subjects = request.data.get('subjects') or ''
                    raw_subjects = raw_subjects or request.query_params.get('subjects') or ''
                    subject_codes = [code.strip() for code in str(raw_subjects).split(',') if code.strip()]
                    stats = import_outcomes_workbook(
                        path, program=program, subject_codes=subject_codes,
                    )
                    result = {
                        'dry_run': False,
                        'mode': mode,
                        'source': 'outcomes-xlsx',
                        'counts': stats,
                        'imported': stats,
                    }
                else:
                    upload.seek(0)
                    result = _import_okulizyon_upload(upload, mode=mode, dry_run=dry_run)
            finally:
                path.unlink(missing_ok=True)
        else:
            payload = _read_catalog_payload(request, upload)
            result = import_catalog(payload, mode=mode, dry_run=dry_run)
    except ValueError as exc:
        return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception:
        logger.exception('Curriculum catalog import error')
        return Response({'error': 'Dosya işlenemedi. Lütfen şablonu kontrol edip tekrar deneyin.'}, status=status.HTTP_400_BAD_REQUEST)

    imported = result.get('imported') or {}
    counts = result.get('counts') or {}
    if result.get('dry_run'):
        message = (
            f"Önizleme: {counts.get('subjects', 0)} ders, "
            f"{counts.get('topics', 0)} konu, {counts.get('outcomes', 0)} kazanım, "
            f"{counts.get('sub_outcomes', 0)} alt kazanım"
        )
    else:
        message = (
            f"Yüklendi: {imported.get('subjects', counts.get('subjects', 0))} ders, "
            f"{imported.get('topics', 0)} konu, {imported.get('outcomes', 0)} kazanım, "
            f"{imported.get('sub_outcomes', 0)} alt kazanım"
        )
        kept = imported.get('kept_topics') or 0
        if kept:
            message += f' {kept} konu ders kaydına bağlı olduğu için durdu.'
    return Response({**result, 'ok': True, 'message': message})


def _is_xlsx_name(name: str) -> bool:
    return (name or '').lower().endswith(('.xlsx', '.xls'))


def _read_catalog_payload(request, upload) -> dict:
    if upload:
        if _is_xlsx_name(upload.name):
            return {}
        raw = upload.read()
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError as exc:
            raise ValueError('JSON dosyası UTF-8 olmalı.') from exc
        try:
            payload = json.loads(text)
        except json.JSONDecodeError as exc:
            raise ValueError('JSON okunamadı.') from exc
        if not isinstance(payload, dict):
            raise ValueError('Katalog bir JSON nesnesi olmalı.')
        return payload
    if isinstance(request.data, dict) and request.data.get('format'):
        return request.data
    raw = request.data.get('catalog') or request.data.get('payload')
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            return json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError('JSON okunamadı.') from exc
    raise ValueError('Katalog dosyası seçin.')


def _import_okulizyon_upload(upload, *, mode: str, dry_run: bool) -> dict:
    from apps.coaching.olcme_degerlendirme.services.curriculum_catalog import MODE_REPLACE
    from apps.coaching.olcme_degerlendirme.services.okulizyon_import import (
        parse_excel_rows,
        persist_catalog,
    )

    path = getattr(upload, 'temporary_file_path', None)
    if callable(path):
        try:
            rows = parse_excel_rows(path())
        except Exception:
            tmp_path = _xlsx_as_temp(upload)
            try:
                rows = parse_excel_rows(tmp_path)
            finally:
                tmp_path.unlink(missing_ok=True)
    else:
        tmp_path = _xlsx_as_temp(upload)
        try:
            rows = parse_excel_rows(tmp_path)
        finally:
            tmp_path.unlink(missing_ok=True)
    counts = {
        'subjects': len({r.get('ders') for r in rows}),
        'topics': 0,
        'outcomes': 0,
        'sub_outcomes': 0,
        'rows': len(rows),
    }
    if dry_run:
        return {
            'dry_run': True,
            'mode': mode,
            'source': 'xlsx',
            'counts': counts,
        }
    stats = persist_catalog(rows, replace=(mode == MODE_REPLACE))
    return {
        'dry_run': False,
        'mode': mode,
        'source': 'xlsx',
        'counts': {
            'subjects': stats['subjects'],
            'topics': stats['topics'],
            'outcomes': stats['outcomes'],
            'sub_outcomes': stats['sub_outcomes'],
        },
        'imported': {
            'subjects': stats['subjects'],
            'topics': stats['topics'],
            'outcomes': stats['outcomes'],
            'sub_outcomes': stats['sub_outcomes'],
            'replaced_subjects': stats['subjects'] if mode == MODE_REPLACE else 0,
            'merged_topics': 0,
        },
    }


def _xlsx_as_temp(upload):
    import tempfile
    from pathlib import Path

    tmp = tempfile.NamedTemporaryFile(suffix='.xlsx', delete=False)
    upload.seek(0)
    tmp.write(upload.read())
    tmp.close()
    return Path(tmp.name)
