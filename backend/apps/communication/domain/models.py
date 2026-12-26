"""
İletişim modülü — Domain modelleri
"""
import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone

from .enums import (
    CampaignStatus,
    Channel,
    CommunicationDepartment,
    ConversationEventType,
    ConversationStatus,
    LogDirection,
    MessageDirection,
    MessageStatus,
    MessageType,
    MetaTemplateCategory,
    MetaTemplateStatus,
    MetaTemplateUsage,
    NotificationSendMode,
    RecipientType,
    TemplateCategory,
    TemplateAudienceScope,
    WebhookProcessingStatus,
    WhatsAppAccountScope,
)


class CommunicationChannelConfig(models.Model):
    """Kurum bazlı WhatsApp hesabı (çoklu WABA / hibrit şube+rol kapsamı)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='communication_channel_configs',
        verbose_name='Kurum',
    )
    channel = models.CharField(
        max_length=20,
        choices=Channel.choices,
        default=Channel.WHATSAPP,
        verbose_name='Kanal',
    )
    name = models.CharField(max_length=120, blank=True, default='', verbose_name='Hesap Adı')
    phone_number_id = models.CharField(max_length=64, blank=True, default='', verbose_name='Phone Number ID')
    waba_id = models.CharField(max_length=64, blank=True, default='', verbose_name='WABA ID')
    app_id = models.CharField(
        max_length=64,
        blank=True,
        default='',
        verbose_name='Meta App ID',
        help_text='Open Graph fb:app_id ve şablon medya yükleme için. Boşsa token/env ile çözülür.',
    )
    access_token_encrypted = models.TextField(blank=True, default='', verbose_name='Access Token (encrypted)')
    webhook_verify_token = models.CharField(max_length=128, blank=True, default='', verbose_name='Webhook Verify Token')
    app_secret_encrypted = models.TextField(blank=True, default='', verbose_name='App Secret (encrypted)')
    display_phone = models.CharField(max_length=32, blank=True, default='', verbose_name='Görünen Numara')
    is_active = models.BooleanField(default=False, verbose_name='Aktif')
    is_default = models.BooleanField(default=False, verbose_name='Varsayılan Hesap')
    scope_type = models.CharField(
        max_length=20,
        choices=WhatsAppAccountScope.choices,
        default=WhatsAppAccountScope.ALL_SUBES,
        verbose_name='Şube Kapsamı',
    )
    allowed_subes = models.ManyToManyField(
        'sube.Sube',
        blank=True,
        related_name='whatsapp_accounts',
        verbose_name='İzinli Şubeler',
    )
    allowed_roles = models.ManyToManyField(
        'roller.Role',
        blank=True,
        related_name='whatsapp_accounts',
        verbose_name='İzinli Roller',
    )
    quota_json = models.JSONField(default=dict, blank=True, verbose_name='Kota')
    last_synced_at = models.DateTimeField(null=True, blank=True, verbose_name='Son Senkronizasyon')
    department = models.CharField(
        max_length=32,
        choices=CommunicationDepartment.choices,
        default=CommunicationDepartment.COACHING,
        verbose_name='Departman',
        db_index=True,
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_channel_config'
        verbose_name = 'WhatsApp Hesabı'
        verbose_name_plural = 'WhatsApp Hesapları'
        indexes = [
            models.Index(fields=['kurum', 'channel', 'is_active'], name='comm_cfg_kurum_ch_act_idx'),
            models.Index(fields=['phone_number_id'], name='comm_cfg_phone_number_idx'),
            models.Index(fields=['webhook_verify_token'], name='comm_cfg_verify_tok_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'channel'],
                condition=models.Q(is_default=True),
                name='comm_cfg_kurum_ch_default_uniq',
            ),
            models.UniqueConstraint(
                fields=['phone_number_id'],
                condition=models.Q(is_active=True) & ~models.Q(phone_number_id=''),
                name='comm_cfg_active_phone_uniq',
            ),
        ]

    def __str__(self):
        label = self.name or self.display_phone or self.phone_number_id or str(self.id)
        return f'{self.kurum_id} — {label}'

    def covers_sube(self, sube_id: int | None) -> bool:
        if self.scope_type == WhatsAppAccountScope.ALL_SUBES:
            return True
        if sube_id is None:
            return False
        return self.allowed_subes.filter(id=sube_id).exists()


class ContactIdentity(models.Model):
    """Tekilleştirilmiş telefon kimliği — öğrenci/veli/personel eşlemesi."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='contact_identities',
        verbose_name='Kurum',
    )
    e164 = models.CharField(max_length=20, verbose_name='E.164 Telefon')
    ogrenci = models.ForeignKey(
        'ogrenci.Ogrenci',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='contact_identities',
    )
    veli = models.ForeignKey(
        'ogrenci.OgrenciVeli',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='contact_identities',
    )
    personel = models.ForeignKey(
        'personel.Personel',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='contact_identities',
    )
    kisi = models.ForeignKey(
        'kimlik.Kisi',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='contact_identities',
        verbose_name='Merkezi Kişi',
    )
    is_primary = models.BooleanField(default=True, verbose_name='Birincil')
    verified_at = models.DateTimeField(null=True, blank=True, verbose_name='Doğrulama Zamanı')
    label = models.CharField(max_length=120, blank=True, default='', verbose_name='Etiket')

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_contact_identity'
        verbose_name = 'İletişim Kimliği'
        verbose_name_plural = 'İletişim Kimlikleri'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'e164'],
                name='unique_contact_e164_per_kurum',
            ),
        ]

    def __str__(self):
        return f'{self.e164} ({self.kurum_id})'


# Alias — plan dokümantasyonu uyumu
PhoneIdentity = ContactIdentity


