from rest_framework import serializers

from apps.communication.application.conversation_display import (
    resolve_conversation_display_name,
)
from apps.communication.application.token_crypto import encrypt_access_token
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    Conversation,
    ConversationNote,
    ConversationTag,
    Message,
    MessageAttachment,
    MessageReaction,
)


class WhatsAppConfigSerializer(serializers.ModelSerializer):
    # Verify token Meta ile paylaşılan bir sırdır; okuma yönünde yalnız "tanımlı mı" döner.
    has_verify_token = serializers.SerializerMethodField()

    class Meta:
        model = CommunicationChannelConfig
        fields = [
            'id', 'channel', 'name', 'phone_number_id', 'waba_id', 'app_id',
            'has_verify_token', 'display_phone', 'is_active',
            'is_default', 'scope_type', 'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'channel', 'created_at', 'updated_at']

    def get_has_verify_token(self, obj) -> bool:
        return bool(obj.webhook_verify_token)


class WhatsAppConfigWriteSerializer(serializers.ModelSerializer):
    access_token = serializers.CharField(write_only=True, required=False, allow_blank=True)

    class Meta:
        model = CommunicationChannelConfig
        fields = [
            'name', 'phone_number_id', 'waba_id', 'app_id', 'access_token',
            'webhook_verify_token', 'display_phone', 'is_active',
            'is_default', 'scope_type',
        ]

    def update(self, instance, validated_data):
        token = validated_data.pop('access_token', None)
        if token:
            instance.access_token_encrypted = encrypt_access_token(token)
        # Boş verify token "değiştirme" anlamına gelir; kayıtlı değer silinmez.
        if not (validated_data.get('webhook_verify_token') or '').strip():
            validated_data.pop('webhook_verify_token', None)
        return super().update(instance, validated_data)

    def create(self, validated_data):
        token = validated_data.pop('access_token', None)
        if token:
            validated_data['access_token_encrypted'] = encrypt_access_token(token)
        return super().create(validated_data)


class WhatsAppAccountSerializer(serializers.ModelSerializer):
    role_ids = serializers.SerializerMethodField()
    sube_ids = serializers.SerializerMethodField()
    role_names = serializers.SerializerMethodField()
    sube_names = serializers.SerializerMethodField()
    has_verify_token = serializers.SerializerMethodField()
    has_app_secret = serializers.SerializerMethodField()
    send_error = serializers.SerializerMethodField()

    class Meta:
        model = CommunicationChannelConfig
        fields = [
            'id', 'channel', 'name', 'phone_number_id', 'waba_id', 'app_id',
            'has_verify_token', 'has_app_secret', 'display_phone', 'is_active', 'is_default',
            'scope_type', 'department', 'quota_json', 'last_synced_at', 'send_error',
            'role_ids', 'sube_ids', 'role_names', 'sube_names',
            'created_at', 'updated_at',
        ]
        read_only_fields = fields

    def get_has_verify_token(self, obj) -> bool:
        return bool(obj.webhook_verify_token)

    def get_send_error(self, obj):
        """Son 6 saatte token/hat kaynaklı gönderim hatası (worker bayrağı) — {error, at} | None."""
        from django.core.cache import cache

        from apps.communication.application.outbound_processor import account_error_cache_key

        return cache.get(account_error_cache_key(obj.id))

    def get_has_app_secret(self, obj) -> bool:
        return bool(obj.app_secret_encrypted)

    def _prefetched_roles(self, obj):
        cache = getattr(obj, '_prefetched_objects_cache', None) or {}
        if 'allowed_roles' in cache:
            return list(obj.allowed_roles.all())
        return list(obj.allowed_roles.all())

    def _prefetched_subes(self, obj):
        cache = getattr(obj, '_prefetched_objects_cache', None) or {}
        if 'allowed_subes' in cache:
            return list(obj.allowed_subes.all())
        return list(obj.allowed_subes.all())

    def get_role_ids(self, obj):
        return [r.id for r in self._prefetched_roles(obj)]

    def get_sube_ids(self, obj):
        return [s.id for s in self._prefetched_subes(obj)]

    def get_role_names(self, obj):
        return [r.name for r in self._prefetched_roles(obj)]

    def get_sube_names(self, obj):
        return [s.ad for s in self._prefetched_subes(obj)]


class WhatsAppAccountWriteSerializer(serializers.ModelSerializer):
    access_token = serializers.CharField(write_only=True, required=False, allow_blank=True)
    app_secret = serializers.CharField(write_only=True, required=False, allow_blank=True)
    role_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        allow_empty=True,
    )
    sube_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        allow_empty=True,
    )
    same_meta_account = serializers.BooleanField(required=False, default=False)
    source_account_id = serializers.UUIDField(required=False, allow_null=True)
    reuse_existing_number = serializers.BooleanField(required=False, default=False)
    copy_bindings = serializers.BooleanField(required=False, default=True)

    class Meta:
        model = CommunicationChannelConfig
        fields = [
            'name', 'phone_number_id', 'waba_id', 'app_id', 'access_token', 'app_secret',
            'webhook_verify_token', 'display_phone', 'is_active', 'is_default',
            'scope_type', 'department', 'quota_json', 'role_ids', 'sube_ids',
            'same_meta_account', 'source_account_id',
            'reuse_existing_number', 'copy_bindings',
        ]

    def validate_phone_number_id(self, value: str) -> str:
        import re

        cleaned = (value or '').strip()
        if cleaned and not re.fullmatch(r'[A-Za-z0-9_-]+', cleaned):
            raise serializers.ValidationError('Phone Number ID boşluk veya + işareti içermemelidir.')
        return cleaned

    def validate_waba_id(self, value: str) -> str:
        cleaned = (value or '').strip()
        if cleaned and not cleaned.isdigit():
            raise serializers.ValidationError('WABA ID yalnızca rakamlardan oluşmalıdır.')
        return cleaned

    def validate_app_id(self, value: str) -> str:
        cleaned = (value or '').strip()
        if cleaned and not cleaned.isdigit():
            raise serializers.ValidationError('Meta App ID yalnızca rakamlardan oluşmalıdır.')
        return cleaned

    def validate_quota_json(self, value):
        if value is None:
            return {}
        if not isinstance(value, dict):
            raise serializers.ValidationError('Kota alanı bir nesne (JSON object) olmalıdır.')
        return value


