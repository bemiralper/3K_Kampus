"""WhatsApp İletişim 17-rapor denetimi düzeltmeleri için regresyon testleri."""
from __future__ import annotations

import json
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone

from apps.communication.application.account_resolver import AccountResolver
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.application.cost_estimator import estimate_campaign_cost
from apps.communication.application.delivery_error import explain_delivery_failure
from apps.communication.application.inbound_processor import InboundProcessor
from apps.communication.application.integration_hooks import already_sent
from apps.communication.application.phone_change_sync import force_conversation_to_phone
from apps.communication.application.session_window import (
    is_permanent_send_error,
    window_for_recipient,
)
from apps.communication.application.template_component_builder import build_body_parameters
from apps.communication.application.token_crypto import decrypt_access_token
from apps.communication.domain.enums import (
    Channel,
    CommunicationDepartment,
    MessageDirection,
    MessageStatus,
    MessageType,
)
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    Conversation,
    Message,
    MessageAttachment,
)
from apps.communication.infrastructure.repository import MessageStatusEventRepository
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli
from apps.sube.domain.models import Sube

User = get_user_model()


class WhatsAppAuditFixesTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='WAUD')
        self.other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='WOTH')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='MRK')
        self.cfg_a = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Koçluk',
            department=CommunicationDepartment.COACHING,
            waba_id='WABA-1',
            phone_number_id='PN-1',
            access_token_encrypted='tok-waba-1',
            app_secret_encrypted='secret-1',
            is_active=True,
        )
        self.cfg_b = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Muhasebe',
            department=CommunicationDepartment.ACCOUNTING,
            waba_id='WABA-2',
            phone_number_id='PN-2',
            access_token_encrypted='',
            app_secret_encrypted='secret-2',
            is_active=True,
        )

    def test_sibling_access_token_blocks_cross_waba_fallback(self):
        self.assertEqual(AccountResolver.sibling_access_token(self.cfg_b), '')

    def test_verify_signature_fail_closed_when_secret_empty(self):
        self.assertFalse(InboundProcessor().verify_signature(b'{}', 'sha256=abc', ''))

    def test_webhook_rejects_multi_secret_batch(self):
        payload = {
            'entry': [
                {'changes': [{'field': 'messages', 'value': {'metadata': {'phone_number_id': 'PN-1'}}}]},
                {'changes': [{'field': 'messages', 'value': {'metadata': {'phone_number_id': 'PN-2'}}}]},
            ],
        }
        res = self.client.post(
            '/api/communication/webhook/',
            data=json.dumps(payload),
            content_type='application/json',
            HTTP_X_HUB_SIGNATURE_256='sha256=deadbeef',
        )
        self.assertEqual(res.status_code, 403)

    def test_cost_estimator_turkey_rate_card(self):
        self.assertEqual(estimate_campaign_cost(1000, category='MARKETING'), Decimal('10.900000'))
        self.assertEqual(estimate_campaign_cost(1000, category='UTILITY'), Decimal('0.900000'))
        self.assertEqual(estimate_campaign_cost(1000, category='AUTHENTICATION'), Decimal('0.900000'))
        self.assertEqual(estimate_campaign_cost(1000, category='SERVICE'), Decimal('0.900000'))

    def test_permanent_error_codes_and_turkish_explanations(self):
        for code in (100, 130472, 131026, 131042, 131049, 131053, 132000, 132015, 132016):
            self.assertTrue(is_permanent_send_error({'error_code': code}), f'Code {code} should be permanent')
        self.assertIn('ekosistem', explain_delivery_failure('This message was not delivered to maintain healthy ecosystem engagement.').lower())
        self.assertIn('deney', explain_delivery_failure("User's number is part of an experiment").lower())
        self.assertIn('ödeme', explain_delivery_failure('Business eligibility payment issue').lower())

    def test_template_component_builder_sanitizes_params(self):
        params = build_body_parameters('Merhaba {{a}} {{b}} {{c}}', {'a': 'bir\niki\tüç', 'b': 'x     y', 'c': None})
        self.assertEqual(params[0]['text'], 'bir iki üç')
        self.assertEqual(params[1]['text'], 'x    y'.replace('    ', '   '))
        self.assertEqual(params[2]['text'], '-')

    def test_phone_normalization_accepts_00905(self):
        self.assertEqual(ContactResolver.normalize('00905321234567'), '+905321234567')

    @override_settings(COMMUNICATION_TOKEN_ENCRYPTION_KEY='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=')
    def test_corrupt_fernet_token_returns_empty_not_ciphertext(self):
        self.assertEqual(decrypt_access_token('gAAAAABcorruptedtokenvalue12345'), '')

    def test_already_sent_excludes_failed_and_cancelled(self):
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_a, contact_phone='+905321112233',
        )
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            message_type=MessageType.TEXT, body='deneme',
            status=MessageStatus.FAILED, source_module='odeme', source_ref_id='t-1',
        )
        self.assertFalse(already_sent(self.kurum.id, 'odeme', 't-1'))
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            message_type=MessageType.TEXT, body='ok',
            status=MessageStatus.SENT, source_module='odeme', source_ref_id='t-2',
        )
        self.assertTrue(already_sent(self.kurum.id, 'odeme', 't-2'))

    def test_failed_to_delivered_clears_failed_reason(self):
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_a, contact_phone='+905321112244',
        )
        msg = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND,
            message_type=MessageType.TEXT, body='x', status=MessageStatus.FAILED,
            failed_reason='Eski hata', provider_message_id='wamid.test1',
        )
        MessageStatusEventRepository.apply_status_update(
            msg,
            meta_status='delivered',
            provider_event_id='ev-1',
            occurred_at=timezone.now(),
        )
        msg.refresh_from_db()
        self.assertEqual(msg.status, MessageStatus.DELIVERED)
        self.assertEqual(msg.failed_reason, '')

    def test_phone_change_clears_24h_window(self):
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_a, contact_phone='+905321112255',
            last_customer_message_at=timezone.now(),
        )
        force_conversation_to_phone(conv, '05329998877')
        conv.refresh_from_db()
        self.assertEqual(conv.contact_phone, '+905329998877')
        self.assertIsNone(conv.last_customer_message_at)

    def test_window_for_recipient_null_config_isolated_from_other_lines(self):
        Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_b, contact_phone='+905321112266',
            last_customer_message_at=timezone.now() - timedelta(minutes=5),
        )
        win = window_for_recipient(
            self.kurum.id, phone='+905321112266', channel=Channel.WHATSAPP, channel_config_id=None,
        )
        self.assertFalse(win.is_open)

    def test_inbound_stop_keyword_opts_out_veli_duyuru(self):
        ogr = Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad='Test', soyad='Ogr', aktif_mi=True)
        veli = OgrenciVeli.objects.create(
            ogrenci=ogr, ad='Test', soyad='Veli', telefon='05321112277',
            sms_bildirimleri=['duyuru', 'devamsizlik', 'odeme'], sms_tercih_kayitli=True,
        )
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_a, contact_phone='+905321112277', veli=veli, ogrenci=ogr,
        )
        InboundProcessor()._handle_opt_out_keyword(conv, MessageType.TEXT, 'İPTAL')
        veli.refresh_from_db()
        self.assertNotIn('duyuru', veli.sms_bildirimleri)
        self.assertIn('devamsizlik', veli.sms_bildirimleri)

    def test_message_attachment_download_requires_auth(self):
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            channel_config=self.cfg_a, contact_phone='+905321112288',
        )
        att = MessageAttachment.objects.create(
            message=Message.objects.create(
                conversation=conv, direction=MessageDirection.OUTBOUND,
                message_type=MessageType.DOCUMENT, body='PDF',
            ),
            original_name='test.pdf', mime_type='application/pdf',
        )
        res = self.client.get(f'/api/communication/attachments/message/{att.id}/download/')
        self.assertIn(res.status_code, (401, 403))

    def test_meta_templates_legacy_view_blocks_cross_tenant(self):
        user = User.objects.create_superuser(username='wa_audit_admin', password='x')
        self.client.force_login(user)
        with patch('apps.communication.interfaces.views.meta_templates.resolve_kurum_and_sube') as mock_ctx:
            from rest_framework.response import Response
            mock_ctx.return_value = (None, None, Response({'error': 'Forbidden'}, status=403))
            res = self.client.get(f'/api/communication/config/whatsapp/templates/?kurum_id={self.other_kurum.id}')
            self.assertEqual(res.status_code, 403)
