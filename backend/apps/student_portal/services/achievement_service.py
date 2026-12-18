"""
Öğrenci Portalı — Tam Sezon YKS/LGS Başarı Vitrini v2:
- 65+ Kademeli Evrimleşen Rozet (Bronz -> Gümüş -> Altın -> Platin -> Elmas -> Efsane/Mythic)
- Öğrencinin Kendi Alanına (`SAYISAL`, `ESIT_AGIRLIK`, `SOZEL`, `LGS`) Özel Dinamik Deneme & Branş Rozetleri
- Her Ayın 1'inde Yenilenen "Aylık Sezon Meydan Okumaları" ve Kalıcı Sezon Madalyaları
- 50 Seviyeli Yıllık Rütbe Yolu ve KVKK Dostu Şube Haftalık Odak Ligi

Sıfır şema değişikliği (`0` migration):
- Mevcut `study_badge` tablosu ile gerçek LMS verilerini (`WeeklyProgram`,
  `ProgramBlock`, `ManualAssignment`, `AssignmentTask`, `StudentAnswer`,
  `StudentSectionScore`, `StudentStoredScore`, `Campus Attendance`) birleştirir.
- Kazanılan portal rozetleri (`unlocked_portal_badges`), kazanılan aylık sezon
  madalyaları (`monthly_season_medals`), vitrin rozeti (`pinned_badge_code`) ve
  lig gizlilik ayarı (`leaderboard_opt_in`) `StudentPortalAccount.preferences` içinde saklanır.
"""
from __future__ import annotations

import calendar
import re
from collections import defaultdict
from datetime import date, datetime, timedelta
from statistics import mean

from django.db import transaction
from django.db.models import Count, Max, Q, Sum
from django.utils import timezone

from apps.coaching.assignment_manual.models import AssignmentLesson, AssignmentTask, ManualAssignment
from apps.coaching.olcme_degerlendirme.models import ExamParticipant, StudentStoredScore
from apps.coaching.olcme_degerlendirme.services.scoring import (
    LGS_EXAM_TYPES,
    _normalize_section_name,
    calculate_lgs_score,
)
from apps.coaching.olcme_degerlendirme.services.scoring_settings import (
    get_kurum_default_year,
    resolve_puan_yili,
)
from apps.coaching.olcme_degerlendirme.views.analysis_views import (
    _get_student_alan,
    _normalize_alan_kodu,
)
from apps.coaching.services.coach_access import user_can_access_student
from apps.coaching.study_program.models import Badge, ProgramBlock, ProgramDay, WeeklyProgram
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit

from ..auth import ISTANBUL, StudentPortalError
from ..models import StudentFocusSession, StudentPortalAccount
from .achievement_catalog import (
    RANK_TIERS_100 as RANK_TIERS,
    build_calibrated_catalog,
    build_four_season_passport,
    resolve_level_and_rank_100,
)
from .exam_service import _student_published_answers
from .schedule_service import build_campus_life_and_attendance
from .study_service import (
    TR_WEEKDAY_NAMES,
    _compute_global_streak,
    resolve_branch_rest_weekday,
)

DAILY_FOCUS_CAP_MINUTES = 540  # 9 saat / gün (anti-gaming üst sınırı)

TR_MONTH_NAMES = {
    1: 'Ocak',
    2: 'Şubat',
    3: 'Mart',
    4: 'Nisan',
    5: 'Mayıs',
    6: 'Haziran',
    7: 'Temmuz',
    8: 'Ağustos',
    9: 'Eylül',
    10: 'Ekim',
    11: 'Kasım',
    12: 'Aralık',
}

_ALAN_TO_PT = {'SAYISAL': 'SAY', 'ESIT_AGIRLIK': 'EA', 'SOZEL': 'SOZ', 'DIL': 'DIL'}


def _resolve_level_and_rank(total_xp: int) -> dict:
    return resolve_level_and_rank_100(total_xp)


def _as_local_date(val) -> date | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        if timezone.is_aware(val):
            return timezone.localtime(val, ISTANBUL).date()
        return val.date()
    if isinstance(val, date):
        return val
    return None


def _mask_peer_name(ad: str, soyad: str) -> str:
    first = (ad or '').strip()
    last = (soyad or '').strip()
    if not first:
        return 'Öğrenci'
    masked_first = f'{first[0].upper()}***'
    masked_last = f'{last[0].upper()}.' if last else ''
    return f'{masked_first} {masked_last}'.strip()


def _detect_is_middle_school(kayit: OgrenciKayit | None, answers: list) -> bool:
    """Öğrencinin sınıf seviyesi (5-8) veya sınav geçmişine göre LGS grubunda olup olmadığını çözer."""
    if kayit is not None:
        seviye_obj = getattr(kayit, 'sinif_seviyesi', None) or (
            getattr(kayit.sinif, 'sinif_seviyesi', None) if getattr(kayit, 'sinif_id', None) else None
        )
        texts = []
        if seviye_obj and getattr(seviye_obj, 'ad', None):
            texts.append(str(seviye_obj.ad))
        if getattr(kayit, 'sinif_id', None) and getattr(kayit.sinif, 'ad', None):
            texts.append(str(kayit.sinif.ad))
        joined = ' '.join(texts).lower()
        if 'lgs' in joined or 'ortaokul' in joined:
            return True
        nums = [int(m) for m in re.findall(r'\b(\d{1,2})\b', joined)]
        if any(5 <= n <= 8 for n in nums) and not any(9 <= n <= 12 for n in nums):
            return True

    if answers:
        exam_types = {a.session.exam.exam_type for a in answers if getattr(a, 'session_id', None)}
        if exam_types and exam_types.issubset(LGS_EXAM_TYPES):
            return True
    return False


def _resolve_student_track_profile(scope: dict, answers: list) -> dict:
    """
    Öğrencinin kendi alanını (`SAYISAL`, `ESIT_AGIRLIK`, `SOZEL`, `LGS` veya `YKS_GENEL`)
    çözer. Sadece kendi kulvarına ait deneme/branş rozetleri üretilir.
    """
    kayit: OgrenciKayit | None = scope.get('kayit')
    ogrenci: Ogrenci = scope['ogrenci']

    alan_kodu = None
    if kayit is not None:
        if getattr(kayit, 'alan_id', None) and kayit.alan:
            alan_kodu = _normalize_alan_kodu(kayit.alan.kod) or _normalize_alan_kodu(kayit.alan.ad)
        if not alan_kodu and getattr(kayit, 'sinif_id', None) and kayit.sinif and getattr(kayit.sinif, 'alan_id', None):
            alan_kodu = (
                _normalize_alan_kodu(kayit.sinif.alan.kod)
                or _normalize_alan_kodu(kayit.sinif.alan.ad)
            )
        if not alan_kodu and getattr(kayit, 'egitim_yili', None):
            alan_kodu = _get_student_alan(ogrenci, kayit.egitim_yili)

    if not alan_kodu and _detect_is_middle_school(kayit, answers):
        return {
            'code': 'LGS',
            'group': 'LGS',
            'label': 'LGS Hazırlık Kulvarı',
            'short_label': 'LGS',
            'tab_label': 'LGS Deneme & Branş',
        }

    if alan_kodu == 'SAYISAL':
        return {
            'code': 'SAYISAL',
            'group': 'YKS',
            'label': 'YKS Sayısal (SAY)',
            'short_label': 'SAY',
            'tab_label': 'SAY Alan & Branş',
        }
    if alan_kodu == 'ESIT_AGIRLIK':
        return {
            'code': 'ESIT_AGIRLIK',
            'group': 'YKS',
            'label': 'YKS Eşit Ağırlık (EA)',
            'short_label': 'EA',
            'tab_label': 'EA Alan & Branş',
        }
    if alan_kodu == 'SOZEL':
        return {
            'code': 'SOZEL',
            'group': 'YKS',
            'label': 'YKS Sözel (SÖZ)',
            'short_label': 'SÖZ',
            'tab_label': 'SÖZ Alan & Branş',
        }

    # YDT / Yabancı Dil kulvarı tespiti
    if kayit is not None:
        for alan_obj in (getattr(kayit, 'alan', None), getattr(getattr(kayit, 'sinif', None), 'alan', None)):
            if alan_obj is None:
                continue
            raw_txt = f"{getattr(alan_obj, 'kod', '')} {getattr(alan_obj, 'ad', '')}".lower()
            if any(tok in raw_txt for tok in ('ydt', 'dil', 'yabancı')):
                return {
                    'code': 'DIL',
                    'group': 'YKS',
                    'label': 'YKS Yabancı Dil (YDT)',
                    'short_label': 'DİL',
                    'tab_label': 'YDT Dil & Branş',
                }

    return {
        'code': 'YKS_GENEL',
        'group': 'YKS',
        'label': 'YKS Ortak (TYT)',
        'short_label': 'TYT',
        'tab_label': 'TYT Deneme & Branş',
    }