class ConversationListSerializer(serializers.ModelSerializer):
    contact_name = serializers.SerializerMethodField()
    veli_ad = serializers.SerializerMethodField()
    ogrenci_ad = serializers.SerializerMethodField()
    ogrenci_adlari = serializers.SerializerMethodField()
    kurum_ad = serializers.SerializerMethodField()
    sube = serializers.SerializerMethodField()

    channel_config_id = serializers.UUIDField(read_only=True, allow_null=True)
    channel_config_name = serializers.SerializerMethodField()
    assigned_coach_name = serializers.SerializerMethodField()
    claimed_by_name = serializers.SerializerMethodField()
    tags = serializers.SerializerMethodField()
    sla = serializers.SerializerMethodField()
    session = serializers.SerializerMethodField()
    can_claim = serializers.SerializerMethodField()
    profil_foto = serializers.SerializerMethodField()
    contact_kind = serializers.SerializerMethodField()
    pinned_at = serializers.SerializerMethodField()
    muted_until = serializers.SerializerMethodField()
    is_pinned = serializers.SerializerMethodField()
    is_muted = serializers.SerializerMethodField()
    awaiting_reply = serializers.SerializerMethodField()
    can_moderate = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = [
            'id', 'channel', 'channel_config_id', 'channel_config_name',
            'contact_phone', 'contact_type', 'contact_kind', 'contact_name',
            'veli_ad', 'ogrenci_ad', 'ogrenci_adlari', 'kurum_ad', 'sube', 'profil_foto',
            'status', 'subject', 'department',
            'last_message_at', 'last_message_preview',
            'unread_count_coach', 'ogrenci_id', 'veli_id',
            'assigned_coach_id', 'assigned_coach_name',
            'claimed_by_user_id', 'claimed_by_name', 'claim_version',
            'first_unanswered_at', 'last_customer_message_at', 'last_reply_at',
            'needs_support_at', 'archived_at',
            'pinned_at', 'muted_until', 'is_pinned', 'is_muted', 'awaiting_reply',
            'tags', 'sla', 'session', 'can_claim', 'can_moderate',
            'created_at',
        ]

    def get_can_moderate(self, obj) -> bool:
        """Sohbeti kaldırma / sohbet geneli mesaj sabitleme hakkı (B-08)."""
        request = self.context.get('request')
        user = getattr(request, 'user', None) if request else None
        if not user:
            return False
        from apps.communication.application.coach_scope import user_can_moderate_conversation

        return user_can_moderate_conversation(
            user, obj, cache=self.context.setdefault('_moderate_cache', {}),
        )

    def _user_state(self, obj) -> tuple:
        return (self.context.get('_user_states') or {}).get(str(obj.id), (None, None))

    def get_pinned_at(self, obj) -> str | None:
        pinned = self._user_state(obj)[0]
        return pinned.isoformat() if pinned else None

    def get_muted_until(self, obj) -> str | None:
        muted = self._user_state(obj)[1]
        return muted.isoformat() if muted else None

    def get_is_pinned(self, obj) -> bool:
        return bool(self._user_state(obj)[0])

    def get_is_muted(self, obj) -> bool:
        from django.utils import timezone

        muted = self._user_state(obj)[1]
        return bool(muted and muted > timezone.now())

    def get_awaiting_reply(self, obj) -> bool:
        """Veli/öğrenci yazmış, kurum henüz cevaplamamış."""
        if obj.status in ('REPLIED', 'ARCHIVED', 'CLOSED'):
            return False
        return bool(obj.first_unanswered_at)

    def get_contact_kind(self, obj) -> str:
        """Filtre grubu: ogrenci | veli | koc | ogretmen | diger."""
        if obj.contact_type == 'OGRENCI':
            return 'ogrenci'
        if obj.contact_type == 'VELI':
            return 'veli'
        if obj.contact_type == 'PERSONEL':
            identity = getattr(obj, 'contact_identity', None)
            personel = getattr(identity, 'personel', None) if identity else None
            if personel is not None and getattr(personel, 'coach_profile', None):
                return 'koc'
            return 'ogretmen'
        return 'diger'

    def get_channel_config_name(self, obj) -> str:
        cfg = getattr(obj, 'channel_config', None)
        if cfg:
            return cfg.name or cfg.display_phone or ''
        return ''

    def get_contact_name(self, obj) -> str:
        # Request-scoped cache: canlı telefon eşlemesi (kayıtsız numaralar için)
        # sohbet listesinde satır başına değil, kurum başına tek seferlik
        # oluşturulur — bkz. ContactResolver.build_kurum_lookup_maps.
        cache = self.context.setdefault('_contact_lookup_cache', {})
        return resolve_conversation_display_name(obj, allow_live_lookup=True, lookup_cache=cache)

    def get_assigned_coach_name(self, obj) -> str:
        coach = getattr(obj, 'assigned_coach', None)
        if not coach:
            return ''
        teacher = getattr(coach, 'teacher', None)
        if teacher:
            return f'{teacher.ad} {teacher.soyad}'.strip()
        return str(coach.id)

    def get_claimed_by_name(self, obj) -> str:
        u = getattr(obj, 'claimed_by_user', None)
        if not u:
            return ''
        full = (getattr(u, 'get_full_name', lambda: '')() or '').strip()
        return full or getattr(u, 'username', '') or str(u.id)

    def get_tags(self, obj) -> list:
        try:
            return [
                {'id': str(t.id), 'slug': t.slug, 'name': t.name, 'color': t.color}
                for t in obj.tags.all()
            ]
        except Exception:
            return []

    def get_sla(self, obj) -> dict:
        from django.utils import timezone
        now = timezone.now()
        first = obj.first_unanswered_at
        last_cust = obj.last_customer_message_at
        waiting_sec = None
        if first:
            waiting_sec = max(0, int((now - first).total_seconds()))
        elif last_cust and obj.status not in ('REPLIED', 'ARCHIVED', 'CLOSED'):
            waiting_sec = max(0, int((now - last_cust).total_seconds()))
        return {
            'first_unanswered_at': first.isoformat() if first else None,
            'last_customer_message_at': last_cust.isoformat() if last_cust else None,
            'last_reply_at': obj.last_reply_at.isoformat() if obj.last_reply_at else None,
            'waiting_seconds': waiting_sec,
            'breached': obj.status == 'NEEDS_SUPPORT' or bool(obj.needs_support_at),
        }

    def get_session(self, obj) -> dict:
        """24 saatlik serbest mesaj penceresi — sohbet ekranındaki rozet."""
        from apps.communication.application.session_window import window_for_conversation

        return window_for_conversation(obj).as_dict()

    def get_can_claim(self, obj) -> bool:
        request = self.context.get('request')
        if not request or not getattr(request, 'user', None):
            return False
        user = request.user
        if obj.claimed_by_user_id and obj.claimed_by_user_id != user.id:
            return False
        if obj.status == 'ARCHIVED':
            return False
        # Kuyruk veya destek veya henüz claim yok
        return not obj.claimed_by_user_id

    def get_profil_foto(self, obj) -> str | None:
        if obj.ogrenci_id and obj.ogrenci:
            foto = getattr(obj.ogrenci, 'profil_foto', None)
            if foto and hasattr(foto, 'url'):
                try:
                    return foto.url
                except Exception:
                    return None
            if isinstance(foto, str) and foto:
                return foto
        return None

    def get_veli_ad(self, obj) -> str:
        if obj.veli_id and obj.veli:
            return obj.veli.tam_ad
        return ''

    def get_ogrenci_adlari(self, obj) -> list:
        from apps.communication.application.conversation_display import (
            linked_student_names_for_conversation,
        )
        # Liste view'ı sayfa için toplu çözüm verir (`_linked_names`); tekil
        # serileştirmede de satır başına tekrar hesaplanmasın diye burada saklanır.
        per_row = self.context.setdefault('_linked_names_local', {})
        key = str(obj.id)
        if key not in per_row:
            per_row[key] = linked_student_names_for_conversation(
                obj, cache=self.context.get('_linked_names'),
            )
        return list(per_row[key])

    def get_ogrenci_ad(self, obj) -> str:
        names = self.get_ogrenci_adlari(obj)
        if names:
            return ', '.join(names)
        if obj.ogrenci_id and obj.ogrenci:
            return f'{obj.ogrenci.ad} {obj.ogrenci.soyad}'.strip()
        return ''

    def get_kurum_ad(self, obj) -> str:
        kurum = getattr(obj, 'kurum', None)
        if kurum:
            return getattr(kurum, 'ad', '') or ''
        return ''

    def get_sube(self, obj) -> str:
        if obj.ogrenci_id and obj.ogrenci:
            sube = getattr(obj.ogrenci, 'sube', None)
            if sube:
                return getattr(sube, 'ad', '') or ''
        return ''


