"""Arka plan işçisi sağlık (heartbeat) kaydı ve okuma yardımcıları.

Ek veritabanı tablosu / migrasyon gerektirmez; `CommunicationLog` tablosunda
işçi başına tek satırı (`endpoint='__heartbeat__:<key>'`) yerinde günceller.
Cron CLI, Celery ve Gunicorn süreçleri arasında paylaşılır.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from django.utils import timezone

from apps.communication.domain.enums import LogDirection
from apps.communication.domain.models import CommunicationLog

logger = logging.getLogger(__name__)

HEARTBEAT_PREFIX = '__heartbeat__:'
WORKERS: tuple[tuple[str, str, int], ...] = (
    ('queue', 'Kuyruk işçisi', 180),
    ('sla', 'SLA işçisi', 180),
)


def record_worker_heartbeat(
    worker_key: str,
    *,
    summary: dict[str, Any] | None = None,
    error: str = '',
) -> None:
    """İşçi koşusu tamamlandığında son çalışma zamanını ve kısa özeti günceller."""
    endpoint = f'{HEARTBEAT_PREFIX}{worker_key}'
    now = timezone.now()
    payload = json.dumps(summary or {}, ensure_ascii=False)
    try:
        updated = CommunicationLog.objects.filter(endpoint=endpoint).update(
            created_at=now,
            response_body=payload,
            http_status=500 if error else 200,
            error=(error or '')[:500],
        )
        if not updated:
            CommunicationLog.objects.create(
                kurum=None,
                direction=LogDirection.OUTBOUND,
                endpoint=endpoint,
                http_status=500 if error else 200,
                response_body=payload,
                error=(error or '')[:500],
            )
    except Exception as exc:  # pragma: no cover - heartbeat asla ana işi bozmamalı
        logger.debug('Worker heartbeat yazılamadı (%s): %s', worker_key, exc)


def read_worker_health() -> list[dict[str, Any]]:
    """Panelde gösterilecek işçi sağlık özetini döndürür."""
    now = timezone.now()
    endpoints = [f'{HEARTBEAT_PREFIX}{key}' for key, _, _ in WORKERS]
    rows: dict[str, CommunicationLog] = {}
    for row in CommunicationLog.objects.filter(endpoint__in=endpoints).order_by('-created_at'):
        rows.setdefault(row.endpoint, row)

    result: list[dict[str, Any]] = []
    for key, label, stale_after_sec in WORKERS:
        row = rows.get(f'{HEARTBEAT_PREFIX}{key}')
        if row is None or row.created_at is None:
            result.append({
                'key': key,
                'label': label,
                'last_run_at': None,
                'age_seconds': None,
                'status': 'unknown',
                'summary': {},
                'error': '',
            })
            continue
        age_sec = max(0, int((now - row.created_at).total_seconds()))
        try:
            summary = json.loads(row.response_body) if row.response_body else {}
            if not isinstance(summary, dict):
                summary = {}
        except (TypeError, ValueError):
            summary = {}
        has_err = bool(row.error) or (row.http_status is not None and row.http_status >= 400)
        status = 'error' if has_err else ('ok' if age_sec <= stale_after_sec else 'stale')
        result.append({
            'key': key,
            'label': label,
            'last_run_at': row.created_at.isoformat(),
            'age_seconds': age_sec,
            'status': status,
            'summary': summary,
            'error': (row.error or '')[:200],
        })
    return result
