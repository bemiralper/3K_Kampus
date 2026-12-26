"""
WhatsApp kampanya maliyet tahmini (Türkiye +90, Ekim 2026 Meta liste fiyatları).
"""
from __future__ import annotations

from decimal import Decimal

from django.conf import settings

# Resmî Meta Türkiye (+90) liste fiyatları — USD / teslim edilen mesaj (Ekim 2026)
TURKEY_RATE_CARD_USD = {
    'MARKETING': Decimal('0.0109'),
    'UTILITY': Decimal('0.0009'),
    'AUTHENTICATION': Decimal('0.0009'),
    'SERVICE': Decimal('0.0009'),
}


def unit_message_cost_usd(category: str | None = None) -> Decimal:
    cat = (category or '').strip().upper()
    if cat in TURKEY_RATE_CARD_USD:
        override = getattr(settings, f'COMMUNICATION_WHATSAPP_COST_{cat}_USD', None)
        if override is not None:
            return Decimal(str(override))
        return TURKEY_RATE_CARD_USD[cat]
    return Decimal(str(getattr(settings, 'COMMUNICATION_WHATSAPP_COST_USD', '0.0009')))


def estimate_campaign_cost(
    message_count: int,
    *,
    attachment_count: int = 0,
    category: str | None = None,
) -> Decimal:
    """Kategori bazlıtahmini maliyet: teslim edilen mesaj başına USD."""
    if message_count <= 0:
        return Decimal('0')
    per_message = unit_message_cost_usd(category)
    _ = attachment_count
    return (per_message * message_count).quantize(Decimal('0.000001'))