def _extract_ayt_sections(section_scores, *, preserve_negative: bool = False) -> dict[str, float]:
    """
    Bir AYT oturumundaki bölüm netlerini ÖSYM alan anahtarlarına normaller.
    Matematik (30q) + Geometri (10q) ayrı verilmişse 40 soruluk `Matematik` netinde birleştirir.
    """
    by_name: dict[str, float] = {}
    mat_parent = None if preserve_negative else 0.0
    has_mat_sub = False
    mat_sub = 0.0
    geo_net = 0.0
    mat_parent_q = 0

    for ss in section_scores:
        raw_name = (ss.section.name or '').strip()
        norm = _normalize_section_name(raw_name, context='ayt')
        compact = norm.replace(' ', '').replace('-', '').lower()
        net_val = float(ss.net or 0.0)
        q_cnt = int((ss.correct or 0) + (ss.wrong or 0) + (ss.empty or 0))

        if norm == 'Matematik':
            if mat_parent is None or net_val > mat_parent:
                mat_parent = net_val
                mat_parent_q = q_cnt
        elif compact in {'matematik2', 'mat2', 'temelmatematik'}:
            mat_sub += net_val
            has_mat_sub = True
        elif norm == 'Geometri':
            geo_net += net_val
        else:
            default_net = net_val if preserve_negative else 0.0
            by_name[norm] = max(by_name.get(norm, default_net), net_val)

    if preserve_negative:
        if mat_parent is None and has_mat_sub:
            by_name['Matematik'] = round(mat_sub + geo_net, 2)
        elif mat_parent is not None:
            by_name['Matematik'] = round(mat_parent + (geo_net if mat_parent_q <= 32 else 0), 2)
        return by_name

    if mat_sub > 0 and (mat_sub + geo_net) > mat_parent:
        by_name['Matematik'] = round(mat_sub + geo_net, 2)
    elif geo_net > 0 and mat_parent_q <= 32:
        by_name['Matematik'] = round(mat_parent + geo_net, 2)
    else:
        by_name['Matematik'] = round(mat_parent, 2)

    by_name['Geometri'] = round(geo_net, 2)
    return by_name


def _exam_series_metrics(results: list[tuple[date, int, float]]) -> dict:
    nets = [net for _, _, net in sorted(results)]
    initial_average = mean(nets[:3]) if len(nets) >= 6 else 0
    return {
        'count': len(nets),
        'best_average': max(
            (mean(nets[end - 5:end]) for end in range(5, len(nets) + 1)), default=0,
        ),
        'best_growth': max(
            (mean(nets[end - 3:end]) - initial_average for end in range(6, len(nets) + 1)),
            default=0,
        ),
        'best_jump': max((after - before for before, after in zip(nets, nets[1:])), default=0),
    }


def _collect_plan_badge_metrics(scope: dict, today: date) -> dict:
    student_id = scope['ogrenci'].id
    planned_blocks = ProgramBlock.objects.filter(
        day__program__student_id=student_id,
        day__program__is_template=False,
        day__program__week_end__lt=today,
        day__day_date__lt=today,
    ).exclude(
        source_assignment__status=ManualAssignment.Status.CANCELLED,
    ).exclude(
        source_assignment__non_submission_reason='CONTROL_NOT_POSSIBLE',
    )

    programs = defaultdict(list)
    for block in planned_blocks.values(
        'day__program_id', 'day__program__week_end',
        'is_completed', 'completed_at', 'question_count',
    ).iterator():
        completed_day = _as_local_date(block['completed_at'])
        completed = block['is_completed'] and (
            completed_day is None or completed_day <= block['day__program__week_end']
        )
        programs[block['day__program_id']].append((block['question_count'], completed))

    plan_weeks = 0
    question_weeks = 0
    for blocks in programs.values():
        plan_weeks += sum(done for _, done in blocks) * 5 >= len(blocks) * 4
        if any(questions for questions, _ in blocks):
            question_weeks += all(done for questions, done in blocks if questions)

    focus_dates = StudentFocusSession.objects.filter(
        student_id=student_id,
        kurum_id=scope['kurum_id'],
        egitim_yili_id=scope['egitim_yili_id'],
        status=StudentFocusSession.Status.FINISHED,
        context_type=StudentFocusSession.ContextType.STUDY_BLOCK,
        verified_minutes__gte=5,
        finished_at__isnull=False,
        finished_at__lte=timezone.now(),
    ).values_list('finished_at', flat=True)
    focus_days = {_as_local_date(finished_at) for finished_at in focus_dates}

    return {
        'plan_weeks': plan_weeks,
        'question_weeks': question_weeks,
        'planned_focus_days': len(focus_days),
    }


AYT_AREA_SECTIONS = {
    'SAYISAL': ('Matematik', 'Fizik', 'Kimya', 'Biyoloji'),
    'ESIT_AGIRLIK': ('Matematik', 'Edebiyat', 'Tarih-1', 'Coğrafya-1'),
    'SOZEL': ('Edebiyat', 'Tarih-1', 'Coğrafya-1', 'Tarih-2', 'Coğrafya-2', 'Felsefe Grubu', 'DKAB'),
}


def _ayt_area_net(assessment_sections, track_code: str) -> float | None:
    required = AYT_AREA_SECTIONS.get(track_code)
    if not required:
        return None
    nets = _extract_ayt_sections(assessment_sections, preserve_negative=True)
    if not all(name in nets for name in required):
        return None
    return sum(nets[name] for name in required)


