"""Mesaj kuyruğu izleme, arşiv ve yeniden deneme."""
from __future__ import annotations

import re
import uuid as _uuid
from datetime import timedelta

from django.db import transaction
from django.db.models import Count, F, Q
from django.utils import timezone

from apps.communication.application.dashboard_service import SOURCE_LABELS
from apps.communication.application.delivery_error import (
    UNCERTAIN_SEND_ERROR_PREFIX,
    explain_delivery_failure,
)
from apps.communication.domain.enums import CampaignStatus, MessageStatus
from apps.communication.domain.models import CommunicationChannelConfig, Message, OutboundQueueItem

LIVE_FAILED_DAYS = 14
ACTIVE_STATUSES = (MessageStatus.PENDING, MessageStatus.SENDING)
_VALID_STATUSES = {c.value for c in MessageStatus}
_ERROR_ID = re.compile(r'\b[0-9a-f-]{8,}\b', re.I)


def _valid_uuid(raw: str) -> str | None:
    if not raw:
        return None
    try:
        return str(_uuid.UUID(str(raw).strip()))
    except (ValueError, TypeError, AttributeError):
        return None


def _base_qs(kurum_id: int, sube_id: int | None):
    qs = OutboundQueueItem.objects.filter(kurum_id=kurum_id).select_related(
        'message',
        'message__conversation',
        'message__conversation__veli',
        'campaign',
        'campaign__channel_config',
    )
    if sube_id is not None:
        # conversation.sube_id doluysa YALNIZCA o şubeye izin ver (P0-2 çapraz şube sızıntısını önle)
        qs = qs.filter(
            Q(message__conversation__sube_id=sube_id)
            | (
                Q(message__conversation__sube__isnull=True)
                & (
                    Q(message__conversation__ogrenci__sube_id=sube_id)
                    | Q(message__conversation__veli__ogrenci__sube_id=sube_id)
                    | Q(campaign__sube_id=sube_id)
                    | (
                        Q(message__conversation__ogrenci__isnull=True)
                        & Q(message__conversation__veli__isnull=True)
                        & Q(campaign__isnull=True)
                    )
                )
            )
        )
    return qs


def _apply_user_scope(qs, kurum_id: int, sube_id: int | None, user):
    """Departman (ACCOUNTING finansal gizlilik) + hat + oluşturucu kapsamını uygular (P0-1)."""
    if user is None or getattr(user, 'is_superuser', False):
        return qs
    from apps.communication.application.coach_scope import (
        _has_full_inbox_access,
        visible_departments_for_user,
    )
    from apps.communication.domain.enums import CommunicationDepartment
    from shared.permissions import user_has_any_permission

    if not _has_full_inbox_access(user) and not user_has_any_permission(
        user, 'communication.manage', 'sistem.admin',
    ):
        from apps.communication.application.account_resolver import AccountResolver
        acc_ids = [
            str(aid)
            for aid in AccountResolver.accessible_account_ids(
                kurum_id=kurum_id, user=user, sube_id=sube_id,
            )
        ]
        qs = qs.filter(
            Q(campaign__created_by_id=user.id)
            | Q(message__sender_user_id=user.id)
            | Q(campaign__channel_config_id__in=acc_ids)
            | Q(message__conversation__channel_config_id__in=acc_ids)
        )

    allowed_depts = visible_departments_for_user(user)
    if allowed_depts is not None:
        dept_q = Q(message__conversation__department__in=allowed_depts)
        if CommunicationDepartment.COACHING in allowed_depts:
            dept_q |= Q(message__conversation__department__isnull=True) | Q(message__conversation__department='')
        qs = qs.filter(dept_q)
    return qs


def _error_key(text: str) -> str:
    raw = (text or '').strip() or 'Bilinmeyen hata'
    return _ERROR_ID.sub('#', raw)[:96]


