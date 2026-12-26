"""30 dakika SLA — Destek Gerekiyor geçişi."""
from __future__ import annotations

import logging
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from apps.communication.application.conversation_events import (
    log_conversation_event,
    log_status_change,
)
from apps.communication.application.whatsapp_notifications import notify_sla_breach
from apps.communication.domain.enums import ConversationEventType, ConversationStatus
from apps.communication.domain.models import Conversation

logger = logging.getLogger(__name__)


def sla_minutes() -> int:
    raw = getattr(settings, 'COMMUNICATION_SLA_MINUTES', 30)
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return 30
    return max(1, value)


def check_and_mark_needs_support(*, limit: int = 200) -> int:
    """
    assigned_coach dolu, cevaplanmamış (first_unanswered_at),
    henüz NEEDS_SUPPORT olmayan sohbetleri işaretle.
    """
    if not getattr(settings, 'COMMUNICATION_TICKET_ROUTING', True):
        return 0

    cutoff = timezone.now() - timedelta(minutes=sla_minutes())
    qs = Conversation.objects.filter(
        first_unanswered_at__isnull=False,
        first_unanswered_at__lte=cutoff,
        deleted_at__isnull=True,
    )
    if getattr(settings, 'COMMUNICATION_SLA_INCLUDE_UNASSIGNED', True):
        # Koçu olan sohbetler + sahipsiz (koçsuz, üstlenilmemiş) koçluk sohbetleri (F-05)
        from django.db.models import Q

        from apps.communication.domain.enums import CommunicationDepartment

        qs = qs.filter(
            Q(assigned_coach__isnull=False)
            | Q(
                assigned_coach__isnull=True,
                claimed_by_user__isnull=True,
                department=CommunicationDepartment.COACHING,
            )
        )
    else:
        qs = qs.filter(assigned_coach__isnull=False)
    qs = (
        qs.exclude(
            status__in=(
                ConversationStatus.NEEDS_SUPPORT,
                ConversationStatus.ARCHIVED,
                ConversationStatus.CLOSED,
                ConversationStatus.REPLIED,
            )
        )
        .order_by('first_unanswered_at')[:limit]
    )

    from django.db import transaction

    candidate_ids = list(qs.values_list('id', flat=True))
    updated = 0
    for cid in candidate_ids:
        with transaction.atomic():
            conv = (
                Conversation.objects.select_for_update(skip_locked=True)
                .filter(id=cid, deleted_at__isnull=True, first_unanswered_at__isnull=False)
                .exclude(
                    status__in=(
                        ConversationStatus.NEEDS_SUPPORT,
                        ConversationStatus.ARCHIVED,
                        ConversationStatus.CLOSED,
                        ConversationStatus.REPLIED,
                    )
                )
                .first()
            )
            if conv is None:
                continue
            old = conv.status
            conv.status = ConversationStatus.NEEDS_SUPPORT
            conv.needs_support_at = timezone.now()
            conv.save(update_fields=['status', 'needs_support_at', 'updated_at'])
            log_status_change(conv, old, conv.status, extra={'sla_minutes': sla_minutes()})
            log_conversation_event(
                conv,
                ConversationEventType.SLA_BREACH,
                meta={
                    'first_unanswered_at': conv.first_unanswered_at.isoformat() if conv.first_unanswered_at else None,
                    'sla_minutes': sla_minutes(),
                },
            )
        # Bildirim üretimi transaction dışında ve durum geçişini bozmadan çalışır.
        try:
            notify_sla_breach(conv, sla_minutes=sla_minutes())
        except Exception:
            logger.exception('sla: breach notification failed conversation=%s', conv.id)
        updated += 1
    return updated
