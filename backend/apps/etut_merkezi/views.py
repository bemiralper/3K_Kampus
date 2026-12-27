"""Etüt Merkezi v2 — %100 auth/tenant/rol korumalı ve CSRF-uyumlu REST uçları."""
from __future__ import annotations

import csv
import io
import logging
import re
from datetime import timedelta

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.http import HttpResponse
from django.utils import timezone

logger = logging.getLogger(__name__)

from apps.ogrenci.domain.models import Ogrenci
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
from .models import (
    EtutAttendanceRecord,
    EtutAttendanceSession,
    EtutAuditLog,
    EtutExemption,
    EtutHall,
    EtutLocker,
    EtutLockerAssignment,
    EtutNotifyConfig,
    EtutNotifyLog,
    EtutSchedule,
    EtutScheduleTemplate,
    EtutSeat,
    EtutSeatAssignment,
    EtutTempSeating,
)
from .security import (
    assert_student_in_scope,
    etut_endpoint,
    json_err,
    json_ok,
    parse_safe_date,
    parse_safe_datetime,
    parse_safe_time,
    pick_allowed,
    read_json_body,
)
from .serializers import (
    serialize_attendance_record,
    serialize_audit_log,
    serialize_exemption,
    serialize_hall,
    serialize_locker,
    serialize_schedule,
    serialize_schedule_template,
    serialize_seat,
    serialize_session,
    serialize_temp_seating,
    student_summary_map,
)
from .services import (
    assign_locker,
    assign_seat,
    bulk_create_lockers,
    bulk_create_seats,
    compute_analytics,
    create_temp_seating,
    delete_hall,
    end_locker_assignment,
    end_seat_assignment,
    end_temp_seating,
    expire_overdue_temp_seatings,
    get_hall_stats_map,
    log_audit,
    patch_schedule,
    record_attendance_batch,
    replace_student_exemptions,
    toggle_locker_key,
)


def _scoped_hall(ctx: dict, hall_id) -> EtutHall | None:
    return EtutHall.objects.filter(
        id=hall_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
    ).first()


def _scoped_seat(ctx: dict, hall_id, seat_id) -> EtutSeat | None:
    return EtutSeat.objects.select_related('hall').filter(
        id=seat_id, hall_id=hall_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
    ).first()


def _scoped_locker(ctx: dict, locker_id) -> EtutLocker | None:
    return EtutLocker.objects.filter(
        id=locker_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
    ).first()


def _require_kutuphane_hizmeti(request, ctx: dict, ogrenci_id: int) -> None:
    """Yeni masa, dolap veya geçici oturma ataması yalnızca kütüphane hizmeti olan öğrenciye yapılır."""
    from apps.ogrenci.services.hizmet_erisim import student_has_hizmet_turu
    from shared.context import get_secili_egitim_yili_id

    if student_has_hizmet_turu(
        ogrenci_id,
        'kutuphane',
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=get_secili_egitim_yili_id(request),
    ):
        return
    raise ValueError(
        'Bu öğrencinin seçili eğitim yılında kütüphane hizmeti yok. '
        'Atama için önce sözleşmeye kütüphane hizmeti eklenmeli.'
    )


def _coach_student_ids_for_user(user) -> set[int]:
    """Kullanıcının aktif koç profiline birincil olarak atanmış öğrenci ID'leri."""
    from apps.coaching.services.coach_access import (
        get_active_coach_student_ids,
        get_coach_profile,
    )
    cp = get_coach_profile(user)
    if cp is None:
        return set()
    return set(get_active_coach_student_ids(cp))


def _safe_filename(raw: str) -> str:
    clean = re.sub(r'[^A-Za-z0-9._-]+', '_', (raw or 'etut_rapor').strip())
    return clean[:80] or 'etut_rapor'


# ─── Overview (Salonlar & Yoklama açılış ekranı) ────────────────────────────
@etut_endpoint(access='READ', methods=['GET'])
def api_overview(request):
    ctx = request.etut_ctx
    expire_overdue_temp_seatings(ctx)
    try:
        target_date = parse_safe_date(request.GET.get('tarih'), default=timezone.localdate())
    except ValueError as exc:
        return json_err(str(exc), 400)

    halls = list(
        EtutHall.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    )
    stats_map = get_hall_stats_map(ctx, halls, target_date=target_date)
    toplam_masa = sum(s['aktif_masa'] for s in stats_map.values())
    dolu_masa = sum(s['dolu_masa'] for s in stats_map.values())
    aktif_oturum = sum(s['aktif_oturum_sayisi'] for s in stats_map.values())

    locker_qs = EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    toplam_dolap = locker_qs.count()
    dolu_dolap = locker_qs.filter(durum=LockerStatus.ASSIGNED).count()
    musait_dolap = locker_qs.filter(durum=LockerStatus.AVAILABLE).count()
    gecici_aktif = EtutTempSeating.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=TempSeatingStatus.ACTIVE,
    ).count()

    return json_ok({
        'tarih': target_date.isoformat(),
        'role': {'is_admin': ctx['is_admin'], 'is_coach': ctx['is_coach']},
        'summary': {
            'toplam_salon': len(halls),
            'aktif_salon': sum(1 for h in halls if h.durum == HallStatus.ACTIVE),
            'toplam_masa': toplam_masa,
            'dolu_masa': dolu_masa,
            'masa_doluluk_orani': round((dolu_masa / toplam_masa) * 100) if toplam_masa else 0,
            'toplam_dolap': toplam_dolap,
            'dolu_dolap': dolu_dolap,
            'musait_dolap': musait_dolap,
            'aktif_oturum': aktif_oturum,
            'gecici_oturma': gecici_aktif,
        },
        'halls': [serialize_hall(h, stats=stats_map[h.id]) for h in halls],
    })


# ─── Salonlar ───────────────────────────────────────────────────────────────
@etut_endpoint(access='READ', methods=['GET', 'POST'])
def api_halls(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        qs = EtutHall.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
        search = (request.GET.get('search') or '').strip()
        if search:
            qs = qs.filter(Q(ad__icontains=search) | Q(kod__icontains=search))
        durum = (request.GET.get('durum') or '').strip().upper()
        if durum in {c[0] for c in HallStatus.choices}:
            qs = qs.filter(durum=durum)
        halls = list(qs)
        smap = get_hall_stats_map(ctx, halls)
        return json_ok([serialize_hall(h, stats=smap[h.id]) for h in halls])

    if not ctx['is_admin']:
        return json_err('Salon oluşturma yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, ['ad', 'kod', 'aciklama', 'kapasite', 'durum', 'kurallar', 'calisma_saatleri', 'max_gecici_sure_saat'])
    ad = str(fields.get('ad') or '').strip()
    kod = str(fields.get('kod') or '').strip().upper()
    if not ad or not kod:
        return json_err('Salon adı ve kodu zorunludur.', 400)
    durum = str(fields.get('durum') or HallStatus.ACTIVE).upper()
    if durum not in {c[0] for c in HallStatus.choices}:
        return json_err('Geçersiz salon durumu.', 400)
    try:
        kapasite = max(0, int(fields.get('kapasite', 0)))
        max_gecici = max(1, int(fields.get('max_gecici_sure_saat', 4)))
    except (TypeError, ValueError):
        return json_err('Kapasite ve süre sayısal olmalıdır.', 400)
    if EtutHall.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], kod=kod, is_deleted=False).exists():
        return json_err('Bu kodla kayıtlı bir salon zaten var.', 409)
    hall = EtutHall.objects.create(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        ad=ad[:150],
        kod=kod[:24],
        aciklama=str(fields.get('aciklama') or ''),
        kapasite=kapasite,
        durum=durum,
        kurallar=str(fields.get('kurallar') or ''),
        calisma_saatleri=fields.get('calisma_saatleri') if isinstance(fields.get('calisma_saatleri'), dict) else {},
        max_gecici_sure_saat=max_gecici,
        created_by=ctx['user_id'],
    )
    log_audit(ctx, 'hall', hall.id, AuditAction.CREATE, f'Salon oluşturuldu: {hall.ad}')
    return json_ok(serialize_hall(hall), status=201)


@etut_endpoint(access='READ', methods=['GET', 'PATCH', 'DELETE'])
def api_hall_detail(request, hall_id):
    ctx = request.etut_ctx
    hall = _scoped_hall(ctx, hall_id)
    if not hall:
        return json_err('Salon bulunamadı.', 404)

    if request.method == 'GET':
        smap = get_hall_stats_map(ctx, [hall])
        return json_ok(serialize_hall(hall, stats=smap[hall.id]))

    if not ctx['is_admin']:
        return json_err('Bu işlem yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')

    if request.method == 'DELETE':
        try:
            delete_hall(ctx, hall)
        except ValueError as exc:
            return json_err(str(exc), 400)
        return json_ok({'deleted': True})

    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, ['ad', 'kod', 'aciklama', 'kapasite', 'durum', 'kurallar', 'calisma_saatleri', 'max_gecici_sure_saat'])
    update_fields = ['updated_at']
    if 'ad' in fields and str(fields['ad']).strip():
        hall.ad = str(fields['ad']).strip()[:150]
        update_fields.append('ad')
    if 'kod' in fields and str(fields['kod']).strip():
        hall.kod = str(fields['kod']).strip().upper()[:24]
        update_fields.append('kod')
    if 'max_gecici_sure_saat' in fields:
        try:
            hall.max_gecici_sure_saat = max(1, min(24, int(fields['max_gecici_sure_saat'])))
        except (TypeError, ValueError):
            return json_err('Geçici oturma üst süresi sayısal olmalıdır.', 400)
        update_fields.append('max_gecici_sure_saat')
    if 'aciklama' in fields:
        hall.aciklama = str(fields['aciklama'] or '')
        update_fields.append('aciklama')
    if 'kurallar' in fields:
        hall.kurallar = str(fields['kurallar'] or '')
        update_fields.append('kurallar')
    if 'kapasite' in fields:
        try:
            hall.kapasite = max(0, int(fields['kapasite']))
        except (TypeError, ValueError):
            return json_err('Kapasite sayısal olmalıdır.', 400)
        update_fields.append('kapasite')
    if 'durum' in fields:
        d = str(fields['durum']).upper()
        if d not in {c[0] for c in HallStatus.choices}:
            return json_err('Geçersiz salon durumu.', 400)
        hall.durum = d
        update_fields.append('durum')
    if 'calisma_saatleri' in fields and isinstance(fields['calisma_saatleri'], dict):
        hall.calisma_saatleri = fields['calisma_saatleri']
        update_fields.append('calisma_saatleri')
    hall.save(update_fields=update_fields)
    log_audit(ctx, 'hall', hall.id, AuditAction.UPDATE, f'Salon güncellendi: {hall.ad}')
    smap = get_hall_stats_map(ctx, [hall])
    return json_ok(serialize_hall(hall, stats=smap[hall.id]))


