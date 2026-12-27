"""
Giden kuyruk öğesi işleme.
"""
from __future__ import annotations

import logging
import time

from django.conf import settings
from django.core.exceptions import ValidationError

from apps.communication.application.campaign_service import CampaignStatsService
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.application.delivery_error import (
    UNCERTAIN_SEND_ERROR,
    UNCERTAIN_SEND_ERROR_PREFIX,
)
from apps.communication.application.meta_template_mapper import build_send_body_parameters
from apps.communication.application.meta_template_service import MetaTemplateService
from apps.communication.application.session_window import (
    is_account_error,
    is_permanent_send_error,
    is_rate_limit_error,
    is_session_error,
)
from apps.communication.application.template_component_builder import build_template_components
from apps.communication.application.template_media_header import (
    build_media_header_component,
    meta_template_header_type,
    strip_header_components,
)
from apps.communication.application.variable_resolver import build_recipient_context_from_conversation
from apps.communication.domain.enums import CampaignStatus, Channel, MessageStatus, MessageType
from apps.communication.infrastructure.channels.base import BaseChannelClient
from apps.communication.infrastructure.channels.dispatcher import ChannelDispatcher
from apps.communication.infrastructure.media_storage import (
    ensure_public_upload,
    get_public_media_url,
    materialize_local_file,
)
from apps.communication.infrastructure.repository import OutboundQueueRepository

logger = logging.getLogger(__name__)


def _safe_refresh_campaign_stats(campaign_id, *, force: bool = False) -> None:
    """İstatistik güncellemesi gönderimi bozmamalı.

    Mesaj başına tam sayım O(n²) idi (H-07); artık kısa süreli tekrar-önleme
    ile planlanır, batch sonunda dokunulan kampanyalar için kesin yenilenir.
    """
    if not campaign_id:
        return
    try:
        if force:
            CampaignStatsService.refresh_campaign_stats(campaign_id)
        else:
            CampaignStatsService.schedule_refresh(campaign_id)
    except Exception:
        logger.exception('Campaign stats refresh failed campaign=%s', campaign_id)


def _start_provider_call(item) -> None:
    """Meta çağrısı başlıyor: süreç buradan sonra düşerse gönderim belirsizdir (C-03)."""
    from django.utils import timezone

    from apps.communication.domain.models import OutboundQueueItem

    now = timezone.now()
    item.provider_call_started_at = now
    OutboundQueueItem.objects.filter(pk=item.pk).update(provider_call_started_at=now, updated_at=now)


def account_error_cache_key(channel_config_id) -> str:
    return f'comm:account:send_error:{channel_config_id}'


def _flag_account_error(item, error: str) -> None:
    from django.core.cache import cache
    from django.utils import timezone

    cfg = _resolve_channel_config(item)
    cfg_id = getattr(cfg, 'id', None)
    logger.error(
        'WhatsApp hesap hatası (token/hat) kurum=%s hesap=%s: %s',
        item.kurum_id, cfg_id, error[:200],
    )
    if cfg_id:
        cache.set(
            account_error_cache_key(cfg_id),
            {'error': error[:300], 'at': timezone.now().isoformat()},
            timeout=6 * 3600,
        )


def _skip_if_cancelled(item, message) -> bool:
    """Gönderimden hemen önce iptal kontrolü (C-02).

    Kampanya iptali / kuyruk iptali kilitli kaydı silmez; worker burada görür,
    kuyruk kaydını temizler ve göndermez. Mesaj CANCELLED olarak kalır.
    """
    from apps.communication.domain.models import Message, OutboundCampaign, OutboundQueueItem

    current = Message.objects.filter(pk=message.pk).values_list('status', flat=True).first()
    cancelled = current == MessageStatus.CANCELLED
    if not cancelled and item.campaign_id:
        camp = OutboundCampaign.objects.filter(pk=item.campaign_id).values_list(
            'status', 'cancel_requested_at',
        ).first()
        if camp and (camp[0] == CampaignStatus.CANCELLED or camp[1] is not None):
            cancelled = True
            Message.objects.filter(pk=message.pk).update(status=MessageStatus.CANCELLED)
            message.status = MessageStatus.CANCELLED
    if cancelled:
        OutboundQueueItem.objects.filter(pk=item.pk).delete()
        return True
    return False


def _throttle_ms() -> int:
    # settings/base.py varsayılanı 200 ms; ayar yoksa da aynı değer (docstring uyumu)
    return int(getattr(settings, 'COMMUNICATION_QUEUE_THROTTLE_MS', 200) or 0)


def _stub_send_allowed() -> bool:
    """Kimlik bilgisi yokken simüle gönderim başarılı sayılsın mı (yalnız test/dev)."""
    return bool(getattr(settings, 'COMMUNICATION_ALLOW_STUB_SEND', False))


def _build_recipient_context_from_message(message) -> dict:
    return build_recipient_context_from_conversation(message.conversation)


