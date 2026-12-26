"""
Bireysel / otomatik giden mesaj geçmişi API (kampanya dışı tekil gönderimler).

Yetkilendirme: `filter_conversations_for_user` + `filter_conversations_by_sube`
uygulanır; muhasebe mesajları koçlara ve yetkisiz rollere hiçbir koşulda açılmaz.
"""
from __future__ import annotations

from datetime import date, datetime, time

from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.response import Response

from apps.communication.application.coach_scope import filter_conversations_for_user
from apps.communication.application.conversation_display import (
    looks_like_phone,
    resolve_conversation_display_name,
)
from apps.communication.application.delivery_error import summarize_delivery_failure
from apps.communication.domain.enums import MessageDirection, MessageStatus
from apps.communication.domain.models import (
    Conversation,
    Message,
    MessageStatusEvent,
    OutboundQueueItem,
)
from apps.communication.interfaces.sube_context import filter_conversations_by_sube
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.permissions import (
    CommunicationModulePermission,
    user_can_bulk_communicate,
)


class _OutboundHistoryPermission(CommunicationModulePermission):
    """Sohbet okuma yetkisi olan herkes veya toplu gönderim/muhasebe yetkisi (GET)."""

    def has_permission(self, request, view):
        if super().has_permission(request, view):
            return True
        return user_can_bulk_communicate(request.user)


def _int_q(request, name: str, default: int, lo: int, hi: int) -> int:
    try:
        return max(lo, min(hi, int(request.query_params.get(name) or default)))
    except (TypeError, ValueError):
        return default


def _compact_status_events(events) -> list[dict]:
    out: list[dict] = []
    for ev in events:
        ts = ev.occurred_at.isoformat() if ev.occurred_at else (ev.created_at.isoformat() if ev.created_at else None)
        if out and out[-1]['status'] == ev.status and out[-1]['occurred_at'] == ts:
            continue
        out.append({'status': ev.status, 'occurred_at': ts})
    return out


