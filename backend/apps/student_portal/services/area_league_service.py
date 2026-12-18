"""Aylık kurum ve alan sıralaması. Diğer öğrencilerin faaliyet dökümü paylaşılmaz."""
from collections import defaultdict
from datetime import timedelta
from statistics import mean

from django.db.models import F, Max, OuterRef, Q, Subquery
from django.db.models.functions import Coalesce, TruncDate
from django.utils import timezone
from django.utils.crypto import salted_hmac

from apps.coaching.assignment_manual.models import ManualAssignment
from apps.coaching.olcme_degerlendirme.models import ExamParticipant, StudentAnswer
from apps.coaching.olcme_degerlendirme.views.analysis_views import _fold_tr, _normalize_alan_kodu
from apps.coaching.study_program.models import ProgramBlock
from apps.ogrenci.domain.models import OgrenciKayit
from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

from ..auth import ISTANBUL
from .achievement_service import TR_MONTH_NAMES, _as_local_date, _ayt_area_net
from .exam_service import PUBLISHED_EXAM_STATUSES


TRACK_LABELS = {
    'SAYISAL': 'Sayısal',
    'ESIT_AGIRLIK': 'Eşit Ağırlık',
    'SOZEL': 'Sözel',
    'DIL': 'Dil',
}
POINT_LIMITS = {'exam': 200, 'growth': 300, 'homework': 200, 'plan': 300}

DIVISIONS = (
    (0, 'bronz', 'Bronz Klasmanı', '🥉', 'Gümüş Klasmanı'),
    (200, 'gumus', 'Gümüş Klasmanı', '🥈', 'Altın Klasmanı'),
    (400, 'altin', 'Altın Klasmanı', '🥇', 'Elmas Klasmanı'),
    (620, 'elmas', 'Elmas Klasmanı', '💎', 'Şampiyonlar Klasmanı'),
    (800, 'sampiyonlar', 'Şampiyonlar Klasmanı', '👑', None),
)


def _resolve_division(points: int, rank: int | None, total_entries: int) -> dict:
    code, label, icon, next_label = 'bronz', 'Bronz Klasmanı', '🥉', 'Gümüş Klasmanı'
    next_threshold = 200
    for idx, (min_pts, d_code, d_label, d_icon, d_next) in enumerate(DIVISIONS):
        if points >= min_pts:
            code, label, icon, next_label = d_code, d_label, d_icon, d_next
            next_threshold = DIVISIONS[idx + 1][0] if idx + 1 < len(DIVISIONS) else min_pts

    promo_cutoff = max(1, round(total_entries * 0.25)) if total_entries > 0 else 1
    demote_start = (
        total_entries - max(1, round(total_entries * 0.20)) + 1
        if total_entries >= 5
        else None
    )
    zone = 'safe'
    if rank is not None and total_entries > 0:
        if rank <= promo_cutoff:
            zone = 'promotion'
        elif demote_start is not None and rank >= demote_start:
            zone = 'demotion'

    return {
        'code': code,
        'label': label,
        'icon': icon,
        'next_label': next_label,
        'points_to_next_division': max(0, next_threshold - points) if next_label else 0,
        'zone': zone,
        'promotion_cutoff_rank': promo_cutoff,
        'demotion_start_rank': demote_start,
    }


def _registration_track(registration):
    for alan in (registration.alan, registration.sinif.alan if registration.sinif_id else None):
        if alan is None:
            continue
        for value in (alan.kod, alan.ad):
            compact = ''.join(char for char in _fold_tr(value or '') if char.isalnum())
            if compact in ('dil', 'yabancidil', 'ydt'):
                return 'DIL'
            code = _normalize_alan_kodu(value)
            if code:
                return code
    return None


def _is_visible(account):
    if account.area_league_opt_in is not None:
        return account.area_league_opt_in
    prefs = account.preferences if isinstance(account.preferences, dict) else {}
    return prefs.get('leaderboard_opt_in') is not False