def _collect_raw_metrics(
    scope: dict,
    today: date,
    *,
    preloaded_answers: list | None = None,
    preloaded_campus: dict | None = None,
) -> dict:
    ogrenci: Ogrenci = scope['ogrenci']
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=6)
    month_start = today.replace(day=1)
    last_dom = calendar.monthrange(today.year, today.month)[1]
    month_end = today.replace(day=last_dom)

    # 1. Çalışma programı, seri ve soru metrikleri
    study_badges = {
        b.code: (b.earned_date.isoformat() if b.earned_date else today.isoformat())
        for b in Badge.objects.filter(student_id=ogrenci.id).order_by('earned_date', 'id')
    }

    rest_weekday = resolve_branch_rest_weekday(scope)
    streak_days = _compute_global_streak(ogrenci.id, today, rest_weekday=rest_weekday)
    full_days_agg = ProgramDay.objects.filter(
        program__student_id=ogrenci.id,
        program__is_template=False,
        total_block_count__gt=0,
        completion_percent__gte=100,
    ).aggregate(
        total=Count('id'),
        month=Count('id', filter=Q(day_date__gte=month_start, day_date__lte=month_end)),
    )
    full_days_count = int(full_days_agg['total'] or 0)
    month_full_days = int(full_days_agg['month'] or 0)

    # Tüm sezon boyunca en uzun seri (şube tatil günü + ayda 2 Seri Kalkanı korumalı)
    season_days = list(
        ProgramDay.objects.filter(
            program__student_id=ogrenci.id,
            program__is_template=False,
            day_date__lte=today,
            total_block_count__gt=0,
        )
        .order_by('day_date')
        .values_list('day_date', 'completion_percent')[:365]
    )
    best_streak = streak_days
    running = 0
    season_freezes: dict[tuple[int, int], int] = {}
    active_days_by_iso_week: dict[tuple[int, int], set[date]] = defaultdict(set)
    for p_date, pct in season_days:
        if pct >= 100:
            running += 1
            if running > best_streak:
                best_streak = running
            if p_date:
                iso = p_date.isocalendar()
                active_days_by_iso_week[(iso[0], iso[1])].add(p_date)
        elif p_date and p_date.weekday() == rest_weekday:
            continue
        elif p_date:
            ym = (p_date.year, p_date.month)
            used = season_freezes.get(ym, 0)
            if used < 2:
                season_freezes[ym] = used + 1
                continue
            running = 0
        else:
            running = 0

    week_agg = WeeklyProgram.objects.filter(
        student_id=ogrenci.id, is_template=False,
    ).aggregate(
        mx_pct=Max('completion_percent'),
        mx_q=Max('total_question_count'),
    )
    best_week_pct = week_agg['mx_pct'] or 0
    best_week_questions = week_agg['mx_q'] or 0

    completed_blocks_qs = ProgramBlock.objects.filter(
        day__program__student_id=ogrenci.id,
        day__program__is_template=False,
        is_completed=True,
    )
    completed_blocks_count = completed_blocks_qs.count()

    # Göreve bağlı kartlarda koçun doğruladığı soru sayısı tek kaynak olarak kullanılır.
    question_blocks_agg = completed_blocks_qs.exclude(
        source_task__completed_question_count__gt=0,
        source_task__lesson_block__assignment__is_active=True,
    ).aggregate(
        total=Sum('question_count'),
        week=Sum('question_count', filter=Q(day__day_date__gte=monday, day__day_date__lte=sunday)),
        month=Sum('question_count', filter=Q(day__day_date__gte=month_start, day__day_date__lte=month_end)),
    )
    total_block_questions = int(question_blocks_agg['total'] or 0)
    week_solved_block_q = int(question_blocks_agg['week'] or 0)
    month_block_questions = int(question_blocks_agg['month'] or 0)

    # 2. Odak (Pomodoro) metrikleri
    block_focus_rows = list(
        ProgramBlock.objects.filter(
            day__program__student_id=ogrenci.id,
            day__program__is_template=False,
            actual_duration__gt=0,
        ).values('day__day_date', 'actual_duration', 'completed_at')
    )
    hw_task_focus_rows = list(
        AssignmentTask.objects.filter(
            lesson_block__assignment__student_id=ogrenci.id,
            lesson_block__assignment__is_active=True,
            actual_duration_minutes__gt=0,
        ).values('actual_duration_minutes', 'updated_at', 'lesson_block__k3_mode')
    )

    total_focus_minutes = sum(int(r['actual_duration'] or 0) for r in block_focus_rows) + sum(
        int(r['actual_duration_minutes'] or 0) for r in hw_task_focus_rows
    )

    daily_focus_map: dict[date, int] = {}
    day_time_slots: dict[date, set[str]] = defaultdict(set)
    month_focus_minutes = 0
    early_bird_hits = 1 if 'ERKEN_KUSU' in study_badges else 0
    night_owl_hits = 0

    def _record_time_slot(dt_obj, fallback_date: date | None):
        nonlocal early_bird_hits, night_owl_hits
        if not dt_obj:
            return
        loc = timezone.localtime(dt_obj, ISTANBUL) if timezone.is_aware(dt_obj) else dt_obj
        d_key = loc.date() if fallback_date is None else fallback_date
        iso = d_key.isocalendar()
        active_days_by_iso_week[(iso[0], iso[1])].add(d_key)
        if loc.hour < 8:
            early_bird_hits += 1
        if loc.hour >= 21 and (loc.hour > 21 or loc.minute >= 30):
            night_owl_hits += 1
        # 09:00–21:00 Kurum içi sağlıklı 3 zaman dilimi
        if (loc.hour == 8 and loc.minute >= 30) or (9 <= loc.hour <= 10 and (loc.hour < 10 or loc.minute <= 30)):
            day_time_slots[d_key].add('opening')
        if 8 <= loc.hour < 12:
            day_time_slots[d_key].add('morning')
        elif 12 <= loc.hour < 17:
            day_time_slots[d_key].add('midday')
        elif 17 <= loc.hour <= 21:
            day_time_slots[d_key].add('evening')
        if (loc.hour == 18 and loc.minute >= 30) or (19 <= loc.hour <= 21):
            day_time_slots[d_key].add('closing')

    for r in block_focus_rows:
        d_val = _as_local_date(r['day__day_date'])
        dur = int(r['actual_duration'] or 0)
        if d_val:
            daily_focus_map[d_val] = daily_focus_map.get(d_val, 0) + dur
            if month_start <= d_val <= month_end:
                month_focus_minutes += dur
            iso = d_val.isocalendar()
            active_days_by_iso_week[(iso[0], iso[1])].add(d_val)
        _record_time_slot(r['completed_at'], d_val)

    hizlan_focus_count = 0
    tekrarla_focus_count = 0
    for r in hw_task_focus_rows:
        upd = r['updated_at']
        dur = int(r['actual_duration_minutes'] or 0)
        if upd:
            loc = timezone.localtime(upd, ISTANBUL) if timezone.is_aware(upd) else upd
            loc_date = loc.date()
            daily_focus_map[loc_date] = daily_focus_map.get(loc_date, 0) + dur
            if month_start <= loc_date <= month_end:
                month_focus_minutes += dur
            _record_time_slot(upd, loc_date)
        k3 = r['lesson_block__k3_mode']
        if k3 == AssignmentLesson.K3Mode.HIZLAN:
            hizlan_focus_count += 1
        elif k3 == AssignmentLesson.K3Mode.TEKRARLA:
            tekrarla_focus_count += 1

    max_single_day_focus = max(daily_focus_map.values(), default=0)
    capped_focus_minutes = sum(min(v, DAILY_FOCUS_CAP_MINUTES) for v in daily_focus_map.values())
    opening_discipline_days = sum(1 for slots in day_time_slots.values() if 'opening' in slots)
    closing_discipline_days = sum(1 for slots in day_time_slots.values() if 'closing' in slots)
    three_block_days = sum(
        1 for slots in day_time_slots.values()
        if {'morning', 'midday', 'evening'}.issubset(slots)
    )
    active_campus_weeks = sum(
        1 for day_set in active_days_by_iso_week.values()
        if sum(1 for d in day_set if d.weekday() != rest_weekday) >= 5
    )

    # 3. Koç Ödev (`ManualAssignment`) & 3K Soru metrikleri
    homework = ManualAssignment.objects.filter(student_id=ogrenci.id, is_active=True)
    completed_hw_rows = list(homework.filter(
        status=ManualAssignment.Status.COMPLETED,
        non_submission_reason='',
        completion_percent__gte=90,
    ).values_list('completed_date', flat=True))
    completed_hw_count = len(completed_hw_rows)
    month_completed_hw = sum(
        month_start <= _as_local_date(completed_date) <= month_end
        for completed_date in completed_hw_rows if completed_date
    )

    ontime_full_streak = 0
    running_hw_streak = 0
    now = timezone.now()
    due_homework = homework.exclude(
        status__in=(ManualAssignment.Status.DRAFT, ManualAssignment.Status.CANCELLED),
    ).exclude(
        non_submission_reason='CONTROL_NOT_POSSIBLE',
    ).filter(
        Q(due_date__lte=now) | Q(status=ManualAssignment.Status.COMPLETED),
    ).order_by('due_date', 'id').values(
        'status', 'completion_percent', 'completed_date', 'due_date', 'non_submission_reason',
    )
    for row in due_homework.iterator():
        on_time = (
            row['status'] == ManualAssignment.Status.COMPLETED
            and row['completed_date'] is not None
            and row['completed_date'] <= row['due_date']
            and not row['non_submission_reason']
            and row['completion_percent'] >= 90
        )
        running_hw_streak = running_hw_streak + 1 if on_time else 0
        ontime_full_streak = max(ontime_full_streak, running_hw_streak)

    verified_review_tasks = AssignmentTask.objects.filter(
        lesson_block__assignment__in=homework.filter(non_submission_reason='').exclude(
            status__in=(ManualAssignment.Status.DRAFT, ManualAssignment.Status.CANCELLED),
        ),
        lesson_block__k3_mode=AssignmentLesson.K3Mode.TEKRARLA,
        completion_status=AssignmentTask.CompletionStatus.DONE,
        evaluated_at__isnull=False,
    ).count()

    evaluated_tasks_agg = AssignmentTask.objects.filter(
        lesson_block__assignment__student_id=ogrenci.id,
        lesson_block__assignment__is_active=True,
        completed_question_count__gt=0,
    ).aggregate(
        total=Sum('completed_question_count'),
        week=Sum('completed_question_count', filter=Q(evaluated_at__date__gte=monday, evaluated_at__date__lte=sunday)),
        month=Sum('completed_question_count', filter=Q(evaluated_at__date__gte=month_start, evaluated_at__date__lte=month_end)),
    )
    total_hw_questions = int(evaluated_tasks_agg['total'] or 0)
    week_hw_solved_q = int(evaluated_tasks_agg['week'] or 0)
    month_hw_questions = int(evaluated_tasks_agg['month'] or 0)

    total_season_questions = total_block_questions + total_hw_questions
    month_questions = month_block_questions + month_hw_questions
    effective_weekly_questions = max(
        week_solved_block_q + week_hw_solved_q,
        int(best_week_questions),
    )

    # 4. Deneme Sınavı (`StudentAnswer`, `StudentSectionScore`, `StudentStoredScore`) & Alan metrikleri
    answers = (
        preloaded_answers
        if preloaded_answers is not None
        else _student_published_answers(scope)
    )
    default_year = get_kurum_default_year(scope['kurum_id'])
    track = _resolve_student_track_profile(scope, answers)
    pt_for_rank = _ALAN_TO_PT.get(track['code'], 'SAY')

    stored_by_ans_id = {
        row.student_answer_id: (row.by_year or {})
        for row in StudentStoredScore.objects.filter(student_answer_id__in=[a.id for a in answers])
    }
    part_session_dates = {
        exam_id: sess_date
        for exam_id, sess_date in ExamParticipant.objects.filter(
            student_id=ogrenci.id,
            exam_id__in=[a.session.exam_id for a in answers],
            exam_session__session_date__isnull=False,
        ).values_list('exam_id', 'exam_session__session_date')
    }

    exam_count = len(answers)
    month_exams_count = 0
    max_net_jump = 0.0
    best_comeback_jump = 0.0
    beat_prev_best = False
    max_rising_exam_streak = 0
    best_accuracy_pct = 0.0
    best_kurum_rank: int | None = None
    first_place_count = 0
    zero_error_subject_hits = 0

    # Tür bazlı geçmiş (TYT ile AYT netleri birbirine karışmasın!)
    nets_by_type: dict[str, list[float]] = defaultdict(list)

    tyt_results = []
    tyt_exam_count = 0
    ayt_results = []
    ydt_results = []
    best_tyt_score = 0.0
    best_ayt_score = 0.0
    best_ydt_score = 0.0

    # YKS - TYT metrikleri (tüm ana & alt branşlar)
    max_tyt_net = 0.0
    max_tyt_turkce = 0.0
    max_tyt_mat = 0.0
    max_tyt_geo = 0.0
    max_tyt_fen = 0.0
    max_tyt_fizik = 0.0
    max_tyt_kimya = 0.0
    max_tyt_biyoloji = 0.0
    max_tyt_sosyal = 0.0
    max_tyt_tarih = 0.0
    max_tyt_cografya = 0.0
    max_tyt_felsefe = 0.0
    max_tyt_din = 0.0

    # YKS - AYT alan metrikleri (tüm ana & alt branşlar)
    max_ayt_say_net = 0.0
    max_ayt_ea_net = 0.0
    max_ayt_soz_net = 0.0
    max_ayt_mat = 0.0
    max_ayt_geo = 0.0
    max_ayt_fen_total = 0.0
    max_ayt_fizik = 0.0
    max_ayt_kimya = 0.0
    max_ayt_biyoloji = 0.0
    max_ayt_edebiyat = 0.0
    max_ayt_tar1 = 0.0
    max_ayt_cog1 = 0.0
    max_ayt_tar1_cog1 = 0.0
    max_ayt_ed_sos1 = 0.0
    max_ayt_tar2 = 0.0
    max_ayt_cog2 = 0.0
    max_ayt_felsefe_grubu = 0.0
    max_ayt_dkab = 0.0
    max_ayt_sos2 = 0.0
    best_fen_triatlon_parts = 0
    best_ea_balance_parts = 0
    best_soz_full_parts = 0

    # YDT (Dil) metrikleri
    max_ydt_net = 0.0

    # LGS metrikleri (tüm 6 branş)
    max_lgs_net = 0.0
    max_lgs_puan = 0.0
    max_lgs_mat = 0.0
    max_lgs_fen = 0.0
    max_lgs_turkce = 0.0
    max_lgs_inkilap = 0.0
    max_lgs_din = 0.0
    max_lgs_ing = 0.0

    for ans in answers:
        exam = ans.session.exam
        ex_type = exam.exam_type
        ex_date = (
            _as_local_date(part_session_dates.get(exam.id))
            or _as_local_date(exam.exam_date)
            or _as_local_date(ans.created_at)
        )
        if ex_date and month_start <= ex_date <= month_end:
            month_exams_count += 1

        net_val = round(float(ans.total_net or 0.0), 2)
        prev_list = nets_by_type[ex_type]
        if prev_list:
            jump = round(net_val - prev_list[-1], 2)
            if jump > max_net_jump:
                max_net_jump = jump
            # Düşüş sonrası geri dönüş (Comeback): önceki sınav düşmüş, şimdi toparlanmış
            if len(prev_list) >= 2 and prev_list[-1] < prev_list[-2] and jump > best_comeback_jump:
                best_comeback_jump = jump
            if net_val > max(prev_list):
                beat_prev_best = True
        prev_list.append(net_val)

        # Yükseliş serisi (aynı sınav türünde arka arkaya artış)
        streak_here = 0
        for j in range(len(prev_list) - 1, 0, -1):
            if prev_list[j] > prev_list[j - 1]:
                streak_here += 1
            else:
                break
        if streak_here > max_rising_exam_streak:
            max_rising_exam_streak = streak_here

        # Keskin Nişancı isabet oranı (en az 50 soru işaretlenmişse)
        attempted = int(ans.total_correct or 0) + int(ans.total_wrong or 0)
        if attempted >= 50:
            acc = round((int(ans.total_correct or 0) / attempted) * 100, 1)
            if acc > best_accuracy_pct:
                best_accuracy_pct = acc

        # Kurum içi sıra & kayıtlı puan (`StudentStoredScore` üzerinden 0 maliyetle)
        year_key = str(int(resolve_puan_yili(exam, default_year=default_year)))
        by_year = stored_by_ans_id.get(ans.id) or {}
        year_block = by_year.get(year_key) or (next(iter(by_year.values()), {}) if by_year else {})
        if isinstance(year_block, dict):
            if ex_type in ('YKS_AYT', 'AYT_11'):
                sira = (year_block.get('ranks') or {}).get(pt_for_rank) or year_block.get('kurum_ici_sira')
            else:
                sira = year_block.get('kurum_ici_sira')
            if isinstance(sira, int) and sira >= 1:
                if best_kurum_rank is None or sira < best_kurum_rank:
                    best_kurum_rank = sira
                if sira == 1:
                    first_place_count += 1

        sec_scores = list(ans.section_scores.all())

        # Sıfır yanlış & sıfır boş kapatılan yaprak dersler (min 5 soru)
        for ss in sec_scores:
            q_cnt = int((ss.correct or 0) + (ss.wrong or 0) + (ss.empty or 0))
            if q_cnt >= 5 and int(ss.wrong or 0) == 0 and int(ss.empty or 0) == 0 and int(ss.correct or 0) == q_cnt:
                zero_error_subject_hits += 1

        # A) LGS Branş & Puan Analizi
        if ex_type in LGS_EXAM_TYPES:
            max_lgs_net = max(max_lgs_net, net_val)
            sec_dict = {}
            for ss in sec_scores:
                s_name = (ss.section.name or '').strip()
                s_net = round(float(ss.net or 0.0), 2)
                sec_dict[s_name] = s_net
                low = s_name.lower()
                if 'matematik' in low:
                    max_lgs_mat = max(max_lgs_mat, s_net)
                elif 'fen' in low:
                    max_lgs_fen = max(max_lgs_fen, s_net)
                elif 'türkçe' in low or 'turkce' in low:
                    max_lgs_turkce = max(max_lgs_turkce, s_net)
                elif 'inkılap' in low or 'inkilap' in low or 'tarih' in low:
                    max_lgs_inkilap = max(max_lgs_inkilap, s_net)
                elif 'din' in low:
                    max_lgs_din = max(max_lgs_din, s_net)
                elif 'ingilizce' in low or 'yabancı' in low:
                    max_lgs_ing = max(max_lgs_ing, s_net)

            stored_puan = float((year_block or {}).get('puan') or 0.0) if isinstance(year_block, dict) else 0.0
            if stored_puan <= 0 and sec_dict:
                kind = 'LGS_7' if ex_type == 'LGS_7' else 'LGS'
                stored_puan = float(calculate_lgs_score(sec_dict, kind=kind).get('puan') or 0.0)
            max_lgs_puan = max(max_lgs_puan, round(stored_puan, 1))

        # B) YKS AYT Alan & Branş Analizi
        elif ex_type in ('YKS_AYT', 'AYT_11'):
            ayt_map = _extract_ayt_sections(sec_scores)
            mat_n = ayt_map.get('Matematik', 0.0)
            geo_n = ayt_map.get('Geometri', 0.0)
            fiz_n = ayt_map.get('Fizik', 0.0)
            kim_n = ayt_map.get('Kimya', 0.0)
            bio_n = ayt_map.get('Biyoloji', 0.0)
            edeb_n = ayt_map.get('Edebiyat', 0.0)
            tar1_n = ayt_map.get('Tarih-1', 0.0)
            cog1_n = ayt_map.get('Coğrafya-1', 0.0)
            tar2_n = ayt_map.get('Tarih-2', 0.0)
            cog2_n = ayt_map.get('Coğrafya-2', 0.0)
            fel_n = ayt_map.get('Felsefe Grubu', 0.0)
            dkab_n = ayt_map.get('DKAB', 0.0)

            fen_total = round(fiz_n + kim_n + bio_n, 2)
            say_total = round(mat_n + fen_total, 2)
            tar1_cog1 = round(tar1_n + cog1_n, 2)
            ed_sos1 = round(edeb_n + tar1_cog1, 2)
            ea_total = round(mat_n + ed_sos1, 2)
            sos2_total = round(tar2_n + cog2_n + fel_n + dkab_n, 2)
            soz_total = round(ed_sos1 + sos2_total, 2)

            if ex_type == 'YKS_AYT' and ex_date:
                area_net = _ayt_area_net(sec_scores, track['code'])
                if area_net is not None:
                    ayt_results.append((ex_date, exam.id, area_net))
                    score = (by_year.get(year_key) or {}).get('puan_turleri', {}).get(pt_for_rank, {})
                    if score.get('tyt_net', 0) > 0:
                        best_ayt_score = max(best_ayt_score, float(score.get('puan') or 0))

            max_ayt_mat = max(max_ayt_mat, mat_n)
            max_ayt_geo = max(max_ayt_geo, geo_n)
            max_ayt_fen_total = max(max_ayt_fen_total, fen_total)
            max_ayt_fizik = max(max_ayt_fizik, fiz_n)
            max_ayt_kimya = max(max_ayt_kimya, kim_n)
            max_ayt_biyoloji = max(max_ayt_biyoloji, bio_n)
            max_ayt_edebiyat = max(max_ayt_edebiyat, edeb_n)
            max_ayt_tar1 = max(max_ayt_tar1, tar1_n)
            max_ayt_cog1 = max(max_ayt_cog1, cog1_n)
            max_ayt_tar1_cog1 = max(max_ayt_tar1_cog1, tar1_cog1)
            max_ayt_ed_sos1 = max(max_ayt_ed_sos1, ed_sos1)
            max_ayt_tar2 = max(max_ayt_tar2, tar2_n)
            max_ayt_cog2 = max(max_ayt_cog2, cog2_n)
            max_ayt_felsefe_grubu = max(max_ayt_felsefe_grubu, fel_n)
            max_ayt_dkab = max(max_ayt_dkab, dkab_n)
            max_ayt_sos2 = max(max_ayt_sos2, sos2_total)

            max_ayt_say_net = max(max_ayt_say_net, say_total)
            max_ayt_ea_net = max(max_ayt_ea_net, ea_total)
            max_ayt_soz_net = max(max_ayt_soz_net, soz_total)

            fen_parts = (1 if fiz_n >= 12 else 0) + (1 if kim_n >= 11 else 0) + (1 if bio_n >= 11 else 0)
            best_fen_triatlon_parts = max(best_fen_triatlon_parts, fen_parts)

            ea_parts = (1 if mat_n >= 30 else 0) + (1 if ed_sos1 >= 32 else 0)
            best_ea_balance_parts = max(best_ea_balance_parts, ea_parts)

            soz_parts = (1 if ed_sos1 >= 34 else 0) + (1 if sos2_total >= 34 else 0)
            best_soz_full_parts = max(best_soz_full_parts, soz_parts)

        # B2) YKS YDT (Yabancı Dil) Analizi
        elif ex_type == 'YKS_YDT':
            if ex_date:
                ydt_results.append((ex_date, exam.id, net_val))
            max_ydt_net = max(max_ydt_net, net_val)
            if isinstance(year_block, dict):
                best_ydt_score = max(best_ydt_score, float(year_block.get('puan') or 0))

        # C) TYT genel net, ana bölümler ve tüm alt branşlar
        elif ex_type == 'YKS_TYT':
            question_count = (ans.total_correct or 0) + (ans.total_wrong or 0) + (ans.total_empty or 0)
            tyt_exam_count += 1
            if question_count == 120 and ex_date:
                tyt_results.append((ex_date, exam.id, net_val))
                max_tyt_net = max(max_tyt_net, net_val)
                best_tyt_score = max(best_tyt_score, float((by_year.get(year_key) or {}).get('puan') or 0))

            for ss in sec_scores:
                raw_sec = (ss.section.name or '').strip()
                low = raw_sec.lower()
                norm_tyt = _normalize_section_name(raw_sec, context='tyt')
                s_net = round(float(ss.net or 0.0), 2)
                if norm_tyt == 'Türkçe':
                    max_tyt_turkce = max(max_tyt_turkce, s_net)
                elif norm_tyt == 'Temel Matematik':
                    max_tyt_mat = max(max_tyt_mat, s_net)
                elif norm_tyt == 'Fen Bilimleri':
                    max_tyt_fen = max(max_tyt_fen, s_net)
                elif norm_tyt == 'Sosyal Bilimler':
                    max_tyt_sosyal = max(max_tyt_sosyal, s_net)
                # Alt branş eşlemeleri (Geometri, Fizik, Kimya, Biyoloji, Tarih, Coğrafya, Felsefe, Din)
                if 'geometri' in low:
                    max_tyt_geo = max(max_tyt_geo, s_net)
                elif 'fizik' in low:
                    max_tyt_fizik = max(max_tyt_fizik, s_net)
                elif 'kimya' in low:
                    max_tyt_kimya = max(max_tyt_kimya, s_net)
                elif 'biyoloji' in low:
                    max_tyt_biyoloji = max(max_tyt_biyoloji, s_net)
                elif 'tarih' in low:
                    max_tyt_tarih = max(max_tyt_tarih, s_net)
                elif 'coğrafya' in low or 'cografya' in low:
                    max_tyt_cografya = max(max_tyt_cografya, s_net)
                elif 'felsefe' in low and 'seçmeli' not in low and 'secmeli' not in low:
                    max_tyt_felsefe = max(max_tyt_felsefe, s_net)
                elif 'din' in low:
                    max_tyt_din = max(max_tyt_din, s_net)

    campus = (
        preloaded_campus
        if preloaded_campus is not None
        else build_campus_life_and_attendance(scope)
    )
    att_total = int(campus['attendance']['total_records'] or 0)
    att_rate = float(campus['attendance']['rate_percent'] or 0.0)

    return {
        'today': today,
        'rest_weekday': rest_weekday,
        'track': track,
        'study_badges': study_badges,
        'streak_days': streak_days,
        'best_streak': max(streak_days, best_streak),
        'active_campus_weeks': active_campus_weeks,
        'full_days_count': full_days_count,
        'best_week_pct': int(best_week_pct),
        'effective_weekly_questions': effective_weekly_questions,
        'total_season_questions': total_season_questions,
        'completed_blocks_count': completed_blocks_count,
        'total_focus_minutes': total_focus_minutes,
        'capped_focus_minutes': capped_focus_minutes,
        'max_single_day_focus': max_single_day_focus,
        'opening_discipline_days': opening_discipline_days,
        'closing_discipline_days': closing_discipline_days,
        'three_block_days': three_block_days,
        'early_bird_hits': early_bird_hits,
        'night_owl_hits': night_owl_hits,
        'completed_hw_count': completed_hw_count,
        'ontime_full_streak': ontime_full_streak,
        'verified_review_tasks': verified_review_tasks,
        **_collect_plan_badge_metrics(scope, today),
        'hizlan_focus_count': hizlan_focus_count,
        'tekrarla_focus_count': tekrarla_focus_count,
        'exam_count': exam_count,
        'tyt_series': {**_exam_series_metrics(tyt_results), 'count': tyt_exam_count},
        'ayt_series': _exam_series_metrics(ayt_results),
        'ydt_series': _exam_series_metrics(ydt_results),
        'best_tyt_score': best_tyt_score,
        'best_ayt_score': best_ayt_score,
        'best_ydt_score': best_ydt_score,
        'max_net_jump': round(max_net_jump, 2),
        'best_comeback_jump': round(best_comeback_jump, 2),
        'beat_prev_best': beat_prev_best,
        'max_rising_exam_streak': max_rising_exam_streak,
        'best_accuracy_pct': round(best_accuracy_pct, 1),
        'best_kurum_rank': best_kurum_rank,
        'first_place_count': first_place_count,
        'zero_error_subject_hits': zero_error_subject_hits,
        # TYT
        'max_tyt_net': round(max_tyt_net, 2),
        'max_tyt_turkce': round(max_tyt_turkce, 2),
        'max_tyt_mat': round(max_tyt_mat, 2),
        'max_tyt_geo': round(max_tyt_geo, 2),
        'max_tyt_fen': round(max_tyt_fen, 2),
        'max_tyt_fizik': round(max_tyt_fizik, 2),
        'max_tyt_kimya': round(max_tyt_kimya, 2),
        'max_tyt_biyoloji': round(max_tyt_biyoloji, 2),
        'max_tyt_sosyal': round(max_tyt_sosyal, 2),
        'max_tyt_tarih': round(max_tyt_tarih, 2),
        'max_tyt_cografya': round(max_tyt_cografya, 2),
        'max_tyt_felsefe': round(max_tyt_felsefe, 2),
        'max_tyt_din': round(max_tyt_din, 2),
        # AYT
        'max_ayt_say_net': round(max_ayt_say_net, 2),
        'max_ayt_ea_net': round(max_ayt_ea_net, 2),
        'max_ayt_soz_net': round(max_ayt_soz_net, 2),
        'max_ayt_mat': round(max_ayt_mat, 2),
        'max_ayt_geo': round(max_ayt_geo, 2),
        'max_ayt_fen_total': round(max_ayt_fen_total, 2),
        'max_ayt_fizik': round(max_ayt_fizik, 2),
        'max_ayt_kimya': round(max_ayt_kimya, 2),
        'max_ayt_biyoloji': round(max_ayt_biyoloji, 2),
        'max_ayt_edebiyat': round(max_ayt_edebiyat, 2),
        'max_ayt_tar1': round(max_ayt_tar1, 2),
        'max_ayt_cog1': round(max_ayt_cog1, 2),
        'max_ayt_tar1_cog1': round(max_ayt_tar1_cog1, 2),
        'max_ayt_ed_sos1': round(max_ayt_ed_sos1, 2),
        'max_ayt_tar2': round(max_ayt_tar2, 2),
        'max_ayt_cog2': round(max_ayt_cog2, 2),
        'max_ayt_felsefe_grubu': round(max_ayt_felsefe_grubu, 2),
        'max_ayt_dkab': round(max_ayt_dkab, 2),
        'max_ayt_sos2': round(max_ayt_sos2, 2),
        'best_fen_triatlon_parts': best_fen_triatlon_parts,
        'best_ea_balance_parts': best_ea_balance_parts,
        'best_soz_full_parts': best_soz_full_parts,
        # YDT
        'max_ydt_net': round(max_ydt_net, 2),
        # LGS
        'max_lgs_net': round(max_lgs_net, 2),
        'max_lgs_puan': round(max_lgs_puan, 1),
        'max_lgs_mat': round(max_lgs_mat, 2),
        'max_lgs_fen': round(max_lgs_fen, 2),
        'max_lgs_turkce': round(max_lgs_turkce, 2),
        'max_lgs_inkilap': round(max_lgs_inkilap, 2),
        'max_lgs_din': round(max_lgs_din, 2),
        'max_lgs_ing': round(max_lgs_ing, 2),
        # Yoklama
        'att_total': att_total,
        'att_rate': round(att_rate, 1),
        # Aylık Sezon (her ayın 1'inde sıfırlanan metrikler)
        'month_key': f'{today.year:04d}-{today.month:02d}',
        'month_label': f"{TR_MONTH_NAMES[today.month]} {today.year}",
        'month_days_remaining': max(0, (month_end - today).days),
        'month_focus_minutes': month_focus_minutes,
        'month_questions': month_questions,
        'month_discipline_units': month_full_days + (month_completed_hw * 3),
        'month_exams_count': month_exams_count,
    }


