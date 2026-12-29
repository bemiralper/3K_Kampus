"""
Sonuç Analiz View'ları  (views/analysis_views.py)

Tüm analiz endpoint'leri:
  - exam_analysis_summary     → Genel sınav özet paneli
  - exam_analysis_sections    → Ders bazlı analiz
  - exam_analysis_students    → Öğrenci bazlı detay
  - exam_analysis_rankings    → Sıralama ve yüzdelik dilim
  - exam_analysis_questions   → Madde (soru) analizi
  - exam_analysis_classes     → Sınıf/Şube analizi
  - exam_analysis_strategy    → Strateji önerisi (otomatik yorum)
"""
import logging
import math
import os
from collections import defaultdict

from django.db.models import F, Max, Q, Sum

from rest_framework.decorators import api_view, permission_classes, authentication_classes, renderer_classes
from rest_framework.permissions import IsAuthenticated
from shared.permissions import OlcmeModulePermission
from rest_framework.renderers import JSONRenderer
from rest_framework.response import Response

from shared.export.drf_renderers import CsvRenderer, XlsxRenderer

from ..models import (
    Exam, ExamSection, ExamSession, ExamSessionModel,
    AnswerKey, AnswerKeyItem,
    StudentAnswer, StudentSectionScore,
    ExamParticipant,
)
from ..services.difficulty_bands import (
    BAND_LABEL,
    band_for_correct_pct,
    build_difficulty_index,
    student_difficulty_summary,
)
from ..services.topic_blocks import build_topic_blocks as _build_topic_blocks
from rest_framework.authentication import SessionAuthentication
from ..interfaces.sube_context import get_exam_or_response
from ..services.scoring import (
    _get_linked_tyt_answer,
    build_linked_tyt_index,
    estimate_ranking,
    calculate_percentile,
    calculate_std_dev,
)
from ..services.stored_scores import blocks_for_answers

from apps.ogrenci.domain.models import OgrenciKayit

logger = logging.getLogger(__name__)


def _get_student_alan(student, egitim_yili):
    """
    Öğrencinin alan bilgisini (SAYISAL / SOZEL / ESIT_AGIRLIK) döndürür.
    student: Ogrenci instance veya None
    egitim_yili: Exam.egitim_yili
    Returns: str veya None  (ör. 'SAYISAL', 'SOZEL', 'ESIT_AGIRLIK')
    """
    if not student or not egitim_yili:
        return None
    try:
        kayit = OgrenciKayit.objects.filter(
            ogrenci=student,
            egitim_yili=egitim_yili,
            aktif_mi=True,
        ).select_related('alan', 'sinif__alan').first()
        if not kayit:
            return None
        raw, ad = None, None
        if kayit.alan:
            raw, ad = kayit.alan.kod, kayit.alan.ad
        elif kayit.sinif and kayit.sinif.alan:
            raw, ad = kayit.sinif.alan.kod, kayit.sinif.alan.ad
        return _normalize_alan_kodu(raw) or _normalize_alan_kodu(ad)
    except Exception:
        logger.debug('Öğrenci alan bilgisi okunamadı (student_id=%s)', getattr(student, 'id', None), exc_info=True)
    return None


def _profiles_for_students(exam, student_ids) -> dict:
    """Alan ve sınıfı tek sorguda okur."""
    ids = [sid for sid in student_ids if sid]
    if not ids or not getattr(exam, 'egitim_yili_id', None):
        return {}
    rows = (
        OgrenciKayit.objects
        .filter(
            ogrenci_id__in=ids,
            egitim_yili_id=exam.egitim_yili_id,
            aktif_mi=True,
        )
        .select_related('sinif', 'alan', 'sinif__alan')
    )
    out = {}
    for kayit in rows:
        raw = ad = None
        if kayit.alan_id:
            raw, ad = kayit.alan.kod, kayit.alan.ad
        elif kayit.sinif_id and getattr(kayit.sinif, 'alan_id', None):
            raw, ad = kayit.sinif.alan.kod, kayit.sinif.alan.ad
        out[kayit.ogrenci_id] = {
            'alan': _normalize_alan_kodu(raw) or _normalize_alan_kodu(ad),
            'sinif': _sinif_ad(kayit),
        }
    return out


def _sinif_ad(kayit):
    """Kayıt varsa ve sınıf atanmışsa sınıf adını döner; aksi halde boş string."""
    if kayit and kayit.sinif_id and kayit.sinif:
        return kayit.sinif.ad or ''
    return ''


def _normalize_alan_kodu(alan_kodu: str | None) -> str | None:
    if not alan_kodu:
        return None
    compact = _fold_tr(alan_kodu).replace(' ', '').replace('-', '').replace('_', '')
    return {
        'sayisal': 'SAYISAL',
        'say': 'SAYISAL',
        'sys': 'SAYISAL',
        'esitagirlik': 'ESIT_AGIRLIK',
        'ea': 'ESIT_AGIRLIK',
        'sozel': 'SOZEL',
        'soz': 'SOZEL',
    }.get(compact)


def _is_optional_philosophy_section(name: str) -> bool:
    folded = _fold_tr(name)
    return 'felsefe' in folded and 'secmeli' in folded


def is_unattempted_optional_section(row: dict) -> bool:
    """Seçmeli Felsefe, Din Kültürü'nün yerine çözülür; hiç işaretlenmediyse öğrencinin testi değildir."""
    name = row.get('section_name') or row.get('name') or ''
    if not _is_optional_philosophy_section(name):
        return False
    return not (int(row.get('correct') or 0) or int(row.get('wrong') or 0))


def _section_name_key(name: str) -> str:
    compact = (
        _fold_tr(name)
        .replace(' ', '')
        .replace('-', '')
        .replace('_', '')
        .replace('(', '')
        .replace(')', '')
    )
    return {
        'turkdiliveedebiyati': 'edebiyat',
        'turkdili': 'edebiyat',
        'tde': 'edebiyat',
        'edebiyat': 'edebiyat',
        'tarih1': 'tarih1',
        'cografya1': 'cografya1',
        'tarih2': 'tarih2',
        'cografya2': 'cografya2',
        'felsefegrubu': 'felsefegrubu',
        'dinkulturuveahlakbilgisi': 'dkab',
        'dinkulturu': 'dkab',
        'dkab': 'dkab',
        'matematik': 'matematik',
        'geometri': 'geometri',
        'fizik': 'fizik',
        'kimya': 'kimya',
        'biyoloji': 'biyoloji',
        'felsefesecmeli': 'felsefesecmeli',
    }.get(compact, compact)


# AYT'de öğrencinin çözdüğü dersler — ÖSYM puan türü testleri.
_AYT_ALAN_SECTION_KEYS = {
    'SAYISAL': {'matematik', 'geometri', 'fizik', 'kimya', 'biyoloji'},
    'ESIT_AGIRLIK': {'edebiyat', 'tarih1', 'cografya1', 'matematik', 'geometri'},
    'SOZEL': {
        'edebiyat', 'tarih1', 'cografya1',
        'tarih2', 'cografya2', 'felsefegrubu', 'dkab', 'felsefesecmeli',
    },
}

# Öğrenci alanı → AYT puan türü → sıralama tablosu anahtarı
_ALAN_TO_PUAN_TURU = {'SAYISAL': 'SAY', 'ESIT_AGIRLIK': 'EA', 'SOZEL': 'SOZ'}
_NET_ETIKET = {'SAY': 'SAY NET', 'EA': 'EA NET', 'SOZ': 'SÖZ NET'}
_PUAN_TURU_TO_EXAM_TYPE = {
    'SAY': 'YKS_AYT', 'EA': 'YKS_AYT_EA', 'SOZ': 'YKS_AYT_SOZ',
}


def _ayt_pt_puan(row: dict, pt: str = 'SAY') -> float:
    info = (row.get('puan_turleri') or {}).get(pt) or {}
    return float(info.get('puan') or 0)


def _ayt11_pt_key(alan_kodu: str | None) -> str:
    """11. sınıf AYT sözel alan üretmez; sözel kayıt sayısal sıraya yazılır."""
    pt = _ALAN_TO_PUAN_TURU.get(alan_kodu or '', 'SAY')
    return pt if pt in ('SAY', 'EA') else 'SAY'


AYT11_PT_KEYS = ('SAY', 'EA')


def _competition_rank(value, pool) -> int:
    """Aynı puan aynı sırayı paylaşır (0.005 tolerans); sonraki sıra atlanır."""
    ordered = sorted(pool, reverse=True)
    try:
        val = float(value)
    except (TypeError, ValueError):
        return 0
    for idx, item in enumerate(ordered, 1):
        try:
            if abs(float(item) - val) < 0.005:
                return idx
        except (TypeError, ValueError):
            continue
    return 0


def _assign_competition_ranks(rows: list, key_fn, target_fn) -> None:
    """Sıralanmış veya sırasız satırlara 0.005 toleranslı yarışma sıralaması yazar."""
    ordered = sorted(rows, key=key_fn, reverse=True)
    prev_val = None
    prev_rank = 0
    for idx, row in enumerate(ordered, 1):
        cur_val = float(key_fn(row) or 0)
        rank = prev_rank if (prev_val is not None and abs(cur_val - prev_val) < 0.005) else idx
        target_fn(row, rank)
        prev_val = cur_val
        prev_rank = rank


def _assign_ayt_kurum_ranks(rows: list, pt_keys=('SAY', 'EA', 'SOZ')) -> None:
    """Yayınevi PDF gibi her puan türüne ayrı yarışma kurum sırası yaz; varsayılan sıra SAY."""
    for pt in pt_keys:
        def _set_pt(row, rank, _pt=pt):
            pts = row.get('puan_turleri')
            if pts and _pt in pts:
                pts[_pt]['kurum_ici_sira'] = rank
        _assign_competition_ranks(rows, lambda r, _pt=pt: _ayt_pt_puan(r, _pt), _set_pt)
    rows.sort(key=lambda r: _ayt_pt_puan(r, 'SAY'), reverse=True)
    total_n = len(rows)

    def _set_main(row, rank):
        row['kurum_ici_sira'] = rank
        row['toplam_ogrenci'] = total_n

    _assign_competition_ranks(rows, lambda r: _ayt_pt_puan(r, 'SAY'), _set_main)


def _leaf_area_sections(sections: list, sec_map: dict | None = None) -> list:
    """Alt dersler + çocuğu olmayan ana bölümler (üst toplamlar elenir)."""
    enriched = []
    for row in sections:
        info = (sec_map or {}).get(row.get('section_id'), {})
        name = row.get('section_name') or row.get('name') or info.get('name') or ''
        is_sub = row.get('is_sub_section')
        if is_sub is None:
            is_sub = info.get('is_sub', False)
        parent_id = row.get('parent_id')
        if parent_id is None:
            parent_id = info.get('parent_id')
        enriched.append({
            **row,
            'section_name': name,
            'is_sub_section': bool(is_sub),
            'parent_id': parent_id,
        })
    parents_with_children = {
        row['parent_id'] for row in enriched if row['is_sub_section'] and row['parent_id']
    }
    return [
        row for row in enriched
        if row['is_sub_section'] or row.get('section_id') not in parents_with_children
    ]


def _section_in_alan(name: str, alan_kodu: str | None) -> bool:
    """AYT testinin öğrencinin puan türüne girip girmediği.

    Alan yoksa sayısal kabul edilir; puan hesabı da aynı varsayılanı kullanır.
    """
    alan = _normalize_alan_kodu(alan_kodu) or 'SAYISAL'
    if _is_optional_philosophy_section(name):
        return alan == 'SOZEL'
    allowed = _AYT_ALAN_SECTION_KEYS.get(alan)
    if not allowed:
        return True
    key = _section_name_key(name)
    if key in {'matematik2', 'mat2'}:
        key = 'matematik'
    return key in allowed


def _mark_alan_inclusion(section_details: list, exam_type: str, alan_kodu: str | None) -> None:
    """Ders satırına alana_dahil yazar. Üst satır, çocuğundan biri alandaysa dahildir."""
    for row in section_details:
        if exam_type == 'AYT_11' and row.get('source') != 'tyt':
            from ..services.scoring import AYT_11_SAY_SECTIONS, AYT_11_EA_SECTIONS
            names = AYT_11_EA_SECTIONS if _ayt11_pt_key(alan_kodu) == 'EA' else AYT_11_SAY_SECTIONS
            row['alana_dahil'] = row.get('section_name') in names
        elif exam_type != 'YKS_AYT' or row.get('source') == 'tyt':
            row['alana_dahil'] = True
        else:
            row['alana_dahil'] = _section_in_alan(row.get('section_name') or '', alan_kodu)
    if exam_type not in ('YKS_AYT', 'AYT_11'):
        return
    for row in section_details:
        if row.get('source') == 'tyt' or row.get('is_sub_section'):
            continue
        kids = [
            other for other in section_details
            if other.get('source') != 'tyt'
            and other.get('is_sub_section')
            and other.get('parent_id') == row.get('section_id')
        ]
        if kids:
            row['alana_dahil'] = any(kid.get('alana_dahil') for kid in kids)


def field_question_numbers(spans, alan_kodu) -> set[str]:
    """AYT orta/zor kartına giren A soru numaraları. Kolay bu kümeyle sınırlanmaz."""
    numbers: set[str] = set()
    for name, start, end in spans or []:
        if not _section_in_alan(name, alan_kodu):
            continue
        numbers.update(str(q) for q in range(int(start), int(end) + 1))
    return numbers


def student_alan_question_count(section_details) -> int:
    """Öğrencinin puan türüne giren soru sayısı.

    Üst ders ile alt ders birlikte sayılmaz. Bağlı TYT satırları AYT
    kitapçığına eklenmez. Sayısalda matematik + fen = 80.
    """
    total = 0
    for row in _leaf_area_sections(section_details or []):
        if row.get('source') == 'tyt':
            continue
        if row.get('alana_dahil') is False or is_unattempted_optional_section(row):
            continue
        total += int(row.get('question_count') or 0)
    return total


def _areas_for_student(sections: list, exam_type: str, alan_kodu: str | None, sec_map: dict | None = None) -> list:
    alan = _normalize_alan_kodu(alan_kodu)
    relevant = []
    for row in _leaf_area_sections(sections, sec_map):
        name = row.get('section_name') or ''
        if _is_optional_philosophy_section(name):
            if alan == 'SOZEL':
                relevant.append(row)
            continue
        if exam_type == 'YKS_AYT':
            allowed = _AYT_ALAN_SECTION_KEYS.get(alan or '')
            if allowed and _section_name_key(name) not in allowed:
                continue
        relevant.append(row)
    return relevant