def _monthly_exams(scope, registrations, today, now, track):
    participant_day = ExamParticipant.objects.filter(
        exam_id=OuterRef('session__exam_id'),
        student_id=OuterRef('student_id'),
        exam_session__session_date__isnull=False,
    ).order_by('-id').values('exam_session__session_date')[:1]
    eligible = StudentAnswer.objects.filter(
        student_id__in=registrations,
        session__status='COMPLETED',
        session__exam__kurum_id=scope['kurum_id'],
        session__exam__egitim_yili_id=scope['egitim_yili_id'],
        session__exam__exam_type__in=('YKS_TYT', 'YKS_AYT'),
        session__exam__status__in=PUBLISHED_EXAM_STATUSES,
        session__exam__is_active=True,
    ).filter(
        Q(session__exam__result_publish_date__isnull=True)
        | Q(session__exam__result_publish_date__lte=now),
    )
    latest = eligible.order_by().values('student_id', 'session__exam_id').annotate(
        last_id=Max('id'),
    ).values('last_id')
    answers = eligible.filter(id__in=latest).annotate(
        result_day=Coalesce(
            Subquery(participant_day), F('session__exam__exam_date'),
            TruncDate('created_at', tzinfo=ISTANBUL),
        ),
    ).filter(result_day__lte=today).select_related(
        'session__exam',
    ).prefetch_related('section_scores__section').order_by('result_day', 'session__exam_id')

    series = defaultdict(lambda: {'YKS_TYT': [], 'YKS_AYT': []})
    for answer in answers.iterator(chunk_size=500):
        exam = answer.session.exam
        if exam.sube_id is not None and exam.sube_id != registrations[answer.student_id].sube_id:
            continue
        if exam.exam_type == 'YKS_TYT':
            questions = answer.total_correct + answer.total_wrong + answer.total_empty
            if questions != 120:
                continue
            net = float(answer.total_net)
        else:
            net = _ayt_area_net(answer.section_scores.all(), track)
            if net is None:
                continue
        series[answer.student_id][exam.exam_type].append((answer.result_day, net))
    return series


def _tier_points(value, thresholds, scores):
    return max((points for threshold, points in zip(thresholds, scores) if value >= threshold), default=0)


def _exam_points(series, month_start, track):
    performance = development = participation = 0
    for exam_type, results in series.items():
        monthly = [net for day, net in results if day >= month_start]
        if not monthly:
            continue
        thresholds = (30, 55, 75, 95) if exam_type == 'YKS_TYT' else (20, 35, 55, 70)
        multiplier = 2 if track == 'DIL' else 1
        performance += multiplier * _tier_points(max(monthly), thresholds, (20, 45, 70, 100))
        participation += len(monthly)
        if len(results) >= 6 and len(monthly) >= 3:
            baseline = mean(net for _, net in results[:3])
            first_window_end = max(6, len(results) - len(monthly) + 3)
            growth = max(
                mean(net for _, net in results[end - 3:end]) - baseline
                for end in range(first_window_end, len(results) + 1)
            )
            development += multiplier * _tier_points(growth, (3, 6, 10, 15), (25, 55, 85, 120))
    return performance, min(300, development + min(participation, 8) * 15)


def _homework_points(student_ids, month_start, now):
    assignments = ManualAssignment.objects.filter(
        student_id__in=student_ids, is_active=True, due_date__date__gte=month_start,
        due_date__date__lte=now.astimezone(ISTANBUL).date(),
    ).exclude(
        status__in=(ManualAssignment.Status.DRAFT, ManualAssignment.Status.CANCELLED),
    ).exclude(non_submission_reason='CONTROL_NOT_POSSIBLE').filter(
        Q(due_date__lte=now) | Q(status=ManualAssignment.Status.COMPLETED),
    ).values_list('student_id', 'status', 'completion_percent', 'completed_date', 'due_date', 'non_submission_reason')
    totals = defaultdict(lambda: [0, 0, 0])
    for student_id, status, percent, completed_at, due_at, reason in assignments.iterator():
        counts = totals[student_id]
        counts[0] += 1
        if status == ManualAssignment.Status.COMPLETED and not reason and percent >= 90 and completed_at:
            counts[1] += 1
            counts[2] += completed_at <= due_at
    return {
        student: round(100 * complete / total) + round(100 * on_time / total)
        for student, (total, complete, on_time) in totals.items()
    }


