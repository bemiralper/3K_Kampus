"""Etüt Merkezi v2 — tek kaynak enum tanımları ve eski modül normalizasyon haritaları."""
from django.db import models


class HallStatus(models.TextChoices):
    ACTIVE = 'ACTIVE', 'Aktif'
    MAINTENANCE = 'MAINTENANCE', 'Bakımda'
    INACTIVE = 'INACTIVE', 'Pasif'


class SeatStatus(models.TextChoices):
    AVAILABLE = 'AVAILABLE', 'Müsait'
    OCCUPIED = 'OCCUPIED', 'Dolu'
    RESERVED = 'RESERVED', 'Geçici Rezerve'
    MAINTENANCE = 'MAINTENANCE', 'Bakımda'


class SeatType(models.TextChoices):
    STANDARD = 'STANDARD', 'Standart'
    PREMIUM = 'PREMIUM', 'Premium'
    ACCESSIBLE = 'ACCESSIBLE', 'Engelli Erişimli'


class LockerSize(models.TextChoices):
    SMALL = 'SMALL', 'Küçük'
    MEDIUM = 'MEDIUM', 'Orta'
    LARGE = 'LARGE', 'Büyük'
    STANDARD = 'STANDARD', 'Standart'


class LockerLockType(models.TextChoices):
    KEY = 'KEY', 'Anahtar'
    COMBINATION = 'COMBINATION', 'Şifre'
    ELECTRONIC = 'ELECTRONIC', 'Elektronik'


class LockerStatus(models.TextChoices):
    AVAILABLE = 'AVAILABLE', 'Müsait'
    ASSIGNED = 'ASSIGNED', 'Atanmış'
    MAINTENANCE = 'MAINTENANCE', 'Bakımda'
    OUT_OF_SERVICE = 'OUT_OF_SERVICE', 'Hizmet Dışı'


class AssignmentType(models.TextChoices):
    PERMANENT = 'PERMANENT', 'Kalıcı'
    TEMPORARY = 'TEMPORARY', 'Geçici'
    TRIAL = 'TRIAL', 'Deneme'
    GUEST = 'GUEST', 'Misafir'


class AssignmentStatus(models.TextChoices):
    ACTIVE = 'ACTIVE', 'Aktif'
    ENDED = 'ENDED', 'Sonlandırıldı'


class KeyStatus(models.TextChoices):
    PENDING = 'PENDING', 'Bekliyor'
    GIVEN = 'GIVEN', 'Teslim Edildi'
    RETURNED = 'RETURNED', 'İade Alındı'


class TempSeatingStatus(models.TextChoices):
    ACTIVE = 'ACTIVE', 'Aktif'
    ENDED = 'ENDED', 'Sonlandırıldı'
    EXPIRED = 'EXPIRED', 'Süresi Doldu'


class ExemptionRepeatMode(models.TextChoices):
    RANGE = 'RANGE', 'Tarih Aralığı'
    WEEKLY = 'WEEKLY', 'Haftalık Tekrar'


class SessionType(models.TextChoices):
    PERIOD = 'PERIOD', 'Periyot'
    LESSON = 'LESSON', 'Ders'


class SessionStatus(models.TextChoices):
    OPEN = 'OPEN', 'Açık'
    CLOSED = 'CLOSED', 'Kapalı'
    CANCELLED = 'CANCELLED', 'İptal'


class AttendanceStatus(models.TextChoices):
    PRESENT = 'PRESENT', 'Var'
    LATE = 'LATE', 'Geç'
    ABSENT = 'ABSENT', 'Gelmedi'
    EXCUSED = 'EXCUSED', 'İzinli'
    NOT_AT_DESK = 'NOT_AT_DESK', 'Masada Değil'


class AuditAction(models.TextChoices):
    CREATE = 'CREATE', 'Oluşturma'
    UPDATE = 'UPDATE', 'Güncelleme'
    DELETE = 'DELETE', 'Silme'
    STATUS_CHANGE = 'STATUS_CHANGE', 'Durum Değişikliği'
    ASSIGN = 'ASSIGN', 'Atama'
    UNASSIGN = 'UNASSIGN', 'Sonlandırma'
    KEY_CHANGE = 'KEY_CHANGE', 'Anahtar İşlemi'
    NOTIFY = 'NOTIFY', 'Bildirim'


LEGACY_ENUM_MAP = {
    'locker_size': {
        'KUCUK': LockerSize.SMALL,
        'ORTA': LockerSize.MEDIUM,
        'BUYUK': LockerSize.LARGE,
        'STANDART': LockerSize.STANDARD,
    },
    'lock_type': {
        'ANAHTAR': LockerLockType.KEY,
        'SIFRE': LockerLockType.COMBINATION,
        'SIFRELI': LockerLockType.COMBINATION,
        'KART': LockerLockType.ELECTRONIC,
        'ELEKTRONIK': LockerLockType.ELECTRONIC,
    },
    'assignment_type': {
        'KALICI': AssignmentType.PERMANENT,
        'GECICI': AssignmentType.TEMPORARY,
        'DONEMLIK': AssignmentType.PERMANENT,
        'MAKEUP': AssignmentType.TEMPORARY,
    },
    'seat_status': {
        'OUT_OF_SERVICE': SeatStatus.MAINTENANCE,
    },
    'locker_status': {
        'OUT_OF_SERVICE': LockerStatus.OUT_OF_SERVICE,
        'MAINTENANCE': LockerStatus.MAINTENANCE,
    },
    'assignment_status': {
        'CANCELLED': AssignmentStatus.ENDED,
        'SUSPENDED': AssignmentStatus.ENDED,
    },
}


def normalize_enum(kind: str, value: str | None, valid_cls, default: str) -> str:
    if not value:
        return default
    raw = str(value).strip().upper()
    valid_values = {c[0] for c in valid_cls.choices}
    if raw in valid_values:
        return raw
    mapped = LEGACY_ENUM_MAP.get(kind, {}).get(raw)
    if mapped:
        return str(mapped)
    return default