def _short_error_label(text: str) -> str:
    """Uzun çevrilmiş hata metninden kısa çip etiketi üretir (tam metin tooltip'te kalır)."""
    low = (text or '').lower()
    if 'şablon bilgisi bulunamadı' in low or 'template' in low and 'bulunamadı' in low:
        return 'Şablon eksik'
    if 'gönderim durumu belirsiz' in low or 'yarıda kesildi' in low:
        return 'Gönderim belirsiz'
    if '24 saat' in low or 'oturum penceresi' in low or 'pencere kapalı' in low:
        return '24s pencere'
    if 'hız sınırı' in low or 'rate limit' in low or 'spam' in low:
        return 'Hız sınırı'
    if 'geçersiz' in low and ('numara' in low or 'telefon' in low):
        return 'Geçersiz no'
    if 'engellendi' in low or 'blocked' in low:
        return 'Engellendi'
    if 'token' in low or 'yetki' in low or 'izin' in low:
        return 'Token / yetki'
    if 'iletilemedi' in low or 'undeliverable' in low:
        return 'İletilemedi'
    clean = (text or '').strip() or 'Bilinmeyen hata'
    return clean if len(clean) <= 28 else f'{clean[:27].rstrip()}…'


def _channel_info(item: OutboundQueueItem, cfg_map: dict[str, CommunicationChannelConfig] | None = None) -> tuple[str | None, str]:
    campaign = item.campaign
    cfg = getattr(campaign, 'channel_config', None) if campaign else None
    if cfg:
        return str(cfg.id), cfg.name or cfg.display_phone or ''
    opts = item.send_options if isinstance(item.send_options, dict) else {}
    raw_id = _valid_uuid(opts.get('channel_config_id') or opts.get('account_id') or '')
    if raw_id:
        acc = cfg_map.get(raw_id) if cfg_map is not None else CommunicationChannelConfig.objects.filter(
            id=raw_id, kurum_id=item.kurum_id,
        ).first()
        if acc:
            return str(acc.id), acc.name or acc.display_phone or ''
        return str(raw_id), ''
    return None, ''


def serialize_queue_item(
    item: OutboundQueueItem,
    cfg_map: dict[str, CommunicationChannelConfig] | None = None,
) -> dict:
    msg = item.message
    conv = getattr(msg, 'conversation', None)
    campaign = item.campaign
    channel_id, channel_name = _channel_info(item, cfg_map=cfg_map)
    status = msg.status if msg else None
    raw_failed = (msg.failed_reason if msg else '') or ''
    error = explain_delivery_failure(item.last_error or raw_failed)
    source = (msg.source_module if msg else '') or ''
    is_uncertain = raw_failed.startswith(UNCERTAIN_SEND_ERROR_PREFIX) or (item.last_error or '').startswith(
        UNCERTAIN_SEND_ERROR_PREFIX,
    )
    can_cancel = status == MessageStatus.PENDING or (
        status == MessageStatus.SENDING and item.provider_call_started_at is None
    )
    veli = getattr(conv, 'veli', None) if conv else None
    ogrenci_id = getattr(conv, 'ogrenci_id', None) if conv else None
    linked_ogrenci_id = ogrenci_id or (getattr(veli, 'ogrenci_id', None) if veli else None)
    return {
        'id': str(item.id),
        'message_id': str(msg.id) if msg else None,
        'conversation_id': str(conv.id) if conv else None,
        'ogrenci_id': ogrenci_id,
        'veli_id': getattr(conv, 'veli_id', None) if conv else None,
        'linked_ogrenci_id': linked_ogrenci_id,
        'contact_type': (getattr(conv, 'contact_type', '') or '') if conv else '',
        'status': status,
        'attempt_count': item.attempt_count,
        'max_attempts': item.max_attempts,
        'next_attempt_at': item.next_attempt_at.isoformat() if item.next_attempt_at else None,
        'last_error': error,
        'error_key': _error_key(error),
        'campaign_id': str(campaign.id) if campaign else None,
        'campaign_title': campaign.title if campaign else '',
        'channel_config_id': channel_id,
        'channel_config_name': channel_name,
        'contact_phone': conv.contact_phone if conv else '',
        'contact_name': (conv.contact_name if conv else '') or '',
        'source_module': source,
        'source_label': SOURCE_LABELS.get(source, source or 'Manuel'),
        'body_preview': (msg.body or '')[:120] if msg else '',
        'created_at': item.created_at.isoformat() if item.created_at else None,
        'updated_at': item.updated_at.isoformat() if item.updated_at else None,
        'can_retry': status == MessageStatus.FAILED and not is_uncertain and item.locked_at is None,
        'can_cancel': can_cancel,
    }


