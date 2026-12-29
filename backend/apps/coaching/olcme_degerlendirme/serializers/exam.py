"""
Ölçme & Değerlendirme — Serializers
"""
from django.db import transaction
from rest_framework import serializers
from ..models import Exam, ExamSection, ExamSessionModel, StudentAnswer
from ..services.exam_templates import (
    create_sections_from_payload,
    create_sections_from_template,
    get_default_duration,
    get_template_sections,
    sync_optional_philosophy_section,
)
from ..models.scoring_settings import MANAGED_PUAN_YILLARI
from ..services.curriculum_band import normalize_band, resolved_band
from ..services.exam_roster import serialize_room


def _validate_puan_yili(value):
    if value is None:
        return value
    if value not in MANAGED_PUAN_YILLARI:
        raise serializers.ValidationError('Puan yılı 2024, 2025 veya 2026 olmalıdır.')
    return value


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SECTION
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class ExamSectionSerializer(serializers.ModelSerializer):
    sub_sections = serializers.SerializerMethodField()

    class Meta:
        model = ExamSection
        fields = [
            'id', 'name', 'order',
            'question_start', 'question_end', 'question_count',
            'is_sub_section', 'parent_section', 'subject',
            'sub_sections',
        ]

    def get_sub_sections(self, obj):
        if obj.is_sub_section:
            return []
        children = obj.sub_sections.all().order_by('order')
        return ExamSectionSerializer(children, many=True).data


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SESSION
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class ExamSessionSerializer(serializers.ModelSerializer):
    question_count = serializers.IntegerField(read_only=True)
    section_ids = serializers.PrimaryKeyRelatedField(
        queryset=ExamSection.objects.all(),
        many=True, write_only=True, required=False, source='sections',
    )
    sections_detail = ExamSectionSerializer(
        source='sections', many=True, read_only=True,
    )
    schedule_preference_display = serializers.CharField(
        source='get_schedule_preference_display', read_only=True,
    )

    class Meta:
        model = ExamSessionModel
        fields = [
            'id', 'name', 'order',
            'session_date', 'start_time', 'end_time', 'duration_minutes',
            'schedule_preference', 'schedule_preference_display',
            'description', 'question_count',
            'section_ids', 'sections_detail',
        ]

    def validate(self, attrs):
        start_time = attrs.get('start_time', getattr(self.instance, 'start_time', None))
        end_time = attrs.get('end_time', getattr(self.instance, 'end_time', None))
        if start_time and end_time and end_time <= start_time:
            raise serializers.ValidationError({
                'end_time': 'Bitiş saati başlangıçtan sonra olmalıdır.',
            })
        return attrs


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  LIST (lightweight)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class ExamListSerializer(serializers.ModelSerializer):
    exam_type_display = serializers.CharField(
        source='get_exam_type_display', read_only=True,
    )
    status_display = serializers.CharField(
        source='get_status_display', read_only=True,
    )
    # Liste sorgusu bu değerleri ann_* olarak annotate eder; annotation yoksa
    # (ör. tekil kullanım) model property'sine düşülür.
    section_count = serializers.SerializerMethodField()
    total_questions = serializers.SerializerMethodField()
    session_count = serializers.SerializerMethodField()
    sinif_display = serializers.CharField(read_only=True)
    audience_display = serializers.SerializerMethodField()
    audience_packages = serializers.SerializerMethodField()

    # TYT-AYT bağlantı bilgileri
    linked_tyt_exam = serializers.PrimaryKeyRelatedField(read_only=True)
    linked_tyt_exam_name = serializers.SerializerMethodField()
    linked_ayt_exam = serializers.SerializerMethodField()
    linked_ayt_exam_name = serializers.SerializerMethodField()
    answer_count = serializers.SerializerMethodField()
    matched_count = serializers.SerializerMethodField()
    unmatched_count = serializers.SerializerMethodField()

    # Tenant display
    kurum_adi = serializers.CharField(source='kurum.ad', read_only=True, default='')
    sube_adi = serializers.CharField(source='sube.ad', read_only=True, default='')
    egitim_yili_str = serializers.CharField(
        source='egitim_yili.yil_str', read_only=True, default='',
    )

    class Meta:
        model = Exam
        fields = [
            'id', 'name', 'exam_type', 'exam_type_display',
            'status', 'status_display',
            'exam_date', 'duration_minutes',
            'is_active', 'is_locked', 'is_template',
            'section_count', 'total_questions', 'session_count',
            'sinif_display', 'audience_display', 'audience_packages',
            'linked_tyt_exam', 'linked_tyt_exam_name',
            'linked_ayt_exam', 'linked_ayt_exam_name',
            'answer_count', 'matched_count', 'unmatched_count',
            'kurum_adi', 'sube_adi', 'egitim_yili_str',
            'created_at',
        ]

    @staticmethod
    def _counted(obj, annotation, fallback):
        value = getattr(obj, annotation, None)
        if value is not None:
            return value
        return fallback()

    def get_section_count(self, obj):
        return self._counted(obj, 'ann_section_count', lambda: obj.section_count)

    def get_total_questions(self, obj):
        return self._counted(obj, 'ann_total_questions', lambda: obj.total_questions)

    def get_session_count(self, obj):
        return self._counted(obj, 'ann_session_count', lambda: obj.session_count)

    def _audience(self, obj):
        cached = getattr(obj, '_cached_audience_summary', None)
        if cached is None:
            cached = obj.audience_summary
            obj._cached_audience_summary = cached
        return cached

    def get_audience_display(self, obj):
        return self._audience(obj)['label']

    def get_audience_packages(self, obj):
        return self._audience(obj)['packages']

    def get_linked_tyt_exam_name(self, obj):
        return obj.linked_tyt_exam.name if obj.linked_tyt_exam else None

    def get_linked_ayt_exam(self, obj):
        ayt = getattr(obj, 'linked_ayt_exam', None)
        return ayt.id if ayt else None

    def get_linked_ayt_exam_name(self, obj):
        # Ters yön: Bu TYT sınavına bağlı AYT sınavı var mı?
        ayt = getattr(obj, 'linked_ayt_exam', None)
        return ayt.name if ayt else None

    def _answer_totals(self, obj):
        total = getattr(obj, 'ann_answer_count', None)
        matched = getattr(obj, 'ann_matched_count', None)
        if total is None or matched is None:
            from ..models import StudentAnswer
            answers = StudentAnswer.objects.filter(session__exam=obj)
            total = answers.count()
            matched = answers.filter(student__isnull=False).count()
        return total, matched

    def get_answer_count(self, obj):
        return self._answer_totals(obj)[0]

    def get_matched_count(self, obj):
        return self._answer_totals(obj)[1]

    def get_unmatched_count(self, obj):
        total, matched = self._answer_totals(obj)
        return total - matched

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not data.get('exam_date'):
            extra = getattr(instance, 'ann_list_date', None)
            if extra:
                data['exam_date'] = extra.isoformat() if hasattr(extra, 'isoformat') else str(extra)
        return data


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  DETAIL
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class ExamDetailSerializer(serializers.ModelSerializer):
    exam_type_display = serializers.CharField(
        source='get_exam_type_display', read_only=True,
    )
    status_display = serializers.CharField(
        source='get_status_display', read_only=True,
    )
    booklet_type_display = serializers.CharField(
        source='get_booklet_type_display', read_only=True,
    )
    section_count = serializers.IntegerField(read_only=True)
    total_questions = serializers.IntegerField(read_only=True)
    session_count = serializers.IntegerField(read_only=True)
    sinif_display = serializers.CharField(read_only=True)

    sections = ExamSectionSerializer(many=True, read_only=True)
    exam_sessions = ExamSessionSerializer(many=True, read_only=True)

    linked_tyt_exam_name = serializers.SerializerMethodField()

    # Tenant display
    kurum_adi = serializers.CharField(source='kurum.ad', read_only=True, default='')
    sube_adi = serializers.CharField(source='sube.ad', read_only=True, default='')
    egitim_yili_str = serializers.CharField(
        source='egitim_yili.yil_str', read_only=True, default='',
    )

    # M2M ids
    sinif_ids = serializers.PrimaryKeyRelatedField(
        source='siniflar', many=True, read_only=True,
    )

    class Meta:
        model = Exam
        fields = [
            'id', 'name', 'exam_type', 'exam_type_display',
            'curriculum_band',
            'status', 'status_display', 'description',
            'is_active', 'is_locked', 'is_template',
            'kurum', 'sube', 'egitim_yili',
            'kurum_adi', 'sube_adi', 'egitim_yili_str',
            'sinif_ids', 'sinif_display',
            'deneme_hizmeti', 'deneme_paketi',
            'exam_date', 'duration_minutes',
            'result_publish_date', 'answer_key_publish_date',
            'wrong_answer_count', 'per_section_penalty', 'score_coefficients',
            'puan_yili', 'include_optional_philosophy',
            'booklet_type', 'booklet_type_display', 'booklet_auto_detect',
            'linked_tyt_exam', 'linked_tyt_exam_name',
            'section_count', 'total_questions', 'session_count',
            'answer_count', 'matched_count', 'unmatched_count',
            'answer_key_item_count', 'answer_key_outcome_count',
            'sections', 'exam_sessions',
            'participant_count', 'sinif_seviyesi_ids', 'deneme_paketi_ids',
            'rooms',
            'created_at', 'updated_at',
        ]

    participant_count = serializers.SerializerMethodField()
    answer_count = serializers.SerializerMethodField()
    matched_count = serializers.SerializerMethodField()
    unmatched_count = serializers.SerializerMethodField()
    answer_key_item_count = serializers.SerializerMethodField()
    answer_key_outcome_count = serializers.SerializerMethodField()
    sinif_seviyesi_ids = serializers.SerializerMethodField()
    deneme_paketi_ids = serializers.SerializerMethodField()
    rooms = serializers.SerializerMethodField()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data['curriculum_band'] = resolved_band(instance)
        return data

    def get_linked_tyt_exam_name(self, obj):
        return obj.linked_tyt_exam.name if obj.linked_tyt_exam else None

    def _primary_key_counts(self, obj):
        cached = getattr(obj, '_cached_pk_counts', None)
        if cached is not None:
            return cached
        from ..models import AnswerKey
        pk = AnswerKey.primary_for(obj)
        if not pk:
            cached = (0, 0)
        else:
            qs = pk.items.all()
            cached = (qs.count(), qs.filter(outcome_id__isnull=False).count())
        obj._cached_pk_counts = cached
        return cached

    def get_answer_key_item_count(self, obj):
        return self._primary_key_counts(obj)[0]

    def get_answer_key_outcome_count(self, obj):
        return self._primary_key_counts(obj)[1]

    def get_participant_count(self, obj):
        return obj.participants.count()

    def _answer_totals(self, obj):
        total = getattr(obj, 'ann_answer_count', None)
        matched = getattr(obj, 'ann_matched_count', None)
        if total is None or matched is None:
            from ..models import StudentAnswer
            answers = StudentAnswer.objects.filter(session__exam=obj)
            total = answers.count()
            matched = answers.filter(student__isnull=False).count()
        return total, matched

    def get_answer_count(self, obj):
        return self._answer_totals(obj)[0]

    def get_matched_count(self, obj):
        return self._answer_totals(obj)[1]

    def get_unmatched_count(self, obj):
        total, matched = self._answer_totals(obj)
        return total - matched

    def get_sinif_seviyesi_ids(self, obj):
        return list(dict.fromkeys(
            a.sinif_seviyesi_id for a in obj.audiences.all() if a.sinif_seviyesi_id
        ))

    def get_deneme_paketi_ids(self, obj):
        return list(dict.fromkeys(
            a.deneme_paketi_id for a in obj.audiences.all() if a.deneme_paketi_id
        ))

    def get_rooms(self, obj):
        return [serialize_room(r) for r in obj.rooms.order_by('order', 'id')]


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  CREATE
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _tenant_sinif_ids(exam, sinif_ids):
    """Yalnız sınavın kurum/şubesindeki sınıflar bağlanabilir."""
    from apps.sinif.domain.models import Sinif

    return list(
        Sinif.objects
        .filter(pk__in=sinif_ids or [], kurum_id=exam.kurum_id, sube_id=exam.sube_id)
        .values_list('id', flat=True)
    )