def _resolve_media_id(client, kurum_id: int, attachment) -> tuple[str | None, str | None]:
    """
    Meta media_id veya public link döndür.
    provider_media_id varsa kullan; yoksa kampanya bazlı cache'e bak,
    yoksa upload dene ve cache'e yaz, sonra public URL fallback.
    """
    if attachment.provider_media_id:
        return attachment.provider_media_id, None

    from django.core.cache import cache
    import hashlib

    file_name = getattr(getattr(attachment, 'file', None), 'name', '') or ''
    msg_obj = getattr(attachment, 'message', None)
    campaign_id = getattr(msg_obj, 'campaign_id', None)
    conv_obj = getattr(msg_obj, 'conversation', None)
    cfg_id = getattr(conv_obj, 'channel_config_id', None) or 'default'
    cache_key = None
    if file_name and campaign_id:
        digest = hashlib.sha256(file_name.encode('utf-8')).hexdigest()[:16]
        cache_key = f'comm:media_id:{kurum_id}:{cfg_id}:{campaign_id}:{digest}'
        cached_id = cache.get(cache_key)
        if cached_id:
            attachment.provider_media_id = cached_id
            attachment.save(update_fields=['provider_media_id'])
            return cached_id, None

    path, is_temp = materialize_local_file(attachment.file)
    mime = attachment.mime_type or 'application/octet-stream'
    media_id = None
    try:
        if path and hasattr(client, 'upload_media'):
            fname = getattr(attachment, 'original_name', '') or ''
            try:
                media_id = client.upload_media(
                    kurum_id, path, mime, file_name=fname or None,
                )
            except TypeError:
                media_id = client.upload_media(kurum_id, path, mime)
        if media_id:
            attachment.provider_media_id = media_id
            attachment.save(update_fields=['provider_media_id'])
            if cache_key:
                # Meta medya kimlikleri ~30 gün geçerli; 24 gün önbellekle
                cache.set(cache_key, media_id, timeout=24 * 24 * 3600)
            return media_id, None
    finally:
        if is_temp and path:
            import os
            try:
                os.unlink(path)
            except OSError:
                pass

    ensure_public_upload(attachment.file, mime_type=mime)
    link = get_public_media_url(attachment.file)
    return None, link


def _reply_context_id(message) -> str | None:
    if not message.reply_to_id:
        return None
    reply = getattr(message, 'reply_to', None)
    if reply is None and message.reply_to_id:
        from apps.communication.domain.models import Message

        reply = Message.objects.filter(id=message.reply_to_id).first()
    if reply and reply.provider_message_id:
        return reply.provider_message_id
    return None


def _send_attachment_message(client, kurum_id, phone, message, attachment) -> dict:
    context_id = _reply_context_id(message)
    media_id, link = _resolve_media_id(client, kurum_id, attachment)
    if not media_id and not link:
        return {
            'success': False,
            'error': 'Medya yüklenemedi ve public URL oluşturulamadı.',
        }

    is_image = (attachment.mime_type or '').startswith('image/')
    if is_image:
        return client.send_image(
            kurum_id,
            phone,
            media_id=media_id,
            link=link,
            caption=message.body,
            context_message_id=context_id,
        )
    return client.send_document(
        kurum_id,
        phone,
        media_id=media_id,
        link=link,
        filename=attachment.original_name or '',
        caption=message.body,
        context_message_id=context_id,
    )


def _send_options(item) -> dict:
    """Kuyruk satırındaki şablon. Satır boşsa mesajın kendi kaydına düş.

    Meta kabul edince kuyruk satırı silinir. Gitmeyenlere yeniden gönder
    yeni satırı boş açarsa şablon adı kaybolur ve PDF'li şablon gönderilmez.
    """
    opts = getattr(item, 'send_options', None) or {}
    if not isinstance(opts, dict):
        opts = {}
    if opts.get('template_name') or opts.get('session_fallback'):
        return opts
    message = getattr(item, 'message', None)
    stored = getattr(message, 'send_options', None) if message is not None else None
    if isinstance(stored, dict) and stored:
        merged = dict(stored)
        for key, value in opts.items():
            if value not in (None, '', [], {}):
                merged[key] = value
        return merged
    return opts


def _stamp_conversation_channel(conversation, item) -> None:
    """Gönderilen hattı sohbete yaz — inbox hesabı ile eşleşsin."""
    if conversation is None or conversation.channel_config_id:
        return
    cfg = _resolve_channel_config(item)
    if cfg is None:
        return
    conversation.channel_config_id = cfg.id
    conversation.save(update_fields=['channel_config_id', 'updated_at'])