class Conversation(models.Model):
    """Konuşma thread'i."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='conversations',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='conversations',
        verbose_name='Şube',
    )
    channel = models.CharField(
        max_length=20,
        choices=Channel.choices,
        default=Channel.WHATSAPP,
        verbose_name='Kanal',
    )
    channel_config = models.ForeignKey(
        CommunicationChannelConfig,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversations',
        verbose_name='WhatsApp Hesabı',
    )
    contact_phone = models.CharField(max_length=20, verbose_name='İletişim Telefonu')
    contact_type = models.CharField(
        max_length=20,
        choices=RecipientType.choices,
        default=RecipientType.RAW_PHONE,
        verbose_name='Alıcı Tipi',
    )
    contact_identity = models.ForeignKey(
        ContactIdentity,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversations',
    )
    ogrenci = models.ForeignKey(
        'ogrenci.Ogrenci',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversations',
    )
    veli = models.ForeignKey(
        'ogrenci.OgrenciVeli',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversations',
    )
    assigned_coach = models.ForeignKey(
        'coaching.CoachProfile',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='assigned_conversations',
        verbose_name='Atanan Koç',
    )
    claimed_by_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='claimed_conversations',
        verbose_name='Üstlenen Kullanıcı',
    )
    department = models.CharField(
        max_length=32,
        choices=CommunicationDepartment.choices,
        default=CommunicationDepartment.COACHING,
        verbose_name='Departman',
        db_index=True,
    )
    contact_name = models.CharField(max_length=255, blank=True, default='', verbose_name='Kişi Adı')
    status = models.CharField(
        max_length=20,
        choices=ConversationStatus.choices,
        default=ConversationStatus.OPEN,
        verbose_name='Durum',
    )
    subject = models.CharField(max_length=255, blank=True, default='', verbose_name='Konu')
    last_message_at = models.DateTimeField(null=True, blank=True, verbose_name='Son Mesaj')
    last_message_preview = models.CharField(max_length=255, blank=True, default='')
    unread_count_coach = models.PositiveIntegerField(default=0, verbose_name='Koç Okunmamış')
    first_unanswered_at = models.DateTimeField(null=True, blank=True, verbose_name='İlk Cevapsız')
    last_customer_message_at = models.DateTimeField(null=True, blank=True, verbose_name='Son Müşteri Mesajı')
    last_reply_at = models.DateTimeField(null=True, blank=True, verbose_name='Son Kurum Cevabı')
    needs_support_at = models.DateTimeField(null=True, blank=True, verbose_name='Destek Gerekiyor Zamanı')
    archived_at = models.DateTimeField(null=True, blank=True, verbose_name='Arşiv Zamanı')
    deleted_at = models.DateTimeField(null=True, blank=True, verbose_name='Silinme Zamanı')
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='deleted_conversations',
        verbose_name='Silen Kullanıcı',
    )
    claim_version = models.PositiveIntegerField(default=0, verbose_name='Claim Versiyonu')
    tags = models.ManyToManyField(
        'ConversationTag',
        blank=True,
        related_name='conversations',
        verbose_name='Etiketler',
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_conversation'
        verbose_name = 'Konuşma'
        verbose_name_plural = 'Konuşmalar'
        ordering = ['-last_message_at', '-created_at']
        indexes = [
            models.Index(fields=['kurum', 'status']),
            models.Index(fields=['kurum', 'assigned_coach']),
            models.Index(fields=['kurum', 'sube'], name='comm_conv_kurum_sube_idx'),
            models.Index(fields=['kurum', 'department', 'status'], name='comm_conv_dept_status_idx'),
            models.Index(fields=['kurum', 'claimed_by_user'], name='comm_conv_claimed_idx'),
            models.Index(fields=['kurum', 'first_unanswered_at'], name='comm_conv_sla_idx'),
            # Liste sıralaması (kurum + son mesaj) ve numara eşleşmesi (P-08)
            models.Index(fields=['kurum', '-last_message_at'], name='comm_conv_kurum_lastmsg_idx'),
            models.Index(fields=['kurum', 'contact_phone'], name='comm_conv_kurum_phone_idx'),
        ]

    def __str__(self):
        return f'{self.contact_phone} — {self.get_status_display()}'


class ConversationTag(models.Model):
    """Sohbet etiketleri (kurum bazlı)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='conversation_tags',
    )
    slug = models.SlugField(max_length=64)
    name = models.CharField(max_length=80)
    color = models.CharField(max_length=16, blank=True, default='#64748b')
    is_system = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_conversation_tag'
        verbose_name = 'Sohbet Etiketi'
        verbose_name_plural = 'Sohbet Etiketleri'
        constraints = [
            models.UniqueConstraint(fields=['kurum', 'slug'], name='unique_conv_tag_slug_per_kurum'),
        ]

    def __str__(self):
        return self.name


class ConversationUserState(models.Model):
    """Sohbetin kullanıcıya özel durumu — sabitleme ve bildirim susturma.

    Inbox paylaşımlı olduğu için sabitleme/susturma sohbetin kendisine değil,
    kullanıcı-sohbet çiftine yazılır; bir koçun sabitlediği sohbet diğer
    personelin listesini etkilemez.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name='user_states',
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='conversation_states',
    )
    pinned_at = models.DateTimeField(null=True, blank=True, verbose_name='Sabitlenme Zamanı')
    muted_until = models.DateTimeField(null=True, blank=True, verbose_name='Bildirim Susturma Bitişi')
    notif_cleared_at = models.DateTimeField(
        null=True,
        blank=True,
        verbose_name='Bildirim Temizleme',
        help_text='Bu kullanıcı bildirimi kapattı / sohbeti açtı. Yeni mesaj gelince yeniden görünür.',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_conversation_user_state'
        verbose_name = 'Sohbet Kullanıcı Durumu'
        verbose_name_plural = 'Sohbet Kullanıcı Durumları'
        constraints = [
            models.UniqueConstraint(
                fields=['conversation', 'user'],
                name='comm_conv_user_state_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['user', 'pinned_at'], name='comm_conv_state_pin_idx'),
        ]

    def __str__(self):
        return f'{self.user_id} → {self.conversation_id}'


class ConversationNote(models.Model):
    """Müşterinin görmediği kurum içi not."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name='internal_notes',
    )
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        on_delete=models.SET_NULL,
        related_name='conversation_notes',
    )
    body = models.TextField()
    edit_history = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_conversation_note'
        verbose_name = 'İç Not'
        verbose_name_plural = 'İç Notlar'
        ordering = ['-created_at']


class ConversationTransferLog(models.Model):
    """Sohbet devretme geçmişi."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name='transfer_logs',
    )
    from_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversation_transfers_from',
    )
    to_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        on_delete=models.SET_NULL,
        related_name='conversation_transfers_to',
    )
    reason = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_conversation_transfer'
        verbose_name = 'Sohbet Devir'
        verbose_name_plural = 'Sohbet Devirleri'
        ordering = ['-created_at']


class ConversationEvent(models.Model):
    """Sohbet audit / hareket logu."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name='events',
    )
    event_type = models.CharField(max_length=32, choices=ConversationEventType.choices)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='conversation_events',
    )
    meta = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_conversation_event'
        verbose_name = 'Sohbet Olayı'
        verbose_name_plural = 'Sohbet Olayları'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['conversation', 'created_at'], name='comm_evt_conv_created_idx'),
            models.Index(fields=['event_type', 'created_at'], name='comm_evt_type_created_idx'),
        ]


