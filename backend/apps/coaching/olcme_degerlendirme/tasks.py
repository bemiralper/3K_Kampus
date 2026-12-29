"""Ölçme & Değerlendirme isteğe bağlı arka plan görevleri.

CELERY_BROKER_URL tanımlı değilse view katmanı senkron yedek yola düşer.
"""
from celery import shared_task


@shared_task(name='olcme.refresh_kurum_scores')
def refresh_kurum_scores_task(kurum_id: int) -> int:
    from .services.stored_scores import refresh_kurum_scores

    return refresh_kurum_scores(kurum_id)