def _plan_points(student_ids, month_start, today):
    blocks = ProgramBlock.objects.filter(
        day__program__student_id__in=student_ids,
        day__program__is_template=False,
        day__program__week_end__gte=month_start,
        day__program__week_end__lt=today,
    ).exclude(
        source_assignment__status=ManualAssignment.Status.CANCELLED,
    ).exclude(
        source_assignment__non_submission_reason='CONTROL_NOT_POSSIBLE',
    ).values_list(
        'day__program__student_id', 'day__program_id', 'day__program__week_end',
        'question_count', 'is_completed', 'completed_at',
    )
    plans = defaultdict(lambda: defaultdict(lambda: [0, 0, 0, 0]))
    for student, program, week_end, questions, completed, completed_at in blocks.iterator():
        counts = plans[student][program]
        done = completed and (completed_at is None or _as_local_date(completed_at) <= week_end)
        counts[0] += 1
        counts[1] += done
        counts[2] += questions
        counts[3] += questions if done else 0
    points = {}
    for student, programs in plans.items():
        weeks = list(programs.values())
        plan_rate = mean(done / total for total, done, _, _ in weeks)
        question_rates = [solved / target for _, _, target, solved in weeks if target]
        points[student] = round(200 * plan_rate) + round(100 * mean(question_rates or [0]))
    return points