# ─── Masalar ────────────────────────────────────────────────────────────────
@etut_endpoint(access='READ', methods=['GET', 'POST'])
def api_hall_seats(request, hall_id):
    ctx = request.etut_ctx
    hall = _scoped_hall(ctx, hall_id)
    if not hall:
        return json_err('Salon bulunamadı.', 404)

    if request.method == 'GET':
        qs = EtutSeat.objects.filter(hall=hall, is_deleted=False)
        durum = (request.GET.get('durum') or '').strip().upper()
        if durum in {c[0] for c in SeatStatus.choices}:
            qs = qs.filter(durum=durum)
        seats = list(qs)
        active_map = {
            a.seat_id: a
            for a in EtutSeatAssignment.objects.filter(hall=hall, durum=AssignmentStatus.ACTIVE)
        }
        smap = student_summary_map({a.ogrenci_id for a in active_map.values()})
        return json_ok([serialize_seat(s, active_assignment=active_map.get(s.id), student_map=smap) for s in seats])

    if not ctx['is_admin']:
        return json_err('Masa ekleme yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, [
        'masa_no', 'etiket', 'bolge', 'masa_tipi',
        'priz_var_mi', 'lamba_var_mi',
        'pozisyon_x', 'pozisyon_y', 'pozisyon_w', 'pozisyon_h',
        'sira', 'durum',
    ])
    masa_no = str(fields.get('masa_no') or '').strip()[:24]
    if not masa_no:
        return json_err('Masa numarası zorunludur.', 400)
    if EtutSeat.objects.filter(hall=hall, masa_no=masa_no, is_deleted=False).exists():
        return json_err('Bu numarada bir masa zaten mevcut.', 409)
    masa_tipi = str(fields.get('masa_tipi') or SeatType.STANDARD).upper()
    if masa_tipi not in {c[0] for c in SeatType.choices}:
        masa_tipi = SeatType.STANDARD
    seat = EtutSeat.objects.create(
        hall=hall,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        masa_no=masa_no,
        etiket=str(fields.get('etiket') or '')[:60],
        bolge=str(fields.get('bolge') or '')[:40],
        masa_tipi=masa_tipi,
        priz_var_mi=bool(fields.get('priz_var_mi', False)),
        lamba_var_mi=bool(fields.get('lamba_var_mi', False)),
        pozisyon_x=float(fields.get('pozisyon_x') or 0),
        pozisyon_y=float(fields.get('pozisyon_y') or 0),
        pozisyon_w=max(1, int(fields.get('pozisyon_w') or 1)),
        pozisyon_h=max(1, int(fields.get('pozisyon_h') or 1)),
        sira=int(fields.get('sira') or 0),
        durum=SeatStatus.AVAILABLE,
    )
    return json_ok(serialize_seat(seat), status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['POST'])
def api_hall_seats_bulk(request, hall_id):
    ctx = request.etut_ctx
    hall = _scoped_hall(ctx, hall_id)
    if not hall:
        return json_err('Salon bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    try:
        res = bulk_create_seats(
            ctx, hall,
            prefix=str(body.get('prefix') or 'M-'),
            start=int(body.get('start', 1)),
            count=int(body.get('count', 0)),
            bolge=str(body.get('bolge') or ''),
        )
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok(res, status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['PATCH', 'DELETE'])
def api_hall_seat_detail(request, hall_id, seat_id):
    ctx = request.etut_ctx
    seat = _scoped_seat(ctx, hall_id, seat_id)
    if not seat:
        return json_err('Masa bu salonda bulunamadı.', 404)
    if request.method == 'DELETE':
        if EtutSeatAssignment.objects.filter(seat=seat, durum=AssignmentStatus.ACTIVE).exists():
            return json_err('Aktif ataması olan masa silinemez.', 400)
        if EtutTempSeating.objects.filter(seat=seat, durum=TempSeatingStatus.ACTIVE).exists():
            return json_err('Aktif geçici oturma bulunan masa silinemez.', 400)
        seat.is_deleted = True
        seat.save(update_fields=['is_deleted', 'updated_at'])
        return json_ok({'deleted': True})

    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, [
        'etiket', 'bolge', 'masa_tipi',
        'priz_var_mi', 'lamba_var_mi',
        'pozisyon_x', 'pozisyon_y', 'pozisyon_w', 'pozisyon_h',
        'sira', 'durum',
    ])
    update_fields = ['updated_at']
    if 'etiket' in fields:
        seat.etiket = str(fields['etiket'] or '')[:60]
        update_fields.append('etiket')
    if 'bolge' in fields:
        seat.bolge = str(fields['bolge'] or '')[:40]
        update_fields.append('bolge')
    if 'masa_tipi' in fields:
        mt = str(fields['masa_tipi']).upper()
        if mt not in {c[0] for c in SeatType.choices}:
            return json_err('Geçersiz masa tipi.', 400)
        seat.masa_tipi = mt
        update_fields.append('masa_tipi')
    if 'priz_var_mi' in fields:
        seat.priz_var_mi = bool(fields['priz_var_mi'])
        update_fields.append('priz_var_mi')
    if 'lamba_var_mi' in fields:
        seat.lamba_var_mi = bool(fields['lamba_var_mi'])
        update_fields.append('lamba_var_mi')
    for pos_field in ('pozisyon_x', 'pozisyon_y'):
        if pos_field in fields:
            setattr(seat, pos_field, float(fields[pos_field] or 0))
            update_fields.append(pos_field)
    for dim_field in ('pozisyon_w', 'pozisyon_h'):
        if dim_field in fields:
            setattr(seat, dim_field, max(1, int(fields[dim_field] or 1)))
            update_fields.append(dim_field)
    if 'sira' in fields:
        seat.sira = max(0, int(fields['sira'] or 0))
        update_fields.append('sira')
    if 'durum' in fields:
        d = str(fields['durum']).upper()
        if d not in {c[0] for c in SeatStatus.choices}:
            return json_err('Geçersiz masa durumu.', 400)
        if d != SeatStatus.OCCUPIED and EtutSeatAssignment.objects.filter(seat=seat, durum=AssignmentStatus.ACTIVE).exists():
            return json_err('Aktif ataması olan masanın durumu değiştirilemez. Önce atamayı sonlandırın.', 409)
        if d not in (SeatStatus.OCCUPIED, SeatStatus.RESERVED) and EtutTempSeating.objects.filter(seat=seat, durum=TempSeatingStatus.ACTIVE).exists():
            return json_err('Aktif geçici oturma bulunan masanın durumu değiştirilemez. Önce geçici oturmayı sonlandırın.', 409)
        seat.durum = d
        update_fields.append('durum')
    seat.save(update_fields=update_fields)
    return json_ok(serialize_seat(seat))


# ─── Dolaplar ───────────────────────────────────────────────────────────────
@etut_endpoint(access='READ', methods=['GET', 'POST'])
def api_lockers(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        qs = EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
        search = (request.GET.get('search') or '').strip()
        if search:
            qs = qs.filter(Q(dolap_no__icontains=search) | Q(blok__icontains=search))
        durum = (request.GET.get('durum') or '').strip().upper()
        if durum in {c[0] for c in LockerStatus.choices}:
            qs = qs.filter(durum=durum)
        boyut = (request.GET.get('boyut') or '').strip().upper()
        if boyut in {c[0] for c in LockerSize.choices}:
            qs = qs.filter(boyut=boyut)
        kilit = (request.GET.get('kilit_tipi') or '').strip().upper()
        if kilit in {c[0] for c in LockerLockType.choices}:
            qs = qs.filter(kilit_tipi=kilit)
        lockers = list(qs)
        active_map = {
            a.locker_id: a
            for a in EtutLockerAssignment.objects.filter(
                kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
            )
        }
        smap = student_summary_map({a.ogrenci_id for a in active_map.values()})
        return json_ok(
            [serialize_locker(lk, active_assignment=active_map.get(lk.id), student_map=smap) for lk in lockers],
            role={'is_admin': ctx['is_admin']},
        )

    if not ctx['is_admin']:
        return json_err('Dolap oluşturma yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, ['blok', 'dolap_no', 'boyut', 'kilit_tipi', 'anahtar_no', 'durum', 'notlar'])
    dolap_no = str(fields.get('dolap_no') or '').strip()[:24]
    if not dolap_no:
        return json_err('Dolap numarası zorunludur.', 400)
    boyut = str(fields.get('boyut') or LockerSize.STANDARD).upper()
    kilit = str(fields.get('kilit_tipi') or LockerLockType.KEY).upper()
    durum = str(fields.get('durum') or LockerStatus.AVAILABLE).upper()
    if boyut not in {c[0] for c in LockerSize.choices} or kilit not in {c[0] for c in LockerLockType.choices}:
        return json_err('Geçersiz dolap boyutu veya kilit tipi.', 400)
    if durum not in (LockerStatus.AVAILABLE, LockerStatus.MAINTENANCE, LockerStatus.OUT_OF_SERVICE):
        return json_err('Geçersiz başlangıç dolap durumu.', 400)
    if EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], dolap_no=dolap_no, is_deleted=False).exists():
        return json_err('Bu numarada bir dolap zaten mevcut.', 409)
    lk = EtutLocker.objects.create(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        blok=str(fields.get('blok') or 'A Blok')[:32],
        dolap_no=dolap_no,
        boyut=boyut,
        kilit_tipi=kilit,
        anahtar_no=str(fields.get('anahtar_no') or '')[:24],
        durum=durum,
        notlar=str(fields.get('notlar') or ''),
    )
    log_audit(ctx, 'locker', lk.id, AuditAction.CREATE, f'Dolap oluşturuldu: {lk.dolap_no}')
    return json_ok(serialize_locker(lk), status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['POST'])
def api_lockers_bulk(request):
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    try:
        res = bulk_create_lockers(
            ctx,
            blok=str(body.get('blok') or 'A Blok'),
            prefix=str(body.get('prefix') or 'D-'),
            start=int(body.get('start', 1)),
            count=int(body.get('count', 0)),
            boyut=str(body.get('boyut') or LockerSize.STANDARD).upper(),
            kilit_tipi=str(body.get('kilit_tipi') or LockerLockType.KEY).upper(),
            durum=str(body.get('durum') or LockerStatus.AVAILABLE).upper(),
            notlar=str(body.get('notlar') or ''),
        )
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok(res, status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['PATCH', 'DELETE'])
def api_locker_detail(request, locker_id):
    ctx = request.etut_ctx
    lk = _scoped_locker(ctx, locker_id)
    if not lk:
        return json_err('Dolap bulunamadı.', 404)
    if request.method == 'DELETE':
        if EtutLockerAssignment.objects.filter(locker=lk, durum=AssignmentStatus.ACTIVE).exists():
            return json_err('Aktif ataması olan dolap silinemez.', 400)
        lk.is_deleted = True
        lk.save(update_fields=['is_deleted', 'updated_at'])
        log_audit(ctx, 'locker', lk.id, AuditAction.DELETE, f'Dolap silindi: {lk.dolap_no}')
        return json_ok({'deleted': True})

    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, ['blok', 'dolap_no', 'boyut', 'kilit_tipi', 'anahtar_no', 'durum', 'notlar'])
    update_fields = ['updated_at']
    if 'blok' in fields:
        lk.blok = str(fields['blok'] or 'A Blok')[:32]
        update_fields.append('blok')
    if 'dolap_no' in fields:
        val = str(fields['dolap_no'] or '').strip()[:24]
        if not val:
            return json_err('Dolap numarası boş olamaz.', 400)
        lk.dolap_no = val
        update_fields.append('dolap_no')
    if 'boyut' in fields:
        v = str(fields['boyut']).upper()
        if v not in {c[0] for c in LockerSize.choices}:
            return json_err('Geçersiz boyut.', 400)
        lk.boyut = v
        update_fields.append('boyut')
    if 'kilit_tipi' in fields:
        v = str(fields['kilit_tipi']).upper()
        if v not in {c[0] for c in LockerLockType.choices}:
            return json_err('Geçersiz kilit tipi.', 400)
        lk.kilit_tipi = v
        update_fields.append('kilit_tipi')
    if 'anahtar_no' in fields:
        lk.anahtar_no = str(fields['anahtar_no'] or '')[:24]
        update_fields.append('anahtar_no')
    if 'durum' in fields:
        v = str(fields['durum']).upper()
        if v not in {c[0] for c in LockerStatus.choices}:
            return json_err('Geçersiz durum.', 400)
        if v != LockerStatus.ASSIGNED and EtutLockerAssignment.objects.filter(locker=lk, durum=AssignmentStatus.ACTIVE).exists():
            return json_err('Aktif ataması olan dolabın durumu değiştirilemez. Önce atamayı sonlandırın.', 409)
        lk.durum = v
        update_fields.append('durum')
    if 'notlar' in fields:
        lk.notlar = str(fields['notlar'] or '')
        update_fields.append('notlar')
    try:
        lk.save(update_fields=update_fields)
    except IntegrityError:
        return json_err('Bu numarada bir dolap zaten mevcut.', 409)
    log_audit(ctx, 'locker', lk.id, AuditAction.UPDATE, f'Dolap güncellendi: {lk.dolap_no}')
    return json_ok(serialize_locker(lk))


