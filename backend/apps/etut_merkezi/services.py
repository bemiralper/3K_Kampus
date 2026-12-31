"""
Etüt Merkezi v2 — transactional, race-safe ve tenant-isolated iş mantığı katmanı.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.utils import timezone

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
    SessionStatus,
    TempSeatingStatus,
)
from .models import (
    EtutAttendanceRecord,
    EtutAttendanceSession,
    EtutAuditLog,
    EtutExemption,
    EtutHall,
    EtutLocker,
    EtutLockerAssignment,
    EtutSchedule,
    EtutSeat,
    EtutSeatAssignment,
    EtutTempSeating,
)
from .security import parse_safe_time


def log_audit(ctx: dict, entity_type: str, entity_id, action: str, summary: str, meta: dict | None = None):
    EtutAuditLog.objects.create(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        entity_type=entity_type,
        entity_id=entity_id,
        action=action,
        summary=summary[:255],
        meta=meta or {},
        actor_id=ctx.get('user_id'),
        actor_name=ctx.get('actor_name', ''),
    )


def get_hall_stats_map(ctx: dict, halls: list[EtutHall], target_date: date | None = None) -> dict:
    if not halls:
        return {}
    hall_ids = [h.id for h in halls]
    today = target_date or timezone.localdate()

    seat_rows = (
        EtutSeat.objects.filter(hall_id__in=hall_ids, is_deleted=False)
        .values('hall_id', 'durum')
        .annotate(c=Count('id'))
    )
    stats = {
        hid: {
            'toplam_masa': 0,
            'aktif_masa': 0,
            'dolu_masa': 0,
            'bos_masa': 0,
            'gecici_masa': 0,
            'aktif_oturum_sayisi': 0,
        }
        for hid in hall_ids
    }
    for r in seat_rows:
        st = stats[r['hall_id']]
        cnt = r['c']
        st['toplam_masa'] += cnt
        if r['durum'] != SeatStatus.MAINTENANCE:
            st['aktif_masa'] += cnt
        if r['durum'] == SeatStatus.OCCUPIED:
            st['dolu_masa'] += cnt
        elif r['durum'] == SeatStatus.AVAILABLE:
            st['bos_masa'] += cnt
        elif r['durum'] == SeatStatus.RESERVED:
            st['gecici_masa'] += cnt

    sess_rows = (
        EtutAttendanceSession.objects.filter(
            hall_id__in=hall_ids, tarih=today, durum=SessionStatus.OPEN,
        )
        .values('hall_id')
        .annotate(c=Count('id'))
    )
    for r in sess_rows:
        stats[r['hall_id']]['aktif_oturum_sayisi'] = r['c']
    return stats


@transaction.atomic
def delete_hall(ctx: dict, hall: EtutHall) -> None:
    """Eski kütüphanedeki UUID→kurum_id bug'ı tamamen giderildi."""
    if EtutSeatAssignment.objects.filter(hall=hall, durum=AssignmentStatus.ACTIVE).exists():
        raise ValueError('Aktif masa ataması bulunan salon silinemez.')
    if EtutTempSeating.objects.filter(hall=hall, durum=TempSeatingStatus.ACTIVE).exists():
        raise ValueError('Aktif geçici oturma bulunan salon silinemez.')
    hall.is_deleted = True
    hall.deleted_at = timezone.now()
    hall.durum = HallStatus.INACTIVE
    hall.save(update_fields=['is_deleted', 'deleted_at', 'durum', 'updated_at'])
    log_audit(ctx, 'hall', hall.id, AuditAction.DELETE, f'Salon silindi: {hall.ad}')


@transaction.atomic
def bulk_create_seats(ctx: dict, hall: EtutHall, prefix: str, start: int, count: int, bolge: str = '') -> dict:
    if count <= 0 or count > 300:
        raise ValueError('Masa adedi 1 ile 300 arasında olmalıdır.')
    if start < 0:
        raise ValueError('Başlangıç numarası negatif olamaz.')
    clean_prefix = (prefix or 'M-').strip()[:16]
    created, skipped = [], []
    existing = set(
        EtutSeat.objects.filter(hall=hall, is_deleted=False).values_list('masa_no', flat=True)
    )
    to_create = []
    for i in range(count):
        num = start + i
        masa_no = f'{clean_prefix}{num:02d}'
        if masa_no in existing:
            skipped.append(masa_no)
            continue
        to_create.append(
            EtutSeat(
                hall=hall,
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                masa_no=masa_no,
                bolge=(bolge or '').strip()[:40],
                sira=num,
                durum=SeatStatus.AVAILABLE,
            )
        )
        created.append(masa_no)
    if to_create:
        EtutSeat.objects.bulk_create(to_create)
        log_audit(ctx, 'seat', hall.id, AuditAction.CREATE, f'{len(to_create)} masa eklendi ({hall.kod})')
    return {'created_count': len(created), 'skipped_count': len(skipped), 'skipped_numbers': skipped}