class ConversationRoutingRule(models.Model):
    """Departman bazlı yönlendirme kuralı (konfigüre edilebilir)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='conversation_routing_rules',
    )
    department = models.CharField(
        max_length=32,
        choices=CommunicationDepartment.choices,
        default=CommunicationDepartment.COACHING,
    )
    name = models.CharField(max_length=120)
    is_active = models.BooleanField(default=True)
    priority = models.PositiveSmallIntegerField(default=100)
    # Örn: {"contact_types": ["RAW_PHONE"], "has_coach": false, "queue": "new"}
    conditions = models.JSONField(default=dict, blank=True)
    # Örn: {"queue_behavior": "unclaimed", "notify_roles": ["koc"]}
    actions = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_conversation_routing_rule'
        verbose_name = 'Yönlendirme Kuralı'
        verbose_name_plural = 'Yönlendirme Kuralları'
        ordering = ['priority', 'name']
        indexes = [
            models.Index(fields=['kurum', 'is_active', 'priority'], name='comm_rrule_kurum_act_prio_idx'),
        ]


class MessageTemplateCategory(models.Model):
    """Kurum bazlı özelleştirilebilir şablon kategorileri."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='message_template_categories',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='message_template_categories',
        verbose_name='Şube',
    )
    slug = models.CharField(max_length=32, verbose_name='Slug')
    label = models.CharField(max_length=64, verbose_name='Etiket')
    audience_scope = models.CharField(
        max_length=32,
        choices=TemplateAudienceScope.choices,
        default=TemplateAudienceScope.GENEL,
        verbose_name='Hedef kitle',
        db_index=True,
    )
    sort_order = models.PositiveSmallIntegerField(default=0, verbose_name='Sıra')
    is_active = models.BooleanField(default=True, verbose_name='Aktif')

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_message_template_category'
        verbose_name = 'Şablon Kategorisi'
        verbose_name_plural = 'Şablon Kategorileri'
        ordering = ['sort_order', 'label']
        constraints = [
            models.UniqueConstraint(
                fields=['sube', 'slug'],
                name='comm_template_category_sube_slug_uniq',
            ),
        ]

    def __str__(self):
        return self.label


class MessageTemplate(models.Model):
    """Kurum mesaj şablonu — toplu gönderim stüdyosu."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='message_templates',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='message_templates',
        verbose_name='Şube',
    )
    category = models.CharField(
        max_length=32,
        default=TemplateCategory.OZEL,
        verbose_name='Kategori',
        db_index=True,
    )
    template_group = models.CharField(
        max_length=64,
        blank=True,
        default='',
        verbose_name='Şablon Grubu',
        db_index=True,
        help_text='Bildirim olayı modülü (odev, yoklama:kutuphane). Meta’ya gönderilmez.',
    )
    audience_scope = models.CharField(
        max_length=32,
        choices=TemplateAudienceScope.choices,
        default=TemplateAudienceScope.GENEL,
        verbose_name='Hedef kitle',
        db_index=True,
    )
    name = models.CharField(max_length=200, verbose_name='Şablon Adı')
    body = models.TextField(blank=True, default='', verbose_name='Mesaj Metni')
    # Meta şablonlarıyla aynı yapı — metin başlığı + alt bilgi (serbest gönderimde önizleme / eşleme)
    header_json = models.JSONField(default=dict, blank=True, verbose_name='Başlık')
    footer_text = models.CharField(max_length=60, blank=True, default='', verbose_name='Alt bilgi')
    variables_json = models.JSONField(default=list, blank=True, verbose_name='Değişkenler')
    attachment_ids_json = models.JSONField(default=list, blank=True, verbose_name='Ek ID Listesi')
    # Aynı mesajın Meta onaylı karşılığı. 24 saatlik pencere kapalıyken bu şablon
    # kullanılır; boşsa yalnızca pencere açıkken gönderilebilir.
    meta_template = models.ForeignKey(
        'communication.WhatsAppMetaTemplate',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='app_templates',
        verbose_name='Meta Karşılığı',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='message_templates',
    )
    is_active = models.BooleanField(default=True, verbose_name='Aktif')
    usage_count = models.PositiveIntegerField(default=0, verbose_name='Kullanım Sayısı')
    stats_sent = models.PositiveIntegerField(default=0)
    stats_read = models.PositiveIntegerField(default=0)
    stats_failed = models.PositiveIntegerField(default=0)
    avg_read_seconds = models.PositiveIntegerField(default=0)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_message_template'
        verbose_name = 'Mesaj Şablonu'
        verbose_name_plural = 'Mesaj Şablonları'
        ordering = ['-updated_at']
        indexes = [
            models.Index(fields=['kurum', 'sube'], name='comm_tpl_kurum_sube_idx'),
            models.Index(
                fields=['kurum', 'sube', 'is_active', 'category'],
                name='comm_tpl_k_s_act_cat_idx',
            ),
            models.Index(
                fields=['kurum', 'sube', 'audience_scope', 'is_active'],
                name='comm_tpl_k_s_aud_act_idx',
            ),
        ]

    def __str__(self):
        return self.name


class WhatsAppMetaTemplate(models.Model):
    """Meta WABA message template — named değişken katmanı ile yerel kayıt."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='whatsapp_meta_templates',
        verbose_name='Kurum',
    )
    channel_config = models.ForeignKey(
        CommunicationChannelConfig,
        on_delete=models.CASCADE,
        related_name='meta_templates',
        verbose_name='WhatsApp Hesabı',
    )
    name = models.CharField(max_length=512, verbose_name='Şablon Adı')
    language = models.CharField(max_length=16, default='tr', verbose_name='Dil')
    meta_category = models.CharField(
        max_length=32,
        choices=MetaTemplateCategory.choices,
        default=MetaTemplateCategory.UTILITY,
        verbose_name='Meta Kategori',
        db_index=True,
    )
    status = models.CharField(
        max_length=32,
        choices=MetaTemplateStatus.choices,
        default=MetaTemplateStatus.DRAFT,
        verbose_name='Durum',
        db_index=True,
    )
    usage_scope = models.CharField(
        max_length=16,
        choices=MetaTemplateUsage.choices,
        default=MetaTemplateUsage.ALL,
        verbose_name='Kullanım Alanı',
        db_index=True,
    )
    campaign_audience = models.CharField(
        max_length=16,
        blank=True,
        default='',
        verbose_name='Toplu gönderim kitlesi',
        db_index=True,
        help_text='veli / ogrenci / personel / genel. Boşsa ada göre tahmin edilir.',
    )
    campaign_family = models.CharField(
        max_length=32,
        blank=True,
        default='',
        verbose_name='Toplu gönderim kategorisi',
        db_index=True,
        help_text='duyuru / hatirlatma / bilgilendirme / genel veya özel slug.',
    )
    template_group = models.CharField(
        max_length=64,
        blank=True,
        default='',
        verbose_name='Şablon Grubu',
        db_index=True,
        help_text='Bildirim olayı modülü (odev, yoklama:kutuphane). Meta’ya gönderilmez.',
    )
    meta_template_id = models.CharField(max_length=64, blank=True, default='', verbose_name='Meta Template ID')
    body_named = models.TextField(blank=True, default='', verbose_name='Gövde (named değişkenler)')
    header_json = models.JSONField(default=dict, blank=True, verbose_name='Header')
    footer_text = models.CharField(max_length=60, blank=True, default='', verbose_name='Footer')
    buttons_json = models.JSONField(default=list, blank=True, verbose_name='Butonlar')
    components_json = models.JSONField(default=list, blank=True, verbose_name='Meta Components')
    variable_map_json = models.JSONField(
        default=dict,
        blank=True,
        verbose_name='Değişken eşlemesi (1→ogrenci_ad)',
    )
    example_values_json = models.JSONField(
        default=dict,
        blank=True,
        verbose_name='Meta onay örnekleri',
        help_text='Yalnızca Meta onayına gider ({{mesaj}} vb.). Asıl gönderimde kullanılmaz.',
    )
    rejected_reason = models.CharField(max_length=255, blank=True, default='', verbose_name='Ret nedeni')
    rejected_detail = models.TextField(blank=True, default='', verbose_name='Meta açıklaması')
    last_submitted_at = models.DateTimeField(null=True, blank=True, verbose_name='Son gönderim')
    approved_at = models.DateTimeField(null=True, blank=True, verbose_name='Onay tarihi')
    usage_count = models.PositiveIntegerField(default=0, verbose_name='Kullanım sayısı')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='whatsapp_meta_templates',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_whatsapp_meta_template'
        verbose_name = 'WhatsApp Meta Şablonu'
        verbose_name_plural = 'WhatsApp Meta Şablonları'
        ordering = ['-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['channel_config', 'name', 'language'],
                name='comm_meta_tpl_account_name_lang_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'status'], name='comm_meta_tpl_kurum_status_idx'),
            models.Index(fields=['channel_config', 'status'], name='comm_meta_tpl_acct_status_idx'),
            models.Index(fields=['kurum', 'name', 'language'], name='comm_meta_tpl_k_n_l_idx'),
        ]

    def __str__(self):
        return f'{self.name} ({self.language}) — {self.status}'


