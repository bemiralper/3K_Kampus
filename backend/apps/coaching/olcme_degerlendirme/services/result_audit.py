"""DAT sonuç oturumu sağlık denetimi ve yoklama çapraz kontrol servisi.

Tamamen salt okunur çalışır; veritabanında değişiklik yapmaz.
Tespit edilen durumlar:
  - absent_with_result : Katılımcı listesinde 'absent' ama DAT'ta sonucu var
  - unlisted           : Öğrenci eşleşmiş ama katılımcı listesinde yok
  - missing_present    : Katılımcı listesinde 'present' ama DAT'ta sonucu yok
  - duplicate_raw      : Aynı TC veya öğrenci no oturumda birden fazla satırda
  - booklet_suspect    : Diğer kitapçık (A↔B) ile net anlamlı derecede yüksek
  - low_fill           : Soruların <= %15'i işaretlenmiş
  - single_choice      : >=10 cevap verilmiş ve >=%80'i aynı şık
  - invalid_chars      : A–E ve geçerli boş karakterler dışı işaretleme var
  - weak_match         : Yalnız isim benzerliğiyle <0.85 skorlu eşleşme
"""
from __future__ import annotations

from collections import Counter, defaultdict

from ..models import AnswerKey, ExamParticipant, StudentAnswer

VALID_ANSWERS = {'A', 'B', 'C', 'D', 'E'}
VALID_EMPTY = {'', ' ', '*', '.', '0'}
BOOKLET_DIFF_MIN = 8.0
LOW_FILL_RATIO = 0.15
SINGLE_CHOICE_MIN_ANSWERED = 10
SINGLE_CHOICE_RATIO = 0.80
WEAK_MATCH_THRESHOLD = 0.85


