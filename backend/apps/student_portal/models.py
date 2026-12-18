from django.conf import settings
from django.db.models import Q
from django.db import models
import uuid


class StudentPortalAccount(models.Model):
    """
    Öğrenci ile Django User arasındaki izole portal hesap bağı.
    Mevcut `ogrenci` tablosuna dokunmadan çoklu kurum güvenli eşleme sağlar.
    """

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='student_portal_account',
        verbose_name='Kullanıcı',
    )
    ogrenci = models.OneToOneField(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_account',
        verbose_name='Öğrenci',
    )
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='student_portal_accounts',
        verbose_name='Kurum',
    )
    is_enabled = models.BooleanField(
        'Portal Erişimi Açık',
        default=True,
    )
    preferences = models.JSONField(
        'Portal Tercihleri',
        default=dict,
        blank=True,
    )
    achievement_goal_codes = models.JSONField(default=list, blank=True)
    area_league_opt_in = models.BooleanField(null=True, default=None, blank=True)
    read_announcement_ids = models.JSONField(
        'Okunan Duyuru Kimlikleri',
        default=list,
        blank=True,
    )
    last_seen_at = models.DateTimeField(
        'Son Görülme',
        null=True,
        blank=True,
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_student_portal_accounts',
        verbose_name='Oluşturan',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'student_portal_account'
        verbose_name = 'Öğrenci Portal Hesabı'
        verbose_name_plural = 'Öğrenci Portal Hesapları'
        indexes = [
            models.Index(fields=['kurum', 'is_enabled'], name='spa_kurum_enabled_idx'),
        ]

    def __str__(self):
        return f'{self.ogrenci} ({self.user.username})'


class StudentCoachMessage(models.Model):
    """
    Öğrenci portalı üzerinden öğrenci <-> birincil koç çift yönlü mesajlaşma kaydı.
    Meta WhatsApp kuyruğundan tamamen bağımsız ve izoledir.
    """

    class SenderKind(models.TextChoices):
        STUDENT = 'student', 'Öğrenci'
        COACH = 'coach', 'Koç'

    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='student_coach_messages',
        verbose_name='Kurum',
    )
    sube = models.ForeignKey(
        'sube.Sube',
        on_delete=models.CASCADE,
        related_name='student_coach_messages',
        verbose_name='Şube',
    )
    student = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_coach_messages',
        verbose_name='Öğrenci',
    )
    coach = models.ForeignKey(
        'coaching.CoachProfile',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='portal_student_messages',
        verbose_name='Koç',
    )
    sender_kind = models.CharField(
        'Gönderen Türü',
        max_length=16,
        choices=SenderKind.choices,
    )
    sender_user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='sent_student_portal_messages',
        verbose_name='Gönderen Kullanıcı',
    )
    body = models.TextField('Mesaj')
    read_by_student_at = models.DateTimeField('Öğrenci Okuma Zamanı', null=True, blank=True)
    read_by_coach_at = models.DateTimeField('Koç Okuma Zamanı', null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'student_portal_coach_message'
        verbose_name = 'Öğrenci-Koç Portal Mesajı'
        verbose_name_plural = 'Öğrenci-Koç Portal Mesajları'
        ordering = ['created_at', 'id']
        indexes = [
            models.Index(fields=['student', 'created_at'], name='spcm_student_created_idx'),
            models.Index(fields=['coach', 'read_by_coach_at'], name='spcm_coach_unread_idx'),
            models.Index(fields=['student', 'read_by_student_at'], name='spcm_student_unread_idx'),
        ]

    def __str__(self):
        return f'{self.student} [{self.sender_kind}]: {self.body[:40]}'


class StudentFocusSession(models.Model):
    """Server-timed, tenant-scoped focus session."""

    class ContextType(models.TextChoices):
        GENERAL = 'general', 'Genel'
        STUDY_BLOCK = 'study_block', 'Çalışma Bloğu'
        HOMEWORK_TASK = 'homework_task', 'Ödev Görevi'

    class Status(models.TextChoices):
        ACTIVE = 'active', 'Aktif'
        FINISHED = 'finished', 'Tamamlandı'
        CANCELLED = 'cancelled', 'İptal Edildi'

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    account = models.ForeignKey(
        StudentPortalAccount,
        on_delete=models.CASCADE,
        related_name='focus_sessions',
    )
    student = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_focus_sessions',
    )
    kurum = models.ForeignKey('kurum.Kurum', on_delete=models.CASCADE)
    sube = models.ForeignKey('sube.Sube', on_delete=models.CASCADE)
    egitim_yili = models.ForeignKey('egitim_yili.EgitimYili', on_delete=models.CASCADE)
    context_type = models.CharField(max_length=24, choices=ContextType.choices)
    context_id = models.PositiveBigIntegerField(null=True, blank=True)
    mode = models.CharField(max_length=32)
    target_minutes = models.PositiveSmallIntegerField()
    started_at = models.DateTimeField()
    finished_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.ACTIVE)
    verified_minutes = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'student_portal_focus_session'
        indexes = [
            models.Index(fields=['student', 'started_at'], name='spfs_student_started_idx'),
            models.Index(fields=['kurum', 'sube', 'started_at'], name='spfs_scope_started_idx'),
            models.Index(fields=['account', 'status'], name='spfs_account_status_idx'),
            models.Index(fields=['context_type', 'context_id'], name='spfs_context_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['account'],
                condition=Q(status='active'),
                name='spfs_one_active_per_account',
            ),
            models.CheckConstraint(
                check=Q(target_minutes__gte=1) & Q(target_minutes__lte=180),
                name='spfs_target_valid',
            ),
            models.CheckConstraint(
                check=Q(verified_minutes__gte=0) & Q(verified_minutes__lte=600),
                name='spfs_verified_valid',
            ),
            models.CheckConstraint(
                check=(
                    Q(context_type='general', context_id__isnull=True)
                    | Q(context_type__in=['study_block', 'homework_task'], context_id__isnull=False)
                ),
                name='spfs_context_valid',
            ),
        ]