def _resolve_channel_config(item):
    message = item.message
    conversation = getattr(message, 'conversation', None)
    opts = _send_options(item)
    cfg_id = opts.get('channel_config_id') or opts.get('account_id')
    if cfg_id:
        from apps.communication.domain.models import CommunicationChannelConfig
        cfg = CommunicationChannelConfig.objects.filter(
            id=cfg_id, kurum_id=item.kurum_id,
        ).first()
        if cfg is not None:
            return cfg
    if item.campaign_id and getattr(item, 'campaign', None):
        cfg = getattr(item.campaign, 'channel_config', None)
        if cfg is not None:
            return cfg
        if item.campaign.channel_config_id:
            from apps.communication.domain.models import CommunicationChannelConfig
            return CommunicationChannelConfig.objects.filter(
                id=item.campaign.channel_config_id,
            ).first()
    if conversation is not None:
        cfg = getattr(conversation, 'channel_config', None)
        if cfg is not None:
            return cfg
        if conversation.channel_config_id:
            from apps.communication.domain.models import CommunicationChannelConfig
            return CommunicationChannelConfig.objects.filter(
                id=conversation.channel_config_id,
            ).first()
    return None


def _build_template_media_header(client, kurum_id, message, meta_tpl) -> dict | None:
    """TEMPLATE + ek varsa Meta DOCUMENT/IMAGE/VIDEO header bileşeni üret."""
    header_type = meta_template_header_type(meta_tpl) if meta_tpl else ''
    if header_type not in ('DOCUMENT', 'IMAGE', 'VIDEO'):
        return None
    attachment = message.attachments.first()
    if not attachment or not attachment.file:
        return None
    media_id, link = _resolve_media_id(client, kurum_id, attachment)
    return build_media_header_component(
        header_type=header_type,
        media_id=media_id,
        link=link,
        filename=attachment.original_name or '',
    )


def _media_header_error(client, message, meta_tpl) -> str:
    header_type = meta_template_header_type(meta_tpl) if meta_tpl else 'DOCUMENT'
    attachment = message.attachments.first() if message else None
    if not attachment or not attachment.file:
        return (
            f'Meta şablon {header_type} header bekliyor ancak PDF/medya eki yok.'
        )
    detail = (getattr(client, 'last_media_error', '') or '').strip()
    base = (
        f'Meta şablon {header_type} header bekliyor ancak PDF/medya '
        'Meta’ya yüklenemedi (media_id yok).'
    )
    if detail:
        return f'{base} {detail}'
    return (
        f'{base} WhatsApp hesabı token/phone_number_id ve sunucu dosya erişimini kontrol edin.'
    )


def _event_key_for_message(message) -> str:
    ref = (getattr(message, 'source_ref_id', None) or '').lower()
    if ref.startswith('karne:'):
        return 'sinav.karne'
    if ref.startswith('cevap:'):
        return 'sinav.cevap_anahtari'
    return ''


def _recipient_for_message(message) -> str:
    from apps.communication.domain.enums import RecipientType

    conversation = getattr(message, 'conversation', None)
    contact = getattr(conversation, 'contact_type', None) or ''
    if contact in (RecipientType.VELI, RecipientType.OGRENCI, RecipientType.PERSONEL):
        return contact
    ref = (getattr(message, 'source_ref_id', None) or '').lower()
    if ':ogrenci' in ref:
        return RecipientType.OGRENCI
    if ':veli:' in ref:
        return RecipientType.VELI
    return RecipientType.OGRENCI


def _binding_fallback(item, message) -> dict:
    """Kuyrukta yedek şablon yoksa olayın onaylı Meta şablonunu bul."""
    event_key = _event_key_for_message(message)
    if not event_key:
        return {}
    from apps.communication.application.notification_template_resolver import resolve_binding

    attachment = message.attachments.first()
    is_image = bool(attachment and (attachment.mime_type or '').startswith('image/'))
    needs_document = bool(attachment) and not is_image
    conversation = getattr(message, 'conversation', None)
    sube_id = None
    channel_config_id = None
    if conversation is not None:
        channel_config_id = getattr(conversation, 'channel_config_id', None) or None
        ogrenci = getattr(conversation, 'ogrenci', None)
        if ogrenci is not None:
            sube_id = getattr(ogrenci, 'sube_id', None)
    resolved = resolve_binding(
        item.kurum_id,
        event_key,
        _recipient_for_message(message),
        sube_id=sube_id,
        channel_config_id=str(channel_config_id) if channel_config_id else None,
    )
    if not resolved.meta_usable(needs_document=needs_document, needs_image=is_image):
        return {}
    meta = resolved.meta_template
    return {
        'template_name': meta.name,
        'template_language': meta.language or 'tr',
        'channel_config_id': (
            resolved.channel_config_id
            or str(getattr(meta, 'channel_config_id', '') or '')
        ),
        'template_context': {},
    }


def _approved_template(kurum_id, name, language, channel_config_id):
    meta_tpl = MetaTemplateService.get_approved(
        kurum_id,
        name=name,
        language=language or 'tr',
        channel_config_id=channel_config_id or None,
    )
    if meta_tpl is not None:
        return meta_tpl
    from apps.communication.domain.enums import MetaTemplateStatus
    from apps.communication.domain.models import WhatsAppMetaTemplate

    return (
        WhatsAppMetaTemplate.objects.filter(
            kurum_id=kurum_id,
            name=name,
            status=MetaTemplateStatus.APPROVED,
        )
        .select_related('channel_config')
        .first()
    )


