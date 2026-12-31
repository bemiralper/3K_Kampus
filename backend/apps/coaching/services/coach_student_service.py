"""
Koç portalı — öğrenci listesi ve profil BFF veri katmanı.
"""
from datetime import date, timedelta

from django.db.models import Count, Max, Prefetch, Q
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone as dj_tz

from apps.coaching.assignment_manual.models import ManualAssignment
from apps.coaching.intelligence.services.risk_engine import RiskEngine
from apps.coaching.models import CoachStudentAssignment, GorusmeKaydi
from apps.coaching.services.coach_access import (
    get_coach_profile,
    is_resource_admin,
    scoped_student_ids,
)
from apps.coaching.study_program.models import WeeklyProgram
from apps.ogrenci.domain.models import Ogrenci, OgrenciAdres, OgrenciKayit, OgrenciVeli
from apps.student_resources.models import StudentResourceAssignment
from shared.context import get_secili_egitim_yili_id, get_secili_kurum_id

# Takip hatırlatması (ödev):
# - son ödev verilmesinden bu yana > N gün (yani N gündür ödev almamış)
# - VE açık ödevde kontrol günü > M gün geçmiş
HOMEWORK_FOLLOWUP_HELD_DAYS = 7
HOMEWORK_FOLLOWUP_CONTROL_OVERDUE_DAYS = 2
_UNSET = object()


def _kayit_turu_label(code) -> str:
    from apps.ogrenci.services.kayit_turu import registration_type_label
    return registration_type_label(code) or 'Asil'


def get_coach_student_queryset(user, request, sube_id=None):
    """Koç veya admin kapsamındaki öğrenci queryset'i."""
    from apps.coaching.services.coach_student_visibility import (
        release_hidden_coach_assignments,
        visible_coach_student_queryset,
    )

    allowed = scoped_student_ids(user)
    qs = visible_coach_student_queryset()

    if allowed is None:
        kurum_id = get_secili_kurum_id(request)
        if kurum_id:
            qs = qs.filter(kurum_id=kurum_id)
            open_ids = CoachStudentAssignment.objects.filter(
                end_date__isnull=True,
                student__kurum_id=kurum_id,
            ).values_list('student_id', flat=True)
            release_hidden_coach_assignments(open_ids)
    elif not allowed:
        return Ogrenci.objects.none()
    else:
        qs = qs.filter(id__in=allowed)

    if sube_id:
        qs = qs.filter(sube_id=sube_id)

    return qs.order_by('ad', 'soyad')


def _active_kayit_map(student_ids, request):
    """Öğrenci başına aktif kayıt (sınıf, okul no)."""
    egitim_yili_id = get_secili_egitim_yili_id(request)
    qs = OgrenciKayit.objects.filter(
        ogrenci_id__in=student_ids,
        aktif_mi=True,
    ).select_related('sinif')
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    kayit_map = {}
    for kayit in qs.order_by('-egitim_yili_id', '-id'):
        if kayit.ogrenci_id not in kayit_map:
            kayit_map[kayit.ogrenci_id] = kayit
    return kayit_map


def _last_meeting_map(student_ids):
    rows = (
        GorusmeKaydi.objects.filter(
            ogrenci_id__in=student_ids,
            durum='tamamlandi',
        )
        .values('ogrenci_id')
        .annotate(last_date=Max('gorusme_tarihi'))
    )
    return {r['ogrenci_id']: r['last_date'] for r in rows}


def _overdue_homework_map(student_ids):
    manual = (
        ManualAssignment.objects.filter(
            student_id__in=student_ids,
            status=ManualAssignment.Status.OVERDUE,
            is_active=True,
        )
        .values('student_id')
        .annotate(cnt=Count('id'))
    )
    resource = (
        StudentResourceAssignment.objects.filter(
            student_id__in=student_ids,
            status=StudentResourceAssignment.Status.OVERDUE,
            is_active=True,
        )
        .values('student_id')
        .annotate(cnt=Count('id'))
    )
    result = {}
    for row in manual:
        result[row['student_id']] = result.get(row['student_id'], 0) + row['cnt']
    for row in resource:
        result[row['student_id']] = result.get(row['student_id'], 0) + row['cnt']
    return result


