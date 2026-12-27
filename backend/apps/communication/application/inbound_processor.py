"""
Gelen webhook mesajlarını işleme.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone as dt_timezone
from typing import Any

from django.utils import timezone

logger = logging.getLogger(__name__)

from apps.communication.application.coach_scope import assign_coach_to_conversation
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.application.conversation_display import (
    sync_conversation_display_name,
)
from apps.communication.domain.enums import (
    Channel,
    MessageDirection,
    MessageStatus,
    MessageType,
    WebhookProcessingStatus,
)
from apps.communication.infrastructure.repository import (
    ChannelConfigRepository,
    CommunicationLogRepository,
    ConversationRepository,
    MessageRepository,
    MessageStatusEventRepository,
    RawWebhookEventRepository,
)


class InboundProcessor:
    """Meta webhook payload parse ve idempotent işleme."""

    def verify_challenge(self, mode: str, token: str, challenge: str, expected_token: str) -> str | None:
        import hmac

        if mode == 'subscribe' and token and expected_token and hmac.compare_digest(token, expected_token):
            return challenge
        return None

    def verify_signature(self, payload: bytes, signature_header: str, app_secret: str) -> bool:
        if not app_secret:
            return False
        import hashlib
        import hmac

        if not signature_header or not signature_header.startswith('sha256='):
            return False
        expected = signature_header.split('=', 1)[1]
        digest = hmac.new(
            app_secret.encode('utf-8'),
            payload,
            hashlib.sha256,
        ).hexdigest()
        return hmac.compare_digest(digest, expected)

    def process_webhook(
        self,
        payload: dict[str, Any],
        *,
        signature_valid: bool,
        raw_body: str = '',
    ) -> dict[str, Any]:
        entries = payload.get('entry', [])
        processed = 0
        errors: list[str] = []
        kurum_id_for_log = None

        for entry in entries:
            for change in entry.get('changes', []):
                value = change.get('value', {})
                field = change.get('field') or ''
                phone_number_id = value.get('metadata', {}).get('phone_number_id', '')
                config = ChannelConfigRepository.get_by_phone_number_id(phone_number_id)
                kurum_id = config.kurum_id if config else None
                if kurum_id:
                    kurum_id_for_log = kurum_id
                event = RawWebhookEventRepository.create(
                    kurum_id=kurum_id,
                    phone_number_id=phone_number_id,
                    event_type=field or 'unknown',
                    payload=value,
                    signature_valid=signature_valid,
                )

                if not signature_valid:
                    RawWebhookEventRepository.mark_processed(
                        event,
                        WebhookProcessingStatus.FAILED,
                        error='Invalid signature',
                    )
                    errors.append('Invalid signature')
                    continue

                # Bilinmeyen hat: mesajlar sessizce düşmesin; SKIPPED + hata logu (W-03)
                if not kurum_id and field != 'message_template_status_update' and value.get('messages'):
                    logger.error(
                        'webhook: bilinmeyen phone_number_id=%s — %d mesaj işlenmedi',
                        phone_number_id, len(value.get('messages') or []),
                    )
                    RawWebhookEventRepository.mark_processed(
                        event,
                        WebhookProcessingStatus.SKIPPED,
                        error=f'Bilinmeyen phone_number_id: {phone_number_id}',
                    )
                    errors.append(f'unknown phone_number_id {phone_number_id}')
                    continue

                try:
                    if field == 'message_template_status_update':
                        self._process_template_status_update(
                            value,
                            phone_number_id=phone_number_id,
                            waba_id=str(entry.get('id') or ''),
                        )
                    else:
                        self._process_value(kurum_id, value, channel_config=config)
                    RawWebhookEventRepository.mark_processed(event, WebhookProcessingStatus.PROCESSED)
                    processed += 1
                except Exception as exc:
                    RawWebhookEventRepository.mark_processed(
                        event,
                        WebhookProcessingStatus.FAILED,
                        error=str(exc),
                    )
                    errors.append(str(exc))

        http_log_status = 200 if not errors else (403 if not signature_valid else 500)
        CommunicationLogRepository.create_inbound(
            kurum_id=kurum_id_for_log,
            endpoint='/webhook/',
            http_status=http_log_status,
            request_body=self._masked_body(raw_body or json.dumps(payload)),
            response_body=json.dumps({'processed': processed}),
            error='; '.join(errors) if errors else '',
        )

        return {'processed': processed, 'errors': errors}

    @staticmethod
    def _masked_body(raw: str, limit: int = 10000) -> str:
        """Log gövdesinde telefon numaralarını maskele (S-05 / KVKK)."""
        import re

        from apps.communication.application.debug_trace import mask_phone

        text = (raw or '')[:limit]
        return re.sub(
            r'"(from|wa_id|recipient_id)"\s*:\s*"(\d{8,15})"',
            lambda m: f'"{m.group(1)}": "{mask_phone(m.group(2))}"',
            text,
        )

    def _process_template_status_update(
        self,
        value: dict[str, Any],
        *,
        phone_number_id: str = '',
        waba_id: str = '',
    ) -> None:
        from apps.communication.application.meta_template_service import MetaTemplateService

        MetaTemplateService.apply_webhook_status(
            phone_number_id=phone_number_id,
            waba_id=waba_id,
            event=value or {},
        )

    def _process_value(
        self,
        kurum_id: int | None,
        value: dict[str, Any],
        *,
        channel_config=None,
    ) -> None:
        for status in value.get('statuses', []):
            self._process_status(status, kurum_id=kurum_id, channel_config=channel_config)

        for msg in value.get('messages', []):
            if kurum_id:
                self._process_inbound_message(
                    kurum_id, msg, value, channel_config=channel_config,
                )

    @staticmethod
    def _status_belongs_to_account(message, kurum_id, channel_config) -> bool:
        """Durum olayı, mesajın gönderildiği hatta/WABA'ya ait mi? (H-02)

        Meta mesaj kimliği global benzersizdir; yine de kurum A hattının
        webhook'u kurum B'nin mesajını güncelleyemesin. Hat bilinmiyorsa
        (eski kayıt, config yok) kurum eşleşmesi yeterli sayılır.
        """
        if kurum_id and message.conversation_id:
            conv_kurum = getattr(message.conversation, 'kurum_id', None)
            if conv_kurum and int(conv_kurum) != int(kurum_id):
                return False
        if channel_config is None:
            return True
        msg_cfg_id = getattr(message.conversation, 'channel_config_id', None)
        if not msg_cfg_id or msg_cfg_id == channel_config.id:
            return True
        try:
            from apps.communication.application.account_resolver import AccountResolver

            shared = AccountResolver.shared_waba_account_ids(kurum_id, channel_config.id) or []
            return msg_cfg_id in set(shared)
        except Exception:
            return False

    def _process_status(
        self,
        status: dict[str, Any],
        *,
        kurum_id: int | None = None,
        channel_config=None,
    ) -> None:
        provider_message_id = status.get('id', '')
        if not provider_message_id:
            return

        message = MessageRepository.get_by_provider_id(provider_message_id)
        if not message:
            return
        if not self._status_belongs_to_account(message, kurum_id, channel_config):
            logger.warning(
                'webhook status: hat/kurum uyuşmazlığı message=%s kurum=%s config=%s — atlandı',
                message.id, kurum_id, getattr(channel_config, 'id', None),
            )
            return

        meta_status = status.get('status', '')
        timestamp = status.get('timestamp')
        occurred_at = self._parse_timestamp(timestamp)
        provider_event_id = f"{provider_message_id}:{meta_status}:{timestamp}"

        event, applied = MessageStatusEventRepository.apply_status_update(
            message,
            meta_status=meta_status,
            provider_event_id=provider_event_id,
            occurred_at=occurred_at,
            raw_payload=status,
        )
        if event is None:
            return

        if message.campaign_id and applied:
            from apps.communication.application.campaign_service import CampaignStatsService
            from apps.communication.application.template_service import TemplateService
            from apps.communication.domain.enums import MessageStatus

            CampaignStatsService.schedule_refresh(message.campaign_id)
            # Meta durumu ('read') ile enum ('READ') farklı; eşlenmiş değeri kullan (M-03)
            mapped = MessageStatusEventRepository.STATUS_MAP.get(meta_status)
            if mapped in (MessageStatus.READ, MessageStatus.FAILED, MessageStatus.SENT):
                message.refresh_from_db()
                TemplateService.update_stats_on_message_status(message, mapped)

    def replay_recent_status_webhooks(self, *, minutes: int = 20) -> int:
        """Gönderim sırasında kaçan teslim webhook'larını yeniden uygular.

        Meta, kimlik kayda geçmeden 'iletildi/okundu' gönderebiliyor. O olay
        işlendi sayılıp yutuluyor; mesaj ekranda 'gönderildi' kalıyor.
        """
        from datetime import timedelta

        from apps.communication.domain.models import RawWebhookEvent

        since = timezone.now() - timedelta(minutes=minutes)
        applied = 0
        events = RawWebhookEvent.objects.filter(created_at__gte=since).order_by('created_at')
        for event in events.iterator():
            statuses = (event.payload or {}).get('statuses') or []
            if not statuses:
                continue
            config = ChannelConfigRepository.get_by_phone_number_id(event.phone_number_id)
            for status in statuses:
                message = MessageRepository.get_by_provider_id(status.get('id', ''))
                before = message.status if message else None
                self._process_status(
                    status, kurum_id=event.kurum_id, channel_config=config,
                )
                if message is not None:
                    message.refresh_from_db()
                    if message.status != before:
                        applied += 1
        return applied

    def _process_inbound_message(
        self,
        kurum_id: int,
        msg: dict[str, Any],
        value: dict[str, Any],
        *,
        channel_config=None,
    ) -> None:
        provider_message_id = msg.get('id', '')
        if not provider_message_id:
            return

        if MessageRepository.get_by_provider_id(provider_message_id):
            return

        phone = msg.get('from', '')
        if not phone:
            return

        resolved = ContactResolver.resolve_contact(kurum_id, phone)
        e164 = resolved.e164

        # Cevap, kişiyle en son konuşan departmanın sohbetine düşer; muhasebenin
        # gönderdiği mesaja gelen yanıt koçluk thread'ine kaymasın.
        department = ConversationRepository.inbound_department(
            kurum_id,
            Channel.WHATSAPP,
            e164,
            ogrenci_id=resolved.ogrenci_id,
            veli_id=resolved.veli_id,
            channel_config=channel_config,
        )

        conversation, created = ConversationRepository.get_or_create_for_contact(
            kurum_id=kurum_id,
            channel=Channel.WHATSAPP,
            contact_phone=e164,
            contact_type=resolved.contact_type,
            contact_identity=resolved.identity,
            ogrenci_id=resolved.ogrenci_id,
            veli_id=resolved.veli_id,
            channel_config=channel_config,
            department=department,
        )

        if not created:
            updated = False
            if resolved.ogrenci_id and not conversation.ogrenci_id:
                conversation.ogrenci_id = resolved.ogrenci_id
                updated = True
            if resolved.veli_id and not conversation.veli_id:
                conversation.veli_id = resolved.veli_id
                updated = True
            if resolved.contact_type != conversation.contact_type and resolved.contact_type != 'RAW_PHONE':
                conversation.contact_type = resolved.contact_type
                updated = True
            if channel_config and not conversation.channel_config_id:
                conversation.channel_config = channel_config
                updated = True
            if updated:
                conversation.save()

        wa_profile_name = self._extract_wa_profile_name(value, phone)
        sync_conversation_display_name(conversation, wa_profile_name=wa_profile_name, save=True)

        if created or not conversation.assigned_coach_id:
            assign_coach_to_conversation(conversation)

        message_type, body, media_meta = self._extract_message_content(msg)
        if msg.get('type') == 'reaction':
            reaction = msg.get('reaction', {})
            from apps.communication.application.message_reaction_service import MessageReactionService

            MessageReactionService.apply_inbound_reaction(
                reaction.get('message_id', ''),
                reaction.get('emoji', ''),
                kurum_id=kurum_id,
                channel_config_id=conversation.channel_config_id,
            )
            return

        reply_to = None
        quoted_id = (msg.get('context') or {}).get('id')
        if quoted_id:
            reply_to = MessageRepository.get_by_provider_id(quoted_id)

        # Meta zaman damgası mesajın gerçek zamanıdır; geciken/tekrar teslim
        # edilen webhook sırayı bozmaz (M-09). Kısmi unique kısıt eşzamanlı
        # tekrarı yakalar; IntegrityError = duplicate, sessizce çıkılır (B-01).
        from django.db import IntegrityError, transaction

        occurred_at = self._parse_timestamp(msg.get('timestamp'))
        try:
            with transaction.atomic():
                message = MessageRepository.create(
                    conversation=conversation,
                    direction=MessageDirection.INBOUND,
                    message_type=message_type,
                    body=body,
                    status=MessageStatus.DELIVERED,
                    provider_message_id=provider_message_id,
                    reply_to=reply_to,
                    created_at=occurred_at,
                )
        except IntegrityError:
            logger.info('inbound duplicate provider_message_id=%s atlandı', provider_message_id)
            return

        if media_meta.get('media_id'):
            self._save_inbound_media(
                kurum_id, message, media_meta, channel_config=channel_config,
            )

        ConversationRepository.update_on_message(
            conversation,
            preview=body or f'[{message_type}]',
            direction=MessageDirection.INBOUND,
            channel_config=channel_config,
            department=department,
            occurred_at=occurred_at,
        )

        try:
            from apps.communication.application.whatsapp_notifications import (
                notify_inbound_whatsapp,
            )
            conversation.refresh_from_db()
            notify_inbound_whatsapp(
                conversation,
                preview=body or f'[{message_type}]',
            )
        except Exception:
            logger.exception('whatsapp inbound notification failed')

        self._bump_campaign_reply_count(conversation)
        self._handle_opt_out_keyword(conversation, message_type, body)

    def _handle_opt_out_keyword(self, conversation, message_type, body: str) -> None:
        """Açık STOP/İPTAL mesajlarında ilgili velinin duyuru iznini kapat ve olay kaydet."""
        if message_type != MessageType.TEXT:
            return
        token = (body or '').strip().casefold().strip('!.?,;:')
        if token not in {'stop', 'iptal', 'i̇ptal', 'durdur', 'cikis', 'çıkış', 'unsubscribe'}:
            return
        try:
            from apps.communication.application.contact_resolver import ContactResolver
            from apps.communication.domain.models import ConversationEvent
            from apps.ogrenci.domain.models import OgrenciVeli

            updated_veli = False
            if conversation.veli_id:
                veli = OgrenciVeli.objects.filter(
                    id=conversation.veli_id,
                    ogrenci__kurum_id=conversation.kurum_id,
                ).first()
                if veli is not None:
                    cats = [
                        c for c in ContactResolver.effective_veli_sms_categories(veli)
                        if c != 'duyuru'
                    ]
                    veli.sms_bildirimleri = cats
                    veli.sms_tercih_kayitli = True
                    veli.save(update_fields=['sms_bildirimleri', 'sms_tercih_kayitli'])
                    updated_veli = True
            ConversationEvent.objects.create(
                conversation=conversation,
                event_type='OPT_OUT_REQUESTED',
                meta={'keyword': token, 'duyuru_disabled': updated_veli},
            )
            logger.info(
                'inbound opt-out processed conv=%s veli_updated=%s',
                conversation.id, updated_veli,
            )
        except Exception:
            logger.exception('inbound opt-out handling failed conv=%s', conversation.id)

    def _bump_campaign_reply_count(self, conversation) -> None:
        """Kampanya sonrası aynı konuşmadaki inbound yanıtları say."""
        from apps.communication.domain.models import Message

        last_campaign_msg = (
            Message.objects.filter(
                conversation_id=conversation.id,
                direction=MessageDirection.OUTBOUND,
                campaign_id__isnull=False,
            )
            .order_by('-created_at')
            .first()
        )
        if not last_campaign_msg or not last_campaign_msg.campaign_id:
            return
        # Tek sayaç yolu (L-03): F()+1 her inbound'da şişiyordu; recount
        # "kampanya sonrası yanıt veren sohbet sayısı"nı tekil hesaplar.
        from apps.communication.application.campaign_service import CampaignStatsService

        CampaignStatsService.schedule_refresh(last_campaign_msg.campaign_id)

    def _save_inbound_media(
        self,
        kurum_id: int,
        message,
        media_meta: dict[str, Any],
        *,
        channel_config=None,
    ) -> None:
        from django.core.files.base import ContentFile

        from apps.communication.domain.models import MessageAttachment
        from apps.communication.infrastructure.channels.dispatcher import ChannelDispatcher

        media_id = media_meta.get('media_id', '')
        if not media_id:
            return

        client = ChannelDispatcher().get_client(
            Channel.WHATSAPP, channel_config=channel_config,
        )
        downloaded = client.download_media(kurum_id, media_id)
        if not downloaded:
            MessageAttachment.objects.create(
                message=message,
                provider_media_id=media_id,
                original_name=media_meta.get('filename', ''),
                mime_type=media_meta.get('mime_type', ''),
            )
            return

        import os
        import re

        SAFE_INBOUND_EXTS = {
            '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif',
            '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.csv',
            '.mp3', '.ogg', '.opus', '.aac', '.m4a', '.amr', '.wav', '.mp4', '.3gp',
        }
        content, mime_type = downloaded
        raw_name = os.path.basename(str(media_meta.get('filename') or '')).strip()
        raw_name = re.sub(r'[^A-Za-z0-9._-]+', '_', raw_name)[:100]
        stem, ext = os.path.splitext(raw_name)
        ext_lower = ext.lower()
        if ext_lower not in SAFE_INBOUND_EXTS:
            mime_lower = (mime_type or media_meta.get('mime_type', '')).split(';')[0].strip().lower()
            mime_ext = {
                'application/pdf': '.pdf',
                'image/jpeg': '.jpg',
                'image/png': '.png',
                'image/webp': '.webp',
                'audio/ogg': '.ogg',
                'audio/mpeg': '.mp3',
                'audio/aac': '.aac',
                'audio/amr': '.amr',
                'video/mp4': '.mp4',
            }.get(mime_lower, '.bin')
            filename = f'{stem or media_id}{mime_ext}'
        else:
            filename = f'{stem or media_id}{ext_lower}'

        from apps.communication.application.dedup_storage import save_deduped_bytes

        storage_key, size = save_deduped_bytes('communication/attachments', content, filename)
        MessageAttachment.objects.create(
            message=message,
            provider_media_id=media_id,
            file=storage_key,
            original_name=filename,
            mime_type=mime_type or media_meta.get('mime_type', ''),
            file_size=size,
        )

    @staticmethod
    def _extract_wa_profile_name(value: dict[str, Any], phone: str) -> str:
        """Meta webhook value.contacts[].profile.name eşleşen wa_id için."""
        if not phone:
            return ''
        digits = ''.join(ch for ch in phone if ch.isdigit())
        for contact in value.get('contacts', []) or []:
            wa_id = ''.join(ch for ch in str(contact.get('wa_id', '')) if ch.isdigit())
            if wa_id and (wa_id == digits or wa_id.lstrip('0') == digits.lstrip('0')):
                name = (contact.get('profile', {}) or {}).get('name', '')
                if name:
                    return str(name).strip()
        return ''

    def _extract_message_content(self, msg: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
        msg_type = msg.get('type', 'text')
        media_meta: dict[str, Any] = {}
        if msg_type == 'reaction':
            return MessageType.TEXT, '', media_meta
        if msg_type == 'text':
            return MessageType.TEXT, msg.get('text', {}).get('body', ''), media_meta
        if msg_type == 'image':
            image = msg.get('image', {})
            caption = image.get('caption', '')
            media_meta = {
                'media_id': image.get('id', ''),
                'mime_type': image.get('mime_type', 'image/jpeg'),
                'filename': image.get('filename', 'image.jpg'),
            }
            return MessageType.IMAGE, caption or '[Görsel]', media_meta
        if msg_type == 'document':
            doc = msg.get('document', {})
            caption = doc.get('caption', '')
            filename = doc.get('filename', '')
            media_meta = {
                'media_id': doc.get('id', ''),
                'mime_type': doc.get('mime_type', 'application/octet-stream'),
                'filename': filename or 'document',
            }
            return MessageType.DOCUMENT, caption or filename or '[Belge]', media_meta
        if msg_type == 'audio':
            audio = msg.get('audio', {})
            media_meta = {
                'media_id': audio.get('id', ''),
                'mime_type': audio.get('mime_type', 'audio/ogg'),
                'filename': 'audio.ogg',
            }
            return MessageType.AUDIO, '[Ses mesajı]', media_meta
        if msg_type == 'video':
            video = msg.get('video', {})
            caption = video.get('caption', '')
            media_meta = {
                'media_id': video.get('id', ''),
                'mime_type': video.get('mime_type', 'video/mp4'),
                'filename': video.get('filename', 'video.mp4'),
            }
            return MessageType.VIDEO, caption or '[Video]', media_meta
        # Şablon QUICK_REPLY / interactive buton cevabı
        if msg_type == 'button':
            btn = msg.get('button') or {}
            label = (btn.get('text') or btn.get('payload') or '').strip()
            return MessageType.TEXT, label or '[Buton]', media_meta
        if msg_type == 'interactive':
            interactive = msg.get('interactive') or {}
            itype = interactive.get('type') or ''
            if itype == 'button_reply':
                reply = interactive.get('button_reply') or {}
                label = (reply.get('title') or reply.get('id') or '').strip()
                return MessageType.TEXT, label or '[Buton]', media_meta
            if itype == 'list_reply':
                reply = interactive.get('list_reply') or {}
                label = (reply.get('title') or reply.get('description') or '').strip()
                return MessageType.TEXT, label or '[Liste]', media_meta
            if itype == 'nfm_reply':
                reply = interactive.get('nfm_reply') or {}
                label = (reply.get('body') or reply.get('name') or '').strip()
                return MessageType.TEXT, label or '[Form]', media_meta
        return MessageType.TEXT, f'[{msg_type}]', media_meta

    @staticmethod
    def _parse_timestamp(timestamp: str | int | None):
        if timestamp:
            try:
                return datetime.fromtimestamp(int(timestamp), tz=dt_timezone.utc)
            except (TypeError, ValueError):
                pass
        return timezone.now()