def _pick_strong_weak_areas(
    sections: list,
    exam_type: str,
    alan_kodu: str | None,
    sec_map: dict | None = None,
    limit: int = 2,
) -> tuple[list, list]:
    """Öğrencinin alanına göre güçlü / geliştirilecek dersleri seçer.

    Ham nete göre sıralamak soru sayısı çok olan testi hep güçlü, 5 soruluk testi
    hep zayıf gösterir; bu yüzden net/soru oranı esas alınır.
    """
    candidates = [
        row for row in _areas_for_student(sections, exam_type, alan_kodu, sec_map)
        if not is_unattempted_optional_section(row)
    ]

    by_rate = bool(candidates) and all(int(row.get('question_count') or 0) > 0 for row in candidates)

    def level(row):
        # Karnede görünen tam yüzde. Yuvarlanmış netler (8,67/10 ile 17,33/20)
        # aynı başarıyı binde bir farkla ayırmasın.
        net = float(row.get('net') or 0)
        if by_rate:
            return math.floor(net / int(row['question_count']) * 100 + 0.5)
        return net

    def score(row):
        return (level(row), float(row.get('net') or 0))

    ranked = sorted(candidates, key=score, reverse=True)
    if not ranked:
        return [], []
    if len(ranked) == 1:
        return ranked, []

    def take_with_ties(rows):
        picked = rows[:limit]
        if picked:
            edge = level(picked[-1])
            picked += [row for row in rows[limit:] if level(row) == edge]
        return picked

    strong = take_with_ties(ranked)
    strong_ids = {row.get('section_id') for row in strong}
    weak = take_with_ties([row for row in reversed(ranked) if row.get('section_id') not in strong_ids])
    return strong, weak


def _area_payload(rows: list) -> list[dict]:
    payload = []
    for row in rows:
        count = int(row.get('question_count') or 0)
        net = row.get('net') or 0
        item = {'name': row.get('section_name') or row.get('name') or '', 'net': net}
        if count:
            item['basari'] = math.floor(float(net) / count * 100 + 0.5)
        if row.get('diff_kurum') is not None:
            item['diff_kurum'] = row.get('diff_kurum')
        payload.append(item)
    return payload


KARNE_HISTORY_LIMIT = 6


def _karne_net_history(exam, answer) -> list[dict]:
    """Aynı dönem/tür/soru sayısı; her sınavın son cevabı ve mevcut sınavda biten seri."""
    if not answer.student_id:
        return []
    qs = StudentAnswer.objects.filter(
        student_id=answer.student_id,
        session__exam__exam_type=exam.exam_type,
        session__exam__kurum_id=exam.kurum_id,
        session__exam__egitim_yili_id=exam.egitim_yili_id,
        session__status='COMPLETED',
    ).select_related('session__exam').prefetch_related('section_scores__section')
    if exam.exam_date:
        qs = qs.filter(
            Q(session__exam__exam_date__lt=exam.exam_date)
            | Q(session__exam__exam_date=exam.exam_date,
                session__exam__created_at__lt=exam.created_at)
            | Q(session__exam__exam_date=exam.exam_date,
                session__exam__created_at=exam.created_at, session__exam_id__lte=exam.id)
            | Q(session__exam_id=exam.id)
        )
    else:
        qs = qs.filter(Q(session__exam__created_at__lt=exam.created_at)
                       | Q(session__exam__created_at=exam.created_at, session__exam_id__lte=exam.id))
    latest_ids = qs.order_by().values('session__exam_id').annotate(last=Max('id')).values('last')
    question_count = exam.total_questions
    qs = qs.filter(id__in=latest_ids).annotate(history_question_count=Sum(
        'session__exam__sections__question_count',
        filter=Q(session__exam__sections__is_sub_section=False),
    )).filter(history_question_count=question_count)
    order = ['-session__exam__created_at', '-session__exam_id', '-id']
    if exam.exam_date:
        order.insert(0, '-session__exam__exam_date')
    qs = qs.order_by(*order)[:KARNE_HISTORY_LIMIT]
    history, seen = [], set()
    alan = _get_student_alan(answer.student, exam.egitim_yili)
    for row in qs:
        past = row.session.exam
        if past.id in seen:
            continue
        seen.add(past.id)
        # Eski bir yüklemenin karnesi açıldığında mevcut nokta o yüklemeye aittir.
        if past.id == exam.id:
            row = answer
        sections = list(row.section_scores.all())
        parents = {ss.section.parent_section_id for ss in sections if ss.section.is_sub_section}
        field_net = sum(float(ss.net or 0) for ss in sections
                        if ss.section_id not in parents and _section_in_alan(ss.section.name, alan))
        history.append({
            'exam_id': past.id, 'answer_id': row.id, 'exam_name': past.name or '',
            'exam_date': str(past.exam_date) if past.exam_date else None,
            'toplam_net': field_net if exam.exam_type == 'YKS_AYT' else _safe_float(row.total_net),
            'section_nets': {ss.section.name: _safe_float(ss.net) for ss in sections},
            'is_current': past.id == exam.id,
        })
        if len(history) >= KARNE_HISTORY_LIMIT:
            break
    if not any(h['is_current'] for h in history):
        return []
    return list(reversed(history))


_TR_FOLD = str.maketrans('çğıöşüÇĞİÖŞÜ', 'cgiosuCGIOSU')


def _fold_tr(text: str) -> str:
    return (text or '').translate(_TR_FOLD).casefold()


def _kutuphane_student_ids(student_ids, egitim_yili) -> set[int]:
    from apps.ogrenci.services.hizmet_erisim import ogrenci_ids_with_hizmet_turu

    ids = [sid for sid in student_ids if sid]
    if not ids:
        return set()
    year_id = getattr(egitim_yili, 'pk', egitim_yili)
    return ogrenci_ids_with_hizmet_turu(
        'kutuphane',
        egitim_yili_id=year_id,
        ogrenci_ids=ids,
        aktif_ogrenci=False,
    )


_TR_UPPER = str.maketrans({'i': 'İ', 'ı': 'I'})
_TR_LOWER = str.maketrans({'I': 'ı', 'İ': 'i'})


def _tr_title(value: str) -> str:
    """Optik formdaki büyük harf adı, kayıtlı öğrenci adıyla aynı düzene çevirir."""
    words = []
    for word in (value or '').split():
        if not word:
            continue
        first = word[0].translate(_TR_UPPER).upper()
        rest = word[1:].translate(_TR_LOWER).lower()
        words.append(first + rest)
    return ' '.join(words)


def _display_student_name(answer) -> str:
    """Eşleşmiş kayıtta sistemdeki ad; eşleşmeyende ham adın baş harf düzeni."""
    student = getattr(answer, 'student', None)
    if getattr(answer, 'student_id', None) and student:
        return f'{student.ad} {student.soyad}'.strip()
    raw = (getattr(answer, 'raw_student_name', None) or '').strip()
    if raw:
        return _tr_title(raw)
    return (getattr(answer, 'raw_student_id', None) or '').strip()


def _program_label(
    sinif_adi: str,
    has_kutuphane: bool,
    has_deneme_kayit: bool,
    gunu_birlik_label: str = '',
) -> str:
    """Sınıf yoksa: kütüphane, günü birlik seviyesi, deneme kulübü, yoksa boş."""
    if sinif_adi:
        return sinif_adi
    if has_kutuphane:
        return 'Kütüphane'
    if gunu_birlik_label:
        return gunu_birlik_label
    if has_deneme_kayit:
        return 'Deneme Kulübü'
    return ''


def _gunu_birlik_labels(exam, student_ids) -> dict[int, str]:
    """Sınıfı olmayan günü birlik katılımcının seviye etiketi."""
    from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

    ids = [sid for sid in student_ids if sid]
    if not ids:
        return {}
    labels: dict[int, str] = {}
    rows = (
        ExamParticipant.objects.filter(
            exam=exam,
            student_id__in=ids,
            student__kayit_turu=GUNU_BIRLIK_CODE,
        )
        .select_related('sinif_seviyesi')
        .order_by('id')
    )
    for row in rows:
        if row.student_id in labels:
            continue
        seviye = (row.sinif_seviyesi.ad or '').strip() if row.sinif_seviyesi_id else ''
        labels[row.student_id] = f'{seviye} · Tek deneme' if seviye else 'Tek deneme'
    return labels


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  YARDIMCILAR
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _get_exam_or_404(request, exam_pk):
    exam, err = get_exam_or_response(request, exam_pk)
    if err:
        return None, err
    try:
        exam = Exam.objects.select_related('kurum', 'sube', 'linked_tyt_exam').prefetch_related(
            'sections', 'sections__sub_sections',
            'linked_tyt_exam__sections',
        ).get(pk=exam.pk)
    except Exam.DoesNotExist:
        return None, Response({'error': 'Sınav bulunamadı.'}, status=404)
    if request.method != 'GET':
        from ..services.dat_realign import realign_exam_if_needed
        from ..services.exam_templates import realign_section_bindings
        realign_exam_if_needed(exam)
        realign_section_bindings(exam)
    return exam, None


def _earlier_exams(exam):
    """Aynı tür, kurum ve şubede bu sınavdan önce yapılmış sonuçlu sınavlar; yeniden eskiye.

    Sıra sınav tarihidir, kayıt sırası değil; aynı gün yapılanlarda kayıt zamanı.
    """
    qs = (
        Exam.objects
        .filter(
            exam_type=exam.exam_type,
            kurum=exam.kurum,
            is_active=True,
            status__in=['RESULTS_UPLOADED', 'COMPLETED'],
        )
        .exclude(pk=exam.pk)
    )
    if exam.sube_id:
        qs = qs.filter(sube_id=exam.sube_id)
    if exam.exam_date:
        qs = qs.filter(
            Q(exam_date__lt=exam.exam_date)
            | Q(exam_date=exam.exam_date, created_at__lt=exam.created_at)
        )
    else:
        qs = qs.filter(exam_date__isnull=True, created_at__lt=exam.created_at)
    return qs.order_by(F('exam_date').desc(nulls_last=True), '-created_at')


def _previous_exam_answers(exam, *, scan: int = 5):
    """Sonucu olan en yakın önceki sınav ve cevapları; yoksa (None, None)."""
    for prev in _earlier_exams(exam)[:scan]:
        prev_answers = _get_session_answers(prev)
        if prev_answers.exists():
            return prev, prev_answers
    return None, None


def _optional_section_ids(sections) -> set[int]:
    """Ana testin soru aralığı dışında kalan alt bölüm (ör. TYT Felsefe seçmelisi)."""
    by_id = {sec.id: sec for sec in sections}
    ids = set()
    for sec in sections:
        if not sec.is_sub_section or not sec.parent_section_id:
            continue
        parent = by_id.get(sec.parent_section_id)
        if parent and (sec.question_start > parent.question_end or sec.question_end < parent.question_start):
            ids.add(sec.id)
    return ids


def _latest_unmatched_answer_ids(exam) -> list[int]:
    """Eşleşmemiş optik satırları. Aynı ham kimlik birden fazla yüklemedeyse son kayıt."""
    rows = (
        StudentAnswer.objects
        .filter(session__exam=exam, session__status='COMPLETED', student__isnull=True)
        .order_by('id')
        .values_list('id', 'raw_student_id', 'raw_student_name')
    )
    by_key: dict[str, int] = {}
    for answer_id, raw_id, raw_name in rows:
        key = (raw_id or '').strip() or (raw_name or '').strip() or f'#{answer_id}'
        by_key[key] = answer_id
    return list(by_key.values())


def _get_session_answers(exam, session_id=None, *, include_unmatched=False):
    """Sınav veya belirli bir oturumdaki öğrenci cevapları.

    Özet ve ortalamalar eşleşmiş satırlardan hesaplanır. Sıralama ve öğrenci
    detay listesi eşleşmemiş optik satırlarını da ister. Tüm oturumlar birlikte istendiğinde
    aynı öğrencinin birden fazla yüklemede yer alması durumunda yalnızca en
    güncel yükleme sayılır (aksi halde çift sayım olur).
    """
    base = StudentAnswer.objects.filter(
        session__exam=exam,
        session__status='COMPLETED',
    )
    if not include_unmatched:
        base = base.filter(student__isnull=False)
    qs = base.select_related('student', 'session').prefetch_related('section_scores__section')

    if session_id:
        return qs.filter(session_id=session_id)

    latest_ids = (
        StudentAnswer.objects
        .filter(session__exam=exam, session__status='COMPLETED', student__isnull=False)
        .values('student_id')
        .annotate(latest_id=Max('id'))
        .values_list('latest_id', flat=True)
    )
    if not include_unmatched:
        return qs.filter(id__in=latest_ids)
    unmatched_ids = _latest_unmatched_answer_ids(exam)
    return qs.filter(Q(id__in=latest_ids) | Q(id__in=unmatched_ids))


def _participant_sessions_by_student(exam, sessions) -> dict:
    """Öğrenci → katıldığı sınav oturumları. Yoklama listesindeki atama esastır."""
    by_id = {sess.id: sess for sess in sessions}
    grouped = defaultdict(list)
    if not by_id:
        return grouped
    seen = set()
    pairs = ExamParticipant.objects.filter(
        exam=exam,
        exam_session_id__in=by_id,
    ).values_list('student_id', 'exam_session_id')
    for student_id, session_id in pairs:
        key = (student_id, session_id)
        if key in seen:
            continue
        seen.add(key)
        grouped[student_id].append(by_id[session_id])
    return grouped


def _pick_exam_session_for_answer(sessions, answer, participant_sessions=None):
    """Öğrencinin girdiği sınav oturumunu seçer (çoklu oturumda).

    Önce öğrencinin katılımcı kaydındaki oturum gelir. Kayıt yoksa bölüm
    örtüşmesi ve tarih yedeği kullanılır.
    """
    if not sessions:
        return None

    owned = []
    student_id = getattr(answer, 'student_id', None)
    if participant_sessions is not None and student_id:
        owned = list(participant_sessions.get(student_id) or [])
    if len(owned) == 1:
        return owned[0]

    pool = owned or list(sessions)
    if len(pool) == 1:
        return pool[0]

    dat_created = getattr(getattr(answer, 'session', None), 'created_at', None)
    if dat_created:
        same_day = [s for s in pool if s.session_date and s.session_date == dat_created.date()]
        if len(same_day) == 1:
            return same_day[0]
        if same_day:
            pool = same_day

    scored_ids = set()
    for ss in answer.section_scores.all():
        if (ss.correct or 0) + (ss.wrong or 0) + (ss.empty or 0) > 0:
            scored_ids.add(ss.section_id)
    best, best_overlap = None, 0
    for sess in pool:
        ids = set(sess.sections.values_list('id', flat=True))
        if not ids:
            continue
        overlap = len(ids & scored_ids)
        if overlap > best_overlap:
            best, best_overlap = sess, overlap
    if best and best_overlap:
        return best

    from datetime import time as time_cls
    dated = [s for s in pool if s.session_date]
    if dated:
        dated.sort(key=lambda s: (s.session_date, s.start_time or time_cls.min, s.order, s.id))
        return dated[0]
    return pool[0]


def _student_session_fields(exam, answer, sessions=None, participant_sessions=None):
    """Öğrencinin oturum tarihi ve başlama saati."""
    if sessions is None:
        sessions = list(
            ExamSessionModel.objects.filter(exam=exam)
            .prefetch_related('sections')
            .order_by('order', 'id')
        )
    if participant_sessions is None:
        participant_sessions = _participant_sessions_by_student(exam, sessions)
    chosen = _pick_exam_session_for_answer(sessions, answer, participant_sessions)
    session_date = chosen.session_date if chosen else None
    start_time = chosen.start_time if chosen else None
    end_time = chosen.end_time if chosen else None
    session_name = (chosen.name or '') if chosen else ''
    if not session_date:
        session_date = exam.exam_date
    return {
        'session_name': session_name,
        'session_date': session_date.isoformat() if session_date else None,
        'session_start_time': start_time.strftime('%H:%M') if start_time else None,
        'session_end_time': end_time.strftime('%H:%M') if end_time else None,
    }