def _closed_window_fallback(item, message, phone, opts) -> dict | None:
    """
    Bu numaranın, mesajın çıkacağı hattaki penceresi kapalıysa ve onaylı şablon
    varsa serbest gönderimi atla. Başka hattaki yazışma bu hattı açmaz.

    Şablon yoksa None döner; mevcut serbest deneme + Meta 131047 yedeği sürer.
    """
    if message.message_type == MessageType.TEMPLATE or opts.get('template_name'):
        return None
    conversation = getattr(message, 'conversation', None)
    channel = getattr(conversation, 'channel', None) or Channel.WHATSAPP
    if channel != Channel.WHATSAPP:
        return None
    from apps.communication.application.session_window import (
        enforcement_enabled,
        window_for_recipient,
    )

    if not enforcement_enabled():
        return None
    resolved_cfg = _resolve_channel_config(item)
    line_id = getattr(resolved_cfg, 'id', None) or getattr(conversation, 'channel_config_id', None)
    if window_for_recipient(
        item.kurum_id, phone=phone, channel=channel, channel_config_id=line_id,
    ).is_open:
        return None
    fallback = opts.get('session_fallback') or {}
    if not isinstance(fallback, dict) or not fallback.get('template_name'):
        fallback = _binding_fallback(item, message)
    if not isinstance(fallback, dict) or not fallback.get('template_name'):
        return None
    return fallback


def _retry_as_template(client, item, message, phone, opts) -> dict | None:
    """
    Serbest mesaj 24 saat kuralına takıldıysa aynı içeriği Meta şablonuyla gönder.

    Pencere açık sanılıp Meta reddederse (131047) tek sefer şablon denenir.
    Şablon yoksa veya PDF başlığa eklenemezse sessizce vazgeçilmez; asıl neden yazılır.
    """
    fallback = opts.get('session_fallback') or {}
    if not isinstance(fallback, dict):
        fallback = {}
    if not fallback.get('template_name'):
        fallback = _binding_fallback(item, message)
    template_name = fallback.get('template_name')
    if not template_name:
        return {
            'success': False,
            'error_code': 131047,
            'error': (
                '24 saatlik sohbet penceresi kapalı. Bu olay için onaylı '
                'Meta şablonu bağlı değil; şablon olarak yeniden gönderilemedi.'
            ),
        }

    meta_tpl = _approved_template(
        item.kurum_id,
        template_name,
        fallback.get('template_language') or 'tr',
        fallback.get('channel_config_id') or None,
    )
    if meta_tpl is None:
        return {
            'success': False,
            'error_code': 132001,
            'error': f'Onaylı Meta şablonu bulunamadı: {template_name}',
        }

    context = _build_recipient_context_from_message(message)
    extra_ctx = fallback.get('template_context') or {}
    if isinstance(extra_ctx, dict):
        context = {
            **context,
            **{k: str(v) if v is not None else '' for k, v in extra_ctx.items()},
        }
    context.update(opts.get('campaign_recipient_context') or {})

    components: list[dict] = []
    media_header = _build_template_media_header(client, item.kurum_id, message, meta_tpl)
    if media_header:
        components.append(media_header)
    elif meta_template_header_type(meta_tpl) in ('DOCUMENT', 'IMAGE', 'VIDEO'):
        return {
            'success': False,
            'error': _media_header_error(client, message, meta_tpl),
        }

    body_params = build_send_body_parameters(
        MetaTemplateService.ensure_variable_map(meta_tpl),
        context,
        body_named=meta_tpl.body_named or '',
    )
    if body_params:
        components.append({'type': 'body', 'parameters': body_params})

    logger.info(
        '24 saat penceresi kapalı — mesaj %s şablonla yeniden deneniyor: %s',
        message.id, template_name,
    )
    result = client.send_template(
        item.kurum_id,
        phone,
        template_name=meta_tpl.name,
        language_code=meta_tpl.language or fallback.get('template_language') or 'tr',
        components=components or None,
        context_message_id=_reply_context_id(message),
    )
    if result.get('success'):
        MetaTemplateService.increment_usage(meta_tpl)
        message.message_type = MessageType.TEMPLATE
        message.save(update_fields=['message_type', 'updated_at'])
    return result