# ─── Öğrenci & Kaynak (Birleşik Liste, Arama, TC, Sayfalama, ?ogrenci_id=) ─
@etut_endpoint(access='READ', methods=['GET'])
def api_student_resources(request):
    ctx = request.etut_ctx
    expire_overdue_temp_seatings(ctx)

    try:
        page = max(1, int(request.GET.get('page', 1)))
        page_size = max(1, min(100, int(request.GET.get('page_size', 30))))
    except ValueError:
        return json_err('Geçersiz sayfalama parametresi.', 400)

    qs = Ogrenci.objects.filter(kurum_id=ctx['kurum_id'])
    if hasattr(Ogrenci, 'sube_id'):
        qs = qs.filter(sube_id=ctx['sube_id'])

    hizmet_param = (request.GET.get('hizmet') or '').strip().lower()
    if hizmet_param == 'kutuphane':
        from apps.ogrenci.services.hizmet_erisim import ogrenci_ids_with_hizmet_turu
        from shared.context import get_secili_egitim_yili_id

        kutuphane_ids = ogrenci_ids_with_hizmet_turu(
            'kutuphane',
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=get_secili_egitim_yili_id(request),
        )
        qs = qs.filter(aktif_mi=True, id__in=kutuphane_ids)

    ogrenci_param = request.GET.get('ogrenci_id') or request.GET.get('ogrenci')
    if ogrenci_param:
        try:
            qs = qs.filter(id=int(ogrenci_param))
        except ValueError:
            return json_err('Geçersiz öğrenci filtresi.', 400)

    search = (request.GET.get('search') or '').strip()
    if search:
        terms = [t for t in search.split() if t]
        for term in terms:
            qs = qs.filter(
                Q(ad__icontains=term) | Q(soyad__icontains=term) | Q(tc_kimlik_no__icontains=term)
            )

    fotosuz = request.GET.get('fotosuz') in ('1', 'true', 'yes')
    if fotosuz:
        qs = qs.filter(Q(profil_foto__isnull=True) | Q(profil_foto=''))

    seat_active = list(
        EtutSeatAssignment.objects.select_related('hall', 'seat')
        .filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE)
    )
    locker_active = list(
        EtutLockerAssignment.objects.select_related('locker')
        .filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE)
    )
    temp_active = list(
        EtutTempSeating.objects.select_related('hall', 'seat')
        .filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=TempSeatingStatus.ACTIVE)
    )
    seat_by_student = {a.ogrenci_id: a for a in seat_active}
    locker_by_student = {a.ogrenci_id: a for a in locker_active}
    temp_by_student = {t.ogrenci_id: t for t in temp_active}

    flt = (request.GET.get('filter') or 'all').strip().lower()
    if flt == 'no_seat':
        qs = qs.exclude(id__in=seat_by_student.keys())
    elif flt == 'pending_key':
        pending_ids = [a.ogrenci_id for a in locker_active if a.anahtar_durumu == KeyStatus.PENDING]
        qs = qs.filter(id__in=pending_ids)
    elif flt == 'temp':
        qs = qs.filter(id__in=temp_by_student.keys())
    elif flt == 'missing_locker':
        qs = qs.exclude(id__in=locker_by_student.keys())

    my_student_ids = _coach_student_ids_for_user(request.user)
    total = qs.count()
    students = list(qs.order_by('ad', 'soyad')[(page - 1) * page_size: page * page_size])
    items = []
    for st in students:
        sa = seat_by_student.get(st.id)
        la = locker_by_student.get(st.id)
        ts = temp_by_student.get(st.id)
        raw_foto = str(getattr(st, 'profil_foto', '') or '').strip()
        foto = raw_foto if (not raw_foto or raw_foto.startswith(('http://', 'https://', '/'))) else f'/media/{raw_foto.lstrip("/")}'
        is_mine = st.id in my_student_ids
        items.append({
            'ogrenci_id': st.id,
            'ad_soyad': f'{st.ad or ""} {st.soyad or ""}'.strip(),
            'sinif_id': None,
            'has_photo': bool(foto),
            'fotograf': foto,
            'is_my_student': is_mine,
            'can_view_360': True if ctx['is_admin'] else is_mine,
            'seat': {
                'assignment_id': str(sa.id),
                'hall_id': str(sa.hall_id),
                'hall_adi': sa.hall.ad,
                'masa_no': sa.seat.masa_no,
                'atama_tipi': sa.atama_tipi,
                'atama_tipi_label': sa.get_atama_tipi_display(),
            } if sa else None,
            'temp_seating': {
                'id': str(ts.id),
                'hall_adi': ts.hall.ad,
                'masa_no': ts.seat.masa_no,
                'beklenen_bitis_zamani': ts.beklenen_bitis_zamani.isoformat(),
                'sebep': ts.sebep,
            } if ts else None,
            'locker': {
                'assignment_id': str(la.id),
                'locker_id': str(la.locker_id),
                'dolap_no': la.locker.dolap_no,
                'blok': la.locker.blok,
                'anahtar_durumu': la.anahtar_durumu,
                'anahtar_durumu_label': la.get_anahtar_durumu_display(),
                'anahtar_son_islem_at': la.anahtar_son_islem_at.isoformat() if la.anahtar_son_islem_at else None,
            } if la else None,
        })

    total_all_students = qs.count() if flt == 'all' and not search and not fotosuz and not ogrenci_param else (
        Ogrenci.objects.filter(kurum_id=ctx['kurum_id']).filter(
            **({'sube_id': ctx['sube_id']} if hasattr(Ogrenci, 'sube_id') else {})
        ).count()
    )
    return json_ok({
        'page': page,
        'page_size': page_size,
        'total': total,
        'counts': {
            'all': total_all_students,
            'has_seat': len(seat_by_student),
            'no_seat': max(0, total_all_students - len(seat_by_student)),
            'has_locker': len(locker_by_student),
            'pending_key': sum(1 for a in locker_active if a.anahtar_durumu == KeyStatus.PENDING),
            'temp': len(temp_by_student),
        },
        'items': items,
    })


