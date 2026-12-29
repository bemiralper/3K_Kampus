"""Sınav katılımcı, salon, oturma, yoklama ve çıktı endpoint'leri."""
from io import BytesIO

from django.db import transaction
from django.http import HttpResponse
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeModulePermission

from ..interfaces.sube_context import get_exam_or_response, locked_exam_error, mandatory_olcme_context
from ..models import ExamParticipant, ExamRoom
from ..services.exam_roster import (
    add_manual_participant,
    apply_explicit_seating,
    apply_seating,
    assign_participant_to_room,
    assign_participant_to_seat,
    swap_participant_seats,
    create_exam_sessions,
    enrich_participants,
    mark_seat_notified,
    move_participant_to_session,
    place_unassigned,
    replace_audiences,
    replace_auto_participants,
    replace_rooms,
    serialize_room,
    resolve_exam_candidates,
    participant_student_ids,
    exam_seating_capacity_error,
    rooms_for_session,
    seat_is_locked,
    seat_is_stale,
    serialize_participant,
    _profil_foto,
)
from ..services.exam_schedule_groups import attach_groups_to_candidates
from shared.context import get_secili_egitim_yili_id


def _int_list(raw) -> list[int]:
    if raw is None:
        return []
    if isinstance(raw, str):
        raw = [x for x in raw.split(',') if x.strip()]
    out = []
    for v in raw:
        try:
            out.append(int(v))
        except (TypeError, ValueError):
            continue
    return list(dict.fromkeys(out))


def _participant_row(exam, participant_pk, *, warning: str = '') -> dict:
    row = enrich_participants(exam, [serialize_participant(
        ExamParticipant.objects.select_related(
            'student', 'room', 'sinif_seviyesi', 'exam_session',
        ).get(pk=participant_pk)
    )])[0]
    if warning:
        row['warning'] = warning
    return row


def _max_session_count(exam) -> int:
    sessions = list(exam.exam_sessions.order_by('id'))
    if not sessions:
        return ExamParticipant.objects.filter(exam=exam).count()
    return max(
        (ExamParticipant.objects.filter(exam=exam, exam_session=s).count() for s in sessions),
        default=0,
    )


def apply_roster_payload(exam, data: dict) -> dict:
    """Create/update sonrası kitle, oda, otomatik/manuel katılımcı ve oturma."""
    if data.get('sessions') and not exam.exam_sessions.exists():
        create_exam_sessions(exam, data.get('sessions') or [])
        from .exam_views import _sync_exam_date_from_sessions
        _sync_exam_date_from_sessions(exam)

    if 'sinif_ids' in data:
        # Başka kurum/şubenin sınıfı sınava bağlanamaz.
        from apps.sinif.domain.models import Sinif
        sinif_ids = list(
            Sinif.objects
            .filter(
                pk__in=_int_list(data.get('sinif_ids')),
                kurum_id=exam.kurum_id,
                sube_id=exam.sube_id,
            )
            .values_list('id', flat=True)
        )
        exam.siniflar.set(sinif_ids)
    else:
        sinif_ids = list(exam.siniflar.values_list('id', flat=True))

    audience = data.get('audience')
    seviye_given = 'sinif_seviyesi_ids' in data
    paket_given = 'deneme_paketi_ids' in data
    seviye_ids = _int_list(data.get('sinif_seviyesi_ids')) if seviye_given else [
        a.sinif_seviyesi_id for a in exam.audiences.all() if a.sinif_seviyesi_id
    ]
    paket_ids = _int_list(data.get('deneme_paketi_ids')) if paket_given else [
        a.deneme_paketi_id for a in exam.audiences.all() if a.deneme_paketi_id
    ]
    if 'audience' in data:
        replace_audiences(exam, audience or [])
        seviye_ids = [
            a.sinif_seviyesi_id for a in exam.audiences.all() if a.sinif_seviyesi_id
        ]
        paket_ids = [
            a.deneme_paketi_id for a in exam.audiences.all() if a.deneme_paketi_id
        ]
    elif seviye_given or paket_given:
        rows = []
        if seviye_ids and paket_ids:
            for sev in seviye_ids:
                for pak in paket_ids:
                    rows.append({'sinif_seviyesi_id': sev, 'deneme_paketi_id': pak})
        else:
            rows.extend({'sinif_seviyesi_id': sev} for sev in seviye_ids)
            rows.extend({'deneme_paketi_id': pak} for pak in paket_ids)
        replace_audiences(exam, rows)

    rooms_payload = data.get('rooms')
    if rooms_payload is not None:
        try:
            rooms = replace_rooms(exam, rooms_payload)
        except ValueError as exc:
            return {'ok': False, 'error': str(exc)}
    else:
        rooms = list(exam.rooms.order_by('order', 'id'))

    candidates = resolve_exam_candidates(
        kurum_id=exam.kurum_id,
        sube_id=exam.sube_id,
        egitim_yili_id=exam.egitim_yili_id,
        sinif_ids=sinif_ids,
        seviye_ids=seviye_ids,
        paket_ids=paket_ids,
    )
    removed = _int_list(data.get('removed_auto_ids'))
    replace_auto_participants(exam, candidates, removed_ids=removed)

    manual_ids = _int_list(data.get('manual_student_ids'))
    if manual_ids:
        from apps.ogrenci.domain.models import Ogrenci
        allowed_manual = set(
            Ogrenci.objects.filter(
                pk__in=manual_ids,
                aktif_mi=True,
                kurum_id=exam.kurum_id,
                sube_id=exam.sube_id,
            ).values_list('id', flat=True)
        )
        for sid in manual_ids:
            if sid in allowed_manual:
                add_manual_participant(exam, sid)

    seating_mode = data.get('seating_mode')
    assignments = data.get('seat_assignments')
    seating = None
    count = _max_session_count(exam)
    if rooms and count:
        err = exam_seating_capacity_error(exam, rooms)
        if err:
            return {'ok': False, 'error': err}
    if assignments:
        # Sihirbaz önizlemesi oturum başına aynı salon/sıra düzenini gösterir;
        # 2+ oturumda da kaydedilen atamayı uygula (yeniden karıştırma).
        seating = apply_explicit_seating(exam, assignments)
        if not seating.get('ok'):
            return seating
    elif seating_mode and rooms:
        seating = apply_seating(exam, mode=seating_mode)
        if not seating.get('ok'):
            return seating
    elif rooms:
        seating = place_unassigned(exam)

    return {'ok': True, 'seating': seating, 'participant_count': ExamParticipant.objects.filter(exam=exam).count()}


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def preview_participants(request):
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    ey_id = get_secili_egitim_yili_id(request)
    recs = resolve_exam_candidates(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=ey_id,
        sinif_ids=_int_list(request.data.get('sinif_ids')),
        seviye_ids=_int_list(request.data.get('sinif_seviyesi_ids')),
        paket_ids=_int_list(request.data.get('deneme_paketi_ids')),
    )
    attach_groups_to_candidates(recs, sube_id=ctx['sube_id'], egitim_yili_id=ey_id)
    return Response({
        'count': len(recs),
        'students': [r.as_dict() for r in recs],
    })


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def search_candidate_students(request):
    """Sınav oluşturulmadan önce şubedeki aktif öğrencileri manuel eklemek için arar."""
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    q = (request.query_params.get('q') or '').strip()
    if len(q) < 2:
        return Response([])

    from django.db.models import Q
    from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
    from ..services.exam_roster import CandidateRec, _seviye_ad, _seviye_of, _tr_sort_key

    ey_id = get_secili_egitim_yili_id(request)
    tokens = [t for t in q.split() if t]
    name_filter = Q()
    for tok in tokens:
        name_filter &= (
            Q(ad__icontains=tok)
            | Q(soyad__icontains=tok)
            | Q(tc_kimlik_no__icontains=tok)
        )
    okul_no_qs = OgrenciKayit.objects.filter(
        aktif_mi=True,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        okul_no__icontains=q,
    )
    if ey_id:
        okul_no_qs = okul_no_qs.filter(egitim_yili_id=ey_id)
    okul_no_ids = list(okul_no_qs.values_list('ogrenci_id', flat=True)[:30])

    qs = Ogrenci.objects.filter(
        aktif_mi=True,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    ).filter(name_filter | Q(pk__in=okul_no_ids))
    students = list(qs[:40])
    students.sort(key=lambda o: (_tr_sort_key(o.soyad), _tr_sort_key(o.ad), o.pk))
    students = students[:20]

    if not students:
        return Response([])

    kayit_qs = OgrenciKayit.objects.filter(
        ogrenci_id__in=[o.pk for o in students],
        aktif_mi=True,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    ).select_related('sinif', 'sinif_seviyesi', 'sinif__sinif_seviyesi')
    if ey_id:
        kayit_qs = kayit_qs.filter(egitim_yili_id=ey_id)
    kayitlar: dict[int, OgrenciKayit] = {}
    for k in kayit_qs.order_by('-id'):
        kayitlar.setdefault(k.ogrenci_id, k)

    recs = []
    for o in students:
        k = kayitlar.get(o.pk)
        recs.append(CandidateRec(
            student_id=o.pk,
            ad=(o.ad or '').strip(),
            soyad=(o.soyad or '').strip(),
            tc=(o.tc_kimlik_no or '').strip(),
            okul_no=(k.okul_no or '').strip() if k else '',
            sinif=getattr(k.sinif, 'ad', '') or '' if k else '',
            sinif_seviyesi_id=_seviye_of(k) if k else None,
            sinif_seviyesi=_seviye_ad(k) if k else '',
            source='manual',
            profil_foto=_profil_foto(o),
        ))
    attach_groups_to_candidates(recs, sube_id=ctx['sube_id'], egitim_yili_id=ey_id)
    return Response([r.as_dict() for r in recs])