@transaction.atomic
def bulk_create_lockers(
    ctx: dict,
    *,
    blok: str,
    prefix: str,
    start: int,
    count: int,
    boyut: str = LockerSize.STANDARD,
    kilit_tipi: str = LockerLockType.KEY,
    durum: str = LockerStatus.AVAILABLE,
    notlar: str = '',
) -> dict:
    if count <= 0 or count > 200:
        raise ValueError('Dolap adedi 1 ile 200 arasında olmalıdır.')
    if start < 0:
        raise ValueError('Başlangıç numarası negatif olamaz.')
    if boyut not in {c[0] for c in LockerSize.choices}:
        raise ValueError('Geçersiz dolap boyutu.')
    if kilit_tipi not in {c[0] for c in LockerLockType.choices}:
        raise ValueError('Geçersiz kilit tipi.')
    if durum not in (LockerStatus.AVAILABLE, LockerStatus.MAINTENANCE, LockerStatus.OUT_OF_SERVICE):
        raise ValueError('Yeni dolap durumu yalnızca Müsait, Bakımda veya Hizmet Dışı olabilir.')

    clean_prefix = (prefix or 'D-').strip()[:16]
    clean_blok = (blok or 'A Blok').strip()[:32]
    existing = set(
        EtutLocker.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
        ).values_list('dolap_no', flat=True)
    )
    created, skipped, objs = [], [], []
    for i in range(count):
        num = start + i
        dolap_no = f'{clean_prefix}{num:02d}'
        if dolap_no in existing:
            skipped.append(dolap_no)
            continue
        objs.append(
            EtutLocker(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                blok=clean_blok,
                dolap_no=dolap_no,
                boyut=boyut,
                kilit_tipi=kilit_tipi,
                durum=durum,
                notlar=(notlar or '').strip(),
            )
        )
        created.append(dolap_no)
    if objs:
        EtutLocker.objects.bulk_create(objs)
        log_audit(
            ctx, 'locker', None, AuditAction.CREATE,
            f'{len(objs)} dolap eklendi ({clean_blok}: {created[0]} → {created[-1]})',
        )
    return {'created_count': len(created), 'skipped_count': len(skipped), 'skipped_numbers': skipped}


@transaction.atomic
def assign_seat(
    ctx: dict,
    *,
    seat: EtutSeat,
    ogrenci_id: int,
    atama_tipi: str,
    baslangic_tarihi: date,
    bitis_tarihi: date | None = None,
    notlar: str = '',
) -> EtutSeatAssignment:
    if atama_tipi not in {c[0] for c in AssignmentType.choices}:
        raise ValueError('Geçersiz atama tipi.')
    if bitis_tarihi and bitis_tarihi < baslangic_tarihi:
        raise ValueError('Bitiş tarihi başlangıç tarihinden önce olamaz.')

    locked_seat = EtutSeat.objects.select_for_update().get(id=seat.id)
    if locked_seat.durum == SeatStatus.MAINTENANCE:
        raise ValueError('Bakımdaki masaya atama yapılamaz.')
    if EtutSeatAssignment.objects.filter(seat=locked_seat, durum=AssignmentStatus.ACTIVE).exists():
        raise ValueError('Bu masa zaten başka bir öğrenciye atanmış.')
    if EtutSeatAssignment.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        ogrenci_id=ogrenci_id, durum=AssignmentStatus.ACTIVE,
    ).exists():
        raise ValueError('Bu öğrencinin zaten aktif bir masa ataması var.')

    try:
        assignment = EtutSeatAssignment.objects.create(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            hall=locked_seat.hall,
            seat=locked_seat,
            ogrenci_id=ogrenci_id,
            atama_tipi=atama_tipi,
            baslangic_tarihi=baslangic_tarihi,
            bitis_tarihi=bitis_tarihi,
            notlar=(notlar or '').strip(),
            atayan_id=ctx['user_id'],
        )
    except IntegrityError:
        raise ValueError('Eşzamanlı çakışma: masa veya öğrenci zaten atanmış.')

    locked_seat.durum = SeatStatus.OCCUPIED
    locked_seat.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'seat_assignment', assignment.id, AuditAction.ASSIGN, f'Masa atandı: {locked_seat.masa_no} → #{ogrenci_id}')
    return assignment