class NotificationTemplateBinding(models.Model):
    """
    Bildirim olayı → şablon eşlemesi.

    `sube` ve `channel_config` boş bırakıldığında kayıt o seviyenin varsayılanıdır;
    çözümleme en özelden en genele doğru yapılır (şube+hesap → şube → hesap → kurum).
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='notification_template_bindings',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='notification_template_bindings',
        verbose_name='Şube',
    )
    channel_config = models.ForeignKey(
        CommunicationChannelConfig,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='notification_template_bindings',
        verbose_name='WhatsApp Hesabı',
    )
    event_key = models.CharField(max_length=64, db_index=True, verbose_name='Olay')
    recipient_type = models.CharField(
        max_length=20,
        choices=RecipientType.choices,
        verbose_name='Alıcı Rolü',
    )
    channel = models.CharField(
        max_length=20,
        choices=Channel.choices,
        default=Channel.WHATSAPP,
        verbose_name='Kanal',
    )
    meta_template = models.ForeignKey(
        WhatsAppMetaTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='notification_bindings',
        verbose_name='Meta Şablonu',
    )
    message_template = models.ForeignKey(
        MessageTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='notification_bindings',
        verbose_name='LMS Şablonu',
    )
    send_mode = models.CharField(
        max_length=20,
        choices=NotificationSendMode.choices,
        default=NotificationSendMode.AUTO,
        verbose_name='Gönderim Modu',
    )
    is_active = models.BooleanField(default=True, verbose_name='Aktif')
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='notification_template_bindings',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_notification_template_binding'
        verbose_name = 'Bildirim Şablon Eşlemesi'
        verbose_name_plural = 'Bildirim Şablon Eşlemeleri'
        ordering = ['event_key', 'recipient_type']
        # NULL'lar Postgres'te birbirinden farklı sayıldığı için kapsam
        # kombinasyonlarının her biri ayrı koşullu kısıt olarak tanımlanır.
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'event_key', 'recipient_type', 'channel'],
                condition=models.Q(sube__isnull=True, channel_config__isnull=True),
                name='comm_notif_binding_kurum_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'sube', 'event_key', 'recipient_type', 'channel'],
                condition=models.Q(sube__isnull=False, channel_config__isnull=True),
                name='comm_notif_binding_sube_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'channel_config', 'event_key', 'recipient_type', 'channel'],
                condition=models.Q(sube__isnull=True, channel_config__isnull=False),
                name='comm_notif_binding_account_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'sube', 'channel_config', 'event_key', 'recipient_type', 'channel'],
                condition=models.Q(sube__isnull=False, channel_config__isnull=False),
                name='comm_notif_binding_full_uniq',
            ),
        ]
        indexes = [
            models.Index(
                fields=['kurum', 'event_key', 'recipient_type'],
                name='comm_notif_bind_lookup_idx',
            ),
        ]

    def __str__(self):
        return f'{self.event_key} → {self.recipient_type}'


class CampaignAttachment(models.Model):
    """Kampanya öncesi yüklenen ek dosya."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='campaign_attachments',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='campaign_attachments',
        verbose_name='Şube',
    )
    file = models.FileField(upload_to='communication/campaign_attachments/%Y/%m/', blank=True)
    mime_type = models.CharField(max_length=128, blank=True, default='')
    original_name = models.CharField(max_length=255, blank=True, default='')
    file_size = models.PositiveIntegerField(default=0)
    provider_media_id = models.CharField(
        max_length=128, blank=True, default='', verbose_name='Meta Media ID',
    )
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='campaign_attachments',
    )

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_campaign_attachment'
        verbose_name = 'Kampanya Eki'
        verbose_name_plural = 'Kampanya Ekleri'
        indexes = [
            models.Index(fields=['kurum', 'sube'], name='comm_att_kurum_sube_idx'),
        ]

    def __str__(self):
        return self.original_name or str(self.id)