def _build_monthly_season(
    metrics: dict,
    season_medals_history: dict[str, dict],
    today_iso: str,
) -> tuple[dict, bool, list[dict]]:
    """
    Her ayın 1'inde yenilenen 4 Aylık Meydan Okuma (Sezon Görevi).
    4 görevin en az 3'ünü tamamlayan öğrenci kalıcı Ayın Sezon Şampiyonu madalyasını (+350 XP) kazanır!
    """
    month_key = metrics['month_key']
    month_label = metrics['month_label']

    def _quest(code: str, icon: str, title: str, desc: str, current: int, target: int, unit: str) -> dict:
        done = current >= target
        shown = min(target, max(0, int(current)))
        pct = 100 if done else min(99, round((shown / max(1, target)) * 100))
        return {
            'code': f'{month_key}_{code}',
            'icon': icon,
            'title': title,
            'description': desc,
            'current_value': shown,
            'target_value': target,
            'remaining_value': 0 if done else max(0, target - shown),
            'unit': unit,
            'progress_percent': pct,
            'is_completed': done,
        }

    quests = [
        _quest(
            'ODAK',
            '⏱️',
            f'{month_label} Odak Maratonu',
            'Bu ay toplam 60 saat (3.600 dk) odak sayacıyla çalış.',
            metrics['month_focus_minutes'],
            3600,
            'dk',
        ),
        _quest(
            'SORU',
            '🏹',
            f'{month_label} Soru Avcısı',
            'Bu ay çalışma planı ve ödevlerde toplam 4.000 soru çöz.',
            metrics['month_questions'],
            4000,
            'soru',
        ),
        _quest(
            'DISIPLIN',
            '🔥',
            f'{month_label} Disiplin Yıldızı',
            'Bu ay 16 disiplin puanı topla (her eksiksiz gün +1, her tam koç ödevi +3).',
            metrics['month_discipline_units'],
            16,
            'puan',
        ),
        _quest(
            'DENEME',
            '🧭',
            f'{month_label} Deneme Hamlesi',
            'Bu ay en az 6 kurumsal deneme sınavına katıl.',
            metrics['month_exams_count'],
            6,
            'deneme',
        ),
    ]

    completed_count = sum(1 for q in quests if q['is_completed'])
    already_medal = season_medals_history.get(month_key)
    medal_unlocked = bool(already_medal or completed_count >= 3)
    dirty_medal = False
    newly_minted_season: list[dict] = []

    if medal_unlocked and not already_medal:
        medal_title = f'{month_label} Sezon Şampiyonu'
        season_medals_history[month_key] = {
            'month_key': month_key,
            'title': medal_title,
            'icon': '🏅',
            'earned_at': today_iso,
            'completed_quests': completed_count,
            'xp_reward': 350,
        }
        dirty_medal = True
        newly_minted_season.append({
            'id': abs(hash(f'SEASON_{month_key}')) % 100000,
            'badge_type': f'SEASON_{month_key}',
            'title': medal_title,
            'description': f'{month_label} ayındaki sezon görevlerini başarıyla tamamladın!',
            'icon': '🏅',
            'earned_at': today_iso,
            'week_start': None,
        })

    earned_medals = sorted(
        list(season_medals_history.values()),
        key=lambda m: str(m.get('month_key') or ''),
        reverse=True,
    )

    payload = {
        'month_key': month_key,
        'month_label': month_label,
        'days_remaining': metrics['month_days_remaining'],
        'required_quests_for_medal': 3,
        'completed_quests_count': completed_count,
        'total_quests_count': len(quests),
        'season_medal_xp': 350,
        'season_medal_unlocked': medal_unlocked,
        'season_medal_title': f'{month_label} Sezon Şampiyonu',
        'quests': quests,
        'earned_medals': earned_medals,
    }
    return payload, dirty_medal, newly_minted_season