def _student_photo_fields(student):
    """Öğrenci profil foto URL (UI) ve dosya yolu (PDF)."""
    if not student:
        return None, None
    foto = getattr(student, 'profil_foto', None)
    if not foto:
        return None, None
    url = None
    path = None
    try:
        url = foto.url or None
    except (ValueError, AttributeError):
        url = None
    try:
        path = foto.path
        if not path or not os.path.isfile(path):
            path = None
    except (ValueError, AttributeError, OSError):
        path = None
    return url, path


def _safe_float(val):
    if val is None:
        return 0.0
    return float(val)


def _resolve_ranking_year(request, exam):
    raw = request.query_params.get('ranking_year')
    request_year = None
    if raw not in (None, ''):
        try:
            request_year = int(raw)
        except (TypeError, ValueError):
            request_year = None
    from ..services.scoring_settings import resolve_puan_yili
    return resolve_puan_yili(exam, request_year)


def _median(values):
    """Medyan hesapla."""
    if not values:
        return 0.0
    sorted_v = sorted(values)
    n = len(sorted_v)
    if n % 2 == 0:
        return (sorted_v[n // 2 - 1] + sorted_v[n // 2]) / 2
    return sorted_v[n // 2]


def _build_section_map(exam):
    """Section id → name map + alt bölüm ilişkileri."""
    sections = exam.sections.all().order_by('order')
    sec_map = {}
    for sec in sections:
        sec_map[sec.id] = {
            'id': sec.id,
            'name': sec.name,
            'question_count': sec.question_count,
            'question_start': sec.question_start,
            'question_end': sec.question_end,
            'is_sub': sec.is_sub_section,
            'parent_id': sec.parent_section_id,
        }
    return sec_map


def _section_score_detail(ss, sec_info, kurum_avg, sinif_avg, *, source='ayt', name=None):
    """Karne Ders/Test satırı — AYT ve bağlı TYT aynı şema."""
    q_count = sec_info.get('question_count', 1) or 1
    net_val = _safe_float(ss.net)
    attempted = ss.correct + ss.wrong
    return {
        'section_id': ss.section_id,
        'section_name': name if name is not None else ss.section.name,
        'is_sub_section': sec_info.get('is_sub', False),
        'parent_id': sec_info.get('parent_id'),
        'correct': ss.correct,
        'wrong': ss.wrong,
        'empty': ss.empty,
        'net': net_val,
        'question_count': q_count,
        'verimlilik': round((net_val / q_count) * 100, 1) if q_count else 0,
        'kurum_avg_net': kurum_avg,
        'sinif_avg_net': sinif_avg,
        'kurum_verimlilik': round((kurum_avg / q_count) * 100, 1) if q_count else 0,
        'sinif_verimlilik': round((sinif_avg / q_count) * 100, 1) if q_count else 0,
        'diff_kurum': round(net_val - kurum_avg, 2),
        'diff_sinif': round(net_val - sinif_avg, 2),
        'bos_potansiyel': round(ss.empty * 0.25, 2),
        'hata_orani': round((ss.wrong / attempted) * 100, 1) if attempted else 0,
        'source': source,
    }


def _linked_tyt_section_details(exam, answer, all_answers, sinif_student_ids, index=None):
    """AYT karnesine bağlı TYT sınavının Ders/Test satırlarını ekler."""
    if not getattr(exam, 'linked_tyt_exam_id', None):
        return []

    tyt_answer = _get_linked_tyt_answer(
        exam, answer.student_id, answer.raw_student_name, answer.raw_student_id, index=index,
    )
    if not tyt_answer:
        return []

    tyt_exam = exam.linked_tyt_exam
    tyt_sec_map = _build_section_map(tyt_exam)
    ayt_student_ids = [a.student_id for a in all_answers if a.student_id]
    cohort_students = set(ayt_student_ids)
    tyt_cohort = [a for a in _get_session_answers(tyt_exam) if a.student_id in cohort_students]
    cohort_ids = {ta.id for ta in tyt_cohort}
    if tyt_answer.id not in cohort_ids:
        tyt_cohort.append(tyt_answer)

    kurum_nets = defaultdict(list)
    sinif_nets = defaultdict(list)
    sinif_id_set = set(sinif_student_ids or [])
    for ta in tyt_cohort:
        for ss in ta.section_scores.all():
            n = _safe_float(ss.net)
            kurum_nets[ss.section_id].append(n)
            if ta.student_id and ta.student_id in sinif_id_set:
                sinif_nets[ss.section_id].append(n)

    kurum_avgs = {
        sec_id: round(sum(vals) / len(vals), 2) if vals else 0
        for sec_id, vals in kurum_nets.items()
    }
    sinif_avgs = {
        sec_id: round(sum(vals) / len(vals), 2) if vals else 0
        for sec_id, vals in sinif_nets.items()
    }

    score_by_sec = {ss.section_id: ss for ss in tyt_answer.section_scores.all()}
    rows = []
    for sec in tyt_exam.sections.all().order_by('order'):
        ss = score_by_sec.get(sec.id)
        if not ss:
            continue
        info = tyt_sec_map.get(sec.id, {})
        display = sec.name if info.get('is_sub') else f'TYT · {sec.name}'
        rows.append(_section_score_detail(
            ss, info,
            kurum_avgs.get(sec.id, 0),
            sinif_avgs.get(sec.id, 0),
            source='tyt',
            name=display,
        ))
    return rows


def _exam_type_short(exam_type: str) -> str:
    return {
        'YKS_TYT': 'TYT',
        'YKS_AYT': 'AYT',
        'AYT_11': '11 AYT',
        'TYT_11': '11 TYT',
        'LGS': 'LGS',
        'LGS_7': 'LGS 7',
        'DENEME': 'Deneme',
    }.get(exam_type or '', exam_type or '')


def _pick_answer_key(exam, booklet: str):
    qs = exam.answer_keys.all()
    if booklet:
        found = qs.filter(booklet=booklet).first()
        if found:
            return found
    return qs.filter(is_primary=True).first() or qs.first()


def _leaf_section_for_question(exam, question_number: int):
    """Soru numarasının güncel yaprak dersini bul (eski answer-key FK'sine güvenme)."""
    sections = list(exam.sections.all())
    parents_with_children = {
        sec.parent_section_id for sec in sections
        if sec.is_sub_section and sec.parent_section_id
    }
    leaves = [
        sec for sec in sections
        if sec.is_sub_section or sec.id not in parents_with_children
    ]
    return next(
        (sec for sec in leaves if sec.question_start <= question_number <= sec.question_end),
        None,
    )


def _answer_grid_group_key(sec) -> tuple:
    """Aynı ana testteki yaprakları birleştir; seçmeli felsefe ayrı blok kalır."""
    from ..services.exam_templates import OPTIONAL_PHILOSOPHY_NAME

    if (sec.name or '') == OPTIONAL_PHILOSOPHY_NAME:
        return ('opt', sec.id)
    if sec.is_sub_section and sec.parent_section_id:
        return ('parent', sec.parent_section_id)
    return ('leaf', sec.id)


def _build_answer_grids(exam, comparison: dict) -> list:
    """Optik form ders sırası: ana test blokları, her blokta 1…n."""
    sections = list(
        exam.sections.all()
        .select_related('parent_section')
        .order_by('question_start', 'id')
    )
    parents_with_children = {
        sec.parent_section_id
        for sec in sections
        if sec.is_sub_section and sec.parent_section_id
    }
    leaves = [
        sec for sec in sections
        if sec.is_sub_section or sec.id not in parents_with_children
    ]

    grouped: list[tuple[tuple, list]] = []
    for sec in leaves:
        key = _answer_grid_group_key(sec)
        if grouped and grouped[-1][0] == key:
            grouped[-1][1].append(sec)
        else:
            grouped.append((key, [sec]))

    grids = []
    for key, secs in grouped:
        kind, _gid = key
        first = secs[0]
        parent = first.parent_section if kind == 'parent' else None
        section_id = parent.id if parent else first.id
        section_name = parent.name if parent else first.name
        questions = []
        n = 0
        for sec in secs:
            for q in range(sec.question_start, sec.question_end + 1):
                n += 1
                comp = comparison.get(str(q)) or {}
                questions.append({
                    'q': q,
                    'n': n,
                    'given': (comp.get('given') or '').strip().upper(),
                    'correct': (comp.get('correct') or '').strip().upper(),
                    'result': comp.get('result') or 'empty',
                })
        if questions:
            grids.append({
                'section_id': section_id,
                'section_name': section_name,
                'questions': questions,
            })
    return grids


def _build_scoring_nets(answer, exam) -> dict:
    """
    Puan hesaplama için section_nets sözlüğü oluştur.

    TYT: Sadece 4 ana bölüm (Türkçe, Sosyal Bilimler, Temel Matematik, Fen Bilimleri).
         Alt bölümler (Fizik, Kimya, Matematik vb.) ana bölümün içinde zaten sayılıyor.
         Alt bölüm gönderilirse çift sayım olur — ÖRN: "Matematik" alt bölüm → "Temel Matematik"
         katsayısı ikinci kez uygulanır ve puan 500'ü aşar!

    AYT: Ana bölüm neti öncelikli. Alt bölüm neti sadece ana bölümle
         isim çakışması yoksa eklenir (ör: Fizik, Kimya, Biyoloji ayrı katsayılı).
    """
    is_tyt = exam.exam_type in ('YKS_TYT', 'TYT_11', 'DENEME', 'LGS', 'LGS_7')

    result = {}
    for ss in answer.section_scores.all():
        sec = ss.section
        net_val = _safe_float(ss.net)

        if is_tyt:
            # TYT: Sadece ana bölümlerin netlerini al
            if not sec.is_sub_section:
                result[sec.name] = net_val
        else:
            # AYT: Ana bölüm öncelikli, alt bölüm çakışmazsa eklenir
            if not sec.is_sub_section:
                result[sec.name] = net_val
            else:
                if sec.name not in result:
                    result[sec.name] = net_val

    return result


def _scores_from_block(exam, block, alan_kodu, ranking_year):
    """Kayıtlı puan satırını ekranın beklediği sözlüğe çevirir. Formül çalışmaz."""
    block = block or {}
    if exam.exam_type == 'YKS_AYT':
        pts = block.get('puan_turleri') or {}
        pt_key = _ALAN_TO_PUAN_TURU.get(alan_kodu, 'SAY')
        chosen = pts.get(pt_key) or {}
        score_data = {
            'puan': float(chosen.get('puan') or 0),
            'ham_puan': float(chosen.get('ham_puan') or 0),
            'ayt_net': float(chosen.get('ayt_net') or 0),
            'tyt_net': float(chosen.get('tyt_net') or 0),
        }
        all_scores_data = {
            pt: {
                'puan': float(d.get('puan') or 0),
                'ham_puan': float(d.get('ham_puan') or 0),
                'ayt_net': float(d.get('ayt_net') or 0),
                'tyt_net': float(d.get('tyt_net') or 0),
            }
            for pt, d in pts.items()
        }
        puan_turleri = {}
        for pt, data in all_scores_data.items():
            est = estimate_ranking(
                data['puan'], _PUAN_TURU_TO_EXAM_TYPE.get(pt, 'YKS_AYT'), ranking_year,
            )
            puan_turleri[pt] = {
                **data,
                'tahmini_siralama': est.get('tahmini_siralama'),
                'yuzdelik_dilim': est.get('yuzdelik_dilim'),
            }
        return score_data, _PUAN_TURU_TO_EXAM_TYPE[pt_key], puan_turleri, all_scores_data, pt_key

    if exam.exam_type == 'AYT_11' and block.get('puan_turleri'):
        pts = block.get('puan_turleri') or {}
        pt_key = _ayt11_pt_key(alan_kodu)
        chosen = pts.get(pt_key) or {}
        score_data = {
            'puan': float(chosen.get('puan') or 0),
            'ham_puan': float(chosen.get('ham_puan') or 0),
            'ayt_net': float(chosen.get('ayt_net') or 0),
            'tyt_net': 0.0,
        }
        all_scores_data = {
            pt: {
                'puan': float((d or {}).get('puan') or 0),
                'ham_puan': float((d or {}).get('ham_puan') or 0),
                'ayt_net': float((d or {}).get('ayt_net') or 0),
                'tyt_net': 0.0,
            }
            for pt, d in pts.items() if pt in ('SAY', 'EA')
        }
        puan_turleri = {
            pt: {**data, 'tahmini_siralama': None, 'yuzdelik_dilim': None}
            for pt, data in all_scores_data.items()
        }
        return score_data, 'AYT_11', puan_turleri, all_scores_data, pt_key

    score_data = {
        'puan': float(block.get('puan') or 0),
        'ham_puan': float(block.get('ham_puan') or 0),
    }
    return score_data, exam.exam_type, None, None, None


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  1️⃣ GENEL SINAV ÖZET PANELİ
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_summary(request, exam_pk):
    """
    Genel sınav özet paneli.

    GET /exams/{exam_pk}/analysis/summary/?session_id=X
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    ranking_year = _resolve_ranking_year(request, exam)
    answers = list(_get_session_answers(exam, session_id))

    if not answers:
        return Response({
            'exam_name': exam.name,
            'exam_type': exam.exam_type,
            'exam_date': str(exam.exam_date) if exam.exam_date else None,
            'katilim': 0,
            'message': 'Henüz sonuç yüklenmedi.',
        })

    total_students = len(answers)
    nets = [_safe_float(a.total_net) for a in answers]
    blocks = blocks_for_answers(exam, answers, ranking_year)

    is_ayt = exam.exam_type == 'YKS_AYT'
    is_ayt11 = exam.exam_type == 'AYT_11'

    # Kayıtlı puan (TYT → TYT, AYT özeti → SAY)
    scores = []
    ayt_all_scores = []
    for a in answers:
        block = blocks.get(a.id) or {}
        if is_ayt:
            pts = block.get('puan_turleri') or {}
            all_scores_data = {
                pt: {'puan': float((row or {}).get('puan') or 0)}
                for pt, row in pts.items()
            }
            ayt_all_scores.append(all_scores_data)
            scores.append(float((pts.get('SAY') or {}).get('puan') or 0))
        elif is_ayt11:
            pts = block.get('puan_turleri') or {}
            ayt_all_scores.append({
                pt: {'puan': float((pts.get(pt) or {}).get('puan') or 0)}
                for pt in AYT11_PT_KEYS
            })
            scores.append(float((pts.get('SAY') or {}).get('puan') or 0))
        else:
            scores.append(float(block.get('puan') or 0))

    avg_net = sum(nets) / len(nets) if nets else 0
    median_net = _median(nets)
    max_net = max(nets) if nets else 0
    min_net = min(nets) if nets else 0
    std_dev_net = calculate_std_dev(nets)

    avg_score = sum(scores) / len(scores) if scores else 0
    max_score = max(scores) if scores else 0
    min_score = min(scores) if scores else 0
    std_dev_score = calculate_std_dev(scores)

    # AYT puan türleri istatistikleri
    puan_turleri = None
    if (is_ayt or is_ayt11) and ayt_all_scores:
        puan_turleri = {}
        for pt in (('SAY', 'EA', 'SOZ') if is_ayt else AYT11_PT_KEYS):
            pt_scores = [s[pt]['puan'] for s in ayt_all_scores]
            puan_turleri[pt] = {
                'ortalama': round(sum(pt_scores) / len(pt_scores), 2) if pt_scores else 0,
                'max': round(max(pt_scores), 2) if pt_scores else 0,
                'min': round(min(pt_scores), 2) if pt_scores else 0,
                'std_sapma': calculate_std_dev(pt_scores),
            }

    # Başarı yüzdesi: toplam soru sayısının %50'sinden fazla net yapanlar
    total_q = exam.total_questions
    threshold = total_q * 0.5 if total_q else 60  # varsayılan 60
    success_count = sum(1 for n in nets if n >= threshold)
    success_pct = round((success_count / total_students) * 100, 1) if total_students else 0

    # Önceki sınava göre değişim
    trend = None
    prev_exam, prev_answers = _previous_exam_answers(exam)
    if prev_exam:
        prev_nets = [_safe_float(a.total_net) for a in prev_answers]
        prev_avg = sum(prev_nets) / len(prev_nets) if prev_nets else 0
        diff = round(avg_net - prev_avg, 2)
        trend = {
            'prev_exam_name': prev_exam.name,
            'prev_avg_net': round(prev_avg, 2),
            'diff': diff,
            'direction': 'up' if diff > 0 else 'down' if diff < 0 else 'same',
        }

    # Oturum listesi
    sessions = ExamSession.objects.filter(exam=exam, status='COMPLETED').values(
        'id', 'original_filename', 'total_rows', 'created_at'
    )

    return Response({
        'exam_name': exam.name,
        'exam_type': exam.exam_type,
        'exam_type_display': exam.get_exam_type_display(),
        'exam_date': str(exam.exam_date) if exam.exam_date else None,
        'total_questions': total_q,

        'katilim': total_students,
        'ortalama_net': round(avg_net, 2),
        'medyan_net': round(median_net, 2),
        'max_net': round(max_net, 2),
        'min_net': round(min_net, 2),
        'std_sapma_net': std_dev_net,

        'ortalama_puan': round(avg_score, 2),
        'max_puan': round(max_score, 2),
        'min_puan': round(min_score, 2),
        'std_sapma_puan': std_dev_score,

        'basari_yuzdesi': success_pct,
        'basari_esik': threshold,

        # AYT sınavları için SAY/EA/SÖZ puan istatistikleri
        'puan_turleri': puan_turleri,

        'linked_tyt_exam': {
            'id': exam.linked_tyt_exam.id,
            'name': exam.linked_tyt_exam.name,
        } if hasattr(exam, 'linked_tyt_exam') and exam.linked_tyt_exam else None,

        'trend': trend,
        'sessions': list(sessions),
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  2️⃣ DERS BAZLI ANALİZ
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_sections(request, exam_pk):
    """
    Ders bazlı analiz.

    GET /exams/{exam_pk}/analysis/sections/?session_id=X
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    answers = _get_session_answers(exam, session_id)
    sec_map = _build_section_map(exam)

    if not answers.exists():
        return Response({'sections': [], 'message': 'Sonuç yok.'})

    # Tüm section score'larını topla
    all_scores = StudentSectionScore.objects.filter(
        student_answer__in=answers,
    ).select_related('section')

    # Section bazında gruplama
    section_data = defaultdict(lambda: {
        'nets': [], 'corrects': [], 'wrongs': [], 'empties': [],
    })

    for ss in all_scores:
        sid = ss.section_id
        section_data[sid]['nets'].append(_safe_float(ss.net))
        section_data[sid]['corrects'].append(ss.correct)
        section_data[sid]['wrongs'].append(ss.wrong)
        section_data[sid]['empties'].append(ss.empty)

    result_sections = []
    for sid, data in section_data.items():
        sec_info = sec_map.get(sid, {})
        if not sec_info:
            continue

        nets = data['nets']
        corrects = data['corrects']
        wrongs = data['wrongs']
        empties = data['empties']
        q_count = sec_info.get('question_count', 0) or 1

        avg_net = sum(nets) / len(nets) if nets else 0
        avg_correct = sum(corrects) / len(corrects) if corrects else 0
        avg_wrong = sum(wrongs) / len(wrongs) if wrongs else 0
        avg_empty = sum(empties) / len(empties) if empties else 0
        empty_pct = round((avg_empty / q_count) * 100, 1) if q_count else 0

        # Dağılım analizi — dinamik aralıklar
        step = max(1, q_count // 4)
        ranges = []
        for i in range(0, q_count + 1, step):
            end = min(i + step, q_count + 1)
            count = sum(1 for n in nets if i <= n < end)
            ranges.append({
                'label': f'{i}–{end - 1}' if end - 1 > i else str(i),
                'min': i,
                'max': end - 1,
                'count': count,
            })
        # Son aralık: step'ten fazla net yapanlar
        if ranges and ranges[-1]['max'] < max(nets, default=0):
            overflow = sum(1 for n in nets if n > ranges[-1]['max'])
            if overflow:
                ranges.append({
                    'label': f'{ranges[-1]["max"] + 1}+',
                    'min': ranges[-1]['max'] + 1,
                    'max': 999,
                    'count': overflow,
                })

        result_sections.append({
            'section_id': sid,
            'section_name': sec_info['name'],
            'question_count': q_count,
            'is_sub_section': sec_info.get('is_sub', False),
            'parent_id': sec_info.get('parent_id'),
            'student_count': len(nets),

            'ortalama_net': round(avg_net, 2),
            'ortalama_dogru': round(avg_correct, 2),
            'ortalama_yanlis': round(avg_wrong, 2),
            'ortalama_bos': round(avg_empty, 2),
            'bos_orani': empty_pct,
            'max_net': round(max(nets), 2) if nets else 0,
            'min_net': round(min(nets), 2) if nets else 0,
            'std_sapma': calculate_std_dev(nets),
            'medyan_net': round(_median(nets), 2),

            'dagilim': ranges,
        })

    # Sırala: üst bölümler önce, alt bölümler sonra
    result_sections.sort(key=lambda x: (
        x.get('is_sub_section', False),
        sec_map.get(x['section_id'], {}).get('order', 0) if x['section_id'] in sec_map else 999,
    ))

    return Response({'sections': result_sections})


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  4️⃣ ÖĞRENCİ BAZLI DETAY ANALİZ
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _load_karne_wa_statuses(exam, answer_ids: set[int]) -> dict[int, dict]:
    """Tek sorguda her answer_id için en güncel Karne WhatsApp teslim durumunu döndürür.

    Message.source_ref_id formatı: karne:<exam_id>:<answer_id>:<alici_tipi>:<alici_id>
    """
    if not answer_ids:
        return {}
    priority = {
        'READ': 6,
        'DELIVERED': 5,
        'SENT': 4,
        'SENDING': 3,
        'PENDING': 2,
        'QUEUED': 2,
        'FAILED': 1,
        'CANCELLED': 0,
    }
    try:
        from apps.communication.domain.models import Message, MessageDirection

        rows = (
            Message.objects
            .filter(
                direction=MessageDirection.OUTBOUND,
                source_module='sinav',
                source_ref_id__startswith=f'karne:{exam.id}:',
            )
            .values(
                'source_ref_id', 'status', 'failed_reason',
                'read_at', 'delivered_at', 'sent_at', 'created_at',
            )
        )
        out: dict[int, dict] = {}
        for r in rows:
            parts = (r.get('source_ref_id') or '').split(':')
            if len(parts) < 3 or not parts[2].isdigit():
                continue
            aid = int(parts[2])
            if aid not in answer_ids:
                continue
            st = (r.get('status') or '').upper()
            ts = r.get('read_at') or r.get('delivered_at') or r.get('sent_at') or r.get('created_at')
            ts_iso = ts.isoformat() if ts else None
            rank = priority.get(st, 0)
            entry = out.get(aid)
            if entry is None:
                entry = {
                    'status': st,
                    'at': ts_iso,
                    'failed_reason': r.get('failed_reason') or '',
                    'total': 0,
                    'read': 0,
                    'delivered': 0,
                    'failed': 0,
                    '_rank': rank,
                    '_ts': ts_iso or '',
                }
                out[aid] = entry
            entry['total'] += 1
            if st == 'READ':
                entry['read'] += 1
            elif st == 'DELIVERED':
                entry['delivered'] += 1
            elif st == 'FAILED':
                entry['failed'] += 1
            if rank > entry['_rank'] or (rank == entry['_rank'] and (ts_iso or '') > entry['_ts']):
                entry['status'] = st
                entry['at'] = ts_iso
                entry['failed_reason'] = r.get('failed_reason') or ''
                entry['_rank'] = rank
                entry['_ts'] = ts_iso or ''
        for entry in out.values():
            entry.pop('_rank', None)
            entry.pop('_ts', None)
        return out
    except Exception:
        logger.debug('Karne WA durumları okunamadı (exam=%s)', exam.id, exc_info=True)
        return {}


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_students(request, exam_pk):
    """
    Öğrenci bazlı detay analiz.

    GET /exams/{exam_pk}/analysis/students/?session_id=X&student_id=Y
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    student_id = request.query_params.get('student_id')
    ranking_year = _resolve_ranking_year(request, exam)

    answers = list(_get_session_answers(exam, session_id, include_unmatched=True))
    if not answers:
        return Response({'students': [], 'message': 'Sonuç yok.'})

    sec_map = _build_section_map(exam)
    all_nets = [_safe_float(a.total_net) for a in answers]
    blocks = blocks_for_answers(exam, answers, ranking_year)
    is_ayt = exam.exam_type == 'YKS_AYT'
    profiles = _profiles_for_students(exam, [a.student_id for a in answers])
    from apps.ogrenci.services.kayit_turu import (
        deneme_kulubu_codes,
        looks_like_deneme_kulubu,
    )
    deneme_codes = deneme_kulubu_codes()
    kutuphane_ids = _kutuphane_student_ids(
        [a.student_id for a in answers if a.student_id],
        exam.egitim_yili,
    )
    gunu_labels = _gunu_birlik_labels(exam, [a.student_id for a in answers])

    # Önceki sınava göre öğrenci net değişimi (tek sorgu)
    prev_net_by_student: dict[int, float] = {}
    prev_exam_name: str | None = None
    try:
        prev_exam, prev_answers = _previous_exam_answers(exam)
        if prev_exam is not None and prev_answers is not None:
            prev_exam_name = prev_exam.name
            for sid, net in prev_answers.values_list('student_id', 'total_net'):
                if sid is not None:
                    prev_net_by_student[sid] = _safe_float(net)
    except Exception:
        logger.debug('Önceki sınav net farkı hesaplanamadı (exam=%s)', exam.id, exc_info=True)

    # Karne WhatsApp teslim durumları (tek sorgu)
    wa_statuses = _load_karne_wa_statuses(exam, {a.id for a in answers})

    # Puan hesapla ve sırala
    student_list = []
    for a in answers:
        section_details = []
        for ss in a.section_scores.all():
            sec_name = ss.section.name
            section_details.append({
                'section_id': ss.section_id,
                'section_name': sec_name,
                'correct': ss.correct,
                'wrong': ss.wrong,
                'empty': ss.empty,
                'net': _safe_float(ss.net),
                'question_count': sec_map.get(ss.section_id, {}).get('question_count', 0),
            })

        profile = profiles.get(a.student_id) or {}
        alan_kodu = profile.get('alan')
        score_data, ranking_exam_type, puan_turleri_student, _all_scores, pt_key = _scores_from_block(
            exam, blocks.get(a.id), alan_kodu, ranking_year,
        )
        alan_net = (
            round(float(score_data.get('ayt_net') or 0), 2)
            if is_ayt else _safe_float(a.total_net)
        )
        net_etiket = _NET_ETIKET.get(pt_key, 'Net') if is_ayt else 'Net'

        ranking_data = estimate_ranking(score_data['puan'], ranking_exam_type, ranking_year)

        # Sınıf bilgisi + Alan (sınıf yoksa kütüphane / deneme kulübü)
        sinif_adi = profile.get('sinif') or ''
        strong, weak = _pick_strong_weak_areas(
            section_details, exam.exam_type, alan_kodu, sec_map,
        )
        kutuphane = bool(a.student_id and a.student_id in kutuphane_ids)
        kayit_kodu = (getattr(a.student, 'kayit_turu', None) or '').strip() if a.student else ''
        deneme = bool(kayit_kodu) and (
            looks_like_deneme_kulubu(kayit_kodu) or kayit_kodu in deneme_codes
        )
        gunu_label = '' if sinif_adi else gunu_labels.get(a.student_id, '')

        cur_total_net = _safe_float(a.total_net)
        has_prev = bool(a.student_id and a.student_id in prev_net_by_student)
        prev_net_diff = round(cur_total_net - prev_net_by_student[a.student_id], 2) if has_prev else None

        profil_foto, _foto_path = _student_photo_fields(a.student)
        student_list.append({
            'answer_id': a.id,
            'student_id': a.student_id,
            'student_name': _display_student_name(a),
            'profil_foto': profil_foto,
            'raw_student_id': a.raw_student_id,
            'booklet': (a.booklet or '').strip().upper(),
            'sinif': _program_label(sinif_adi, kutuphane, deneme, gunu_label),
            'has_class': bool(sinif_adi),
            'has_kutuphane': kutuphane,
            'has_deneme': deneme,
            'alan': alan_kodu,
            'toplam_net': cur_total_net,
            'alan_net': alan_net,
            'net_etiket': net_etiket,
            'prev_net_diff': prev_net_diff,
            'prev_exam_name': prev_exam_name if has_prev else None,
            'karne_wa_status': wa_statuses.get(a.id),
            'total_correct': a.total_correct,
            'total_wrong': a.total_wrong,
            'total_empty': a.total_empty,
            'puan': score_data['puan'],
            'ham_puan': score_data['ham_puan'],
            'puan_turleri': puan_turleri_student,
            'tahmini_siralama': ranking_data.get('tahmini_siralama'),
            'yuzdelik_dilim': ranking_data.get('yuzdelik_dilim'),
            'kurum_ici_yuzdelik': calculate_percentile(cur_total_net, all_nets),
            'section_details': section_details,
            'strong_areas': _area_payload(strong),
            'weak_areas': _area_payload(weak),
        })

    if is_ayt:
        pools = {pt: [] for pt in ('SAY', 'EA', 'SOZ')}
        for row in student_list:
            pts = row.get('puan_turleri') or {}
            for pt in pools:
                pools[pt].append(float((pts.get(pt) or {}).get('puan') or 0))
        for row in student_list:
            pt = _ALAN_TO_PUAN_TURU.get(row.get('alan'), 'SAY')
            mine = float(((row.get('puan_turleri') or {}).get(pt) or {}).get('puan') or 0)
            row['kurum_ici_yuzdelik'] = calculate_percentile(mine, pools[pt])
    elif exam.exam_type == 'AYT_11':
        pools = {pt: [] for pt in AYT11_PT_KEYS}
        for row in student_list:
            pts = row.get('puan_turleri') or {}
            for pt in pools:
                pools[pt].append(float((pts.get(pt) or {}).get('puan') or 0))
        for row in student_list:
            pt = _ayt11_pt_key(row.get('alan'))
            mine = float(((row.get('puan_turleri') or {}).get(pt) or {}).get('puan') or 0)
            row['kurum_ici_yuzdelik'] = calculate_percentile(mine, pools[pt])

    # student_id filtresi
    if student_id:
        student_list = [s for s in student_list if str(s.get('student_id')) == student_id]

    if is_ayt:
        _assign_ayt_kurum_ranks(student_list)
    elif exam.exam_type == 'AYT_11':
        _assign_ayt_kurum_ranks(student_list, AYT11_PT_KEYS)
    else:
        student_list.sort(key=lambda x: x['puan'], reverse=True)
        prev_puan = None
        prev_rank = 0
        total_n = len(student_list)
        for idx, s in enumerate(student_list, 1):
            cur_puan = float(s['puan'] or 0)
            rank = prev_rank if (prev_puan is not None and abs(cur_puan - prev_puan) < 0.005) else idx
            s['kurum_ici_sira'] = rank
            s['toplam_ogrenci'] = total_n
            prev_puan = cur_puan
            prev_rank = rank

    # Öğrenci geçmiş sınavları (net gelişim trendi)
    if student_id:
        for stu in student_list:
            sid = stu.get('student_id')
            if sid:
                past_answers = (
                    StudentAnswer.objects
                    .filter(
                        student_id=sid,
                        session__exam__exam_type=exam.exam_type,
                        session__exam__kurum=exam.kurum,
                        session__status='COMPLETED',
                    )
                    .select_related('session__exam')
                    .order_by('session__exam__exam_date', 'session__exam__created_at')
                )
                trend_data = []
                for pa in past_answers:
                    trend_data.append({
                        'exam_id': pa.session.exam_id,
                        'exam_name': pa.session.exam.name,
                        'exam_date': str(pa.session.exam.exam_date) if pa.session.exam.exam_date else None,
                        'toplam_net': _safe_float(pa.total_net),
                    })
                stu['net_trend'] = trend_data

    return Response({
        'students': student_list,
        'total_students': len(student_list),
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  4️⃣-B ÖĞRENCİ DETAY (tek öğrenci — sınıf/kurum kıyaslama verisi ile)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_student_detail(request, exam_pk, answer_pk):
    """
    Tek öğrencinin detaylı analizi — sınıf/kurum ortalamalarıyla kıyaslama.

    GET /exams/{exam_pk}/analysis/students/{answer_pk}/detail/
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    try:
        answer = StudentAnswer.objects.select_related('student', 'session').prefetch_related(
            'section_scores__section'
        ).get(pk=answer_pk, session__exam=exam)
    except StudentAnswer.DoesNotExist:
        return Response({'error': 'Öğrenci cevabı bulunamadı.'}, status=404)

    ranking_year = _resolve_ranking_year(request, exam)
    return Response(build_student_detail_payload(exam, answer, ranking_year))


def _build_linked_tyt_rank_index(exam, ranking_year, linked_index=None) -> dict:
    """Bağlı TYT sınavının kendi puanı ve sıraları.

    AYT puanının içindeki TYT katkısı değil; öğrencinin TYT karnesindeki
    puan, kurum sırası, sınıf sırası ve tahmini Türkiye sırası.
    """
    tyt_exam = getattr(exam, 'linked_tyt_exam', None)
    if not getattr(exam, 'linked_tyt_exam_id', None) or tyt_exam is None:
        return {}

    answers = list(_get_session_answers(tyt_exam, include_unmatched=True))
    if not answers:
        return {}

    blocks = blocks_for_answers(tyt_exam, answers, ranking_year)
    scored = [
        (row, round(float((blocks.get(row.id) or {}).get('puan') or 0), 2))
        for row in answers
    ]

    ordered = sorted((puan for _, puan in scored), reverse=True)
    total = len(scored)
    student_ids = [row.student_id for row, _ in scored if row.student_id]
    kayit_sinif = {}
    if student_ids and getattr(exam, 'egitim_yili_id', None):
        kayit_sinif = {
            ogrenci_id: sinif_id
            for ogrenci_id, sinif_id in OgrenciKayit.objects.filter(
                ogrenci_id__in=student_ids,
                egitim_yili_id=exam.egitim_yili_id,
                aktif_mi=True,
                sinif_id__isnull=False,
            ).values_list('ogrenci_id', 'sinif_id')
        }

    by_sinif: dict[int, list] = defaultdict(list)
    for row, puan in scored:
        sinif_id = kayit_sinif.get(row.student_id) if row.student_id else None
        if sinif_id:
            by_sinif[sinif_id].append(puan)
    sinif_ordered = {sid: sorted(vals, reverse=True) for sid, vals in by_sinif.items()}

    estimates = {}
    index = {}
    for row, puan in scored:
        if puan not in estimates:
            estimates[puan] = estimate_ranking(puan, 'YKS_TYT', ranking_year)
        sinif_id = kayit_sinif.get(row.student_id) if row.student_id else None
        classmates = sinif_ordered.get(sinif_id) or []
        entry = {
            'net': round(float(row.total_net or 0), 2),
            'puan': puan,
            'kurum_ici_sira': ordered.index(puan) + 1,
            'sinif_ici_sira': classmates.index(puan) + 1 if classmates else 0,
            'tahmini_siralama': estimates[puan].get('tahmini_siralama'),
            'toplam_ogrenci': total,
        }
        index[row.id] = entry
    index['_lookup'] = linked_index or build_linked_tyt_index(exam)
    return index


def _tyt_siralama_for(index, answer):
    if not index or answer is None:
        return None
    lookup = index.get('_lookup')
    if lookup is None:
        return None
    row = lookup.lookup(answer.student_id, answer.raw_student_name, answer.raw_student_id)
    return index.get(row.id) if row else None


def build_exam_payload_context(exam, ranking_year) -> dict:
    """Sınav geneli türetilmiş veriler.

    Karne içeriği her öğrenci için kurum ortalamasını, sıralamayı ve diğer
    öğrencilerin puanlarını yeniden hesaplar. Toplu gönderimde (yüzlerce karne)
    bu O(n²) olur; bağlam bir kez kurulup paylaşılır.
    """
    all_answers = list(_get_session_answers(exam))
    # Sıra, listedeki herkesi kapsar. Ortalama eşleşmiş satırlarda kalır.
    rank_answers = list(_get_session_answers(exam, include_unmatched=True))
    all_nets = [_safe_float(a.total_net) for a in all_answers]

    sec_map = _build_section_map(exam)
    is_ayt = exam.exam_type == 'YKS_AYT'
    is_ayt11 = exam.exam_type == 'AYT_11'
    if is_ayt:
        # AYT'de alt ders ortalamaları ana bölümünü çözen aynı öğrenci kümesi üzerinden alınır
        # ki alt satırların kurum ortalaması toplamı ana bölüm ortalamasına birebir tutsun.
        main_attempters: dict[int, set[int]] = defaultdict(set)
        score_by_sec_ans: dict[int, dict[int, float]] = defaultdict(dict)
        for a in all_answers:
            for ss in a.section_scores.all():
                score_by_sec_ans[ss.section_id][a.id] = _safe_float(ss.net)
                meta = sec_map.get(ss.section_id) or {}
                if not meta.get('is_sub') and ((ss.correct or 0) + (ss.wrong or 0) > 0):
                    main_attempters[ss.section_id].add(a.id)
        kurum_section_avgs = {}
        for sec_id, ans_scores in score_by_sec_ans.items():
            meta = sec_map.get(sec_id) or {}
            parent_id = meta.get('parent_id') if meta.get('is_sub') else sec_id
            pool_ids = main_attempters.get(parent_id)
            if pool_ids:
                vals = [ans_scores.get(aid, 0.0) for aid in pool_ids]
            else:
                vals = list(ans_scores.values())
            kurum_section_avgs[sec_id] = round(sum(vals) / len(vals), 2) if vals else 0
    else:
        kurum_section_nets = defaultdict(list)
        for a in all_answers:
            for ss in a.section_scores.all():
                kurum_section_nets[ss.section_id].append(_safe_float(ss.net))
        kurum_section_avgs = {
            sec_id: round(sum(nets) / len(nets), 2) if nets else 0
            for sec_id, nets in kurum_section_nets.items()
        }

    student_ids = [a.student_id for a in all_answers if a.student_id]
    kayit_map = {
        k.ogrenci_id: k
        for k in OgrenciKayit.objects.filter(
            ogrenci_id__in=student_ids,
            egitim_yili=exam.egitim_yili,
            aktif_mi=True,
        ).select_related('sinif')
    }
    sinif_ids = {k.sinif_id for k in kayit_map.values() if k.sinif_id}
    sinif_members: dict[int, list[int]] = defaultdict(list)
    if sinif_ids:
        rows = OgrenciKayit.objects.filter(
            sinif_id__in=sinif_ids,
            egitim_yili=exam.egitim_yili,
            aktif_mi=True,
        ).values_list('sinif_id', 'ogrenci_id')
        for sinif_id, ogrenci_id in rows:
            sinif_members[sinif_id].append(ogrenci_id)

    track_keys = ('SAY', 'EA', 'SOZ') if is_ayt else (AYT11_PT_KEYS if is_ayt11 else ())
    blocks = blocks_for_answers(exam, rank_answers, ranking_year)
    kurum_scores: list = []
    pt_score_lists: dict[str, list] = {'SAY': [], 'EA': [], 'SOZ': []}
    pt_net_lists: dict[str, list] = {'SAY': [], 'EA': [], 'SOZ': []}
    answer_pt_puan: dict[int, dict] = {}
    answer_pt_net: dict[int, dict] = {}
    for other in all_answers:
        block = blocks.get(other.id) or {}
        if track_keys:
            pts = block.get('puan_turleri') or {}
            kurum_scores.append(float((pts.get('SAY') or {}).get('puan') or 0))
            answer_pt_puan[other.id] = {
                pt: float((pts.get(pt) or {}).get('puan') or 0) for pt in track_keys
            }
            answer_pt_net[other.id] = {
                pt: round(float((pts.get(pt) or {}).get('ayt_net') or 0), 2) for pt in track_keys
            }
            for pt in track_keys:
                pt_score_lists[pt].append(answer_pt_puan[other.id][pt])
                pt_net_lists[pt].append(answer_pt_net[other.id][pt])
        else:
            kurum_scores.append(float(block.get('puan') or 0))

    rank_scores: list = []
    rank_pt_score_lists: dict[str, list] = {'SAY': [], 'EA': [], 'SOZ': []}
    rank_pt_net_lists: dict[str, list] = {'SAY': [], 'EA': [], 'SOZ': []}
    for other in rank_answers:
        block = blocks.get(other.id) or {}
        if track_keys:
            pts = block.get('puan_turleri') or {}
            for pt in track_keys:
                rank_pt_score_lists[pt].append(float((pts.get(pt) or {}).get('puan') or 0))
                rank_pt_net_lists[pt].append(
                    round(float((pts.get(pt) or {}).get('ayt_net') or 0), 2)
                )
            rank_scores.append(float(block.get('puan') or 0))
        else:
            rank_scores.append(float(block.get('puan') or 0))

    exam_sessions = list(
        ExamSessionModel.objects.filter(exam=exam)
        .prefetch_related('sections')
        .order_by('order', 'id')
    )
    linked_index = build_linked_tyt_index(exam, student_ids) if is_ayt else None
    return {
        'linked_tyt_index': linked_index,
        'sec_map': sec_map,
        'all_answers': all_answers,
        'all_nets': all_nets,
        'kurum_section_avgs': kurum_section_avgs,
        'kutuphane_ids': _kutuphane_student_ids(student_ids, exam.egitim_yili),
        'kayit_map': kayit_map,
        'sinif_members': sinif_members,
        'kurum_scores': kurum_scores,
        'pt_score_lists': pt_score_lists,
        'pt_net_lists': pt_net_lists,
        'rank_scores': rank_scores,
        'rank_pt_score_lists': rank_pt_score_lists,
        'rank_pt_net_lists': rank_pt_net_lists,
        'rank_answer_ids': {a.id for a in rank_answers},
        'answer_pt_puan': answer_pt_puan,
        'answer_pt_net': answer_pt_net,
        'exam_sessions': exam_sessions,
        'participant_sessions': _participant_sessions_by_student(exam, exam_sessions),
        'difficulty_index': build_difficulty_index(all_answers, exam),
        'tyt_rank_index': _build_linked_tyt_rank_index(exam, ranking_year, linked_index) if is_ayt else {},
        'blocks': blocks,
    }


def build_student_detail_payload(exam, answer, ranking_year, *, include_trend=True, context=None):
    """Öğrenci karne / detay sözlüğü — analiz modalı ve PDF aynı kaynağı kullanır.

    `context`: `build_exam_payload_context` çıktısı. Toplu karne üretiminde
    aynı bağlam tüm öğrenciler için paylaşılır.
    """
    ctx = context if context is not None else build_exam_payload_context(exam, ranking_year)
    sec_map = ctx['sec_map']

    # ── Tüm cevaplar (kurum ortalaması için) ──────────────────────────────
    all_answers = ctx['all_answers']
    all_nets = ctx['all_nets']
    total_students = len(all_nets)
    kurum_avg_net = sum(all_nets) / total_students if total_students else 0
    kurum_section_avgs = ctx['kurum_section_avgs']

    # ── Sınıf ortalaması ──────────────────────────────────────────────────
    sinif_adi = ''
    sinif_avg_net = 0
    sinif_section_avgs = {}
    sinif_student_count = 0
    sinif_rank = 0

    has_kutuphane = False
    has_deneme = False
    sinif_student_ids = []
    if answer.student:
        has_kutuphane = answer.student_id in ctx['kutuphane_ids']
        from apps.ogrenci.services.kayit_turu import is_deneme_kulubu_kayit
        has_deneme = is_deneme_kulubu_kayit(answer.student)
        kayit = ctx['kayit_map'].get(answer.student_id)

        if kayit:
            sinif_adi = _sinif_ad(kayit)
            # Aynı sınıftaki diğer öğrencileri bul (sınıf atanmamışsa kıyaslama yok)
            sinif_student_ids = (
                list(ctx['sinif_members'].get(kayit.sinif_id) or []) if kayit.sinif_id else []
            )
            member_ids = set(sinif_student_ids)
            sinif_answers = [a for a in all_answers if a.student_id in member_ids]
            sinif_nets = [_safe_float(a.total_net) for a in sinif_answers]
            sinif_student_count = len(sinif_nets)
            sinif_avg_net = round(sum(sinif_nets) / len(sinif_nets), 2) if sinif_nets else 0

            # Sınıf section ortalamaları
            sinif_sec_nets = defaultdict(list)
            for a in sinif_answers:
                for ss in a.section_scores.all():
                    sinif_sec_nets[ss.section_id].append(_safe_float(ss.net))
            for sec_id, nets in sinif_sec_nets.items():
                sinif_section_avgs[sec_id] = round(sum(nets) / len(nets), 2) if nets else 0

            # Sınıf içi sıralama
            sinif_nets_sorted = sorted(sinif_nets, reverse=True)
            student_net = _safe_float(answer.total_net)
            sinif_rank = sinif_nets_sorted.index(student_net) + 1 if student_net in sinif_nets_sorted else 0

    # ── Öğrenci section detayları + kıyaslama ─────────────────────────────
    section_details = []
    for ss in answer.section_scores.all():
        sec_info = sec_map.get(ss.section_id, {})
        section_details.append(_section_score_detail(
            ss, sec_info,
            kurum_section_avgs.get(ss.section_id, 0),
            sinif_section_avgs.get(ss.section_id, 0),
            source='ayt',
        ))

    if exam.exam_type == 'YKS_AYT':
        section_details.extend(
            _linked_tyt_section_details(exam, answer, all_answers, sinif_student_ids, ctx.get('linked_tyt_index'))
        )

    # ── Genel bilgiler ────────────────────────────────────────────────────
    student_net = _safe_float(answer.total_net)
    is_ayt = exam.exam_type == 'YKS_AYT'
    is_ayt11 = exam.exam_type == 'AYT_11'
    alan_kodu = _get_student_alan(answer.student, exam.egitim_yili)
    _mark_alan_inclusion(section_details, exam.exam_type, alan_kodu)
    alan_soru = student_alan_question_count(section_details) or int(exam.total_questions or 0)

    block = (ctx.get('blocks') or {}).get(answer.id)
    if block is None:
        block = blocks_for_answers(exam, [answer], ranking_year).get(answer.id)
    score_data, ranking_exam_type, _puan_turleri_ready, all_scores_data, pt_key = _scores_from_block(
        exam, block, alan_kodu, ranking_year,
    )
    if (is_ayt or is_ayt11) and all_scores_data:
        puan_turleri_detail = {
            pt: {
                'puan': d['puan'],
                'ham_puan': d['ham_puan'],
                'ayt_net': d['ayt_net'],
                'tyt_net': d.get('tyt_net', 0),
            }
            for pt, d in all_scores_data.items()
        }
    else:
        puan_turleri_detail = None

    ranking_data = estimate_ranking(score_data['puan'], ranking_exam_type, ranking_year)
    rank_ids = ctx.get('rank_answer_ids') or set()
    outside_list = bool(rank_ids) and answer.id not in rank_ids
    rank_pt_scores = ctx.get('rank_pt_score_lists') or ctx['pt_score_lists']
    rank_pt_nets = ctx.get('rank_pt_net_lists') or ctx.get('pt_net_lists') or {}
    uses_track = is_ayt or (is_ayt11 and all_scores_data and pt_key in (all_scores_data or {}))
    if uses_track:
        headline_pool = list(rank_pt_scores.get(pt_key) or [])
        headline_value = all_scores_data[pt_key]['puan']
    else:
        headline_pool = list(ctx.get('rank_scores') if ctx.get('rank_scores') is not None else [])
        headline_value = float(score_data['puan'])
    if outside_list:
        headline_pool.append(headline_value)
    kurum_sira = _competition_rank(headline_value, headline_pool)
    kurum_percentile = calculate_percentile(headline_value, headline_pool)
    rank_total = len(headline_pool)
    if is_ayt:
        alan_net = round(float(score_data.get('ayt_net') or 0), 2)
        net_etiket = _NET_ETIKET.get(pt_key, 'SAY NET')
    elif is_ayt11 and pt_key:
        alan_net = student_net
        net_etiket = 'NET'
    else:
        alan_net = student_net
        net_etiket = 'NET'

    strong, weak = _pick_strong_weak_areas(
        [sd for sd in section_details if sd.get('source') != 'tyt'],
        exam.exam_type, alan_kodu, sec_map,
    )

    # Aynı kayıt seçimi hem genel hem ders bazındaki geçmişte kullanılır.
    net_history = _karne_net_history(exam, answer)
    net_trend = net_history if include_trend else []

    # ── Toplam boş maliyet analizi ────────────────────────────────────────
    total_empty = answer.total_empty
    total_bos_potansiyel = round(total_empty * 0.25, 2)

    # Doğruluk oranı
    attempted = answer.total_correct + answer.total_wrong
    dogruluk_orani = round((answer.total_correct / attempted) * 100, 1) if attempted else 0

    student_name = _display_student_name(answer)
    profil_foto, profil_foto_path = _student_photo_fields(answer.student)

    comparison = answer.comparison or {}
    answer_grids = _build_answer_grids(exam, comparison)
    topic_blocks = _build_topic_blocks(exam, comparison, answer.booklet or '')

    kurum_scores = ctx['kurum_scores']
    pt_score_lists = ctx['pt_score_lists']
    kurum_avg_puan = round(sum(kurum_scores) / len(kurum_scores), 3) if kurum_scores else 0
    pt_avg_keys = tuple(pt_score_lists) if is_ayt else (AYT11_PT_KEYS if is_ayt11 else ())
    puan_turleri_avgs = {
        pt: round(sum(vals) / len(vals), 3) if vals else 0
        for pt, vals in pt_score_lists.items()
        if pt in pt_avg_keys
    }

    if (is_ayt or is_ayt11) and puan_turleri_detail:
        for pt, d in all_scores_data.items():
            pt_est = estimate_ranking(
                d['puan'], _PUAN_TURU_TO_EXAM_TYPE.get(pt, 'YKS_AYT'), ranking_year,
            ) if is_ayt else {}
            score_pool = list(rank_pt_scores.get(pt) or [])
            net_pool = list(rank_pt_nets.get(pt) or [])
            my_pt = d['puan']
            my_net = round(float(d.get('ayt_net') or 0), 2)
            if outside_list:
                score_pool.append(my_pt)
                net_pool.append(my_net)
            puan_turleri_detail[pt]['tahmini_siralama'] = pt_est.get('tahmini_siralama')
            puan_turleri_detail[pt]['yuzdelik_dilim'] = pt_est.get('yuzdelik_dilim')
            puan_turleri_detail[pt]['kurum_ici_sira'] = _competition_rank(my_pt, score_pool)
            puan_turleri_detail[pt]['net_kurum_ici_sira'] = _competition_rank(my_net, net_pool)
        pt_map = ctx.get('answer_pt_puan') or {}
        classmates = []
        if answer.student_id:
            kayit = ctx['kayit_map'].get(answer.student_id)
            member_ids = set(
                ctx['sinif_members'].get(kayit.sinif_id) or []
            ) if kayit and kayit.sinif_id else set()
            if member_ids:
                classmates = [a for a in all_answers if a.student_id in member_ids]
        for pt in pt_avg_keys:
            if pt not in all_scores_data:
                continue
            scores = [float((pt_map.get(a.id) or {}).get(pt) or 0) for a in classmates]
            mine = float((pt_map.get(answer.id) or {}).get(pt) or all_scores_data[pt]['puan'])
            ordered = sorted(scores, reverse=True)
            puan_turleri_detail[pt]['sinif_ici_sira'] = (
                ordered.index(mine) + 1 if scores and mine in ordered else 0
            )
        if pt_key in puan_turleri_detail:
            sinif_rank = puan_turleri_detail[pt_key]['sinif_ici_sira'] or sinif_rank

    gunu_label = ''
    if not sinif_adi and answer.student_id:
        gunu_label = _gunu_birlik_labels(exam, [answer.student_id]).get(answer.student_id, '')

    if is_ayt:
        track_mains = [
            sd for sd in section_details
            if not sd.get('is_sub_section') and sd.get('source') != 'tyt' and sd.get('alana_dahil') is not False
        ]
        if track_mains:
            ayt_track_avg = round(sum(_safe_float(sd.get('kurum_avg_net')) for sd in track_mains), 2)
        elif ctx['pt_net_lists'].get(pt_key):
            ayt_track_avg = round(sum(ctx['pt_net_lists'][pt_key]) / len(ctx['pt_net_lists'][pt_key]), 2)
        else:
            ayt_track_avg = round(kurum_avg_net, 2)
    else:
        ayt_track_avg = round(kurum_avg_net, 2)

    payload = {
        'answer_id': answer.id,
        'student_id': answer.student_id,
        'student_name': student_name,
        'profil_foto': profil_foto,
        'profil_foto_path': profil_foto_path,
        'raw_student_id': answer.raw_student_id,
        'booklet': (answer.booklet or '').strip().upper(),
        'sinif': _program_label(sinif_adi, has_kutuphane, has_deneme, gunu_label),
        'has_class': bool(sinif_adi),
        'has_kutuphane': has_kutuphane,
        'has_deneme': has_deneme,
        'sinif_meta_label': 'Sınıf' if sinif_adi else 'Program',
        'sinif_student_count': sinif_student_count,
        'sinif_rank': sinif_rank,
        'toplam_net': student_net,
        'alan_net': alan_net,
        'net_etiket': net_etiket,
        'total_correct': answer.total_correct,
        'total_wrong': answer.total_wrong,
        'total_empty': answer.total_empty,
        'total_questions': exam.total_questions,
        'alan_soru': int(exam.total_questions or 0) if is_ayt11 else alan_soru,
        'wrong_answer_count': exam.wrong_answer_count,
        'per_section_penalty': exam.per_section_penalty,
        'puan': score_data['puan'],
        'ham_puan': score_data['ham_puan'],
        'puan_turleri': puan_turleri_detail,
        'alan_puan_turu': pt_key if (is_ayt or is_ayt11) else None,
        'tyt_siralama': _tyt_siralama_for(ctx.get('tyt_rank_index'), answer) if is_ayt else None,
        'tahmini_siralama': ranking_data.get('tahmini_siralama'),
        'yuzdelik_dilim': ranking_data.get('yuzdelik_dilim'),
        'kurum_ici_yuzdelik': kurum_percentile,
        'kurum_ici_sira': kurum_sira,
        'toplam_ogrenci': rank_total,
        'kurum_avg_net': ayt_track_avg,
        'sinif_avg_net': sinif_avg_net,
        'section_details': section_details,
        'alan': alan_kodu,
        'strong_areas': _area_payload(strong),
        'weak_areas': _area_payload(weak),
        'net_trend': net_trend,
        'net_history': net_history,
        'dogruluk_orani': dogruluk_orani,
        'toplam_bos_potansiyel': total_bos_potansiyel,
        'referans_yil': ranking_data.get('referans_yil', 2026),
        'linked_tyt_exam_name': (
            exam.linked_tyt_exam.name if getattr(exam, 'linked_tyt_exam_id', None) else ''
        ),
        'exam_name': exam.name,
        'exam_type': exam.exam_type,
        'exam_type_label': _exam_type_short(exam.exam_type),
        'kurum_ad': getattr(exam.kurum, 'ad', '') if exam.kurum_id else '',
        'sube_ad': getattr(exam.sube, 'ad', '') if exam.sube_id else '',
        **_student_session_fields(
            exam, answer, ctx['exam_sessions'], ctx.get('participant_sessions'),
        ),
        'kurum_avg_puan': puan_turleri_avgs.get(pt_key, kurum_avg_puan),
        'puan_turleri_avgs': puan_turleri_avgs,
        'answer_grids': answer_grids,
        'topic_blocks': topic_blocks,
    }
    hidden_opt_ids = {
        r.get('section_id') for r in section_details
        if is_unattempted_optional_section(r)
    }
    excluded_opt_qs: set[str] = set()
    if hidden_opt_ids:
        for sec in exam.sections.all():
            if sec.id in hidden_opt_ids and sec.question_start and sec.question_end and sec.question_end >= sec.question_start:
                for qn in range(sec.question_start, sec.question_end + 1):
                    excluded_opt_qs.add(str(qn))

    payload['difficulty'] = student_difficulty_summary(
        answer,
        ctx.get('difficulty_index'),
        field_questions=(
            field_question_numbers(
                (ctx.get('difficulty_index') or {}).get('section_spans'),
                alan_kodu,
            )
            if is_ayt else None
        ),
        exclude_questions=excluded_opt_qs or None,
    )
    if is_ayt:
        leaves = [r for r in _leaf_area_sections(section_details)
                  if r.get('source') != 'tyt' and r.get('alana_dahil') is not False
                  and not is_unattempted_optional_section(r)]
        attempted_field = sum(r['correct'] + r['wrong'] for r in leaves)
        payload['dogruluk_orani'] = round(sum(r['correct'] for r in leaves) / attempted_field * 100, 1) if attempted_field else 0
        field_summary = student_difficulty_summary(
            answer,
            ctx.get('difficulty_index'),
            field_questions=field_question_numbers((ctx.get('difficulty_index') or {}).get('section_spans'), alan_kodu),
            field_only=True,
            exclude_questions=excluded_opt_qs or None,
        )
        payload['target_difficulty'] = field_summary
    from apps.coaching.application.olcme_karne_pdf import karne_insights

    payload['karne_insights'] = karne_insights(payload)
    return payload


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  5️⃣ SINIF / ŞUBE ANALİZİ
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_classes(request, exam_pk):
    """
    Sınıf/Şube analizi.

    GET /exams/{exam_pk}/analysis/classes/?session_id=X
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    answers = _get_session_answers(exam, session_id)

    if not answers.exists():
        return Response({'classes': [], 'message': 'Sonuç yok.'})

    # Öğrenci → sınıf map
    student_ids = [a.student_id for a in answers if a.student_id]
    kayitlar = OgrenciKayit.objects.filter(
        ogrenci_id__in=student_ids,
        egitim_yili=exam.egitim_yili,
        aktif_mi=True,
    ).select_related('sinif').values('ogrenci_id', 'sinif__id', 'sinif__ad')

    student_sinif_map = {k['ogrenci_id']: k for k in kayitlar}

    # Sınıf bazında gruplama
    class_data = defaultdict(lambda: {'nets': [], 'students': 0, 'section_nets': defaultdict(list)})

    for a in answers:
        sinif_info = student_sinif_map.get(a.student_id)
        sinif_name = (sinif_info.get('sinif__ad') if sinif_info else None) or 'Sınıfsız'
        sinif_id = (sinif_info.get('sinif__id') if sinif_info else None) or 0

        key = f'{sinif_id}_{sinif_name}'
        class_data[key]['sinif_id'] = sinif_id
        class_data[key]['sinif_name'] = sinif_name
        class_data[key]['nets'].append(_safe_float(a.total_net))
        class_data[key]['students'] += 1

        for ss in a.section_scores.all():
            class_data[key]['section_nets'][ss.section.name].append(_safe_float(ss.net))

    result = []
    for key, data in class_data.items():
        nets = data['nets']
        avg_net = sum(nets) / len(nets) if nets else 0
        threshold = exam.total_questions * 0.5 if exam.total_questions else 60
        success_count = sum(1 for n in nets if n >= threshold)
        success_pct = round((success_count / len(nets)) * 100, 1) if nets else 0

        # Ders bazlı ortalamaları
        section_avgs = {}
        for sec_name, sec_nets in data['section_nets'].items():
            section_avgs[sec_name] = round(sum(sec_nets) / len(sec_nets), 2) if sec_nets else 0

        result.append({
            'sinif_id': data.get('sinif_id', 0),
            'sinif_name': data.get('sinif_name', ''),
            'student_count': data['students'],
            'ortalama_net': round(avg_net, 2),
            'max_net': round(max(nets), 2) if nets else 0,
            'min_net': round(min(nets), 2) if nets else 0,
            'medyan_net': round(_median(nets), 2),
            'std_sapma': calculate_std_dev(nets),
            'basari_yuzdesi': success_pct,
            'section_avgs': section_avgs,
        })

    result.sort(key=lambda x: x['ortalama_net'], reverse=True)

    return Response({'classes': result})


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  7️⃣ SIRALAMA ve YÜZDELİK DİLİM
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@renderer_classes([JSONRenderer, XlsxRenderer, CsvRenderer])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_rankings(request, exam_pk):
    """
    Sıralama ve yüzdelik dilim analizi.

    GET /exams/{exam_pk}/analysis/rankings/?session_id=X
    Excel/CSV dışa aktarma: ?format=xlsx veya ?format=csv
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    ranking_year = _resolve_ranking_year(request, exam)
    answers = list(_get_session_answers(exam, session_id, include_unmatched=True))

    if not answers:
        return Response({'rankings': [], 'message': 'Sonuç yok.'})

    # Section sıralama bilgisi (frontend tablo başlıkları için)
    all_sections = exam.sections.all().order_by('order')
    sections_info = []
    for sec in all_sections:
        sections_info.append({
            'id': sec.id,
            'name': sec.name,
            'is_sub_section': sec.is_sub_section,
            'parent_id': sec.parent_section_id,
            'question_count': sec.question_count,
        })

    # Kayıtlı puan
    is_ayt = exam.exam_type == 'YKS_AYT'
    is_ayt11 = exam.exam_type == 'AYT_11'
    pt_keys = ('SAY', 'EA', 'SOZ') if is_ayt else AYT11_PT_KEYS
    blocks = blocks_for_answers(exam, answers, ranking_year)
    profiles = _profiles_for_students(exam, [a.student_id for a in answers])
    from apps.ogrenci.services.kayit_turu import (
        deneme_kulubu_codes,
        looks_like_deneme_kulubu,
    )
    deneme_codes = deneme_kulubu_codes()
    kutuphane_ids = _kutuphane_student_ids(
        [a.student_id for a in answers if a.student_id],
        exam.egitim_yili,
    )
    gunu_labels = _gunu_birlik_labels(exam, [a.student_id for a in answers])
    ranking_list = []
    for a in answers:
        section_scores_detail = {}  # str(section_id) → {net, correct, wrong, empty}
        for ss in a.section_scores.all():
            section_scores_detail[str(ss.section_id)] = {
                'net': _safe_float(ss.net),
                'correct': ss.correct,
                'wrong': ss.wrong,
                'empty': ss.empty,
            }

        profile = profiles.get(a.student_id) or {}
        alan_kodu = profile.get('alan')
        score_data, ranking_exam_type, puan_turleri_ready, _all_scores, pt_key = _scores_from_block(
            exam, blocks.get(a.id), alan_kodu, ranking_year,
        )
        if (is_ayt or is_ayt11) and puan_turleri_ready:
            puan_turleri_r = {
                pt: {
                    'puan': d['puan'],
                    'ayt_net': d['ayt_net'],
                    'tahmini_siralama': d.get('tahmini_siralama'),
                    'yuzdelik_dilim': d.get('yuzdelik_dilim'),
                }
                for pt, d in puan_turleri_ready.items()
            }
        else:
            puan_turleri_r = None

        est = estimate_ranking(score_data['puan'], ranking_exam_type, ranking_year)

        sinif_adi = profile.get('sinif') or ''
        kutuphane = bool(a.student_id and a.student_id in kutuphane_ids)
        kayit_kodu = (getattr(a.student, 'kayit_turu', None) or '').strip() if a.student else ''
        deneme = bool(kayit_kodu) and (
            looks_like_deneme_kulubu(kayit_kodu) or kayit_kodu in deneme_codes
        )
        gunu_label = '' if sinif_adi else gunu_labels.get(a.student_id, '')

        ranking_list.append({
            'answer_id': a.id,
            'student_id': a.student_id,
            'student_name': f'{a.student.ad} {a.student.soyad}' if a.student else (a.raw_student_name or a.raw_student_id),
            'raw_student_id': a.raw_student_id or '',
            'toplam_net': _safe_float(a.total_net),
            'alan_net': (
                round(float(score_data.get('ayt_net') or 0), 2)
                if is_ayt else _safe_float(a.total_net)
            ),
            'net_etiket': _NET_ETIKET.get(pt_key, 'Net') if is_ayt else 'Net',
            'total_correct': a.total_correct,
            'total_wrong': a.total_wrong,
            'total_empty': a.total_empty,
            'puan': score_data['puan'],
            'puan_turleri': puan_turleri_r,
            'tahmini_siralama': est.get('tahmini_siralama'),
            'yuzdelik_dilim': est.get('yuzdelik_dilim'),
            'section_nets': section_scores_detail,
            'sinif': _program_label(sinif_adi, kutuphane, deneme, gunu_label),
            'has_class': bool(sinif_adi),
            'has_kutuphane': kutuphane,
            'has_deneme': deneme,
            'alan': alan_kodu,
        })

    if is_ayt or is_ayt11:
        _assign_ayt_kurum_ranks(ranking_list, pt_keys)
        all_scores = [_ayt_pt_puan(r, 'SAY') for r in ranking_list]
    else:
        ranking_list.sort(key=lambda x: x['puan'], reverse=True)
        all_scores = [r['puan'] for r in ranking_list]
        total_n = len(ranking_list)

        def _set_rank(row, rank):
            row['kurum_ici_sira'] = rank
            row['toplam_ogrenci'] = total_n

        _assign_competition_ranks(ranking_list, lambda r: float(r['puan'] or 0), _set_rank)

    total = len(ranking_list)
    for r in ranking_list:
        r['toplam_ogrenci'] = total
        score_for_pct = _ayt_pt_puan(r, 'SAY') if (is_ayt or is_ayt11) else r['puan']
        r['kurum_ici_yuzdelik'] = calculate_percentile(score_for_pct, all_scores)

    # Yüzdelik dilim dağılımı
    top_10_count = sum(1 for r in ranking_list if r['kurum_ici_yuzdelik'] >= 90)
    bottom_10_count = sum(1 for r in ranking_list if r['kurum_ici_yuzdelik'] <= 10)

    # ── Kurs geneli section ortalamaları ──
    section_avgs = {}  # str(section_id) → {avg_correct, avg_wrong, avg_net}
    section_collectors = defaultdict(lambda: {'corrects': [], 'wrongs': [], 'nets': []})
    for r in ranking_list:
        for sec_id, sec_data in r['section_nets'].items():
            section_collectors[sec_id]['corrects'].append(sec_data['correct'])
            section_collectors[sec_id]['wrongs'].append(sec_data['wrong'])
            section_collectors[sec_id]['nets'].append(sec_data['net'])
    for sec_id, coll in section_collectors.items():
        cnt = len(coll['nets'])
        section_avgs[sec_id] = {
            'avg_correct': round(sum(coll['corrects']) / cnt, 1) if cnt else 0,
            'avg_wrong': round(sum(coll['wrongs']) / cnt, 1) if cnt else 0,
            'avg_net': round(sum(coll['nets']) / cnt, 2) if cnt else 0,
        }

    # ── Kurs geneli puan türü ortalamaları ──
    puan_turleri_avgs = {}
    if is_ayt or is_ayt11:
        for pt in pt_keys:
            vals = [r['puan_turleri'][pt]['puan'] for r in ranking_list if r.get('puan_turleri') and pt in r['puan_turleri']]
            puan_turleri_avgs[pt] = round(sum(vals) / len(vals), 3) if vals else 0

    # ── Sınıf bazlı section ortalamaları ──
    sinif_section_collectors = defaultdict(lambda: defaultdict(lambda: {'corrects': [], 'wrongs': [], 'nets': []}))
    sinif_net_collectors = defaultdict(list)
    sinif_puan_collectors = defaultdict(list)
    sinif_pt_collectors = defaultdict(lambda: defaultdict(list))
    for r in ranking_list:
        sn = r.get('sinif') or 'Sınıfsız'
        sinif_net_collectors[sn].append(r['toplam_net'])
        sinif_puan_collectors[sn].append(r['puan'])
        for sec_id, sec_data in r['section_nets'].items():
            sinif_section_collectors[sn][sec_id]['corrects'].append(sec_data['correct'])
            sinif_section_collectors[sn][sec_id]['wrongs'].append(sec_data['wrong'])
            sinif_section_collectors[sn][sec_id]['nets'].append(sec_data['net'])
        if (is_ayt or is_ayt11) and r.get('puan_turleri'):
            for pt in pt_keys:
                if pt in r['puan_turleri']:
                    sinif_pt_collectors[sn][pt].append(r['puan_turleri'][pt]['puan'])

    sinif_avgs = {}
    for sn in sinif_net_collectors:
        sec_avgs_for_sinif = {}
        for sec_id, coll in sinif_section_collectors[sn].items():
            cnt = len(coll['nets'])
            sec_avgs_for_sinif[sec_id] = {
                'avg_correct': round(sum(coll['corrects']) / cnt, 1) if cnt else 0,
                'avg_wrong': round(sum(coll['wrongs']) / cnt, 1) if cnt else 0,
                'avg_net': round(sum(coll['nets']) / cnt, 2) if cnt else 0,
            }
        nets = sinif_net_collectors[sn]
        puans = sinif_puan_collectors[sn]
        pt_avgs = {}
        for pt, vals in sinif_pt_collectors[sn].items():
            pt_avgs[pt] = round(sum(vals) / len(vals), 3) if vals else 0
        sinif_avgs[sn] = {
            'student_count': len(nets),
            'avg_net': round(sum(nets) / len(nets), 2) if nets else 0,
            'avg_puan': round(sum(puans) / len(puans), 3) if puans else 0,
            'section_avgs': sec_avgs_for_sinif,
            'puan_turleri_avgs': pt_avgs,
        }

    avg_net_val = round(sum(r['toplam_net'] for r in ranking_list) / total, 2) if total else 0
    avg_score_val = round(sum(all_scores) / len(all_scores), 2) if all_scores else 0

    export_format = (request.query_params.get('format') or '').lower()
    if export_format in ('csv', 'xlsx'):
        from apps.coaching.application.olcme_rankings_export import export_rankings_file

        alan_filter = request.query_params.get('alan') or ''
        export_list = list(ranking_list)
        if alan_filter:
            export_list = [r for r in export_list if r.get('alan') == alan_filter]
            pt_key = {'SAYISAL': 'SAY', 'ESIT_AGIRLIK': 'EA', 'SOZEL': 'SOZ'}.get(alan_filter)
            if pt_key:
                export_list.sort(
                    key=lambda r: ((r.get('puan_turleri') or {}).get(pt_key) or {}).get('puan') or r.get('puan') or 0,
                    reverse=True,
                )
            else:
                export_list.sort(key=lambda r: r.get('puan') or 0, reverse=True)
        else:
            export_list.sort(
                key=lambda r: _ayt_pt_puan(r, 'SAY') if (is_ayt or is_ayt11) else (r.get('puan') or 0),
                reverse=True,
            )
        export_key_fn = (
            (lambda r: ((r.get('puan_turleri') or {}).get(pt_key) or {}).get('puan') or r.get('puan') or 0)
            if (alan_filter and pt_key)
            else ((lambda r: _ayt_pt_puan(r, 'SAY')) if (not alan_filter and (is_ayt or is_ayt11)) else (lambda r: r.get('puan') or 0))
        )
        _assign_competition_ranks(export_list, export_key_fn, lambda r, rank: r.__setitem__('kurum_ici_sira', rank))

        return export_rankings_file(
            export_format,
            export_list,
            exam=exam,
            request=request,
            is_ayt=is_ayt or is_ayt11,
            pt_keys=pt_keys,
            sections=sections_info,
            section_avgs=section_avgs,
            sinif_avgs=sinif_avgs,
            puan_turleri_avgs=puan_turleri_avgs,
            ranking_year=ranking_year,
            avg_net=avg_net_val,
            avg_score=avg_score_val,
        )

    return Response({
        'rankings': ranking_list,
        'sections': sections_info,
        'total_students': total,
        'top_10_count': top_10_count,
        'bottom_10_count': bottom_10_count,
        'avg_score': avg_score_val,
        'avg_net': avg_net_val,
        'section_avgs': section_avgs,
        'puan_turleri_avgs': puan_turleri_avgs,
        'sinif_avgs': sinif_avgs,
        'referans_yil': ranking_year,
        'kurum_ad': getattr(exam.kurum, 'ad', '') if exam.kurum_id else '',
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  8️⃣ ZORLUK ANALİZİ (Madde Analizi)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

def _booklet_lookup(items):
    """A satırı → öğrencinin comparison anahtarı.

    comparison öğrencinin kendi kitapçık numarasıyla tutulur. B öğrencisi için
    A sorusunun B karşılığı okunur; eşlemesi olmayan satırda B öğrencisi o
    soruya sayılmaz. Hiç B eşlemesi yoksa herkes A numarasıyla okunur.
    """
    b_keys = {}
    for item in items:
        b_global = item.booklet_b_global()
        if b_global:
            b_keys[item.question_number] = str(b_global)
    use_b = bool(b_keys)

    def lookup(item, booklet):
        if use_b and (booklet or '').upper() == 'B':
            return b_keys.get(item.question_number)
        return str(item.question_number)

    return lookup


@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_questions(request, exam_pk):
    """
    Madde (soru) analizi — zorluk derecesi, ayırt edicilik, çeldirici analizi.

    GET /exams/{exam_pk}/analysis/questions/?session_id=X&section_id=Y
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    section_id = request.query_params.get('section_id')
    booklet_param = (request.query_params.get('booklet') or '').upper().strip()
    if booklet_param not in ('A', 'B', 'C', 'D'):
        booklet_param = ''

    answers = _get_session_answers(exam, session_id)
    if not answers.exists():
        return Response({'questions': [], 'message': 'Sonuç yok.', 'available_booklets': [], 'active_booklet': ''})

    available_booklets = sorted({
        (b or '').upper() for b in answers.values_list('booklet', flat=True) if (b or '').strip()
    })
    if booklet_param:
        answers = answers.filter(booklet__iexact=booklet_param)
        if not answers.exists():
            return Response({
                'questions': [],
                'total_students': 0,
                'available_booklets': available_booklets,
                'active_booklet': booklet_param,
            })

    total_students = answers.count()

    # Cevap anahtarı (tek kitapçık filtresinde o kitapçığın kendi anahtarı varsa öncelikli)
    answer_key = None
    if booklet_param:
        answer_key = AnswerKey.objects.filter(exam=exam, booklet=booklet_param).first()
    if not answer_key:
        answer_key = AnswerKey.primary_for(exam)
    if not answer_key:
        return Response({'error': 'Cevap anahtarı bulunamadı.'}, status=400)

    # Doğru cevabı girilmemiş satırlar soru analizine girmez.
    ak_items = AnswerKeyItem.objects.filter(answer_key=answer_key).exclude(
        correct_answer='',
    ).select_related('section', 'section__parent_section', 'outcome', 'sub_outcome')
    lookup = _booklet_lookup(
        AnswerKeyItem.objects.filter(answer_key=answer_key).select_related(
            'section', 'section__parent_section',
        )
    )
    if section_id:
        try:
            leaf = exam.sections.get(pk=int(section_id))
            ak_items = ak_items.filter(
                question_number__gte=leaf.question_start,
                question_number__lte=leaf.question_end,
            )
        except (ExamSection.DoesNotExist, TypeError, ValueError):
            ak_items = ak_items.filter(section_id=section_id)
    ak_items = ak_items.order_by('question_number')

    # Öğrenci cevaplarını topla
    # Her soru için: A/B/C/D/E/Boş sayısı + doğru/yanlış/boş
    question_stats = {}
    for item in ak_items:
        q_no = str(item.question_number)
        leaf = _leaf_section_for_question(exam, item.question_number)
        question_stats[q_no] = {
            'item': item,
            'question_number': item.question_number,
            'correct_answer': item.correct_answer,
            'is_cancelled': item.is_cancelled,
            'section_id': leaf.id if leaf else item.section_id,
            'section_name': leaf.name if leaf else item.section.name,
            'outcome_id': item.outcome_id,
            'outcome_code': item.display_outcome_code(),
            'outcome_text': item.display_outcome_text(),
            'choices': {'A': 0, 'B': 0, 'C': 0, 'D': 0, 'E': 0, 'EMPTY': 0},
            'correct_count': 0,
            'wrong_count': 0,
            'empty_count': 0,
            'answered': 0,
        }

    # Toplam net bazında sıralama (üst %27 - alt %27 için)
    answer_list = list(answers)
    sorted_answers = sorted(answer_list, key=lambda a: _safe_float(a.total_net), reverse=True)
    top_27_count = max(1, int(total_students * 0.27))
    top_group = sorted_answers[:top_27_count]
    bottom_group = sorted_answers[-top_27_count:]

    top_correct = defaultdict(int)
    bottom_correct = defaultdict(int)
    top_seen = defaultdict(int)
    bottom_seen = defaultdict(int)

    # Seçmeli bölüm (ör. Felsefe) yalnız onu çözenlerden okunur; çözmeyen herkes
    # boş sayılırsa soru "zor" görünür.
    optional_ids = _optional_section_ids(list(exam.sections.all()))
    attempted = {
        a.id: {ss.section_id for ss in a.section_scores.all() if ss.correct or ss.wrong}
        for a in answer_list
    } if optional_ids else {}

    def counts_for(q_data, a):
        if q_data['section_id'] in optional_ids and q_data['section_id'] not in attempted[a.id]:
            return None
        if booklet_param and answer_key.booklet == booklet_param:
            return str(q_data['question_number'])
        return lookup(q_data['item'], a.booklet)

    for a in answer_list:
        comp = a.comparison or {}
        for q_no, q_data in question_stats.items():
            key = counts_for(q_data, a)
            if key is None:
                continue
            q_data['answered'] += 1
            c = comp.get(key, {})
            given = c.get('given', '')
            result = c.get('result', 'empty')

            if given in ('A', 'B', 'C', 'D', 'E'):
                q_data['choices'][given] += 1
            else:
                q_data['choices']['EMPTY'] += 1

            if result == 'correct' or result == 'cancelled':
                q_data['correct_count'] += 1
            elif result == 'wrong':
                q_data['wrong_count'] += 1
            else:
                q_data['empty_count'] += 1

    # Üst-alt grup analizi
    for group, correct_map, seen_map in (
        (top_group, top_correct, top_seen),
        (bottom_group, bottom_correct, bottom_seen),
    ):
        for a in group:
            comp = a.comparison or {}
            for q_no, q_data in question_stats.items():
                key = counts_for(q_data, a)
                if key is None:
                    continue
                seen_map[q_no] += 1
                if comp.get(key, {}).get('result') in ('correct', 'cancelled'):
                    correct_map[q_no] += 1

    def _rounded_pct_triplet(c_cnt: int, w_cnt: int, e_cnt: int, denom: int) -> tuple[float, float, float]:
        """En büyük kalan yöntemiyle tam %100.0 toplayan (1 ondalıklı) yüzdeler."""
        if denom <= 0:
            return 0.0, 0.0, 0.0
        raw = [c_cnt * 1000 / denom, w_cnt * 1000 / denom, e_cnt * 1000 / denom]
        floors = [int(x) for x in raw]
        rem = 1000 - sum(floors)
        if rem > 0:
            order = sorted(range(3), key=lambda i: (raw[i] - floors[i], raw[i]), reverse=True)
            for i in order[:rem]:
                floors[i] += 1
        elif rem < 0:
            order = sorted(range(3), key=lambda i: (raw[i] - floors[i]))
            for i in order[:-rem]:
                floors[i] -= 1
        return floors[0] / 10, floors[1] / 10, floors[2] / 10

    # Sonuçları derle
    questions_result = []
    for q_no, q_data in question_stats.items():
        answered = q_data['answered']
        correct_pct, wrong_pct, empty_pct = _rounded_pct_triplet(
            q_data['correct_count'], q_data['wrong_count'], q_data['empty_count'], answered,
        )

        difficulty = BAND_LABEL[band_for_correct_pct(correct_pct)] if answered else ''

        # Ayırt edicilik indeksi: (Üst %27 doğru oranı - Alt %27 doğru oranı)
        # Düşük örneklemde (answered < 4) üst/alt gruplar çakışıp yanıltıcı değer üretir.
        top_n = top_seen.get(q_no, 0)
        bot_n = bottom_seen.get(q_no, 0)
        if answered >= 4 and top_n > 0 and bot_n > 0 and not q_data['is_cancelled']:
            top_pct = top_correct.get(q_no, 0) / top_n
            bot_pct = bottom_correct.get(q_no, 0) / bot_n
            discrimination = round(top_pct - bot_pct, 3)
            top_group_pct = round(top_pct * 100, 1)
            bottom_group_pct = round(bot_pct * 100, 1)
        else:
            discrimination = None
            top_group_pct = None
            bottom_group_pct = None

        # Çeldirici analizi — iptal sorularda çeldirici işaretlenmez
        if q_data['is_cancelled']:
            top_distractor = None
            top_distractor_pct = 0.0
        else:
            wrong_choices = {
                k: v for k, v in q_data['choices'].items()
                if k != q_data['correct_answer'] and k != 'EMPTY' and v > 0
            }
            top_distractor = max(wrong_choices, key=wrong_choices.get) if wrong_choices else None
            top_distractor_pct = round((wrong_choices.get(top_distractor, 0) / answered) * 100, 1) if top_distractor and answered else 0.0

        questions_result.append({
            'question_number': q_data['question_number'],
            'correct_answer': q_data['correct_answer'],
            'is_cancelled': q_data['is_cancelled'],
            'section_id': q_data['section_id'],
            'section_name': q_data['section_name'],
            'outcome_id': q_data['outcome_id'],
            'outcome_code': q_data['outcome_code'],
            'outcome_text': q_data['outcome_text'],

            'correct_pct': correct_pct,
            'wrong_pct': wrong_pct,
            'empty_pct': empty_pct,
            'answered_count': answered,
            'difficulty': difficulty,
            'discrimination': discrimination,
            'top_group_pct': top_group_pct,
            'bottom_group_pct': bottom_group_pct,

            'choices': q_data['choices'],
            'top_distractor': top_distractor,
            'top_distractor_pct': top_distractor_pct,
        })

    questions_result.sort(key=lambda x: x['question_number'])

    return Response({
        'questions': questions_result,
        'total_students': total_students,
        'available_booklets': available_booklets,
        'active_booklet': booklet_param,
    })


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  9️⃣ STRATEJİ ÖNERİ PANELİ (Otomatik Yorum)
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_strategy(request, exam_pk):
    """
    Otomatik strateji önerileri.

    GET /exams/{exam_pk}/analysis/strategy/?session_id=X
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    session_id = request.query_params.get('session_id')
    answers = _get_session_answers(exam, session_id)

    if not answers.exists():
        return Response({'strategies': [], 'message': 'Sonuç yok.'})

    strategies = []

    # Ders bazlı analiz — yaprak dersler; ana test alt dersleriyle iki kez sayılmaz.
    # Seçmeli bölüm herkese ait değildir. AYT'de öğrenci yalnız alanını çözer;
    # çözmediği ders ortalamayı sıfıra çekmesin.
    sections = list(exam.sections.all())
    parents_with_children = {
        sec.parent_section_id for sec in sections
        if sec.is_sub_section and sec.parent_section_id
    }
    optional_ids = _optional_section_ids(sections)
    leaf_ids = {
        sec.id for sec in sections
        if (sec.is_sub_section or sec.id not in parents_with_children)
        and sec.id not in optional_ids
    }
    attempted_only = exam.exam_type in ('YKS_AYT', 'AYT_11')
    all_scores = StudentSectionScore.objects.filter(
        student_answer__in=answers,
        section_id__in=leaf_ids,
    ).select_related('section')

    section_stats = defaultdict(lambda: {'nets': [], 'empties': [], 'wrongs': []})
    for ss in all_scores:
        if attempted_only and not (ss.correct or ss.wrong):
            continue
        name = ss.section.name
        section_stats[name]['nets'].append(_safe_float(ss.net))
        section_stats[name]['empties'].append(ss.empty)
        section_stats[name]['wrongs'].append(ss.wrong)
        section_stats[name]['q_count'] = ss.section.question_count

    for sec_name, data in section_stats.items():
        nets = data['nets']
        if not nets:
            continue
        avg_net = sum(nets) / len(nets)
        avg_empty = sum(data['empties']) / len(data['empties'])
        q_count = data.get('q_count', 1) or 1

        # Düşük net uyarısı
        net_ratio = avg_net / q_count
        if net_ratio < 0.3:
            strategies.append({
                'type': 'warning',
                'icon': '⚠️',
                'title': f'{sec_name} — Kritik Seviye',
                'message': f'{sec_name} net ortalaması {avg_net:.1f} ile kritik seviyededir ({q_count} soruda %{net_ratio*100:.0f} başarı).',
                'priority': 1,
            })
        elif net_ratio < 0.5:
            strategies.append({
                'type': 'info',
                'icon': '📊',
                'title': f'{sec_name} — Geliştirilebilir',
                'message': f'{sec_name} ortalaması {avg_net:.1f} net. Bu alanda çalışma yoğunluğu artırılmalıdır.',
                'priority': 2,
            })

        # Yüksek boş oranı
        empty_ratio = avg_empty / q_count
        if empty_ratio > 0.3:
            strategies.append({
                'type': 'warning',
                'icon': '📝',
                'title': f'{sec_name} — Yüksek Boş Oranı',
                'message': f'{sec_name} dersinde ortalama {avg_empty:.1f} soru boş bırakılmaktadır (%{empty_ratio*100:.0f}).',
                'priority': 2,
            })

        # İyi performans
        if net_ratio >= 0.7:
            strategies.append({
                'type': 'success',
                'icon': '✅',
                'title': f'{sec_name} — İyi Performans',
                'message': f'{sec_name} dersinde ortalama {avg_net:.1f} net ile güçlü performans gösterilmektedir.',
                'priority': 3,
            })

    # Trend analizi
    prev_exam, prev_answers = _previous_exam_answers(exam)
    if prev_exam:
        prev_nets = [_safe_float(a.total_net) for a in prev_answers]
        curr_nets = [_safe_float(a.total_net) for a in answers]
        prev_avg = sum(prev_nets) / len(prev_nets) if prev_nets else 0
        curr_avg = sum(curr_nets) / len(curr_nets) if curr_nets else 0
        diff = curr_avg - prev_avg

        if diff < -3:
            strategies.append({
                'type': 'warning',
                'icon': '📉',
                'title': 'Genel Düşüş Trendi',
                'message': f'Genel net ortalaması önceki sınava ({prev_exam.name}) göre {abs(diff):.1f} net düşüş göstermektedir.',
                'priority': 1,
            })
        elif diff > 3:
            strategies.append({
                'type': 'success',
                'icon': '📈',
                'title': 'Genel Artış Trendi',
                'message': f'Genel net ortalaması önceki sınava ({prev_exam.name}) göre {diff:.1f} net artış göstermektedir.',
                'priority': 1,
            })

    # Kazanım bazlı zayıf noktalar (eğer cevap anahtarında kazanım varsa)
    ak = AnswerKey.primary_for(exam)
    if ak:
        outcome_items = AnswerKeyItem.objects.filter(
            answer_key=ak,
            outcome__isnull=False,
        ).select_related('outcome', 'section', 'section__parent_section')

        if outcome_items.exists():
            lookup = _booklet_lookup(
                AnswerKeyItem.objects.filter(answer_key=ak).select_related(
                    'section', 'section__parent_section',
                )
            )
            answer_list = list(answers)
            attempted = {
                a.id: {ss.section_id for ss in a.section_scores.all() if ss.correct or ss.wrong}
                for a in answer_list
            }
            outcome_stats = defaultdict(lambda: {'correct': 0, 'total': 0, 'name': '', 'section': ''})
            for item in outcome_items:
                needs_attempt = attempted_only or item.section_id in optional_ids
                for a in answer_list:
                    if needs_attempt and item.section_id not in attempted[a.id]:
                        continue
                    key = lookup(item, a.booklet)
                    if key is None:
                        continue
                    comp = a.comparison or {}
                    c = comp.get(key, {})
                    outcome_stats[item.outcome_id]['total'] += 1
                    outcome_stats[item.outcome_id]['name'] = item.outcome.text[:80]
                    outcome_stats[item.outcome_id]['section'] = item.section.name
                    if c.get('result') in ('correct', 'cancelled'):
                        outcome_stats[item.outcome_id]['correct'] += 1

            for oid, odata in outcome_stats.items():
                if odata['total'] > 0:
                    success_rate = odata['correct'] / odata['total']
                    if success_rate < 0.35:
                        strategies.append({
                            'type': 'warning',
                            'icon': '🎯',
                            'title': f'Kritik Kazanım — {odata["section"]}',
                            'message': f'"{odata["name"]}" kazanımında başarı oranı %{success_rate*100:.0f} ile kritik seviyededir.',
                            'priority': 1,
                        })

    # Sırala: öncelik sırasına göre
    strategies.sort(key=lambda x: x['priority'])

    return Response({'strategies': strategies})


# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
#  🔟 KARŞILAŞTIRMALI ANALİZ
# ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

@api_view(['GET'])
@authentication_classes([SessionAuthentication])
@permission_classes([IsAuthenticated, OlcmeModulePermission])
def exam_analysis_comparison(request, exam_pk):
    """
    Karşılaştırmalı analiz — önceki sınavlarla karşılaştırma.

    GET /exams/{exam_pk}/analysis/comparison/
    """
    exam, err = _get_exam_or_404(request, exam_pk)
    if err:
        return err

    # Bu sınav ve ondan önceki en çok 5 sınav (aynı tür, kurum, şube); yeniden eskiye.
    # Sonraki sınavlar girmez; eski bir sınav açıldığında kendisi listeden düşmez.
    past_exams = [exam, *_earlier_exams(exam)[:5]]
    exam_ids = [pe.id for pe in past_exams]

    latest_answer_ids = list(
        StudentAnswer.objects.filter(
            session__exam_id__in=exam_ids,
            session__status='COMPLETED',
            student__isnull=False,
        )
        .values('session__exam_id', 'student_id')
        .annotate(latest_id=Max('id'))
        .values_list('latest_id', flat=True)
    )

    nets_by_exam = defaultdict(list)
    sec_avgs_by_exam = defaultdict(lambda: defaultdict(list))

    if latest_answer_ids:
        for exam_id, total_net in StudentAnswer.objects.filter(
            id__in=latest_answer_ids,
        ).values_list('session__exam_id', 'total_net'):
            nets_by_exam[exam_id].append(_safe_float(total_net))

        for exam_id, sec_name, net in StudentSectionScore.objects.filter(
            student_answer_id__in=latest_answer_ids,
        ).values_list('student_answer__session__exam_id', 'section__name', 'net'):
            sec_avgs_by_exam[exam_id][sec_name].append(_safe_float(net))

    comparison_data = []
    for pe in past_exams:
        nets = nets_by_exam.get(pe.id)
        if not nets:
            continue

        avg_net = sum(nets) / len(nets)
        katilim = len(nets)
        sec_avgs = sec_avgs_by_exam.get(pe.id, {})
        section_avgs = {
            name: round(sum(vals) / len(vals), 2) if vals else 0
            for name, vals in sec_avgs.items()
        }

        comparison_data.append({
            'exam_id': pe.id,
            'exam_name': pe.name,
            'exam_date': str(pe.exam_date) if pe.exam_date else None,
            'is_current': pe.id == exam.id,
            'katilim': katilim,
            'ortalama_net': round(avg_net, 2),
            'max_net': round(max(nets), 2),
            'min_net': round(min(nets), 2),
            'section_avgs': section_avgs,
        })

    return Response({'comparisons': comparison_data})