class OutboundCampaign(models.Model):
    """Toplu gönderim kampanyası."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='outbound_campaigns',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='outbound_campaigns',
        verbose_name='Şube',
    )
    channel = models.CharField(
        max_length=20,
        choices=Channel.choices,
        default=Channel.WHATSAPP,
    )
    channel_config = models.ForeignKey(
        CommunicationChannelConfig,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='campaigns',
        verbose_name='WhatsApp Hesabı',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='communication_campaigns',
    )
    title = models.CharField(max_length=200, blank=True, default='')
    body_template = models.TextField(blank=True, default='')
    template = models.ForeignKey(
        MessageTemplate,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='campaigns',
        verbose_name='Mesaj Şablonu',
    )
    status = models.CharField(
        max_length=20,
        choices=CampaignStatus.choices,
        default=CampaignStatus.DRAFT,
    )
    recipient_filter_json = models.JSONField(default=dict, blank=True)
    preview_stats_json = models.JSONField(default=dict, blank=True)
    replied_count = models.PositiveIntegerField(default=0, verbose_name='Yanıt Sayısı')
    send_options_json = models.JSONField(default=dict, blank=True)
    repeat_rule_json = models.JSONField(default=dict, blank=True)
    scheduled_at = models.DateTimeField(null=True, blank=True, verbose_name='Zamanlanmış Gönderim')
    estimated_cost_usd = models.DecimalField(
        max_digits=10,
        decimal_places=6,
        default=0,
        verbose_name='Tahmini Maliyet (USD)',
    )
    total_recipients = models.PositiveIntegerField(default=0)
    sent_count = models.PositiveIntegerField(default=0)
    delivered_count = models.PositiveIntegerField(default=0)
    read_count = models.PositiveIntegerField(default=0)
    failed_count = models.PositiveIntegerField(default=0)
    # Parçalı materialize ilerlemesi: kaç alıcı için Message/kuyruk üretildi.
    materialized_count = models.PositiveIntegerField(default=0)
    # İstemcinin ürettiği idempotency anahtarı — aynı anahtarla ikinci POST
    # yeni kampanya açmaz, mevcut olanı döndürür (çift tık / ağ kopması).
    client_token = models.CharField(max_length=64, blank=True, default='')
    # Kullanıcı iptal istedi; kilitli (gönderimdeki) kayıtlar worker'da kontrol edilir.
    cancel_requested_at = models.DateTimeField(null=True, blank=True)
    # Teslimat satırları arşive taşındığında damgalanır (saklama politikası).
    deliveries_archived_at = models.DateTimeField(null=True, blank=True)
    attachments = models.ManyToManyField(
        CampaignAttachment,
        blank=True,
        related_name='campaigns',
        verbose_name='Ekler',
    )

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_outbound_campaign'
        verbose_name = 'Giden Kampanya'
        verbose_name_plural = 'Giden Kampanyalar'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['kurum', 'sube'], name='comm_camp_kurum_sube_idx'),
            models.Index(fields=['kurum', '-created_at'], name='comm_camp_kurum_created_idx'),
            models.Index(fields=['kurum', 'status'], name='comm_camp_kurum_status_idx'),
            # Zamanlanmış kampanya taraması ve arşiv komutu
            models.Index(fields=['status', 'scheduled_at'], name='comm_camp_status_sched_idx'),
            models.Index(fields=['status', 'updated_at', 'deliveries_archived_at'], name='comm_camp_arch_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'client_token'],
                condition=models.Q(client_token__gt=''),
                name='comm_camp_client_token_uniq',
            ),
        ]

    def __str__(self):
        return self.title or str(self.id)


class Message(models.Model):
    """Tek mesaj kaydı."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    conversation = models.ForeignKey(
        Conversation,
        on_delete=models.CASCADE,
        related_name='messages',
    )
    campaign = models.ForeignKey(
        OutboundCampaign,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='messages',
    )
    direction = models.CharField(max_length=10, choices=MessageDirection.choices)
    message_type = models.CharField(
        max_length=20,
        choices=MessageType.choices,
        default=MessageType.TEXT,
    )
    body = models.TextField(blank=True, default='')
    status = models.CharField(
        max_length=20,
        choices=MessageStatus.choices,
        default=MessageStatus.PENDING,
    )
    provider_message_id = models.CharField(max_length=128, blank=True, default='', db_index=True)
    sender_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='sent_communication_messages',
    )
    source_module = models.CharField(max_length=50, blank=True, default='')
    source_ref_id = models.CharField(max_length=64, blank=True, default='')
    # Kuyruk kaydı gönderimden sonra silinir. Tekrar gönder, şablon adı ve
    # değişkenleri buradan okur; aksi halde PDF başlığı düşer, yalnız metin gider.
    send_options = models.JSONField(default=dict, blank=True)
    failed_reason = models.TextField(blank=True, default='')
    sent_at = models.DateTimeField(null=True, blank=True)
    delivered_at = models.DateTimeField(null=True, blank=True)
    read_at = models.DateTimeField(null=True, blank=True)
    reply_to = models.ForeignKey(
        'self',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='replies',
        verbose_name='Yanıtlanan mesaj',
    )
    forwarded_from = models.ForeignKey(
        'self',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='forwards',
        verbose_name='İletilen mesaj',
    )
    starred_by = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name='starred_messages',
        verbose_name='Yıldızlayanlar',
    )
    deleted_at = models.DateTimeField(null=True, blank=True, verbose_name='Silinme Zamanı')
    deleted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='deleted_messages',
        verbose_name='Silen Kullanıcı',
    )
    # Sabitleme sohbet geneline aittir (yıldızlama kişiseldir): sohbeti gören
    # herkes aynı sabitlenmiş mesajı üstte görür.
    pinned_at = models.DateTimeField(null=True, blank=True, verbose_name='Sabitlenme Zamanı')
    pinned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='pinned_messages',
        verbose_name='Sabitleyen Kullanıcı',
    )

    # Gelen mesajda Meta'nın gönderdiği zaman damgası yazılır; sıralama sunucuya
    # ulaşma anına değil mesajın gerçek zamanına göre yapılır (M-09).
    created_at = models.DateTimeField(default=timezone.now, editable=False, db_index=False)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_message'
        verbose_name = 'Mesaj'
        verbose_name_plural = 'Mesajlar'
        ordering = ['created_at']
        indexes = [
            models.Index(
                fields=['conversation', '-created_at'],
                name='comm_msg_conv_created_idx',
            ),
            # Kampanya sayaçları ve teslimat listesi (status filtreli sayımlar)
            models.Index(fields=['campaign', 'status'], name='comm_msg_camp_status_idx'),
            # Kampanya yanıt (replied) alt sorgusu
            models.Index(fields=['conversation', 'direction', 'created_at'], name='comm_msg_conv_dir_cr_idx'),
            # Özet & SLA günlük/trend/hata sorguları
            models.Index(fields=['direction', 'created_at'], name='comm_msg_dir_created_idx'),
            models.Index(fields=['status', 'created_at'], name='comm_msg_status_created_idx'),
        ]
        constraints = [
            # Aynı Meta mesaj kimliği iki kez yazılamaz — webhook tekrarı /
            # eşzamanlı teslim tek kayıt üretir (B-01).
            models.UniqueConstraint(
                fields=['provider_message_id'],
                condition=models.Q(provider_message_id__gt=''),
                name='comm_msg_provider_id_uniq',
            ),
        ]

    def __str__(self):
        return f'{self.direction} — {self.status}'