@transaction.atomic
def end_seat_assignment(ctx: dict, assignment: EtutSeatAssignment, sebep: str = '') -> EtutSeatAssignment:
    locked = EtutSeatAssignment.objects.select_for_update().select_related('seat').get(id=assignment.id)
    if locked.durum != AssignmentStatus.ACTIVE:
        raise ValueError('Bu atama zaten sonlandırılmış.')
    locked.durum = AssignmentStatus.ENDED
    locked.sonlandiran_id = ctx['user_id']
    locked.sonlanma_tarihi = timezone.now()
    locked.sonlanma_sebebi = (sebep or '').strip()[:200]
    locked.save(update_fields=['durum', 'sonlandiran_id', 'sonlanma_tarihi', 'sonlanma_sebebi', 'updated_at'])

    seat = EtutSeat.objects.select_for_update().get(id=locked.seat_id)
    has_temp = EtutTempSeating.objects.filter(seat=seat, durum=TempSeatingStatus.ACTIVE).exists()
    if seat.durum == SeatStatus.OCCUPIED:
        seat.durum = SeatStatus.RESERVED if has_temp else SeatStatus.AVAILABLE
        seat.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'seat_assignment', locked.id, AuditAction.UNASSIGN, f'Masa ataması sonlandırıldı: {seat.masa_no}')
    return locked


@transaction.atomic
def assign_locker(
    ctx: dict,
    *,
    locker: EtutLocker,
    ogrenci_id: int,
    atama_tipi: str,
    baslangic_tarihi: date,
    bitis_tarihi: date | None = None,
    anahtar_durumu: str = KeyStatus.PENDING,
    anahtar_no: str = '',
    depozit_odendi=0,
    notlar: str = '',
) -> EtutLockerAssignment:
    if atama_tipi not in {c[0] for c in AssignmentType.choices}:
        raise ValueError('Geçersiz atama tipi.')
    if anahtar_durumu not in {c[0] for c in KeyStatus.choices}:
        raise ValueError('Geçersiz anahtar durumu.')
    if bitis_tarihi and bitis_tarihi < baslangic_tarihi:
        raise ValueError('Bitiş tarihi başlangıç tarihinden önce olamaz.')

    locked = EtutLocker.objects.select_for_update().get(id=locker.id)
    if locked.durum in (LockerStatus.MAINTENANCE, LockerStatus.OUT_OF_SERVICE):
        raise ValueError('Bakımda veya hizmet dışı dolaba atama yapılamaz.')
    if EtutLockerAssignment.objects.filter(locker=locked, durum=AssignmentStatus.ACTIVE).exists():
        raise ValueError('Bu dolap zaten başka bir öğrenciye atanmış.')
    if EtutLockerAssignment.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        ogrenci_id=ogrenci_id, durum=AssignmentStatus.ACTIVE,
    ).exists():
        raise ValueError('Bu öğrencinin zaten aktif bir dolap ataması var.')

    try:
        from decimal import Decimal
        dep_val = Decimal(str(depozit_odendi or 0))
        if dep_val < 0:
            raise ValueError('Depozit tutarı negatif olamaz.')
    except Exception as exc:
        if isinstance(exc, ValueError):
            raise
        raise ValueError('Geçersiz depozit tutarı.') from exc

    try:
        assignment = EtutLockerAssignment.objects.create(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            locker=locked,
            ogrenci_id=ogrenci_id,
            atama_tipi=atama_tipi,
            anahtar_durumu=anahtar_durumu,
            anahtar_no=(anahtar_no or locked.anahtar_no or '').strip()[:24],
            depozit_odendi=dep_val,
            anahtar_son_islem_at=timezone.now() if anahtar_durumu != KeyStatus.PENDING else None,
            baslangic_tarihi=baslangic_tarihi,
            bitis_tarihi=bitis_tarihi,
            notlar=(notlar or '').strip(),
            atayan_id=ctx['user_id'],
        )
    except IntegrityError:
        raise ValueError('Eşzamanlı çakışma: dolap veya öğrenci zaten atanmış.')

    locked.durum = LockerStatus.ASSIGNED
    locked.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'locker_assignment', assignment.id, AuditAction.ASSIGN, f'Dolap atandı: {locked.dolap_no} → #{ogrenci_id}')
    return assignment


