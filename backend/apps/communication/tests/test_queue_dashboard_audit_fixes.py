"""Regression tests for Kuyruk & Özet & SLA MOD 2 audit fixes."""
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.communication.application.dashboard_service import (
    SOURCE_LABELS,
    build_communication_dashboard,
)
from apps.communication.application.queue_monitor_service import (
    archive_old_failures,
    cancel_queue_item,
    list_outbound_queue,
    retry_queue_item,
)
from apps.communication.application.sla_service import check_and_mark_needs_support
from apps.communication.domain.enums import (
    CampaignStatus,
    Channel,
    CommunicationDepartment,
    ConversationStatus,
    MessageDirection,
    MessageStatus,
    RecipientType,
    WhatsAppAccountScope,
)
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    Conversation,
    Message,
    OutboundCampaign,
    OutboundQueueItem,
)
from apps.communication.infrastructure.repository import OutboundQueueRepository
from apps.kurum.domain.models import Kurum
from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sube.domain.models import Sube

User = get_user_model()


def _grant(user, role_code, *codes):
    role, _ = Role.objects.get_or_create(
        code=role_code,
        defaults={'name': role_code, 'level': 50, 'is_system_role': False},
    )
    for code in codes:
        perm, _ = Permission.objects.get_or_create(
            code=code,
            defaults={'name': code, 'module': 'communication', 'permission_type': 'read'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(user=user, defaults={'role': role})


class QueueAndDashboardAuditFixesTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='AUDK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='AUD-A')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='AUD-B')

        self.acc_a = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Koçluk Hat A',
            phone_number_id='1001',
            display_phone='+905401112233',
            department=CommunicationDepartment.COACHING,
            scope_type=WhatsAppAccountScope.SELECTED_SUBES,
            is_active=True,
        )
        self.acc_a.allowed_subes.add(self.sube_a)

        self.acc_b = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Muhasebe Hat B',
            phone_number_id='1002',
            display_phone='+905404445566',
            department=CommunicationDepartment.ACCOUNTING,
            scope_type=WhatsAppAccountScope.SELECTED_SUBES,
            is_active=True,
        )
        self.acc_b.allowed_subes.add(self.sube_b)

        self.conv_coach = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            channel=Channel.WHATSAPP,
            contact_phone='+905551110001',
            contact_type=RecipientType.VELI,
            contact_name='Koçluk Veli',
            department=CommunicationDepartment.COACHING,
            channel_config=self.acc_a,
            status=ConversationStatus.WAITING,
            first_unanswered_at=timezone.now() - timedelta(minutes=45),
            unread_count_coach=0,
        )
        self.conv_acct = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_b,
            channel=Channel.WHATSAPP,
            contact_phone='+905551110002',
            contact_type=RecipientType.VELI,
            contact_name='Muhasebe Veli',
            department=CommunicationDepartment.ACCOUNTING,
            channel_config=self.acc_b,
            status=ConversationStatus.WAITING,
        )

    def _make_item(
        self,
        conv,
        *,
        status=MessageStatus.FAILED,
        age_days=0,
        attempts=5,
        max_attempts=5,
        locked=False,
        started=False,
        error='Message undeliverable',
        campaign=None,
    ):
        msg = Message.objects.create(
            conversation=conv,
            direction=MessageDirection.OUTBOUND,
            body='Test mesajı',
            status=status,
            source_module='yoklama_bildirim',
            failed_reason=error if status == MessageStatus.FAILED else '',
            campaign=campaign,
        )
        item = OutboundQueueItem.objects.create(
            kurum=self.kurum,
            message=msg,
            campaign=campaign,
            next_attempt_at=timezone.now(),
            attempt_count=attempts,
            max_attempts=max_attempts,
            last_error=error if status == MessageStatus.FAILED else '',
            locked_at=timezone.now() if locked else None,
            provider_call_started_at=timezone.now() if started else None,
        )
        if age_days:
            past = timezone.now() - timedelta(days=age_days)
            OutboundQueueItem.objects.filter(pk=item.pk).update(created_at=past, updated_at=past)
            item.refresh_from_db()
        return item

    def test_p0_1_accounting_isolation_and_scoped_counts(self):
        coach_user = User.objects.create_user(username='aud_coach', password='x')
        _grant(coach_user, 'comm_aud_coach', 'communication.read', 'communication.reply')
        self._make_item(self.conv_coach, status=MessageStatus.FAILED, error='Coach error')
        self._make_item(self.conv_acct, status=MessageStatus.FAILED, error='Secret debt error')

        # Non-accounting user must never see ACCOUNTING queue item or its counts/error group
        data = list_outbound_queue(self.kurum.id, None, scope='live', user=coach_user)
        self.assertEqual(data['status_counts']['failed_live'], 0)
        labels = [g['label'] for g in data['error_groups']]
        self.assertFalse(any('Secret debt' in lbl for lbl in labels))

    def test_p0_2_cross_branch_or_leak_prevented(self):
        camp_a = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            title='Şube A Kampanya',
            status=CampaignStatus.PROCESSING,
            channel_config=self.acc_a,
        )
        # Conversation belongs explicitly to sube_b, even though campaign is sube_a
        leaked = self._make_item(self.conv_acct, status=MessageStatus.PENDING, attempts=0, error='', campaign=camp_a)
        data = list_outbound_queue(self.kurum.id, self.sube_a.id, scope='live')
        ids = {row['id'] for row in data['items']}
        self.assertNotIn(str(leaked.id), ids)

    def test_p0_3_cancel_inflight_and_cancelled_not_overwritten(self):
        inflight = self._make_item(
            self.conv_coach,
            status=MessageStatus.SENDING,
            attempts=1,
            started=True,
            error='',
        )
        with self.assertRaises(ValueError):
            cancel_queue_item(self.kurum.id, inflight.id, self.sube_a.id)

        pending = self._make_item(self.conv_coach, status=MessageStatus.PENDING, attempts=0, error='')
        pending.message.status = MessageStatus.CANCELLED
        pending.message.save(update_fields=['status'])

        OutboundQueueRepository.mark_sent(pending, provider_message_id='wamid.CANCELLED1')
        pending.message.refresh_from_db()
        self.assertEqual(pending.message.status, MessageStatus.CANCELLED)
        self.assertEqual(pending.message.provider_message_id, 'wamid.CANCELLED1')
        self.assertFalse(OutboundQueueItem.objects.filter(pk=pending.pk).exists())

        pending2 = self._make_item(self.conv_coach, status=MessageStatus.PENDING, attempts=0, error='')
        pending2.message.status = MessageStatus.CANCELLED
        pending2.message.save(update_fields=['status'])
        OutboundQueueRepository.defer_item(pending2, 'rate limit')
        pending2.message.refresh_from_db()
        self.assertEqual(pending2.message.status, MessageStatus.CANCELLED)
        self.assertFalse(OutboundQueueItem.objects.filter(pk=pending2.pk).exists())

        pending3 = self._make_item(self.conv_coach, status=MessageStatus.PENDING, attempts=0, error='')
        pending3.message.status = MessageStatus.CANCELLED
        pending3.message.save(update_fields=['status'])
        OutboundQueueRepository.mark_failed(pending3, 'boom', permanent=True)
        pending3.message.refresh_from_db()
        self.assertEqual(pending3.message.status, MessageStatus.CANCELLED)
        self.assertFalse(OutboundQueueItem.objects.filter(pk=pending3.pk).exists())

    def test_p0_3_retry_blocked_on_cancelled_campaign_or_locked(self):
        camp_cancelled = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            title='İptal Kampanya',
            status=CampaignStatus.CANCELLED,
            channel_config=self.acc_a,
        )
        cancelled_item = self._make_item(
            self.conv_coach,
            status=MessageStatus.FAILED,
            campaign=camp_cancelled,
        )
        with self.assertRaises(ValueError):
            retry_queue_item(self.kurum.id, cancelled_item.id, self.sube_a.id)

        locked_item = self._make_item(
            self.conv_coach,
            status=MessageStatus.FAILED,
            locked=True,
        )
        with self.assertRaises(ValueError):
            retry_queue_item(self.kurum.id, locked_item.id, self.sube_a.id)

    def test_p0_5_error_groups_scoped_to_active_tab(self):
        self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=2, error='Live timeout error')
        self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=30, error='Archive expired error')

        live = list_outbound_queue(self.kurum.id, self.sube_a.id, scope='live')
        live_labels = ' '.join(g['label'] for g in live['error_groups'])
        self.assertIn('Live timeout', live_labels)
        self.assertNotIn('Archive expired', live_labels)

        arch = list_outbound_queue(self.kurum.id, self.sube_a.id, scope='archive')
        arch_labels = ' '.join(g['label'] for g in arch['error_groups'])
        self.assertIn('Archive expired', arch_labels)
        self.assertNotIn('Live timeout', arch_labels)

    def test_p1_4_invalid_uuids_and_non_dict_archive_body(self):
        # Service returns empty queryset safely on invalid UUIDs
        res = list_outbound_queue(
            self.kurum.id,
            self.sube_a.id,
            campaign_id='not-a-uuid',
            account_id='also-invalid',
        )
        self.assertEqual(res['total'], 0)

        admin = User.objects.create_user(username='aud_admin', password='x', is_superuser=True)
        client = APIClient()
        client.force_authenticate(user=admin)
        resp = client.post(
            '/api/communication/queue/archive/',
            data='[]',
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertEqual(resp.status_code, 200)

    def test_p1_4_message_retry_permission_error_returns_403(self):
        other_user = User.objects.create_user(username='aud_other', password='x')
        _grant(other_user, 'comm_aud_other', 'communication.read', 'communication.reply')
        msg = Message.objects.create(
            conversation=self.conv_coach,
            direction=MessageDirection.OUTBOUND,
            body='Fail',
            status=MessageStatus.FAILED,
        )
        client = APIClient()
        client.force_authenticate(user=other_user)
        with patch(
            'apps.communication.application.queue_monitor_service.retry_failed_message',
            side_effect=PermissionError('Yetkisiz'),
        ):
            resp = client.post(
                f'/api/communication/conversations/{self.conv_coach.id}/messages/{msg.id}/retry/',
                HTTP_X_KURUM_ID=str(self.kurum.id),
                HTTP_X_SUBE_ID=str(self.sube_a.id),
            )
        self.assertEqual(resp.status_code, 403)

    def test_p1_5_archive_protects_retryable_and_locked(self):
        exhausted = self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=30, attempts=5, max_attempts=5)
        retryable = self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=30, attempts=2, max_attempts=5)
        locked = self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=30, attempts=5, max_attempts=5, locked=True)

        deleted = archive_old_failures(self.kurum.id, self.sube_a.id, days=14)
        self.assertEqual(deleted, 1)
        self.assertFalse(OutboundQueueItem.objects.filter(pk=exhausted.pk).exists())
        self.assertTrue(OutboundQueueItem.objects.filter(pk=retryable.pk).exists())
        self.assertTrue(OutboundQueueItem.objects.filter(pk=locked.pk).exists())

    def test_p1_6_p1_8_p2_10_dashboard_consistency(self):
        # Soft-deleted conversation should be excluded
        deleted_conv = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            channel=Channel.WHATSAPP,
            contact_phone='+905551110099',
            contact_name='Silinmiş',
            status=ConversationStatus.WAITING,
            deleted_at=timezone.now(),
        )
        Message.objects.create(
            conversation=deleted_conv,
            direction=MessageDirection.OUTBOUND,
            body='Gizli',
            status=MessageStatus.SENT,
        )
        # AWAITING_REPLY should not count as waiting
        Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            channel=Channel.WHATSAPP,
            contact_phone='+905551110088',
            contact_name='Cevap Bekliyor',
            status=ConversationStatus.AWAITING_REPLY,
        )
        self._make_item(self.conv_coach, status=MessageStatus.FAILED, age_days=30)

        data = build_communication_dashboard(self.kurum.id, self.sube_a.id)
        self.assertEqual(data['active_conversations'], 2)
        self.assertEqual(data['waiting_conversations'], 1)
        # conv_coach has unread_count_coach=0 but first_unanswered_at set
        self.assertEqual(data['unanswered_messages'], 1)
        self.assertEqual(data['queue']['failed_archive'], 1)
        acc_ids = {row['id'] for row in data['accounts']}
        self.assertIn(str(self.acc_a.id), acc_ids)
        self.assertNotIn(str(self.acc_b.id), acc_ids)
        self.assertIn('yoklama_bildirim', SOURCE_LABELS)
        self.assertIn('campaign', SOURCE_LABELS)
        self.assertIn('manual', SOURCE_LABELS)

    def test_p1_7_sla_marks_breach_atomically(self):
        with patch('apps.communication.application.sla_service.notify_sla_breach'):
            count = check_and_mark_needs_support(limit=10)
        self.assertEqual(count, 1)
        self.conv_coach.refresh_from_db()
        self.assertEqual(self.conv_coach.status, ConversationStatus.NEEDS_SUPPORT)

    def test_p4_source_filter_short_error_label_and_bulk_action(self):
        from apps.communication.application.queue_monitor_service import bulk_queue_action
        from apps.communication.application.worker_heartbeat import (
            read_worker_health,
            record_worker_heartbeat,
        )

        camp = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            title='Kaynak Test',
            status=CampaignStatus.PARTIAL,
            channel_config=self.acc_a,
        )
        i_camp = self._make_item(
            self.conv_coach,
            status=MessageStatus.FAILED,
            campaign=camp,
            error='Şablon bilgisi bulunamadı; PDF ekli mesaj düz metin olarak gönderilmedi.',
        )
        i_locked = self._make_item(
            self.conv_coach,
            status=MessageStatus.FAILED,
            locked=True,
            error='Message undeliverable',
        )
        i_manual = self._make_item(
            self.conv_coach,
            status=MessageStatus.PENDING,
            attempts=0,
            error='',
        )
        Message.objects.filter(pk=i_manual.message_id).update(source_module='manual')

        # source filter + source_options + short_label
        res_camp = list_outbound_queue(self.kurum.id, self.sube_a.id, source='campaign')
        self.assertEqual({r['id'] for r in res_camp['items']}, {str(i_camp.id)})
        self.assertTrue(any(opt['value'] == 'campaign' for opt in res_camp['source_options']))
        self.assertTrue(any(g.get('short_label') == 'Şablon eksik' for g in res_camp['error_groups']))

        res_manual = list_outbound_queue(self.kurum.id, self.sube_a.id, source='manual')
        self.assertEqual({r['id'] for r in res_manual['items']}, {str(i_manual.id)})

        # bulk retry skips locked item honestly
        bulk_res = bulk_queue_action(
            self.kurum.id,
            [str(i_camp.id), str(i_locked.id)],
            'retry',
            self.sube_a.id,
        )
        self.assertEqual(bulk_res['succeeded'], 1)
        self.assertEqual(bulk_res['skipped'], 1)
        i_camp.message.refresh_from_db()
        self.assertEqual(i_camp.message.status, MessageStatus.PENDING)

        # bulk API rejects non-list item_ids
        admin = User.objects.create_user(username='aud_bulk_admin', password='x', is_superuser=True)
        client = APIClient()
        client.force_authenticate(user=admin)
        bad = client.post(
            '/api/communication/queue/bulk-action/',
            data={'action': 'retry', 'item_ids': 'bad'},
            format='json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertEqual(bad.status_code, 400)

        # worker heartbeat recorded and exposed in dashboard
        record_worker_heartbeat('queue', summary={'processed': 3, 'sent': 3, 'failed': 0})
        health = {h['key']: h for h in read_worker_health()}
        self.assertEqual(health['queue']['status'], 'ok')
        self.assertEqual(health['queue']['summary']['sent'], 3)
        dash = build_communication_dashboard(self.kurum.id, self.sube_a.id)
        self.assertIn('worker_health', dash)
        self.assertEqual(len(dash['worker_health']), 2)