class ConversationDetailSerializer(ConversationListSerializer):
    messages = serializers.SerializerMethodField()

    class Meta(ConversationListSerializer.Meta):
        fields = ConversationListSerializer.Meta.fields + ['messages']

    def get_messages(self, obj):
        msgs = obj.messages.filter(deleted_at__isnull=True).prefetch_related('attachments').order_by('created_at')[:50]
        return MessageSerializer(msgs, many=True).data


class MessageAttachmentSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()

    class Meta:
        model = MessageAttachment
        fields = ['id', 'original_name', 'mime_type', 'file_size', 'file_url']

    def get_file_url(self, obj) -> str:
        if not obj.file:
            return ''
        url = obj.file.url
        if url.startswith('http'):
            return url
        if 'communication/attachments/' in (obj.file.name or '') or 'communication/attachments/' in url:
            return f'/api/communication/attachments/message/{obj.id}/download/'
        if not url.startswith('/'):
            return f'/media/{url.lstrip("/")}'
        return url


class MessageReactionSerializer(serializers.ModelSerializer):
    reacted_by_name = serializers.SerializerMethodField()

    class Meta:
        model = MessageReaction
        fields = ['id', 'emoji', 'reacted_by', 'reacted_by_name', 'created_at']

    def get_reacted_by_name(self, obj) -> str:
        if obj.reacted_by:
            return obj.reacted_by.get_full_name() or obj.reacted_by.username
        return 'Karşı taraf'


