"""Sınav yaşam döngüsü durum senkronizasyonu."""
from __future__ import annotations


def sync_exam_completion_status(exam) -> str:
    """
    Cevap ve cevap anahtarı durumuna göre sınav yaşam döngüsünü otomatik tutar:
    - Sonuç kaydı varsa (eşleşmeyen/misafir öğrenci olsa bile) → COMPLETED
    - Sonuç yok ama cevap anahtarı soruları varsa → ANSWER_KEY_READY
    - İkisi de yoksa → DRAFT
    Eşleşmeyen öğrenci sayısı ayrıca rozet / has_unmatched filtresi ile takip edilir.
    """
    from ..models import AnswerKeyItem, StudentAnswer

    has_answers = StudentAnswer.objects.filter(session__exam=exam).exists()
    if has_answers:
        target = 'COMPLETED'
    elif AnswerKeyItem.objects.filter(answer_key__exam=exam).exists():
        target = 'ANSWER_KEY_READY'
    else:
        target = 'DRAFT'

    if exam.status != target:
        exam.status = target
        exam.save(update_fields=['status'])
    return exam.status