@api_view(['GET', 'PUT'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_audience(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if request.method == 'PUT':
        if lock_err := locked_exam_error(exam):
            return lock_err
        replace_audiences(exam, request.data.get('audience') or request.data.get('items') or [])
    rows = list(exam.audiences.select_related('sinif_seviyesi', 'deneme_paketi'))
    return Response([
        {
            'id': a.id,
            'sinif_seviyesi_id': a.sinif_seviyesi_id,
            'sinif_seviyesi': getattr(a.sinif_seviyesi, 'ad', '') if a.sinif_seviyesi_id else '',
            'deneme_paketi_id': a.deneme_paketi_id,
            'deneme_paketi': getattr(a.deneme_paketi, 'ad', '') if a.deneme_paketi_id else '',
        }
        for a in rows
    ])


def _audience_scope(exam) -> tuple[list[int], list[int], list[int]]:
    audiences = list(exam.audiences.all())
    seviye_ids = [a.sinif_seviyesi_id for a in audiences if a.sinif_seviyesi_id]
    paket_ids = [a.deneme_paketi_id for a in audiences if a.deneme_paketi_id]
    sinif_ids = list(exam.siniflar.values_list('id', flat=True))
    return sinif_ids, seviye_ids, paket_ids


def _audience_student_ids(exam) -> set[int] | None:
    """Seçim yoksa None. Varsa yalnız bu kurala uyan öğrenci kimlikleri."""
    sinif_ids, seviye_ids, paket_ids = _audience_scope(exam)
    if not sinif_ids and not seviye_ids and not paket_ids:
        return None
    recs = resolve_exam_candidates(
        kurum_id=exam.kurum_id,
        sube_id=exam.sube_id,
        egitim_yili_id=exam.egitim_yili_id,
        sinif_ids=sinif_ids,
        seviye_ids=seviye_ids,
        paket_ids=paket_ids,
    )
    # Tek deneme öğrencisi sınıf seviyesi uysa da bu kümeye girmez.
    # Yalnız kaydı alınan sınavın katılımcı satırında durur.
    return {rec.student_id for rec in recs}


def _missing_student_rows(exam) -> list[dict]:
    """Kitle kuralına uyup katılımcı listesinde olmayan öğrenciler."""
    sinif_ids, seviye_ids, paket_ids = _audience_scope(exam)
    recs = resolve_exam_candidates(
        kurum_id=exam.kurum_id,
        sube_id=exam.sube_id,
        egitim_yili_id=exam.egitim_yili_id,
        sinif_ids=sinif_ids,
        seviye_ids=seviye_ids,
        paket_ids=paket_ids,
    )
    present = participant_student_ids(exam)
    missing = [r for r in recs if r.student_id not in present]
    names: dict[int, str] = {}
    paket_on_rows = {r.deneme_paketi_id for r in missing if r.deneme_paketi_id}
    if paket_on_rows:
        from apps.egitim_paketleri.models import Deneme
        names = dict(Deneme.objects.filter(pk__in=paket_on_rows).values_list('id', 'ad'))
    rows = []
    for rec in missing:
        item = rec.as_dict()
        item['deneme_paketi'] = names.get(rec.deneme_paketi_id or 0, '')
        rows.append(item)
    return rows


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participants_missing(request, exam_pk):
    """Seçime uyup listede olmayanlar. POST yalnız bu kümeden ekler, salon atamaz."""
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if request.method == 'GET':
        rows = _missing_student_rows(exam)
        return Response({'count': len(rows), 'students': rows})

    wanted = _int_list(request.data.get('student_ids'))
    allowed = {row['student_id'] for row in _missing_student_rows(exam)}
    ids = [sid for sid in wanted if sid in allowed]
    session_id = request.data.get('exam_session_id')
    try:
        session_id = int(session_id) if session_id not in (None, '') else None
    except (TypeError, ValueError):
        session_id = None
    added = 0
    errors: list[str] = []
    with transaction.atomic():
        for sid in ids:
            _row, err_msg = add_manual_participant(exam, sid, exam_session=session_id)
            if err_msg:
                if _row is None:
                    errors.append(err_msg)
                continue
            added += 1
        if added:
            from ..services.stored_scores import refresh_exam_scores
            refresh_exam_scores(exam)
    return Response({'added': added, 'errors': errors[:3]})


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participants(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if request.method == 'POST':
        if lock_err := locked_exam_error(exam):
            return lock_err
        with transaction.atomic():
            result = apply_roster_payload(exam, request.data)
            if not result.get('ok'):
                return Response({'error': result.get('error')}, status=400)
    parts = list(
        ExamParticipant.objects.filter(exam=exam)
        .select_related('student', 'room', 'sinif_seviyesi', 'exam_session')
        .order_by('exam_session__order', 'room__order', 'seat_no', 'id')
    )
    rows = enrich_participants(exam, [serialize_participant(p) for p in parts])
    return Response({
        'count': len(rows),
        'participants': rows,
        'rooms': [serialize_room(r) for r in exam.rooms.order_by('order', 'id')],
        'sessions': [
            {
                'id': s.id,
                'name': s.name,
                'order': s.order,
                'session_date': s.session_date,
                'start_time': s.start_time,
                'end_time': s.end_time,
                'schedule_preference': s.schedule_preference,
                'schedule_preference_display': s.get_schedule_preference_display(),
            }
            for s in exam.exam_sessions.order_by('order', 'id')
        ],
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participant_add(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    student_id = request.data.get('student_id')
    try:
        student_id = int(student_id)
    except (TypeError, ValueError):
        return Response({'error': 'Öğrenci seçin.'}, status=400)
    from apps.ogrenci.domain.models import Ogrenci
    if not Ogrenci.objects.filter(
        pk=student_id, aktif_mi=True, kurum_id=exam.kurum_id, sube_id=exam.sube_id,
    ).exists():
        return Response({'error': 'Bu öğrenci bu şubede değil.'}, status=400)
    session_id = request.data.get('exam_session_id')
    try:
        session_id = int(session_id) if session_id not in (None, '') else None
    except (TypeError, ValueError):
        session_id = None
    room_id = request.data.get('room_id')
    seat_raw = request.data.get('seat_no')
    target_room = None
    target_seat = None
    if room_id not in (None, '') or seat_raw not in (None, ''):
        try:
            target_room = ExamRoom.objects.filter(exam=exam, pk=int(room_id)).first()
            target_seat = int(seat_raw)
        except (TypeError, ValueError):
            target_room = None
            target_seat = None
        if not target_room or not target_seat:
            return Response({'error': 'Salon ve sıra seçin.'}, status=400)

    existing = list(
        ExamParticipant.objects.filter(exam=exam, student_id=student_id)
        .select_related('student', 'room', 'sinif_seviyesi', 'exam_session')
    )
    in_current = next(
        (row for row in existing if row.exam_session_id == session_id),
        None,
    )
    if in_current:
        return Response({'error': 'Bu öğrenci bu oturumda zaten var.'}, status=400)
    other = next((row for row in existing if row.exam_session_id != session_id), None)
    if other:
        target = None
        if session_id:
            target = exam.exam_sessions.filter(pk=session_id).first()
            if not target:
                return Response({'error': 'Oturum bulunamadı.'}, status=400)
        p, err_msg = move_participant_to_session(
            other, target, room=target_room, seat_no=target_seat,
        )
        if not p:
            return Response({'error': err_msg or 'Oturum değiştirilemedi.'}, status=400)
        # Taşıma yapıldı; yalnız sıra verilemediyse uyarı olarak döner.
        return Response(_participant_row(exam, p.pk, warning=err_msg or ''), status=201)

    p, err_msg = add_manual_participant(exam, student_id, exam_session=session_id)
    if err_msg:
        return Response({'error': err_msg}, status=400)
    if p and target_room and target_seat:
        seat_err = assign_participant_to_seat(p, target_room, target_seat)
        if seat_err:
            if not p.room_id:
                p.delete()
            return Response({'error': seat_err}, status=400)
    elif p and not p.room_id:
        for room in rooms_for_session(exam, p.exam_session_id):
            if assign_participant_to_room(p, room) is None:
                break
    from ..services.stored_scores import refresh_exam_scores
    refresh_exam_scores(exam)
    return Response(_participant_row(exam, p.pk), status=201)


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participants_bulk_attendance(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    attendance = request.data.get('attendance')
    if attendance not in ('present', 'absent'):
        return Response({'error': 'attendance present veya absent olmalı.'}, status=400)
    ids = _int_list(request.data.get('participant_ids'))
    session_id = request.data.get('session_id') or request.data.get('exam_session_id')
    qs = ExamParticipant.objects.filter(exam=exam)
    if ids:
        qs = qs.filter(pk__in=ids)
    elif session_id not in (None, ''):
        try:
            qs = qs.filter(exam_session_id=int(session_id))
        except (TypeError, ValueError):
            return Response({'error': 'Geçersiz oturum.'}, status=400)
    updated = qs.update(attendance=attendance)
    return Response({'ok': True, 'updated': updated, 'attendance': attendance})


@api_view(['PATCH', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participant_detail(request, exam_pk, participant_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    try:
        p = ExamParticipant.objects.select_related(
            'student', 'room', 'sinif_seviyesi', 'exam_session',
        ).get(
            pk=participant_pk, exam=exam,
        )
    except ExamParticipant.DoesNotExist:
        return Response({'error': 'Katılımcı bulunamadı.'}, status=404)

    if request.method == 'DELETE':
        p.delete()
        from ..services.stored_scores import refresh_exam_scores
        refresh_exam_scores(exam)
        return Response(status=204)

    if 'exam_session_id' in request.data:
        raw = request.data.get('exam_session_id')
        try:
            sid = int(raw) if raw not in (None, '') else None
        except (TypeError, ValueError):
            return Response({'error': 'Oturum seçin.'}, status=400)
        target = exam.exam_sessions.filter(pk=sid).first() if sid else None
        if sid and not target:
            return Response({'error': 'Oturum bulunamadı.'}, status=400)
        move_room = None
        move_seat = None
        if 'room_id' in request.data and request.data.get('room_id') not in (None, ''):
            move_room = ExamRoom.objects.filter(exam=exam, pk=request.data.get('room_id')).first()
            if not move_room:
                return Response({'error': 'Salon bulunamadı.'}, status=400)
        if 'seat_no' in request.data and request.data.get('seat_no') not in (None, ''):
            move_seat = request.data.get('seat_no')
        moved, move_err = move_participant_to_session(p, target, room=move_room, seat_no=move_seat)
        if not moved:
            return Response({'error': move_err or 'Oturum değiştirilemedi.'}, status=400)
        # Taşıma başarılı ama yer bulunamadıysa 400 dönmek kaydı yarım
        # bırakırdı; öğrenci taşınmış sayılır, uyarı ile bildirilir.
        return Response(_participant_row(exam, moved.pk, warning=move_err))

    attendance = request.data.get('attendance')
    if attendance is not None:
        if attendance not in ('', 'present', 'absent'):
            return Response({'error': 'Geçersiz yoklama değeri.'}, status=400)
        p.attendance = attendance
        p.save(update_fields=['attendance', 'updated_at'])

    if 'room_id' in request.data or 'seat_no' in request.data:
        rid = request.data.get('room_id', p.room_id)
        seat_raw = request.data.get('seat_no', p.seat_no)
        if rid in (None, ''):
            p.room = None
            p.seat_no = None
            p.desk_no = ''
            p.save(update_fields=['room', 'seat_no', 'desk_no', 'updated_at'])
        else:
            room = ExamRoom.objects.filter(exam=exam, pk=rid).first()
            if not room:
                return Response({'error': 'Salon bulunamadı.'}, status=400)
            # Sıra doğrulaması (kapasite + doluluk) servis katmanında yapılır;
            # doğrudan p.seat_no yazmak unique kısıtını ihlal edebiliyordu.
            if seat_raw in (None, ''):
                seat_err = assign_participant_to_room(p, room)
            else:
                seat_err = assign_participant_to_seat(p, room, seat_raw)
            if seat_err:
                return Response({'error': seat_err}, status=400)

    return Response(_participant_row(exam, p.pk))


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participants_swap(request, exam_pk):
    """İki katılımcının salon/sırasını atomik olarak yer değiştirir."""
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    try:
        first_id = int(request.data.get('first_id'))
        second_id = int(request.data.get('second_id'))
    except (TypeError, ValueError):
        return Response({'error': 'İki geçerli katılımcı ID gerekli.'}, status=400)
    force = bool(request.data.get('force'))

    p1 = ExamParticipant.objects.select_related('room').filter(exam=exam, pk=first_id).first()
    p2 = ExamParticipant.objects.select_related('room').filter(exam=exam, pk=second_id).first()
    if not p1 or not p2:
        return Response({'error': 'Katılımcı bulunamadı.'}, status=404)

    if not force:
        locked = [p for p in (p1, p2) if seat_is_locked(p) and not seat_is_stale(p)]
        if locked:
            return Response(
                {
                    'error': 'Sınav bilgisi mesajı gönderilen öğrencilerin yeri kilitlidir.',
                    'locked': True,
                    'locked_ids': [p.pk for p in locked],
                },
                status=409,
            )

    swap_err = swap_participant_seats(p1, p2)
    if swap_err:
        return Response({'error': swap_err}, status=400)
    return Response({
        'first': _participant_row(exam, p1.pk),
        'second': _participant_row(exam, p2.pk),
    })


@api_view(['GET', 'PUT'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_rooms(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if request.method == 'PUT':
        if lock_err := locked_exam_error(exam):
            return lock_err
        payload = request.data.get('rooms')
        if payload is None and isinstance(request.data, list):
            payload = request.data
        if not isinstance(payload, list):
            return Response({'error': 'Salon listesi geçersiz.'}, status=400)
        scope_sid = None
        if isinstance(request.data, dict) and request.data.get('exam_session_id') not in (None, ''):
            try:
                scope_sid = int(request.data.get('exam_session_id'))
            except (TypeError, ValueError):
                return Response({'error': 'Geçersiz oturum.'}, status=400)
            if not exam.exam_sessions.filter(pk=scope_sid).exists():
                return Response({'error': 'Oturum bulunamadı.'}, status=400)
        try:
            replace_rooms(exam, payload, scope_session_id=scope_sid)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=400)
    rooms = list(exam.rooms.order_by('order', 'id'))
    count = _max_session_count(exam)
    cap = sum(r.capacity for r in rooms)
    return Response({
        'rooms': [serialize_room(r) for r in rooms],
        'participant_count': count,
        'total_capacity': cap,
        'warning': exam_seating_capacity_error(exam, rooms),
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_seating(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    only_unassigned = bool(request.data.get('only_unassigned'))
    session_id = request.data.get('exam_session_id')
    try:
        session_id = int(session_id) if session_id not in (None, '') else None
    except (TypeError, ValueError):
        session_id = None
    session = None
    if session_id:
        session = exam.exam_sessions.filter(pk=session_id).first()
        if not session:
            return Response({'error': 'Oturum bulunamadı.'}, status=400)
    if only_unassigned:
        result = place_unassigned(exam, session)
    else:
        mode = request.data.get('mode') or 'shuffle'
        if mode not in ('sequential', 'shuffle', 'cross'):
            return Response({'error': 'Geçersiz yerleştirme modu.'}, status=400)
        include_locked = bool(request.data.get('include_locked'))
        result = apply_seating(
            exam, mode=mode, exam_session=session, include_locked=include_locked,
        )
    if not result.get('ok'):
        return Response({'error': result.get('error')}, status=400)
    return Response(result)


def _ordered_participants(exam):
    parts = list(
        ExamParticipant.objects.filter(exam=exam)
        .select_related('student', 'room', 'sinif_seviyesi', 'exam_session')
        .order_by('exam_session__order', 'room__order', 'seat_no', 'id')
    )
    return enrich_participants(exam, [serialize_participant(p) for p in parts])


def _xlsx_response(exam, rows, filename: str, kind: str):
    from openpyxl import Workbook
    wb = Workbook()
    wb.remove(wb.active)
    by_room: dict[str, list] = {}
    for r in rows:
        key = r.get('room_name') or 'Salonsuz'
        by_room.setdefault(key, []).append(r)
    if not by_room:
        by_room['Salonsuz'] = []
    for room_name, items in by_room.items():
        ws = wb.create_sheet(title=room_name[:31])
        ws.append([exam.name, kind])
        if kind == 'yoklama':
            ws.append(['Sıra', 'Öğrenci No', 'Ad Soyad', 'Sınıf', 'TC', 'Telefon', 'Geldi', 'Gelmedi'])
            for r in items:
                present = (r.get('attendance') or '') == 'present'
                absent = (r.get('attendance') or '') == 'absent'
                ws.append([
                    r.get('seat_no') or '',
                    r.get('okul_no') or '',
                    r['full_name'],
                    r.get('sinif') or '',
                    r.get('tc_kimlik_no') or '',
                    r.get('telefon') or '',
                    '✓' if present else '',
                    '✓' if absent else '',
                ])
        elif kind == 'salon':
            ws.append(['Sıra', 'Öğrenci', 'Sınıf', 'No'])
            for r in items:
                ws.append([
                    r.get('seat_no') or '',
                    f"{r['full_name']} — {r.get('sinif') or '—'} — No: {r.get('okul_no') or '—'}",
                    r.get('sinif') or '',
                    r.get('okul_no') or '',
                ])
        else:
            ws.append(['Sıra', 'Öğrenci'])
            for r in items:
                ws.append([r.get('seat_no') or '', r['full_name']])
    buf = BytesIO()
    wb.save(buf)
    resp = HttpResponse(
        buf.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    resp['Content-Disposition'] = f'attachment; filename="{filename}"'
    return resp


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_roster_export(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    kind = request.query_params.get('kind') or 'yoklama'
    if kind not in ('yoklama', 'salon', 'oturma'):
        return Response({'error': 'Geçersiz çıktı türü.'}, status=400)
    rows = _ordered_participants(exam)
    return _xlsx_response(exam, rows, f'{exam.name}-{kind}.xlsx', kind)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_participant_search(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    q = (request.query_params.get('q') or '').strip()
    if len(q) < 2:
        return Response([])
    from apps.ogrenci.domain.models import Ogrenci
    session_id = request.query_params.get('exam_session_id')
    try:
        session_id = int(session_id) if session_id not in (None, '') else None
    except (TypeError, ValueError):
        session_id = None
    parts = list(
        ExamParticipant.objects.filter(exam=exam)
        .select_related('exam_session', 'room')
    )
    current_by_student = {
        p.student_id: p for p in parts
        if p.exam_session_id == session_id
    }
    listed_ids = {p.student_id for p in parts}
    others_by_student: dict[int, list] = {}
    for p in parts:
        if p.student_id in current_by_student:
            continue
        others_by_student.setdefault(p.student_id, []).append(p)

    qs = Ogrenci.objects.filter(
        aktif_mi=True, kurum_id=exam.kurum_id, sube_id=exam.sube_id,
    ).filter(Q_name(q))
    allowed = _audience_student_ids(exam)
    if allowed is not None:
        qs = qs.filter(pk__in=allowed | listed_ids)
    students = list(qs.order_by('soyad', 'ad')[:20])
    from apps.ogrenci.domain.models import OgrenciKayit
    kayit_qs = OgrenciKayit.objects.filter(
        ogrenci_id__in=[o.pk for o in students],
        aktif_mi=True,
        kurum_id=exam.kurum_id,
        sube_id=exam.sube_id,
    )
    if exam.egitim_yili_id:
        kayit_qs = kayit_qs.filter(egitim_yili_id=exam.egitim_yili_id)
    kayitlar = {
        k.ogrenci_id: k
        for k in kayit_qs.select_related('sinif', 'sinif_seviyesi', 'sinif__sinif_seviyesi')
    }

    def _other_payload(p):
        sess = p.exam_session
        return {
            'participant_id': p.id,
            'exam_session_id': p.exam_session_id,
            'exam_session_name': sess.name if sess else '',
            'schedule_preference': sess.schedule_preference if sess else '',
            'schedule_preference_display': (
                sess.get_schedule_preference_display() if sess else ''
            ),
            'room_name': p.room.name if p.room_id else '',
            'seat_no': p.seat_no,
        }

    items = []
    for o in students:
        current = current_by_student.get(o.id)
        others = others_by_student.get(o.id) or []
        primary = others[0] if others else None
        kayit = kayitlar.get(o.id)
        seviye = ''
        if kayit is not None:
            if kayit.sinif_id and getattr(kayit.sinif, 'sinif_seviyesi', None):
                seviye = kayit.sinif.sinif_seviyesi.ad or ''
            elif kayit.sinif_seviyesi_id:
                seviye = getattr(kayit.sinif_seviyesi, 'ad', '') or ''
        items.append({
            'id': o.id,
            'full_name': f'{o.ad} {o.soyad}'.strip(),
            'ad': o.ad,
            'soyad': o.soyad,
            'profil_foto': _profil_foto(o),
            'sinif_seviyesi': seviye,
            'on_list': current is not None,
            'participant_id': current.id if current else None,
            'room_name': current.room.name if current and current.room_id else '',
            'seat_no': current.seat_no if current else None,
            'in_other_session': bool(primary) and current is None,
            'other_session': _other_payload(primary) if primary and current is None else None,
            'other_session_count': len(others),
        })
    return Response(items)


def Q_name(q):
    from django.db.models import Q
    return Q(ad__icontains=q) | Q(soyad__icontains=q) | Q(tc_kimlik_no__icontains=q)


SINAV_NOTIFY_EVENTS = frozenset({'sinav.hatirlatma', 'sinav.yoklama'})
HATIRLATMA_EVENT = 'sinav.hatirlatma'


def _fmt_time(value):
    return value.strftime('%H:%M') if value else '—'


def _exam_schedule(exam, session=None):
    if session is None:
        session = exam.exam_sessions.order_by('order', 'id').first()
    date = exam.exam_date
    start = end = None
    if session:
        date = session.session_date or date
        start = session.start_time
        end = session.end_time
    tarih = date.strftime('%d.%m.%Y') if date else '—'
    return {
        'sinav_tarihi': tarih,
        'baslama_saati': _fmt_time(start),
        'bitis_saati': _fmt_time(end),
        'tarih': tarih,
    }


def _hatirlatma_ctx(exam, p, *, veli_ad='', schedule=None):
    salon = p.room.name if p.room_id else '—'
    sira = str(p.seat_no or '—')
    ctx = {
        'ogrenci_ad': f'{p.student.ad} {p.student.soyad}'.strip(),
        'veli_ad': veli_ad,
        'sinav_adi': exam.name,
        'sinav_ad': exam.name,
        'sinav_salonu': salon,
        'salon_ad': salon,
        'sira_no': sira,
        'sira': sira,
        'kurum_ad': getattr(getattr(exam, 'kurum', None), 'ad', '') or '',
    }
    ctx.update(schedule or _exam_schedule(exam, getattr(p, 'exam_session', None)))
    return ctx


def _filled_preview_body(event, recipient_type, ctx, *, kurum_id, sube_id=None):
    from apps.communication.application.notification_template_resolver import (
        display_template_body,
        resolve_binding,
    )

    body = ''
    if event.supports(recipient_type):
        resolved = resolve_binding(
            kurum_id, event.key, recipient_type, sube_id=sube_id,
        )
        body = display_template_body(resolved) or event.default_body(recipient_type) or ''
    for key, value in ctx.items():
        body = body.replace('{{' + key + '}}', str(value))
    return body


def _mask_phone(phone: str) -> str:
    digits = ''.join(ch for ch in (phone or '') if ch.isdigit())
    if len(digits) == 12 and digits.startswith('90'):
        digits = '0' + digits[2:]
    elif len(digits) == 10 and digits.startswith('5'):
        digits = '0' + digits
    if len(digits) >= 10:
        return f'{digits[:4]} *** ** {digits[-2:]}'
    if len(digits) >= 6:
        return f'{digits[:3]} *** {digits[-2:]}'
    return (phone or '').strip()


def _hatirlatma_rows(
    exam, participant_ids: list[int], *, opt_in_category='duyuru', event_key='',
):
    from apps.communication.application.contact_resolver import ContactResolver
    from apps.ogrenci.application.veli_contact import list_outbound_veliler

    qs = ExamParticipant.objects.filter(exam=exam).select_related(
        'student', 'room', 'exam_session',
    )
    if participant_ids:
        qs = qs.filter(pk__in=participant_ids)
    if event_key == 'sinav.yoklama':
        qs = qs.filter(attendance=ExamParticipant.Attendance.ABSENT)
    rows = []
    for p in qs:
        st = p.student
        ctx = _hatirlatma_ctx(exam, p)
        recipients = []
        for veli, phone in list_outbound_veliler(st):
            skip = ''
            if not ContactResolver.veli_allows_outbound(veli, opt_in_category):
                skip = 'Veli bu bildirim türünü kabul etmemiş'
            recipients.append({
                'recipient_type': 'veli',
                'veli_id': veli.id,
                'display_name': getattr(veli, 'tam_ad', None) or f'{veli.ad} {veli.soyad}'.strip(),
                'telefon': _mask_phone(phone),
                'skip_reason': skip,
            })
        if not any(r['recipient_type'] == 'veli' for r in recipients):
            recipients.append({
                'recipient_type': 'veli',
                'veli_id': None,
                'display_name': '',
                'telefon': '',
                'skip_reason': 'Veli telefonu bulunamadı',
            })
        student_phone = (st.telefon or '').strip()
        recipients.append({
            'recipient_type': 'ogrenci',
            'veli_id': None,
            'display_name': f'{st.ad} {st.soyad}'.strip(),
            'telefon': _mask_phone(student_phone) if student_phone else '',
            'skip_reason': ContactResolver.ogrenci_outbound_skip(
                st, empty='Öğrenci telefonu bulunamadı',
            ),
        })
        rows.append({
            'participant_id': p.id,
            'student_id': st.pk,
            'full_name': f'{st.ad} {st.soyad}'.strip(),
            'salon_ad': ctx['salon_ad'],
            'sinav_salonu': ctx['sinav_salonu'],
            'sira': ctx['sira'],
            'sira_no': ctx['sira_no'],
            'attendance': p.attendance or '',
            'recipients': recipients,
        })
    return rows


def _notify_event_or_error(raw):
    key = (raw or HATIRLATMA_EVENT).strip()
    if key not in SINAV_NOTIFY_EVENTS:
        return None, Response({'error': 'Geçersiz bildirim olayı.'}, status=400)
    from apps.communication.application.notification_events import get_event
    event = get_event(key)
    if event is None:
        return None, Response({'error': 'Geçersiz bildirim olayı.'}, status=400)
    return event, None


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_hatirlatma_preview(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    event, err_resp = _notify_event_or_error(request.data.get('event_key'))
    if err_resp:
        return err_resp
    ids = _int_list(request.data.get('participant_ids'))
    students = _hatirlatma_rows(
        exam, ids, opt_in_category=event.opt_in_category, event_key=event.key,
    )
    sample = students[0] if students else None
    ctx = {}
    if sample:
        p = ExamParticipant.objects.select_related('student', 'room', 'exam_session').filter(
            pk=sample['participant_id'],
        ).first()
        if p:
            veli = next((r for r in sample['recipients'] if r['recipient_type'] == 'veli'), None)
            ctx = _hatirlatma_ctx(exam, p, veli_ad=(veli or {}).get('display_name') or '')
    body_veli = _filled_preview_body(
        event, 'VELI', ctx, kurum_id=exam.kurum_id, sube_id=exam.sube_id,
    )
    body_ogrenci = _filled_preview_body(
        event, 'OGRENCI', ctx, kurum_id=exam.kurum_id, sube_id=exam.sube_id,
    )
    if event.key == 'sinav.yoklama':
        hint = 'İletişim → Bildirim şablonları → Sınav → Sınav yoklama — katılmadı'
    else:
        hint = 'İletişim → Bildirim şablonları → Sınav → Sınav bilgilendirmesi (salon / sıra)'
    return Response({
        'event_key': event.key,
        'event_label': event.label,
        'preview_body': body_veli,
        'preview_body_veli': body_veli,
        'preview_body_ogrenci': body_ogrenci,
        'supports_ogrenci': event.supports('OGRENCI'),
        'binding_hint': hint,
        'students': students,
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_hatirlatma_send(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    from apps.communication.application.communication_service import MessageSource
    from apps.communication.application.integration_hooks import SOURCE_SINAV
    from apps.communication.application.notification_dispatcher import (
        NotificationRecipient,
        dispatch_event,
    )
    from apps.ogrenci.domain.models import OgrenciVeli

    event, err_resp = _notify_event_or_error(request.data.get('event_key'))
    if err_resp:
        return err_resp
    from apps.communication.application.bulk_dispatch import map_bulk

    ids = _int_list(request.data.get('participant_ids'))
    raw_targets = request.data.get('targets')
    explicit_targets: set[tuple[int, str, int]] | None = None
    if isinstance(raw_targets, list):
        explicit_targets = set()
        for t in raw_targets:
            if not isinstance(t, dict):
                continue
            try:
                t_pid = int(t.get('participant_id'))
                t_kind = str(t.get('kind') or '').strip()
                t_person = int(t.get('person_id'))
            except (TypeError, ValueError):
                continue
            if t_kind in ('veli', 'ogrenci'):
                explicit_targets.add((t_pid, t_kind, t_person))
    if 'student_ids' in request.data:
        selected_students = set(_int_list(request.data.get('student_ids')))
        include_all_students = False
    else:
        selected_students = None
        include_all_students = bool(request.data.get('include_student'))
    selected_veli = set(_int_list(request.data.get('veli_ids')))
    sent = 0
    skipped = 0
    errors = []
    jobs = []
    sent_by = getattr(request.user, 'id', None)
    rows = list(_hatirlatma_rows(
        exam, ids, opt_in_category=event.opt_in_category, event_key=event.key,
    ))
    participants_by_id = (
        ExamParticipant.objects
        .filter(pk__in=[row['participant_id'] for row in rows])
        .select_related('student', 'room', 'exam_session')
        .in_bulk()
    )
    veli_ids = {
        item['veli_id']
        for row in rows
        for item in row['recipients']
        if item.get('recipient_type') == 'veli' and item.get('veli_id')
    }
    veliler_by_id = OgrenciVeli.objects.in_bulk(veli_ids) if veli_ids else {}

    for row in rows:
        p = participants_by_id.get(row['participant_id'])
        if not p:
            continue
        for item in row['recipients']:
            if item['recipient_type'] == 'veli':
                if not item['veli_id']:
                    continue
                if explicit_targets is not None:
                    if (p.id, 'veli', int(item['veli_id'])) not in explicit_targets:
                        continue
                elif item['veli_id'] not in selected_veli:
                    continue
                if item['skip_reason']:
                    skipped += 1
                    errors.append(f"{item['display_name']}: {item['skip_reason']}")
                    continue
                veli = veliler_by_id.get(item['veli_id'])
                if not veli:
                    skipped += 1
                    continue
                ctx = _hatirlatma_ctx(exam, p, veli_ad=item['display_name'])
                label = item['display_name'] or 'Veli'
                jobs.append((p, label, 'veli', veli.id, lambda veli=veli, p=p, ctx=ctx: dispatch_event(
                    exam.kurum_id,
                    event.key,
                    recipient=NotificationRecipient.veli(veli.id),
                    context=ctx,
                    source=MessageSource(
                        module=SOURCE_SINAV,
                        ref_id=f'{event.key}:{exam.id}:{p.id}:veli:{veli.id}',
                    ),
                    sube_id=exam.sube_id,
                    sent_by_user_id=sent_by,
                )))
            elif item['recipient_type'] == 'ogrenci':
                if explicit_targets is not None:
                    if (p.id, 'ogrenci', int(p.student_id)) not in explicit_targets:
                        continue
                elif selected_students is not None:
                    if p.student_id not in selected_students:
                        continue
                elif not include_all_students:
                    continue
                if item['skip_reason']:
                    skipped += 1
                    continue
                ctx = _hatirlatma_ctx(exam, p)
                jobs.append((p, '', 'ogrenci', p.student_id, lambda p=p, ctx=ctx: dispatch_event(
                    exam.kurum_id,
                    event.key,
                    recipient=NotificationRecipient.ogrenci(p.student_id),
                    context=ctx,
                    source=MessageSource(
                        module=SOURCE_SINAV,
                        ref_id=f'{event.key}:{exam.id}:{p.id}:ogrenci',
                    ),
                    sube_id=exam.sube_id,
                    sent_by_user_id=sent_by,
                )))
    notified: set[int] = set()
    linked: list[tuple[str, str, int]] = []
    results_log: list[dict] = []
    for (p, label, kind, person_id, _fn), result in zip(
        jobs, map_bulk([fn for _p, _label, _kind, _pid, fn in jobs]),
    ):
        message_id = getattr(result, 'message_id', None)
        if message_id and not isinstance(result, Exception):
            linked.append((str(message_id), kind, person_id))
        student_name = f'{p.student.ad} {p.student.soyad}'.strip() if p.student_id else ''
        display = label or student_name or 'Alıcı'
        if result and not isinstance(result, Exception) and result.success:
            sent += 1
            notified.add(p.id)
            results_log.append({
                'participant_id': p.id,
                'student_id': p.student_id,
                'person_id': person_id,
                'kind': kind,
                'name': display,
                'student_name': student_name,
                'status': 'sent',
                'reason': '',
            })
        else:
            skipped += 1
            reason = str(result) if isinstance(result, Exception) else (getattr(result, 'error', '') or 'Gönderilemedi')
            if label:
                errors.append(label)
            results_log.append({
                'participant_id': p.id,
                'student_id': p.student_id,
                'person_id': person_id,
                'kind': kind,
                'name': display,
                'student_name': student_name,
                'status': 'failed',
                'reason': reason[:160],
            })
    campaign_id = None
    existing_campaign_id = request.data.get('campaign_id')
    if event.key in ('sinav.yoklama', HATIRLATMA_EVENT):
        campaign_id = _record_sinav_notify_campaign(
            exam, request.user, linked, event.key, campaign_id=existing_campaign_id,
        )
    if event.key == HATIRLATMA_EVENT:
        for p, _label, _kind, _pid, _fn in jobs:
            if p.id in notified:
                mark_seat_notified(p)
                notified.discard(p.id)
    return Response({
        'sent': sent,
        'skipped': skipped,
        'errors': errors,
        'campaign_id': str(campaign_id) if campaign_id else None,
        'results': results_log,
    })


def _record_sinav_notify_campaign(
    exam,
    user,
    linked: list[tuple[str, str, int]],
    event_key: str,
    *,
    campaign_id=None,
):
    """Gönderilen sınav mesajlarını toplu gönderim geçmişine tek kampanya olarak yazar/ekler."""
    if not linked:
        return campaign_id
    from apps.communication.application.campaign_service import CampaignStatsService
    from apps.communication.domain.enums import CampaignStatus, Channel
    from apps.communication.domain.models import Message, OutboundCampaign, OutboundQueueItem

    message_ids = [message_id for message_id, _kind, _pid in linked]
    messages = list(
        Message.objects.filter(id__in=message_ids).select_related('conversation')
    )
    if not messages:
        return campaign_id
    veli_ids = sorted({pid for _mid, kind, pid in linked if kind == 'veli'})
    ogrenci_ids = sorted({pid for _mid, kind, pid in linked if kind == 'ogrenci'})

    campaign = None
    if campaign_id:
        import logging
        try:
            campaign = OutboundCampaign.objects.filter(
                id=campaign_id,
                kurum_id=exam.kurum_id,
                sube_id=exam.sube_id,
                recipient_filter_json__origin=event_key,
                recipient_filter_json__exam_id=exam.id,
            ).first()
        except Exception as exc:
            logging.getLogger(__name__).warning(
                'Sınav bildirim kampanyası eşlenemedi (campaign_id=%s, exam_id=%s): %s',
                campaign_id, exam.id, exc,
            )
            campaign = None

    if campaign is not None:
        meta = dict(campaign.recipient_filter_json or {})
        meta['included_veli_ids'] = sorted(set(meta.get('included_veli_ids') or []) | set(veli_ids))
        meta['included_ogrenci_ids'] = sorted(set(meta.get('included_ogrenci_ids') or []) | set(ogrenci_ids))
        campaign.recipient_filter_json = meta
        campaign.total_recipients = (campaign.total_recipients or 0) + len(messages)
        campaign.materialized_count = (campaign.materialized_count or 0) + len(messages)
        campaign.save(update_fields=['recipient_filter_json', 'total_recipients', 'materialized_count', 'updated_at'])
    else:
        channel_config_id = next(
            (
                msg.conversation.channel_config_id
                for msg in messages
                if msg.conversation_id and msg.conversation.channel_config_id
            ),
            None,
        )
        body = next((msg.body for msg in messages if (msg.body or '').strip()), '')
        campaign = OutboundCampaign.objects.create(
            kurum_id=exam.kurum_id,
            sube_id=exam.sube_id,
            channel=Channel.WHATSAPP,
            channel_config_id=channel_config_id,
            created_by=user if getattr(user, 'is_authenticated', False) else None,
            title=(
                f"{'Sınav bilgisi' if event_key == HATIRLATMA_EVENT else 'Sınav yoklama'} — {exam.name}"
            )[:200],
            body_template=body,
            status=CampaignStatus.QUEUED,
            total_recipients=len(messages),
            materialized_count=len(messages),
            recipient_filter_json={
                'included_veli_ids': veli_ids,
                'included_ogrenci_ids': ogrenci_ids,
                'origin': event_key,
                'exam_id': exam.id,
            },
        )
    Message.objects.filter(id__in=message_ids).update(campaign=campaign)
    OutboundQueueItem.objects.filter(message_id__in=message_ids).update(campaign=campaign)
    CampaignStatsService.refresh_campaign_stats(campaign.id)
    return campaign.id


def _salon_row(row, usage_count: int = 0) -> dict:
    return {
        'id': row.id,
        'name': row.name,
        'capacity': row.capacity,
        'inactive_seats': row.inactive_seats or [],
        'exam_usage_count': usage_count,
    }


def _salon_usage_map(sube_id: int) -> dict[str, int]:
    from django.db.models import Count
    from ..models.roster import ExamRoom

    rows = (
        ExamRoom.objects
        .filter(exam__sube_id=sube_id)
        .values('name')
        .annotate(c=Count('id'))
    )
    out: dict[str, int] = {}
    for r in rows:
        key = (r['name'] or '').strip().casefold()
        if key:
            out[key] = out.get(key, 0) + int(r['c'] or 0)
    return out


def _validate_salon_capacity(raw, default: int | None = 30) -> tuple[int | None, str | None]:
    if raw in (None, ''):
        return (default, None) if default is not None else (None, 'Kapasite girin.')
    if isinstance(raw, bool):
        return None, 'Kapasite tam sayı olmalıdır.'
    try:
        cap = int(raw)
    except (TypeError, ValueError):
        return None, 'Kapasite tam sayı olmalıdır.'
    if cap < 1 or cap > 5000:
        return None, 'Kapasite 1 ile 5000 arasında olmalıdır.'
    return cap, None


def _salon_inactive(data, current=None) -> list:
    from ..services.exam_roster import parse_inactive_seats
    if 'inactive_seats' not in data:
        return list(current or [])
    return parse_inactive_seats(data.get('inactive_seats'))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def deneme_salonlari_ozet(request):
    """Şubenin sınavlarında kullanıldığı hâlde katalogda eksik olan salon adlarını döndürür."""
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    from django.db.models import Count, Max
    from ..models.roster import DenemeSalon, ExamRoom

    catalog_keys = {
        (n or '').strip().casefold()
        for n in DenemeSalon.objects.filter(sube_id=ctx['sube_id']).values_list('name', flat=True)
    }
    used_rows = (
        ExamRoom.objects
        .filter(exam__sube_id=ctx['sube_id'])
        .values('name')
        .annotate(usage_count=Count('id'), max_capacity=Max('capacity'))
        .order_by('-usage_count', 'name')
    )
    missing = []
    seen = set()
    for item in used_rows:
        name = (item['name'] or '').strip()
        key = name.casefold()
        if not name or key in catalog_keys or key in seen:
            continue
        seen.add(key)
        missing.append({
            'name': name,
            'usage_count': int(item['usage_count'] or 0),
            'suggested_capacity': max(1, int(item['max_capacity'] or 30)),
        })
    return Response({'missing_rooms': missing})


@api_view(['GET', 'POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def deneme_salonlari(request):
    """Şubenin kayıtlı deneme salonları. no_overwrite=true ise çakışmada 409 döner."""
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    from django.db import IntegrityError, transaction
    from ..models.roster import DenemeSalon

    if request.method == 'GET':
        rows = list(DenemeSalon.objects.filter(sube_id=ctx['sube_id']))
        usage = _salon_usage_map(ctx['sube_id'])
        return Response([_salon_row(r, usage.get((r.name or '').strip().casefold(), 0)) for r in rows])

    name = (request.data.get('name') or '').strip()
    if not name:
        return Response({'error': 'Salon adı yazın.'}, status=400)
    if len(name) > 100:
        return Response({'error': 'Salon adı en fazla 100 karakter olabilir.'}, status=400)
    capacity, cap_err = _validate_salon_capacity(request.data.get('capacity'), default=30)
    if cap_err:
        return Response({'error': cap_err}, status=400)

    existing = DenemeSalon.objects.filter(sube_id=ctx['sube_id'], name__iexact=name).first()
    if existing and request.data.get('no_overwrite'):
        return Response({'error': f'"{existing.name}" adlı salon zaten kayıtlı.'}, status=409)
    inactive = _salon_inactive(request.data, existing.inactive_seats if existing else [])
    if request.data.get('strict_inactive'):
        over = [n for n in inactive if n > capacity]
        if over:
            return Response({'error': f'Pasif sıra kapasiteyi ({capacity}) aşamaz: {over[0]}.'}, status=400)
        if len({n for n in inactive if 1 <= n <= capacity}) >= capacity:
            return Response({'error': 'Tüm sıralar pasif yapılamaz; en az 1 kullanılabilir yer kalmalıdır.'}, status=400)

    try:
        with transaction.atomic():
            if existing:
                existing.name = name
                existing.capacity = capacity
                existing.inactive_seats = inactive
                existing.save(update_fields=['name', 'capacity', 'inactive_seats'])
                row = existing
            else:
                row = DenemeSalon.objects.create(
                    sube_id=ctx['sube_id'],
                    name=name,
                    capacity=capacity,
                    inactive_seats=inactive,
                )
    except IntegrityError:
        return Response({'error': 'Bu adla kayıtlı salon zaten var.'}, status=409)
    usage = _salon_usage_map(ctx['sube_id'])
    return Response(_salon_row(row, usage.get((row.name or '').strip().casefold(), 0)))


@api_view(['PATCH', 'DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def deneme_salon_detail(request, salon_id):
    """Kayıtlı salonun adını ve kapasitesini değiştirir veya listeden siler."""
    ctx, err = mandatory_olcme_context(request)
    if err:
        return err
    from django.db import IntegrityError, transaction
    from ..models.roster import DenemeSalon

    row = DenemeSalon.objects.filter(pk=salon_id, sube_id=ctx['sube_id']).first()
    if row is None:
        return Response({'error': 'Salon bulunamadı.'}, status=404)
    if request.method == 'DELETE':
        row.delete()
        return Response(status=204)

    if 'name' in request.data:
        name = (request.data.get('name') or '').strip()
        if not name:
            return Response({'error': 'Salon adı yazın.'}, status=400)
        if len(name) > 100:
            return Response({'error': 'Salon adı en fazla 100 karakter olabilir.'}, status=400)
    else:
        name = row.name
    capacity, cap_err = _validate_salon_capacity(request.data.get('capacity'), default=row.capacity)
    if cap_err:
        return Response({'error': cap_err}, status=400)
    inactive = _salon_inactive(request.data, row.inactive_seats)
    if request.data.get('strict_inactive'):
        over = [n for n in inactive if n > capacity]
        if over:
            return Response({'error': f'Pasif sıra kapasiteyi ({capacity}) aşamaz: {over[0]}.'}, status=400)
        if len({n for n in inactive if 1 <= n <= capacity}) >= capacity:
            return Response({'error': 'Tüm sıralar pasif yapılamaz; en az 1 kullanılabilir yer kalmalıdır.'}, status=400)
    taken = DenemeSalon.objects.filter(sube_id=ctx['sube_id'], name__iexact=name).exclude(pk=row.pk)
    if taken.exists():
        return Response({'error': 'Bu adla kayıtlı salon var.'}, status=409)
    try:
        with transaction.atomic():
            row.name = name
            row.capacity = capacity
            row.inactive_seats = inactive
            row.save(update_fields=['name', 'capacity', 'inactive_seats'])
    except IntegrityError:
        return Response({'error': 'Bu adla kayıtlı salon var.'}, status=409)
    usage = _salon_usage_map(ctx['sube_id'])
    return Response(_salon_row(row, usage.get((row.name or '').strip().casefold(), 0)))