def build_area_league(scope):
    now = timezone.now()
    today = timezone.localtime(now, ISTANBUL).date()
    month_start = today.replace(day=1)
    next_month = (month_start + timedelta(days=32)).replace(day=1)
    track = _registration_track(scope['kayit'])
    account = scope['account']
    me = scope['ogrenci'].id
    response = {
        'track_label': TRACK_LABELS.get(track),
        'month_label': f'{TR_MONTH_NAMES[today.month]} {today.year}',
        'days_left': (next_month - today).days,
        'opt_in': _is_visible(account),
        'point_limits': POINT_LIMITS,
        'my_points': dict.fromkeys(POINT_LIMITS, 0),
        'my_rank': None,
        'points_to_next_rank': None,
        'division': _resolve_division(0, None, 0),
        'weekly_stars': [],
        'nearby': [],
        'entries': [],
    }
    if track is None:
        return response

    roster = OgrenciKayit.objects.filter(
        kurum_id=scope['kurum_id'],
        egitim_yili_id=scope['egitim_yili_id'],
        aktif_mi=True,
        ogrenci__kurum_id=scope['kurum_id'],
        ogrenci__aktif_mi=True,
        ogrenci__portal_account__kurum_id=scope['kurum_id'],
        ogrenci__portal_account__is_enabled=True,
    ).exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE).select_related(
        'alan', 'sinif__alan', 'ogrenci__portal_account',
    )
    visible = {
        row.ogrenci_id: row for row in roster
        if _registration_track(row) == track and _is_visible(row.ogrenci.portal_account)
    }
    registrations = {**visible, me: scope['kayit']}
    exams = _monthly_exams(scope, registrations, today, now, track)
    homework = _homework_points(registrations, month_start, now)
    plan = _plan_points(registrations, month_start, today)
    scores = {}
    for student in registrations:
        exam, growth = _exam_points(exams.get(student, {}), month_start, track)
        scores[student] = {
            'exam': exam, 'growth': growth,
            'homework': homework.get(student, 0), 'plan': plan.get(student, 0),
        }
    response['my_points'] = scores[me]

    ranked = []
    for student in visible:
        points = sum(scores[student].values())
        if points <= 0:
            continue
        token = salted_hmac(
            'student-portal-area-league', f"{scope['kurum_id']}:{month_start}:{student}", algorithm='sha256',
        ).hexdigest()[:10].upper()
        ranked.append((points, token, student == me))
    ranked.sort(key=lambda row: (-row[0], row[1]))

    rank = 0
    previous_points = None
    my_index = None
    entries = response['entries']
    for index, (points, token, is_me) in enumerate(ranked):
        if points != previous_points:
            rank = index + 1
        previous_points = points
        entries.append({
            'rank': rank, 'label': 'Sen' if is_me else f'Öğrenci {token}',
            'points': points, 'is_me': is_me,
        })
        if is_me:
            my_index = index
            response['my_rank'] = rank
            if rank > 1:
                response['points_to_next_rank'] = entries[rank - 2]['points'] - points + 1
    if my_index is not None:
        response['nearby'] = entries[max(0, my_index - 2):my_index + 3]

    my_total_points = sum(response['my_points'].values())
    response['division'] = _resolve_division(my_total_points, response['my_rank'], len(entries))

    # Ayın / Haftanın 4 Yıldızı (KVKK uyumlu maskeli rumuzlarla çok boyutlu rekabet)
    kurum_id = scope['kurum_id']
    token_for = {
        sid: (
            'Sen'
            if sid == me
            else 'Öğrenci ' + salted_hmac(
                'student-portal-area-league',
                f'{kurum_id}:{month_start}:{sid}',
                algorithm='sha256',
            ).hexdigest()[:10].upper()
        )
        for sid in visible
    }
    stars = []
    if entries:
        top_entry = entries[0]
        stars.append({
            'code': 'overall_leader',
            'icon': '👑',
            'title': 'Lig Lideri',
            'label': top_entry['label'],
            'metric': f"{top_entry['points']} puan",
            'is_me': top_entry['is_me'],
        })

    best_net_student = None
    best_net_val = 0.0
    best_jump_student = None
    best_jump_val = 0.0
    for sid in visible:
        s_exams = exams.get(sid, {})
        for _, res_list in s_exams.items():
            monthly_nets = [n for d, n in res_list if d >= month_start]
            if monthly_nets:
                mx = max(monthly_nets)
                if mx > best_net_val:
                    best_net_val = mx
                    best_net_student = sid
            if len(res_list) >= 2:
                for (d0, n0), (d1, n1) in zip(res_list, res_list[1:]):
                    if d1 >= month_start and (n1 - n0) > best_jump_val:
                        best_jump_val = round(n1 - n0, 2)
                        best_jump_student = sid

    if best_net_student is not None and best_net_val > 0:
        stars.append({
            'code': 'net_leader',
            'icon': '🥇',
            'title': 'Ayın Net Lideri',
            'label': token_for[best_net_student],
            'metric': f'{round(best_net_val, 2)} net',
            'is_me': best_net_student == me,
        })
    if best_jump_student is not None and best_jump_val >= 2.0:
        stars.append({
            'code': 'biggest_jump',
            'icon': '🚀',
            'title': 'Ayın Sıçrayışı',
            'label': token_for[best_jump_student],
            'metric': f'+{best_jump_val} net',
            'is_me': best_jump_student == me,
        })

    best_disc_sid = max(
        visible,
        key=lambda sid: scores[sid]['homework'] + scores[sid]['plan'],
        default=None,
    )
    if best_disc_sid is not None and (scores[best_disc_sid]['homework'] + scores[best_disc_sid]['plan']) > 0:
        disc_pts = scores[best_disc_sid]['homework'] + scores[best_disc_sid]['plan']
        stars.append({
            'code': 'discipline_star',
            'icon': '🔥',
            'title': 'Disiplin Yıldızı',
            'label': token_for[best_disc_sid],
            'metric': f'{disc_pts} puan',
            'is_me': best_disc_sid == me,
        })

    response['weekly_stars'] = stars
    return response