class MessageReaction(models.Model):
    """Mesaja emoji reaksiyonu."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    message = models.ForeignKey(
        Message,
        on_delete=models.CASCADE,
        related_name='reactions',
    )
    emoji = models.CharField(max_length=16, verbose_name='Emoji')
    reacted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='message_reactions',
    )
    provider_message_id = models.CharField(max_length=128, blank=True, default='')

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_message_reaction'
        verbose_name = 'Mesaj Reaksiyonu'
        verbose_name_plural = 'Mesaj Reaksiyonları'
        constraints = [
            models.UniqueConstraint(
                fields=['message', 'reacted_by'],
                name='comm_message_reaction_user_uniq',
            ),
        ]

    def __str__(self):
        return f'{self.emoji} on {self.message_id}'


class MessageStatusEvent(models.Model):
    """Mesaj durum geçmişi — webhook idempotency."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    message = models.ForeignKey(
        Message,
        on_delete=models.CASCADE,
        related_name='status_events',
    )
    status = models.CharField(max_length=20, choices=MessageStatus.choices)
    provider_event_id = models.CharField(max_length=128, blank=True, default='')
    occurred_at = models.DateTimeField(verbose_name='Olay Zamanı')
    raw_payload = models.JSONField(default=dict, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_message_status_event'
        verbose_name = 'Mesaj Durum Olayı'
        verbose_name_plural = 'Mesaj Durum Olayları'
        constraints = [
            models.UniqueConstraint(
                fields=['message', 'status', 'provider_event_id'],
                name='unique_message_status_event',
            ),
        ]

    def __str__(self):
        return f'{self.message_id} → {self.status}'


class MessageAttachment(models.Model):
    """Mesaj eki."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    message = models.ForeignKey(
        Message,
        on_delete=models.CASCADE,
        related_name='attachments',
    )
    file = models.FileField(upload_to='communication/attachments/%Y/%m/', blank=True)
    mime_type = models.CharField(max_length=128, blank=True, default='')
    original_name = models.CharField(max_length=255, blank=True, default='')
    file_size = models.PositiveIntegerField(default=0)
    provider_media_id = models.CharField(max_length=128, blank=True, default='')

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_message_attachment'
        verbose_name = 'Mesaj Eki'
        verbose_name_plural = 'Mesaj Ekleri'

    def __str__(self):
        return self.original_name or str(self.id)


class OutboundQueueItem(models.Model):
    """Giden mesaj kuyruk kaydı."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='communication_queue_items',
    )
    campaign = models.ForeignKey(
        OutboundCampaign,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='queue_items',
    )
    message = models.OneToOneField(
        Message,
        on_delete=models.CASCADE,
        related_name='queue_item',
    )
    priority = models.PositiveSmallIntegerField(default=100)
    attempt_count = models.PositiveSmallIntegerField(default=0)
    max_attempts = models.PositiveSmallIntegerField(default=5)
    next_attempt_at = models.DateTimeField(verbose_name='Sonraki Deneme')
    locked_at = models.DateTimeField(null=True, blank=True)
    # Kilidi alan işleyici (host:pid:token) — iki işleyicinin aynı kaydı
    # göndermesini engeller (B-04).
    locked_by = models.CharField(max_length=64, blank=True, default='')
    # Sağlayıcı (Meta) çağrısı başlatıldığı an. Süreç bu noktadan sonra düşerse
    # gönderim belirsizdir: bayat kilit devralımında yeniden GÖNDERİLMEZ,
    # "belirsiz" gerekçesiyle FAILED yapılır (çift teslim önlenir).
    provider_call_started_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True, default='')
    # Kampanya dışı şablon gönderimi: template_name, template_language,
    # channel_config_id, template_context (hafta_no, odev_baslik, …)
    send_options = models.JSONField(default=dict, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_outbound_queue_item'
        verbose_name = 'Giden Kuyruk Kaydı'
        verbose_name_plural = 'Giden Kuyruk Kayıtları'
        ordering = ['priority', 'next_attempt_at']
        indexes = [
            models.Index(fields=['next_attempt_at', 'locked_at']),
            # Kuyruk izleme sayfası: kurum bazlı liste ve sayımlar
            models.Index(fields=['kurum', '-created_at'], name='comm_queue_kurum_created_idx'),
            # Worker çekimi ve kampanya iptal/temizlik taraması
            models.Index(fields=['priority', 'next_attempt_at', 'locked_at'], name='comm_queue_prio_next_lck_idx'),
            models.Index(fields=['campaign', 'locked_at'], name='comm_queue_camp_lck_idx'),
        ]

    def __str__(self):
        return f'Queue {self.message_id} (attempt {self.attempt_count})'


class CommunicationLog(models.Model):
    """API / webhook audit log."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='communication_logs',
    )
    direction = models.CharField(max_length=10, choices=LogDirection.choices)
    endpoint = models.CharField(max_length=255, blank=True, default='')
    http_status = models.PositiveSmallIntegerField(null=True, blank=True)
    request_body = models.TextField(blank=True, default='')
    response_body = models.TextField(blank=True, default='')
    error = models.TextField(blank=True, default='')
    duration_ms = models.PositiveIntegerField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_log'
        verbose_name = 'İletişim Logu'
        verbose_name_plural = 'İletişim Logları'
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.direction} {self.endpoint} ({self.http_status})'


class RawWebhookEvent(models.Model):
    """Ham Meta webhook payload — debug ve replay."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='raw_webhook_events',
    )
    phone_number_id = models.CharField(max_length=64, blank=True, default='')
    event_type = models.CharField(max_length=64, blank=True, default='')
    provider_message_id = models.CharField(max_length=128, blank=True, default='', db_index=True)
    payload = models.JSONField(default=dict)
    signature_valid = models.BooleanField(default=False)
    processing_status = models.CharField(
        max_length=20,
        choices=WebhookProcessingStatus.choices,
        default=WebhookProcessingStatus.PENDING,
    )
    processing_error = models.TextField(blank=True, default='')
    processed_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_raw_webhook_event'
        verbose_name = 'Ham Webhook Olayı'
        verbose_name_plural = 'Ham Webhook Olayları'
        ordering = ['-created_at']
        indexes = [
            # Saklama temizliği (purge_communication_logs) ve kurum bazlı inceleme
            models.Index(fields=['kurum', 'created_at'], name='comm_rawwh_kurum_created_idx'),
        ]

    def __str__(self):
        return f'{self.event_type} — {self.processing_status}'