# ─── Atama & Anahtar & Geçici Oturma ────────────────────────────────────────
@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_assign_seat(request):
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    try:
        student = assert_student_in_scope(ctx, body.get('ogrenci_id'))
        _require_kutuphane_hizmeti(request, ctx, student.id)
        hall = _scoped_hall(ctx, body.get('hall_id'))
        if not hall:
            return json_err('Salon bulunamadı.', 404)
        seat = _scoped_seat(ctx, hall.id, body.get('seat_id'))
        if not seat:
            return json_err('Masa bu salonda bulunamadı.', 404)
        a = assign_seat(
            ctx,
            seat=seat,
            ogrenci_id=student.id,
            atama_tipi=str(body.get('atama_tipi') or AssignmentType.PERMANENT).upper(),
            baslangic_tarihi=parse_safe_date(body.get('baslangic_tarihi'), default=timezone.localdate()),
            bitis_tarihi=parse_safe_date(body.get('bitis_tarihi')),
            notlar=str(body.get('notlar') or ''),
        )
    except PermissionError as exc:
        return json_err(str(exc), 403)
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok({'id': str(a.id)}, status=201)


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_end_seat_assignment(request, pk):
    ctx = request.etut_ctx
    a = EtutSeatAssignment.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not a:
        return json_err('Atama bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    try:
        end_seat_assignment(ctx, a, sebep=str(body.get('sebep') or ''))
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok({'ended': True})


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_assign_locker(request):
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    try:
        student = assert_student_in_scope(ctx, body.get('ogrenci_id'))
        _require_kutuphane_hizmeti(request, ctx, student.id)
        lk = _scoped_locker(ctx, body.get('locker_id'))
        if not lk:
            return json_err('Dolap bulunamadı.', 404)
        a = assign_locker(
            ctx,
            locker=lk,
            ogrenci_id=student.id,
            atama_tipi=str(body.get('atama_tipi') or AssignmentType.PERMANENT).upper(),
            baslangic_tarihi=parse_safe_date(body.get('baslangic_tarihi'), default=timezone.localdate()),
            bitis_tarihi=parse_safe_date(body.get('bitis_tarihi')),
            anahtar_durumu=str(body.get('anahtar_durumu') or KeyStatus.PENDING).upper(),
            anahtar_no=str(body.get('anahtar_no') or ''),
            depozit_odendi=body.get('depozit_odendi', 0),
            notlar=str(body.get('notlar') or ''),
        )
    except PermissionError as exc:
        return json_err(str(exc), 403)
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok({'id': str(a.id)}, status=201)


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_end_locker_assignment(request, pk):
    ctx = request.etut_ctx
    a = EtutLockerAssignment.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not a:
        return json_err('Dolap ataması bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    try:
        _, warnings = end_locker_assignment(
            ctx, a,
            sebep=str(body.get('sebep') or ''),
            depozit_iade_edildi=bool(body.get('depozit_iade_edildi', False)),
            anahtar_iade_alindi=bool(body.get('anahtar_iade_alindi', False)),
        )
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok({'ended': True, 'warnings': warnings})


@etut_endpoint(access='COACH_OPS', methods=['POST', 'PATCH'])
def api_toggle_locker_key(request, pk):
    ctx = request.etut_ctx
    a = EtutLockerAssignment.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not a:
        return json_err('Dolap ataması bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    try:
        updated = toggle_locker_key(ctx, a, str(body.get('anahtar_durumu') or '').upper())
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok({
        'id': str(updated.id),
        'anahtar_durumu': updated.anahtar_durumu,
        'anahtar_durumu_label': updated.get_anahtar_durumu_display(),
        'anahtar_son_islem_at': updated.anahtar_son_islem_at.isoformat() if updated.anahtar_son_islem_at else None,
    })


@etut_endpoint(access='COACH_OPS', methods=['GET', 'POST'])
def api_temp_seatings(request):
    ctx = request.etut_ctx
    expire_overdue_temp_seatings(ctx)
    if request.method == 'GET':
        rows = list(
            EtutTempSeating.objects.select_related('hall', 'seat')
            .filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=TempSeatingStatus.ACTIVE)
        )
        smap = student_summary_map({r.ogrenci_id for r in rows})
        return json_ok([serialize_temp_seating(r, student_map=smap) for r in rows])

    body, err = read_json_body(request)
    if err:
        return err
    try:
        student = assert_student_in_scope(ctx, body.get('ogrenci_id'))
        _require_kutuphane_hizmeti(request, ctx, student.id)
        hall = _scoped_hall(ctx, body.get('hall_id'))
        if not hall:
            return json_err('Salon bulunamadı.', 404)
        seat = _scoped_seat(ctx, hall.id, body.get('seat_id'))
        if not seat:
            return json_err('Masa bu salonda bulunamadı.', 404)
        start_dt = parse_safe_datetime(body.get('baslangic_zamani')) or timezone.now()
        end_dt = parse_safe_datetime(body.get('beklenen_bitis_zamani')) or (start_dt + timedelta(hours=2))
        ts = create_temp_seating(
            ctx, seat=seat, ogrenci_id=student.id,
            baslangic_zamani=start_dt, beklenen_bitis_zamani=end_dt,
            sebep=str(body.get('sebep') or 'Sınav Hazırlık'),
            notlar=str(body.get('notlar') or ''),
        )
    except PermissionError as exc:
        return json_err(str(exc), 403)
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok(serialize_temp_seating(ts), status=201)


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_end_temp_seating(request, pk):
    ctx = request.etut_ctx
    ts = EtutTempSeating.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not ts:
        return json_err('Geçici oturma bulunamadı.', 404)
    try:
        end_temp_seating(ctx, ts)
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok({'ended': True})


# ─── Program & Şablonlar ────────────────────────────────────────────────────
@etut_endpoint(access='READ', methods=['GET', 'POST'])
def api_schedules(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        include_all = request.GET.get('include_all') in ('1', 'true', 'yes')
        qs = EtutSchedule.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
        if not include_all:
            qs = qs.filter(aktif_mi=True)
        rows = list(qs.order_by('-aktif_mi', '-updated_at'))
        return json_ok([serialize_schedule(r) for r in rows], role={'is_admin': ctx['is_admin']})

    if not ctx['is_admin']:
        return json_err('Program oluşturma yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    ad = str(body.get('ad') or 'Haftalık Etüt Programı').strip()[:120]
    plan = body.get('haftalik_plan') if isinstance(body.get('haftalik_plan'), dict) else {}
    activate = bool(body.get('activate', True))
    if activate:
        EtutSchedule.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True).update(aktif_mi=False)
    sc = EtutSchedule.objects.create(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        ad=ad,
        haftalik_plan=plan,
        aktif_mi=activate,
        updated_by=ctx['user_id'],
    )
    log_audit(ctx, 'schedule', sc.id, AuditAction.CREATE, f'Program oluşturuldu: {sc.ad}')
    return json_ok(serialize_schedule(sc), status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['PATCH', 'DELETE'])
def api_schedule_detail(request, pk):
    ctx = request.etut_ctx
    sc = EtutSchedule.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not sc:
        return json_err('Program bulunamadı.', 404)
    if request.method == 'DELETE':
        sc.delete()
        log_audit(ctx, 'schedule', pk, AuditAction.DELETE, f'Program silindi: {sc.ad}')
        return json_ok({'deleted': True})
    body, err = read_json_body(request)
    if err:
        return err
    try:
        if body.get('aktif_mi') is True and not sc.aktif_mi:
            EtutSchedule.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True).update(aktif_mi=False)
            sc.aktif_mi = True
            sc.save(update_fields=['aktif_mi', 'updated_at'])
            log_audit(ctx, 'schedule', sc.id, AuditAction.STATUS_CHANGE, f'Aktif program değiştirildi: {sc.ad}')
        allowed = pick_allowed(body, ['ad', 'haftalik_plan'])
        if allowed:
            updated = patch_schedule(ctx, sc, allowed)
        else:
            updated = sc
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok(serialize_schedule(updated))


@etut_endpoint(access='READ', methods=['GET', 'POST'])
def api_schedule_templates(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        rows = list(EtutScheduleTemplate.objects.filter(kurum_id=ctx['kurum_id']))
        return json_ok([serialize_schedule_template(r) for r in rows])
    if not ctx['is_admin']:
        return json_err('Şablon oluşturma yalnızca yöneticilere açıktır.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    ad = str(body.get('ad') or '').strip()[:120]
    if not ad:
        return json_err('Şablon adı zorunludur.', 400)
    tpl = EtutScheduleTemplate.objects.create(
        kurum_id=ctx['kurum_id'],
        ad=ad,
        aciklama=str(body.get('aciklama') or '')[:255],
        haftalik_plan=body.get('haftalik_plan') if isinstance(body.get('haftalik_plan'), dict) else {},
        created_by=ctx['user_id'],
    )
    return json_ok(serialize_schedule_template(tpl), status=201)


@etut_endpoint(access='ADMIN_WRITE', methods=['DELETE'])
def api_schedule_template_detail(request, pk):
    ctx = request.etut_ctx
    tpl = EtutScheduleTemplate.objects.filter(id=pk, kurum_id=ctx['kurum_id']).first()
    if not tpl:
        return json_err('Şablon bulunamadı.', 404)
    tpl.delete()
    return json_ok({'deleted': True})


# ─── Öğrenci İzinleri ───────────────────────────────────────────────────────
@etut_endpoint(access='COACH_OPS', methods=['GET', 'POST'])
def api_exemptions(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        qs = EtutExemption.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True)
        oid = request.GET.get('ogrenci_id')
        if oid:
            try:
                qs = qs.filter(ogrenci_id=int(oid))
            except ValueError:
                return json_err('Geçersiz öğrenci ID.', 400)
        rows = list(qs)
        smap = student_summary_map({r.ogrenci_id for r in rows})
        return json_ok([serialize_exemption(r, student_map=smap) for r in rows])

    body, err = read_json_body(request)
    if err:
        return err
    try:
        student = assert_student_in_scope(ctx, body.get('ogrenci_id'))
        mode = str(body.get('tekrar_modu') or ExemptionRepeatMode.RANGE).upper()
        if mode not in {c[0] for c in ExemptionRepeatMode.choices}:
            return json_err('Geçersiz tekrar modu.', 400)
        suresiz = bool(body.get('suresiz', False))
        baslangic = parse_safe_date(body.get('baslangic_tarihi'))
        if not baslangic:
            return json_err('Başlangıç tarihi zorunludur.', 400)
        bitis = None if suresiz else parse_safe_date(body.get('bitis_tarihi'))
        if bitis and bitis < baslangic:
            return json_err('Bitiş tarihi başlangıç tarihinden önce olamaz.', 400)
        ex = EtutExemption.objects.create(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            ogrenci_id=student.id,
            tekrar_modu=mode,
            gunler=list(body.get('gunler') or []),
            periyotlar=list(body.get('periyotlar') or []),
            baslangic_tarihi=baslangic,
            bitis_tarihi=bitis,
            suresiz=suresiz,
            sebep=str(body.get('sebep') or 'Diğer')[:80],
            notlar=str(body.get('notlar') or ''),
            created_by=ctx['user_id'],
        )
    except PermissionError as exc:
        return json_err(str(exc), 403)
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    log_audit(ctx, 'exemption', ex.id, AuditAction.CREATE, f'İzin eklendi: Öğrenci #{student.id}')
    return json_ok(serialize_exemption(ex), status=201)


@etut_endpoint(access='COACH_OPS', methods=['PATCH', 'DELETE'])
def api_exemption_detail(request, pk):
    ctx = request.etut_ctx
    ex = EtutExemption.objects.filter(id=pk, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id']).first()
    if not ex:
        return json_err('İzin kaydı bulunamadı.', 404)
    if request.method == 'DELETE':
        ex.aktif_mi = False
        ex.save(update_fields=['aktif_mi', 'updated_at'])
        log_audit(ctx, 'exemption', ex.id, AuditAction.DELETE, f'İzin kaldırıldı: Öğrenci #{ex.ogrenci_id}')
        return json_ok({'deleted': True})

    body, err = read_json_body(request)
    if err:
        return err
    fields = pick_allowed(body, ['tekrar_modu', 'gunler', 'periyotlar', 'baslangic_tarihi', 'bitis_tarihi', 'suresiz', 'sebep', 'notlar'])
    try:
        if 'tekrar_modu' in fields:
            m = str(fields['tekrar_modu']).upper()
            if m not in {c[0] for c in ExemptionRepeatMode.choices}:
                return json_err('Geçersiz tekrar modu.', 400)
            ex.tekrar_modu = m
        if 'gunler' in fields:
            ex.gunler = list(fields['gunler'] or [])
        if 'periyotlar' in fields:
            ex.periyotlar = list(fields['periyotlar'] or [])
        if 'suresiz' in fields:
            ex.suresiz = bool(fields['suresiz'])
        if 'baslangic_tarihi' in fields:
            ex.baslangic_tarihi = parse_safe_date(fields['baslangic_tarihi'])
        if 'bitis_tarihi' in fields:
            ex.bitis_tarihi = None if ex.suresiz else parse_safe_date(fields['bitis_tarihi'])
        if ex.bitis_tarihi and ex.bitis_tarihi < ex.baslangic_tarihi:
            return json_err('Bitiş tarihi başlangıç tarihinden önce olamaz.', 400)
        if 'sebep' in fields:
            ex.sebep = str(fields['sebep'] or 'Diğer')[:80]
        if 'notlar' in fields:
            ex.notlar = str(fields['notlar'] or '')
    except ValueError as exc:
        return json_err(str(exc), 400)
    ex.save()
    return json_ok(serialize_exemption(ex))


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_exemptions_replace(request):
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    try:
        student = assert_student_in_scope(ctx, body.get('ogrenci_id'))
        created = replace_student_exemptions(ctx, student.id, list(body.get('items') or []))
    except PermissionError as exc:
        return json_err(str(exc), 403)
    except (ValueError, TypeError) as exc:
        return json_err(str(exc), 400)
    return json_ok([serialize_exemption(x) for x in created])


# ─── Yoklama ────────────────────────────────────────────────────────────────
@etut_endpoint(access='COACH_OPS', methods=['GET', 'POST'])
def api_attendance_sessions(request):
    ctx = request.etut_ctx
    if request.method == 'GET':
        qs = EtutAttendanceSession.objects.select_related('hall').filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        )
        hall_id = request.GET.get('hall_id')
        if hall_id:
            qs = qs.filter(hall_id=hall_id)
        tarih = request.GET.get('tarih')
        if tarih:
            try:
                qs = qs.filter(tarih=parse_safe_date(tarih))
            except ValueError as exc:
                return json_err(str(exc), 400)
        durum = (request.GET.get('durum') or '').strip().upper()
        if durum in {c[0] for c in SessionStatus.choices}:
            qs = qs.filter(durum=durum)
        sessions = list(qs[:100])
        counts_map = {s.id: {} for s in sessions}
        for row in EtutAttendanceRecord.objects.filter(session__in=sessions).values('session_id', 'durum').annotate(c=Count('id')):
            counts_map[row['session_id']][row['durum']] = row['c']
        return json_ok([serialize_session(s, counts=counts_map[s.id]) for s in sessions])

    body, err = read_json_body(request)
    if err:
        return err
    hall = _scoped_hall(ctx, body.get('hall_id'))
    if not hall:
        return json_err('Salon bulunamadı.', 404)
    try:
        tarih = parse_safe_date(body.get('tarih'), default=timezone.localdate())
        b_saat = parse_safe_time(body.get('baslangic_saati'))
        e_saat = parse_safe_time(body.get('bitis_saati'))
    except ValueError as exc:
        return json_err(str(exc), 400)
    tip = str(body.get('tip') or SessionType.PERIOD).upper()
    if tip not in {c[0] for c in SessionType.choices}:
        return json_err('Geçersiz oturum tipi.', 400)
    kod = str(body.get('periyot_kodu') or 'MORNING').strip()[:32]
    ders_no_raw = body.get('ders_no')
    ders_no = None
    if ders_no_raw not in (None, ''):
        try:
            ders_no = max(1, int(ders_no_raw))
        except (TypeError, ValueError):
            return json_err('Geçersiz ders numarası.', 400)
    baslik = str(body.get('baslik') or f'{hall.ad} · {kod}').strip()[:120]

    sess, created = EtutAttendanceSession.objects.get_or_create(
        hall=hall, tarih=tarih, periyot_kodu=kod,
        defaults={
            'kurum_id': ctx['kurum_id'],
            'sube_id': ctx['sube_id'],
            'tip': tip,
            'ders_no': ders_no,
            'baslik': baslik,
            'baslangic_saati': b_saat,
            'bitis_saati': e_saat,
            'durum': SessionStatus.OPEN,
            'acan_id': ctx['user_id'],
        },
    )
    if created:
        # Aktif masa atamalarındaki öğrencilerle başlangıç kayıtları
        active_ids = list(
            EtutSeatAssignment.objects.filter(hall=hall, durum=AssignmentStatus.ACTIVE)
            .values_list('ogrenci_id', flat=True)
        )
        if active_ids:
            EtutAttendanceRecord.objects.bulk_create([
                EtutAttendanceRecord(session=sess, ogrenci_id=oid, durum=AttendanceStatus.PRESENT, kaydeden_id=ctx['user_id'])
                for oid in active_ids
            ])
        log_audit(ctx, 'attendance', sess.id, AuditAction.CREATE, f'Yoklama açıldı: {sess.baslik}')
    return json_ok(serialize_session(sess), status=201 if created else 200)


@etut_endpoint(access='COACH_OPS', methods=['GET'])
def api_attendance_session_detail(request, session_id):
    ctx = request.etut_ctx
    sess = EtutAttendanceSession.objects.select_related('hall').filter(
        id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
    ).first()
    if not sess:
        return json_err('Yoklama oturumu bulunamadı.', 404)
    recs = list(EtutAttendanceRecord.objects.filter(session=sess))
    smap = student_summary_map({r.ogrenci_id for r in recs})
    counts = {}
    for r in recs:
        counts[r.durum] = counts.get(r.durum, 0) + 1
    return json_ok({
        'session': serialize_session(sess, counts=counts),
        'records': [serialize_attendance_record(r, student_map=smap) for r in recs],
    })


@etut_endpoint(access='COACH_OPS', methods=['POST', 'PATCH'])
def api_attendance_records(request, session_id):
    ctx = request.etut_ctx
    sess = EtutAttendanceSession.objects.filter(
        id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
    ).first()
    if not sess:
        return json_err('Yoklama oturumu bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    try:
        saved = record_attendance_batch(ctx, sess, list(body.get('records') or []))
    except ValueError as exc:
        return json_err(str(exc), 400)
    smap = student_summary_map({r.ogrenci_id for r in saved})
    return json_ok([serialize_attendance_record(r, student_map=smap) for r in saved])


@etut_endpoint(access='COACH_OPS', methods=['POST', 'PATCH'])
def api_attendance_session_status(request, session_id):
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    new_status = str(body.get('durum') or '').upper()
    if new_status not in {c[0] for c in SessionStatus.choices}:
        return json_err('Geçersiz oturum durumu.', 400)
    with transaction.atomic():
        sess = EtutAttendanceSession.objects.select_for_update().filter(
            id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
        ).first()
        if not sess:
            return json_err('Yoklama oturumu bulunamadı.', 404)
        if sess.durum == SessionStatus.CANCELLED and new_status == SessionStatus.OPEN:
            return json_err('İptal edilmiş yoklama oturumu yeniden açılamaz.', 400)
        sess.durum = new_status
        if new_status == SessionStatus.CLOSED:
            sess.kapatan_id = ctx['user_id']
        sess.save(update_fields=['durum', 'kapatan_id', 'updated_at'])
    log_audit(ctx, 'attendance', sess.id, AuditAction.STATUS_CHANGE, f'Oturum durumu: {sess.get_durum_display()}')
    return json_ok(serialize_session(sess))


# ─── Analitik, Audit Log & Güvenli CSV Export ───────────────────────────────
@etut_endpoint(access='READ', methods=['GET'])
def api_analytics(request):
    ctx = request.etut_ctx
    today = timezone.localdate()
    try:
        start = parse_safe_date(request.GET.get('baslangic'), default=today - timedelta(days=29))
        end = parse_safe_date(request.GET.get('bitis'), default=today)
        data = compute_analytics(ctx, start, end, hall_id=request.GET.get('hall_id') or None)
    except ValueError as exc:
        return json_err(str(exc), 400)
    return json_ok(data)


@etut_endpoint(access='READ', methods=['GET'])
def api_audit_logs(request):
    ctx = request.etut_ctx
    qs = EtutAuditLog.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
    etype = (request.GET.get('entity_type') or '').strip()
    if etype:
        qs = qs.filter(entity_type=etype)
    search = (request.GET.get('search') or '').strip()
    if search:
        qs = qs.filter(Q(summary__icontains=search) | Q(actor_name__icontains=search))
    rows = list(qs[:100])
    return json_ok([serialize_audit_log(r) for r in rows])


def _csv_cell(val) -> str:
    s = str(val if val is not None else '')[:300]
    if s and s[0] in ('=', '+', '-', '@', '\t', '\r'):
        return "'" + s
    return s


@etut_endpoint(access='READ', methods=['POST'])
def api_export_csv(request):
    """CSRF korumalı, sunucu taraflı CSV dışa aktarma (formül enjeksiyonu korumalı)."""
    body, err = read_json_body(request)
    if err:
        return err
    filename = _safe_filename(str(body.get('filename') or 'etut_rapor'))
    headers = list(body.get('headers') or [])[:30]
    rows = list(body.get('rows') or [])[:2000]
    buf = io.StringIO()
    writer = csv.writer(buf)
    if headers:
        writer.writerow([_csv_cell(str(h)[:120]) for h in headers])
    for r in rows:
        if isinstance(r, list):
            writer.writerow([_csv_cell(c) for c in r[:30]])
    resp = HttpResponse('\ufeff' + buf.getvalue(), content_type='text/csv; charset=utf-8')
    resp['Content-Disposition'] = f'attachment; filename="{filename}.csv"'
    return resp


# ─── Canlı Kat Planı (Spatial Live Floor Command) ───────────────────────────
@etut_endpoint(access='READ', methods=['GET'])
def api_floor(request):
    """Tek istekte canlı kat planı, oturum durumu, dolaplar ve aksiyon kuyruğu."""
    ctx = request.etut_ctx
    expire_overdue_temp_seatings(ctx)

    try:
        target_date = parse_safe_date(request.GET.get('tarih'), default=timezone.localdate())
    except ValueError as exc:
        return json_err(str(exc), 400)

    halls = list(
        EtutHall.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    )
    stats_map = get_hall_stats_map(ctx, halls, target_date=target_date)

    hall_param = request.GET.get('hall_id')
    selected_hall = None
    if hall_param:
        selected_hall = next((h for h in halls if str(h.id) == str(hall_param)), None)
    if not selected_hall and halls:
        selected_hall = halls[0]

    # Şube geneli aktif dolap atamaları ve geçici oturmalar
    locker_qs = list(
        EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    )
    active_locker_assigns = list(
        EtutLockerAssignment.objects.select_related('locker').filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    )
    locker_by_id = {a.locker_id: a for a in active_locker_assigns}
    locker_by_student = {a.ogrenci_id: a for a in active_locker_assigns}

    active_seat_assigns_all = list(
        EtutSeatAssignment.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    )
    assigned_student_ids = {a.ogrenci_id for a in active_seat_assigns_all}

    temp_all = list(
        EtutTempSeating.objects.select_related('hall', 'seat').filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=TempSeatingStatus.ACTIVE,
        )
    )
    temp_by_seat = {t.seat_id: t for t in temp_all}

    # Seçili salonun masaları ve oturumları
    seats = []
    sessions = []
    active_session = None
    rec_by_student: dict[int, EtutAttendanceRecord] = {}
    hall_seat_assign_by_seat: dict = {}

    if selected_hall:
        seats = list(EtutSeat.objects.filter(hall=selected_hall, is_deleted=False).order_by('bolge', 'sira', 'masa_no'))
        hall_seat_assign_by_seat = {
            a.seat_id: a for a in active_seat_assigns_all if a.hall_id == selected_hall.id
        }
        sessions = list(
            EtutAttendanceSession.objects.select_related('hall')
            .filter(hall=selected_hall, tarih=target_date)
            .order_by('baslangic_saati', 'created_at')
        )
        sess_param = request.GET.get('session_id')
        if sess_param:
            active_session = next((s for s in sessions if str(s.id) == str(sess_param)), None)
        if not active_session and sessions:
            active_session = next((s for s in sessions if s.durum == SessionStatus.OPEN), sessions[0])
        if active_session:
            for r in EtutAttendanceRecord.objects.filter(session=active_session):
                rec_by_student[r.ogrenci_id] = r

    # Masası olmayan — yalnızca aktif Kütüphane hizmeti alan öğrenciler (hızlı yerleştirme için)
    from apps.ogrenci.services.hizmet_erisim import ogrenci_ids_with_hizmet_turu
    from shared.context import get_secili_egitim_yili_id

    kutuphane_ogrenci_ids = ogrenci_ids_with_hizmet_turu(
        'kutuphane',
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=get_secili_egitim_yili_id(request),
    )
    stu_qs = Ogrenci.objects.filter(
        kurum_id=ctx['kurum_id'],
        aktif_mi=True,
        id__in=kutuphane_ogrenci_ids,
    )
    if hasattr(Ogrenci, 'sube_id'):
        stu_qs = stu_qs.filter(sube_id=ctx['sube_id'])
    unassigned_rows = list(
        stu_qs.exclude(id__in=assigned_student_ids)
        .order_by('ad', 'soyad')
        .values('id', 'ad', 'soyad', 'profil_foto')[:120]
    )

    # Seçili tarihin gerçek çalışma saatleri (EtutSchedule) ve öğrenci izinleri (EtutExemption)
    target_weekday = target_date.weekday()
    active_sched = EtutSchedule.objects.filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True,
    ).first()
    working_periods = []
    if active_sched and isinstance(active_sched.haftalik_plan, dict):
        working_periods = list(active_sched.haftalik_plan.get(str(target_weekday)) or [])

    active_period_code = active_session.periyot_kodu if active_session else None
    exemption_rows = list(
        EtutExemption.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], aktif_mi=True,
            baslangic_tarihi__lte=target_date,
        )
    )
    exempted_by_student: dict[int, list[str]] = {}
    for ex in exemption_rows:
        if not ex.suresiz and ex.bitis_tarihi and ex.bitis_tarihi < target_date:
            continue
        if ex.tekrar_modu == ExemptionRepeatMode.WEEKLY:
            if ex.gunler and target_weekday not in [int(g) for g in ex.gunler]:
                continue
        if active_period_code and ex.periyotlar and active_period_code not in ex.periyotlar:
            continue
        lst = exempted_by_student.setdefault(ex.ogrenci_id, [])
        if not ex.periyotlar:
            lst.append('Tam Gün')
        else:
            for pk in ex.periyotlar:
                lbl = {'MORNING': 'Sabah', 'AFTERNOON': 'Öğle', 'EVENING': 'Akşam'}.get(pk, pk)
                if lbl not in lst:
                    lst.append(lbl)

    # Öğrenci özet haritası
    needed_ids: set[int] = set()
    needed_ids.update(a.ogrenci_id for a in hall_seat_assign_by_seat.values())
    needed_ids.update(t.ogrenci_id for t in temp_all)
    needed_ids.update(a.ogrenci_id for a in active_locker_assigns)
    needed_ids.update(exempted_by_student.keys())
    smap = student_summary_map(needed_ids)
    my_student_ids = _coach_student_ids_for_user(request.user)

    # Floor desk cards
    floor_seats = []
    inbox_issues = []
    for seat in seats:
        sa = hall_seat_assign_by_seat.get(seat.id)
        ts = temp_by_seat.get(seat.id)
        occ_id = sa.ogrenci_id if sa else (ts.ogrenci_id if ts else None)
        raw_stu = smap.get(occ_id) if occ_id else None
        stu = (
            {
                **raw_stu,
                'is_my_student': raw_stu['id'] in my_student_ids,
                'can_view_360': True if ctx['is_admin'] else (raw_stu['id'] in my_student_ids),
            }
            if raw_stu
            else None
        )
        att_rec = rec_by_student.get(occ_id) if occ_id else None
        lk = locker_by_student.get(occ_id) if occ_id else None
        ex_labels = exempted_by_student.get(occ_id, []) if occ_id else []

        # Tek bakışta görsel durum (yoklama > izin > geçici > atanmış > boş)
        if seat.durum == SeatStatus.MAINTENANCE:
            visual_state = 'maintenance'
        elif ts and not sa:
            visual_state = 'temp'
        elif not sa:
            visual_state = 'empty'
        elif att_rec:
            visual_state = att_rec.durum.lower()  # present | late | absent | excused | not_at_desk
        elif ex_labels:
            visual_state = 'excused'
        else:
            visual_state = 'assigned'

        if att_rec and att_rec.durum in (AttendanceStatus.ABSENT, AttendanceStatus.LATE, AttendanceStatus.NOT_AT_DESK) and stu:
            inbox_issues.append({
                'kind': att_rec.durum.lower(),
                'seat_id': str(seat.id),
                'masa_no': seat.masa_no,
                'ogrenci_id': occ_id,
                'ogrenci_adi': stu['ad_soyad'],
                'label': att_rec.get_durum_display(),
            })

        floor_seats.append({
            'id': str(seat.id),
            'masa_no': seat.masa_no,
            'bolge': seat.bolge or 'Ana Alan',
            'etiket': seat.etiket,
            'masa_tipi': seat.masa_tipi,
            'masa_tipi_label': seat.get_masa_tipi_display(),
            'priz_var_mi': bool(seat.priz_var_mi),
            'lamba_var_mi': bool(seat.lamba_var_mi),
            'durum': seat.durum,
            'visual_state': visual_state,
            'assignment_id': str(sa.id) if sa else None,
            'temp_id': str(ts.id) if ts else None,
            'temp_until': ts.beklenen_bitis_zamani.isoformat() if ts else None,
            'exemption_periods': ex_labels,
            'student': stu,
            'attendance': {
                'durum': att_rec.durum,
                'durum_label': att_rec.get_durum_display(),
                'giris_saati': att_rec.giris_saati.strftime('%H:%M') if att_rec.giris_saati else None,
                'cikis_saati': att_rec.cikis_saati.strftime('%H:%M') if att_rec.cikis_saati else None,
                'notlar': att_rec.notlar,
            } if att_rec else None,
            'locker': {
                'assignment_id': str(lk.id),
                'dolap_no': lk.locker.dolap_no,
                'blok': lk.locker.blok,
                'anahtar_durumu': lk.anahtar_durumu,
                'anahtar_durumu_label': lk.get_anahtar_durumu_display(),
            } if lk else None,
        })

    pending_keys = [
        {
            'assignment_id': str(a.id),
            'locker_id': str(a.locker_id),
            'dolap_no': a.locker.dolap_no,
            'ogrenci_id': a.ogrenci_id,
            'ogrenci_adi': smap.get(a.ogrenci_id, {}).get('ad_soyad', f'Öğrenci #{a.ogrenci_id}'),
        }
        for a in active_locker_assigns if a.anahtar_durumu == KeyStatus.PENDING
    ]

    session_counts = {}
    for s in sessions:
        session_counts[s.id] = {}
    if sessions:
        for row in EtutAttendanceRecord.objects.filter(session__in=sessions).values('session_id', 'durum').annotate(c=Count('id')):
            session_counts[row['session_id']][row['durum']] = row['c']

    serialized_lockers = []
    for lk in locker_qs:
        s_lk = serialize_locker(lk, active_assignment=locker_by_id.get(lk.id), student_map=smap)
        if s_lk.get('aktif_atama'):
            oid = s_lk['aktif_atama']['ogrenci_id']
            is_mine = oid in my_student_ids
            s_lk['aktif_atama']['is_my_student'] = is_mine
            s_lk['aktif_atama']['can_view_360'] = True if ctx['is_admin'] else is_mine
        serialized_lockers.append(s_lk)

    return json_ok({
        'tarih': target_date.isoformat(),
        'role': {'is_admin': ctx['is_admin'], 'is_coach': ctx['is_coach']},
        'halls': [serialize_hall(h, stats=stats_map[h.id]) for h in halls],
        'selected_hall': serialize_hall(selected_hall, stats=stats_map[selected_hall.id]) if selected_hall else None,
        'sessions': [serialize_session(s, counts=session_counts[s.id]) for s in sessions],
        'active_session': serialize_session(active_session, counts=session_counts[active_session.id]) if active_session else None,
        'working_periods': working_periods,
        'seats': floor_seats,
        'lockers': serialized_lockers,
        'inbox': {
            'attendance_alerts': inbox_issues,
            'exempted_today_count': len(exempted_by_student),
            'pending_keys': pending_keys[:20],
            'pending_keys_total': len(pending_keys),
            'temp_active': [serialize_temp_seating(t, student_map=smap) for t in temp_all],
            'unassigned_count': stu_qs.exclude(id__in=assigned_student_ids).count(),
            'unassigned_students': [
                {
                    'ogrenci_id': r['id'],
                    'ad_soyad': f"{r['ad'] or ''} {r['soyad'] or ''}".strip(),
                    'has_photo': bool(r['profil_foto']),
                }
                for r in unassigned_rows
            ],
        },
    })


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_move_seat(request):
    """Bir öğrenciyi tek tıkla mevcut masasından başka bir boş masaya taşır (atomik)."""
    ctx = request.etut_ctx
    body, err = read_json_body(request)
    if err:
        return err
    from django.db import transaction
    assignment_id = body.get('assignment_id')
    target_hall_id = body.get('target_hall_id')
    target_seat_id = body.get('target_seat_id')
    if not assignment_id or not target_hall_id or not target_seat_id:
        return json_err('Atama ve hedef masa bilgisi zorunludur.', 400)

    target_seat = _scoped_seat(ctx, target_hall_id, target_seat_id)
    if not target_seat:
        return json_err('Hedef masa bu şubede bulunamadı.', 404)

    with transaction.atomic():
        sa = EtutSeatAssignment.objects.select_for_update().select_related('seat').filter(
            id=assignment_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        ).first()
        if not sa:
            return json_err('Aktif masa ataması bulunamadı.', 404)
        locked_target = EtutSeat.objects.select_for_update().get(id=target_seat.id)
        if locked_target.durum != SeatStatus.AVAILABLE:
            return json_err('Hedef masa şu an müsait değil.', 400)
        old_seat = EtutSeat.objects.select_for_update().get(id=sa.seat_id)
        old_no = old_seat.masa_no

        old_seat.durum = SeatStatus.AVAILABLE
        old_seat.save(update_fields=['durum', 'updated_at'])

        sa.hall_id = locked_target.hall_id
        sa.seat_id = locked_target.id
        sa.save(update_fields=['hall_id', 'seat_id', 'updated_at'])

        locked_target.durum = SeatStatus.OCCUPIED
        locked_target.save(update_fields=['durum', 'updated_at'])
        log_audit(ctx, 'seat_assignment', sa.id, AuditAction.UPDATE, f'Masa taşındı: {old_no} → {locked_target.masa_no}')

    return json_ok({'moved': True, 'new_seat_id': str(target_seat.id), 'masa_no': target_seat.masa_no})


# ─── WhatsApp Veli Bildirimleri & Sunucu Taraflı Dışa Aktarma (Parity) ──────
@etut_endpoint(access='COACH_OPS', methods=['GET', 'PUT'])
def api_notify_config(request):
    ctx = request.etut_ctx
    cfg, _ = EtutNotifyConfig.objects.get_or_create(kurum_id=ctx['kurum_id'])
    if request.method == 'GET':
        return json_ok({
            'is_active': cfg.is_active,
            'absent_template_id': str(cfg.absent_template_id) if cfg.absent_template_id else None,
            'late_template_id': str(cfg.late_template_id) if cfg.late_template_id else None,
            'exit_template_id': str(cfg.exit_template_id) if cfg.exit_template_id else None,
        })
    if not ctx['is_admin']:
        return json_err('Bildirim ayarlarını yalnızca yöneticiler değiştirebilir.', 403, 'ADMIN_ONLY')
    body, err = read_json_body(request)
    if err:
        return err
    for key in ('absent_template_id', 'late_template_id', 'exit_template_id'):
        if key in body:
            setattr(cfg, key, body[key] or None)
    if 'is_active' in body:
        cfg.is_active = bool(body['is_active'])
    cfg.save()
    log_audit(ctx, 'notify_config', cfg.id, AuditAction.UPDATE, 'Etüt bildirim şablon ayarları güncellendi.')
    return json_ok({
        'is_active': cfg.is_active,
        'absent_template_id': str(cfg.absent_template_id) if cfg.absent_template_id else None,
        'late_template_id': str(cfg.late_template_id) if cfg.late_template_id else None,
        'exit_template_id': str(cfg.exit_template_id) if cfg.exit_template_id else None,
    })


@etut_endpoint(access='COACH_OPS', methods=['GET'])
def api_notify_status(request, session_id):
    ctx = request.etut_ctx
    sess = EtutAttendanceSession.objects.filter(
        id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
    ).first()
    if not sess:
        return json_err('Yoklama oturumu bulunamadı.', 404)
    logs = list(EtutNotifyLog.objects.filter(session=sess).order_by('-created_at')[:100])
    return json_ok({
        'session_id': str(sess.id),
        'total_sent': len(logs),
        'logs': [
            {
                'id': str(lg.id),
                'ogrenci_id': lg.ogrenci_id,
                'olay': lg.olay,
                'durum': lg.durum,
                'alici_sayisi': lg.alici_sayisi,
                'mesaj': lg.mesaj,
                'created_at': lg.created_at.isoformat() if lg.created_at else None,
            }
            for lg in logs
        ],
    })


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_notify_preview(request, session_id):
    ctx = request.etut_ctx
    sess = EtutAttendanceSession.objects.select_related('hall').filter(
        id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
    ).first()
    if not sess:
        return json_err('Yoklama oturumu bulunamadı.', 404)
    body, err = read_json_body(request)
    if err:
        return err
    olay = str(body.get('olay') or 'ABSENT').upper()
    if olay not in ('ABSENT', 'LATE', 'EXIT'):
        return json_err('Geçersiz bildirim olayı.', 400)

    if olay == 'EXIT':
        recs = list(EtutAttendanceRecord.objects.filter(session=sess, cikis_saati__isnull=False))
    else:
        recs = list(EtutAttendanceRecord.objects.filter(session=sess, durum=olay))
    already_sent = set(
        EtutNotifyLog.objects.filter(session=sess, olay=olay, durum__in=('QUEUED', 'SENT'))
        .values_list('ogrenci_id', flat=True)
    )
    smap = student_summary_map({r.ogrenci_id for r in recs})
    items = []
    for r in recs:
        st = smap.get(r.ogrenci_id, {})
        items.append({
            'ogrenci_id': r.ogrenci_id,
            'ogrenci_adi': st.get('ad_soyad', f'Öğrenci #{r.ogrenci_id}'),
            'veli_adi': st.get('veli_ad_soyad', ''),
            'veli_telefon': st.get('veli_telefon', ''),
            'has_phone': bool(st.get('veli_telefon')),
            'already_sent': r.ogrenci_id in already_sent,
        })
    return json_ok({'olay': olay, 'items': items, 'total': len(items)})


@etut_endpoint(access='COACH_OPS', methods=['POST'])
def api_notify_send(request, session_id):
    return json_err(
        'Etüt Merkezi bildirim gönderimi henüz iletişim kuyruğuna bağlı değil. '
        'Sahte gönderim kaydı oluşturulmadı; yoklama bildirimleri için Devam Takibi modülünü kullanın.',
        501,
    )


@etut_endpoint(access='READ', methods=['GET'])
def api_export_seats(request):
    ctx = request.etut_ctx
    hall_id = request.GET.get('hall_id')
    qs = EtutSeat.objects.select_related('hall').filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
    )
    if hall_id:
        qs = qs.filter(hall_id=hall_id)
    seats = list(qs.order_by('hall__ad', 'bolge', 'sira', 'masa_no'))
    assigns = {
        a.seat_id: a for a in EtutSeatAssignment.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    }
    smap = student_summary_map({a.ogrenci_id for a in assigns.values()})
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(['Salon', 'Masa No', 'Bölge', 'Tip', 'Priz', 'Lamba', 'Durum', 'Öğrenci'])
    for s in seats:
        a = assigns.get(s.id)
        stu = smap.get(a.ogrenci_id, {}).get('ad_soyad', '') if a else ''
        w.writerow([
            s.hall.ad, s.masa_no, s.bolge or 'Ana Alan',
            s.get_masa_tipi_display(),
            'Var' if s.priz_var_mi else 'Yok',
            'Var' if s.lamba_var_mi else 'Yok',
            s.get_durum_display(), stu,
        ])
    resp = HttpResponse('\ufeff' + buf.getvalue(), content_type='text/csv; charset=utf-8')
    resp['Content-Disposition'] = 'attachment; filename="etut_masalar.csv"'
    return resp