class MessageReplyPreviewSerializer(serializers.ModelSerializer):
    attachments = MessageAttachmentSerializer(many=True, read_only=True)

    class Meta:
        model = Message
        fields = ['id', 'direction', 'message_type', 'body', 'created_at', 'attachments']


class MessageSerializer(serializers.ModelSerializer):
    attachments = MessageAttachmentSerializer(many=True, read_only=True)
    reactions = MessageReactionSerializer(many=True, read_only=True)
    reply_to = MessageReplyPreviewSerializer(read_only=True)
    failed_reason = serializers.SerializerMethodField()
    is_starred = serializers.SerializerMethodField()
    is_forwarded = serializers.SerializerMethodField()
    is_pinned = serializers.SerializerMethodField()
    sender_name = serializers.SerializerMethodField()

    class Meta:
        model = Message
        fields = [
            'id', 'direction', 'message_type', 'body', 'status',
            'provider_message_id', 'sender_user_id', 'sender_name', 'source_module',
            'source_ref_id', 'failed_reason', 'sent_at', 'delivered_at',
            'read_at', 'created_at', 'attachments', 'reactions', 'reply_to',
            'is_starred', 'is_forwarded', 'is_pinned', 'pinned_at',
        ]

    def get_is_pinned(self, obj) -> bool:
        return bool(obj.pinned_at)

    def get_is_starred(self, obj) -> bool:
        user_id = self.context.get('_user_id')
        if not user_id:
            return False
        try:
            return any(u.id == user_id for u in obj.starred_by.all())
        except Exception:
            return False

    def get_is_forwarded(self, obj) -> bool:
        return bool(obj.forwarded_from_id)

    def get_sender_name(self, obj) -> str:
        user = getattr(obj, 'sender_user', None)
        if not user:
            return ''
        return (user.get_full_name() or user.username or '').strip()

    def get_failed_reason(self, obj) -> str:
        from apps.communication.application.delivery_error import explain_delivery_failure

        raw = (getattr(obj, 'failed_reason', '') or '').strip()
        if not raw:
            return ''
        return explain_delivery_failure(raw)


class MessageCreateSerializer(serializers.Serializer):
    process_immediately = serializers.BooleanField(default=True)
    text = serializers.CharField(required=False, allow_blank=True, default='')
    message_type = serializers.CharField(required=False, default='TEXT')
    attachment_id = serializers.UUIDField(required=False, allow_null=True)
    reply_to_message_id = serializers.UUIDField(required=False, allow_null=True)


class CampaignPreviewResponseSerializer(serializers.Serializer):
    total_recipients = serializers.IntegerField()
    ogrenci_count = serializers.IntegerField()
    veli_count = serializers.IntegerField()
    personel_count = serializers.IntegerField(required=False, default=0)
    estimated_messages = serializers.IntegerField()
    invalid_phones = serializers.IntegerField()
    attachment_count = serializers.IntegerField(required=False, default=0)
    estimated_cost_usd = serializers.CharField(required=False, allow_blank=True)
    ai_used = serializers.BooleanField(required=False, default=False)
    note = serializers.CharField(required=False, allow_blank=True)