def _risk_map(student_ids):
    """Best-effort risk skorları (intelligence RiskEngine)."""
    assignments = (
        CoachStudentAssignment.objects.filter(
            student_id__in=student_ids,
            end_date__isnull=True,
        )
        .select_related('student', 'coach', 'coach__teacher')
        .order_by('student_id', '-is_primary', '-start_date')
    )
    assignment_by_student = {}
    for assignment in assignments:
        if assignment.student_id not in assignment_by_student:
            assignment_by_student[assignment.student_id] = assignment

    engine = RiskEngine()
    results = engine.analyze_assignments_batch(list(assignment_by_student.values()))
    result = {}
    for risk in results:
        result[risk.student_id] = {
            'risk_score': risk.risk_score,
            'risk_label': risk.risk_level.value,
        }
    return result


def _needs_meeting_map(student_ids, last_meeting=None):
    """
    Takip hatırlatması (ödev bazlı).

    - Son ödev verilmesinden bu yana 7 günden fazla geçmiş (7+ gündür ödev almamış), VE
    - Açık ödevde kontrol günü (due_date) 2 günden fazla geçmiş.

    `last_meeting` geriye uyumluluk için kabul edilir, kullanılmaz.
    """
    if not student_ids:
        return {}

    today = dj_tz.localdate()
    tz = dj_tz.get_current_timezone()
    # (today - d).days > N  ⟺  d <= today - (N + 1)
    no_homework_cutoff = today - timedelta(days=HOMEWORK_FOLLOWUP_HELD_DAYS + 1)
    control_cutoff = today - timedelta(days=HOMEWORK_FOLLOWUP_CONTROL_OVERDUE_DAYS + 1)

    open_statuses = (
        ManualAssignment.Status.ASSIGNED,
        ManualAssignment.Status.IN_PROGRESS,
        ManualAssignment.Status.OVERDUE,
    )
    given_statuses = open_statuses + (
        ManualAssignment.Status.COMPLETED,
    )

    # Son verilme tarihi (assigned_date / created_at) — DRAFT/CANCELLED sayılmaz
    last_given_rows = (
        ManualAssignment.objects.filter(
            student_id__in=student_ids,
            is_active=True,
            status__in=given_statuses,
        )
        .annotate(held_day=TruncDate(Coalesce('assigned_date', 'created_at'), tzinfo=tz))
        .values('student_id')
        .annotate(last_held=Max('held_day'))
    )
    last_given = {r['student_id']: r['last_held'] for r in last_given_rows}

    # Kontrolü 2g+ geçmiş açık ödevi olanlar
    stale_control = set(
        ManualAssignment.objects.filter(
            student_id__in=student_ids,
            is_active=True,
            status__in=open_statuses,
            due_date__isnull=False,
        )
        .annotate(due_day=TruncDate('due_date', tzinfo=tz))
        .filter(due_day__lte=control_cutoff)
        .values_list('student_id', flat=True)
        .distinct()
    )

    result = {}
    for sid in student_ids:
        last_held = last_given.get(sid)
        # Hiç ödev verilmemiş veya son verilmeden bu yana > 7 gün
        no_recent_homework = last_held is None or last_held <= no_homework_cutoff
        result[sid] = no_recent_homework and sid in stale_control
    return result


def _meeting_today_map(student_ids):
    """Bugün planlanmış görüşmesi olan öğrenciler."""
    today = date.today()
    rows = (
        GorusmeKaydi.objects.filter(
            ogrenci_id__in=student_ids,
            gorusme_tarihi=today,
            durum='planlandi',
        )
        .values('ogrenci_id')
        .annotate(cnt=Count('id'))
    )
    return {r['ogrenci_id']: r['cnt'] for r in rows}


def _veli_contact_map(student_ids):
    """Öğrenci başına varsayılan veli adı, telefonu ve id (tek toplu sorgu)."""
    from apps.ogrenci.application.veli_contact import default_veli_contacts_map

    return default_veli_contacts_map(student_ids)


def _profil_foto_map(student_ids):
    result = {}
    for ogrenci in Ogrenci.objects.filter(id__in=student_ids).only('id', 'profil_foto'):
        if ogrenci.profil_foto:
            result[ogrenci.id] = ogrenci.profil_foto.url
    return result


def _kutuphane_map(student_ids):
    """Öğrencilerin aktif kütüphane masa atamaları (tek sorgu)."""
    if not student_ids:
        return {}
    try:
        from apps.kutuphane.domain.models import AssignmentStatus, SeatAssignment

        qs = (
            SeatAssignment.objects.filter(
                ogrenci_id__in=student_ids,
                durum=AssignmentStatus.ACTIVE,
            )
            .select_related('library', 'seat')
            .order_by('created_at')
        )
        result = {}
        for sa in qs:
            lib_name = (sa.library.ad or '').strip() if sa.library_id and sa.library else ''
            masa_no = (sa.seat.masa_no or '').strip() if sa.seat_id and sa.seat else ''
            if lib_name and masa_no:
                result[sa.ogrenci_id] = f"{lib_name} · Masa {masa_no}"
            elif lib_name:
                result[sa.ogrenci_id] = lib_name
            elif masa_no:
                result[sa.ogrenci_id] = f"Kütüphane · Masa {masa_no}"
        return result
    except Exception:
        return {}


