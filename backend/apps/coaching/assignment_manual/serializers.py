"""
Manuel Ödev Atama - Serializers
"""
from copy import deepcopy

from django.utils import timezone
from rest_framework import serializers
from .models import (
    ManualAssignment,
    AssignmentLesson,
    AssignmentTask,
    AssignmentPackage,
    AssignmentPackageItem,
)
from .title_utils import strip_completion_title_suffix


class AssignmentTaskSerializer(serializers.ModelSerializer):
    """Görev Serializer"""
    task_type_display = serializers.CharField(source='get_task_type_display', read_only=True)
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    completion_status_display = serializers.CharField(source='get_completion_status_display', read_only=True)
    content_id = serializers.IntegerField(read_only=True, allow_null=True)
    content_topic_name = serializers.SerializerMethodField()
    content_topic_id = serializers.SerializerMethodField()
    content_unit_name = serializers.SerializerMethodField()
    content_unit_id = serializers.SerializerMethodField()
    content_sira = serializers.SerializerMethodField()
    remaining_question_count = serializers.SerializerMethodField()
    student_prepared = serializers.SerializerMethodField()

    class Meta:
        model = AssignmentTask
        fields = [
            'id', 'lesson_block', 'content', 'content_id',
            'content_topic_name', 'content_topic_id',
            'content_unit_name', 'content_unit_id', 'content_sira',
            'quota_kind',
            'task_type', 'task_type_display',
            'title', 'description', 'is_required',
            'question_count', 'page_count', 'remaining_question_count',
            'estimated_duration_minutes', 'order', 'status', 'status_display',
            'completion_status', 'completion_status_display',
            'task_completion_percent', 'completed_question_count', 'completed_page_count',
            'coach_evaluation_note', 'evaluated_at',
            'actual_duration_minutes', 'completed_at', 'student_feedback', 'student_prepared',
            'is_completion_task', 'previous_task_completion_percent', 'previous_assignment_title',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['created_at', 'updated_at', 'completed_question_count', 'completed_page_count']

    def get_content_topic_name(self, obj):
        """İçerik kaynağının konu adını döndür (ResourceContent.topic.ad)"""
        if obj.content and getattr(obj.content, 'topic', None):
            return obj.content.topic.ad
        return None

    def get_content_topic_id(self, obj):
        if obj.content and getattr(obj.content, 'topic_id', None):
            return obj.content.topic_id
        return None

    def get_content_unit_name(self, obj):
        topic = getattr(obj.content, 'topic', None) if obj.content else None
        unit = getattr(topic, 'unit', None) if topic else None
        return unit.ad if unit else None

    def get_content_unit_id(self, obj):
        topic = getattr(obj.content, 'topic', None) if obj.content else None
        if topic and getattr(topic, 'unit_id', None):
            return topic.unit_id
        return None

    def get_content_sira(self, obj):
        if obj.content is not None and getattr(obj.content, 'sira', None) is not None:
            return obj.content.sira
        return None

    def get_remaining_question_count(self, obj):
        if obj.question_count is None:
            return None
        if obj.completion_status == AssignmentTask.CompletionStatus.PENDING:
            return obj.question_count
        completed = obj.completed_question_count or 0
        return max(0, obj.question_count - completed)

    def get_student_prepared(self, obj):
        prepared_ids = self.context.get('_student_prepared_task_ids')
        if not prepared_ids:
            return False
        return obj.id in prepared_ids

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # İçerik FK varsa test adı kitaptaki canlı adı takip eder
        content = getattr(instance, 'content', None)
        live_ad = getattr(content, 'ad', None) if content is not None else None
        if live_ad:
            data['title'] = live_ad
        return data


def _effective_lesson_from_block(obj):
    """Kitabın gerçek dersi öncelikli — denormalize lesson FK bayat kalabilir."""
    book = getattr(obj, 'resource_book', None)
    if book is not None and getattr(book, 'ders_id', None):
        return book.ders_id, getattr(book.ders, 'ad', None) or ''
    if obj.lesson_id:
        return obj.lesson_id, getattr(obj.lesson, 'ad', None) or ''
    return None, obj.topic_name or ''


class AssignmentLessonSerializer(serializers.ModelSerializer):
    """Ders Bloğu Serializer"""
    tasks = AssignmentTaskSerializer(many=True, read_only=True)
    content_mode_display = serializers.CharField(source='get_content_mode_display', read_only=True)
    k3_mode_display = serializers.SerializerMethodField()
    lesson_name = serializers.SerializerMethodField()
    resource_book_name = serializers.CharField(source='resource_book.ad', read_only=True, allow_null=True)
    
    class Meta:
        model = AssignmentLesson
        fields = [
            'id', 'assignment', 'lesson', 'lesson_name', 'order',
            'resource_book', 'resource_book_name',
            'content_mode', 'content_mode_display',
            'k3_mode', 'k3_mode_display', 'k3_target_minutes',
            'topic_name', 'page_start', 'page_end', 'test_number',
            'notes', 'tasks', 'created_at', 'updated_at'
        ]
        read_only_fields = ['created_at', 'updated_at']

    def get_k3_mode_display(self, obj):
        # Boş/NULL değer get_*_display() ile None dönebilir; CharField bunu 500 yapar.
        return obj.get_k3_mode_display() or ''

    def get_lesson_name(self, obj):
        _lesson_id, name = _effective_lesson_from_block(obj)
        return name or None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        lesson_id, lesson_name = _effective_lesson_from_block(instance)
        data['lesson'] = lesson_id
        data['lesson_name'] = lesson_name or None
        return data


class ManualAssignmentListSerializer(serializers.ModelSerializer):
    """Ödev Liste Serializer (hafif)"""
    coach_name = serializers.SerializerMethodField()
    student_name = serializers.SerializerMethodField()
    student_photo_url = serializers.SerializerMethodField()
    student_classroom_label = serializers.SerializerMethodField()
    student_prepared_count = serializers.SerializerMethodField()
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    risk_status_display = serializers.CharField(source='get_risk_status_display', read_only=True)
    priority_display = serializers.CharField(source='get_priority_display', read_only=True)
    lesson_count = serializers.SerializerMethodField()
    task_count = serializers.SerializerMethodField()
    pending_task_count = serializers.SerializerMethodField()
    evaluated_task_count = serializers.SerializerMethodField()
    non_submission_reason_display = serializers.SerializerMethodField()
    is_overdue = serializers.SerializerMethodField()
    is_due_today = serializers.SerializerMethodField()
    is_control_locked = serializers.SerializerMethodField()
    can_override_control_lock = serializers.SerializerMethodField()
    can_open_for_coach = serializers.SerializerMethodField()
    can_set_control_date = serializers.SerializerMethodField()
    can_request_unlock = serializers.SerializerMethodField()
    unlock_requested_by_name = serializers.SerializerMethodField()
    
    class Meta:
        model = ManualAssignment
        fields = [
            'id', 'coach', 'coach_name', 'student', 'student_name',
            'student_photo_url', 'student_classroom_label', 'student_prepared_count',
            'title', 'description', 'status', 'status_display',
            'risk_status', 'risk_status_display', 'priority', 'priority_display',
            'assigned_date', 'due_date', 'completion_percent',
            'lesson_count', 'task_count', 'pending_task_count', 'evaluated_task_count',
            'postpone_count', 'non_submission_reason', 'non_submission_reason_display',
            'is_overdue', 'is_due_today', 'is_control_locked',
            'can_override_control_lock', 'control_opened_for_coach',
            'can_open_for_coach', 'can_set_control_date',
            'unlock_requested_at', 'unlock_request_reason',
            'unlock_requested_by_name', 'can_request_unlock',
            'created_at'
        ]
    
    def get_coach_name(self, obj):
        return obj.coach.get_full_name() if obj.coach else None
    
    def get_student_name(self, obj):
        return f"{obj.student.ad} {obj.student.soyad}" if obj.student else None

    def get_student_photo_url(self, obj):
        foto = getattr(obj.student, 'profil_foto', None) if obj.student else None
        if not foto:
            return None
        try:
            return foto.url
        except Exception:
            return None

    def get_student_classroom_label(self, obj):
        classroom_map = self.context.get('student_classroom_map')
        if isinstance(classroom_map, dict) and obj.student_id in classroom_map:
            return classroom_map[obj.student_id]
        return None

    def get_student_prepared_count(self, obj):
        prepared_map = self.context.get('student_prepared_map')
        if isinstance(prepared_map, dict):
            return int(prepared_map.get(obj.id, 0))
        return 0
    
    def get_lesson_count(self, obj):
        annotated = getattr(obj, '_lesson_count', None)
        if annotated is not None:
            return int(annotated)
        return len(obj.lessons.all())

    def get_task_count(self, obj):
        annotated = getattr(obj, '_task_count', None)
        if annotated is not None:
            return int(annotated)
        return sum(len(lesson.tasks.all()) for lesson in obj.lessons.all())

    def get_pending_task_count(self, obj):
        annotated = getattr(obj, '_pending_task_count', None)
        if annotated is not None:
            return int(annotated)
        return sum(
            1
            for lesson in obj.lessons.all()
            for task in lesson.tasks.all()
            if task.completion_status == AssignmentTask.CompletionStatus.PENDING
        )

    def get_evaluated_task_count(self, obj):
        annotated = getattr(obj, '_evaluated_task_count', None)
        if annotated is not None:
            return int(annotated)
        return sum(
            1
            for lesson in obj.lessons.all()
            for task in lesson.tasks.all()
            if task.completion_status != AssignmentTask.CompletionStatus.PENDING
        )

    def get_non_submission_reason_display(self, obj):
        if not obj.non_submission_reason:
            return None
        return obj.get_non_submission_reason_display()

    def _due_local_date(self, obj):
        if not obj.due_date:
            return None
        if timezone.is_aware(obj.due_date):
            return timezone.localtime(obj.due_date).date()
        return obj.due_date.date()

    def get_is_overdue(self, obj):
        # Kontrol gününün kendisi gecikme değildir (status OVERDUE olsa bile).
        if obj.status in (ManualAssignment.Status.COMPLETED, ManualAssignment.Status.CANCELLED):
            return False
        due = self._due_local_date(obj)
        if not due:
            return False
        return due < timezone.localdate()

    def get_is_due_today(self, obj):
        if obj.status in (
            ManualAssignment.Status.COMPLETED,
            ManualAssignment.Status.CANCELLED,
            ManualAssignment.Status.DRAFT,
        ):
            return False
        due = self._due_local_date(obj)
        if not due:
            return False
        return due == timezone.localdate()

    def _lock_grace_days(self, obj):
        cache = self.context.get('_lock_grace_days_map')
        if not isinstance(cache, dict):
            cache = getattr(self, '_local_lock_grace_days_map', None)
            if cache is None:
                cache = {}
                self._local_lock_grace_days_map = cache
        student = getattr(obj, 'student', None)
        kurum_id = getattr(student, 'kurum_id', None) if student is not None else None
        if kurum_id in cache:
            return cache[kurum_id]
        from .lock_utils import get_control_lock_grace_days
        val = get_control_lock_grace_days(kurum_id)
        cache[kurum_id] = val
        return val

    def get_is_control_locked(self, obj):
        from .lock_utils import is_assignment_control_locked
        return is_assignment_control_locked(
            obj, use_prefetch=True, grace_days=self._lock_grace_days(obj),
        )

    def get_can_override_control_lock(self, obj):
        from .lock_utils import can_override_assignment_control_lock
        request = self.context.get('request')
        return can_override_assignment_control_lock(getattr(request, 'user', None))

    def get_can_open_for_coach(self, obj):
        from .lock_utils import can_open_assignment_for_coach
        request = self.context.get('request')
        return can_open_assignment_for_coach(
            obj, getattr(request, 'user', None), grace_days=self._lock_grace_days(obj),
        )

    def get_can_set_control_date(self, obj):
        from .lock_utils import can_set_new_control_date
        request = self.context.get('request')
        return can_set_new_control_date(
            obj, getattr(request, 'user', None), grace_days=self._lock_grace_days(obj),
        )

    def get_can_request_unlock(self, obj):
        from .lock_utils import can_request_assignment_unlock
        request = self.context.get('request')
        return can_request_assignment_unlock(
            obj, getattr(request, 'user', None), grace_days=self._lock_grace_days(obj),
        )

    def get_unlock_requested_by_name(self, obj):
        requester = getattr(obj, 'unlock_requested_by', None)
        if not requester:
            return None
        return requester.get_full_name() or requester.username

    def to_representation(self, instance):
        # Project only for serialization; never persist the read-time status.
        from copy import copy
        instance = copy(instance)
        instance.status = getattr(instance, 'effective_status', instance.status)
        data = super().to_representation(instance)
        data['title'] = strip_completion_title_suffix(data.get('title'))
        return data


class ManualAssignmentDeletedSerializer(serializers.ModelSerializer):
    """Silinmiş ödev arşiv kaydı (admin)."""
    student_name = serializers.SerializerMethodField()
    coach_name = serializers.SerializerMethodField()
    deleted_by_name = serializers.SerializerMethodField()

    class Meta:
        model = ManualAssignment
        fields = [
            'id', 'student', 'student_name', 'title',
            'coach', 'coach_name',
            'deleted_by', 'deleted_by_name', 'deleted_at', 'deletion_reason',
        ]

    def get_student_name(self, obj):
        return f"{obj.student.ad} {obj.student.soyad}" if obj.student else None

    def get_coach_name(self, obj):
        return obj.coach.get_full_name() if obj.coach else None

    def get_deleted_by_name(self, obj):
        if not obj.deleted_by:
            return None
        return obj.deleted_by.get_full_name() or obj.deleted_by.username


class ManualAssignmentDetailSerializer(serializers.ModelSerializer):
    """Ödev Detay Serializer (tüm ilişkilerle)"""
    lessons = AssignmentLessonSerializer(many=True, read_only=True)
    coach_name = serializers.SerializerMethodField()
    student_name = serializers.SerializerMethodField()
    student_info = serializers.SerializerMethodField()
    report_summary = serializers.SerializerMethodField()
    status_display = serializers.CharField(source='get_status_display', read_only=True)
    risk_status_display = serializers.CharField(source='get_risk_status_display', read_only=True)
    priority_display = serializers.CharField(source='get_priority_display', read_only=True)
    is_late_submission = serializers.BooleanField(read_only=True)
    late_days = serializers.IntegerField(read_only=True)
    is_control_locked = serializers.SerializerMethodField()
    can_override_control_lock = serializers.SerializerMethodField()
    can_open_for_coach = serializers.SerializerMethodField()
    can_set_control_date = serializers.SerializerMethodField()
    can_request_unlock = serializers.SerializerMethodField()
    unlock_requested_by_name = serializers.SerializerMethodField()
    control_opened_by_name = serializers.SerializerMethodField()
    has_been_notified = serializers.SerializerMethodField()
    deletion_audit = serializers.SerializerMethodField()

    class Meta:
        model = ManualAssignment
        fields = [
            'id', 'coach', 'coach_name', 'student', 'student_name', 'student_info',
            'title', 'description', 'status', 'status_display',
            'risk_status', 'risk_status_display', 'priority', 'priority_display',
            'assigned_date', 'due_date', 'reminder_date', 'completed_date',
            'expected_accuracy_percent', 'minimum_completion_percent',
            'estimated_duration_minutes', 'difficulty_level',
            'actual_accuracy_percent', 'completion_percent', 'actual_duration_minutes',
            'postpone_count', 'original_due_date', 'postpone_reason', 'max_postpone',
            'late_submission_note', 'is_late_submission', 'late_days',
            'non_submission_reason', 'non_submission_note',
            'template_id', 'coach_notes', 'student_notes', 'lessons',
            'report_summary', 'is_control_locked', 'can_override_control_lock',
            'control_opened_for_coach', 'control_opened_at', 'control_opened_by_name',
            'can_open_for_coach', 'can_set_control_date',
            'unlock_requested_at', 'unlock_request_reason',
            'unlock_requested_by_name', 'can_request_unlock',
            'has_been_notified', 'deletion_audit',
            'is_active', 'created_at', 'updated_at'
        ]
        read_only_fields = ['created_at', 'updated_at', 'assigned_date', 'completed_date']

    def to_representation(self, instance):
        if instance.student_id and '_student_prepared_task_ids' not in self.context:
            try:
                from apps.student_portal.services.homework_service import (
                    get_prepared_task_ids_for_student_id,
                )

                self.context['_student_prepared_task_ids'] = get_prepared_task_ids_for_student_id(
                    instance.student_id
                )
            except Exception:
                self.context['_student_prepared_task_ids'] = set()
        data = super().to_representation(instance)
        data['title'] = strip_completion_title_suffix(data.get('title'))
        return data
    
    def get_coach_name(self, obj):
        return obj.coach.get_full_name() if obj.coach else None
    
    def get_student_name(self, obj):
        return f"{obj.student.ad} {obj.student.soyad}" if obj.student else None
    
    def get_student_info(self, obj):
        """Öğrenci bilgileri"""
        foto_url = None
        if obj.student.profil_foto:
            foto_url = obj.student.profil_foto.url
        return {
            'id': obj.student.id,
            'ad': obj.student.ad,
            'soyad': obj.student.soyad,
            'tc_kimlik_no': obj.student.tc_kimlik_no,
            'profil_foto': foto_url,
        }
    
    def get_report_summary(self, obj):
        """Ödev sonuç raporu için özet veriler"""
        from .completion_utils import build_report_summary_counts

        tasks = [task for lesson in obj.lessons.all() for task in lesson.tasks.all()]
        summary = build_report_summary_counts(tasks)
        summary['overall_completion_percent'] = obj.completion_percent
        return summary

    def get_is_control_locked(self, obj):
        from .lock_utils import is_assignment_control_locked
        return is_assignment_control_locked(obj)

    def get_can_override_control_lock(self, obj):
        from .lock_utils import can_override_assignment_control_lock
        request = self.context.get('request')
        return can_override_assignment_control_lock(getattr(request, 'user', None))

    def get_can_open_for_coach(self, obj):
        from .lock_utils import can_open_assignment_for_coach
        request = self.context.get('request')
        return can_open_assignment_for_coach(obj, getattr(request, 'user', None))

    def get_can_set_control_date(self, obj):
        from .lock_utils import can_set_new_control_date
        request = self.context.get('request')
        return can_set_new_control_date(obj, getattr(request, 'user', None))

    def get_can_request_unlock(self, obj):
        from .lock_utils import can_request_assignment_unlock
        request = self.context.get('request')
        return can_request_assignment_unlock(obj, getattr(request, 'user', None))

    def get_unlock_requested_by_name(self, obj):
        requester = getattr(obj, 'unlock_requested_by', None)
        if not requester:
            return None
        return requester.get_full_name() or requester.username

    def get_control_opened_by_name(self, obj):
        opener = getattr(obj, 'control_opened_by', None)
        if not opener:
            return None
        return opener.get_full_name() or opener.username

    def get_has_been_notified(self, obj):
        """Bu ödev için veli/öğrenciye en az bir WhatsApp bildirimi (plan/rapor) gitmiş mi?

        Tamamlanan ödevlerde koçun bildirim göndermeyi unutmaması için
        Ödev Kontrol/Rapor ekranında görünür bir hatırlatma göstermede kullanılır.
        """
        from apps.communication.application.integration_hooks import SOURCE_ODEV
        from apps.communication.domain.models import Message

        return Message.objects.filter(
            source_module=SOURCE_ODEV,
            source_ref_id__startswith=f'{obj.id}:',
        ).exists()

    def get_deletion_audit(self, obj):
        """
        Bu ödev geçmişte silinip geri yüklendiyse (veya şu an silinmişse) silme/
        geri yükleme audit bilgisini döndürür — restore sonrası bu bilgi kalıcı
        olarak korunur (bkz. `restore`/`destroy` action'ları), böylece "kim, ne
        zaman, neden sildi ve kim geri yükledi" görünürlüğü kaybolmaz.
        Hiç silinmemiş bir ödev için `None` döner.
        """
        if not obj.deleted_at:
            return None
        deleted_by_name = None
        if obj.deleted_by:
            deleted_by_name = obj.deleted_by.get_full_name() or obj.deleted_by.username
        restored_by_name = None
        if obj.restored_by:
            restored_by_name = obj.restored_by.get_full_name() or obj.restored_by.username
        return {
            'deleted_at': obj.deleted_at,
            'deleted_by_name': deleted_by_name,
            'deletion_reason': obj.deletion_reason,
            'restored_at': obj.restored_at,
            'restored_by_name': restored_by_name,
        }


class ManualAssignmentCreateSerializer(serializers.ModelSerializer):
    exam_study_action = serializers.IntegerField(required=False, write_only=True, min_value=1)
    """Ödev Oluşturma Serializer"""
    # Yazma için özel nested serializer kullan
    lessons = serializers.ListField(
        child=serializers.DictField(),
        required=False,
        write_only=True
    )
    template_id = serializers.PrimaryKeyRelatedField(
        queryset=AssignmentPackage.objects.filter(is_active=True),
        source='template',
        required=False,
        allow_null=True,
        write_only=True,
    )

    class Meta:
        model = ManualAssignment
        fields = [
            'student', 'title', 'description', 'priority', 'status',
            'due_date', 'reminder_date',
            'expected_accuracy_percent', 'minimum_completion_percent',
            'estimated_duration_minutes', 'difficulty_level',
            'coach_notes', 'source_assignment', 'template_id', 'lessons', 'exam_study_action'
        ]

    @staticmethod
    def _collect_task_content_ids(lessons_data) -> list[int]:
        ids: list[int] = []
        for lesson in lessons_data or []:
            tasks = lesson.get('tasks') or []
            if not isinstance(tasks, list) or any(not isinstance(task, dict) for task in tasks):
                raise serializers.ValidationError({'lessons': 'Görevler geçerli bir liste olmalı.'})
            for task in tasks:
                raw = task.get('content_id', task.get('content'))
                if raw in (None, '', 0, '0'):
                    continue
                try:
                    ids.append(int(raw))
                except (TypeError, ValueError):
                    raise serializers.ValidationError({'lessons': 'İçerik kimliği sayı olmalı.'})
        return ids

    def validate(self, data):
        if self.instance is not None and 'exam_study_action' in data:
            raise serializers.ValidationError({'exam_study_action': 'Ödevin sınav kaynağı sonradan değiştirilemez.'})
        from apps.resources.models import ResourceContent

        student = data.get('student')
        if student is None and self.instance is not None:
            student = self.instance.student
        if (
            self.instance is not None
            and 'student' in data
            and data['student'] is not None
            and data['student'] != self.instance.student
        ):
            raise serializers.ValidationError({
                'student': 'Taslak ödevin öğrencisi değiştirilemez.',
            })
        if student is not None and not getattr(student, 'aktif_mi', True):
            raise serializers.ValidationError({
                'student': 'Bu öğrenci pasif durumda. Pasif öğrenciye yeni ödev atanamaz.',
            })

        source = data.get('source_assignment')
        if source is not None and student is not None and (source.student_id != student.pk or not source.is_active):
            raise serializers.ValidationError({'source_assignment': 'Kaynak ataması bu öğrenciye ait ve aktif olmalı.'})
        template = data.get('template')
        if template is not None and student is not None and template.kurum_id not in (None, student.kurum_id):
            raise serializers.ValidationError({'template_id': 'Ödev paketi bu kuruma ait değil.'})

        lessons_data = data.get('lessons') or []
        content_ids = self._collect_task_content_ids(lessons_data)
        if content_ids:
            self._content_cache = ResourceContent.objects.select_related('topic__unit').in_bulk(content_ids)
            existing = set(self._content_cache)
            missing = sorted({cid for cid in content_ids if cid not in existing})
            if missing:
                titles = []
                for lesson in lessons_data:
                    for task in lesson.get('tasks') or []:
                        raw = task.get('content_id', task.get('content'))
                        try:
                            cid = int(raw)
                        except (TypeError, ValueError):
                            continue
                        if cid in missing:
                            title = (task.get('title') or '').strip()
                            titles.append(f'{title} (#{cid})' if title else f'#{cid}')
                label = ', '.join(dict.fromkeys(titles))  # sıra koruyarak tekilleştir
                raise serializers.ValidationError({
                    'lessons': (
                        'Seçilen kaynak içerik(ler) artık sistemde yok (silinmiş veya taşınmış olabilir): '
                        f'{label}. Sayfayı yenileyip içeriği tekrar seçin.'
                    ),
                })

        request = self.context.get('request')
        if request is not None:
            from apps.resources.scoping import contents_accessible_for_request, resolve_book_for_structure
            if content_ids and contents_accessible_for_request(request, content_ids) is None:
                raise serializers.ValidationError({'lessons': 'Kaynak içeriğine erişim yetkiniz yok.'})
            for lesson in lessons_data:
                book_id = lesson.get('resource_book')
                if book_id and resolve_book_for_structure(request, book_id) is None:
                    raise serializers.ValidationError({'lessons': 'Kaynak kitabına erişim yetkiniz yok.'})
                if book_id:
                    for task in lesson.get('tasks') or []:
                        content_id = task.get('content_id', task.get('content'))
                        if content_id and int(content_id) in getattr(self, '_content_cache', {}):
                            content = self._content_cache[int(content_id)]
                            if content.topic.unit.book_id != int(book_id):
                                raise serializers.ValidationError({'lessons': 'İçerik seçilen kitaba ait değil.'})

        if student is not None and data.get('status') != 'DRAFT':
            exclude_id = getattr(self.instance, 'pk', None)
            if content_ids:
                self._check_duplicate_pending_content(
                    student, content_ids, lessons_data, exclude_id,
                )
            self._check_duplicate_pending_quota(student, lessons_data, exclude_id)

        return data

    @staticmethod
    def _check_duplicate_pending_content(student, content_ids, lessons_data, exclude_assignment_id=None):
        """Aynı öğrenciye, henüz kontrol edilmemiş aynı içerik tekrar atanmasın.

        Tamamlanmış/iptal edilmiş ödevlerdeki içerikler tekrar atanabilir
        (örn. konu tekrarı) — sadece hâlâ bekleyen/aktif bir ödevde aynı
        içerik varsa mükerrer atamayı engelle.
        """
        qs = AssignmentTask.objects.filter(
            content_id__in=content_ids,
            completion_status='PENDING',
            lesson_block__assignment__student=student,
            lesson_block__assignment__is_active=True,
            lesson_block__assignment__status__in=['ASSIGNED', 'IN_PROGRESS', 'OVERDUE'],
        )
        if exclude_assignment_id:
            qs = qs.exclude(lesson_block__assignment_id=exclude_assignment_id)
        duplicate_ids = set(qs.values_list('content_id', flat=True))
        if not duplicate_ids:
            return

        titles = []
        for lesson in lessons_data:
            for task in lesson.get('tasks') or []:
                raw = task.get('content_id', task.get('content'))
                try:
                    cid = int(raw)
                except (TypeError, ValueError):
                    continue
                if cid in duplicate_ids:
                    title = (task.get('title') or '').strip()
                    if title:
                        titles.append(title)
        unique_titles = list(dict.fromkeys(titles))
        if len(unique_titles) > 5:
            shown = ', '.join(unique_titles[:5])
            label = f'{shown} ve {len(unique_titles) - 5} içerik daha'
        elif unique_titles:
            label = ', '.join(unique_titles)
        else:
            label = f'{len(duplicate_ids)} içerik'
        raise serializers.ValidationError({
            'lessons': (
                f'Bu öğrenciye şu içerikler zaten atanmış ve kontrol edilmemiş: {label}. '
                'Önce mevcut ödevi kontrol edin veya silin.'
            ),
        })

    @staticmethod
    def _check_duplicate_pending_quota(student, lessons_data, exclude_assignment_id=None):
        kinds = []
        for lesson in lessons_data or []:
            for task in lesson.get('tasks') or []:
                kind = (task.get('quota_kind') or '').strip()
                if kind:
                    kinds.append(kind)
        if not kinds:
            return
        qs = AssignmentTask.objects.filter(
            quota_kind__in=kinds,
            completion_status='PENDING',
            lesson_block__assignment__student=student,
            lesson_block__assignment__is_active=True,
            lesson_block__assignment__status__in=['ASSIGNED', 'IN_PROGRESS', 'OVERDUE'],
        )
        if exclude_assignment_id:
            qs = qs.exclude(lesson_block__assignment_id=exclude_assignment_id)
        duplicate = set(qs.values_list('quota_kind', flat=True))
        if not duplicate:
            return
        labels = {
            AssignmentTask.QuotaKind.PARAGRAF: 'Paragraf',
            AssignmentTask.QuotaKind.PROBLEM: 'Problem',
        }
        label = ', '.join(labels.get(k, k) for k in dict.fromkeys(kinds) if k in duplicate)
        raise serializers.ValidationError({
            'lessons': (
                'Bu öğrenciye aşağıdaki kota ödevi zaten atanmış ve henüz kontrol edilmemiş: '
                f'{label}.'
            ),
        })

    def create(self, validated_data):
        from django.db import transaction

        lessons_data = validated_data.pop('lessons', [])
        exam_action_id = validated_data.pop('exam_study_action', None)

        request = self.context.get('request')
        if request and request.user.is_authenticated:
            validated_data['coach'] = request.user
        else:
            validated_data['coach'] = None

        if validated_data.get('status') == 'ASSIGNED':
            validated_data['assigned_date'] = timezone.now()

        with transaction.atomic():
            action = None
            if exam_action_id:
                from apps.coaching.olcme_degerlendirme.models import ExamStudyAction
                from apps.coaching.olcme_degerlendirme.views.student_exam_views import student_exam_scope, scoped_answers
                from apps.coaching.olcme_degerlendirme.services.development_analysis import build_development_analysis
                student, err = student_exam_scope(request, validated_data['student'].pk)
                if err is not None:
                    raise serializers.ValidationError({'exam_study_action': 'Öneriye erişim yok.'})
                action = ExamStudyAction.objects.select_for_update().filter(pk=exam_action_id, student=student).first()
                if not action or action.status not in ('planned', 'reviewed', 'assigned'):
                    raise serializers.ValidationError({'exam_study_action': 'Öneriyi önce inceleyip plana alın.'})
                if action.assignment_id:
                    if not action.assignment.is_active:
                        raise serializers.ValidationError({'exam_study_action': 'Bağlı ödev pasif; öneriyi yeniden inceleyin.'})
                    return action.assignment
                from apps.coaching.olcme_degerlendirme.models import StudentAnswer
                StudentAnswer.objects.select_for_update().get(pk=action.answer_id)
                filters = action.snapshot.get('_filters') or {}
                live = build_development_analysis(student, exam_type=filters.get('exam_type_group'),
                    window=filters.get('window'), exam_ids=filters.get('exam_ids'),
                    date_from=filters.get('date_from'), date_to=filters.get('date_to'),
                    answers_queryset=scoped_answers(request, student), custom_selection=filters.get('window') == 'custom')
                row = next((r for r in (live.get('agenda') or {}).get('items', []) if r['key'] == action.source_key), None)
                if not row or row['revision'] != action.revision:
                    raise serializers.ValidationError({'exam_study_action': 'Sınav verisi değişti; öneriyi yeniden inceleyin.'})
            assignment = ManualAssignment.objects.create(**validated_data)
            self._create_lessons(assignment, lessons_data)
            if action:
                action.assignment = assignment
                action.status = 'assigned'
                action.actor = request.user
                action.save(update_fields=['assignment', 'status', 'actor', 'updated_at'])

        return assignment

    def update(self, instance, validated_data):
        from django.db import transaction

        lessons_data = validated_data.pop('lessons', None)
        if lessons_data is not None and instance.status != ManualAssignment.Status.DRAFT:
            raise serializers.ValidationError({
                'lessons': (
                    'Atanmış ödevin içeriği değiştirilemez. '
                    'Yalnızca taslak ödevlerde içerik eklenip çıkarılabilir.'
                ),
            })

        if validated_data.get('status') == ManualAssignment.Status.ASSIGNED and not instance.assigned_date:
            validated_data['assigned_date'] = timezone.now()

        with transaction.atomic():
            for attr, value in validated_data.items():
                setattr(instance, attr, value)
            instance.save()
            if lessons_data is not None:
                instance.lessons.all().delete()
                self._create_lessons(instance, lessons_data)

        return instance

    def _create_lessons(self, assignment, lessons_data):
        from apps.resources.models import ResourceBook, ResourceContent

        for raw_lesson in lessons_data:
            lesson_data = deepcopy(raw_lesson)
            tasks_data = lesson_data.pop('tasks', [])

            lesson_id = lesson_data.pop('lesson', None)
            if lesson_id:
                lesson_data['lesson_id'] = lesson_id

            resource_book_id = lesson_data.pop('resource_book', None)
            if resource_book_id:
                lesson_data['resource_book_id'] = resource_book_id
                book_ders_id = (
                    ResourceBook.objects
                    .filter(id=resource_book_id)
                    .values_list('ders_id', flat=True)
                    .first()
                )
                if book_ders_id:
                    lesson_data['lesson_id'] = book_ders_id

            k3_mode = (lesson_data.get('k3_mode') or '').strip().upper()
            if k3_mode and k3_mode not in AssignmentLesson.K3Mode.values:
                raise serializers.ValidationError({
                    'lessons': f'Geçersiz 3K Modu: {k3_mode}',
                })
            lesson_data['k3_mode'] = k3_mode
            raw_target = lesson_data.get('k3_target_minutes')
            if k3_mode != AssignmentLesson.K3Mode.HIZLAN:
                lesson_data['k3_target_minutes'] = None
            elif raw_target in ('', None):
                lesson_data['k3_target_minutes'] = None
            else:
                try:
                    lesson_data['k3_target_minutes'] = int(raw_target)
                except (TypeError, ValueError):
                    raise serializers.ValidationError({
                        'lessons': 'Hedef süre dakika cinsinden sayı olmalıdır.',
                    })
                if lesson_data['k3_target_minutes'] <= 0:
                    lesson_data['k3_target_minutes'] = None

            allowed_lesson = {
                'lesson_id', 'resource_book_id', 'content_mode', 'topic_name',
                'page_start', 'page_end', 'test_number', 'notes', 'order',
                'k3_mode', 'k3_target_minutes',
            }
            clean_lesson = {k: v for k, v in lesson_data.items() if k in allowed_lesson}

            lesson = AssignmentLesson.objects.create(
                assignment=assignment,
                **clean_lesson
            )

            for raw_task in tasks_data:
                task_data = deepcopy(raw_task)
                task_data.pop('lesson_block', None)
                content_id = task_data.pop('content_id', None)
                if content_id is None:
                    content_id = task_data.pop('content', None)
                else:
                    task_data.pop('content', None)
                if content_id in ('', 0, '0'):
                    content_id = None

                quota_kind = (task_data.get('quota_kind') or '').strip()
                if quota_kind and quota_kind not in AssignmentTask.QuotaKind.values:
                    raise serializers.ValidationError({
                        'lessons': f'Geçersiz kota türü: {quota_kind}',
                    })
                task_data['quota_kind'] = quota_kind

                if content_id:
                    content = getattr(self, '_content_cache', {}).get(int(content_id))
                    if content is None:
                        content = ResourceContent.objects.filter(id=content_id).first()
                    if content is None:
                        raise serializers.ValidationError({
                            'lessons': (
                                f'Seçilen kaynak içerik bulunamadı (#{content_id}). '
                                'Sayfayı yenileyip içeriği tekrar seçin.'
                            ),
                        })
                    task_data['content_id'] = content.id
                    if not task_data.get('question_count'):
                        task_data['question_count'] = content.question_count
                    if (
                        not task_data.get('page_count')
                        and content.page_start
                        and content.page_end
                    ):
                        task_data['page_count'] = (
                            content.page_end - content.page_start + 1
                        )

                allowed = {
                    'task_type', 'title', 'description', 'question_count', 'page_count',
                    'is_required', 'estimated_duration_minutes', 'order',
                    'is_completion_task', 'previous_task_completion_percent',
                    'previous_assignment_title', 'quota_kind', 'content_id',
                }
                clean = {k: v for k, v in task_data.items() if k in allowed}
                AssignmentTask.objects.create(
                    lesson_block=lesson,
                    **clean
                )


class AssignmentPackageItemSerializer(serializers.ModelSerializer):
    class Meta:
        model = AssignmentPackageItem
        fields = [
            'id', 'book_id', 'book_name', 'content_id', 'content_name',
            'content_type', 'topic_id', 'topic_name', 'unit_id', 'unit_name',
            'question_count', 'page_start', 'page_end',
            'k3_mode', 'k3_target_minutes', 'order',
        ]
        read_only_fields = ['id']


class AssignmentPackageListSerializer(serializers.ModelSerializer):
    item_count = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = AssignmentPackage
        fields = [
            'id', 'name', 'description', 'ders_ad', 'sinif_seviyesi',
            'usage_count', 'is_active', 'item_count',
            'created_by', 'created_by_name', 'created_at', 'updated_at',
        ]

    def get_item_count(self, obj):
        return obj.items.count()

    def get_created_by_name(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else None


class AssignmentPackageDetailSerializer(serializers.ModelSerializer):
    items = AssignmentPackageItemSerializer(many=True, read_only=True)
    created_by_name = serializers.SerializerMethodField()

    class Meta:
        model = AssignmentPackage
        fields = [
            'id', 'name', 'description', 'ders_ad', 'sinif_seviyesi',
            'usage_count', 'is_active', 'items',
            'created_by', 'created_by_name', 'created_at', 'updated_at',
        ]

    def get_created_by_name(self, obj):
        return obj.created_by.get_full_name() if obj.created_by else None


class AssignmentPackageWriteSerializer(serializers.ModelSerializer):
    items = AssignmentPackageItemSerializer(many=True, required=False)

    class Meta:
        model = AssignmentPackage
        fields = [
            'name', 'description', 'ders_ad', 'sinif_seviyesi', 'items',
        ]

    def create(self, validated_data):
        items_data = validated_data.pop('items', [])
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            validated_data['created_by'] = request.user
        if request is not None:
            from shared.context import get_secili_kurum_id
            validated_data['kurum_id'] = get_secili_kurum_id(request)
        package = AssignmentPackage.objects.create(**validated_data)
        self._sync_items(package, items_data)
        return package

    def update(self, instance, validated_data):
        items_data = validated_data.pop('items', None)
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        instance.save()
        if items_data is not None:
            instance.items.all().delete()
            self._sync_items(instance, items_data)
        return instance

    def _sync_items(self, package, items_data):
        for index, item_data in enumerate(items_data):
            if 'order' not in item_data:
                item_data['order'] = index
            AssignmentPackageItem.objects.create(package=package, **item_data)


class StudentResourceFilterSerializer(serializers.Serializer):
    """
    Öğrenci Kaynak Filtreleme Serializer (manual-assignments POST student_resources).

    resource_type and publisher use the same semantics as GET query params on
    /api/student-resources/assignments/ (list, available_resources, student_detail):
    resource_type → book_type kod (iexact) or ad (icontains); publisher → yayinevi (icontains).
    """
    student_id = serializers.IntegerField(required=True)
    lesson_id = serializers.IntegerField(required=False)
    resource_type = serializers.CharField(required=False)
    publisher = serializers.CharField(required=False)
