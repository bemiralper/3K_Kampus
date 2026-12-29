"""
Sonuç Yükleme View'ları

DATUploadViewSet:
  - upload       → DAT dosyasını yükle (multipart/form-data)
  - parse        → Yüklenen dosyayı field_mappings ile oku ve skorla
  - list_results → Sınava ait tüm öğrenci sonuçları
  - delete       → Yükleme oturumunu sil
  - sessions     → Sınava ait DAT yükleme oturumları
"""
import logging
from collections import Counter
from difflib import SequenceMatcher

from django.db import transaction
from django.db.models import Q
from rest_framework import status as http_status
from rest_framework.authentication import SessionAuthentication
from rest_framework.decorators import api_view, permission_classes, parser_classes, authentication_classes
from rest_framework.parsers import MultiPartParser, FormParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from shared.permissions import OlcmeModulePermission

from ..models import (
    Exam, ExamSession,
    AnswerKey,
    StudentAnswer, StudentSectionScore,
)
from ..serializers.result import (
    ExamSessionListSerializer,
    StudentAnswerSerializer,
)
from rest_framework.authentication import SessionAuthentication
from ..interfaces.sube_context import get_exam_or_response, locked_exam_error

logger = logging.getLogger(__name__)


def exam_question_span(sections, sub_sections=None) -> int:
    """Skorlanacak son global soru no.

    Seçmeli felsefe gibi ara alt bölümler ana bölüm uzunluklarının
    toplamına girmez ama numarayı kaydırır (TYT 120 → 1–125, AYT 160 → 1–166).
    Toplamı kullanmak Biyoloji gibi sondaki alt bölümü keser.
    """
    ends = [sec.question_end for sec in sections]
    if sub_sections:
        ends.extend(sec.question_end for sec in sub_sections)
    return max(ends) if ends else 0


def _normalize_name(name: str) -> str:
    """Türkçe karakter ve büyük/küçük harf normalleştirme."""
    if not name:
        return ''
    # İ/I Python lower() ile bozulmasın
    s = name.strip().replace('İ', 'i').replace('I', 'i').replace('ı', 'i')
    s = s.lower()
    tr_map = str.maketrans('çğıöşü', 'cgiosu')
    s = s.translate(tr_map)
    s = ''.join(c if c.isalnum() or c.isspace() else ' ' for c in s)
    return ' '.join(s.split())


def _name_tokens(name: str) -> list[str]:
    return [t for t in _normalize_name(name).split() if t]


def _soyad_close(a: str, b: str) -> bool:
    if a == b:
        return True
    if min(len(a), len(b)) >= 5 and SequenceMatcher(None, a, b).ratio() >= 0.92:
        return True
    return False


def _token_name_match(dat_name: str, student_name: str) -> tuple[float, str] | None:
    """
    İsim eşleşmesi: soyad aynı (veya 1 harf OCR), ad token'larından en az biri ortak.
    Bitişik kodlanmış isimleri ('BERRAKKOTANOGLU') ve tam eşleşmeleri de yakalar.
    """
    dat = _name_tokens(dat_name)
    stu = _name_tokens(student_name)
    if not dat or not stu:
        return None
    if dat == stu:
        return 1.0, 'name_exact'
    joined_dat = ''.join(dat)
    joined_stu = ''.join(stu)
    if joined_dat == joined_stu:
        return 1.0, 'name_exact'
    # Tek bir ad token'ı, çok parçalı öğrenci adının başıyla eşleşse bile
    # ayırt edici değildir (örn. "ZEHRA" → "Zehra İkbal Borulu").
    if len(dat) < 2 or len(stu) < 2:
        return None
    if len(joined_dat) >= 5 and len(joined_stu) >= 5:
        if joined_dat.startswith(joined_stu) or joined_stu.startswith(joined_dat):
            return 0.95, 'name'
    if not _soyad_close(dat[-1], stu[-1]):
        return None
    dat_first = set(dat[:-1])
    stu_first = set(stu[:-1])
    shared = dat_first & stu_first
    if not shared:
        return None
    if dat_first <= stu_first or stu_first <= dat_first:
        return 0.96, 'name'
    return 0.9, 'name'


def _match_student(
    tc: str, sid: str, name_raw: str,
    ogrenci_by_tc: dict, ogrenci_by_okul_no: dict,
    ogrenci_list: list, used_student_ids: set,
) -> tuple:
    """
    Öğrenci eşleştirme — öncelik sırası:
      1. TC Kimlik (kesin)
      2. Ad Soyad (tam / soyad+ad token)
      3. Okul no (kayıttaki okul_no ile birebir; optik sıra no / Django PK değil)

    Returns: (matched_student, match_score, match_method)
    """
    matched_student = None
    match_score = 0.0
    match_method = ''

    if tc:
        matched_student = ogrenci_by_tc.get(tc.strip())
        if matched_student:
            match_score = 1.0
            match_method = 'tc'

    if not matched_student and name_raw:
        best = None
        best_score = 0.0
        best_method = ''
        ties = 0
        for ogr in ogrenci_list:
            if ogr.pk in used_student_ids:
                continue
            hit = _token_name_match(name_raw, f'{ogr.ad} {ogr.soyad}')
            if not hit:
                continue
            score, method = hit
            if score > best_score:
                best_score = score
                best = ogr
                best_method = method
                ties = 1
            elif score == best_score:
                ties += 1
        if best and ties == 1:
            matched_student = best
            match_score = best_score
            match_method = best_method

    if not matched_student and sid:
        key = sid.strip()
        if key:
            matched_student = ogrenci_by_okul_no.get(key)
            if matched_student:
                match_score = 1.0
                match_method = 'id'

    if matched_student and matched_student.pk in used_student_ids:
        matched_student = None
        match_score = 0.0
        match_method = ''

    if matched_student:
        used_student_ids.add(matched_student.pk)

    return matched_student, match_score, match_method


def _build_student_pool(kurum_id, sube_id):
    """TC + okul_no + isim listesi. Django PK asla öğrenci numarası sayılmaz."""
    from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit

    qs = Ogrenci.objects.filter(aktif_mi=True, kurum_id=kurum_id, sube_id=sube_id)
    by_tc: dict = {}
    by_okul_no: dict = {}
    olist = []
    for ogr in qs.only('id', 'ad', 'soyad', 'tc_kimlik_no', 'telefon'):
        if ogr.tc_kimlik_no:
            by_tc[ogr.tc_kimlik_no.strip()] = ogr
        # Optik formda TC kutusuna cep telefonu kodlayan öğrencileri de yakala
        tel = ''.join(c for c in (ogr.telefon or '') if c.isdigit())
        if tel:
            by_tc[tel] = ogr
            if tel.startswith('0') and len(tel) == 11:
                by_tc[tel[1:]] = ogr
            elif len(tel) == 10:
                by_tc['0' + tel] = ogr
        olist.append(ogr)

    ogr_by_pk = {o.pk: o for o in olist}
    kayitlar = (
        OgrenciKayit.objects
        .filter(ogrenci_id__in=ogr_by_pk, aktif_mi=True)
        .exclude(okul_no='')
        .only('okul_no', 'ogrenci_id')
    )
    for kayit in kayitlar:
        no = (kayit.okul_no or '').strip()
        if no and kayit.ogrenci_id in ogr_by_pk:
            by_okul_no[no] = ogr_by_pk[kayit.ogrenci_id]

    return by_tc, by_okul_no, olist