def _report_meta(ctx: dict, title: str):
    from apps.kurum.domain.models import Kurum
    from apps.sube.domain.models import Sube
    from shared.export import ReportMeta

    kurum_ad = Kurum.objects.filter(id=ctx['kurum_id']).values_list('ad', flat=True).first() or ''
    sube_ad = Sube.objects.filter(id=ctx['sube_id']).values_list('ad', flat=True).first() or ''
    return ReportMeta(
        report_title=title,
        kurum_ad=kurum_ad,
        sube_ad=sube_ad,
        generated_by=ctx.get('actor_name') or '',
    )


def _natural_seat_key(s: str):
    parts = re.split(r'(\d+)', s or '')
    return [int(p) if p.isdigit() else p.lower() for p in parts]


def _turkish_sort_key(text: str) -> str:
    table = str.maketrans('çğıİöşüÇĞÖŞÜ', 'cgiiosucgosu')
    return (text or '').translate(table).lower()


@etut_endpoint(access='READ', methods=['GET'])
def api_export_seating_plan(request):
    """Kütüphane oturma planını masa/öğrenci sırası ve boş/dolu filtresine göre CSV / Excel / PDF indirir."""
    from shared.export import CsvExportService, ExcelExportService, ExportColumn, ExportStat, PdfExportService

    ctx = request.etut_ctx
    hall_id = (request.GET.get('hall_id') or '').strip()
    sort_by = (request.GET.get('sort') or 'seat').strip().lower()
    status_filter = (request.GET.get('status') or 'all').strip().lower()
    fmt = (request.GET.get('format') or 'pdf').strip().lower()
    if fmt in ('excel', 'xls'):
        fmt = 'xlsx'
    if sort_by not in ('seat', 'student'):
        return json_err('sort parametresi "seat" veya "student" olmalıdır.', 400)
    if status_filter not in ('all', 'occupied', 'empty'):
        return json_err('status parametresi "all", "occupied" veya "empty" olmalıdır.', 400)
    if fmt not in ('csv', 'xlsx', 'pdf'):
        return json_err('format parametresi "csv", "xlsx" veya "pdf" olmalıdır.', 400)

    qs = EtutSeat.objects.select_related('hall').filter(
        kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False,
    )
    hall_label = 'Tüm Salonlar'
    if hall_id:
        hall = _scoped_hall(ctx, hall_id)
        if not hall:
            return json_err('Salon bulunamadı.', 404)
        qs = qs.filter(hall=hall)
        hall_label = hall.ad

    seats = list(qs)
    assigns = {
        a.seat_id: a for a in EtutSeatAssignment.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    }
    lockers = {
        la.ogrenci_id: la.locker.dolap_no
        for la in EtutLockerAssignment.objects.select_related('locker').filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    }
    smap = student_summary_map({a.ogrenci_id for a in assigns.values()})

    raw_rows = []
    occupied_count = 0
    for s in seats:
        a = assigns.get(s.id)
        if status_filter == 'occupied' and not a:
            continue
        if status_filter == 'empty' and a:
            continue
        st = smap.get(a.ogrenci_id, {}) if a else {}
        if a:
            occupied_count += 1
        raw_rows.append({
            'salon': s.hall.ad,
            'masa_no': s.masa_no,
            'bolge': s.bolge or 'Ana Alan',
            'ogrenci': st.get('ad_soyad', '') if a else '',
            'dolap_no': lockers.get(a.ogrenci_id, '') if a else '',
            'durum': 'Dolu' if a else s.get_durum_display(),
        })

    if sort_by == 'student':
        raw_rows.sort(
            key=lambda r: (
                0 if r['ogrenci'] else 1,
                _turkish_sort_key(r['ogrenci']),
                _turkish_sort_key(r['salon']),
                _natural_seat_key(r['masa_no']),
            )
        )
        sort_label = 'Öğrenci Sırası'
    else:
        raw_rows.sort(
            key=lambda r: (
                _turkish_sort_key(r['salon']),
                _turkish_sort_key(r['bolge']),
                _natural_seat_key(r['masa_no']),
            )
        )
        sort_label = 'Masa Sırası'

    status_label = {
        'all': 'Tüm Masalar',
        'occupied': 'Dolu Masalar',
        'empty': 'Boş Masalar',
    }[status_filter]
    rows = [{**r, 'sira': i + 1} for i, r in enumerate(raw_rows)]
    columns = [
        ExportColumn(key='sira', label='#', type='integer', width=6),
        ExportColumn(key='salon', label='Salon', type='text', width=18),
        ExportColumn(key='masa_no', label='Masa No', type='text', width=11),
        ExportColumn(key='bolge', label='Bölge', type='text', width=14),
        ExportColumn(key='ogrenci', label='Öğrenci', type='text', width=28),
        ExportColumn(key='dolap_no', label='Dolap', type='text', width=11),
        ExportColumn(key='durum', label='Durum', type='text', width=12),
    ]
    stats = [
        ExportStat(label='Listelenen', value=len(rows), type='integer'),
        ExportStat(label='Dolu', value=occupied_count, type='integer'),
        ExportStat(label='Boş', value=max(0, len(rows) - occupied_count), type='integer'),
    ]
    meta = _report_meta(ctx, f'Oturma Planı · {hall_label} ({status_label} · {sort_label})')
    fname = _safe_filename(f'oturma_plani_{hall_label}_{status_filter}_{sort_by}')

    if fmt == 'csv':
        return CsvExportService.export(rows, columns, meta=meta, stats=stats, filename=fname)
    if fmt == 'xlsx':
        return ExcelExportService.export(rows, columns, meta=meta, stats=stats, orientation='portrait', filename=fname)
    try:
        return PdfExportService.export(rows, columns, meta=meta, stats=stats, orientation='portrait', filename=fname)
    except Exception:
        logger.exception('Oturma planı PDF oluşturulamadı')
        return json_err('Oturma planı PDF dosyası şu anda oluşturulamıyor.', 500)


