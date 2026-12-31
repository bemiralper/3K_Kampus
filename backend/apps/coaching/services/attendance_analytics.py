"""
Devamsızlık Analiz & Takip Merkezi — toplu (N+1'siz) analiz servisi.

Sınıf periyot yoklaması, ders yoklaması ve kütüphane yoklamasını birleştirerek:
- Dönem içi KPI'lar ve önceki eşit dönemle delta karşılaştırması
- Günlük devam/devamsızlık zaman serisi (grafik)
- Kaynak kıyası (Sınıf vs Kütüphane)
- Sınıf / Kütüphane Salonu / Koç kırılımı
- Haftanın günü × Periyot (Sabah/Öğle/Akşam) ısı haritası
- Öğrenci bazlı son 14 günlük şerit, trend, ardışık devamsızlık ve son veli bildirimi durumu
döndürür.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from typing import Any

from django.db.models import Q
from django.utils import timezone

from apps.coaching.services.attendance_followup import (
    DayFlags,
    FollowupScope,
    PERIOD_LABELS,
    _class_map,
    _coach_display_map,
    _library_map,
    _normalize_period,
    classify_severity,
    day_state,
    get_or_create_thresholds,
    serialize_thresholds,
)

WEEKDAY_LABELS = ('Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz')
MONTH_SHORT_TR = (
    '', 'Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz',
    'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara',
)
PERIOD_KEYS = ('morning', 'afternoon', 'evening')

STATUS_DELIVERY_LABELS = {
    'READ': 'Okundu',
    'DELIVERED': 'İletildi · Okunmadı',
    'SENT': 'Gönderildi · Okunmadı',
    'QUEUED': 'Sırada',
    'PENDING': 'Bekliyor',
    'FAILED': 'Başarısız',
}


_TR_ALPHA = {
    ch: idx for idx, ch in enumerate(
        'abcçdefgğhıijklmnoöprsştuüvyz0123456789'
    )
}


def _tr_sort_key(text: str) -> tuple:
    low = (text or '').replace('İ', 'i').replace('I', 'ı').lower()
    return tuple((0, _TR_ALPHA[ch]) if ch in _TR_ALPHA else (1, ord(ch)) for ch in low)


def _short_date_label(d: date) -> str:
    return f'{d.day} {MONTH_SHORT_TR[d.month]}'


def _rate(present_like: int, total: int, excused: int = 0) -> float | None:
    denom = max(0, total - excused)
    if denom <= 0:
        return None
    return round((present_like / denom) * 100, 1)


def _student_name(student) -> str:
    return f'{student.ad} {student.soyad}'.strip()


def _photo_url(student) -> str | None:
    foto = getattr(student, 'profil_foto', None)
    if not foto:
        return None
    try:
        return foto.url
    except ValueError:
        return None


def _last_notification_map(
    student_ids: list[int],
    *,
    kurum_id: int,
    since_date: date,
) -> dict[int, dict[str, Any]]:
    """Seçili pencerede öğrencinin en son devamsızlık/yoklama WhatsApp bildirimi (tek sorgu)."""
    if not student_ids:
        return {}
    try:
        from apps.communication.domain.models import Message, MessageDirection
    except Exception:
        return {}

    id_set = set(student_ids)
    qs = (
        Message.objects.filter(
            direction=MessageDirection.OUTBOUND,
            conversation__kurum_id=kurum_id,
            created_at__date__gte=since_date,
        )
        .filter(
            Q(source_module__in=(
                'devamsizlik', 'yoklama', 'kutuphane_yoklama', 'sinif_yoklama',
                'yoklama_bildirim', 'akademik_yoklama', 'yoklama_gunluk',
            ))
            | Q(source_ref_id__startswith='takvim:')
        )
        .filter(
            Q(conversation__ogrenci_id__in=id_set)
            | Q(conversation__veli__ogrenci_id__in=id_set)
        )
        .select_related('conversation', 'conversation__veli')
        .order_by('-created_at')
    )
    out: dict[int, dict[str, Any]] = {}
    target_count = len(id_set)
    for msg in qs.values(
        'conversation__ogrenci_id',
        'conversation__veli__ogrenci_id',
        'source_ref_id',
        'status',
        'sent_at',
        'delivered_at',
        'read_at',
        'created_at',
    ).iterator(chunk_size=500):
        sid = msg['conversation__ogrenci_id'] or msg['conversation__veli__ogrenci_id']
        if not sid or sid not in id_set or sid in out:
            continue
        raw_status = (msg['status'] or '').upper()
        if msg['read_at']:
            raw_status = 'READ'
        elif msg['delivered_at'] and raw_status not in {'READ', 'FAILED'}:
            raw_status = 'DELIVERED'
        ts = msg['read_at'] or msg['delivered_at'] or msg['sent_at'] or msg['created_at']
        out[sid] = {
            'status': raw_status,
            'status_label': STATUS_DELIVERY_LABELS.get(raw_status, raw_status or 'Gönderildi'),
            'sent_at': timezone.localtime(ts).isoformat() if ts else None,
        }
        if len(out) >= target_count:
            break
    return out


def _empty_counter() -> dict[str, int]:
    return {'present': 0, 'late': 0, 'absent': 0, 'excused': 0, 'not_at_desk': 0, 'total': 0}


def _bump_counter(counter: dict[str, int], code: str) -> None:
    counter['total'] += 1
    if code == 'PRESENT':
        counter['present'] += 1
    elif code == 'LATE':
        counter['late'] += 1
    elif code == 'ABSENT':
        counter['absent'] += 1
    elif code == 'EXCUSED':
        counter['excused'] += 1
    elif code == 'NOT_AT_DESK':
        counter['not_at_desk'] += 1


def _finalize_counter(counter: dict[str, int]) -> dict[str, Any]:
    present_like = counter['present'] + counter['late'] + counter['not_at_desk']
    return {
        **counter,
        'rate': _rate(present_like, counter['total'], counter['excused']),
    }


def _load_raw_records(
    student_ids: list[int],
    *,
    scope: FollowupScope,
    start: date,
    end: date,
) -> list[tuple[int, date, str, str, str, str, Any, Any, str]]:
    """
    Tüm yoklama kayıtlarını tek geçişte (3 toplu sorgu) döndürür:
    (student_id, day, source['class'|'library'], status_code, period, place_id, entry_time, exit_time, place_name)
    """
    if not student_ids:
        return []

    from apps.academic.domain.class_period_attendance import ClassPeriodAttendanceRecord
    from apps.academic.domain.lesson_attendance import LessonAttendanceRecord
    from apps.kutuphane.domain.models import AttendanceRecord

    rows: list[tuple[int, date, str, str, str, str, Any, Any, str]] = []

    period_qs = ClassPeriodAttendanceRecord.objects.filter(
        student_id__in=student_ids,
        session__is_active=True,
        session__session_date__gte=start,
        session__session_date__lte=end,
    )
    if scope.term_id:
        period_qs = period_qs.filter(session__term_id=scope.term_id)
    elif scope.year_id:
        period_qs = period_qs.filter(session__egitim_yili_id=scope.year_id)
    for sid, day, status, period, sinif_id, late_time, exit_time, sinif_ad in period_qs.values_list(
        'student_id', 'session__session_date', 'status', 'session__period',
        'session__sinif_id', 'late_time', 'exit_time', 'session__sinif__ad',
    ):
        rows.append((
            sid, day, 'class', (status or '').upper(),
            _normalize_period(period), str(sinif_id or ''), late_time, exit_time, sinif_ad or '',
        ))

    from apps.academic.domain.lesson_session import SessionStatus

    lesson_qs = LessonAttendanceRecord.objects.filter(
        student_id__in=student_ids,
        session__is_active=True,
        session__session_date__gte=start,
        session__session_date__lte=end,
    ).exclude(session__status=SessionStatus.CANCELLED)
    if scope.term_id:
        lesson_qs = lesson_qs.filter(session__term_id=scope.term_id)
    elif scope.year_id:
        lesson_qs = lesson_qs.filter(session__egitim_yili_id=scope.year_id)
    for sid, day, status, sinif_id, late_time, sinif_ad in lesson_qs.values_list(
        'student_id', 'session__session_date', 'status',
        'session__sinif_id', 'late_time', 'session__sinif__ad',
    ):
        rows.append((
            sid, day, 'class', (status or '').upper(),
            '', str(sinif_id or ''), late_time, None, sinif_ad or '',
        ))

    lib_qs = AttendanceRecord.objects.filter(
        ogrenci_id__in=student_ids,
        attendance_session__tarih__gte=start,
        attendance_session__tarih__lte=end,
        attendance_session__library__is_deleted=False,
        attendance_session__library__aktif_mi=True,
        attendance_session__library__kurum_id=scope.kurum_id,
    )
    if scope.sube_id:
        lib_qs = lib_qs.filter(attendance_session__library__sube_id=scope.sube_id)
    for sid, day, status, period, lib_id, giris, cikis, salon_ad in lib_qs.values_list(
        'ogrenci_id', 'attendance_session__tarih', 'durum',
        'attendance_session__periyot_kodu', 'attendance_session__library_id',
        'giris_saati', 'cikis_saati', 'attendance_session__library__ad',
    ):
        rows.append((
            sid, day, 'library', (status or '').upper(),
            _normalize_period(period), str(lib_id or ''), giris, cikis, salon_ad or '',
        ))

    return rows


def build_attendance_analytics(
    students: list[Any],
    *,
    scope: FollowupScope,
    source: str = 'all',
    class_id: int | None = None,
    library_id: str | None = None,
    coach_id: int | None = None,
) -> dict[str, Any]:
    """Devamsızlık Analiz & Takip Merkezi için tek seferlik analiz paketi."""
    src_filter = source if source in {'class', 'library'} else 'all'
    start = scope.start
    end = scope.end
    if end < start:
        start, end = end, start
    span_days = max(1, (end - start).days + 1)
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=span_days - 1)

    setting = get_or_create_thresholds(scope.kurum_id)
    all_ids = [s.id for s in students]
    class_map = _class_map(all_ids, scope)
    library_map = _library_map(all_ids, scope)
    coach_map = _coach_display_map(all_ids)

    # Filtre seçenekleri tüm yetkili listeden üretilir (filtre uygulanınca kaybolmaz).
    classes_opt: dict[int, str] = {}
    libraries_opt: dict[str, str] = {}
    coaches_opt: dict[int, str] = {}
    for s in students:
        kl = class_map.get(s.id)
        if kl and kl.get('id') and kl.get('name'):
            classes_opt[int(kl['id'])] = kl['name']
        lb = library_map.get(s.id)
        if lb and lb.get('id') and lb.get('name'):
            libraries_opt[str(lb['id'])] = lb['name']
        co = coach_map.get(s.id)
        if co and co.get('id') and co.get('name'):
            coaches_opt[int(co['id'])] = co['name']

    filter_options = {
        'classes': [{'id': k, 'name': v} for k, v in sorted(classes_opt.items(), key=lambda x: _tr_sort_key(x[1]))],
        'libraries': [{'id': k, 'name': v} for k, v in sorted(libraries_opt.items(), key=lambda x: _tr_sort_key(x[1]))],
        'coaches': [{'id': k, 'name': v} for k, v in sorted(coaches_opt.items(), key=lambda x: _tr_sort_key(x[1]))],
    }

    # Öğrenci bazlı sınıf / kütüphane / koç süzgeci
    filtered_students = []
    for s in students:
        if class_id and (class_map.get(s.id) or {}).get('id') != class_id:
            continue
        if library_id and (library_map.get(s.id) or {}).get('id') != library_id:
            continue
        if coach_id and (coach_map.get(s.id) or {}).get('id') != coach_id:
            continue
        filtered_students.append(s)

    student_ids = [s.id for s in filtered_students]
    raw_all = _load_raw_records(student_ids, scope=scope, start=prev_start, end=end)
    notif_map = _last_notification_map(
        student_ids,
        kurum_id=scope.kurum_id,
        since_date=start - timedelta(days=7),
    )

    # Mevcut ve önceki dönem verilerini ayır
    status_totals = _empty_counter()
    prev_status_totals = _empty_counter()
    source_compare = {'class': _empty_counter(), 'library': _empty_counter()}
    daily_map: dict[date, dict[str, int]] = {}
    heatmap_map: dict[tuple[int, str], dict[str, int]] = {
        (wd, pk): _empty_counter() for wd in range(7) for pk in PERIOD_KEYS
    }

    day_flags_by_student: dict[int, dict[date, DayFlags]] = defaultdict(lambda: defaultdict(DayFlags))
    prev_day_flags_by_student: dict[int, dict[date, DayFlags]] = defaultdict(lambda: defaultdict(DayFlags))
    per_student_source: dict[int, dict[str, dict[str, int]]] = defaultdict(
        lambda: {'class': _empty_counter(), 'library': _empty_counter()}
    )
    per_student_not_at_desk: dict[int, int] = defaultdict(int)
    per_student_class_rec: dict[int, dict[str, int]] = defaultdict(_empty_counter)
    per_student_lib_rec: dict[int, dict[str, int]] = defaultdict(_empty_counter)
    per_student_day_src: dict[int, dict[date, set[str]]] = defaultdict(lambda: defaultdict(set))

    # Sınıf/Salon kırılımları gerçek kayıt bazında
    class_rec_counters: dict[str, dict[str, int]] = defaultdict(_empty_counter)
    lib_rec_counters: dict[str, dict[str, int]] = defaultdict(_empty_counter)
    coach_rec_counters: dict[str, dict[str, int]] = defaultdict(_empty_counter)

    for sid, day, rec_src, code, period, _place_id, entry_time, exit_time, place_name in raw_all:
        in_current = start <= day <= end
        in_prev = prev_start <= day <= prev_end

        if in_current:
            # Kaynak kıyası her zaman ikisini de gösterir (aktif sınıf/salon/koç filtresi altında).
            _bump_counter(source_compare[rec_src], code)
            _bump_counter(per_student_source[sid][rec_src], code)
            if rec_src == 'class':
                _bump_counter(per_student_class_rec[sid], code)
                if code in {'PRESENT', 'LATE', 'NOT_AT_DESK'}:
                    per_student_day_src[sid][day].add('class_present')
            else:
                _bump_counter(per_student_lib_rec[sid], code)
                if code == 'ABSENT':
                    per_student_day_src[sid][day].add('lib_absent')

        if src_filter != 'all' and rec_src != src_filter:
            continue

        if in_current:
            _bump_counter(status_totals, code)
            dm = daily_map.setdefault(day, _empty_counter())
            _bump_counter(dm, code)
            if period in PERIOD_KEYS:
                _bump_counter(heatmap_map[(day.weekday(), period)], code)
            if code == 'NOT_AT_DESK':
                per_student_not_at_desk[sid] += 1

            if rec_src == 'class':
                kl_id = (class_map.get(sid) or {}).get('id')
                kl_name = place_name or (class_map.get(sid) or {}).get('name') or 'Sınıf yok'
                kl_key = f'id:{_place_id or kl_id}' if (_place_id or kl_id) else f'name:{kl_name}'
                _bump_counter(class_rec_counters[kl_key], code)
            else:
                lb_id = (library_map.get(sid) or {}).get('id')
                lb_name = place_name or (library_map.get(sid) or {}).get('name')
                if _place_id or lb_id or lb_name:
                    lb_key = f'id:{_place_id or lb_id}' if (_place_id or lb_id) else f'name:{lb_name}'
                    _bump_counter(lib_rec_counters[lb_key], code)
            co_id = (coach_map.get(sid) or {}).get('id')
            co_name = (coach_map.get(sid) or {}).get('name') or 'Koç yok'
            co_key = f'id:{co_id}' if co_id else f'name:{co_name}'
            _bump_counter(coach_rec_counters[co_key], code)

            day_flags_by_student[sid][day].apply(
                code,
                exit_time=exit_time,
                source=rec_src,
                period=period,
                entry_time=entry_time,
                place=place_name,
            )
        elif in_prev:
            _bump_counter(prev_status_totals, code)
            prev_day_flags_by_student[sid][day].apply(
                code,
                exit_time=exit_time,
                source=rec_src,
                period=period,
                entry_time=entry_time,
                place=place_name,
            )

    # Günlük seri (kayıt olan günleri + boşlukları doldurmadan değil: 45 günden kısaysa tüm günler veya kayıt olan günler)
    daily_series = []
    if daily_map:
        for d in sorted(daily_map):
            c = _finalize_counter(daily_map[d])
            daily_series.append({
                'date': d.isoformat(),
                'label': _short_date_label(d),
                'weekday': WEEKDAY_LABELS[d.weekday()],
                **c,
            })

    # Isı haritası (7 × 3)
    heatmap = []
    for wd in range(7):
        for pk in PERIOD_KEYS:
            c = heatmap_map[(wd, pk)]
            eff_total = max(0, c['total'] - c['excused'])
            absent_rate = round((c['absent'] / eff_total) * 100, 1) if eff_total > 0 else 0.0
            heatmap.append({
                'weekday': wd,
                'weekday_label': WEEKDAY_LABELS[wd],
                'period': pk,
                'period_label': PERIOD_LABELS[pk],
                'total': c['total'],
                'absent': c['absent'],
                'late': c['late'],
                'excused': c['excused'],
                'not_at_desk': c['not_at_desk'],
                'absent_rate': absent_rate,
            })

    # Öğrenci bazlı özetler ve kırılımlar
    recent_start = end - timedelta(days=6)
    prev7_start = end - timedelta(days=13)
    prev7_end = end - timedelta(days=7)
    strip_days = [end - timedelta(days=offset) for offset in range(13, -1, -1)]

    by_class_meta: dict[str, dict[str, Any]] = {}
    by_lib_meta: dict[str, dict[str, Any]] = {}
    by_coach_meta: dict[str, dict[str, Any]] = {}

    alarm_count = 0
    attention_count = 0
    consecutive_alarm_count = 0
    total_absent_days = 0
    total_late_days = 0
    total_exit_days = 0
    total_excused_days = 0
    tracked_students = 0
    followup_pending_count = 0

    prev_absent_days = 0
    for sid in student_ids:
        for fl in prev_day_flags_by_student.get(sid, {}).values():
            if fl.is_absent_day:
                prev_absent_days += 1

    student_rows: list[dict[str, Any]] = []
    for s in filtered_students:
        sid = s.id
        days_map = day_flags_by_student.get(sid, {})
        school_dates = sorted(d for d, fl in days_map.items() if fl.is_school_day)
        if school_dates:
            tracked_students += 1

        absent_days = sum(1 for fl in days_map.values() if fl.is_absent_day)
        late_days = sum(1 for fl in days_map.values() if fl.is_late_day)
        exit_days = sum(1 for fl in days_map.values() if fl.is_exit_day)
        excused_days = sum(1 for fl in days_map.values() if fl.excused and not fl.present and not fl.absent)
        partial_days = sum(1 for fl in days_map.values() if fl.is_partial_day)

        consecutive = 0
        for d in reversed(school_dates):
            if days_map[d].is_absent_day:
                consecutive += 1
            else:
                break

        last_absent = next((d for d in reversed(school_dates) if days_map[d].is_absent_day), None)
        last_late_time = ''
        for d in reversed(school_dates):
            times = days_map[d].late_times
            if times:
                last_late_time = times[0]
                break

        recent_7d = sum(1 for d, fl in days_map.items() if recent_start <= d <= end and fl.is_absent_day)
        prev_7d = sum(1 for d, fl in days_map.items() if prev7_start <= d <= prev7_end and fl.is_absent_day)
        trend_delta = recent_7d - prev_7d

        severity, reasons, threshold_label = classify_severity(
            absent_days=absent_days,
            late_days=late_days,
            consecutive_absent=consecutive,
            setting=setting,
        )
        if severity == 'alarm':
            alarm_count += 1
        elif severity == 'attention':
            attention_count += 1
        if setting.consecutive_absent_alarm and consecutive >= setting.consecutive_absent_alarm:
            consecutive_alarm_count += 1

        total_absent_days += absent_days
        total_late_days += late_days
        total_exit_days += exit_days
        total_excused_days += excused_days

        notif = notif_map.get(sid)
        needs_followup = severity in {'alarm', 'attention'} and not notif
        if needs_followup:
            followup_pending_count += 1

        cls_c = per_student_class_rec[sid]
        lib_c = per_student_lib_rec[sid]
        class_only_gap_days = sum(
            1 for tags in per_student_day_src.get(sid, {}).values()
            if 'class_present' in tags and 'lib_absent' in tags
        )
        cls_rate = _rate(cls_c['present'] + cls_c['late'] + cls_c['not_at_desk'], cls_c['total'], cls_c['excused'])
        lib_rate = _rate(lib_c['present'] + lib_c['late'] + lib_c['not_at_desk'], lib_c['total'], lib_c['excused'])
        own_c = per_student_source[sid][src_filter] if src_filter != 'all' else {
            k: cls_c[k] + lib_c[k] for k in ('present', 'late', 'absent', 'excused', 'not_at_desk', 'total')
        }
        s_rate = _rate(own_c['present'] + own_c['late'] + own_c['not_at_desk'], own_c['total'], own_c['excused'])

        absent_sources = sorted({
            ('Kütüphane' if m.get('source') == 'library' else 'Sınıf')
            for fl in days_map.values() if fl.is_absent_day
            for m in fl.marks if m.get('status') == 'absent'
        })

        last_14 = [
            {
                'date': d.isoformat(),
                'label': _short_date_label(d),
                'state': day_state(days_map[d]) if d in days_map else 'none',
            }
            for d in strip_days
        ]

        kl = class_map.get(sid) or {}
        lb = library_map.get(sid) or {}
        co = coach_map.get(sid) or {}

        for bucket, meta_id, meta_name in (
            (by_class_meta, kl.get('id'), kl.get('name') or 'Sınıf yok'),
            (by_coach_meta, co.get('id'), co.get('name') or 'Koç yok'),
        ):
            meta_key = f'id:{meta_id}' if meta_id else f'name:{meta_name}'
            item = bucket.setdefault(meta_key, {
                'id': meta_id, 'name': meta_name, 'students': 0,
                'absent_days': 0, 'late_days': 0, 'alarm': 0, 'attention': 0,
            })
            item['students'] += 1
            item['absent_days'] += absent_days
            item['late_days'] += late_days
            if severity == 'alarm':
                item['alarm'] += 1
            elif severity == 'attention':
                item['attention'] += 1
        if lb.get('name'):
            lb_key = f"id:{lb.get('id')}" if lb.get('id') else f"name:{lb['name']}"
            item = by_lib_meta.setdefault(lb_key, {
                'id': lb.get('id'), 'name': lb['name'], 'students': 0,
                'absent_days': 0, 'late_days': 0, 'alarm': 0, 'attention': 0,
            })
            item['students'] += 1
            item['absent_days'] += absent_days
            item['late_days'] += late_days
            if severity == 'alarm':
                item['alarm'] += 1
            elif severity == 'attention':
                item['attention'] += 1

        student_rows.append({
            'student_id': sid,
            'student_name': _student_name(s),
            'photo_url': _photo_url(s),
            'sinif_id': kl.get('id'),
            'sinif_name': kl.get('name') or '',
            'library_id': lb.get('id') or '',
            'library_name': lb.get('name') or '',
            'library_seat': lb.get('seat') or '',
            'coach_id': co.get('id'),
            'coach_name': co.get('name') or '',
            'school_days': len(school_dates),
            'absent_days': absent_days,
            'late_days': late_days,
            'exit_days': exit_days,
            'excused_days': excused_days,
            'partial_days': partial_days,
            'not_at_desk_count': per_student_not_at_desk[sid],
            'consecutive_absent': consecutive,
            'recent_7d_absent': recent_7d,
            'prev_7d_absent': prev_7d,
            'trend_delta': trend_delta,
            'attendance_rate': s_rate,
            'class_rate': cls_rate,
            'library_rate': lib_rate,
            'class_only_gap_days': class_only_gap_days,
            'severity': severity,
            'reasons': reasons,
            'threshold_label': threshold_label,
            'last_absent_date': last_absent.isoformat() if last_absent else '',
            'last_late_time': last_late_time,
            'absent_sources': absent_sources,
            'last_14_days': last_14,
            'last_notification': notif,
            'needs_followup': needs_followup,
        })

    sev_rank = {'alarm': 0, 'attention': 1, 'none': 2}
    student_rows.sort(
        key=lambda r: (
            sev_rank.get(r['severity'], 9),
            -r['consecutive_absent'],
            -r['absent_days'],
            -r['late_days'],
            _tr_sort_key(r['student_name']),
        )
    )

    def _build_breakdown(meta_map: dict[str, dict[str, Any]], rec_map: dict[str, dict[str, int]]):
        out = []
        for meta_key, meta in meta_map.items():
            rec = _finalize_counter(rec_map.get(meta_key) or _empty_counter())
            out.append({
                **meta,
                'total_records': rec['total'],
                'present_records': rec['present'] + rec['late'] + rec['not_at_desk'],
                'absent_records': rec['absent'],
                'late_records': rec['late'],
                'rate': rec['rate'],
            })
        out.sort(key=lambda x: (
            (100.0 if x['rate'] is None else x['rate']),
            -x['absent_days'],
            _tr_sort_key(x['name']),
        ))
        return out

    cur_final = _finalize_counter(status_totals)
    prev_final = _finalize_counter(prev_status_totals)
    cur_rate = cur_final['rate']
    prev_rate = prev_final['rate']
    rate_delta = round(cur_rate - prev_rate, 1) if (cur_rate is not None and prev_rate is not None) else None

    return {
        'start_date': start.isoformat(),
        'end_date': end.isoformat(),
        'prev_start_date': prev_start.isoformat(),
        'prev_end_date': prev_end.isoformat(),
        'span_days': span_days,
        'source': src_filter,
        'thresholds': serialize_thresholds(setting),
        'filter_options': filter_options,
        'kpis': {
            'total_students': len(filtered_students),
            'tracked_students': tracked_students,
            'attendance_rate': cur_rate,
            'prev_attendance_rate': prev_rate,
            'attendance_rate_delta': rate_delta,
            'total_absent_days': total_absent_days,
            'prev_absent_days': prev_absent_days,
            'absent_days_delta': total_absent_days - prev_absent_days,
            'alarm_count': alarm_count,
            'attention_count': attention_count,
            'consecutive_alarm_count': consecutive_alarm_count,
            'late_days': total_late_days,
            'exit_days': total_exit_days,
            'excused_days': total_excused_days,
            'not_at_desk_count': status_totals['not_at_desk'],
            'followup_pending_count': followup_pending_count,
        },
        'status_totals': cur_final,
        'source_compare': {
            'class': _finalize_counter(source_compare['class']),
            'library': _finalize_counter(source_compare['library']),
        },
        'daily_series': daily_series,
        'breakdown': {
            'by_class': _build_breakdown(by_class_meta, class_rec_counters),
            'by_library': _build_breakdown(by_lib_meta, lib_rec_counters),
            'by_coach': _build_breakdown(by_coach_meta, coach_rec_counters),
        },
        'heatmap': heatmap,
        'students': student_rows,
    }