def _validate_publish_order(attrs, instance=None):
    """Cevap anahtarı yayını sonuç yayınından önce olamaz."""
    def _value(field):
        if field in attrs:
            return attrs[field]
        return getattr(instance, field, None) if instance else None

    result_at = _value('result_publish_date')
    key_at = _value('answer_key_publish_date')
    if result_at and key_at and key_at < result_at:
        raise serializers.ValidationError({
            'answer_key_publish_date':
                'Cevap anahtarı yayın tarihi, sonuç yayın tarihinden önce olamaz.',
        })


class ExamSectionWriteSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=100)
    question_start = serializers.IntegerField(required=False, min_value=1)
    question_end = serializers.IntegerField(required=False, min_value=1)
    question_count = serializers.IntegerField(required=False, min_value=1)
    order = serializers.IntegerField(required=False, min_value=0)
    subject = serializers.IntegerField(required=False, allow_null=True)
    sub_sections = serializers.ListField(
        child=serializers.DictField(), required=False, default=list,
    )


class ExamCreateSerializer(serializers.ModelSerializer):
    apply_template = serializers.BooleanField(write_only=True, default=True)
    sinif_ids = serializers.ListField(
        child=serializers.IntegerField(), write_only=True, required=False,
    )
    sections = ExamSectionWriteSerializer(many=True, write_only=True, required=False)

    class Meta:
        model = Exam
        fields = [
            'name', 'exam_type', 'description',
            'exam_date', 'duration_minutes',
            'result_publish_date', 'answer_key_publish_date',
            'sinif_ids',
            'deneme_hizmeti', 'deneme_paketi',
            'wrong_answer_count', 'per_section_penalty',
            'puan_yili', 'include_optional_philosophy',
            'booklet_type', 'booklet_auto_detect',
            'apply_template',
            'curriculum_band',
            'sections',
        ]
        extra_kwargs = {
            'puan_yili': {'required': False, 'allow_null': True},
            'curriculum_band': {'required': False, 'allow_blank': True},
        }

    def validate_puan_yili(self, value):
        return _validate_puan_yili(value)

    def validate(self, attrs):
        attrs['curriculum_band'] = normalize_band(
            attrs.get('curriculum_band'), attrs.get('exam_type'),
        )
        apply_template = attrs.get('apply_template', True)
        sections = attrs.get('sections') or []
        exam_type = attrs.get('exam_type')
        has_template = bool(get_template_sections(
            exam_type, attrs.get('include_optional_philosophy', False),
        )) if exam_type else False
        if not sections and not (apply_template and has_template):
            raise serializers.ValidationError({
                'sections': 'En az bir ders/bölüm girilmelidir.',
            })
        _validate_publish_order(attrs)
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        apply_template = validated_data.pop('apply_template', True)
        sinif_ids = validated_data.pop('sinif_ids', [])
        sections_payload = validated_data.pop('sections', None)

        request = self.context.get('request')
        if request:
            from ..interfaces.sube_context import mandatory_olcme_context

            ctx, err = mandatory_olcme_context(request)
            if err:
                raise serializers.ValidationError({'sube': err.data.get('error', 'Şube bağlamı zorunludur.')})

            from shared.context import get_secili_egitim_yili_id

            validated_data['kurum_id'] = ctx['kurum_id']
            validated_data['sube_id'] = ctx['sube_id']
            ey_id = get_secili_egitim_yili_id(request)
            if not ey_id:
                raise serializers.ValidationError({
                    'egitim_yili': 'Eğitim yılı seçimi zorunludur.',
                })
            validated_data['egitim_yili_id'] = ey_id

        # Duration otomatik
        if not validated_data.get('duration_minutes'):
            validated_data['duration_minutes'] = get_default_duration(
                validated_data['exam_type'],
            )

        # 7 ve 8. sınıf LGS: alan gönderilmezse 3 yanlış 1 doğruyu götürür.
        # YKS modeli 4'te kalır. Form açıkça başka değer yollarsa o korunur.
        from ..services.curriculum_band import LGS_EXAM_TYPES
        if (
            validated_data.get('exam_type') in LGS_EXAM_TYPES
            and 'wrong_answer_count' not in self.initial_data
        ):
            validated_data['wrong_answer_count'] = 3

        exam = Exam.objects.create(**validated_data)

        # Sınıf ataması
        if sinif_ids:
            sinif_ids = _tenant_sinif_ids(exam, sinif_ids)
            exam.siniflar.set(sinif_ids)

        if sections_payload:
            create_sections_from_payload(exam, sections_payload)
        elif apply_template:
            create_sections_from_template(exam)

        extra = {}
        request = self.context.get('request')
        if request is not None:
            extra = request.data if hasattr(request, 'data') else {}
        roster_keys = (
            'audience', 'sinif_seviyesi_ids', 'deneme_paketi_ids',
            'rooms', 'manual_student_ids', 'removed_auto_ids', 'seating_mode',
            'seat_assignments', 'sessions',
        )
        if any(k in extra for k in roster_keys) or sinif_ids:
            from ..views.roster_views import apply_roster_payload
            payload = {k: extra.get(k) for k in roster_keys if k in extra}
            payload['sinif_ids'] = sinif_ids
            result = apply_roster_payload(exam, payload)
            if not result.get('ok'):
                raise serializers.ValidationError({'roster': result.get('error')})

        return exam


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  UPDATE
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

