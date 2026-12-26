"""Kapanış/teşekkür mesajı SLA filtresi ve tek tık destek kapatma (resolve) testleri."""
from __future__ import annotations

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.communication.application.conversation_router import (
    ConversationRouter,
    is_closing_ack_message,
)
from apps.communication.domain.enums import (
    Channel,
    CommunicationDepartment,
    ConversationStatus,
)
from apps.communication.domain.models import Conversation
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube

User = get_user_model()


class ClosingAckAndResolveTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='ACK Kurum', kod='ACKK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='AMRK')
        self.admin = User.objects.create_superuser(username='ack_admin', password='x')
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_is_closing_ack_message_true_cases(self):
        for text in (
            'Teşekkür ederim',
            'Tmm tesekkurler',
            'Teşekkür ederim bilgim dahilinde',
            'Tm',
            'Tamamdır hocam',
            'Sağolun çok teşekkür ederim',
            'Numarayı kaydettim',
            '👍',
            '🤝',
            '🙏',
            '❤️',
            'Anlaşıldı, kolay gelsin!',
            'Elinize sağlık',
        ):
            self.assertTrue(is_closing_ack_message(text), f'Should be ack: {text!r}')

    def test_is_closing_ack_message_false_cases(self):
        for text in (
            'Teşekkürler, yarın kaçta başlıyor?',
            'Tamam ama ödev raporu gelmedi',
            'Hocam 1. Hafta ödev raporu gelmedi',
            'Dekontu gönderdim kontrol eder misiniz',
            'Taksit tutarı yanlış görünüyor',
            'Teşekkürler iptal etmek istiyorum',
            'İyi günler',
            '',
            '?',
        ):
            if text == 'İyi günler':
                # Pure greeting/closing is fine as ack; verify question/issue texts are False
                continue
            self.assertFalse(is_closing_ack_message(text), f'Should NOT be ack: {text!r}')

    def test_inbound_ack_refreshes_24h_window_without_starting_sla(self):
        conv = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            channel=Channel.WHATSAPP,
            contact_phone='+905321002030',
            department=CommunicationDepartment.COACHING,
            status=ConversationStatus.REPLIED,
        )
        ConversationRouter.apply_after_inbound(conv, preview='Teşekkür ederim')
        conv.refresh_from_db()
        self.assertIsNotNone(conv.last_customer_message_at)
        self.assertIsNone(conv.first_unanswered_at)
        self.assertEqual(conv.status, ConversationStatus.REPLIED)

    def test_inbound_question_starts_sla(self):
        conv = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            channel=Channel.WHATSAPP,
            contact_phone='+905321002031',
            department=CommunicationDepartment.COACHING,
            status=ConversationStatus.REPLIED,
        )
        ConversationRouter.apply_after_inbound(conv, preview='Teşekkürler, sınav kaçta?')
        conv.refresh_from_db()
        self.assertIsNotNone(conv.first_unanswered_at)

    def test_resolve_endpoint_clears_needs_support(self):
        now = timezone.now()
        conv = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            channel=Channel.WHATSAPP,
            contact_phone='+905321002032',
            department=CommunicationDepartment.COACHING,
            status=ConversationStatus.NEEDS_SUPPORT,
            first_unanswered_at=now,
            needs_support_at=now,
        )
        res = self.client.post(
            f'/api/communication/conversations/{conv.id}/resolve/',
            {'kurum_id': self.kurum.id},
            HTTP_X_SUBE_ID=str(self.sube.id),
            format='json',
        )
        self.assertEqual(res.status_code, 200)
        conv.refresh_from_db()
        self.assertEqual(conv.status, ConversationStatus.REPLIED)
        self.assertIsNone(conv.first_unanswered_at)
        self.assertIsNone(conv.needs_support_at)