@transaction.atomic
def toggle_locker_key(ctx: dict, assignment: EtutLockerAssignment, yeni_durum: str) -> EtutLockerAssignment:
    if yeni_durum not in {c[0] for c in KeyStatus.choices}:
        raise ValueError('Geçersiz anahtar durumu.')
    locked = EtutLockerAssignment.objects.select_for_update().select_related('locker').get(id=assignment.id)
    if locked.durum != AssignmentStatus.ACTIVE:
        raise ValueError('Sonlandırılmış atamanın anahtar durumu değiştirilemez.')
    locked.anahtar_durumu = yeni_durum
    locked.anahtar_son_islem_at = timezone.now()
    locked.save(update_fields=['anahtar_durumu', 'anahtar_son_islem_at', 'updated_at'])
    log_audit(
        ctx, 'locker_assignment', locked.id, AuditAction.KEY_CHANGE,
        f'Anahtar durumu güncellendi ({locked.locker.dolap_no}): {locked.get_anahtar_durumu_display()}',
    )
    return locked


@transaction.atomic
def end_locker_assignment(
    ctx: dict,
    assignment: EtutLockerAssignment,
    sebep: str = '',
    depozit_iade_edildi: bool = False,
    anahtar_iade_alindi: bool = False,
) -> tuple[EtutLockerAssignment, list[str]]:
    locked = EtutLockerAssignment.objects.select_for_update().select_related('locker').get(id=assignment.id)
    if locked.durum != AssignmentStatus.ACTIVE:
        raise ValueError('Bu atama zaten sonlandırılmış.')
    warnings: list[str] = []
    if locked.anahtar_durumu == KeyStatus.GIVEN:
        if anahtar_iade_alindi:
            locked.anahtar_durumu = KeyStatus.RETURNED
            locked.anahtar_son_islem_at = timezone.now()
        else:
            warnings.append('Anahtar hâlâ öğrencide görünüyor; iade almayı unutmayın.')
    if depozit_iade_edildi and locked.depozit_odendi > 0 and not locked.depozit_iade_edildi:
        locked.depozit_iade_edildi = True
        locked.depozit_iade_tarihi = timezone.localdate()
    elif locked.depozit_odendi > 0 and not locked.depozit_iade_edildi:
        warnings.append(f'{locked.depozit_odendi} TL depozit henüz iade edilmedi.')
    locked.durum = AssignmentStatus.ENDED
    locked.sonlandiran_id = ctx['user_id']
    locked.sonlanma_tarihi = timezone.now()
    locked.sonlanma_sebebi = (sebep or '').strip()[:200]
    locked.save(update_fields=[
        'durum', 'anahtar_durumu', 'anahtar_son_islem_at',
        'depozit_iade_edildi', 'depozit_iade_tarihi',
        'sonlandiran_id', 'sonlanma_tarihi', 'sonlanma_sebebi', 'updated_at',
    ])

    locker = EtutLocker.objects.select_for_update().get(id=locked.locker_id)
    if locker.durum == LockerStatus.ASSIGNED:
        locker.durum = LockerStatus.AVAILABLE
        locker.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'locker_assignment', locked.id, AuditAction.UNASSIGN, f'Dolap ataması sonlandırıldı: {locker.dolap_no}')
    return locked, warnings