class StudentMissionCompletion(models.Model):
    """One immutable completion record per student mission day."""

    account = models.ForeignKey(
        StudentPortalAccount,
        on_delete=models.CASCADE,
        related_name='mission_completions',
    )
    student = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_mission_completions',
    )
    kurum = models.ForeignKey('kurum.Kurum', on_delete=models.CASCADE)
    sube = models.ForeignKey('sube.Sube', on_delete=models.CASCADE)
    egitim_yili = models.ForeignKey('egitim_yili.EgitimYili', on_delete=models.CASCADE)
    mission_code = models.CharField(max_length=64)
    mission_date = models.DateField()
    threshold_minutes = models.PositiveSmallIntegerField()
    verified_minutes = models.PositiveSmallIntegerField()
    completed_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'student_portal_mission_completion'
        indexes = [
            models.Index(fields=['student', 'mission_date'], name='spmc_student_date_idx'),
            models.Index(fields=['kurum', 'sube', 'mission_date'], name='spmc_scope_date_idx'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['student', 'mission_code', 'mission_date'],
                name='spmc_student_mission_day_uniq',
            ),
            models.CheckConstraint(
                check=Q(threshold_minutes__gte=1) & Q(verified_minutes__gte=1),
                name='spmc_minutes_positive',
            ),
        ]