def _build_ordered_section_nets(section_scores_data: dict, sections: list, sub_sections: list) -> dict:
    """
    section_scores_data (section_id → {correct, wrong, empty, net}) sözlüğünden
    ÖSYM ders sırasına uygun, sıralı section_nets sözlüğü oluştur.

    Kurallar:
    - Ana bölümler order'a göre sıralı (sections zaten order'lı)
    - Alt bölümleri olan ana bölümler dahil EDİLMEZ (ör: ana 'Matematik' 40q atlanır)
    - Alt bölümler kendi order'larına göre ana bölümlerinin pozisyonunda yer alır
    - Bu sayede:
      1. Ders sıralaması ÖSYM yapısına uygun olur
      2. 'Matematik' isim çakışması olmaz (sadece alt bölüm 30q 'Matematik' + 'Geometri' gösterilir)
    """
    # Alt bölümleri parent_id'ye göre grupla
    subs_by_parent: dict[int, list] = {}
    for sub in sub_sections:
        subs_by_parent.setdefault(sub.parent_section_id, []).append(sub)

    result = {}  # OrderedDict davranışı — Python 3.7+ dict insert-order korur

    for main in sections:
        children = subs_by_parent.get(main.id, [])
        if children:
            # Alt bölümler var → ana bölümü atla, alt bölümleri sıralı ekle
            for child in children:
                if child.id in section_scores_data:
                    result[child.name] = section_scores_data[child.id]['net']
        else:
            # Alt bölüm yok → ana bölümü doğrudan ekle
            if main.id in section_scores_data:
                result[main.name] = section_scores_data[main.id]['net']

    return result


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  DAT YÜKLEME — dosyayı kaydet
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
@parser_classes([MultiPartParser, FormParser])
def upload_dat(request, exam_pk):
    """
    DAT dosyasını yükle.

    POST /exams/{exam_pk}/results/upload/
    multipart/form-data:  dat_file=<File>
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err

    dat_file = request.FILES.get('dat_file')
    if not dat_file:
        return Response({'error': 'dat_file alanı zorunludur.'}, status=400)

    # Oturum oluştur
    session = ExamSession.objects.create(
        exam=exam,
        dat_file=dat_file,
        original_filename=dat_file.name,
        status=ExamSession.Status.PENDING,
        uploaded_by=request.user if request.user.is_authenticated else None,
    )

    # Dosya içeriğini oku ve satırları döndür (önizleme)
    try:
        session.dat_file.seek(0)
        raw = session.dat_file.read()
        # Encoding dene (latin-1 her byte'ı kabul eder, en sona koyulmalı)
        for enc in ['utf-8', 'windows-1254', 'iso-8859-9', 'latin-1']:
            try:
                text = raw.decode(enc)
                break
            except (UnicodeDecodeError, LookupError):
                continue
        else:
            text = raw.decode('latin-1', errors='replace')

        lines = [ln.replace('\x00', '') for ln in text.splitlines()]
    except Exception as e:
        logger.warning('DAT upload file read failed (exam=%s, session=%s)', exam.id, session.id, exc_info=True)
        session.status = ExamSession.Status.ERROR
        session.error_message = str(e)
        session.save()
        return Response({'error': f'Dosya okunamadı: {str(e)}'}, status=400)

    preview_limit = 80
    return Response({
        'session_id': session.id,
        'filename': session.original_filename,
        'total_lines': len(lines),
        'preview_lines': lines[:preview_limit],
        'preview_truncated': len(lines) > preview_limit,
    }, status=201)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  DAT PARSE — mapping ile oku, cevap anahtarıyla karşılaştır, skorla
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  YARDIMCI — skorlama fonksiyonları
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _assemble_section_answers(
    line, sections, sub_sections, section_fields, total_questions,
    use_sub_sections,
):
    """Her bölümün optik sütununu kendi global soru aralığına yerleştirir.

    Bölümleri arka arkaya eklemek, bir sütunun genişliği bölümün soru
    sayısıyla uyuşmadığında sonraki tüm bölümleri kaydırıyordu; hata en çok
    son alt bölümde (TYT'de Biyoloji) birikip netleri bozuyordu. Aralığa
    yazmak, yanlış genişlikteki bir sütunun etkisini o bölümle sınırlar.
    """
    span_end = exam_question_span(
        sections, sub_sections if use_sub_sections else None,
    )
    if total_questions:
        span_end = max(span_end, total_questions)
    slots = [' '] * span_end

    def place(sec, field_key):
        if field_key not in section_fields:
            return
        span = sec.question_end - sec.question_start + 1
        start, end = section_fields[field_key]
        chunk = line[start:end]
        # Sütun dar geldiyse boşlukla tamamla, geniş geldiyse kırp.
        chunk = (chunk + ' ' * span)[:span]
        base = sec.question_start - 1
        for offset, ch in enumerate(chunk):
            pos = base + offset
            if 0 <= pos < span_end:
                slots[pos] = ch

    for sec in sections:
        children = [ss for ss in sub_sections if ss.parent_section_id == sec.id]
        if use_sub_sections and children:
            for child in sorted(children, key=lambda x: x.question_start):
                place(child, f'ders_{child.id}')
        else:
            place(sec, f'ders_{sec.id}')

    return ''.join(slots)


def _score_answers(answers_raw, total_questions, booklet,
                   correct_map_a, b_to_a_map, correct_map_b,
                   sections, wrong_penalty, sub_sections=None,
                   per_section_penalty=True):
    """
    Cevap string'ini skorla.

    booklet: 'A' veya 'B'
    sections: ana bölümler (is_sub_section=False) — total hesaplaması bunlardan yapılır
    sub_sections: alt bölümler (is_sub_section=True) — skorlanır ama totale dahil edilmez
    per_section_penalty: False ise yanlış düzeltmesi yalnızca genel toplamda
        uygulanır, bölüm netleri doğru sayısına eşit olur.
    Döndürür: (answers_dict, comparison_dict, section_scores_data, totals)
    totals = (t_correct, t_wrong, t_empty, t_net)
    """
    if sub_sections is None:
        sub_sections = []

    is_b = (booklet == 'B')

    answers_dict = {}
    comparison_dict = {}

    for q_idx, ch in enumerate(answers_raw):
        q_no = q_idx + 1
        if q_no > total_questions:
            break

        given = ch.upper().strip()
        if given in ('A', 'B', 'C', 'D', 'E'):
            answers_dict[str(q_no)] = given
        elif given in (' ', '', '*', '.', '0'):
            answers_dict[str(q_no)] = ''
        else:
            answers_dict[str(q_no)] = given

        # B kitapçığında doğru harf, o sorunun B anahtarıdır. Eşleme
        # yalnızca B anahtarında olmayan sorularda A harfine düşer.
        if is_b:
            b_info = correct_map_b.get(q_no) if correct_map_b else None
            if b_info and b_info.get('answer'):
                correct_info = b_info
            elif b_to_a_map:
                a_q_no = b_to_a_map.get(q_no)
                correct_info = correct_map_a.get(a_q_no) if a_q_no else None
            else:
                correct_info = correct_map_a.get(q_no)
        else:
            correct_info = correct_map_a.get(q_no)

        # Doğru cevabı girilmemiş satırlar (yalnız kazanım işaretlenmiş olabilir)
        # skorlamaya girmez; aksi halde herkes o sorudan yanlış alırdı.
        if correct_info and correct_info.get('answer'):
            if correct_info['is_cancelled']:
                result_type = 'cancelled'
            elif not given or given in (' ', '', '*', '.', '0'):
                result_type = 'empty'
            elif given == correct_info['answer']:
                result_type = 'correct'
            else:
                result_type = 'wrong'

            comparison_dict[str(q_no)] = {
                'given': given if given and given not in (' ', '*', '.', '0') else '',
                'correct': correct_info['answer'],
                'result': result_type,
            }

    def _calc_section(sec):
        sc = sw = se = 0
        for q_no in range(sec.question_start, sec.question_end + 1):
            comp = comparison_dict.get(str(q_no), {})
            r = comp.get('result', 'empty')
            if r in ('correct', 'cancelled'):
                sc += 1
            elif r == 'wrong':
                sw += 1
            else:
                se += 1
        apply_penalty = per_section_penalty and wrong_penalty > 0
        net = sc - (sw / wrong_penalty) if apply_penalty else sc
        return {'correct': sc, 'wrong': sw, 'empty': se, 'net': round(net, 2)}

    # Ana bölüm skorları (totale dahil)
    section_scores_data = {}
    for sec in sections:
        section_scores_data[sec.id] = _calc_section(sec)

    # Alt bölüm skorları (totale dahil DEĞİL)
    for sec in sub_sections:
        section_scores_data[sec.id] = _calc_section(sec)

    # Toplamlar sadece ana bölümlerden
    main_ids = {sec.id for sec in sections}
    t_correct = sum(v['correct'] for sid, v in section_scores_data.items() if sid in main_ids)
    t_wrong = sum(v['wrong'] for sid, v in section_scores_data.items() if sid in main_ids)
    t_empty = sum(v['empty'] for sid, v in section_scores_data.items() if sid in main_ids)
    t_net = t_correct - (t_wrong / wrong_penalty) if wrong_penalty > 0 else t_correct

    return answers_dict, comparison_dict, section_scores_data, (t_correct, t_wrong, t_empty, round(t_net, 2))


def split_dat_lines(text: str) -> list[str]:
    """Satır sonlarını ayır. Dosyanın tamamı strip() edilmez.

    Son kaydın sondaki boşlukları sabit genişliğin parçasıdır. strip() onları
    silince satır kısa sanılıp başa boşluk ekleniyor; son öğrencinin cevapları
    kayıyor.
    """
    return [ln for ln in text.splitlines() if ln.strip()]


def _normalize_lines(lines):
    """
    DAT satırlarını normalize et.
    Bazı satırlar farklı uzunlukta olabiliyor (başta eksik karakter).
    En yaygın satır uzunluğunu referans al, kısa satırları BAŞA boşluk
    ekleyerek hizala — DAT dosyalarında kısa satırlar genelde dosya
    başında prefix/BOM kaybından dolayı baştan eksik olur.
    Mapping pozisyonları sabit-genişlik olduğundan başa ekleme doğrudur.
    """
    if not lines:
        return lines

    # En yaygın uzunluğu bul (non-empty satırlar)
    lengths = [len(ln) for ln in lines if ln.strip()]
    if not lengths:
        return lines

    # En sık tekrar eden uzunluk = beklenen uzunluk
    length_counter = Counter(lengths)
    expected_len = length_counter.most_common(1)[0][0]

    normalized = []
    for ln in lines:
        if not ln.strip():
            normalized.append(ln)
            continue
        diff = expected_len - len(ln)
        if diff > 0:
            # Kısa satır → BAŞA boşluk ekle (DAT sabit-genişlik formatında
            # kısa satırlar genelde dosya başındaki satırlarda olur ve
            # baştan karakter kaybından kaynaklanır)
            normalized.append(' ' * diff + ln)
        else:
            normalized.append(ln)
    return normalized


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def parse_dat(request, exam_pk, session_pk):
    """
    Yüklenen DAT dosyasını field_mappings ile oku ve skorla.

    POST /exams/{exam_pk}/results/{session_pk}/parse/
    JSON body: {
      field_mappings: [
        { "field": "ogrenci_no", "start": 0, "end": 10 },
        { "field": "tc_kimlik",  "start": 10, "end": 21 },
        { "field": "ad_soyad",   "start": 21, "end": 51 },
        { "field": "cevaplar",   "start": 51, "end": 171 },
      ],
      first_line_is_header: false,
      student_id_field: "ogrenci_no",    // "ogrenci_no" | "tc_kimlik"
    }
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err

    try:
        exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)
    except Exam.DoesNotExist:
        return Response({'error': 'Sınav bulunamadı.'}, status=404)

    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Yükleme oturumu bulunamadı.'}, status=404)

    if session.numeric_dat_file:
        return Response({'error': 'Bu yükleme İki DAT ekranından işlenmelidir.'}, status=400)

    # A (primary) anahtar esastır; boşsa dolu olan herhangi bir anahtara düş.
    answer_key = AnswerKey.primary_for(exam)
    if answer_key is None or not answer_key.items.exists():
        answer_key = max(
            AnswerKey.objects.filter(exam=exam).prefetch_related('items'),
            key=lambda ak: ak.items.count(),
            default=None,
        )
    if not answer_key:
        return Response({'error': 'Cevap anahtarı bulunamadı. Önce cevap anahtarını girin.'}, status=400)

    # ── Cevap anahtarı haritaları ────────────────────────────────────────────
    from ..services.booklet_align import align_b_question_numbers, forget_prefetched_items
    align_b_question_numbers(exam)
    forget_prefetched_items(answer_key)

    correct_map_a = {}
    # b_question_number ana bölüm (test) bazlı relative numaradır.
    # Alt bölüm item'ları için parent bölümün offset'ini kullanmalıyız.
    parent_offset = {
        sec.id: sec.question_start
        for sec in exam.sections.filter(is_sub_section=False)
    }
    sub_to_parent = {
        sec.id: sec.parent_section_id
        for sec in exam.sections.filter(is_sub_section=True)
        if sec.parent_section_id
    }
    b_to_a_map = {}
    for item in answer_key.items.select_related('section').all():
        correct_map_a[item.question_number] = {
            'answer': item.correct_answer,
            'is_cancelled': item.is_cancelled,
            'section_id': item.section_id,
        }
        if item.b_question_number is not None:
            # Alt bölümse parent'ın offset'i, değilse kendi offset'i
            sec_id = item.section_id
            if sec_id in sub_to_parent:
                offset = parent_offset.get(sub_to_parent[sec_id])
            else:
                offset = parent_offset.get(sec_id)
            if offset is not None:
                b_global = offset + item.b_question_number - 1
                b_to_a_map[b_global] = item.question_number

    correct_map_b = {}
    b_answer_key = (
        AnswerKey.objects
        .filter(exam=exam, booklet='B')
        .prefetch_related('items')
        .first()
    )
    if b_answer_key:
        for item in b_answer_key.items.all():
            correct_map_b[item.question_number] = {
                'answer': item.correct_answer,
                'is_cancelled': item.is_cancelled,
                'section_id': item.section_id,
            }

    # B anahtarı, seçmeli soru boşluğu yüzünden bölüm toplamından kısa olabilir.
    has_b_support = bool(b_to_a_map) or bool(correct_map_b)

    # ── Bölümler & Mapping ───────────────────────────────────────────────────
    # Sıralama question_start'a göre: cevap dizisi global soru numarasıyla
    # hizalanır, `order` alanı aralıklarla tutarsız olabilir.
    sections = list(exam.sections.filter(is_sub_section=False).order_by('question_start'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('question_start'))

    data = request.data
    field_mappings = data.get('field_mappings', [])
    first_line_is_header = data.get('first_line_is_header', False)
    student_id_field = data.get('student_id_field', 'ogrenci_no')
    identity_is_tc = student_id_field == 'tc_kimlik'

    if not field_mappings:
        return Response({'error': 'field_mappings zorunludur.'}, status=400)

    mapping = {}
    for fm in field_mappings:
        mapping[fm['field']] = (fm['start'], fm['end'])

    has_cevaplar = 'cevaplar' in mapping
    section_fields = {k: v for k, v in mapping.items() if k.startswith('ders_')}
    if not has_cevaplar and not section_fields:
        return Response({'error': 'Cevaplar alanı veya ders bazlı alanlardan en az biri mapping içinde olmalıdır.'}, status=400)

    # ── ders_X ID'leri bu sınava ait mi kontrol et & düzelt ─────────────────
    # Kaydedilmiş şablonlardan yüklenen mappingde eski sınav ID'leri olabiliyor.
    # field_mappings'deki label (bölüm adı) kullanarak doğru ID'lere dönüştürür.
    all_exam_section_ids = {sec.id for sec in sections + sub_sections}
    label_map = {}
    for fm in field_mappings:
        if fm.get('field', '').startswith('ders_'):
            label_map[fm['field']] = fm.get('label', '')

    needs_remap = False
    if section_fields:
        for k in section_fields:
            try:
                sid = int(k.replace('ders_', ''))
                if sid not in all_exam_section_ids:
                    needs_remap = True
                    break
            except ValueError:
                pass

    if needs_remap:
        # Bölüm adına göre ID eşleştirme haritası oluştur
        name_to_section = {}
        for sec in sections + sub_sections:
            name_to_section[sec.name.strip().lower()] = sec

        new_section_fields = {}
        new_mapping = {}
        for k, v in mapping.items():
            if k.startswith('ders_'):
                label = label_map.get(k, '').strip().lower()
                matched_sec = name_to_section.get(label)
                if matched_sec:
                    new_key = f'ders_{matched_sec.id}'
                    new_section_fields[new_key] = v
                    new_mapping[new_key] = v
                else:
                    # İsimle eşleşemedi — orijinali koru
                    new_section_fields[k] = v
                    new_mapping[k] = v
            else:
                new_mapping[k] = v

        section_fields = new_section_fields
        mapping = new_mapping

    # Section field'ların ana mı alt mı olduğunu belirle
    # Alt bölüm ID'leri → parent bölüm ID'leri haritası
    sub_section_to_parent = {sec.id: sec.parent_section_id for sec in sub_sections}

    # section_fields içindeki ID'leri ayıkla
    mapped_section_ids = set()
    for k in section_fields:
        try:
            sid = int(k.replace('ders_', ''))
            mapped_section_ids.add(sid)
        except ValueError:
            pass

    # Alt bölüm bazlı mı yoksa ana bölüm bazlı mı eşleştirilmiş?
    has_sub_section_mapping = any(sid in sub_section_to_parent for sid in mapped_section_ids)

    # ── DAT dosyasını oku ────────────────────────────────────────────────────
    try:
        session.dat_file.seek(0)
        raw = session.dat_file.read()
        for enc in ['utf-8', 'windows-1254', 'iso-8859-9', 'latin-1']:
            try:
                text = raw.decode(enc)
                break
            except (UnicodeDecodeError, LookupError):
                continue
        else:
            text = raw.decode('latin-1', errors='replace')
        lines = split_dat_lines(text)
    except Exception as e:
        logger.warning('DAT parse file read failed (exam=%s, session=%s)', exam.id, session_pk, exc_info=True)
        return Response({'error': f'Dosya okunamadı: {str(e)}'}, status=400)

    if first_line_is_header and len(lines) > 0:
        lines = lines[1:]

    # ── Satır normalizasyonu ─────────────────────────────────────────────────
    # DAT dosyalarında bazı satırlar kayık olabiliyor (başta eksik boşluk).
    # En yaygın uzunluğa göre kısa satırları başa boşluk ekleyerek hizala.
    lines = _normalize_lines(lines)

    total_questions = exam_question_span(sections, sub_sections)
    wrong_penalty = exam.wrong_answer_count

    # ── Öğrenci eşleştirme hazırlığı ────────────────────────────────────────
    ogrenci_by_tc, ogrenci_by_okul_no, ogrenci_list = _build_student_pool(
        exam.kurum_id, exam.sube_id,
    )

    # ── PARSE & SCORE ────────────────────────────────────────────────────────
    results = []
    row_num = 0
    used_student_ids: set[int] = set()   # aynı öğrenciyi iki kez eşleştirme

    try:
        with transaction.atomic():
            StudentAnswer.objects.filter(session=session).delete()

            for i, line in enumerate(lines):
                row_num = i + 1
                if not line.strip():
                    continue

                # ── Alan extract ─────────────────────────────────────────
                sid = ''
                tc = ''
                name_raw = ''
                answers_raw = ''

                if 'ogrenci_no' in mapping:
                    s, e = mapping['ogrenci_no']
                    sid = line[s:e].strip()
                if 'tc_kimlik' in mapping:
                    s, e = mapping['tc_kimlik']
                    tc = line[s:e].strip()
                # Kullanıcının seçtiği kimlik alanı sütunu yanlış etiketlenmiş
                # olabilir: TC seçildiği hâlde yalnız "ogrenci_no" haritalanmışsa
                # o sütun TC olarak okunur (tersi de geçerli).
                if identity_is_tc and not tc and sid:
                    tc, sid = sid, ''
                elif not identity_is_tc and not sid and tc:
                    sid = tc
                if 'ad_soyad' in mapping:
                    s, e = mapping['ad_soyad']
                    name_raw = line[s:e].strip()

                # Kitapçık türü
                booklet_raw = ''
                if 'kitapcik_turu' in mapping:
                    s, e = mapping['kitapcik_turu']
                    booklet_raw = line[s:e].strip().upper()
                    # Sayısal kodlama: 1→A, 2→B
                    if booklet_raw == '1':
                        booklet_raw = 'A'
                    elif booklet_raw == '2':
                        booklet_raw = 'B'
                    if booklet_raw not in ('A', 'B', 'C', 'D'):
                        booklet_raw = ''

                # ── Cevapları oku ────────────────────────────────────────
                if has_cevaplar:
                    s, e = mapping['cevaplar']
                    answers_raw = line[s:e]
                elif section_fields:
                    answers_raw = _assemble_section_answers(
                        line, sections, sub_sections, section_fields,
                        total_questions, has_sub_section_mapping,
                    )

                raw_id = (tc or sid if identity_is_tc else sid or tc) or str(row_num)

                # ── Öğrenci eşleştirme ───────────────────────────────────
                matched_student, match_score, match_method = _match_student(
                    tc, sid, name_raw,
                    ogrenci_by_tc, ogrenci_by_okul_no,
                    ogrenci_list, used_student_ids,
                )

                # ── Kitapçık otomatik tespiti ────────────────────────────
                # Kitapçık bilgisi yoksa ve B desteği varsa → her iki
                # kitapçıkla skorla, net'i en yüksek olanı seç.
                booklet_auto_detected = False

                if not booklet_raw and has_b_support:
                    # Hem A hem B olarak skorla
                    _, _, _, totals_a = _score_answers(
                        answers_raw, total_questions, 'A',
                        correct_map_a, b_to_a_map, correct_map_b,
                        sections, wrong_penalty, sub_sections,
                        exam.per_section_penalty,
                    )
                    _, _, _, totals_b = _score_answers(
                        answers_raw, total_questions, 'B',
                        correct_map_a, b_to_a_map, correct_map_b,
                        sections, wrong_penalty, sub_sections,
                        exam.per_section_penalty,
                    )
                    # En yüksek net'e göre kitapçık seç
                    if totals_b[3] > totals_a[3]:
                        booklet_raw = 'B'
                    else:
                        booklet_raw = 'A'
                    booklet_auto_detected = True

                # ── Nihai skorlama ───────────────────────────────────────
                answers_dict, comparison_dict, section_scores_data, totals = _score_answers(
                    answers_raw, total_questions, booklet_raw,
                    correct_map_a, b_to_a_map, correct_map_b,
                    sections, wrong_penalty, sub_sections,
                    exam.per_section_penalty,
                )
                t_correct, t_wrong, t_empty, t_net = totals

                # StudentAnswer oluştur
                sa = StudentAnswer.objects.create(
                    session=session,
                    student=matched_student,
                    raw_student_id=raw_id,
                    raw_student_name=name_raw,
                    raw_tc_kimlik=tc[:20],
                    booklet=booklet_raw,
                    booklet_auto_detected=booklet_auto_detected,
                    answers=answers_dict,
                    comparison=comparison_dict,
                    total_correct=t_correct,
                    total_wrong=t_wrong,
                    total_empty=t_empty,
                    total_net=t_net,
                    match_score=match_score,
                    match_method=match_method,
                    is_processed=True,
                )

                for sec_id, scores in section_scores_data.items():
                    StudentSectionScore.objects.create(
                        student_answer=sa,
                        section_id=sec_id,
                        correct=scores['correct'],
                        wrong=scores['wrong'],
                        empty=scores['empty'],
                        net=scores['net'],
                    )

                results.append({
                    'id': sa.id,
                    'row': row_num,
                    'ogrenci_no': sid,
                    'tc_kimlik': tc,
                    'student_id': raw_id,
                    'student_name': name_raw,
                    'booklet': booklet_raw,
                    'booklet_auto_detected': booklet_auto_detected,
                    'matched_student_id': matched_student.pk if matched_student else None,
                    'matched_student_name': f'{matched_student.ad} {matched_student.soyad}' if matched_student else None,
                    'match_score': match_score,
                    'match_method': match_method,
                    'total_correct': t_correct,
                    'total_wrong': t_wrong,
                    'total_empty': t_empty,
                    'total_net': t_net,
                    'section_nets': _build_ordered_section_nets(
                        section_scores_data, sections, sub_sections
                    ),
                })

            mc = sum(1 for r in results if r['matched_student_id'])
            session.status = ExamSession.Status.COMPLETED
            session.total_rows = len(results)
            session.matched_count = mc
            session.unmatched_count = len(results) - mc
            session.field_mappings = field_mappings
            session.student_id_field = student_id_field
            session.first_line_is_header = first_line_is_header
            from ..services.dat_realign import CURRENT_ALIGN_VERSION
            session.align_version = CURRENT_ALIGN_VERSION
            session.save()

    except Exception as e:
        logger.exception('DAT parse error at row %s', row_num)
        session.status = ExamSession.Status.ERROR
        session.error_message = str(e)
        session.save()
        return Response(
            {'error': f'Satır {row_num}: {str(e)}'},
            status=http_status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    # Otomatik exam status geçişi: tümü eşleştiyse COMPLETED, eşleşmeyen varsa RESULTS_UPLOADED
    from ..services.status_sync import sync_exam_completion_status
    sync_exam_completion_status(exam)

    from ..services.stored_scores import refresh_exam_scores
    refresh_exam_scores(exam)

    final_matched = sum(1 for r in results if r['matched_student_id'])

    return Response({
        'success': True,
        'total_rows': len(results),
        'matched_count': final_matched,
        'unmatched_count': len(results) - final_matched,
        'results': results,
        'session': ExamSessionListSerializer(session).data,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  KİTAPÇIK DEĞİŞTİR — Tek bir öğrenci cevabının kitapçığını değiştir ve
#                        tekrar skorla
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def update_student_booklet(request, exam_pk, answer_pk):
    """
    Öğrencinin kitapçık türünü değiştir ve sonuçları tekrar skorla.

    PATCH /exams/{exam_pk}/results/{answer_pk}/booklet/
    { "booklet": "A" }  veya { "booklet": "B" }
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)

    try:
        sa = StudentAnswer.objects.get(pk=answer_pk, session__exam=exam)
    except StudentAnswer.DoesNotExist:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)

    if sa.session.numeric_dat_file:
        return Response({'error': 'Kitapçığı İki DAT yüklemesini yeniden açarak düzeltin.'}, status=400)

    new_booklet = request.data.get('booklet', '').upper().strip()
    if new_booklet not in ('A', 'B', 'C', 'D'):
        return Response({'error': 'Geçerli bir kitapçık türü girin (A, B, C, D).'}, status=400)

    # Cevap haritalarını yeniden oluştur
    # b_question_number ana bölüm (test) bazlı relative numaradır.
    from ..services.booklet_align import align_b_question_numbers
    align_b_question_numbers(exam)

    parent_offset = {
        sec.id: sec.question_start
        for sec in exam.sections.filter(is_sub_section=False)
    }
    sub_to_parent = {
        sec.id: sec.parent_section_id
        for sec in exam.sections.filter(is_sub_section=True)
        if sec.parent_section_id
    }
    a_key = AnswerKey.primary_for(exam)
    if not a_key:
        return Response({'error': 'Cevap anahtarı bulunamadı.'}, status=400)

    correct_map_a = {}
    b_to_a_map = {}
    for item in a_key.items.select_related('section').all():
        correct_map_a[item.question_number] = {
            'answer': item.correct_answer,
            'is_cancelled': item.is_cancelled,
            'section_id': item.section_id,
        }
        if item.b_question_number is not None:
            sec_id = item.section_id
            if sec_id in sub_to_parent:
                offset = parent_offset.get(sub_to_parent[sec_id])
            else:
                offset = parent_offset.get(sec_id)
            if offset is not None:
                b_global = offset + item.b_question_number - 1
                b_to_a_map[b_global] = item.question_number

    correct_map_b = {}
    b_key = AnswerKey.objects.filter(exam=exam, booklet='B').prefetch_related('items').first()
    if b_key:
        for item in b_key.items.all():
            correct_map_b[item.question_number] = {
                'answer': item.correct_answer,
                'is_cancelled': item.is_cancelled,
                'section_id': item.section_id,
            }

    sections = list(exam.sections.filter(is_sub_section=False).order_by('order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('order'))
    total_questions = exam_question_span(sections, sub_sections)
    wrong_penalty = exam.wrong_answer_count

    # Mevcut answers_dict'ten cevap string'i oluştur
    answers_raw = ''
    for q in range(1, total_questions + 1):
        ch = sa.answers.get(str(q), '')
        answers_raw += ch if ch else ' '

    # Yeni kitapçıkla skorla
    answers_dict, comparison_dict, section_scores_data, totals = _score_answers(
        answers_raw, total_questions, new_booklet,
        correct_map_a, b_to_a_map, correct_map_b,
        sections, wrong_penalty, sub_sections,
        exam.per_section_penalty,
    )
    t_correct, t_wrong, t_empty, t_net = totals

    # Güncelle
    with transaction.atomic():
        sa.booklet = new_booklet
        sa.booklet_auto_detected = False  # Manuel değişiklik
        sa.comparison = comparison_dict
        sa.total_correct = t_correct
        sa.total_wrong = t_wrong
        sa.total_empty = t_empty
        sa.total_net = t_net
        sa.save()

        # Bölüm skorlarını güncelle
        sa.section_scores.all().delete()
        for sec_id, scores in section_scores_data.items():
            StudentSectionScore.objects.create(
                student_answer=sa,
                section_id=sec_id,
                correct=scores['correct'],
                wrong=scores['wrong'],
                empty=scores['empty'],
                net=scores['net'],
            )

    from ..services.stored_scores import refresh_exam_scores
    refresh_exam_scores(exam)
    return Response(StudentAnswerSerializer(sa).data)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  SONUÇ LİSTESİ — Sınava ait tüm StudentAnswer
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def list_results(request, exam_pk):
    """
    GET /exams/{exam_pk}/results/
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    from ..services.dat_realign import realign_exam_if_needed
    realign_exam_if_needed(exam)

    qs = (
        StudentAnswer.objects
        .filter(session__exam_id=exam_pk)
        .select_related('student', 'session')
        .prefetch_related('section_scores__section')
        .order_by('-total_net')
    )
    data = StudentAnswerSerializer(qs, many=True).data
    return Response(data)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  OTURUM LİSTESİ & SİL
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def list_sessions(request, exam_pk):
    _, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    qs = ExamSession.objects.filter(exam_id=exam_pk).order_by('-created_at')
    data = ExamSessionListSerializer(qs, many=True).data
    return Response(data)


@api_view(['DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def delete_session(request, exam_pk, session_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    try:
        session = ExamSession.objects.get(pk=session_pk, exam_id=exam_pk)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)
    exam = session.exam
    session.delete()
    from ..services.stored_scores import refresh_exam_scores
    from ..services.status_sync import sync_exam_completion_status
    refresh_exam_scores(exam)
    sync_exam_completion_status(exam)
    return Response(status=204)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  OTURUM SONUÇLARI — Belirli bir session'ın sonuçlarını getir
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def session_results(request, exam_pk, session_pk):
    """
    GET /exams/{exam_pk}/results/sessions/{session_pk}/results/

    Belirli bir DAT oturumunun sonuçlarını döndürür.
    UploadTab'dan çıkıp geri geldiğinde tekrar DAT yüklemeye gerek kalmaz.
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)

    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)

    sections = list(exam.sections.filter(is_sub_section=False).order_by('order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('order'))
    all_sections_map = {sec.id: sec for sec in sections + sub_sections}

    answers = (
        StudentAnswer.objects
        .filter(session=session)
        .select_related('student')
        .prefetch_related('section_scores__section')
        .order_by('raw_student_id')
    )

    results = []
    for idx, sa in enumerate(answers, 1):
        # section_scores → sıralı section_nets dict
        ss_data = {}
        for ss in sa.section_scores.all():
            if ss.section_id in all_sections_map:
                ss_data[ss.section_id] = {
                    'correct': ss.correct, 'wrong': ss.wrong,
                    'empty': ss.empty, 'net': float(ss.net),
                }
        section_nets = _build_ordered_section_nets(ss_data, sections, sub_sections)

        results.append({
            'id': sa.id,
            'row': idx,
            'ogrenci_no': sa.raw_student_id,
            'tc_kimlik': sa.raw_tc_kimlik,
            'student_id': sa.raw_student_id,
            'student_name': sa.raw_student_name,
            'booklet': sa.booklet,
            'booklet_auto_detected': sa.booklet_auto_detected,
            'matched_student_id': sa.student_id,
            'matched_student_name': f'{sa.student.ad} {sa.student.soyad}' if sa.student else None,
            'match_score': sa.match_score if sa.match_score else (1.0 if sa.student else 0.0),
            'match_method': sa.match_method or ('saved' if sa.student else ''),
            'total_correct': sa.total_correct,
            'total_wrong': sa.total_wrong,
            'total_empty': sa.total_empty,
            'total_net': float(sa.total_net),
            'section_nets': section_nets,
        })

    from ..services.student_matching import attach_match_hints
    attach_match_hints(results, exam)

    mc = sum(1 for r in results if r['matched_student_id'])

    return Response({
        'success': True,
        'total_rows': len(results),
        'matched_count': mc,
        'unmatched_count': len(results) - mc,
        'results': results,
        'session': ExamSessionListSerializer(session).data,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  MANUEL EŞLEŞTİRME — Öğrenci cevabının eşleşme durumunu değiştir
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def update_student_match(request, exam_pk, answer_pk):
    """
    Öğrenci cevabının eşleştirildiği öğrenciyi manuel değiştir veya kaldır.

    PATCH /exams/{exam_pk}/results/students/{answer_pk}/match/
    { "student_id": 42 }     → Belirtilen öğrenciyle eşleştir
    { "student_id": null }   → Eşleştirmeyi kaldır
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err

    try:
        sa = StudentAnswer.objects.select_related('student').get(
            pk=answer_pk, session__exam_id=exam_pk,
        )
    except StudentAnswer.DoesNotExist:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)

    new_student_id = request.data.get('student_id')

    if new_student_id is None:
        # Eşleştirmeyi kaldır
        sa.student = None
        sa.match_score = 0.0
        sa.match_method = ''
        sa.save(update_fields=['student', 'match_score', 'match_method'])
        from ..services.stored_scores import refresh_exam_scores
        refresh_exam_scores(exam)
        return Response({
            'id': sa.id,
            'matched_student_id': None,
            'matched_student_name': None,
            'match_score': 0.0,
            'match_method': '',
        })

    # Öğrenci sınavın kurum/şubesinden olmalı — başka şubenin öğrencisi
    # optik satırına bağlanamaz.
    from apps.ogrenci.domain.models import Ogrenci
    student = (
        Ogrenci.objects
        .filter(pk=new_student_id, kurum_id=exam.kurum_id)
        .filter(Q(sube_id=exam.sube_id) if exam.sube_id else Q())
        .first()
    )
    if student is None:
        return Response(
            {'error': 'Öğrenci bulunamadı veya bu sınavın şubesine ait değil.'},
            status=404,
        )

    # Aynı session'da bu öğrenci zaten başka bir satıra eşleştirilmiş mi?
    existing = (
        StudentAnswer.objects
        .filter(session=sa.session, student=student)
        .exclude(pk=sa.pk)
        .first()
    )
    if existing:
        existing_name = f'{existing.raw_student_name}' if existing.raw_student_name else f'#{existing.pk}'
        return Response(
            {'error': f'Bu öğrenci aynı oturumda "{existing_name}" satırına zaten eşleştirilmiş. Önce o eşleştirmeyi kaldırın.'},
            status=400,
        )

    sa.student = student
    sa.match_score = 1.0
    sa.match_method = 'manual'
    sa.save(update_fields=['student', 'match_score', 'match_method'])
    from ..services.stored_scores import refresh_exam_scores
    refresh_exam_scores(exam)

    return Response({
        'id': sa.id,
        'matched_student_id': student.pk,
        'matched_student_name': f'{student.ad} {student.soyad}',
        'match_score': 1.0,
        'match_method': 'manual',
    })


@api_view(['DELETE'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def delete_result_row(request, exam_pk, answer_pk):
    """Optik sonuç satırını eşleştirme listesinden siler.

    Kurumdaki öğrenci kaydı durur. Bölüm skorları ve kayıtlı puan satırla
    birlikte silinir; oturum sayaçları ve sınav puanları yeniden yazılır.

    DELETE /exams/{exam_pk}/results/students/{answer_pk}/
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err

    try:
        sa = StudentAnswer.objects.select_related('session').get(
            pk=answer_pk, session__exam_id=exam.pk,
        )
    except StudentAnswer.DoesNotExist:
        return Response({'error': 'Sonuç satırı bulunamadı.'}, status=404)

    session = sa.session
    with transaction.atomic():
        sa.delete()
        total = StudentAnswer.objects.filter(session=session).count()
        matched = StudentAnswer.objects.filter(session=session, student__isnull=False).count()
        session.total_rows = total
        session.matched_count = matched
        session.unmatched_count = total - matched
        session.save(update_fields=['total_rows', 'matched_count', 'unmatched_count'])

    from ..services.stored_scores import refresh_exam_scores
    from ..services.status_sync import sync_exam_completion_status
    refresh_exam_scores(exam)
    sync_exam_completion_status(exam)
    return Response(status=204)


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  ÖĞRENCİ ARAMA — Eşleştirme için öğrenci arama
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def search_students(request, exam_pk):
    """
    Sınav havuzunda öğrenci ara. Eşleştirilmiş öğrenciler dönmez.

    GET /exams/{exam_pk}/results/students/search/?q=ali&answer_id=12
    """
    from ..services.student_matching import (
        exam_student_pool, identity_from_raw, rank_candidates,
        search_pool, taken_student_ids,
    )

    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err

    q = request.query_params.get('q', '').strip()
    if len(q) < 2:
        return Response([])

    except_answer = request.query_params.get('answer_id')
    try:
        except_id = int(except_answer) if except_answer else None
    except (TypeError, ValueError):
        except_id = None

    pool = exam_student_pool(exam)
    taken = taken_student_ids(exam, except_answer_id=except_id)
    found = [rec for rec in search_pool(pool, q) if rec.pk not in taken][:20]

    dat = None
    if except_id:
        try:
            sa = StudentAnswer.objects.get(pk=except_id, session__exam=exam)
            dat = identity_from_raw(sa.raw_student_name or '', sa.raw_student_id or '')
        except StudentAnswer.DoesNotExist:
            dat = None

    data = []
    for rec in found:
        hits = rank_candidates(dat, [rec], min_score=0, limit=1) if dat else []
        hit = hits[0] if hits else None
        row = {
            'id': rec.pk,
            'ad': rec.ad,
            'soyad': rec.soyad,
            'tc_kimlik_no': rec.tc,
            'full_name': rec.full_name,
            'okul_no': rec.okul_no,
            'sinif': rec.sinif,
            'selectable': True,
        }
        if hit:
            row.update({
                'score': hit.as_dict()['score'],
                'reason': hit.reason,
                'confidence': hit.confidence,
            })
        data.append(row)
    return Response(data)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def suggest_students(request, exam_pk, answer_pk):
    """DAT kaydı için skorlanmış aday listesi. Çakışan öğrenciler yoktur."""
    from ..services.student_matching import (
        exam_student_pool, identity_from_raw, rank_candidates, taken_student_ids,
    )

    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err

    try:
        sa = StudentAnswer.objects.get(pk=answer_pk, session__exam=exam)
    except StudentAnswer.DoesNotExist:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)

    dat = identity_from_raw(sa.raw_student_name or '', sa.raw_student_id or '')
    pool = exam_student_pool(exam)
    taken = taken_student_ids(exam, except_answer_id=sa.pk)
    hits = rank_candidates(dat, pool, exclude_ids=taken, limit=12)

    return Response({
        'answer_id': sa.id,
        'dat': {
            'name': sa.raw_student_name or '',
            'ogrenci_no': sa.raw_student_id or '',
        },
        'suggestions': [h.as_dict() for h in hits],
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  YENİDEN EŞLEŞTİRME — Eşleşmemiş sonuçları güncel öğrenci havuzuyla
#                        tekrar eşleştir (sonradan kayıt olan öğrenciler için)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def rematch_unmatched(request, exam_pk):
    """
    Eşleşmemiş (student=NULL) StudentAnswer kayıtlarını güncel öğrenci
    havuzuyla yeniden eşleştir.

    POST /exams/{exam_pk}/results/rematch/

    Kullanım senaryosu: Sınava girmiş ama henüz kuruma kayıtlı olmayan
    öğrenciler, kayıt olduktan sonra bu endpoint ile eşleştirilebilir.

    Response: { matched: [...], total_unmatched: N, newly_matched: M }
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err

    # Sınava ait TÜM StudentAnswer kayıtlarını al
    all_answers = (
        StudentAnswer.objects
        .filter(session__exam=exam)
        .select_related('student')
    )

    # Eşleşmemiş kayıtlar (student=NULL)
    unmatched_answers = list(all_answers.filter(student__isnull=True))
    if not unmatched_answers:
        return Response({
            'success': True,
            'message': 'Eşleşmemiş kayıt yok, tüm öğrenciler zaten eşleştirilmiş.',
            'total_unmatched': 0,
            'newly_matched': 0,
            'matched': [],
        })

    # Zaten eşleşmiş öğrenci ID'lerini topla (duplicate engelleme)
    used_student_ids: set[int] = set()
    for sa in all_answers.filter(student__isnull=False):
        used_student_ids.add(sa.student_id)

    ogrenci_by_tc, ogrenci_by_okul_no, ogrenci_list = _build_student_pool(
        exam.kurum_id, exam.sube_id,
    )

    # Eşleşmemiş kayıtları tek tek yeniden eşleştir
    newly_matched = []
    with transaction.atomic():
        for sa in unmatched_answers:
            # raw_student_id'den tc ve sid ayıkla
            # DAT parse sırasında raw_student_id olarak sid veya tc veya row_num saklanmış olabilir
            sid = sa.raw_student_id or ''
            name_raw = sa.raw_student_name or ''

            tc = (sa.raw_tc_kimlik or '').strip()
            if not tc and sid and len(sid) == 11 and sid.isdigit():
                tc = sid

            matched_student, match_score, match_method = _match_student(
                tc, sid, name_raw,
                ogrenci_by_tc, ogrenci_by_okul_no,
                ogrenci_list, used_student_ids,
            )

            if matched_student:
                sa.student = matched_student
                sa.match_score = match_score
                sa.match_method = match_method
                sa.save(update_fields=['student', 'match_score', 'match_method'])
                newly_matched.append({
                    'answer_id': sa.id,
                    'raw_student_id': sa.raw_student_id,
                    'raw_student_name': sa.raw_student_name,
                    'matched_student_id': matched_student.pk,
                    'matched_student_name': f'{matched_student.ad} {matched_student.soyad}',
                    'match_score': match_score,
                    'match_method': match_method,
                })

    # Session istatistiklerini güncelle
    for session in ExamSession.objects.filter(exam=exam):
        total = StudentAnswer.objects.filter(session=session).count()
        mc = StudentAnswer.objects.filter(session=session, student__isnull=False).count()
        session.matched_count = mc
        session.unmatched_count = total - mc
        session.save(update_fields=['matched_count', 'unmatched_count'])

    if newly_matched:
        from ..services.stored_scores import refresh_exam_scores
        refresh_exam_scores(exam)

    return Response({
        'success': True,
        'total_unmatched': len(unmatched_answers),
        'newly_matched': len(newly_matched),
        'still_unmatched': len(unmatched_answers) - len(newly_matched),
        'matched': newly_matched,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  TOPLU YENİDEN EŞLEŞTİRME — Tüm sınavlardaki eşleşmemiş kayıtları
#                               güncel öğrenci havuzuyla tekrar eşleştir
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def rematch_all_exams(request):
    """
    TÜM sınavlardaki eşleşmemiş (student=NULL) StudentAnswer kayıtlarını
    güncel öğrenci havuzuyla yeniden eşleştir.

    POST /exams/rematch-all/

    Kullanım: Sınav listesi sayfasında tek butonla tüm sınavlardaki
    eşleşmemiş kayıtları toplu olarak eşleştirir.

    Response: {
        success, total_unmatched, newly_matched, still_unmatched,
        exam_results: [{exam_id, exam_name, newly_matched, still_unmatched}, ...]
    }
    """
    from ..interfaces.sube_context import mandatory_olcme_context

    ctx, err = mandatory_olcme_context(request)
    if err:
        return err

    # Eşleşmemiş kayıtları olan sınavları bul (aktif şube kapsamında)
    unmatched_exam_ids = (
        StudentAnswer.objects
        .filter(
            student__isnull=True,
            session__exam__is_active=True,
            session__exam__is_locked=False,
            session__exam__kurum_id=ctx['kurum_id'],
            session__exam__sube_id=ctx['sube_id'],
        )
        .values_list('session__exam_id', flat=True)
        .distinct()
    )
    exams = Exam.objects.filter(
        pk__in=unmatched_exam_ids,
        is_active=True,
        is_locked=False,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    )

    if not exams.exists():
        return Response({
            'success': True,
            'message': 'Eşleşmemiş kayıt yok, tüm öğrenciler zaten eşleştirilmiş.',
            'total_unmatched': 0,
            'newly_matched': 0,
            'still_unmatched': 0,
            'exam_results': [],
        })

    # Her sınav için kurum farklı olabilir, kurum bazlı öğrenci havuzunu cache'le
    kurum_pools: dict[int, tuple] = {}  # (kurum_id, sube_id) → (by_tc, by_okul_no, ogrenci_list)

    def _get_pool(kurum_id, sube_id):
        if (kurum_id, sube_id) in kurum_pools:
            return kurum_pools[(kurum_id, sube_id)]
        pool = _build_student_pool(kurum_id, sube_id)
        kurum_pools[(kurum_id, sube_id)] = pool
        return pool

    total_unmatched = 0
    total_newly_matched = 0
    exam_results = []

    with transaction.atomic():
        for exam in exams:
            all_answers = (
                StudentAnswer.objects
                .filter(session__exam=exam)
                .select_related('student')
            )
            unmatched = list(all_answers.filter(student__isnull=True))
            if not unmatched:
                continue

            # Bu sınavda zaten eşleşmiş ID'ler
            used_ids: set[int] = set()
            for sa in all_answers.filter(student__isnull=False):
                used_ids.add(sa.student_id)

            kurum_id = exam.kurum_id if hasattr(exam, 'kurum_id') else None
            sube_id = exam.sube_id if hasattr(exam, 'sube_id') else None
            by_tc, by_okul_no, olist = _get_pool(kurum_id, sube_id)

            exam_matched = 0
            for sa in unmatched:
                sid = sa.raw_student_id or ''
                name_raw = sa.raw_student_name or ''
                tc = (sa.raw_tc_kimlik or '').strip()
                if not tc and sid and len(sid) == 11 and sid.isdigit():
                    tc = sid

                matched_student, match_score, match_method = _match_student(
                    tc, sid, name_raw,
                    by_tc, by_okul_no, olist, used_ids,
                )
                if matched_student:
                    sa.student = matched_student
                    sa.match_score = match_score
                    sa.match_method = match_method
                    sa.save(update_fields=['student', 'match_score', 'match_method'])
                    exam_matched += 1

            total_unmatched += len(unmatched)
            total_newly_matched += exam_matched

            if exam_matched > 0 or len(unmatched) > 0:
                exam_results.append({
                    'exam_id': exam.id,
                    'exam_name': exam.name,
                    'newly_matched': exam_matched,
                    'still_unmatched': len(unmatched) - exam_matched,
                })

            # Session istatistiklerini güncelle
            for session in ExamSession.objects.filter(exam=exam):
                total = StudentAnswer.objects.filter(session=session).count()
                mc = StudentAnswer.objects.filter(session=session, student__isnull=False).count()
                session.matched_count = mc
                session.unmatched_count = total - mc
                session.save(update_fields=['matched_count', 'unmatched_count'])
            if exam_matched:
                from ..services.stored_scores import refresh_exam_scores
                refresh_exam_scores(exam)
            from ..services.status_sync import sync_exam_completion_status
            sync_exam_completion_status(exam)

    return Response({
        'success': True,
        'total_unmatched': total_unmatched,
        'newly_matched': total_newly_matched,
        'still_unmatched': total_unmatched - total_newly_matched,
        'exam_results': exam_results,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  DAT SAĞLIK DENETİMİ, SANAL OPTİK FORM, SATIR İÇİ DÜZELTME & DIŞA AKTARIM
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def session_audit(request, exam_pk, session_pk):
    """GET /exams/{exam_pk}/results/sessions/{session_pk}/audit/"""
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)
    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)

    from ..services.result_audit import audit_session
    return Response(audit_session(exam, session))


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def student_optical_sheet(request, exam_pk, answer_pk):
    """GET /exams/{exam_pk}/results/students/{answer_pk}/sheet/"""
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)
    sa = (
        StudentAnswer.objects
        .filter(pk=answer_pk, session__exam=exam)
        .select_related('student', 'session')
        .prefetch_related('section_scores')
        .first()
    )
    if sa is None:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)

    from ..services.result_audit import build_optical_sheet
    return Response(build_optical_sheet(exam, sa))


@api_view(['PATCH'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def update_student_answers(request, exam_pk, answer_pk):
    """PATCH /exams/{exam_pk}/results/students/{answer_pk}/answers/

    Body: { answers?: {"1":"A","5":""}, booklet?: "B", raw_student_id?: "...", raw_student_name?: "..." }
    """
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)

    sa = (
        StudentAnswer.objects
        .filter(pk=answer_pk, session__exam=exam)
        .select_related('student', 'session')
        .first()
    )
    if sa is None:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)
    if sa.session.numeric_dat_file:
        return Response(
            {'error': 'Çift DAT satırlarını İki DAT yüklemesini yeniden açarak düzenleyin.'},
            status=400,
        )

    from ..services.result_audit import _build_scoring_maps, build_optical_sheet
    scoring_maps = _build_scoring_maps(exam)
    if scoring_maps is None:
        return Response({'error': 'Cevap anahtarı bulunamadı.'}, status=400)

    sections = scoring_maps['sections']
    sub_sections = scoring_maps['sub_sections']
    total_questions = exam_question_span(sections, sub_sections)

    new_booklet = sa.booklet or 'A'
    if 'booklet' in request.data and request.data['booklet'] is not None:
        cand = str(request.data['booklet']).upper().strip()
        if cand not in ('A', 'B', 'C', 'D'):
            return Response({'error': 'Geçerli bir kitapçık türü girin (A, B, C, D).'}, status=400)
        new_booklet = cand

    merged = dict(sa.answers) if isinstance(sa.answers, dict) else {}
    patch_answers = request.data.get('answers')
    if patch_answers is not None:
        if not isinstance(patch_answers, dict):
            return Response({'error': 'answers alanı sözlük olmalıdır.'}, status=400)
        for q_key, val in patch_answers.items():
            try:
                q_no = int(q_key)
            except (TypeError, ValueError):
                return Response({'error': f'Geçersiz soru numarası: {q_key}'}, status=400)
            if q_no < 1 or q_no > total_questions:
                return Response({'error': f'Soru numarası aralık dışı: {q_no}'}, status=400)
            ch = str(val or '').upper().strip()
            if ch and ch not in ('A', 'B', 'C', 'D', 'E'):
                return Response({'error': f'Geçersiz şık değeri ({q_no}): {ch}'}, status=400)
            merged[str(q_no)] = ch

    raw_chars = [(str(merged.get(str(q), ''))[:1] or ' ') for q in range(1, total_questions + 1)]
    answers_raw = ''.join(raw_chars)

    answers_dict, comparison_dict, section_scores_data, totals = _score_answers(
        answers_raw, total_questions, new_booklet,
        scoring_maps['correct_a'], scoring_maps['b_to_a'], scoring_maps['correct_b'],
        sections, exam.wrong_answer_count, sub_sections,
        exam.per_section_penalty,
    )
    t_correct, t_wrong, t_empty, t_net = totals

    with transaction.atomic():
        if 'booklet' in request.data and request.data['booklet'] is not None:
            sa.booklet = new_booklet
            sa.booklet_auto_detected = False
        if 'raw_student_id' in request.data:
            sa.raw_student_id = str(request.data['raw_student_id'] or '').strip()[:50]
        if 'raw_student_name' in request.data:
            sa.raw_student_name = str(request.data['raw_student_name'] or '').strip()[:200]
        sa.answers = answers_dict
        sa.comparison = comparison_dict
        sa.total_correct = t_correct
        sa.total_wrong = t_wrong
        sa.total_empty = t_empty
        sa.total_net = t_net
        sa.save()

        sa.section_scores.all().delete()
        for sec_id, scores in section_scores_data.items():
            StudentSectionScore.objects.create(
                student_answer=sa,
                section_id=sec_id,
                correct=scores['correct'],
                wrong=scores['wrong'],
                empty=scores['empty'],
                net=scores['net'],
            )

    from ..services.stored_scores import refresh_exam_scores
    refresh_exam_scores(exam)
    sa = (
        StudentAnswer.objects
        .filter(pk=sa.pk)
        .select_related('student', 'session')
        .prefetch_related('section_scores__section')
        .get()
    )
    all_sections_map = {sec.id: sec for sec in sections + sub_sections}
    ss_data = {
        ss.section_id: {
            'correct': ss.correct, 'wrong': ss.wrong,
            'empty': ss.empty, 'net': float(ss.net),
        }
        for ss in sa.section_scores.all()
        if ss.section_id in all_sections_map
    }
    return Response({
        'sheet': build_optical_sheet(exam, sa),
        'section_nets': _build_ordered_section_nets(ss_data, sections, sub_sections),
    })


@api_view(['POST'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def realign_session_view(request, exam_pk, session_pk):
    """POST /exams/{exam_pk}/results/sessions/{session_pk}/realign/"""
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    if lock_err := locked_exam_error(exam):
        return lock_err
    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)
    if not session.dat_file or session.numeric_dat_file or not session.field_mappings:
        return Response({'error': 'Bu oturum kayıtlı DAT ile yeniden hizalamayı desteklemiyor.'}, status=400)

    from ..services.dat_realign import realign_session
    from ..services.stored_scores import refresh_exam_scores

    updated = realign_session(session)
    if updated:
        refresh_exam_scores(exam)
    return Response({'success': True, 'updated': updated})


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def export_session_results(request, exam_pk, session_pk):
    """GET /exams/{exam_pk}/results/sessions/{session_pk}/export/?scope=all|issues|unmatched"""
    import csv
    import io
    from django.http import HttpResponse
    from ..services.result_audit import audit_session

    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)
    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)

    scope = (request.query_params.get('scope') or 'all').lower().strip()
    audit = audit_session(exam, session) if scope == 'issues' else None
    flag_map = audit['row_flags'] if audit else {}

    sections = list(exam.sections.filter(is_sub_section=False).order_by('order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('order'))
    all_sections_map = {sec.id: sec for sec in sections + sub_sections}

    answers = list(
        StudentAnswer.objects
        .filter(session=session)
        .select_related('student')
        .prefetch_related('section_scores__section')
        .order_by('raw_student_id', 'id')
    )

    # Bölüm sütun başlıklarını tüm satırlardan topla
    sec_order: list[str] = []
    rows_data = []
    for idx, sa in enumerate(answers, 1):
        if scope == 'unmatched' and sa.student_id is not None:
            continue
        if scope == 'issues' and str(sa.id) not in flag_map and sa.student_id is not None:
            continue
        ss_data = {
            ss.section_id: {
                'correct': ss.correct, 'wrong': ss.wrong,
                'empty': ss.empty, 'net': float(ss.net),
            }
            for ss in sa.section_scores.all()
            if ss.section_id in all_sections_map
        }
        sec_nets = _build_ordered_section_nets(ss_data, sections, sub_sections)
        for sn in sec_nets:
            if sn not in sec_order:
                sec_order.append(sn)
        rows_data.append((idx, sa, sec_nets))

    def _safe_cell(val):
        text = str(val if val is not None else '')
        if text and text[0] in ('=', '+', '-', '@'):
            return f"'{text}"
        return text

    buf = io.StringIO()
    buf.write('\ufeff')  # UTF-8 BOM — Excel Türkçe karakter uyumu
    writer = csv.writer(buf, delimiter=';')
    headers = [
        'Sıra', 'Optik No', 'TC Kimlik', 'Optik Ad', 'Eşleşen Öğrenci',
        'Yöntem', 'Kitapçık', 'Doğru', 'Yanlış', 'Boş', 'Net',
        *sec_order, 'Uyarılar',
    ]
    writer.writerow(headers)
    for idx, sa, sec_nets in rows_data:
        matched_name = f'{sa.student.ad} {sa.student.soyad}' if sa.student else ''
        flags = ', '.join(flag_map.get(str(sa.id), []))
        writer.writerow([
            idx,
            _safe_cell(sa.raw_student_id),
            _safe_cell(sa.raw_tc_kimlik),
            _safe_cell(sa.raw_student_name),
            _safe_cell(matched_name),
            sa.match_method or ('eşleşmedi' if not sa.student_id else ''),
            sa.booklet,
            sa.total_correct,
            sa.total_wrong,
            sa.total_empty,
            str(float(sa.total_net)).replace('.', ','),
            *[str(sec_nets[sn]).replace('.', ',') if sn in sec_nets else '' for sn in sec_order],
            flags,
        ])

    resp = HttpResponse(buf.getvalue(), content_type='text/csv; charset=utf-8')
    suffix = {'issues': 'uyarilar', 'unmatched': 'eslesmeyenler'}.get(scope, 'sonuclar')
    resp['Content-Disposition'] = f'attachment; filename="sinav_{exam.id}_{suffix}.csv"'
    return resp


def _fit_fixed(val: str, width: int, *, pad_zero: bool = False) -> str:
    text = str(val or '')
    if width <= 0:
        return ''
    if len(text) >= width:
        return text[:width]
    if pad_zero:
        return text.zfill(width)
    return text.ljust(width)


def _patch_line(line: str, mapping_list: list, sa, sec_by_id: dict, sec_by_name: dict, total_q: int) -> str:
    max_end = max((int(m.get('end', 0)) for m in mapping_list), default=0)
    buf = list(line.ljust(max_end))
    ans_dict = sa.answers if isinstance(sa.answers, dict) else {}

    def put(start: int, end: int, value: str, *, pad_zero: bool = False):
        if end <= start or start < 0:
            return
        fitted = _fit_fixed(value, end - start, pad_zero=pad_zero)
        buf[start:end] = list(fitted)

    for m in mapping_list:
        field = str(m.get('field', ''))
        start = int(m.get('start', 0))
        end = int(m.get('end', 0))
        width = end - start
        if width <= 0:
            continue
        if field == 'kitapcik_turu':
            put(start, end, sa.booklet or ' ')
        elif field == 'ogrenci_no':
            orig_slice = line[start:end]
            use_zero = orig_slice.strip().isdigit() and orig_slice.startswith('0')
            put(start, end, sa.raw_student_id or '', pad_zero=use_zero)
        elif field == 'tc_kimlik':
            put(start, end, sa.raw_tc_kimlik or '')
        elif field == 'ad_soyad':
            put(start, end, sa.raw_student_name or '')
        elif field == 'cevaplar':
            chars = ''.join((str(ans_dict.get(str(q), ''))[:1] or ' ') for q in range(1, total_q + 1))
            put(start, end, chars)
        elif field.startswith('ders_'):
            sec = None
            try:
                sec = sec_by_id.get(int(field.replace('ders_', '')))
            except ValueError:
                pass
            if sec is None:
                lbl = str(m.get('label', '')).strip().lower()
                sec = sec_by_name.get(lbl)
            if sec is not None:
                chars = ''.join(
                    (str(ans_dict.get(str(q), ''))[:1] or ' ')
                    for q in range(sec.question_start, sec.question_end + 1)
                )
                put(start, end, chars)
    return ''.join(buf)


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def export_corrected_dat(request, exam_pk, session_pk):
    """GET /exams/{exam_pk}/results/sessions/{session_pk}/export-dat/?encoding=windows-1254|utf-8

    Düzenlenmiş cevapları, kitapçığı ve kimlik alanlarını orijinal sabit genişlikli
    DAT sütun pozisyonlarına koruyarak yazar ve indirilebilir .dat dosyası döndürür.
    """
    import os
    from django.http import HttpResponse

    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return err
    exam = Exam.objects.prefetch_related('sections').get(pk=exam.pk)
    try:
        session = ExamSession.objects.get(pk=session_pk, exam=exam)
    except ExamSession.DoesNotExist:
        return Response({'error': 'Oturum bulunamadı.'}, status=404)

    enc_param = (request.query_params.get('encoding') or 'windows-1254').lower().strip()
    encoding = 'utf-8' if enc_param == 'utf-8' else 'windows-1254'

    sections = list(exam.sections.filter(is_sub_section=False).order_by('question_start', 'order'))
    sub_sections = list(exam.sections.filter(is_sub_section=True).order_by('question_start', 'order'))
    total_q = exam_question_span(sections, sub_sections)
    all_secs = sections + sub_sections
    sec_by_id = {sec.id: sec for sec in all_secs}
    sec_by_name = {sec.name.strip().lower(): sec for sec in all_secs}

    answers = list(
        StudentAnswer.objects
        .filter(session=session)
        .select_related('student')
        .order_by('id')
    )

    out_lines: list[str] = []
    mapping_list = session.field_mappings if isinstance(session.field_mappings, list) else []

    if session.dat_file and not session.numeric_dat_file and mapping_list:
        session.dat_file.open('rb')
        try:
            raw = session.dat_file.read()
        finally:
            session.dat_file.close()
        text = None
        for dec in ('utf-8', 'windows-1254', 'iso-8859-9', 'latin-1'):
            try:
                text = raw.decode(dec)
                break
            except (UnicodeDecodeError, LookupError):
                continue
        if text is None:
            text = raw.decode('latin-1', errors='replace')
        raw_lines = split_dat_lines(text)
        header_line = None
        if session.first_line_is_header and raw_lines:
            header_line = raw_lines[0]
            raw_lines = raw_lines[1:]
        norm_lines = [ln for ln in _normalize_lines(raw_lines) if ln.strip()]
        if header_line is not None:
            out_lines.append(header_line)
        if len(answers) == len(norm_lines):
            for sa, line in zip(answers, norm_lines):
                out_lines.append(_patch_line(line, mapping_list, sa, sec_by_id, sec_by_name, total_q))
        else:
            # Satır silinmiş/eklenmişse kaymayı önlemek için TC veya öğrenci no ile eşleştir
            tc_range = next(((int(m['start']), int(m['end'])) for m in mapping_list if m.get('field') == 'tc_kimlik'), None)
            id_range = next(((int(m['start']), int(m['end'])) for m in mapping_list if m.get('field') == 'ogrenci_no'), None)
            by_tc = {}
            by_id = {}
            for ln in norm_lines:
                if tc_range:
                    k = ln[tc_range[0]:tc_range[1]].strip()
                    if k and k not in by_tc:
                        by_tc[k] = ln
                if id_range:
                    k = ln[id_range[0]:id_range[1]].strip().lstrip('0')
                    if k and k not in by_id:
                        by_id[k] = ln
            for sa in answers:
                orig = None
                if sa.raw_tc_kimlik and sa.raw_tc_kimlik.strip() in by_tc:
                    orig = by_tc[sa.raw_tc_kimlik.strip()]
                elif sa.raw_student_id and sa.raw_student_id.strip().lstrip('0') in by_id:
                    orig = by_id[sa.raw_student_id.strip().lstrip('0')]
                if orig is not None:
                    out_lines.append(_patch_line(orig, mapping_list, sa, sec_by_id, sec_by_name, total_q))
                else:
                    ans_str = ''.join((str((sa.answers or {}).get(str(q), ''))[:1] or ' ') for q in range(1, total_q + 1))
                    out_lines.append(
                        f'{_fit_fixed(sa.raw_student_id, 10)}'
                        f'{_fit_fixed(sa.raw_student_name, 30)}'
                        f'{_fit_fixed(sa.raw_tc_kimlik, 11)}'
                        f'{_fit_fixed(sa.booklet, 1)}'
                        f'{ans_str}'
                    )
    else:
        for sa in answers:
            ans_str = ''.join((str((sa.answers or {}).get(str(q), ''))[:1] or ' ') for q in range(1, total_q + 1))
            out_lines.append(
                f'{_fit_fixed(sa.raw_student_id, 10)}'
                f'{_fit_fixed(sa.raw_student_name, 30)}'
                f'{_fit_fixed(sa.raw_tc_kimlik, 11)}'
                f'{_fit_fixed(sa.booklet, 1)}'
                f'{ans_str}'
            )

    payload = ('\r\n'.join(out_lines) + '\r\n').encode(encoding, errors='replace')
    orig_base = os.path.splitext(os.path.basename(session.original_filename or f'sinav_{exam.id}'))[0]
    safe_base = ''.join(ch if (ch.isalnum() or ch in ('-', '_')) else '_' for ch in orig_base)[:80] or f'sinav_{exam.id}'
    resp = HttpResponse(payload, content_type=f'text/plain; charset={encoding}')
    resp['Content-Disposition'] = f'attachment; filename="duzeltilmis_{safe_base}.dat"'
    return resp