@transaction.atomic
def create_temp_seating(
    ctx: dict,
    *,
    seat: EtutSeat,
    ogrenci_id: int,
    baslangic_zamani,
    beklenen_bitis_zamani,
    sebep: str = 'Sınav Hazırlık',
    notlar: str = '',
) -> EtutTempSeating:
    if beklenen_bitis_zamani <= baslangic_zamani:
        raise ValueError('Bitiş zamanı başlangıç zamanından sonra olmalıdır.')
    locked_seat = EtutSeat.objects.select_for_update().get(id=seat.id)
    if locked_seat.durum != SeatStatus.AVAILABLE:
        raise ValueError('Geçici oturma yalnızca müsait masaya oluşturulabilir.')
    try:
        ts = EtutTempSeating.objects.create(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            hall=locked_seat.hall,
            seat=locked_seat,
            ogrenci_id=ogrenci_id,
            sebep=(sebep or 'Sınav Hazırlık').strip()[:60],
            baslangic_zamani=baslangic_zamani,
            beklenen_bitis_zamani=beklenen_bitis_zamani,
            notlar=(notlar or '').strip(),
            olusturan_id=ctx['user_id'],
        )
    except IntegrityError:
        raise ValueError('Bu masada zaten aktif bir geçici oturma var.')

    locked_seat.durum = SeatStatus.RESERVED
    locked_seat.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'temp_seating', ts.id, AuditAction.ASSIGN, f'Geçici oturma: {locked_seat.masa_no} → #{ogrenci_id}')
    return ts


@transaction.atomic
def end_temp_seating(ctx: dict, ts: EtutTempSeating) -> EtutTempSeating:
    locked = EtutTempSeating.objects.select_for_update().select_related('seat').get(id=ts.id)
    if locked.durum != TempSeatingStatus.ACTIVE:
        raise ValueError('Geçici oturma zaten kapalı.')
    locked.durum = TempSeatingStatus.ENDED
    locked.bitis_zamani = timezone.now()
    locked.save(update_fields=['durum', 'bitis_zamani'])

    seat = EtutSeat.objects.select_for_update().get(id=locked.seat_id)
    has_perm = EtutSeatAssignment.objects.filter(seat=seat, durum=AssignmentStatus.ACTIVE).exists()
    if seat.durum == SeatStatus.RESERVED and not has_perm:
        seat.durum = SeatStatus.AVAILABLE
        seat.save(update_fields=['durum', 'updated_at'])
    log_audit(ctx, 'temp_seating', locked.id, AuditAction.UNASSIGN, f'Geçici oturma sonlandı: {seat.masa_no}')
    return locked


@transaction.atomic
def expire_overdue_temp_seatings(ctx: dict) -> int:
    """
    Kritik eski bug düzeltmesi: yalnızca BU AN süresi dolan kayıtlar EXPIRED yapılır
    ve masa yalnızca durum=='RESERVED' olup başka aktif atama yoksa serbest bırakılır.
    """
    now = timezone.now()
    overdue = list(
        EtutTempSeating.objects.select_for_update()
        .filter(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            durum=TempSeatingStatus.ACTIVE,
            beklenen_bitis_zamani__lte=now,
        )
    )
    if not overdue:
        return 0
    for item in overdue:
        item.durum = TempSeatingStatus.EXPIRED
        item.bitis_zamani = now
        item.save(update_fields=['durum', 'bitis_zamani'])
        seat = EtutSeat.objects.select_for_update().get(id=item.seat_id)
        if seat.durum != SeatStatus.RESERVED:
            continue
        has_perm = EtutSeatAssignment.objects.filter(seat=seat, durum=AssignmentStatus.ACTIVE).exists()
        has_other_temp = EtutTempSeating.objects.filter(seat=seat, durum=TempSeatingStatus.ACTIVE).exists()
        if not has_perm and not has_other_temp:
            seat.durum = SeatStatus.AVAILABLE
            seat.save(update_fields=['durum', 'updated_at'])
    return len(overdue)


@transaction.atomic
def patch_schedule(ctx: dict, schedule: EtutSchedule, payload: dict) -> EtutSchedule:
    """Kısmi güncelleme güvenliği: gönderilmeyen anahtarlar asla silinmez."""
    updated_fields = ['updated_by', 'updated_at']
    if 'ad' in payload and str(payload['ad']).strip():
        schedule.ad = str(payload['ad']).strip()[:120]
        updated_fields.append('ad')
    if 'haftalik_plan' in payload:
        plan = payload['haftalik_plan']
        if not isinstance(plan, dict):
            raise ValueError('haftalik_plan bir nesne olmalıdır.')
        schedule.haftalik_plan = plan
        updated_fields.append('haftalik_plan')
    schedule.updated_by = ctx['user_id']
    schedule.save(update_fields=updated_fields)
    log_audit(ctx, 'schedule', schedule.id, AuditAction.UPDATE, f'Program güncellendi: {schedule.ad}')
    return schedule