class StudentXpTransaction(models.Model):
    """Additive XP audit ledger; intentionally not included in legacy XP totals."""

    account = models.ForeignKey(
        StudentPortalAccount,
        on_delete=models.CASCADE,
        related_name='xp_transactions',
    )
    student = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_xp_transactions',
    )
    kurum = models.ForeignKey('kurum.Kurum', on_delete=models.CASCADE)
    sube = models.ForeignKey('sube.Sube', on_delete=models.CASCADE)
    egitim_yili = models.ForeignKey('egitim_yili.EgitimYili', on_delete=models.CASCADE)
    mission_completion = models.OneToOneField(
        StudentMissionCompletion,
        on_delete=models.PROTECT,
        related_name='xp_transaction',
    )
    event_key = models.CharField(max_length=128, unique=True)
    event_type = models.CharField(max_length=64)
    xp_amount = models.PositiveIntegerField()
    metadata = models.JSONField(default=dict, blank=True)
    occurred_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'student_portal_xp_transaction'
        indexes = [
            models.Index(fields=['student', 'occurred_at'], name='spxp_student_time_idx'),
            models.Index(fields=['kurum', 'sube', 'occurred_at'], name='spxp_scope_time_idx'),
            models.Index(fields=['event_type', 'occurred_at'], name='spxp_event_time_idx'),
        ]
        constraints = [
            models.CheckConstraint(check=Q(xp_amount__gt=0), name='spxp_amount_positive'),
        ]


class StudentPushVapidConfig(models.Model):
    """
    Web Push (RFC 8292 VAPID) sunucu anahtar çifti.
    Ortam değişkeni tanımlı değilse ilk kullanımda otomatik üretilir ve tek satır olarak saklanır.
    """

    singleton_key = models.CharField(max_length=32, unique=True, default='default')
    public_key = models.CharField('VAPID Public Key (Base64URL)', max_length=255)
    private_key_pem = models.TextField('VAPID Private Key (PEM)')
    subject = models.CharField(
        'VAPID Subject',
        max_length=255,
        default='mailto:bildirim@3kkampus.com',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'student_portal_push_vapid_config'
        verbose_name = 'Öğrenci Portalı Web Push VAPID Ayarı'
        verbose_name_plural = 'Öğrenci Portalı Web Push VAPID Ayarları'

    def __str__(self):
        return f'VAPID ({self.subject})'


class StudentPushSubscription(models.Model):
    """
    Öğrencinin telefon/tablet/masaüstü PWA tarayıcısına ait Web Push aboneliği.
    Çıkışta veya HTTP 404/410 yanıtında otomatik pasifleştirilir; ortak cihazda hesap değişiminde
    aynı endpoint güvenli şekilde yeni öğrenciye devredilir.
    """

    account = models.ForeignKey(
        StudentPortalAccount,
        on_delete=models.CASCADE,
        related_name='push_subscriptions',
        verbose_name='Portal Hesabı',
    )
    student = models.ForeignKey(
        'ogrenci.Ogrenci',
        on_delete=models.CASCADE,
        related_name='portal_push_subscriptions',
        verbose_name='Öğrenci',
    )
    kurum = models.ForeignKey(
        'kurum.Kurum',
        on_delete=models.CASCADE,
        related_name='student_push_subscriptions',
        verbose_name='Kurum',
    )
    endpoint = models.TextField('Push Endpoint URL')
    endpoint_hash = models.CharField('Endpoint SHA-256', max_length=64, unique=True)
    p256dh = models.CharField('P-256 DH Public Key', max_length=255)
    auth = models.CharField('Auth Secret', max_length=128)
    device_label = models.CharField('Cihaz Adı', max_length=120, blank=True, default='')
    user_agent = models.CharField('User-Agent', max_length=255, blank=True, default='')
    is_active = models.BooleanField('Aktif', default=True)
    failure_count = models.PositiveSmallIntegerField('Ardışık Hata Sayısı', default=0)
    last_error = models.CharField('Son Hata', max_length=255, blank=True, default='')
    last_pushed_at = models.DateTimeField('Son Gönderim', null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'student_portal_push_subscription'
        verbose_name = 'Öğrenci Web Push Aboneliği'
        verbose_name_plural = 'Öğrenci Web Push Abonelikleri'
        ordering = ['-updated_at', '-id']
        indexes = [
            models.Index(fields=['student', 'is_active'], name='spps_student_active_idx'),
            models.Index(fields=['account', 'is_active'], name='spps_account_active_idx'),
        ]

    def __str__(self):
        return f'{self.student} — {self.device_label or "Cihaz"}'

