from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.communication.domain.enums import (
    CampaignStatus,
    CommunicationDepartment,
    MessageDirection,
    MessageStatus,
)
from apps.communication.domain.models import (
    Conversation,
    Message,
    MessageStatusEvent,
    OutboundCampaign,
)
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube

User = get_user_model()


class DispatchLedgerApiTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Test Kurum', kod='TLDG1')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', aktif_mi=True)
        self.admin = User.objects.create_superuser(
            username='ledger_admin', email='admin@example.com', password='pw',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)
        self.client.credentials(
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )

        self.campaign = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.admin,
            title='Deneme Bilgilendirme',
            status=CampaignStatus.PARTIAL,
            total_recipients=2,
            sent_count=1,
            delivered_count=1,
            read_count=1,
            failed_count=1,
        )
        self.conv_ok = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            contact_phone='+905551112233',
            contact_name='Veli Ok',
            department=CommunicationDepartment.COACHING,
        )
        self.conv_fail = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            contact_phone='+905551112244',
            contact_name='=SUM(1,1)',
            department=CommunicationDepartment.COACHING,
        )
        now = timezone.now()
        self.msg_ok = Message.objects.create(
            conversation=self.conv_ok,
            campaign=self.campaign,
            direction=MessageDirection.OUTBOUND,
            body='Merhaba',
            status=MessageStatus.READ,
            sent_at=now,
            delivered_at=now,
            read_at=now,
        )
        MessageStatusEvent.objects.create(
            message=self.msg_ok, status=MessageStatus.SENT, occurred_at=now, provider_event_id='e1',
        )
        MessageStatusEvent.objects.create(
            message=self.msg_ok, status=MessageStatus.READ, occurred_at=now, provider_event_id='e2',
        )
        self.msg_fail = Message.objects.create(
            conversation=self.conv_fail,
            campaign=self.campaign,
            direction=MessageDirection.OUTBOUND,
            body='Merhaba',
            status=MessageStatus.FAILED,
            failed_reason='131026 Message undeliverable',
        )

        # Campaign-less automated/manual messages
        self.conv_acc = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            contact_phone='+905551119999',
            contact_name='Muhasebe Kişisi',
            department=CommunicationDepartment.ACCOUNTING,
        )
        Message.objects.create(
            conversation=self.conv_ok,
            direction=MessageDirection.OUTBOUND,
            source_module='odev',
            body='Ödev hatırlatma',
            status=MessageStatus.DELIVERED,
            sent_at=now,
            delivered_at=now,
        )
        Message.objects.create(
            conversation=self.conv_acc,
            direction=MessageDirection.OUTBOUND,
            source_module='odeme',
            body='Taksit hatırlatma',
            status=MessageStatus.FAILED,
            failed_reason='131026 undeliverable',
        )

    def test_campaign_list_returns_server_summary_and_creators(self):
        res = self.client.get(f'/api/communication/campaigns/?kurum_id={self.kurum.id}')
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertIn('summary', body)
        self.assertIn('creators', body)
        self.assertEqual(body['summary']['total_campaigns'], 1)
        self.assertEqual(body['summary']['total_recipients'], 2)
        self.assertEqual(body['summary']['issue_campaigns'], 1)
        self.assertEqual(body['summary']['delivery_rate'], 100.0)
        self.assertEqual(body['creators'][0]['id'], self.admin.id)

    def test_campaign_deliveries_include_status_events(self):
        res = self.client.get(
            f'/api/communication/campaigns/{self.campaign.id}/deliveries/?kurum_id={self.kurum.id}',
        )
        self.assertEqual(res.status_code, 200)
        rows = {r['id']: r for r in res.json()['deliveries']}
        ok_row = rows[str(self.msg_ok.id)]
        self.assertEqual([e['status'] for e in ok_row['status_events']], ['SENT', 'READ'])

    def test_campaign_deliveries_export_csv_and_xlsx_neutralizes_formula(self):
        res_csv = self.client.get(
            f'/api/communication/campaigns/{self.campaign.id}/deliveries/export/'
            f'?kurum_id={self.kurum.id}&file_format=csv',
        )
        self.assertEqual(res_csv.status_code, 200)
        self.assertIn('text/csv', res_csv['Content-Type'])
        raw = b''.join(res_csv.streaming_content) if getattr(res_csv, 'streaming', False) else res_csv.content
        text = raw.decode('utf-8-sig')
        self.assertIn("'=SUM(1,1)", text)
        self.assertNotIn(',=SUM(1,1)', text)

        res_xlsx = self.client.get(
            f'/api/communication/campaigns/{self.campaign.id}/deliveries/export/'
            f'?kurum_id={self.kurum.id}&file_format=xlsx',
        )
        self.assertEqual(res_xlsx.status_code, 200)
        self.assertIn(
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            res_xlsx['Content-Type'],
        )
        self.assertGreater(len(res_xlsx.content), 200)

    def test_outbound_messages_filters_and_summary(self):
        res = self.client.get(f'/api/communication/outbound-messages/?kurum_id={self.kurum.id}')
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['total'], 2)
        self.assertEqual(body['summary']['failed'], 1)
        self.assertEqual({m['key'] for m in body['source_modules']}, {'odev', 'odeme'})

        res_mod = self.client.get(
            f'/api/communication/outbound-messages/?kurum_id={self.kurum.id}&source_module=odev',
        )
        self.assertEqual(res_mod.status_code, 200)
        self.assertEqual(res_mod.json()['total'], 1)
        self.assertEqual(res_mod.json()['messages'][0]['source_module'], 'odev')