def build_coach_student_list(user, request, sube_id=None):
    """GET /api/coaching/students/ yanıt gövdesi."""
    students = list(
        get_coach_student_queryset(user, request, sube_id=sube_id).values(
            'id', 'ad', 'soyad', 'telefon', 'whatsapp_uygun', 'dogum_tarihi',
        )
    )
    if not students:
        return []

    student_ids = [s['id'] for s in students]
    kayit_map = _active_kayit_map(student_ids, request)
    kutuphane_map = _kutuphane_map(student_ids)
    last_meeting = _last_meeting_map(student_ids)
    overdue = _overdue_homework_map(student_ids)
    risks = _risk_map(student_ids)
    veli_contacts = _veli_contact_map(student_ids)
    photos = _profil_foto_map(student_ids)
    meetings_today = _meeting_today_map(student_ids)
    needs_meeting = _needs_meeting_map(student_ids, last_meeting)

    rows = []
    for s in students:
        sid = s['id']
        kayit = kayit_map.get(sid)
        risk = risks.get(sid, {})
        last_date = last_meeting.get(sid)
        rows.append({
            'id': sid,
            'ad': s['ad'],
            'soyad': s['soyad'],
            'sinif': kayit.sinif.ad if kayit and kayit.sinif else None,
            'kutuphane': kutuphane_map.get(sid),
            'okul_no': kayit.okul_no if kayit else '',
            'risk_label': risk.get('risk_label'),
            'risk_score': risk.get('risk_score'),
            'last_meeting_date': last_date.isoformat() if last_date else None,
            'overdue_homework_count': overdue.get(sid, 0),
            'telefon': s.get('telefon') or '',
            'whatsapp_uygun': s.get('whatsapp_uygun', True),
            'dogum_tarihi': s['dogum_tarihi'].isoformat() if s.get('dogum_tarihi') else None,
            'veli_telefon': (veli_contacts.get(sid) or {}).get('telefon'),
            'veli_id': (veli_contacts.get(sid) or {}).get('id'),
            'veli_ad': (veli_contacts.get(sid) or {}).get('ad') or None,
            'profil_foto': photos.get(sid),
            'meeting_today_count': meetings_today.get(sid, 0),
            'needs_meeting': needs_meeting.get(sid, False),
        })
    return rows


def _resolve_hedef(student_id, *, current_program=_UNSET, manual_note_override=_UNSET):
    """COACH_PORTAL_DECISIONS: manuel ödev coach_notes → haftalık program coach_note."""
    if manual_note_override is not _UNSET:
        if manual_note_override and manual_note_override.strip():
            return {'source': 'manual_assignment', 'text': manual_note_override.strip()}
    else:
        active_statuses = [
            ManualAssignment.Status.ASSIGNED,
            ManualAssignment.Status.IN_PROGRESS,
            ManualAssignment.Status.OVERDUE,
        ]
        manual = (
            ManualAssignment.objects.filter(
                student_id=student_id,
                is_active=True,
                status__in=active_statuses,
            )
            .exclude(coach_notes='')
            .order_by('-updated_at')
            .values('coach_notes')
            .first()
        )
        if manual and manual['coach_notes'].strip():
            return {'source': 'manual_assignment', 'text': manual['coach_notes'].strip()}

    if current_program is None:
        return {'source': 'none', 'text': None}
    if current_program is not _UNSET and (current_program.get('coach_note') or '').strip():
        return {
            'source': 'weekly_program',
            'text': current_program['coach_note'].strip(),
            'week_start': current_program['week_start'].isoformat(),
            'week_end': current_program['week_end'].isoformat(),
            'completion_percent': current_program['completion_percent'],
        }

    today = date.today()
    program = (
        WeeklyProgram.objects.filter(
            student_id=student_id,
            is_template=False,
            week_start__lte=today,
            week_end__gte=today,
        )
        .exclude(coach_note='')
        .order_by('-week_start')
        .values('coach_note', 'week_start', 'week_end', 'completion_percent')
        .first()
    )
    if program and program['coach_note'].strip():
        return {
            'source': 'weekly_program',
            'text': program['coach_note'].strip(),
            'week_start': program['week_start'].isoformat(),
            'week_end': program['week_end'].isoformat(),
            'completion_percent': program['completion_percent'],
        }
    return {'source': 'none', 'text': None}