def _apply_scope(qs, scope: str, cutoff):
    if scope == 'archive':
        return qs.filter(message__status=MessageStatus.FAILED, created_at__lt=cutoff)
    if scope == 'all':
        return qs
    return qs.filter(
        Q(message__status__in=ACTIVE_STATUSES)
        | Q(message__status=MessageStatus.FAILED, created_at__gte=cutoff)
    )


def list_outbound_queue(
    kurum_id: int,
    sube_id: int | None = None,
    *,
    user=None,
    scope: str = 'live',
    status: str = '',
    campaign_id: str = '',
    account_id: str = '',
    source: str = '',
    query: str = '',
    error_key: str = '',
    page: int = 1,
    page_size: int = 50,
    live_days: int = LIVE_FAILED_DAYS,
) -> dict:
    now = timezone.now()
    days = max(1, min(int(live_days or LIVE_FAILED_DAYS), 90))
    cutoff = now - timedelta(days=days)
    qs = _apply_user_scope(_base_qs(kurum_id, sube_id), kurum_id, sube_id, user)
    scoped = _apply_scope(qs, scope, cutoff)

    if status:
        status_upper = status.strip().upper()
        scoped = scoped.filter(message__status=status_upper) if status_upper in _VALID_STATUSES else scoped.none()
    if campaign_id:
        valid_camp = _valid_uuid(campaign_id)
        scoped = scoped.filter(campaign_id=valid_camp) if valid_camp else scoped.none()
    if account_id:
        valid_acc = _valid_uuid(account_id)
        if valid_acc:
            scoped = scoped.filter(
                Q(campaign__channel_config_id=valid_acc)
                | Q(message__conversation__channel_config_id=valid_acc)
                | Q(send_options__channel_config_id=valid_acc)
                | Q(send_options__account_id=valid_acc)
            )
        else:
            scoped = scoped.none()
    if source:
        src = source.strip()
        if src == 'campaign':
            scoped = scoped.filter(Q(campaign__isnull=False) | Q(message__source_module='campaign'))
        elif src == 'manual':
            scoped = scoped.filter(
                Q(campaign__isnull=True)
                & (
                    Q(message__source_module='')
                    | Q(message__source_module__isnull=True)
                    | Q(message__source_module='manual')
                    | Q(message__source_module='sohbet')
                )
            )
        else:
            scoped = scoped.filter(message__source_module=src)
    if query:
        # Mesaj gövdesinde arama (indexsiz, geniş metin) kaldırıldı (M-05); kişi/telefon/hata yeterli
        scoped = scoped.filter(
            Q(message__conversation__contact_phone__icontains=query)
            | Q(message__conversation__contact_name__icontains=query)
            | Q(last_error__icontains=query)
            | Q(message__failed_reason__icontains=query)
        )
    if error_key:
        err_fragment = error_key.split('#', 1)[0].strip() or error_key
        scoped = scoped.filter(
            Q(last_error__icontains=err_fragment) | Q(message__failed_reason__icontains=err_fragment)
        )

    total = scoped.count()
    start = (page - 1) * page_size
    page_rows = list(scoped.order_by('-created_at')[start:start + page_size])
    # N+1 önleme: kampanya dışı öğelerin kanal bilgilerini tek sorguda getir
    needed_cfg_ids: set[str] = set()
    for row in page_rows:
        if not getattr(row.campaign, 'channel_config', None):
            opts = row.send_options if isinstance(row.send_options, dict) else {}
            uid = _valid_uuid(opts.get('channel_config_id') or opts.get('account_id') or '')
            if uid:
                needed_cfg_ids.add(uid)
    cfg_map: dict[str, CommunicationChannelConfig] = {}
    if needed_cfg_ids:
        cfg_map = {
            str(cfg.id): cfg
            for cfg in CommunicationChannelConfig.objects.filter(
                kurum_id=kurum_id, id__in=needed_cfg_ids,
            )
        }
    items = [serialize_queue_item(item, cfg_map=cfg_map) for item in page_rows]

    # Kullanıcı kapsamını status_counts, error_groups ve oldest_wait_minutes için de koru (P0-1)
    counts_qs = qs
    agg = counts_qs.aggregate(
        pending=Count('id', filter=Q(message__status=MessageStatus.PENDING)),
        sending=Count('id', filter=Q(message__status=MessageStatus.SENDING)),
        failed_live=Count('id', filter=Q(message__status=MessageStatus.FAILED, created_at__gte=cutoff)),
        failed_archive=Count('id', filter=Q(message__status=MessageStatus.FAILED, created_at__lt=cutoff)),
        retrying=Count('id', filter=Q(message__status=MessageStatus.PENDING, attempt_count__gt=0)),
    )
    status_counts = {k: int(v or 0) for k, v in agg.items()}
    status_counts['failed'] = status_counts['failed_live'] + status_counts['failed_archive']

    # Hata gruplarını aktif sekmeye (`live` / `archive` / `all`) göre hesapla (P0-5)
    error_rows = (
        _apply_scope(counts_qs, scope, cutoff)
        .filter(message__status=MessageStatus.FAILED)
        .exclude(Q(last_error='') & Q(message__failed_reason=''))
        .values('last_error', 'message__failed_reason')
        .annotate(count=Count('id'))
        .order_by('-count')[:50]
    )
    grouped_map: dict[str, dict] = {}
    for row in error_rows:
        raw_err = row.get('last_error') or row.get('message__failed_reason') or ''
        label = _error_key(explain_delivery_failure(raw_err))
        if label in grouped_map:
            grouped_map[label]['count'] += int(row['count'])
        else:
            grouped_map[label] = {
                'key': label,
                'label': label,
                'short_label': _short_error_label(label),
                'count': int(row['count']),
            }
    error_groups = sorted(grouped_map.values(), key=lambda g: g['count'], reverse=True)[:8]

    source_raw = (
        counts_qs.values('message__source_module', 'campaign_id')
        .annotate(count=Count('id'))
    )
    source_counts: dict[str, int] = {}
    for row in source_raw:
        src_val = (row.get('message__source_module') or '').strip()
        if row.get('campaign_id'):
            key = 'campaign'
        elif src_val in ('', 'manual', 'sohbet'):
            key = 'manual'
        else:
            key = src_val
        source_counts[key] = source_counts.get(key, 0) + int(row['count'])
    source_options = [
        {
            'value': k,
            'label': SOURCE_LABELS.get(k, k or 'Manuel'),
            'count': cnt,
        }
        for k, cnt in sorted(source_counts.items(), key=lambda item: (-item[1], item[0]))
    ]

    oldest = (
        counts_qs.filter(message__status=MessageStatus.PENDING)
        .order_by('created_at')
        .values_list('created_at', flat=True)
        .first()
    )
    oldest_wait_minutes = None
    if oldest:
        oldest_wait_minutes = max(0, int((now - oldest).total_seconds() // 60))

    return {
        'items': items,
        'total': total,
        'page': page,
        'page_size': page_size,
        'scope': scope,
        'live_days': days,
        'status_counts': status_counts,
        'error_groups': error_groups,
        'source_options': source_options,
        'oldest_wait_minutes': oldest_wait_minutes,
        'generated_at': now.isoformat(),
        'refresh_seconds': 15,
    }


def _locked_item(kurum_id: int, item_id, sube_id: int | None = None) -> OutboundQueueItem | None:
    valid_id = _valid_uuid(item_id)
    if not valid_id:
        return None
    found = _base_qs(kurum_id, sube_id).filter(id=valid_id).first()
    if not found:
        return None
    try:
        item = (
            OutboundQueueItem.objects
            .select_for_update(of=('self',))
            .select_related('message', 'campaign')
            .get(pk=found.pk)
        )
        # Mesaj satırını da kilitle (eşzamanlı webhook / worker yarışlarını önle)
        if item.message_id:
            item.message = Message.objects.select_for_update().get(pk=item.message_id)
        return item
    except (OutboundQueueItem.DoesNotExist, Message.DoesNotExist):
        return None


def _assert_can_touch(item: OutboundQueueItem, user) -> None:
    """Kuyruk kaydına müdahale: kampanyayı açan / mesajı gönderen kişi veya yönetici."""
    if user is None:
        return
    from apps.communication.permissions import user_can_manage_campaign

    if item.campaign_id and item.campaign is not None:
        if user_can_manage_campaign(user, item.campaign):
            return
        raise PermissionError('Bu kampanyanın kuyruk kaydına yalnız oluşturan veya yönetici müdahale edebilir.')
    sender_id = getattr(item.message, 'sender_user_id', None)
    if sender_id and sender_id == getattr(user, 'id', None):
        return
    from apps.communication.application.coach_scope import _has_full_inbox_access

    if _has_full_inbox_access(user):
        return
    raise PermissionError('Bu kuyruk kaydına müdahale yetkiniz yok.')


@transaction.atomic
def retry_queue_item(kurum_id: int, item_id, sube_id: int | None = None, *, user=None) -> OutboundQueueItem:
    item = _locked_item(kurum_id, item_id, sube_id)
    if not item:
        raise ValueError('Kuyruk kaydı bulunamadı.')
    _assert_can_touch(item, user)
    msg = item.message
    if item.campaign and item.campaign.status == CampaignStatus.CANCELLED:
        raise ValueError('İptal edilmiş kampanyanın mesajı yeniden denenemez.')
    if (msg.failed_reason or '').startswith(UNCERTAIN_SEND_ERROR_PREFIX) or (
        item.last_error or ''
    ).startswith(UNCERTAIN_SEND_ERROR_PREFIX):
        raise ValueError('Gönderim durumu belirsiz olduğu için mesaj yeniden gönderilemez.')
    if msg.status not in (MessageStatus.FAILED, MessageStatus.PENDING):
        raise ValueError('Yalnızca bekleyen veya başarısız kayıt yeniden denenir.')
    if item.locked_at is not None:
        raise ValueError('Kayıt şu an işleniyor; birkaç saniye sonra tekrar deneyin.')
    if item.provider_call_started_at is not None and msg.status == MessageStatus.PENDING:
        raise ValueError('Sağlayıcı çağrısı başlatılmış kayıt çift gönderimi önlemek için yeniden denenemez.')
    item.attempt_count = 0
    item.last_error = ''
    item.locked_at = None
    item.locked_by = ''
    item.provider_call_started_at = None
    item.next_attempt_at = timezone.now()
    item.save(update_fields=[
        'attempt_count', 'last_error', 'locked_at', 'locked_by',
        'provider_call_started_at', 'next_attempt_at', 'updated_at',
    ])
    msg.status = MessageStatus.PENDING
    msg.failed_reason = ''
    msg.save(update_fields=['status', 'failed_reason', 'updated_at'])
    if item.campaign_id:
        from apps.communication.application.campaign_service import CampaignStatsService
        CampaignStatsService.schedule_refresh(item.campaign_id)
    return item


def refresh_send_options(opts: dict, conversation) -> dict:
    """Kayıtlı şablon değişkenlerinin kişi alanlarını güncel kayıttan yazar."""
    from apps.communication.application.variable_resolver import (
        build_recipient_context_from_conversation,
    )

    fresh = build_recipient_context_from_conversation(conversation)
    next_opts = dict(opts or {})

    def _merge(stored):
        if not isinstance(stored, dict):
            return stored
        merged = dict(stored)
        for key, value in fresh.items():
            if value:
                merged[key] = value
        return merged

    if isinstance(next_opts.get('template_context'), dict):
        next_opts['template_context'] = _merge(next_opts['template_context'])
    fallback = next_opts.get('session_fallback')
    if isinstance(fallback, dict) and isinstance(fallback.get('template_context'), dict):
        fallback = dict(fallback)
        fallback['template_context'] = _merge(fallback['template_context'])
        next_opts['session_fallback'] = fallback
    return next_opts


_ODEV_SOURCE_REF = re.compile(r'^(\d+):(plan|report):(veli:\d+|ogrenci)$')


def restore_template_send_options(message) -> dict:
    """Silinmiş kuyruk kaydındaki şablon adını ve değişkenlerini geri yükle.

    Meta gönderimi kabul edince kuyruk satırı silinir. WhatsApp sonradan
    iletilemedi derse şablon adı kaybolur ve tekrar gönderim PDF'siz düz
    metne düşer. Mesajda saklanan seçenekler, yoksa ödev kaynağından
    çözülen şablon kullanılır.
    """
    stored = message.send_options if isinstance(getattr(message, 'send_options', None), dict) else {}
    if stored.get('template_name'):
        return dict(stored)
    from apps.communication.domain.enums import MessageType

    if message.message_type != MessageType.TEMPLATE:
        return {}
    if (message.source_module or '') != 'odev':
        return {}
    match = _ODEV_SOURCE_REF.match(message.source_ref_id or '')
    if not match:
        return {}
    assignment_id, notify_type, recipient_key = match.groups()
    conversation = message.conversation
    recipient = 'VELI' if recipient_key.startswith('veli') else 'OGRENCI'
    event_key = 'odev.plan' if notify_type == 'plan' else 'odev.rapor'
    from apps.communication.application.notification_template_resolver import resolve_binding

    resolved = resolve_binding(
        conversation.kurum_id,
        event_key,
        recipient,
        sube_id=conversation.sube_id,
    )
    meta = resolved.meta_template if resolved.meta_usable(needs_document=True) else None
    if meta is None:
        return {}
    return {
        'template_name': meta.name,
        'template_language': meta.language or 'tr',
        'channel_config_id': str(meta.channel_config_id or ''),
        'template_context': _odev_retry_context(
            assignment_id=int(assignment_id),
            notify_type=notify_type,
            conversation=conversation,
            recipient=recipient,
        ),
    }


def _odev_retry_context(*, assignment_id: int, notify_type: str, conversation, recipient: str) -> dict:
    from apps.coaching.assignment_manual.assignment_notify_utils import build_assignment_context
    from apps.coaching.assignment_manual.models import ManualAssignment

    assignment = (
        ManualAssignment.objects.select_related('student', 'student__kurum')
        .filter(id=assignment_id, student__kurum_id=conversation.kurum_id)
        .first()
    )
    if assignment is None:
        return {}
    veli = None
    if recipient == 'VELI' and conversation.veli_id:
        from apps.ogrenci.domain.models import OgrenciVeli

        veli = OgrenciVeli.objects.filter(id=conversation.veli_id).first()
    context = build_assignment_context(
        assignment=assignment,
        notify_type=notify_type,
        veli=veli,
        kurum=getattr(assignment.student, 'kurum', None),
    )
    return {key: '' if value is None else str(value) for key, value in context.items()}


def _reset_attachment_media_ids(message) -> None:
    """Eski Meta medya kimliği süresi dolmuş olabilir; dosya duruyorsa yeniden yüklenir."""
    from apps.communication.domain.models import MessageAttachment

    for attachment in MessageAttachment.objects.filter(message_id=message.id):
        if attachment.file and attachment.provider_media_id:
            attachment.provider_media_id = ''
            attachment.save(update_fields=['provider_media_id'])


@transaction.atomic
def retry_failed_message(kurum_id: int, conversation, message, *, user=None) -> OutboundQueueItem:
    """Gitmeyen giden mesajı aynı kayıt üzerinden yeniden kuyruğa alır.

    Şablon değişkenleri (öğrenci/veli adı vb.) yeniden çözülür. Yeni serbest
    metin veya şablon seçim penceresi açılmaz.
    """
    from apps.communication.domain.enums import MessageDirection
    from apps.communication.domain.models import Message, OutboundQueueItem

    if message.direction != MessageDirection.OUTBOUND:
        raise ValueError('Yalnızca giden mesaj yeniden gönderilir.')
    if message.conversation_id != conversation.id:
        raise ValueError('Mesaj bu sohbete ait değil.')

    with transaction.atomic():
        locked_msg = Message.objects.select_for_update().get(pk=message.pk)
        if locked_msg.status != MessageStatus.FAILED:
            raise ValueError('Yalnızca gitmeyen mesaj yeniden gönderilir.')
        item = (
            OutboundQueueItem.objects.select_for_update()
            .filter(message_id=locked_msg.id, kurum_id=kurum_id)
            .first()
        )
        if item is None:
            item = OutboundQueueItem.objects.create(
                kurum_id=kurum_id,
                message=locked_msg,
                campaign_id=locked_msg.campaign_id,
                next_attempt_at=timezone.now(),
                send_options=locked_msg.send_options or {},
            )
        opts = item.send_options if isinstance(item.send_options, dict) else {}
        if not opts.get('template_name'):
            recovered = restore_template_send_options(locked_msg)
            if recovered.get('template_name'):
                opts = {**recovered, **{key: value for key, value in opts.items() if value}}
        item.send_options = refresh_send_options(opts, conversation)
        item.save(update_fields=['send_options', 'updated_at'])
        if item.send_options.get('template_name'):
            _reset_attachment_media_ids(locked_msg)
        item = retry_queue_item(kurum_id, item.id, conversation.sube_id, user=user)
        Message.objects.filter(pk=locked_msg.id).update(failed_reason='')
        return item


@transaction.atomic
def cancel_queue_item(kurum_id: int, item_id, sube_id: int | None = None, *, user=None) -> None:
    """Bekleyen kaydı iptal eder.

    Kilitli (worker'ın elindeki) kayıt silinmez: mesaj CANCELLED yapılır,
    worker göndermeden önce durumu kontrol edip atlar ve kaydı kendisi
    temizler. Sağlayıcı çağrısı çoktan başlamışsa iptal reddedilir (P0-3).
    """
    item = _locked_item(kurum_id, item_id, sube_id)
    if not item:
        raise ValueError('Kuyruk kaydı bulunamadı.')
    _assert_can_touch(item, user)
    if item.message.status not in (MessageStatus.PENDING, MessageStatus.SENDING):
        raise ValueError('Yalnızca bekleyen gönderim iptal edilir.')
    if item.message.status == MessageStatus.SENDING and item.provider_call_started_at is not None:
        raise ValueError('Mesaj sağlayıcıya iletildiği için artık iptal edilemez.')
    msg = item.message
    msg.status = MessageStatus.CANCELLED
    msg.save(update_fields=['status', 'updated_at'])
    if item.locked_at is None:
        item.delete()
    if item.campaign_id:
        from apps.communication.application.campaign_service import CampaignStatsService
        CampaignStatsService.schedule_refresh(item.campaign_id)


def archive_old_failures(
    kurum_id: int,
    sube_id: int | None = None,
    *,
    days: int = LIVE_FAILED_DAYS,
) -> int:
    """Yalnızca deneme hakkı tükenmiş ve kilitli olmayan eski hataları kuyruktan çıkarır; mesaj kaydı durur."""
    cutoff = timezone.now() - timedelta(days=max(1, min(int(days), 90)))
    qs = _base_qs(kurum_id, sube_id).filter(
        message__status=MessageStatus.FAILED,
        created_at__lt=cutoff,
        locked_at__isnull=True,
        attempt_count__gte=F('max_attempts'),
    )
    deleted, _ = qs.delete()
    return deleted


def bulk_queue_action(
    kurum_id: int,
    item_ids: list,
    action: str,
    sube_id: int | None = None,
    *,
    user=None,
) -> dict:
    """Seçili kuyruk kayıtlarında toplu tekrar deneme veya iptal uygular (maks. 100 kayıt).

    Her kayıt tekil servis kurallarından (`_assert_can_touch`, kilit, kampanya/sağlayıcı
    koruması) geçer; kısmi başarılar açıkça raporlanır.
    """
    if action not in ('retry', 'cancel'):
        raise ValueError('Geçersiz toplu işlem.')
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in (item_ids or [])[:100]:
        uid = _valid_uuid(raw)
        if uid and uid not in seen:
            seen.add(uid)
            cleaned.append(uid)
    if not cleaned:
        raise ValueError('Geçerli kuyruk kaydı seçilmedi.')

    succeeded = 0
    skipped = 0
    errors: list[str] = []
    for uid in cleaned:
        try:
            if action == 'retry':
                retry_queue_item(kurum_id, uid, sube_id, user=user)
            else:
                cancel_queue_item(kurum_id, uid, sube_id, user=user)
            succeeded += 1
        except (PermissionError, ValueError) as exc:
            skipped += 1
            msg = str(exc)
            if msg and msg not in errors and len(errors) < 5:
                errors.append(msg)
    return {
        'action': action,
        'succeeded': succeeded,
        'skipped': skipped,
        'errors': errors,
    }
