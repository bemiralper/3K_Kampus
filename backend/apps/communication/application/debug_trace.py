"""Deprecated debug tracing helper — kept as no-op for caller compatibility."""
from __future__ import annotations


def mask_phone(phone: str | None) -> str:
    digits = ''.join(ch for ch in (phone or '') if ch.isdigit())
    if len(digits) <= 4:
        return '***'
    return f'***{digits[-4:]}'


def debug_trace(
    hypothesis_id: str,
    location: str,
    message: str,
    data: dict | None = None,
    *,
    run_id: str = 'pre-fix',
) -> None:
    return None


def mask_phone(phone: str | None) -> str:
    if not phone:
        return ''
    digits = ''.join(c for c in phone if c.isdigit())
    if len(digits) <= 4:
        return '****'
    return f'***{digits[-4:]}'