def _format_date(value, format_str='%d.%m.%Y'):
    return value.strftime(format_str) if value else ''


def _format_time(value):
    return value.strftime('%H:%M') if value else None


def _student_alan(kayit, student_id, *, paketler_rows=None):
    from apps.egitim_tanimlari.models import Alan
    from apps.egitim_paketleri.models import GrupDersi
    from apps.ogrenci_kayit.application.enrollment_context import resolve_kayit_alan_id

    if paketler_rows is not None:
        alan_id = None
        if kayit is not None:
            if getattr(kayit, 'alan_id', None):
                alan_id = kayit.alan_id
            elif kayit.sinif and getattr(kayit.sinif, 'alan_id', None):
                alan_id = kayit.sinif.alan_id
        if not alan_id:
            grup_ids = [r.paket_id for r in paketler_rows if r.paket_turu == 'grup_dersi']
            if grup_ids:
                row = (
                    GrupDersi.objects.filter(id__in=grup_ids, alan_id__isnull=False)
                    .select_related('alan')
                    .first()
                )
                if row and row.alan:
                    return {'id': row.alan.id, 'ad': row.alan.ad, 'kod': row.alan.kod}
            return None
        alan = Alan.objects.filter(id=alan_id).only('id', 'ad', 'kod').first()
        if not alan:
            return None
        return {'id': alan.id, 'ad': alan.ad, 'kod': alan.kod}

    alan_id = resolve_kayit_alan_id(
        kayit,
        student_id,
        kayit.egitim_yili_id if kayit else None,
    )
    if not alan_id:
        return None
    alan = Alan.objects.filter(id=alan_id).only('id', 'ad', 'kod').first()
    if not alan:
        return None
    return {'id': alan.id, 'ad': alan.ad, 'kod': alan.kod}


def _offer_label(ad, turu_display=''):
    name = (ad or '').strip()
    if ' — ' in name:
        left, right = name.split(' — ', 1)
        if left.strip().casefold() == right.strip().casefold():
            name = left.strip()
    return name or (turu_display or '').strip()


def _student_packages(student, kayit, *, paketler_rows=None):
    from apps.ogrenci.domain.models import OgrenciEgitimPaketi, OgrenciEkHizmet

    year_id = kayit.egitim_yili_id if kayit else None
    raw_paketler = (
        paketler_rows
        if paketler_rows is not None
        else OgrenciEgitimPaketi.objects.filter(ogrenci=student, aktif_mi=True).order_by('paket_adi')
    )
    paketler = [
        {
            'id': row.id,
            'ad': _offer_label(row.paket_adi, row.get_paket_turu_display()),
            'turu': row.paket_turu,
            'turu_display': row.get_paket_turu_display(),
            'dahil_mi': row.dahil_mi,
        }
        for row in raw_paketler
    ]
    eh_qs = OgrenciEkHizmet.objects.filter(
        ogrenci=student, aktif_mi=True,
    ).select_related('ek_hizmet')
    if year_id:
        eh_qs = eh_qs.filter(Q(egitim_yili_id=year_id) | Q(egitim_yili_id__isnull=True))
    hizmetler = [
        {
            'id': row.id,
            'ad': _offer_label(
                row.ek_hizmet.ad if row.ek_hizmet else '',
                row.ek_hizmet.get_hizmet_turu_display() if row.ek_hizmet else '',
            ),
            'turu': row.ek_hizmet.hizmet_turu if row.ek_hizmet else '',
            'turu_display': row.ek_hizmet.get_hizmet_turu_display() if row.ek_hizmet else '',
            'dahil_mi': row.dahil_mi,
        }
        for row in eh_qs
    ]
    return {'egitim_paketleri': paketler, 'ek_hizmetler': hizmetler}