def _build_catalog(metrics: dict, unlocked_history: dict[str, str], today_iso: str) -> list[dict]:
    return build_calibrated_catalog(metrics, unlocked_history, today_iso)


def build_weekly_focus_leaderboard(scope: dict, today: date) -> dict:
    """
    Aynı kurum + şubedeki aktif öğrencilerin bu haftaki (Pazartesi–Pazar)
    toplam odak dakikalarını (`ProgramBlock.actual_duration` + `AssignmentTask.actual_duration_minutes`)
    KVKK dostu maskeli isimlerle (`Z*** K.`) sıralar.
    """
    monday = today - timedelta(days=today.weekday())
    sunday = monday + timedelta(days=6)
    me_id = scope['ogrenci'].id

    from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

    active_student_rows = list(
        OgrenciKayit.objects.select_related('ogrenci', 'sinif')
        .filter(
            kurum_id=scope['kurum_id'],
            sube_id=scope['sube_id'],
            egitim_yili_id=scope['egitim_yili_id'],
            aktif_mi=True,
            ogrenci__aktif_mi=True,
        )
        .exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
        .values(
            'ogrenci_id',
            'ogrenci__ad',
            'ogrenci__soyad',
            'sinif__ad',
        )
    )
    student_map: dict[int, dict] = {}
    for row in active_student_rows:
        sid = row['ogrenci_id']
        if sid not in student_map:
            student_map[sid] = {
                'student_id': sid,
                'ad': row['ogrenci__ad'] or '',
                'soyad': row['ogrenci__soyad'] or '',
                'classroom': row['sinif__ad'] or '',
            }

    if me_id not in student_map:
        student_map[me_id] = {
            'student_id': me_id,
            'ad': scope['ogrenci'].ad,
            'soyad': scope['ogrenci'].soyad,
            'classroom': scope['kayit'].sinif.ad if scope['kayit'].sinif else '',
        }

    all_sids = list(student_map.keys())

    # Gizlilik tercihini kontrol et (`leaderboard_opt_in=False` olan diğer öğrencileri gizle)
    opt_out_ids: set[int] = set()
    for acc in StudentPortalAccount.objects.filter(ogrenci_id__in=all_sids).only('ogrenci_id', 'preferences'):
        if isinstance(acc.preferences, dict) and acc.preferences.get('leaderboard_opt_in') is False:
            if acc.ogrenci_id != me_id:
                opt_out_ids.add(acc.ogrenci_id)

    # Anti-gaming: her öğrenci için günlük sayılan odak tavanı 540 dk (9 saat)
    daily_per_student: dict[int, dict[date, int]] = defaultdict(lambda: defaultdict(int))
    for sid, d_val, dur in ProgramBlock.objects.filter(
        day__program__student_id__in=all_sids,
        day__program__is_template=False,
        day__day_date__gte=monday,
        day__day_date__lte=sunday,
        actual_duration__gt=0,
    ).values_list('day__program__student_id', 'day__day_date', 'actual_duration'):
        d_key = _as_local_date(d_val) or today
        daily_per_student[sid][d_key] += int(dur or 0)

    for sid, upd_at, dur in AssignmentTask.objects.filter(
        lesson_block__assignment__student_id__in=all_sids,
        lesson_block__assignment__is_active=True,
        updated_at__date__gte=monday,
        updated_at__date__lte=sunday,
        actual_duration_minutes__gt=0,
    ).values_list('lesson_block__assignment__student_id', 'updated_at', 'actual_duration_minutes'):
        d_key = _as_local_date(upd_at) or today
        daily_per_student[sid][d_key] += int(dur or 0)

    scored: list[dict] = []
    for sid, info in student_map.items():
        if sid in opt_out_ids:
            continue
        mins = sum(min(v, DAILY_FOCUS_CAP_MINUTES) for v in daily_per_student.get(sid, {}).values())
        if mins <= 0 and sid != me_id:
            continue
        scored.append({
            'student_id': sid,
            'is_me': sid == me_id,
            'display_name': (
                f"{info['ad']} {info['soyad']} (Sen)".strip()
                if sid == me_id
                else _mask_peer_name(info['ad'], info['soyad'])
            ),
            'classroom': info['classroom'],
            'weekly_focus_minutes': mins,
        })

    scored.sort(key=lambda r: (-r['weekly_focus_minutes'], 0 if r['is_me'] else 1, r['student_id']))

    my_rank = 1
    my_minutes = 0
    minutes_to_overtake = None
    for idx, entry in enumerate(scored, start=1):
        entry['rank'] = idx
        if entry['is_me']:
            my_rank = idx
            my_minutes = entry['weekly_focus_minutes']
            if idx > 1:
                above_mins = scored[idx - 2]['weekly_focus_minutes']
                minutes_to_overtake = max(1, (above_mins - my_minutes) + 1)

    top_entries = scored[:10]
    if not any(e['is_me'] for e in top_entries):
        me_entry = next((e for e in scored if e['is_me']), None)
        if me_entry:
            top_entries.append(me_entry)

    # Public payload: diğer öğrencilerin gerçek `student_id` değerini bile sızdırma
    safe_rows = [
        {
            'rank': e['rank'],
            'is_me': e['is_me'],
            'display_name': e['display_name'],
            'classroom': e['classroom'],
            'weekly_focus_minutes': e['weekly_focus_minutes'],
        }
        for e in top_entries
    ]

    account: StudentPortalAccount | None = scope.get('account')
    prefs = account.preferences if (account and isinstance(account.preferences, dict)) else {}
    return {
        'scope_label': f"{scope['kayit'].sube.ad} Şubesi" if scope['kayit'].sube else 'Kampüs',
        'week_start': monday.isoformat(),
        'week_end': sunday.isoformat(),
        'daily_cap_minutes': DAILY_FOCUS_CAP_MINUTES,
        'my_rank': my_rank,
        'my_weekly_focus_minutes': my_minutes,
        'active_competitors': len(scored),
        'minutes_to_overtake_next': minutes_to_overtake,
        'opt_in': bool(prefs.get('leaderboard_opt_in', True)),
        'entries': safe_rows,
    }