def process_queue_item(item, client: BaseChannelClient | None = None) -> bool:
    """
    Tek kuyruk kaydını işler. Başarılıysa True döner.
    """
    if client is None:
        channel = getattr(item.message.conversation, 'channel', None)
        client = ChannelDispatcher().get_client(
            channel,
            channel_config=_resolve_channel_config(item),
        )
    message = item.message

    # Bayat kilit devralımı: önceki süreç Meta çağrısını başlatmış ama sonucu
    # yazamamışsa mesaj gitmiş olabilir → yeniden GÖNDERME, belirsiz olarak
    # işaretle (C-03, ürün kararı 8).
    if (
        item.provider_call_started_at is not None
        and message.status == MessageStatus.SENDING
        and getattr(item, 'reclaimed_from_other_worker', False)
    ):
        OutboundQueueRepository.mark_failed(item, UNCERTAIN_SEND_ERROR, permanent=True)
        _safe_refresh_campaign_stats(item.campaign_id)
        return False

    OutboundQueueRepository.lock_item(item)

    if _skip_if_cancelled(item, message):
        _safe_refresh_campaign_stats(item.campaign_id)
        return False

    if client.unavailable_reason:
        OutboundQueueRepository.mark_failed(item, client.unavailable_reason, permanent=True)
        _safe_refresh_campaign_stats(item.campaign_id)
        return False

    if item.campaign_id and item.campaign:
        campaign = item.campaign
        if campaign.status == CampaignStatus.QUEUED:
            campaign.status = CampaignStatus.PROCESSING
            campaign.save(update_fields=['status', 'updated_at'])

    message.status = MessageStatus.SENDING
    message.save(update_fields=['status', 'updated_at'])

    from apps.communication.application.conversation_phone_sync import (
        resolve_outbound_phone,
        sync_conversation_linked_phone,
    )
    from apps.communication.application.debug_trace import debug_trace, mask_phone

    opts = _send_options(item)
    conversation = message.conversation
    recipient_key = opts.get('campaign_recipient_key')
    if message.campaign_id and isinstance(recipient_key, (list, tuple)) and recipient_key:
        try:
            phone = ContactResolver.normalize(resolve_outbound_phone(conversation))
            queued_phone = ContactResolver.normalize(recipient_key[0])
        except ValidationError:
            phone = queued_phone = None
        if not phone or phone != queued_phone:
            OutboundQueueRepository.mark_failed(
                item, 'Alıcının telefon numarası kuyruktaki numarayla eşleşmiyor.', permanent=True,
            )
            _safe_refresh_campaign_stats(item.campaign_id)
            return False
    else:
        conversation = sync_conversation_linked_phone(conversation)
        phone = resolve_outbound_phone(conversation)

    if getattr(conversation, 'channel', None) == Channel.WHATSAPP and phone:
        # Öğrencinin kendisi whatsapp_uygun=False ise engelle; ortak telefonu kullanan veliyi yanlışlıkla engelleme.
        if getattr(conversation, 'veli_id', None) is None:
            if not ContactResolver.whatsapp_number_allowed(item.kurum_id, phone):
                OutboundQueueRepository.mark_failed(
                    item,
                    ContactResolver.FEATURE_PHONE_ERROR,
                    permanent=True,
                )
                _safe_refresh_campaign_stats(item.campaign_id)
                return False
        # Gönderim anında aktiflik ve duyuru opt-out yeniden kontrolü (WA-11)
        if message.campaign_id and getattr(conversation, 'veli_id', None):
            from apps.ogrenci.domain.models import OgrenciVeli
            veli = OgrenciVeli.objects.select_related('ogrenci').filter(
                id=conversation.veli_id,
                ogrenci__kurum_id=item.kurum_id,
            ).first()
            if veli and not ContactResolver.veli_allows_outbound(veli, 'duyuru'):
                OutboundQueueRepository.mark_failed(
                    item,
                    'Alıcının duyuru iletişim izni kapatıldığı için gönderim iptal edildi.',
                    permanent=True,
                )
                _safe_refresh_campaign_stats(item.campaign_id)
                return False
        if message.campaign_id and getattr(conversation, 'ogrenci_id', None):
            from apps.ogrenci.domain.models import Ogrenci
            if Ogrenci.objects.filter(
                id=conversation.ogrenci_id, kurum_id=item.kurum_id, aktif_mi=False,
            ).exists():
                OutboundQueueRepository.mark_failed(
                    item,
                    'Öğrenci pasif duruma geçtiği için gönderim iptal edildi.',
                    permanent=True,
                )
                _safe_refresh_campaign_stats(item.campaign_id)
                return False
    debug_trace(
        'C',
        'outbound_processor.py:process_queue_item',
        'queue_item_sending',
        {
            'queue_item_id': str(item.id),
            'message_id': str(message.id),
            'conversation_id': str(conversation.id),
            'phone': mask_phone(phone),
            'veli_id': conversation.veli_id,
            'ogrenci_id': conversation.ogrenci_id,
        },
    )
    try:
        filter_json = (item.campaign.recipient_filter_json or {}) if item.campaign_id else {}
        # Kampanya kaynaklı gönderimlerde yetkili şablon tanımı `recipient_filter_json`'dadır;
        # send_options içinden enjekte edilen şablon değerleri kampanyayı ezemez.
        if item.campaign_id:
            template_name = filter_json.get('template_name', '') or opts.get('template_name', '')
            template_language = (
                filter_json.get('template_language')
                or opts.get('template_language')
                or 'tr'
            )
        else:
            template_name = opts.get('template_name') or filter_json.get('template_name', '')
            template_language = (
                opts.get('template_language')
                or filter_json.get('template_language')
                or 'tr'
            )
        extra_components = list(filter_json.get('template_components_json') or [])
        if opts.get('template_components_json'):
            extra_components.extend(opts['template_components_json'])

        forced = _closed_window_fallback(item, message, phone, opts)
        if forced:
            merged = dict(opts)
            merged['session_fallback'] = forced
            _start_provider_call(item)
            result = _retry_as_template(client, item, message, phone, merged)
        elif message.message_type == MessageType.IMAGE:
            attachment = message.attachments.first()
            if attachment and attachment.file:
                _start_provider_call(item)
                result = _send_attachment_message(client, item.kurum_id, phone, message, attachment)
            else:
                result = {'success': False, 'error': 'Görsel eki bulunamadı.'}
        elif message.message_type == MessageType.DOCUMENT:
            attachment = message.attachments.first()
            if attachment and attachment.file:
                _start_provider_call(item)
                result = _send_attachment_message(client, item.kurum_id, phone, message, attachment)
            else:
                result = {'success': False, 'error': 'Belge eki bulunamadı.'}
        elif message.message_type == MessageType.TEMPLATE and template_name:
            context = opts.get('campaign_recipient_context')
            if not isinstance(context, dict):
                context = _build_recipient_context_from_message(message)
                extra_ctx = opts.get('template_context') or filter_json.get('template_context') or {}
                if isinstance(extra_ctx, dict):
                    context.update({k: str(v) if v is not None else '' for k, v in extra_ctx.items()})
            channel_config_id = (
                opts.get('channel_config_id')
                or opts.get('account_id')
                or filter_json.get('channel_config_id')
                or filter_json.get('account_id')
            )
            meta_tpl = MetaTemplateService.get_approved(
                item.kurum_id,
                name=template_name,
                language=template_language or 'tr',
                channel_config_id=channel_config_id,
            )
            # Dil kodu birebir değilse (tr ↔ tr_TR) ada göre APPROVED şablonu bul
            if meta_tpl is None:
                from apps.communication.domain.models import WhatsAppMetaTemplate
                from apps.communication.domain.enums import MetaTemplateStatus
                qs = WhatsAppMetaTemplate.objects.filter(
                    kurum_id=item.kurum_id,
                    name=template_name,
                    status=MetaTemplateStatus.APPROVED,
                )
                if channel_config_id:
                    from apps.communication.application.account_resolver import AccountResolver
                    shared = AccountResolver.shared_waba_account_ids(
                        item.kurum_id, channel_config_id,
                    )
                    scoped = qs.filter(channel_config_id__in=shared or [channel_config_id])
                    meta_tpl = scoped.select_related('channel_config').first()
                else:
                    meta_tpl = qs.select_related('channel_config').first()
            if meta_tpl is None:
                # Yerelde kayıt yoksa eski davranış (legacy body_template)
                # ama yerel REJECTED/PAUSED kaydı varsa engelle
                from apps.communication.domain.models import WhatsAppMetaTemplate
                from apps.communication.domain.enums import MetaTemplateStatus
                blocked_qs = WhatsAppMetaTemplate.objects.filter(
                    kurum_id=item.kurum_id,
                    name=template_name,
                    language=template_language or 'tr',
                ).exclude(status=MetaTemplateStatus.APPROVED)
                if channel_config_id:
                    from apps.communication.application.account_resolver import AccountResolver
                    shared = AccountResolver.shared_waba_account_ids(item.kurum_id, channel_config_id)
                    blocked_qs = blocked_qs.filter(channel_config_id__in=shared or [channel_config_id])
                blocked = blocked_qs.first()
                if blocked:
                    result = {
                        'success': False,
                        'error': (
                            f'Meta şablon gönderilemez — durum: {blocked.status}. '
                            'Yalnızca onaylı şablonlar kullanılabilir.'
                        ),
                    }
                    OutboundQueueRepository.mark_failed(
                        item, result['error'], permanent=True,
                    )
                    if item.campaign_id:
                        _safe_refresh_campaign_stats(item.campaign_id)
                    return False
                body_template = ''
                if item.campaign_id and item.campaign:
                    body_template = item.campaign.body_template or ''
                components = build_template_components(
                    body_template,
                    context,
                    extra_components=extra_components,
                )
            else:
                vmap = MetaTemplateService.ensure_variable_map(meta_tpl)
                body_params = build_send_body_parameters(
                    vmap,
                    context,
                    body_named=meta_tpl.body_named or '',
                )
                components = []
                media_header = _build_template_media_header(
                    client, item.kurum_id, message, meta_tpl,
                )
                if media_header:
                    components.append(media_header)
                    extra_components = strip_header_components(extra_components)
                elif meta_template_header_type(meta_tpl) in ('DOCUMENT', 'IMAGE', 'VIDEO'):
                    result = {
                        'success': False,
                        'error': _media_header_error(client, message, meta_tpl),
                    }
                    OutboundQueueRepository.mark_failed(
                        item, result['error'], permanent=True,
                    )
                    if item.campaign_id:
                        _safe_refresh_campaign_stats(item.campaign_id)
                    return False
                if body_params:
                    components.append({'type': 'body', 'parameters': body_params})
                if extra_components:
                    components.extend(extra_components)
                MetaTemplateService.increment_usage(meta_tpl)

            # Dil kodu şablondakiyle birebir olmalı (tr ≠ tr_TR → Invalid parameter)
            lang = template_language or 'tr'
            if meta_tpl is not None and meta_tpl.language:
                lang = meta_tpl.language
            _start_provider_call(item)
            result = client.send_template(
                item.kurum_id,
                phone,
                template_name=template_name,
                language_code=lang,
                components=components or None,
                context_message_id=_reply_context_id(message),
            )
        elif message.message_type == MessageType.TEMPLATE and message.attachments.exists():
            result = {
                'success': False,
                'error': 'Şablon bilgisi bulunamadı; PDF ekli mesaj düz metin olarak gönderilmedi.',
            }
            OutboundQueueRepository.mark_failed(item, result['error'], permanent=True)
            if item.campaign_id:
                _safe_refresh_campaign_stats(item.campaign_id)
            return False
        else:
            _start_provider_call(item)
            result = client.send_text(
                item.kurum_id,
                phone,
                message.body,
                context_message_id=_reply_context_id(message),
            )

        if not result.get('success') and not result.get('uncertain') and is_session_error(result):
            retried = _retry_as_template(client, item, message, phone, opts)
            if retried is not None:
                result = retried

        if result.get('success') and result.get('stub') and not _stub_send_allowed():
            # Kimlik bilgisi eksik hat: mesaj gitmedi; SENT gibi görünmesin (M-11)
            result = {
                'success': False,
                'error': (
                    'WhatsApp kimlik bilgileri eksik (Phone Number ID / Access Token). '
                    'Hesap ayarlarını tamamlayın; mesaj iletilmedi.'
                ),
                'stub': True,
            }

        if result.get('success'):
            provider_id = ''
            msgs = result.get('messages', [])
            if msgs:
                provider_id = msgs[0].get('id', '')
            OutboundQueueRepository.mark_sent(item, provider_id)
            _stamp_conversation_channel(conversation, item)
            if item.campaign_id:
                _safe_refresh_campaign_stats(item.campaign_id)
            return True

        if result.get('uncertain'):
            OutboundQueueRepository.mark_failed(item, UNCERTAIN_SEND_ERROR, permanent=True)
            _safe_refresh_campaign_stats(item.campaign_id)
            return False

        if is_rate_limit_error(result):
            # Meta 130429/131056: sınırlı sayıda backoff ile ertele (sonsuz 60s döngüsü önlenir)
            cur_opts = dict(item.send_options or {})
            defer_count = int(cur_opts.get('_rate_defer_count') or 0) + 1
            if defer_count > 10:
                OutboundQueueRepository.mark_failed(
                    item,
                    str(result.get('error', 'Rate limit — maksimum erteleme aşıldı.')),
                    permanent=True,
                )
                if item.campaign_id:
                    _safe_refresh_campaign_stats(item.campaign_id)
                return False
            cur_opts['_rate_defer_count'] = defer_count
            item.send_options = cur_opts
            item.save(update_fields=['send_options', 'updated_at'])
            backoff_sec = min(60 * (2 ** min(defer_count - 1, 5)), 1800)
            OutboundQueueRepository.defer_item(
                item, str(result.get('error', 'Rate limit')), seconds=backoff_sec,
            )
            return False

        if is_account_error(result):
            # Token süresi dolmuş / hat kayıtsız: bu hattın tüm gönderimleri düşer;
            # hesap ekranında uyarı göstermek için bayrak bırak (senaryo 17).
            _flag_account_error(item, str(result.get('error', '')))

        # Şablon yok / 24 saat vb. tekrar denemekle çözülmez; kuyruğu boşuna meşgul etme.
        OutboundQueueRepository.mark_failed(
            item,
            str(result.get('error', 'Unknown')),
            permanent=is_permanent_send_error(result) or bool(result.get('stub')),
        )
        if item.campaign_id:
            _safe_refresh_campaign_stats(item.campaign_id)
        return False
    except Exception as exc:
        logger.error('Queue item processing failed message=%s type=%s', message.id, type(exc).__name__)
        uncertain = item.provider_call_started_at is not None
        OutboundQueueRepository.mark_failed(item, UNCERTAIN_SEND_ERROR if uncertain else 'Gönderim hazırlığı başarısız.', permanent=uncertain)
        if item.campaign_id:
            _safe_refresh_campaign_stats(item.campaign_id)
        return False