def _student_attendance(student_id):
    from apps.academic.domain.class_period_attendance import ClassPeriodAttendanceRecord
    from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
    from apps.kutuphane.domain.models import AttendanceRecord, AttendanceStatus

    events = []
    late = absent = exit_n = 0

    for rec in AttendanceRecord.objects.filter(ogrenci_id=student_id).select_related(
        'attendance_session'
    ):
        session = rec.attendance_session
        tarih = session.tarih.isoformat() if session and session.tarih else None
        period = session.get_periyot_kodu_display() if session else None
        if rec.durum == AttendanceStatus.LATE:
            late += 1
            events.append({
                'date': tarih,
                'source': 'kutuphane',
                'source_label': 'Kütüphane',
                'kind': 'late',
                'kind_label': 'Geç geldi',
                'time': _format_time(rec.giris_saati),
                'note': rec.notlar or '',
                'period': period,
            })
        elif rec.durum == AttendanceStatus.ABSENT:
            absent += 1
            events.append({
                'date': tarih,
                'source': 'kutuphane',
                'source_label': 'Kütüphane',
                'kind': 'absent',
                'kind_label': 'Gelmedi',
                'time': None,
                'note': rec.notlar or '',
                'period': period,
            })
        if rec.cikis_saati:
            exit_n += 1
            events.append({
                'date': tarih,
                'source': 'kutuphane',
                'source_label': 'Kütüphane',
                'kind': 'exit',
                'kind_label': 'Çıkış',
                'time': _format_time(rec.cikis_saati),
                'note': rec.notlar or '',
                'period': period,
            })

    for rec in ClassPeriodAttendanceRecord.objects.filter(
        student_id=student_id,
        session__is_active=True,
    ).select_related(
        'session'
    ):
        session = rec.session
        tarih = session.session_date.isoformat() if session and session.session_date else None
        period = session.period_label if session else None
        if rec.status == StudentAttendanceStatus.LATE:
            late += 1
            events.append({
                'date': tarih,
                'source': 'sinif',
                'source_label': 'Sınıf',
                'kind': 'late',
                'kind_label': 'Geç geldi',
                'time': _format_time(rec.late_time),
                'note': rec.note or '',
                'period': period,
            })
        elif rec.status == StudentAttendanceStatus.ABSENT:
            absent += 1
            events.append({
                'date': tarih,
                'source': 'sinif',
                'source_label': 'Sınıf',
                'kind': 'absent',
                'kind_label': 'Gelmedi',
                'time': None,
                'note': rec.note or '',
                'period': period,
            })

    events.sort(key=lambda row: (row.get('date') or '', row.get('time') or ''), reverse=True)
    return {
        'late': late,
        'absent': absent,
        'exit': exit_n,
        'events': events[:80],
    }


def _get_active_kayit_detail(student_id, request, *, egitim_yili_id=_UNSET):
    """Profil için aktif kayıt — sınıf seviyesi ve eğitim yılı dahil."""
    resolved_yili_id = (
        get_secili_egitim_yili_id(request)
        if egitim_yili_id is _UNSET
        else egitim_yili_id
    )
    qs = OgrenciKayit.objects.filter(
        ogrenci_id=student_id,
        aktif_mi=True,
    ).select_related(
        'sinif', 'sinif__sinif_seviyesi', 'sinif__alan', 'sinif_seviyesi',
        'egitim_yili', 'alan',
    )
    if resolved_yili_id:
        kayit = qs.filter(egitim_yili_id=resolved_yili_id).order_by('-id').first()
        if kayit:
            return kayit
    # Seçili yılda kayıt yoksa en güncel aktif kayıttan kimlik alanlarını doldur
    return qs.order_by('-egitim_yili_id', '-id').first()