@transaction.atomic
def replace_student_exemptions(ctx: dict, ogrenci_id: int, items: list[dict]) -> list[EtutExemption]:
    """Boş liste dahil güvenli; null entity_id ile IntegrityError olmaz."""
    EtutExemption.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        ogrenci_id=ogrenci_id, aktif_mi=True,
    ).update(aktif_mi=False, updated_at=timezone.now())

    created: list[EtutExemption] = []
    for item in items:
        mode = str(item.get('tekrar_modu') or ExemptionRepeatMode.RANGE).upper()
        if mode not in {c[0] for c in ExemptionRepeatMode.choices}:
            raise ValueError('Geçersiz tekrar modu.')
        suresiz = bool(item.get('suresiz', False))
        baslangic = date.fromisoformat(str(item['baslangic_tarihi']))
        bitis = None if suresiz or not item.get('bitis_tarihi') else date.fromisoformat(str(item['bitis_tarihi']))
        if bitis and bitis < baslangic:
            raise ValueError('Bitiş tarihi başlangıç tarihinden önce olamaz.')
        created.append(
            EtutExemption.objects.create(
                kurum_id=ctx['kurum_id'],
                sube_id=ctx['sube_id'],
                ogrenci_id=ogrenci_id,
                tekrar_modu=mode,
                gunler=list(item.get('gunler') or []),
                periyotlar=list(item.get('periyotlar') or []),
                baslangic_tarihi=baslangic,
                bitis_tarihi=bitis,
                suresiz=suresiz,
                sebep=str(item.get('sebep') or 'Diğer')[:80],
                notlar=str(item.get('notlar') or ''),
                created_by=ctx['user_id'],
            )
        )
    log_audit(
        ctx, 'exemption', created[0].id if created else None, AuditAction.UPDATE,
        f'Öğrenci #{ogrenci_id} izinleri güncellendi ({len(created)} kayıt)',
    )
    return created


@transaction.atomic
def record_attendance_batch(ctx: dict, session: EtutAttendanceSession, records: list[dict]) -> list[EtutAttendanceRecord]:
    """
    Kritik eski bug düzeltmeleri:
      1. CLOSED/CANCELLED oturuma yazma engelli.
      2. Satırda gönderilmeyen giris_saati/cikis_saati/notlar alanları ASLA silinmez.
    """
    locked_session = EtutAttendanceSession.objects.select_for_update().get(id=session.id)
    if locked_session.durum != SessionStatus.OPEN:
        raise ValueError('Kapalı veya iptal edilmiş yoklama oturumunda değişiklik yapılamaz.')

    valid_statuses = {c[0] for c in AttendanceStatus.choices}
    saved: list[EtutAttendanceRecord] = []
    for row in records:
        try:
            oid = int(row['ogrenci_id'])
        except (KeyError, TypeError, ValueError):
            raise ValueError('Her yoklama satırında geçerli ogrenci_id zorunludur.')
        rec = EtutAttendanceRecord.objects.filter(session=locked_session, ogrenci_id=oid).first()
        if rec is None:
            durum = str(row.get('durum') or AttendanceStatus.PRESENT).upper()
            if durum not in valid_statuses:
                raise ValueError(f'Geçersiz yoklama durumu: {durum}')
            rec = EtutAttendanceRecord.objects.create(
                session=locked_session,
                ogrenci_id=oid,
                durum=durum,
                giris_saati=parse_safe_time(row.get('giris_saati')) if 'giris_saati' in row else None,
                cikis_saati=parse_safe_time(row.get('cikis_saati')) if 'cikis_saati' in row else None,
                notlar=str(row.get('notlar') or '') if 'notlar' in row else '',
                kaydeden_id=ctx['user_id'],
            )
        else:
            update_fields = ['kaydeden_id', 'updated_at']
            if 'durum' in row and row['durum'] is not None:
                durum = str(row['durum']).upper()
                if durum not in valid_statuses:
                    raise ValueError(f'Geçersiz yoklama durumu: {durum}')
                rec.durum = durum
                update_fields.append('durum')
            if 'giris_saati' in row:
                rec.giris_saati = parse_safe_time(row.get('giris_saati'))
                update_fields.append('giris_saati')
            if 'cikis_saati' in row:
                rec.cikis_saati = parse_safe_time(row.get('cikis_saati'))
                update_fields.append('cikis_saati')
            if 'notlar' in row:
                rec.notlar = str(row.get('notlar') or '')
                update_fields.append('notlar')
            rec.kaydeden_id = ctx['user_id']
            rec.save(update_fields=update_fields)
        saved.append(rec)

    log_audit(ctx, 'attendance', locked_session.id, AuditAction.UPDATE, f'Yoklama kaydedildi: {len(saved)} öğrenci')
    return saved