def _queue_workers() -> int:
    from apps.communication.application.bulk_dispatch import queue_workers
    return queue_workers()


def _item_phone(item) -> str:
    conversation = getattr(getattr(item, 'message', None), 'conversation', None)
    return (getattr(conversation, 'contact_phone', None) or '').strip()


def _run_queue_item(item, *, own_connection: bool, use_gate: bool) -> bool:
    from django.db import close_old_connections, connections

    if own_connection:
        close_old_connections()
    try:
        if use_gate:
            from apps.communication.application.bulk_dispatch import wait_send_slot
            wait_send_slot(_item_phone(item))
        channel = getattr(item.message.conversation, 'channel', None)
        client = ChannelDispatcher().get_client(
            channel,
            channel_config=_resolve_channel_config(item),
        )
        return bool(process_queue_item(item, client))
    except Exception:
        logger.exception('Queue item crashed item=%s', item.id)
        try:
            if item.provider_call_started_at:
                OutboundQueueRepository.mark_failed(
                    item,
                    UNCERTAIN_SEND_ERROR_PREFIX
                    + 'İşlem beklenmeyen bir hatayla kesildi. Çift teslim riski nedeniyle otomatik yeniden denenmedi.',
                    permanent=True,
                )
            else:
                OutboundQueueRepository.mark_failed(item, 'İşleme hatası (bkz. sunucu logu)')
        except Exception:
            logger.exception('mark_failed after crash failed item=%s', item.id)
        return False
    finally:
        if own_connection:
            # İşçi thread havuz çıkışında sonlandığından CONN_MAX_AGE altındaki
            # bağlantı açık kalıp PostgreSQL slotlarını tüketmesin.
            connections.close_all()