def _build_scoring_maps(exam):
    from .booklet_align import align_b_question_numbers, forget_prefetched_items

    a_key = AnswerKey.primary_for(exam)
    if a_key is None or not a_key.items.exists():
        a_key = max(
            AnswerKey.objects.filter(exam=exam).prefetch_related('items'),
            key=lambda k: k.items.count(),
            default=None,
        )
    if a_key is None:
        return None

    align_b_question_numbers(exam)
    forget_prefetched_items(a_key)

    sections = list(exam.sections.filter(is_sub_section=False).order_by('order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('order'))
    parent_offset = {sec.id: sec.question_start for sec in sections}
    sub_to_parent = {
        sec.id: sec.parent_section_id
        for sec in sub_sections
        if sec.parent_section_id
    }

    correct_a = {}
    b_to_a = {}
    for item in a_key.items.all():
        correct_a[item.question_number] = {
            'answer': item.correct_answer,
            'is_cancelled': item.is_cancelled,
            'section_id': item.section_id,
        }
        if item.b_question_number is not None:
            offset = parent_offset.get(sub_to_parent.get(item.section_id, item.section_id))
            if offset is not None:
                b_to_a[offset + item.b_question_number - 1] = item.question_number

    correct_b = {}
    b_key = AnswerKey.objects.filter(exam=exam, booklet='B').prefetch_related('items').first()
    if b_key:
        for item in b_key.items.all():
            correct_b[item.question_number] = {
                'answer': item.correct_answer,
                'is_cancelled': item.is_cancelled,
                'section_id': item.section_id,
            }

    return {
        'sections': sections,
        'sub_sections': sub_sections,
        'correct_a': correct_a,
        'correct_b': correct_b,
        'b_to_a': b_to_a,
        'has_b': bool(b_to_a) or bool(correct_b),
    }


def _answers_raw_from_dict(answers_dict: dict, total_questions: int) -> str:
    chars = []
    for q in range(1, total_questions + 1):
        ch = (answers_dict or {}).get(str(q), '')
        chars.append(str(ch)[0] if ch else ' ')
    return ''.join(chars)


def audit_session(exam, session) -> dict:
    """Oturumdaki tüm DAT satırlarını kalite ve yoklama açısından denetler."""
    from ..views.result_views import _score_answers, exam_question_span

    sections = list(exam.sections.filter(is_sub_section=False).order_by('order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('order'))
    total_questions = exam_question_span(sections, sub_sections)

    answers = list(
        StudentAnswer.objects
        .filter(session=session)
        .select_related('student')
        .order_by('raw_student_id', 'id')
    )

    participants = list(
        ExamParticipant.objects
        .filter(exam=exam)
        .select_related('student', 'room', 'sinif_seviyesi')
    )
    participant_by_student: dict[int, ExamParticipant] = {}
    for p in participants:
        # Çoklu oturumlu sınavda 'present' varsa tercih et
        prev = participant_by_student.get(p.student_id)
        if prev is None or (prev.attendance != 'present' and p.attendance == 'present'):
            participant_by_student[p.student_id] = p

    # Mükerrer ham kimlik tespiti (boş olmayan değerler)
    tc_counts: Counter[str] = Counter()
    id_counts: Counter[str] = Counter()
    for sa in answers:
        tc = (sa.raw_tc_kimlik or '').strip()
        rid = (sa.raw_student_id or '').strip().lstrip('0')
        if tc and tc != '0':
            tc_counts[tc] += 1
        if rid:
            id_counts[rid] += 1

    # Kitapçık karşılaştırma haritası (A↔B) — yalnız 2+ kitapçıklı ve B anahtarlı sınavlarda
    scoring_maps = None
    can_check_booklet = (
        exam.booklet_type in ('AB', 'ABCD')
        and not session.numeric_dat_file
        and total_questions > 0
    )
    if can_check_booklet:
        scoring_maps = _build_scoring_maps(exam)
        if scoring_maps and not scoring_maps['has_b']:
            scoring_maps = None

    row_flags: dict[str, list[str]] = {}
    booklet_suspects: list[dict] = []
    invalid_char_details: dict[str, int] = {}
    matched_student_ids: set[int] = set()

    counts = {
        'absent_with_result': 0,
        'unlisted': 0,
        'missing_present': 0,
        'duplicate_raw': 0,
        'booklet_suspect': 0,
        'low_fill': 0,
        'single_choice': 0,
        'invalid_chars': 0,
        'weak_match': 0,
        'booklet_auto': 0,
        'unmatched': 0,
    }

    for sa in answers:
        flags: list[str] = []
        if sa.student_id:
            matched_student_ids.add(sa.student_id)
            p = participant_by_student.get(sa.student_id)
            if p is None and participants:
                flags.append('unlisted')
                counts['unlisted'] += 1
            elif p is not None and p.attendance == 'absent':
                flags.append('absent_with_result')
                counts['absent_with_result'] += 1
        else:
            counts['unmatched'] += 1

        if sa.booklet_auto_detected:
            counts['booklet_auto'] += 1

        if sa.student_id and sa.match_method == 'name' and (sa.match_score or 0.0) < WEAK_MATCH_THRESHOLD:
            flags.append('weak_match')
            counts['weak_match'] += 1

        tc = (sa.raw_tc_kimlik or '').strip()
        rid = (sa.raw_student_id or '').strip().lstrip('0')
        if (tc and tc_counts[tc] > 1) or (rid and id_counts[rid] > 1):
            flags.append('duplicate_raw')
            counts['duplicate_raw'] += 1

        # Cevap kalitesi: geçersiz karakter, doluluk oranı, tek şık yoğunluğu
        ans_dict = sa.answers if isinstance(sa.answers, dict) else {}
        choice_counter: Counter[str] = Counter()
        invalid_n = 0
        for raw_val in ans_dict.values():
            ch = str(raw_val or '').upper().strip()
            if ch in VALID_ANSWERS:
                choice_counter[ch] += 1
            elif ch in VALID_EMPTY:
                continue
            else:
                invalid_n += 1

        answered_n = sum(choice_counter.values())
        if invalid_n > 0:
            flags.append('invalid_chars')
            counts['invalid_chars'] += 1
            invalid_char_details[str(sa.id)] = invalid_n

        if total_questions > 0 and answered_n / total_questions <= LOW_FILL_RATIO:
            flags.append('low_fill')
            counts['low_fill'] += 1

        if answered_n >= SINGLE_CHOICE_MIN_ANSWERED:
            top_ch, top_n = choice_counter.most_common(1)[0]
            if top_n / answered_n >= SINGLE_CHOICE_RATIO:
                flags.append('single_choice')
                counts['single_choice'] += 1

        # Kitapçık şüphesi: mevcut A ise B ile, B ise A ile net farkını hesapla
        if scoring_maps and sa.booklet in ('A', 'B'):
            alt_booklet = 'B' if sa.booklet == 'A' else 'A'
            raw_str = _answers_raw_from_dict(ans_dict, total_questions)
            _, _, _, alt_totals = _score_answers(
                raw_str, total_questions, alt_booklet,
                scoring_maps['correct_a'], scoring_maps['b_to_a'], scoring_maps['correct_b'],
                scoring_maps['sections'], exam.wrong_answer_count,
                scoring_maps['sub_sections'], exam.per_section_penalty,
            )
            cur_net = float(sa.total_net)
            alt_net = float(alt_totals[3])
            diff = round(alt_net - cur_net, 2)
            if diff >= BOOKLET_DIFF_MIN:
                flags.append('booklet_suspect')
                counts['booklet_suspect'] += 1
                booklet_suspects.append({
                    'answer_id': sa.id,
                    'student_name': f'{sa.student.ad} {sa.student.soyad}' if sa.student else (sa.raw_student_name or sa.raw_student_id or 'Adsız'),
                    'current_booklet': sa.booklet,
                    'suggested_booklet': alt_booklet,
                    'current_net': cur_net,
                    'suggested_net': alt_net,
                    'diff': diff,
                })

        if flags:
            row_flags[str(sa.id)] = flags

    # Yoklamada "Geldi" (present) işaretli ama bu oturumda sonucu olmayan öğrenciler
    missing_present: list[dict] = []
    if participants:
        for p in participants:
            if p.attendance == 'present' and p.student_id not in matched_student_ids:
                stu = p.student
                missing_present.append({
                    'student_id': p.student_id,
                    'full_name': f'{stu.ad} {stu.soyad}'.strip() if stu else f'#{p.student_id}',
                    'okul_no': getattr(stu, 'okul_no', '') or '',
                    'room_name': p.room.name if p.room else '',
                    'seat_no': p.seat_no,
                })
        missing_present.sort(key=lambda x: (x['room_name'], x['seat_no'] or 9999, x['full_name']))
        counts['missing_present'] = len(missing_present)

    issue_row_count = len(row_flags)
    total_warnings = sum(
        counts[k]
        for k in (
            'absent_with_result',
            'unlisted',
            'missing_present',
            'duplicate_raw',
            'booklet_suspect',
            'low_fill',
            'single_choice',
            'invalid_chars',
            'weak_match',
        )
    )

    return {
        'session_id': session.id,
        'total_rows': len(answers),
        'total_questions': total_questions,
        'has_roster': bool(participants),
        'issue_row_count': issue_row_count,
        'total_warnings': total_warnings,
        'can_realign': bool(session.dat_file and not session.numeric_dat_file and session.field_mappings),
        'counts': counts,
        'row_flags': row_flags,
        'booklet_suspects': booklet_suspects,
        'invalid_char_details': invalid_char_details,
        'missing_present': missing_present[:120],
        'missing_present_truncated': len(missing_present) > 120,
    }


def build_optical_sheet(exam, sa: StudentAnswer) -> dict:
    """Tek bir StudentAnswer satırı için bölüm bazlı sanal optik form döndürür."""
    from ..views.result_views import exam_question_span

    sections = list(exam.sections.filter(is_sub_section=False).order_by('question_start', 'order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('question_start', 'order'))
    total_questions = exam_question_span(sections, sub_sections)

    sub_by_parent: dict[int, list] = defaultdict(list)
    for sub in sub_sections:
        if sub.parent_section_id:
            sub_by_parent[sub.parent_section_id].append(sub)

    display_sections = []
    for main in sections:
        subs = sub_by_parent.get(main.id)
        if subs:
            display_sections.extend(sorted(subs, key=lambda x: x.question_start))
        else:
            display_sections.append(main)

    ans_dict = sa.answers if isinstance(sa.answers, dict) else {}
    comp_dict = sa.comparison if isinstance(sa.comparison, dict) else {}
    scores_by_sec = {ss.section_id: ss for ss in sa.section_scores.all()}

    sheet_sections = []
    for sec in display_sections:
        items = []
        sec_correct = sec_wrong = sec_empty = sec_cancelled = 0
        for q_no in range(sec.question_start, sec.question_end + 1):
            key = str(q_no)
            comp = comp_dict.get(key) or {}
            given = str(comp.get('given', ans_dict.get(key, '')) or '').upper().strip()
            correct = str(comp.get('correct', '') or '').upper().strip()
            result = str(comp.get('result', '') or '')
            if not result:
                result = 'empty' if (not given or given in VALID_EMPTY) else 'unknown'
            if result == 'correct':
                sec_correct += 1
            elif result == 'wrong':
                sec_wrong += 1
            elif result == 'cancelled':
                sec_cancelled += 1
            else:
                sec_empty += 1
            items.append({
                'q': q_no,
                'local_q': q_no - sec.question_start + 1,
                'given': given if given not in VALID_EMPTY else '',
                'correct': correct,
                'result': result,
            })

        ss_obj = scores_by_sec.get(sec.id)
        sheet_sections.append({
            'id': sec.id,
            'name': sec.name,
            'question_start': sec.question_start,
            'question_end': sec.question_end,
            'correct': ss_obj.correct if ss_obj else sec_correct,
            'wrong': ss_obj.wrong if ss_obj else sec_wrong,
            'empty': ss_obj.empty if ss_obj else sec_empty,
            'cancelled': sec_cancelled,
            'net': float(ss_obj.net) if ss_obj else round(sec_correct - sec_wrong / max(1, exam.wrong_answer_count or 4), 2),
            'items': items,
        })

    return {
        'id': sa.id,
        'session_id': sa.session_id,
        'raw_student_id': sa.raw_student_id,
        'raw_student_name': sa.raw_student_name,
        'raw_tc_kimlik': sa.raw_tc_kimlik,
        'matched_student_id': sa.student_id,
        'matched_student_name': f'{sa.student.ad} {sa.student.soyad}' if sa.student else None,
        'match_method': sa.match_method,
        'match_score': sa.match_score,
        'booklet': sa.booklet,
        'booklet_auto_detected': sa.booklet_auto_detected,
        'booklet_type': exam.booklet_type,
        'is_dual_dat': bool(sa.session.numeric_dat_file),
        'total_questions': total_questions,
        'total_correct': sa.total_correct,
        'total_wrong': sa.total_wrong,
        'total_empty': sa.total_empty,
        'total_net': float(sa.total_net),
        'sections': sheet_sections,
    }