def _build_coach_student_identity(
    student, kayit, veli_contact, *, veliler_rows=None, paketler_rows=None,
):
    """
    Ana LMS ogrenci_api ile uyumlu öğrenci kimlik/detay alanları (ek_hizmetler hariç).
    """
    sinif_bilgi = None
    egitim_yili_bilgi = None
    sinif_seviyesi_bilgi = None
    okul_no = ''
    kayit_tarihi = ''

    if kayit:
        okul_no = kayit.okul_no or ''
        kayit_tarihi = _format_date(kayit.kayit_tarihi) if kayit.kayit_tarihi else ''
        if kayit.sinif:
            sinif_bilgi = {
                'id': kayit.sinif.id,
                'ad': kayit.sinif.ad,
            }
        # Admin ogrenci_api ile aynı: kayıt FK veya sınıf.sinif_seviyesi (ad örn. "11. Sınıf")
        seviye_obj = kayit.sinif_seviyesi or (
            kayit.sinif.sinif_seviyesi if kayit.sinif else None
        )
        if seviye_obj:
            sinif_seviyesi_bilgi = {
                'id': seviye_obj.id,
                'ad': seviye_obj.ad,
            }
        if kayit.egitim_yili:
            egitim_yili_bilgi = {
                'id': kayit.egitim_yili.id,
                'ad': kayit.egitim_yili.yil_str,
            }

    adresler = []
    for adres in OgrenciAdres.objects.filter(ogrenci=student).order_by('-varsayilan', '-id'):
        adresler.append({
            'id': adres.id,
            'adres_turu': adres.adres_turu,
            'adres_turu_display': dict(OgrenciAdres.ADRES_TURU_CHOICES).get(
                adres.adres_turu, adres.adres_turu
            ),
            'adres': adres.adres,
            'il': adres.il,
            'ilce': adres.ilce,
            'posta_kodu': adres.posta_kodu or '',
            'varsayilan': adres.varsayilan,
        })

    varsayilan_adres = adresler[0] if adresler else None
    adres_text = ''
    if varsayilan_adres:
        adres_parts = [varsayilan_adres['adres']]
        if varsayilan_adres['ilce']:
            adres_parts.append(varsayilan_adres['ilce'])
        if varsayilan_adres['il']:
            adres_parts.append(varsayilan_adres['il'])
        adres_text = ', '.join(filter(None, adres_parts))

    veliler = []
    veli_source = (
        veliler_rows
        if veliler_rows is not None
        else OgrenciVeli.objects.filter(ogrenci=student).order_by('-varsayilan', '-id')
    )
    for veli in veli_source:
        veliler.append({
            'id': veli.id,
            'veli_turu': veli.veli_turu,
            'veli_turu_display': dict(OgrenciVeli.VELI_TURU_CHOICES).get(
                veli.veli_turu, veli.veli_turu
            ),
            'tc_kimlik_no': veli.tc_kimlik_no or '',
            'ad': veli.ad,
            'soyad': veli.soyad,
            'tam_ad': f'{veli.ad} {veli.soyad}'.strip(),
            'telefon': veli.telefon or '',
            'email': veli.email or '',
            'meslek': veli.meslek or '',
            'varsayilan': veli.varsayilan,
        })

    varsayilan_veli = veliler[0] if veliler else None
    profil_foto = student.profil_foto.url if student.profil_foto else None

    return {
        'id': student.id,
        'ad': student.ad,
        'soyad': student.soyad,
        'tam_ad': student.tam_ad,
        'full_name': student.tam_ad,
        'tc_kimlik_no': student.tc_kimlik_no or '',
        'dogum_tarihi': _format_date(student.dogum_tarihi),
        'dogum_tarihi_iso': student.dogum_tarihi.isoformat() if student.dogum_tarihi else '',
        'cinsiyet': student.cinsiyet or '',
        'cinsiyet_display': dict(student.CINSIYET_CHOICES).get(student.cinsiyet, '-'),
        'kayit_turu': student.kayit_turu or 'asil',
        'kayit_turu_display': _kayit_turu_label(student.kayit_turu),
        'telefon': student.telefon or '',
        'whatsapp_uygun': bool(getattr(student, 'whatsapp_uygun', True)),
        'email': student.email or '',
        'adres': adres_text or student.adres or '',
        'veli_ad_soyad': (
            varsayilan_veli['tam_ad'] if varsayilan_veli else (student.veli_ad_soyad or '')
        ),
        'veli_telefon': (
            (varsayilan_veli['telefon'] if varsayilan_veli and varsayilan_veli.get('telefon') else None)
            or (student.veli_telefon or '')
        ),
        'veli_adi': veli_contact['ad'] if veli_contact else None,
        'veli': veli_contact,
        'adresler': adresler,
        'veliler': veliler,
        'aktif_mi': student.aktif_mi,
        'created_at': _format_date(student.created_at),
        'updated_at': _format_date(student.updated_at),
        'kurum': {
            'id': student.kurum_id,
            'ad': student.kurum.ad if student.kurum else '',
        } if student.kurum_id else None,
        'sube': {
            'id': student.sube_id,
            'ad': student.sube.ad if student.sube else '',
        } if student.sube_id else None,
        'okul_no': okul_no,
        'sinif': sinif_bilgi,
        'sinif_seviyesi': sinif_seviyesi_bilgi,
        'egitim_yili': egitim_yili_bilgi,
        'kayit_tarihi': kayit_tarihi,
        'profil_foto': profil_foto,
        'alan': _student_alan(kayit, student.id, paketler_rows=paketler_rows),
    }