class CampaignDeliveryArchive(models.Model):
    """Tamamlanmış kampanyanın teslimat satırlarının arşivi (saklama politikası).

    `archive_campaign_deliveries` komutu N gün önce biten kampanyaların
    teslimat bilgisini (alıcı, telefon, durum, zaman damgaları, hata) JSON
    olarak buraya alır ve hacmi asıl yaratan `MessageStatusEvent` satırlarını
    siler. Mesajlar (sohbet geçmişi) varsayılan olarak korunur. Arşiv satırı
    da ikinci bir eşikten sonra silinir.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='campaign_delivery_archives',
    )
    campaign = models.OneToOneField(
        OutboundCampaign,
        on_delete=models.CASCADE,
        related_name='delivery_archive',
    )
    # [{id, contact_name, phone, contact_type, status, failed_reason, sent_at, delivered_at, read_at}]
    rows = models.JSONField(default=list, blank=True)
    row_count = models.PositiveIntegerField(default=0)
    status_events_deleted = models.PositiveIntegerField(default=0)
    messages_deleted = models.PositiveIntegerField(default=0)
    archived_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_campaign_delivery_archive'
        verbose_name = 'Kampanya Teslimat Arşivi'
        verbose_name_plural = 'Kampanya Teslimat Arşivleri'
        ordering = ['-archived_at']
        indexes = [
            models.Index(fields=['kurum', 'archived_at'], name='comm_cdarch_kurum_archived_idx'),
        ]

    def __str__(self):
        return f'Arşiv {self.campaign_id} ({self.row_count})'


class BirthdayMediaAsset(models.Model):
    """Doğum günü WhatsApp görsel havuzu — gönderimde biri seçilir."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='birthday_media_assets',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='birthday_media_assets',
        verbose_name='Şube',
    )
    file = models.FileField(upload_to='communication/birthday/%Y/%m/')
    mime_type = models.CharField(max_length=128, blank=True, default='')
    original_name = models.CharField(max_length=255, blank=True, default='')
    file_size = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True, verbose_name='Aktif')
    sort_order = models.PositiveIntegerField(default=0, verbose_name='Sıra')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='birthday_media_uploads',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_birthday_media'
        verbose_name = 'Doğum Günü Görseli'
        verbose_name_plural = 'Doğum Günü Görselleri'
        ordering = ['sort_order', '-created_at']
        indexes = [
            models.Index(fields=['kurum', 'sube', 'is_active'], name='comm_bday_media_scope_idx'),
        ]

    def __str__(self):
        return self.original_name or str(self.id)


class BirthdayWishLog(models.Model):
    """Aynı öğrenciye aynı yıl ikinci kez doğum günü mesajı gitmesin."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='birthday_wish_logs',
    )
    ogrenci = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='birthday_wish_logs',
    )
    year = models.PositiveIntegerField(verbose_name='Yıl')
    media_asset = models.ForeignKey(
        BirthdayMediaAsset,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='wish_logs',
    )
    message = models.ForeignKey(
        Message,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='birthday_wish_logs',
    )
    status = models.CharField(max_length=32, default='queued', verbose_name='Durum')
    detail = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_birthday_wish_log'
        verbose_name = 'Doğum Günü Gönderim Logu'
        verbose_name_plural = 'Doğum Günü Gönderim Logları'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'ogrenci', 'year'],
                name='comm_bday_wish_unique_year',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'year'], name='comm_bday_wish_kurum_year_idx'),
        ]

    def __str__(self):
        return f'{self.ogrenci_id} — {self.year}'


class NotificationStaffRecipient(models.Model):
    """Olay bazlı personel alıcı seçimi (ör. kayıt sözleşmesi yöneticileri)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='notification_staff_recipients',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='notification_staff_recipients',
        verbose_name='Şube',
    )
    event_key = models.CharField(max_length=64, db_index=True, verbose_name='Olay')
    personel = models.ForeignKey(
        'personel.Personel',
        on_delete=models.CASCADE,
        related_name='notification_staff_recipients',
        verbose_name='Personel',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_notification_staff_recipient'
        verbose_name = 'Bildirim Personel Alıcısı'
        verbose_name_plural = 'Bildirim Personel Alıcıları'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'event_key', 'personel'],
                condition=models.Q(sube__isnull=True),
                name='comm_staff_rcpt_kurum_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'sube', 'event_key', 'personel'],
                condition=models.Q(sube__isnull=False),
                name='comm_staff_rcpt_sube_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'event_key'], name='comm_staff_rcpt_lookup_idx'),
        ]

    def __str__(self):
        return f'{self.event_key} → {self.personel_id}'


class NotificationAutoSchedule(models.Model):
    """Olay bazlı otomatik gönderim saati (ör. gün sonu raporları)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='notification_auto_schedules',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='notification_auto_schedules',
        verbose_name='Şube',
    )
    event_key = models.CharField(max_length=64, db_index=True, verbose_name='Olay')
    is_enabled = models.BooleanField(default=False, verbose_name='Otomatik gönderim')
    report_kinds = models.CharField(
        max_length=16,
        default='ozet',
        verbose_name='Otomatik rapor',
        help_text='ozet | detay | ikisi',
    )
    send_time = models.TimeField(default='18:00', verbose_name='Gönderim saati')
    last_sent_on = models.DateField(
        null=True, blank=True, verbose_name='Son gönderilen rapor tarihi',
    )
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='notification_auto_schedules',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_notification_auto_schedule'
        verbose_name = 'Bildirim Otomatik Zamanlama'
        verbose_name_plural = 'Bildirim Otomatik Zamanlamalar'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'event_key'],
                condition=models.Q(sube__isnull=True),
                name='comm_auto_sched_kurum_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum', 'sube', 'event_key'],
                condition=models.Q(sube__isnull=False),
                name='comm_auto_sched_sube_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['event_key', 'is_enabled'], name='comm_auto_sched_due_idx'),
        ]

    def __str__(self):
        return f'{self.event_key} {self.send_time} enabled={self.is_enabled}'


class SavedAudience(models.Model):
    """Kullanıcının kaydettiği dinamik kitle kuralları (liste değil, filtre ağacı)."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='saved_audiences',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='saved_audiences',
        verbose_name='Şube',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='saved_audiences',
        verbose_name='Oluşturan',
    )
    name = models.CharField(max_length=160, verbose_name='Kitle adı')
    description = models.CharField(max_length=300, blank=True, default='', verbose_name='Açıklama')
    query_json = models.JSONField(default=dict, blank=True, verbose_name='Kitle kuralları')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_saved_audience'
        verbose_name = 'Kayıtlı Kitle'
        verbose_name_plural = 'Kayıtlı Kitleler'
        ordering = ['-updated_at']
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'created_by', 'name'],
                name='comm_saved_aud_user_name_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'created_by'], name='comm_saved_aud_user_idx'),
        ]

    def __str__(self):
        return self.name


class GoogleContactsAccountType(models.TextChoices):
    CENTRAL = 'central', 'Merkez'
    COACH = 'coach', 'Koç'
    BRANCH = 'branch', 'Şube'