class OutboundMessagesListView(CommunicationAPIView):
    """Kampanya dışı giden (otomatik ve manuel tekil) WhatsApp mesajları."""

    permission_classes = [_OutboundHistoryPermission]
    MAX_LIMIT = 100
    DEFAULT_LIMIT = 25

    def get(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        conv_qs = filter_conversations_by_sube(
            Conversation.objects.filter(kurum_id=kurum_id, deleted_at__isnull=True),
            sube_id,
        )
        conv_qs = filter_conversations_for_user(
            conv_qs, request.user, kurum_id=kurum_id, sube_id=sube_id,
        )

        base_qs = Message.objects.filter(
            conversation_id__in=conv_qs.values('id'),
            campaign__isnull=True,
            direction=MessageDirection.OUTBOUND,
            deleted_at__isnull=True,
        )

        # Kaynak modül sayıları (kapsam içindeki taban sorgudan — filtre değişince seçenekler kaybolmasın)
        raw_modules = list(
            base_qs.exclude(source_module='')
            .values('source_module')
            .annotate(count=Count('id'))
            .order_by('-count')[:30]
        )
        source_modules = [
            {'key': row['source_module'], 'count': row['count']}
            for row in raw_modules
        ]

        qs = base_qs
        status_param = (request.query_params.get('status') or '').strip()
        if status_param:
            statuses = [x.strip().upper() for x in status_param.split(',') if x.strip()]
            if statuses:
                qs = qs.filter(status__in=statuses)

        source_module = (request.query_params.get('source_module') or '').strip()
        if source_module:
            qs = qs.filter(source_module=source_module)

        channel_config_id = (request.query_params.get('channel_config_id') or '').strip()
        if channel_config_id:
            qs = qs.filter(conversation__channel_config_id=channel_config_id)

        date_from = (request.query_params.get('date_from') or '').strip()
        if date_from:
            try:
                d = date.fromisoformat(date_from[:10])
                qs = qs.filter(created_at__gte=timezone.make_aware(datetime.combine(d, time.min)))
            except ValueError:
                pass

        date_to = (request.query_params.get('date_to') or '').strip()
        if date_to:
            try:
                d = date.fromisoformat(date_to[:10])
                qs = qs.filter(created_at__lte=timezone.make_aware(datetime.combine(d, time.max)))
            except ValueError:
                pass

        q = (request.query_params.get('q') or '').strip()
        if q:
            qs = qs.filter(
                Q(conversation__contact_phone__icontains=q)
                | Q(conversation__contact_name__icontains=q)
                | Q(conversation__veli__ad__icontains=q)
                | Q(conversation__veli__soyad__icontains=q)
                | Q(conversation__ogrenci__ad__icontains=q)
                | Q(conversation__ogrenci__soyad__icontains=q)
                | Q(body__icontains=q)
            )

        agg = qs.aggregate(
            total=Count('id'),
            sent=Count('id', filter=Q(status__in=[
                MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ,
            ])),
            delivered=Count('id', filter=Q(status__in=[
                MessageStatus.DELIVERED, MessageStatus.READ,
            ])),
            read=Count('id', filter=Q(status=MessageStatus.READ)),
            failed=Count('id', filter=Q(status=MessageStatus.FAILED)),
            pending=Count('id', filter=Q(status__in=[
                MessageStatus.PENDING, MessageStatus.SENDING,
            ])),
        )
        total = agg['total'] or 0
        sent = agg['sent'] or 0
        delivered = agg['delivered'] or 0
        read = agg['read'] or 0
        failed = agg['failed'] or 0
        summary = {
            'total': total,
            'sent': sent,
            'delivered': delivered,
            'read': read,
            'failed': failed,
            'pending': agg['pending'] or 0,
            'delivery_rate': round(100.0 * delivered / sent, 1) if sent else 0.0,
            'read_rate': round(100.0 * read / sent, 1) if sent else 0.0,
            'fail_rate': round(100.0 * failed / total, 1) if total else 0.0,
        }

        limit = _int_q(request, 'limit', self.DEFAULT_LIMIT, 1, self.MAX_LIMIT)
        offset = _int_q(request, 'offset', 0, 0, 10_000_000)

        rows = list(
            qs.select_related(
                'conversation',
                'conversation__channel_config',
                'conversation__ogrenci',
                'conversation__veli',
                'conversation__veli__ogrenci',
                'conversation__contact_identity',
                'conversation__contact_identity__veli',
                'conversation__contact_identity__ogrenci',
                'conversation__contact_identity__personel',
                'sender_user',
            )
            .order_by('-created_at')[offset:offset + limit]
        )

        msg_ids = [m.id for m in rows]
        events_by_msg: dict = {}
        if msg_ids:
            for ev in (
                MessageStatusEvent.objects.filter(message_id__in=msg_ids)
                .only('message_id', 'status', 'occurred_at', 'created_at')
                .order_by('occurred_at', 'created_at')
            ):
                events_by_msg.setdefault(ev.message_id, []).append(ev)

        queue_by_msg = {
            item.message_id: item
            for item in OutboundQueueItem.objects.filter(message_id__in=msg_ids).only(
                'message_id', 'attempt_count', 'max_attempts', 'next_attempt_at', 'last_error',
            )
        } if msg_ids else {}

        lookup_cache: dict = {}
        data: list[dict] = []
        for msg in rows:
            conv = msg.conversation
            name = ''
            if conv:
                name = resolve_conversation_display_name(
                    conv, allow_live_lookup=True, lookup_cache=lookup_cache,
                )
                if looks_like_phone(name, conv.contact_phone):
                    name = ''
            student_name = ''
            ogrenci = getattr(conv, 'ogrenci', None) if conv else None
            if ogrenci is None and conv is not None and getattr(conv, 'veli', None) is not None:
                ogrenci = getattr(conv.veli, 'ogrenci', None)
            if ogrenci is not None:
                student_name = f'{getattr(ogrenci, "ad", "")} {getattr(ogrenci, "soyad", "")}'.strip()

            raw_reason = (msg.failed_reason or '').strip()
            if msg.status == MessageStatus.FAILED:
                short_reason, full_reason = summarize_delivery_failure(raw_reason)
            else:
                short_reason, full_reason = '', ''

            cfg = getattr(conv, 'channel_config', None) if conv else None
            item = queue_by_msg.get(msg.id)
            sender = msg.sender_user
            sender_name = (sender.get_full_name() or sender.username) if sender else ''

            data.append({
                'id': str(msg.id),
                'conversation_id': str(conv.id) if conv else None,
                'contact_name': name,
                'phone': (conv.contact_phone if conv else '') or '',
                'contact_type': (conv.contact_type if conv else '') or '',
                'ogrenci_id': getattr(ogrenci, 'id', None),
                'student_name': student_name,
                'channel_config_id': str(cfg.id) if cfg else None,
                'channel_config_name': (cfg.name or cfg.display_phone or '') if cfg else '',
                'department': (conv.department if conv else '') or '',
                'source_module': msg.source_module or '',
                'source_ref_id': msg.source_ref_id or '',
                'message_type': msg.message_type or '',
                'body': msg.body or '',
                'status': msg.status,
                'failed_reason': full_reason,
                'failed_reason_short': short_reason if full_reason else '',
                'sender_name': sender_name,
                'provider_message_id': msg.provider_message_id or '',
                'created_at': msg.created_at.isoformat() if msg.created_at else None,
                'sent_at': msg.sent_at.isoformat() if msg.sent_at else None,
                'delivered_at': msg.delivered_at.isoformat() if msg.delivered_at else None,
                'read_at': msg.read_at.isoformat() if msg.read_at else None,
                'attempt_count': item.attempt_count if item is not None else 0,
                'next_attempt_at': (
                    item.next_attempt_at.isoformat()
                    if item is not None and item.next_attempt_at
                    else None
                ),
                'status_events': _compact_status_events(events_by_msg.get(msg.id, [])),
            })

        return Response({
            'messages': data,
            'total': total,
            'limit': limit,
            'offset': offset,
            'has_more': offset + len(rows) < total,
            'summary': summary,
            'source_modules': source_modules,
        })