def _veli_contact_from_student(student, veliler_rows):
    from apps.ogrenci.application.veli_contact import default_veli_contact_from_instance

    contact = default_veli_contact_from_instance(student)
    if not contact:
        return None
    veli = next((v for v in veliler_rows if v.id == contact['id']), None)
    if veli is None:
        veli = OgrenciVeli.objects.filter(id=contact['id']).first()
        if veli is None:
            return None
        veliler_rows.insert(0, veli)
    tel = contact['telefon']
    return {
        'id': veli.id,
        'ad': f'{veli.ad} {veli.soyad}'.strip(),
        'telefon': tel,
        'tel_link': f'tel:{tel}' if tel else None,
        'veli_turu': veli.veli_turu,
        'veli_turu_display': dict(OgrenciVeli.VELI_TURU_CHOICES).get(
            veli.veli_turu, veli.veli_turu
        ),
    }


def _veli_contact(student_id):
    from apps.ogrenci.application.veli_contact import default_veli_contact

    contact = default_veli_contact(student_id)
    if not contact:
        return None
    veli = OgrenciVeli.objects.filter(id=contact['id']).first()
    if not veli:
        return None
    tel = contact['telefon']
    return {
        'id': veli.id,
        'ad': f'{veli.ad} {veli.soyad}'.strip(),
        'telefon': tel,
        'tel_link': f'tel:{tel}' if tel else None,
        'veli_turu': veli.veli_turu,
        'veli_turu_display': dict(OgrenciVeli.VELI_TURU_CHOICES).get(
            veli.veli_turu, veli.veli_turu
        ),
    }


def _exam_quick_summary(student_id):
    from apps.coaching.olcme_degerlendirme.models import StudentAnswer

    answers = (
        StudentAnswer.objects.filter(
            student_id=student_id,
            session__status='COMPLETED',
        )
        .select_related('session__exam')
        .order_by('-session__exam__exam_date', '-id')
    )
    total = answers.count()
    if not total:
        return {'total_exams': 0, 'last_exam_net': None, 'last_exam_name': None, 'last_exam_date': None}

    last = answers.first()
    exam = last.session.exam
    return {
        'total_exams': total,
        'last_exam_net': float(last.total_net) if last.total_net is not None else None,
        'last_exam_name': exam.name if exam else None,
        'last_exam_date': str(exam.exam_date) if exam and exam.exam_date else None,
    }