def compute_analytics(ctx: dict, start_date: date, end_date: date, hall_id=None) -> dict:
    """Gerçek SQL agregasyonları: dolap sayıları, trend ve En Yoğun Saatler ısı haritası."""
    if end_date < start_date:
        raise ValueError('Bitiş tarihi başlangıç tarihinden önce olamaz.')
    if (end_date - start_date).days > 366:
        raise ValueError('Tarih aralığı en fazla 366 gün olabilir.')

    hall_qs = EtutHall.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    if hall_id:
        hall_qs = hall_qs.filter(id=hall_id)
    halls = list(hall_qs)
    stats_map = get_hall_stats_map(ctx, halls)

    locker_qs = EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    toplam_dolap = locker_qs.count()
    atanmis_dolap = locker_qs.filter(durum=LockerStatus.ASSIGNED).count()
    bos_dolap = locker_qs.filter(durum=LockerStatus.AVAILABLE).count()
    bakim_dolap = locker_qs.filter(durum=LockerStatus.MAINTENANCE).count()
    kullanim_disi_dolap = locker_qs.filter(durum=LockerStatus.OUT_OF_SERVICE).count()
    active_locker_assigns = EtutLockerAssignment.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
    )
    anahtar_teslim = active_locker_assigns.filter(anahtar_durumu=KeyStatus.GIVEN).count()
    anahtar_bekleyen = active_locker_assigns.filter(anahtar_durumu=KeyStatus.PENDING).count()
    aktif_izinli_ogrenci = (
        EtutExemption.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True)
        .values('ogrenci_id').distinct().count()
    )

    sessions_qs = EtutAttendanceSession.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        tarih__range=(start_date, end_date),
    )
    if hall_id:
        sessions_qs = sessions_qs.filter(hall_id=hall_id)

    rec_qs = EtutAttendanceRecord.objects.filter(session__in=sessions_qs)
    status_counts = {c[0]: 0 for c in AttendanceStatus.choices}
    for row in rec_qs.values('durum').annotate(c=Count('id')):
        status_counts[row['durum']] = row['c']

    total_records = sum(status_counts.values())
    present_like = status_counts['PRESENT'] + status_counts['LATE'] + status_counts['NOT_AT_DESK']
    katilim_orani = round((present_like / total_records) * 100) if total_records else 0
    izinli_orani = round((status_counts['EXCUSED'] / total_records) * 100) if total_records else 0

    # Günlük trend (tek SQL sorgusu — N+1 yok!)
    trend_buckets = defaultdict(lambda: {'present': 0, 'total': 0})
    for row in (
        rec_qs.values('session__tarih', 'durum').annotate(c=Count('id'))
    ):
        d_str = row['session__tarih'].isoformat()
        trend_buckets[d_str]['total'] += row['c']
        if row['durum'] in (AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.NOT_AT_DESK):
            trend_buckets[d_str]['present'] += row['c']

    trend = []
    cur = start_date
    while cur <= end_date:
        key = cur.isoformat()
        b = trend_buckets.get(key, {'present': 0, 'total': 0})
        trend.append({
            'tarih': key,
            'katilim_orani': round((b['present'] / b['total']) * 100) if b['total'] else 0,
            'toplam_kayit': b['total'],
        })
        cur += timedelta(days=1)

    # En Yoğun Saatler ısı haritası (weekday 0..6 × saat dilimi)
    peak_map = defaultdict(int)
    for row in (
        rec_qs.filter(durum__in=[AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.NOT_AT_DESK])
        .values('session__tarih', 'session__baslangic_saati')
        .annotate(c=Count('id'))
    ):
        wd = row['session__tarih'].weekday()
        hr = row['session__baslangic_saati'].hour if row['session__baslangic_saati'] else 9
        peak_map[(wd, hr)] += row['c']
    en_yogun_saatler = [
        {'gun': wd, 'saat': f'{hr:02d}:00', 'yogunluk': cnt}
        for (wd, hr), cnt in sorted(peak_map.items())
    ]

    # Salon karşılaştırması (tek sorgu ile katılım)
    hall_att = defaultdict(lambda: {'present': 0, 'total': 0})
    for row in rec_qs.values('session__hall_id', 'durum').annotate(c=Count('id')):
        hall_att[row['session__hall_id']]['total'] += row['c']
        if row['durum'] in (AttendanceStatus.PRESENT, AttendanceStatus.LATE, AttendanceStatus.NOT_AT_DESK):
            hall_att[row['session__hall_id']]['present'] += row['c']

    salon_karsilastirma = []
    total_active_seats = 0
    total_occupied = 0
    total_empty = 0
    total_maint = 0
    for h in halls:
        st = stats_map[h.id]
        total_active_seats += st['aktif_masa']
        total_occupied += st['dolu_masa']
        total_empty += st['bos_masa']
        bakim_say = max(0, st['toplam_masa'] - st['aktif_masa'])
        total_maint += bakim_say
        ha = hall_att[h.id]
        salon_karsilastirma.append({
            'id': str(h.id),
            'ad': h.ad,
            'kod': h.kod,
            'durum': h.durum,
            'durum_label': h.get_durum_display(),
            'toplam_masa': st['toplam_masa'],
            'aktif_masa': st['aktif_masa'],
            'dolu_masa': st['dolu_masa'],
            'bos_masa': st['bos_masa'],
            'bakim_masa': bakim_say,
            'doluluk_orani': round((st['dolu_masa'] / st['aktif_masa']) * 100) if st['aktif_masa'] else 0,
            'katilim_orani': round((ha['present'] / ha['total']) * 100) if ha['total'] else 0,
            'toplam_dolap': toplam_dolap,
            'atanmis_dolap': atanmis_dolap,
        })

    # Geçici oturma ortalaması (tarih filtreli)
    temp_qs = EtutTempSeating.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        baslangic_zamani__date__range=(start_date, end_date),
    )
    temp_count = temp_qs.count()
    avg_temp_min = 0
    durations = [
        int((t.bitis_zamani - t.baslangic_zamani).total_seconds() // 60)
        for t in temp_qs.filter(bitis_zamani__isnull=False)
        if t.bitis_zamani and t.bitis_zamani >= t.baslangic_zamani
    ]
    if durations:
        avg_temp_min = round(sum(durations) / len(durations))

    return {
        'baslangic': start_date.isoformat(),
        'bitis': end_date.isoformat(),
        'kpi': {
            'ortalama_doluluk': round((total_occupied / total_active_seats) * 100) if total_active_seats else 0,
            'katilim_orani': katilim_orani,
            'gecici_oturma_sayisi': temp_count,
            'gecici_oturma_ort_dk': avg_temp_min,
            'izinli_orani': izinli_orani,
            'toplam_masa': total_occupied + total_empty + total_maint,
            'dolu_masa': total_occupied,
            'bos_masa': total_empty,
            'bakim_masa': total_maint,
            'toplam_dolap': toplam_dolap,
            'atanmis_dolap': atanmis_dolap,
            'bos_dolap': bos_dolap,
            'anahtar_teslim': anahtar_teslim,
            'anahtar_bekleyen': anahtar_bekleyen,
            'aktif_izinli_ogrenci': aktif_izinli_ogrenci,
        },
        'dolap_dagilim': {
            'assigned': atanmis_dolap,
            'available': bos_dolap,
            'maintenance': bakim_dolap,
            'out_of_service': kullanim_disi_dolap,
            'key_given': anahtar_teslim,
            'key_pending': anahtar_bekleyen,
        },
        'dagilim': status_counts,
        'trend': trend,
        'en_yogun_saatler': en_yogun_saatler,
        'salon_karsilastirma': salon_karsilastirma,
    }