class GoogleContactSubject(models.TextChoices):
    OGRENCI = 'ogrenci', 'Öğrenci'
    VELI = 'veli', 'Veli'
    VELI_LEGACY = 'veli_legacy', 'Veli (eski alan)'
    PERSONEL = 'personel', 'Personel'


class GoogleContactSyncStatus(models.TextChoices):
    PENDING = 'pending', 'Bekliyor'
    SYNCED = 'synced', 'Güncel'
    FAILED = 'failed', 'Hatalı'
    PENDING_DELETE = 'pending_delete', 'Silinecek'


class GoogleContactsAccount(models.Model):
    """Kurumun Google Kişiler hesabı.

    Şimdilik merkez hesap kullanılır. account_type / sube / user alanları
    ileride koç veya şube hesabı bağlamak için durur; kişi eşlemesi hesaba göredir.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='google_contacts_accounts',
        verbose_name='Kurum',
    )
    email = models.EmailField(verbose_name='Google hesabı')
    google_sub = models.CharField(max_length=64, blank=True, default='', verbose_name='Google kullanıcı no')
    account_type = models.CharField(
        max_length=20,
        choices=GoogleContactsAccountType.choices,
        default=GoogleContactsAccountType.CENTRAL,
        verbose_name='Hesap türü',
    )
    is_default = models.BooleanField(default=False, verbose_name='Varsayılan')
    is_active = models.BooleanField(default=True, verbose_name='Aktif')
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='google_contacts_accounts',
        verbose_name='Koç kullanıcısı',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='google_contacts_accounts',
        verbose_name='Şube',
    )
    access_token_encrypted = models.TextField(blank=True, default='')
    refresh_token_encrypted = models.TextField(blank=True, default='')
    token_expires_at = models.DateTimeField(null=True, blank=True)
    scopes = models.CharField(max_length=500, blank=True, default='')
    student_group_resource = models.CharField(max_length=160, blank=True, default='')
    parent_group_resource = models.CharField(max_length=160, blank=True, default='')
    group_resources = models.JSONField(default=dict, blank=True)
    last_synced_at = models.DateTimeField(null=True, blank=True, verbose_name='Son senkronizasyon')
    last_sync_error = models.TextField(blank=True, default='')
    last_sync_stats = models.JSONField(default=dict, blank=True)
    connected_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='google_contacts_connected',
        verbose_name='Bağlayan',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_google_contacts_account'
        verbose_name = 'Google Kişiler Hesabı'
        verbose_name_plural = 'Google Kişiler Hesapları'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum', 'email'],
                name='comm_gcontact_acct_email_uniq',
            ),
            models.UniqueConstraint(
                fields=['kurum'],
                condition=models.Q(is_default=True, is_active=True),
                name='comm_gcontact_acct_default_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['kurum', 'is_active'], name='comm_gcontact_acct_act_idx'),
        ]

    def __str__(self):
        return f'{self.email} ({self.kurum_id})'


class GoogleContactMapping(models.Model):
    """Öğrenci/veli ile Google kişi kaydının eşlemesi. Güncelleme mükerrer açmaz."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        GoogleContactsAccount,
        on_delete=models.CASCADE,
        related_name='mappings',
    )
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='google_contact_mappings',
    )
    subject_type = models.CharField(max_length=20, choices=GoogleContactSubject.choices)
    ogrenci = models.ForeignKey(
        'ogrenci.Ogrenci',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='google_contact_mappings',
    )
    veli = models.ForeignKey(
        'ogrenci.OgrenciVeli',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='google_contact_mappings',
    )
    personel = models.ForeignKey(
        'personel.Personel',
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name='google_contact_mappings',
    )
    resource_name = models.CharField(max_length=160, blank=True, default='')
    etag = models.CharField(max_length=255, blank=True, default='')
    phone_e164 = models.CharField(max_length=20, blank=True, default='')
    display_name = models.CharField(max_length=300, blank=True, default='')
    content_hash = models.CharField(max_length=64, blank=True, default='')
    status = models.CharField(
        max_length=20,
        choices=GoogleContactSyncStatus.choices,
        default=GoogleContactSyncStatus.PENDING,
    )
    last_error = models.TextField(blank=True, default='')
    last_synced_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_google_contact_mapping'
        verbose_name = 'Google Kişi Eşlemesi'
        verbose_name_plural = 'Google Kişi Eşlemeleri'
        constraints = [
            models.UniqueConstraint(
                fields=['account', 'ogrenci'],
                condition=models.Q(subject_type=GoogleContactSubject.OGRENCI),
                name='comm_gcontact_map_ogr_uniq',
            ),
            models.UniqueConstraint(
                fields=['account', 'veli'],
                condition=models.Q(subject_type=GoogleContactSubject.VELI),
                name='comm_gcontact_map_veli_uniq',
            ),
            models.UniqueConstraint(
                fields=['account', 'ogrenci'],
                condition=models.Q(subject_type=GoogleContactSubject.VELI_LEGACY),
                name='comm_gcontact_map_leg_uniq',
            ),
            models.UniqueConstraint(
                fields=['account', 'personel'],
                condition=models.Q(subject_type=GoogleContactSubject.PERSONEL),
                name='comm_gcontact_map_per_uniq',
            ),
        ]
        indexes = [
            models.Index(fields=['account', 'status'], name='comm_gcontact_map_status_idx'),
        ]

    def __str__(self):
        return f'{self.subject_type} {self.display_name or self.pk}'


class GoogleContactRemoval(models.Model):
    """Kayıt silindikten sonra Google tarafındaki kişiyi kaldırmak için kuyruk."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        GoogleContactsAccount,
        on_delete=models.CASCADE,
        related_name='removals',
    )
    resource_name = models.CharField(max_length=160)
    attempts = models.PositiveSmallIntegerField(default=0)
    last_error = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'comm_google_contact_removal'
        verbose_name = 'Google Kişi Silme'
        verbose_name_plural = 'Google Kişi Silmeleri'
        indexes = [
            models.Index(fields=['account', 'created_at'], name='comm_gcontact_rm_acct_idx'),
        ]


class GoogleContactsAppCredential(models.Model):
    """Kurumun Google Cloud OAuth istemcisi. Sır şifreli tutulur."""

    kurum = models.OneToOneField(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='google_contacts_app',
        verbose_name='Kurum',
    )
    client_id = models.CharField(max_length=255, blank=True, default='')
    client_secret_encrypted = models.TextField(blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'comm_google_contacts_app'
        verbose_name = 'Google Kişiler İstemcisi'
        verbose_name_plural = 'Google Kişiler İstemcileri'

    def __str__(self):
        return f'{self.kurum_id} {self.client_id}'