_AYT_EXAM_TYPES = frozenset({'YKS_AYT', 'AYT_11'})


class ExamUpdateSerializer(serializers.ModelSerializer):
    sinif_ids = serializers.ListField(
        child=serializers.IntegerField(), write_only=True, required=False,
    )
    sinif_seviyesi_ids = serializers.ListField(
        child=serializers.IntegerField(), write_only=True, required=False,
    )
    deneme_paketi_ids = serializers.ListField(
        child=serializers.IntegerField(), write_only=True, required=False,
    )

    class Meta:
        model = Exam
        fields = [
            'name', 'exam_type', 'description', 'status',
            'exam_date', 'duration_minutes',
            'result_publish_date', 'answer_key_publish_date',
            'wrong_answer_count', 'per_section_penalty', 'score_coefficients',
            'puan_yili', 'include_optional_philosophy',
            'booklet_type', 'booklet_auto_detect',
            'linked_tyt_exam', 'is_active', 'is_template',
            'sinif_ids',
            'sinif_seviyesi_ids', 'deneme_paketi_ids',
            'deneme_hizmeti', 'deneme_paketi',
            'curriculum_band',
        ]
        extra_kwargs = {
            'puan_yili': {'required': False, 'allow_null': True},
            'curriculum_band': {'required': False, 'allow_blank': True},
        }

    def validate_puan_yili(self, value):
        return _validate_puan_yili(value)

    def validate(self, attrs):
        if self.instance and self.instance.is_locked:
            locked_fields = {
                'wrong_answer_count', 'per_section_penalty',
                'score_coefficients', 'exam_type',
                'include_optional_philosophy', 'status',
            }
            for f in locked_fields:
                if f in attrs and attrs[f] != getattr(self.instance, f):
                    raise serializers.ValidationError(
                        {f: 'Sınav kilitli — bu alan değiştirilemez.'},
                    )
        exam_type = attrs.get('exam_type') or (self.instance.exam_type if self.instance else None)
        if 'curriculum_band' in attrs or (
            self.instance and exam_type != self.instance.exam_type
        ):
            attrs['curriculum_band'] = normalize_band(attrs.get('curriculum_band'), exam_type)
        if (
            self.instance
            and exam_type != self.instance.exam_type
            and StudentAnswer.objects.filter(session__exam=self.instance).exists()
        ):
            raise serializers.ValidationError({
                'exam_type': 'Sonuç yüklenmiş sınavın türü değiştirilemez.',
            })
        _validate_publish_order(attrs, self.instance)
        return attrs

    def _apply_exam_type_change(self, exam):
        """Tür değişince müfredat bandını hizala; şablonlu türde bölümleri yeniden kur."""
        if exam.exam_type not in _AYT_EXAM_TYPES and exam.linked_tyt_exam_id:
            exam.linked_tyt_exam = None
        if exam.exam_type != 'YKS_TYT':
            Exam.objects.filter(linked_tyt_exam=exam).update(linked_tyt_exam=None)

        has_template = bool(get_template_sections(
            exam.exam_type, exam.include_optional_philosophy,
        ))
        update_fields = ['curriculum_band', 'linked_tyt_exam']
        if has_template:
            exam.answer_keys.all().delete()
            exam.sections.all().delete()
            create_sections_from_template(exam)
            if exam.status == Exam.Status.ANSWER_KEY_READY:
                exam.status = Exam.Status.DRAFT
                update_fields.append('status')
        exam.save(update_fields=update_fields)
        return has_template

    @transaction.atomic
    def update(self, instance, validated_data):
        sinif_ids = validated_data.pop('sinif_ids', None)
        validated_data.pop('sinif_seviyesi_ids', None)
        validated_data.pop('deneme_paketi_ids', None)
        philosophy_changed = 'include_optional_philosophy' in validated_data
        previous_type = instance.exam_type
        instance = super().update(instance, validated_data)
        if sinif_ids is not None:
            sinif_ids = _tenant_sinif_ids(instance, sinif_ids)
            instance.siniflar.set(sinif_ids)
        rebuilt = False
        if instance.exam_type != previous_type:
            rebuilt = self._apply_exam_type_change(instance)
        if philosophy_changed and not rebuilt:
            sync_optional_philosophy_section(instance)
        request = self.context.get('request')
        extra = request.data if request is not None and hasattr(request, 'data') else {}
        roster_keys = (
            'audience', 'sinif_seviyesi_ids', 'deneme_paketi_ids',
            'rooms', 'manual_student_ids', 'removed_auto_ids', 'seating_mode',
            'seat_assignments', 'refresh_roster',
        )
        if any(k in extra for k in roster_keys):
            from ..views.roster_views import apply_roster_payload
            payload = {k: extra.get(k) for k in roster_keys if k in extra}
            if sinif_ids is not None:
                payload['sinif_ids'] = sinif_ids
            result = apply_roster_payload(instance, payload)
            if not result.get('ok'):
                raise serializers.ValidationError({'roster': result.get('error')})
        elif not instance.participants.exists() and (
            instance.siniflar.exists() or instance.audiences.exists()
        ):
            # Kopyada liste kurulmadan kaydedilmiş sınav: kitle duruyorsa katılımcıları üret.
            from ..views.exam_views import ExamViewSet
            ExamViewSet._fill_session_roster(instance)
        return instance