def process_pending_batch(limit: int | None = None) -> dict[str, int]:
    """Bekleyen kuyruk kayıtlarını işler.

    Tek işçi eski seri yolu kullanır. Birden fazla işçi Meta çağrılarını
    yan yana yapar; hız `SendGate` ile sınırlıdır.
    """
    from apps.communication.application.celery_dispatch import in_open_transaction

    batch_size = limit or int(getattr(settings, 'COMMUNICATION_QUEUE_BATCH_SIZE', 20))
    workers = _queue_workers()
    if workers > 1 and in_open_transaction():
        # Ayrı bağlantılı işçiler açık işlemin satır kilidini bekler, işlem de işçileri.
        workers = 1
    OutboundQueueRepository.sweep_cancelled_items()
    pending = list(OutboundQueueRepository.get_pending_batch(limit=batch_size))
    sent = 0
    failed = 0
    touched_campaigns: set = set()
    for item in pending:
        if item.campaign_id:
            touched_campaigns.add(item.campaign_id)

    if workers == 1:
        throttle = _throttle_ms()
        outcomes = []
        for idx, item in enumerate(pending):
            if idx > 0 and throttle > 0:
                time.sleep(throttle / 1000.0)
            outcomes.append(_run_queue_item(item, own_connection=False, use_gate=False))
    else:
        from concurrent.futures import ThreadPoolExecutor

        with ThreadPoolExecutor(max_workers=workers, thread_name_prefix='wa-send') as pool:
            outcomes = list(pool.map(
                lambda item: _run_queue_item(item, own_connection=True, use_gate=True),
                pending,
            ))

    for ok in outcomes:
        if ok:
            sent += 1
        else:
            failed += 1
    for campaign_id in touched_campaigns:
        _safe_refresh_campaign_stats(campaign_id, force=True)
    return {'processed': len(pending), 'sent': sent, 'failed': failed}


