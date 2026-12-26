"""Etüt Merkezi v2 — izole, kısıtlı (UniqueConstraint) ve tip-tutarlı veri modelleri."""
import uuid
from django.db import models
from django.db.models import Q

from .enums import (
    AssignmentStatus,
    AssignmentType,
    AttendanceStatus,
    AuditAction,
    ExemptionRepeatMode,
    HallStatus,
    KeyStatus,
    LockerLockType,
    LockerSize,
    LockerStatus,
    SeatStatus,
    SeatType,
    SessionStatus,
    SessionType,
    TempSeatingStatus,
)


class EtutHall(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    ad = models.CharField(max_length=150)
    kod = models.CharField(max_length=24)
    aciklama = models.TextField(blank=True, default='')
    kapasite = models.PositiveIntegerField(default=0)
    durum = models.CharField(max_length=20, choices=HallStatus.choices, default=HallStatus.ACTIVE, db_index=True)
    kurallar = models.TextField(blank=True, default='')
    calisma_saatleri = models.JSONField(default=dict, blank=True)
    max_gecici_sure_saat = models.PositiveIntegerField(default=4)
    is_deleted = models.BooleanField(default=False, db_index=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_by = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_salon'
        ordering = ['ad']
        constraints = [
            models.UniqueConstraint(
                fields=['kurum_id', 'sube_id', 'kod'],
                condition=Q(is_deleted=False),
                name='uniq_etut_salon_kod',
            ),
        ]

    def __str__(self):
        return f'{self.ad} ({self.kod})'


class EtutSeat(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    hall = models.ForeignKey(EtutHall, on_delete=models.CASCADE, related_name='seats')
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    masa_no = models.CharField(max_length=24)
    etiket = models.CharField(max_length=60, blank=True, default='')
    bolge = models.CharField(max_length=40, blank=True, default='')
    masa_tipi = models.CharField(max_length=20, choices=SeatType.choices, default=SeatType.STANDARD)
    priz_var_mi = models.BooleanField(default=False)
    lamba_var_mi = models.BooleanField(default=False)
    pozisyon_x = models.FloatField(default=0)
    pozisyon_y = models.FloatField(default=0)
    pozisyon_w = models.PositiveIntegerField(default=1)
    pozisyon_h = models.PositiveIntegerField(default=1)
    sira = models.PositiveIntegerField(default=0)
    durum = models.CharField(max_length=20, choices=SeatStatus.choices, default=SeatStatus.AVAILABLE, db_index=True)
    is_deleted = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_masa'
        ordering = ['sira', 'masa_no']
        constraints = [
            models.UniqueConstraint(
                fields=['hall', 'masa_no'],
                condition=Q(is_deleted=False),
                name='uniq_etut_masa_no_per_hall',
            ),
        ]

    def __str__(self):
        return f'{self.hall.kod} · {self.masa_no}'


class EtutLocker(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    blok = models.CharField(max_length=32, blank=True, default='A Blok')
    dolap_no = models.CharField(max_length=24)
    boyut = models.CharField(max_length=16, choices=LockerSize.choices, default=LockerSize.STANDARD)
    kilit_tipi = models.CharField(max_length=16, choices=LockerLockType.choices, default=LockerLockType.KEY)
    anahtar_no = models.CharField(max_length=24, blank=True, default='')
    durum = models.CharField(max_length=20, choices=LockerStatus.choices, default=LockerStatus.AVAILABLE, db_index=True)
    notlar = models.TextField(blank=True, default='')
    is_deleted = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_dolap'
        ordering = ['blok', 'dolap_no']
        constraints = [
            models.UniqueConstraint(
                fields=['kurum_id', 'sube_id', 'dolap_no'],
                condition=Q(is_deleted=False),
                name='uniq_etut_dolap_no_per_sube',
            ),
        ]

    def __str__(self):
        return f'{self.blok} · {self.dolap_no}'


class EtutSeatAssignment(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    hall = models.ForeignKey(EtutHall, on_delete=models.CASCADE, related_name='seat_assignments')
    seat = models.ForeignKey(EtutSeat, on_delete=models.CASCADE, related_name='assignments')
    ogrenci_id = models.IntegerField(db_index=True)
    atama_tipi = models.CharField(max_length=16, choices=AssignmentType.choices, default=AssignmentType.PERMANENT)
    durum = models.CharField(max_length=16, choices=AssignmentStatus.choices, default=AssignmentStatus.ACTIVE, db_index=True)
    baslangic_tarihi = models.DateField()
    bitis_tarihi = models.DateField(null=True, blank=True)
    notlar = models.TextField(blank=True, default='')
    atayan_id = models.IntegerField(null=True, blank=True)
    sonlandiran_id = models.IntegerField(null=True, blank=True)
    sonlanma_tarihi = models.DateTimeField(null=True, blank=True)
    sonlanma_sebebi = models.CharField(max_length=200, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_masa_atama'
        ordering = ['-created_at']
        constraints = [
            models.UniqueConstraint(
                fields=['seat'],
                condition=Q(durum='ACTIVE'),
                name='uniq_etut_active_seat_assignment',
            ),
            models.UniqueConstraint(
                fields=['kurum_id', 'sube_id', 'ogrenci_id'],
                condition=Q(durum='ACTIVE'),
                name='uniq_etut_active_student_seat',
            ),
        ]


class EtutLockerAssignment(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    locker = models.ForeignKey(EtutLocker, on_delete=models.CASCADE, related_name='assignments')
    ogrenci_id = models.IntegerField(db_index=True)
    atama_tipi = models.CharField(max_length=16, choices=AssignmentType.choices, default=AssignmentType.PERMANENT)
    durum = models.CharField(max_length=16, choices=AssignmentStatus.choices, default=AssignmentStatus.ACTIVE, db_index=True)
    anahtar_durumu = models.CharField(max_length=16, choices=KeyStatus.choices, default=KeyStatus.PENDING)
    anahtar_no = models.CharField(max_length=24, blank=True, default='')
    anahtar_son_islem_at = models.DateTimeField(null=True, blank=True)
    depozit_odendi = models.DecimalField(max_digits=10, decimal_places=2, default=0, blank=True)
    depozit_iade_edildi = models.BooleanField(default=False)
    depozit_iade_tarihi = models.DateField(null=True, blank=True)
    baslangic_tarihi = models.DateField()
    bitis_tarihi = models.DateField(null=True, blank=True)
    notlar = models.TextField(blank=True, default='')
    atayan_id = models.IntegerField(null=True, blank=True)
    sonlandiran_id = models.IntegerField(null=True, blank=True)
    sonlanma_tarihi = models.DateTimeField(null=True, blank=True)
    sonlanma_sebebi = models.CharField(max_length=200, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_dolap_atama'
        ordering = ['-created_at']
        constraints = [
            models.UniqueConstraint(
                fields=['locker'],
                condition=Q(durum='ACTIVE'),
                name='uniq_etut_active_locker_assignment',
            ),
            models.UniqueConstraint(
                fields=['kurum_id', 'sube_id', 'ogrenci_id'],
                condition=Q(durum='ACTIVE'),
                name='uniq_etut_active_student_locker',
            ),
        ]


class EtutTempSeating(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    hall = models.ForeignKey(EtutHall, on_delete=models.CASCADE, related_name='temp_seatings')
    seat = models.ForeignKey(EtutSeat, on_delete=models.CASCADE, related_name='temp_seatings')
    ogrenci_id = models.IntegerField(db_index=True)
    sebep = models.CharField(max_length=60, blank=True, default='Sınav Hazırlık')
    baslangic_zamani = models.DateTimeField()
    beklenen_bitis_zamani = models.DateTimeField()
    bitis_zamani = models.DateTimeField(null=True, blank=True)
    durum = models.CharField(max_length=16, choices=TempSeatingStatus.choices, default=TempSeatingStatus.ACTIVE, db_index=True)
    notlar = models.TextField(blank=True, default='')
    olusturan_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'etut_gecici_oturma'
        ordering = ['-baslangic_zamani']
        constraints = [
            models.UniqueConstraint(
                fields=['seat'],
                condition=Q(durum='ACTIVE'),
                name='uniq_etut_active_temp_seat',
            ),
        ]


class EtutSchedule(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    ad = models.CharField(max_length=120, default='Haftalık Etüt Programı')
    haftalik_plan = models.JSONField(default=dict)  # {"0": [{"kod":"MORNING","ad":"Sabah","baslangic":"09:00","bitis":"12:00"}, ...]}
    aktif_mi = models.BooleanField(default=True)
    updated_by = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_program'
        constraints = [
            models.UniqueConstraint(
                fields=['kurum_id', 'sube_id'],
                condition=Q(aktif_mi=True),
                name='uniq_etut_active_schedule_per_sube',
            ),
        ]


class EtutScheduleTemplate(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    ad = models.CharField(max_length=120)
    aciklama = models.CharField(max_length=255, blank=True, default='')
    haftalik_plan = models.JSONField(default=dict)
    created_by = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_program_sablon'
        ordering = ['ad']


class EtutExemption(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    ogrenci_id = models.IntegerField(db_index=True)
    tekrar_modu = models.CharField(max_length=12, choices=ExemptionRepeatMode.choices, default=ExemptionRepeatMode.RANGE)
    gunler = models.JSONField(default=list)      # [0, 1, 2...] Python weekday
    periyotlar = models.JSONField(default=list)  # [] = tam gün, aksi halde ["MORNING", ...]
    baslangic_tarihi = models.DateField()
    bitis_tarihi = models.DateField(null=True, blank=True)
    suresiz = models.BooleanField(default=False)
    sebep = models.CharField(max_length=80, blank=True, default='Diğer')
    notlar = models.TextField(blank=True, default='')
    aktif_mi = models.BooleanField(default=True, db_index=True)
    created_by = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_izin'
        ordering = ['-created_at']


class EtutAttendanceSession(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    hall = models.ForeignKey(EtutHall, on_delete=models.CASCADE, related_name='attendance_sessions')
    tarih = models.DateField(db_index=True)
    tip = models.CharField(max_length=12, choices=SessionType.choices, default=SessionType.PERIOD)
    periyot_kodu = models.CharField(max_length=32, default='MORNING')
    ders_no = models.PositiveIntegerField(null=True, blank=True)
    baslik = models.CharField(max_length=120)
    baslangic_saati = models.TimeField(null=True, blank=True)
    bitis_saati = models.TimeField(null=True, blank=True)
    durum = models.CharField(max_length=16, choices=SessionStatus.choices, default=SessionStatus.OPEN, db_index=True)
    notlar = models.TextField(blank=True, default='')
    acan_id = models.IntegerField(null=True, blank=True)
    kapatan_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_yoklama_oturum'
        ordering = ['-tarih', 'baslangic_saati']
        constraints = [
            models.UniqueConstraint(
                fields=['hall', 'tarih', 'periyot_kodu'],
                name='uniq_etut_session_per_hall_day_period',
            ),
        ]


class EtutAttendanceRecord(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    session = models.ForeignKey(EtutAttendanceSession, on_delete=models.CASCADE, related_name='records')
    ogrenci_id = models.IntegerField(db_index=True)
    durum = models.CharField(max_length=16, choices=AttendanceStatus.choices, default=AttendanceStatus.PRESENT, db_index=True)
    giris_saati = models.TimeField(null=True, blank=True)
    cikis_saati = models.TimeField(null=True, blank=True)
    notlar = models.TextField(blank=True, default='')
    kaydeden_id = models.IntegerField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_yoklama_kayit'
        constraints = [
            models.UniqueConstraint(
                fields=['session', 'ogrenci_id'],
                name='uniq_etut_record_per_session_student',
            ),
        ]


class EtutNotifyConfig(models.Model):
    """Kurum bazlı Etüt Merkezi WhatsApp yoklama bildirim şablon eşlemesi."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(unique=True, db_index=True)
    absent_template = models.ForeignKey(
        'communication.MessageTemplate',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    late_template = models.ForeignKey(
        'communication.MessageTemplate',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    exit_template = models.ForeignKey(
        'communication.MessageTemplate',
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name='+',
    )
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'etut_bildirim_ayar'


class EtutNotifyLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    session = models.ForeignKey(EtutAttendanceSession, on_delete=models.CASCADE, related_name='notify_logs')
    ogrenci_id = models.IntegerField(db_index=True)
    olay = models.CharField(max_length=20)  # ABSENT / LATE / EXIT
    durum = models.CharField(max_length=20, default='QUEUED')  # QUEUED / SENT / FAILED
    alici_sayisi = models.PositiveIntegerField(default=0)
    mesaj = models.TextField(blank=True, default='')
    gonderen_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'etut_bildirim_log'
        ordering = ['-created_at']


class EtutAuditLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    kurum_id = models.IntegerField(db_index=True)
    sube_id = models.IntegerField(db_index=True)
    entity_type = models.CharField(max_length=40, db_index=True)
    entity_id = models.UUIDField(null=True, blank=True)  # Boş toplu işlemlerde IntegrityError yok
    action = models.CharField(max_length=20, choices=AuditAction.choices)
    summary = models.CharField(max_length=255)
    meta = models.JSONField(default=dict, blank=True)
    actor_id = models.IntegerField(null=True, blank=True)
    actor_name = models.CharField(max_length=150, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        db_table = 'etut_denetim_log'
        ordering = ['-created_at']