@etut_endpoint(access='READ', methods=['GET'])
def api_export_lockers(request):
    """Dolap listesini boş/dolu/anahtar filtresi ve dolap/öğrenci sırasına göre CSV / Excel / PDF indirir."""
    from shared.export import CsvExportService, ExcelExportService, ExportColumn, ExportStat, PdfExportService

    ctx = request.etut_ctx
    status_filter = (request.GET.get('status') or 'all').strip().lower()
    sort_by = (request.GET.get('sort') or 'locker').strip().lower()
    fmt = (request.GET.get('format') or 'pdf').strip().lower()
    if fmt in ('excel', 'xls'):
        fmt = 'xlsx'
    if status_filter not in ('all', 'occupied', 'empty', 'key_pending', 'key_given'):
        return json_err('Geçersiz status parametresi.', 400)
    if sort_by not in ('locker', 'student'):
        return json_err('sort parametresi "locker" veya "student" olmalıdır.', 400)
    if fmt not in ('csv', 'xlsx', 'pdf'):
        return json_err('format parametresi "csv", "xlsx" veya "pdf" olmalıdır.', 400)

    lockers = list(
        EtutLocker.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], is_deleted=False)
    )
    assigns = {
        a.locker_id: a for a in EtutLockerAssignment.objects.filter(
            kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'], durum=AssignmentStatus.ACTIVE,
        )
    }
    smap = student_summary_map({a.ogrenci_id for a in assigns.values()})

    raw_rows = []
    occ_count = 0
    pending_key_count = 0
    for lk in lockers:
        a = assigns.get(lk.id)
        is_occ = bool(a or lk.durum == LockerStatus.ASSIGNED)
        if status_filter == 'occupied' and not is_occ:
            continue
        if status_filter == 'empty' and (is_occ or lk.durum != LockerStatus.AVAILABLE):
            continue
        if status_filter == 'key_pending' and (not a or a.anahtar_durumu != KeyStatus.PENDING):
            continue
        if status_filter == 'key_given' and (not a or a.anahtar_durumu != KeyStatus.GIVEN):
            continue
        if is_occ:
            occ_count += 1
        if a and a.anahtar_durumu == KeyStatus.PENDING:
            pending_key_count += 1
        st = smap.get(a.ogrenci_id, {}) if a else {}
        raw_rows.append({
            'blok': lk.blok or 'Genel',
            'dolap_no': lk.dolap_no,
            'boyut': lk.get_boyut_display(),
            'ogrenci': st.get('ad_soyad', '') if a else '',
            'anahtar': a.get_anahtar_durumu_display() if a else '—',
            'durum': lk.get_durum_display(),
        })

    if sort_by == 'student':
        raw_rows.sort(
            key=lambda r: (
                0 if r['ogrenci'] else 1,
                _turkish_sort_key(r['ogrenci']),
                _natural_seat_key(r['dolap_no']),
            )
        )
        sort_label = 'Öğrenci Sırası'
    else:
        raw_rows.sort(
            key=lambda r: (
                _turkish_sort_key(r['blok']),
                _natural_seat_key(r['dolap_no']),
            )
        )
        sort_label = 'Dolap Sırası'

    status_label = {
        'all': 'Tüm Dolaplar',
        'occupied': 'Dolu Dolaplar',
        'empty': 'Boş Dolaplar',
        'key_pending': 'Anahtar Bekleyenler',
        'key_given': 'Anahtar Teslim Edilenler',
    }[status_filter]
    rows = [{**r, 'sira': i + 1} for i, r in enumerate(raw_rows)]
    columns = [
        ExportColumn(key='sira', label='#', type='integer', width=6),
        ExportColumn(key='blok', label='Blok', type='text', width=14),
        ExportColumn(key='dolap_no', label='Dolap No', type='text', width=12),
        ExportColumn(key='boyut', label='Boyut', type='text', width=12),
        ExportColumn(key='ogrenci', label='Öğrenci', type='text', width=28),
        ExportColumn(key='anahtar', label='Anahtar', type='text', width=16),
        ExportColumn(key='durum', label='Durum', type='text', width=14),
    ]
    stats = [
        ExportStat(label='Listelenen', value=len(rows), type='integer'),
        ExportStat(label='Dolu', value=occ_count, type='integer'),
        ExportStat(label='Boş', value=max(0, len(rows) - occ_count), type='integer'),
        ExportStat(label='Anahtar Bekliyor', value=pending_key_count, type='integer'),
    ]
    meta = _report_meta(ctx, f'Dolap Planı · {status_label} ({sort_label})')
    fname = _safe_filename(f'dolap_plani_{status_filter}_{sort_by}')

    if fmt == 'csv':
        return CsvExportService.export(rows, columns, meta=meta, stats=stats, filename=fname)
    if fmt == 'xlsx':
        return ExcelExportService.export(rows, columns, meta=meta, stats=stats, orientation='portrait', filename=fname)
    try:
        return PdfExportService.export(rows, columns, meta=meta, stats=stats, orientation='portrait', filename=fname)
    except Exception:
        logger.exception('Dolap planı PDF oluşturulamadı')
        return json_err('Dolap planı PDF dosyası şu anda oluşturulamıyor.', 500)