def _drain_seconds(explicit: float | None) -> float:
    if explicit is not None:
        return max(0.0, float(explicit))
    return max(0.0, float(getattr(settings, 'COMMUNICATION_QUEUE_DRAIN_SECONDS', 50) or 0))


def drain_pending_queue(
    *,
    max_seconds: float | None = None,
    batch_size: int | None = None,
    max_messages: int | None = None,
) -> dict[str, int]:
    """
    Kuyruk boşalana ya da süre bütçesi dolana kadar batch batch işler.

    Tek batch (varsayılan 20) toplu gönderimde yetersiz kalıyordu: 500 kişilik
    bir kampanyanın kalanı bir sonraki cron'a kalıyor, cron yoksa hiç
    gönderilmiyordu. Süre bütçesi cron aralığından kısa tutulmalı ki iki
    çalışma üst üste binmesin.
    """
    budget = _drain_seconds(max_seconds)
    deadline = time.monotonic() + budget if budget else None
    totals = {'processed': 0, 'sent': 0, 'failed': 0, 'batches': 0}

    while True:
        result = process_pending_batch(limit=batch_size)
        totals['processed'] += result['processed']
        totals['sent'] += result['sent']
        totals['failed'] += result['failed']
        totals['batches'] += 1

        if result['processed'] == 0:
            break
        if max_messages is not None and totals['processed'] >= max_messages:
            break
        if deadline is None or time.monotonic() >= deadline:
            break

    totals['pending_left'] = OutboundQueueRepository.count_pending()
    try:
        from apps.communication.application.inbound_processor import InboundProcessor

        totals['status_replayed'] = InboundProcessor().replay_recent_status_webhooks()
    except Exception:
        logger.exception('Teslim durumu yeniden uygulanamadı')
        totals['status_replayed'] = 0
    return totals