MAX_ACHIEVEMENT_GOALS = 3


def _selected_achievement_goals(catalog: list[dict], codes: list[str]) -> list[dict]:
    badges_by_code = {badge['code']: badge for badge in catalog}
    return [badges_by_code[code] for code in codes if code in badges_by_code]


def build_student_achievements(
    scope: dict,
    *,
    include_leaderboard: bool = True,
    preloaded_answers: list | None = None,
    preloaded_campus: dict | None = None,
) -> dict:
    """
    Öğrencinin tam başarı profilini (50 Seviye/XP, Alanına Özel Rozetler, Kademeli Zincirler,
    Aylık Sezon Meydan Okumaları, Açılmaya En Yakın Rozet ve Şube Haftalık Odak Ligi) döndürür.
    """
    today = timezone.localtime(timezone.now(), ISTANBUL).date()
    today_iso = today.isoformat()
    account: StudentPortalAccount | None = scope.get('account')
    prefs = dict(account.preferences) if (account and isinstance(account.preferences, dict)) else {}
    unlocked_history = (
        dict(prefs.get('unlocked_portal_badges'))
        if isinstance(prefs.get('unlocked_portal_badges'), dict)
        else {}
    )
    season_medals_history = (
        dict(prefs.get('monthly_season_medals'))
        if isinstance(prefs.get('monthly_season_medals'), dict)
        else {}
    )

    metrics = _collect_raw_metrics(
        scope,
        today,
        preloaded_answers=preloaded_answers,
        preloaded_campus=preloaded_campus,
    )
    catalog = _build_catalog(metrics, unlocked_history, today_iso)
    monthly_season, dirty_season, newly_minted_season = _build_monthly_season(
        metrics, season_medals_history, today_iso,
    )

    newly_minted: list[dict] = list(newly_minted_season)
    dirty_prefs = dirty_season
    for item in catalog:
        if item['is_unlocked'] and item['code'] not in unlocked_history:
            unlocked_history[item['code']] = item['earned_at'] or today_iso
            dirty_prefs = True
            newly_minted.append({
                'id': abs(hash(item['code'])) % 100000,
                'badge_type': item['code'],
                'title': item['title'],
                'description': item['description'],
                'icon': item['icon'],
                'earned_at': item['earned_at'] or today_iso,
                'week_start': None,
            })

    if dirty_prefs and account is not None:
        prefs['unlocked_portal_badges'] = unlocked_history
        prefs['monthly_season_medals'] = season_medals_history
        account.preferences = prefs
        account.save(update_fields=['preferences', 'updated_at'])

    unlocked_items = [b for b in catalog if b['is_unlocked']]
    locked_items = [b for b in catalog if not b['is_unlocked']]
    active_locked_items = [b for b in locked_items if b.get('is_active_tier', True)]

    # Açılmaya en yakın kilitli rozet: yalnızca aktif sıradaki kademelerden seçilir!
    candidate_pool = active_locked_items or locked_items
    closest_locked = None
    if candidate_pool:
        closest_locked = sorted(
            candidate_pool,
            key=lambda b: (-b['progress_percent'], -b['xp_reward']),
        )[0]

    # Toplam XP (100 Seviye kalibrasyonu + günlük 540 dk anti-gaming tavanı)
    badge_xp = sum(int(b['xp_reward']) for b in unlocked_items)
    season_xp = sum(int(m.get('xp_reward') or 350) for m in season_medals_history.values())
    activity_xp = (
        int(metrics.get('capped_focus_minutes', metrics['total_focus_minutes'])) * 1
        + int(metrics['completed_blocks_count']) * 15
        + int(metrics['completed_hw_count']) * 45
        + int(metrics['exam_count']) * 40
        + (int(metrics['total_season_questions']) // 25)
    )
    level_info = _resolve_level_and_rank(badge_xp + season_xp + activity_xp)

    pinned_code = prefs.get('pinned_badge_code')
    pinned_badge = next(
        (b for b in unlocked_items if b['code'] == pinned_code),
        unlocked_items[0] if unlocked_items else None,
    )

    track = metrics['track']
    active_view_count = sum(1 for b in catalog if b['is_unlocked'] or b.get('is_active_tier', True))
    rest_weekday = int(metrics.get('rest_weekday', 0))
    season_passport = build_four_season_passport(metrics, today)
    subject_tags = sorted(
        {b['subject_tag'] for b in catalog if b.get('subject_tag')},
        key=lambda s: s.lower(),
    )

    return {
        'level': level_info,
        'student_track': track,
        'monthly_season': monthly_season,
        'season_passport': season_passport,
        'exam_marathon': {
            'current': int(metrics['exam_count']),
            'target': 100,
            'percent': min(100, round((int(metrics['exam_count']) / 100) * 100)),
        },
        'campus_rhythm': {
            'rest_weekday': rest_weekday,
            'rest_weekday_label': TR_WEEKDAY_NAMES.get(rest_weekday, 'Pazartesi'),
            'daily_focus_cap_minutes': DAILY_FOCUS_CAP_MINUTES,
            'monthly_freeze_allowance': 2,
        },
        'subject_tags': subject_tags,
        'summary': {
            'unlocked_count': len(unlocked_items),
            'total_count': len(catalog),
            'active_view_count': active_view_count,
            'completion_percent': round((len(unlocked_items) / max(1, len(catalog))) * 100),
            'streak_days': metrics['streak_days'],
            'best_streak': metrics['best_streak'],
            'total_focus_minutes': metrics['total_focus_minutes'],
            'total_season_questions': metrics['total_season_questions'],
            'season_medals_count': len(season_medals_history),
        },
        'pinned_badge': pinned_badge,
        'closest_target': closest_locked,
        'selected_goals': _selected_achievement_goals(
            catalog, account.achievement_goal_codes if account else [],
        ),
        'newly_unlocked': newly_minted,
        'categories': [
            {'code': 'all', 'label': 'Tüm Rozetler'},
            {'code': 'track_exam', 'label': track['tab_label']},
            {'code': 'streak', 'label': 'İstikrar & Seri'},
            {'code': 'focus', 'label': 'Odak & Soru Maratonu'},
            {'code': 'homework', 'label': 'Koç Ödev & 3K'},
            {'code': 'exam', 'label': 'Sınav Strateji & Kürsü'},
        ],
        'badges': catalog,
        'leaderboard': build_weekly_focus_leaderboard(scope, today) if include_leaderboard else None,
    }


@transaction.atomic
def update_student_achievement_preferences(
    scope: dict,
    *,
    pinned_badge_code: str | None = None,
    leaderboard_opt_in: bool | None = None,
    goal_change: tuple[str, str] | None = None,
) -> dict:
    account: StudentPortalAccount = scope['account']
    if goal_change is not None:
        account = StudentPortalAccount.objects.select_for_update().get(pk=account.pk)
        goal_scope = {**scope, 'account': account}
        action, code = goal_change
        bundle = build_student_achievements(goal_scope)
        goals = [badge['code'] for badge in bundle['selected_goals']]
        if action == 'remove':
            goals = [selected for selected in goals if selected != code]
        elif code not in goals:
            eligible = any(
                badge['code'] == code and not badge['is_unlocked']
                and badge.get('is_active_tier', True)
                for badge in bundle['badges']
            )
            if not eligible:
                raise StudentPortalError(
                    'invalid_goal', 'Sıradaki açık hedef kademelerinden birini seç.', 400,
                )
            if len(goals) >= MAX_ACHIEVEMENT_GOALS:
                raise StudentPortalError(
                    'goal_limit', 'En fazla üç rozet hedefi takip edebilirsin.', 400,
                )
            goals.append(code)
        account.achievement_goal_codes = goals
        account.save(update_fields=['achievement_goal_codes'])
        bundle['selected_goals'] = _selected_achievement_goals(bundle['badges'], goals)
        return bundle

    prefs = dict(account.preferences) if isinstance(account.preferences, dict) else {}

    if pinned_badge_code is not None:
        clean_code = str(pinned_badge_code).strip()
        if clean_code:
            current_bundle = build_student_achievements(scope, include_leaderboard=False)
            unlocked_codes = {
                b['code'] for b in current_bundle['badges'] if b['is_unlocked']
            }
            if clean_code not in unlocked_codes:
                raise StudentPortalError(
                    'badge_locked',
                    'Yalnızca kilidini açtığın bir rozeti profiline iğneleyebilirsin.',
                    400,
                )
            prefs['pinned_badge_code'] = clean_code
        else:
            prefs.pop('pinned_badge_code', None)

    if leaderboard_opt_in is not None:
        prefs['leaderboard_opt_in'] = bool(leaderboard_opt_in)

    account.preferences = prefs
    account.save(update_fields=['preferences', 'updated_at'])
    return build_student_achievements(scope, include_leaderboard=True)


def build_coach_student_achievements_preview(coach_user, student_id: int) -> dict:
    """
    Koçun `Student360` ekranında öğrencinin 50 seviyeli rütbesini, alan kulvarını,
    aylık sezon görev ilerlemesini ve kazandığı rozetleri görmesi için salt-okunur özet üretir.
    """
    if not user_can_access_student(coach_user, student_id):
        raise StudentPortalError('forbidden', 'Bu öğrenciye erişim yetkiniz yok.', 403)

    ogrenci = Ogrenci.objects.filter(pk=student_id).first()
    if ogrenci is None:
        raise StudentPortalError('not_found', 'Öğrenci bulunamadı.', 404)

    kayit = (
        OgrenciKayit.objects.select_related(
            'kurum', 'sube', 'egitim_yili', 'sinif', 'sinif__alan', 'sinif__sinif_seviyesi', 'alan', 'sinif_seviyesi',
        )
        .filter(ogrenci_id=ogrenci.id, aktif_mi=True)
        .order_by('-egitim_yili__aktif_mi', '-id')
        .first()
    )
    if kayit is None:
        return {
            'has_data': False,
            'level': _resolve_level_and_rank(0),
            'unlocked_badges': [],
            'closest_target': None,
        }

    account = StudentPortalAccount.objects.filter(ogrenci_id=ogrenci.id).first()
    synthetic_scope = {
        'ogrenci': ogrenci,
        'kayit': kayit,
        'account': account,
        'kurum_id': kayit.kurum_id,
        'sube_id': kayit.sube_id,
        'egitim_yili_id': kayit.egitim_yili_id,
        'term': None,
    }
    bundle = build_student_achievements(synthetic_scope, include_leaderboard=False)
    unlocked = sorted(
        [b for b in bundle['badges'] if b['is_unlocked']],
        key=lambda b: -int(b.get('xp_reward') or 0),
    )
    return {
        'has_data': True,
        'level': bundle['level'],
        'student_track': bundle['student_track'],
        'monthly_season': {
            'month_label': bundle['monthly_season']['month_label'],
            'completed_quests_count': bundle['monthly_season']['completed_quests_count'],
            'total_quests_count': bundle['monthly_season']['total_quests_count'],
            'season_medal_unlocked': bundle['monthly_season']['season_medal_unlocked'],
        },
        'summary': bundle['summary'],
        'pinned_badge': bundle['pinned_badge'],
        'unlocked_badges': unlocked[:8],
        'closest_target': bundle['closest_target'],
    }