def build_coach_student_profile(
    user,
    request,
    student_id,
    *,
    student=None,
    egitim_yili_id=_UNSET,
    primary_assignment=None,
    primary_assignment_loaded=False,
):
    """GET /api/coaching/students/{id}/profile/ aggregate."""
    if student is None:
        student = (
            Ogrenci.objects.select_related('kurum', 'sube')
            .prefetch_related(
                Prefetch(
                    'veliler',
                    queryset=OgrenciVeli.objects.order_by('-varsayilan', '-id'),
                )
            )
            .filter(pk=student_id, aktif_mi=True)
            .first()
        )
    if student is None or not student.aktif_mi:
        return None

    kayit = _get_active_kayit_detail(
        student_id, request, egitim_yili_id=egitim_yili_id,
    )

    coach_profile = get_coach_profile(user)
    if not primary_assignment_loaded:
        primary_assignment = (
            CoachStudentAssignment.objects.filter(
                student_id=student_id,
                end_date__isnull=True,
            )
            .select_related('coach', 'coach__teacher')
            .order_by('-is_primary', '-start_date')
            .first()
        )

    is_my_primary = False
    if coach_profile and primary_assignment:
        is_my_primary = primary_assignment.coach_id == coach_profile.id

    risk_data = None
    if primary_assignment:
        primary_assignment.student = student
        try:
            risk = RiskEngine().analyze_student(primary_assignment)
            risk_data = {
                'score': risk.risk_score,
                'label': risk.risk_level.value,
                'reasons': risk.reasons,
            }
        except Exception:
            pass

    recent_meetings = list(
        GorusmeKaydi.objects.filter(ogrenci_id=student_id)
        .select_related('koc__teacher')
        .order_by('-gorusme_tarihi', '-id')[:5]
    )
    meeting_rows = [
        {
            'id': g.id,
            'gorusme_turu': g.gorusme_turu,
            'durum': g.durum,
            'gorusme_tarihi': g.gorusme_tarihi.isoformat(),
            'konu': g.konu,
            'koc_name': (
                f'{g.koc.teacher.ad} {g.koc.teacher.soyad}'
                if g.koc and g.koc.teacher else None
            ),
            'can_edit': bool(
                coach_profile and g.koc_id == coach_profile.id
            ),
        }
        for g in recent_meetings
    ]

    if len(recent_meetings) < 5:
        total_meeting_count = len(recent_meetings)
        last_meeting = next(
            (g.gorusme_tarihi for g in recent_meetings if g.durum == 'tamamlandi'),
            None,
        )
    else:
        meeting_agg = GorusmeKaydi.objects.filter(ogrenci_id=student_id).aggregate(
            total=Count('id'),
            last_completed=Max('gorusme_tarihi', filter=Q(durum='tamamlandi')),
        )
        total_meeting_count = meeting_agg['total']
        last_meeting = meeting_agg['last_completed']

    today = date.today()
    current_program = (
        WeeklyProgram.objects.filter(
            student_id=student_id,
            is_template=False,
            week_start__lte=today,
            week_end__gte=today,
        )
        .order_by('-week_start')
        .values(
            'id', 'week_start', 'week_end',
            'completion_percent', 'total_block_count', 'coach_note',
        )
        .first()
    )

    manual_rows = list(
        ManualAssignment.objects.filter(
            student_id=student_id,
            is_active=True,
        )
        .order_by('-updated_at')
        .values_list('status', 'coach_notes')
    )
    pending_statuses = (
        ManualAssignment.Status.ASSIGNED,
        ManualAssignment.Status.IN_PROGRESS,
    )
    active_hedef_statuses = pending_statuses + (ManualAssignment.Status.OVERDUE,)
    manual_pending = sum(1 for st, _ in manual_rows if st in pending_statuses)
    manual_overdue = sum(1 for st, _ in manual_rows if st == ManualAssignment.Status.OVERDUE)
    manual_note = next(
        (note for st, note in manual_rows if st in active_hedef_statuses and note),
        None,
    )

    resource_overdue = StudentResourceAssignment.objects.filter(
        student_id=student_id,
        status=StudentResourceAssignment.Status.OVERDUE,
        is_active=True,
    ).count()
    overdue_total = manual_overdue + resource_overdue
    exam_summary = _exam_quick_summary(student_id)

    veliler_rows = sorted(
        student.veliler.all(),
        key=lambda v: (not bool(getattr(v, 'varsayilan', False)), -(getattr(v, 'id', 0) or 0)),
    )
    veli_contact = _veli_contact_from_student(student, veliler_rows)

    hedef = _resolve_hedef(
        student_id,
        current_program=current_program,
        manual_note_override=manual_note,
    )
    from apps.ogrenci.domain.models import OgrenciEgitimPaketi

    paketler_rows = list(
        OgrenciEgitimPaketi.objects.filter(ogrenci=student, aktif_mi=True).order_by('paket_adi')
    )
    coach_name = (
        f'{primary_assignment.coach.teacher.ad} {primary_assignment.coach.teacher.soyad}'
        if primary_assignment and primary_assignment.coach and primary_assignment.coach.teacher
        else None
    )

    return {
        'student': _build_coach_student_identity(
            student,
            kayit,
            veli_contact,
            veliler_rows=veliler_rows,
            paketler_rows=paketler_rows,
        ),
        'coach_context': {
            'is_admin': is_resource_admin(user),
            'is_coach': coach_profile is not None,
            'coach_profile_id': coach_profile.id if coach_profile else None,
            'is_primary_coach': is_my_primary,
            'coach_name': coach_name,
            'primary_coach_name': coach_name,
            'hedef': (hedef or {}).get('text') if isinstance(hedef, dict) else None,
            'assignment_start_date': (
                primary_assignment.start_date.isoformat()
                if primary_assignment and primary_assignment.start_date else None
            ),
            'can_edit_all_meetings': is_resource_admin(user),
            'total_meeting_count': total_meeting_count,
        },
        'risk': risk_data,
        'overview': {
            'hedef': hedef,
            'recent_meetings': meeting_rows,
            'current_week_program': current_program,
            'exam_summary': exam_summary,
            'pending_manual_assignments': manual_pending,
        },
        'quick_stats': {
            'overdue_homework_count': overdue_total,
            'overdue_homework': overdue_total,
            'last_meeting_date': last_meeting.isoformat() if last_meeting else None,
            'program_completion_percent': (
                current_program['completion_percent'] if current_program else None
            ),
            'pending_manual_assignments': manual_pending,
            'overdue_manual_assignments': manual_overdue,
            'total_meetings': total_meeting_count,
            **exam_summary,
        },
        'last_meeting': (
            {
                'date': last_meeting.isoformat(),
                'konu': meeting_rows[0]['konu'] if meeting_rows else None,
            }
            if last_meeting
            else None
        ),
        'packages': _student_packages(student, kayit, paketler_rows=paketler_rows),
        'attendance': _student_attendance(student_id),
    }