@etut_endpoint(access='READ', methods=['GET'])
def api_export_schedule(request):
    """Çalışma programını haftalık ders programı matrisi şeklinde CSV / Excel / PDF indirir."""
    import html as html_lib
    from shared.export import CsvExportService, ExcelExportService, ExportColumn, PdfExportService

    ctx = request.etut_ctx
    schedule_id = (request.GET.get('schedule_id') or '').strip()
    fmt = (request.GET.get('format') or 'csv').strip().lower()
    if fmt in ('excel', 'xls'):
        fmt = 'xlsx'
    if fmt not in ('csv', 'xlsx', 'pdf'):
        return json_err('format parametresi "csv", "xlsx" veya "pdf" olmalıdır.', 400)

    qs = EtutSchedule.objects.filter(kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'])
    sched = qs.filter(id=schedule_id).first() if schedule_id else qs.filter(aktif_mi=True).first()
    if not sched:
        return json_err('Program bulunamadı.', 404)

    day_names = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']
    plan = sched.haftalik_plan if isinstance(sched.haftalik_plan, dict) else {}

    # Benzersiz periyot satırlarını saat sırasına göre topla (ders programı matrisi)
    period_keys: list[tuple[str, str, str]] = []
    seen_codes: set[str] = set()
    for i in range(7):
        for slot in plan.get(str(i)) or []:
            kod = str(slot.get('kod') or slot.get('ad') or 'SLOT')
            if kod not in seen_codes:
                seen_codes.add(kod)
                period_keys.append((kod, str(slot.get('ad') or kod), str(slot.get('baslangic') or '')))
    period_keys.sort(key=lambda x: x[2] or x[1])

    # Satırlar: dersler[] varsa gerçek ders programı gibi "Sabah · 1. Etüt", "2. Etüt"...
    matrix_rows = []
    for kod, ad, _ in period_keys:
        max_lessons = 0
        for i in range(7):
            for s in plan.get(str(i)) or []:
                if str(s.get('kod') or s.get('ad') or 'SLOT') == kod:
                    max_lessons = max(max_lessons, len(s.get('dersler') or []))
        if max_lessons > 0:
            for li in range(max_lessons):
                row: dict[str, str] = {'periyot': f'{ad} · {li + 1}. Etüt'}
                for i in range(7):
                    slot = next(
                        (s for s in (plan.get(str(i)) or []) if str(s.get('kod') or s.get('ad') or 'SLOT') == kod),
                        None,
                    )
                    dersler = (slot.get('dersler') or []) if slot else []
                    if li < len(dersler):
                        d = dersler[li]
                        row[f'd{i}'] = f"{d.get('baslangic', '')} – {d.get('bitis', '')}".strip(' –')
                    else:
                        row[f'd{i}'] = '—'
                matrix_rows.append(row)
        else:
            row = {'periyot': ad}
            for i in range(7):
                matching = [
                    s for s in (plan.get(str(i)) or [])
                    if str(s.get('kod') or s.get('ad') or 'SLOT') == kod
                ]
                if matching:
                    row[f'd{i}'] = '\n'.join(
                        f"{s.get('baslangic') or ''} – {s.get('bitis') or ''}".strip(' –')
                        for s in matching
                    )
                else:
                    row[f'd{i}'] = '—'
            matrix_rows.append(row)

    columns = [ExportColumn(key='periyot', label='Periyot', type='text', width=16)] + [
        ExportColumn(key=f'd{i}', label=day_names[i], type='text', width=18) for i in range(7)
    ]
    meta = _report_meta(ctx, f'Haftalık Çalışma Programı · {sched.ad}')
    fname = _safe_filename(f'etut_program_{sched.ad}')

    if fmt == 'csv':
        return CsvExportService.export(matrix_rows, columns, meta=meta, filename=fname)
    if fmt == 'xlsx':
        return ExcelExportService.export(matrix_rows, columns, meta=meta, orientation='landscape', sheet_name='Program', filename=fname)

    # PDF: renkli haftalık ders programı grid'i
    th = '<th>Periyot</th>' + ''.join(f'<th>{html_lib.escape(d)}</th>' for d in day_names)
    trs = []
    for r in matrix_rows:
        cells = [f'<td class="tt-period">{html_lib.escape(r["periyot"])}</td>']
        for i in range(7):
            val = r[f'd{i}']
            if val == '—':
                cells.append('<td class="tt-off">Kapalı</td>')
            else:
                cells.append(f'<td class="tt-cell">{html_lib.escape(val).replace(chr(10), "<br/>")}</td>')
        trs.append(f'<tr>{"".join(cells)}</tr>')
    if not trs:
        trs.append('<tr><td colspan="8" style="text-align:center;padding:24px;color:#64748b;">Bu programda henüz çalışma saati tanımlanmamış.</td></tr>')
    body_html = f'<table class="pdf-table tt-table"><thead><tr>{th}</tr></thead><tbody>{"".join(trs)}</tbody></table>'
    extra_css = """
      .tt-table th { text-align: center; padding: 8px 6px; font-size: 9pt; }
      .tt-table td { text-align: center; padding: 12px 7px; font-size: 8.5pt; }
      .tt-period { background: #e3f0fa !important; color: #0262a7; font-weight: 800; width: 110px; }
      .tt-cell { font-weight: 700; color: #0f172a; background: #ffffff; }
      .tt-off { color: #94a3b8; background: #f8fafc !important; font-style: italic; }
    """
    full_html = PdfExportService.build_document_html(body_html, meta=meta, orientation='landscape', extra_css=extra_css)
    try:
        return PdfExportService.export_html(full_html, filename=fname, landscape=True)
    except Exception:
        logger.exception('Program PDF oluşturulamadı')
        return json_err('Program PDF dosyası şu anda oluşturulamıyor.', 500)


@etut_endpoint(access='READ', methods=['GET'])
def api_export_attendance_sheet(request):
    ctx = request.etut_ctx
    session_id = request.GET.get('session_id')
    if not session_id:
        return json_err('session_id zorunludur.', 400)
    sess = EtutAttendanceSession.objects.select_related('hall').filter(
        id=session_id, kurum_id=ctx['kurum_id'], sube_id=ctx['sube_id'],
    ).first()
    if not sess:
        return json_err('Yoklama oturumu bulunamadı.', 404)
    recs = list(EtutAttendanceRecord.objects.filter(session=sess).order_by('ogrenci_id'))
    smap = student_summary_map({r.ogrenci_id for r in recs})
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(['Salon', 'Tarih', 'Oturum', 'Öğrenci', 'Durum', 'Giriş', 'Çıkış', 'Not'])
    for r in recs:
        w.writerow([
            sess.hall.ad,
            sess.tarih.isoformat(),
            sess.baslik,
            smap.get(r.ogrenci_id, {}).get('ad_soyad', f'Öğrenci #{r.ogrenci_id}'),
            r.get_durum_display(),
            r.giris_saati.strftime('%H:%M') if r.giris_saati else '',
            r.cikis_saati.strftime('%H:%M') if r.cikis_saati else '',
            r.notlar or '',
        ])
    safe_name = _safe_filename(f'yoklama_{sess.hall.kod}_{sess.tarih.isoformat()}')
    resp = HttpResponse('\ufeff' + buf.getvalue(), content_type='text/csv; charset=utf-8')
    resp['Content-Disposition'] = f'attachment; filename="{safe_name}.csv"'
    return resp
