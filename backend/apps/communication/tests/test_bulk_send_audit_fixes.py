"""Regresyon testleri — Toplu Gönderim MOD 2 denetim düzeltmeleri (P0/P1/P2)."""
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.communication.application.audience_query import AudienceQueryService
from apps.communication.application.campaign_service import (
    CampaignService,
    CampaignStatsService,
    _sanitize_user_send_options,
)
from apps.communication.application.meta_template_service import MetaTemplateService
from apps.communication.application.outbound_processor import _resolve_channel_config
from apps.communication.domain.enums import (
    CampaignStatus,
    Channel,
    MessageDirection,
    MessageStatus,
    MetaTemplateStatus,
)
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    Conversation,
    Message,
    OutboundCampaign,
    OutboundQueueItem,
    WhatsAppMetaTemplate,
)
from apps.communication.infrastructure.repository import (
    OutboundCampaignRepository,
    OutboundQueueRepository,
)
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel, PersonelGorevlendirme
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
            defaults={'name': code, 'module': code.split('.')[0], 'permission_type': 'write'},
        )
        RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(user=user, defaults={'role': role})


class BulkSendAuditFixesTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Audit Kurum', kod='AUD')
        self.other_kurum = Kurum.objects.create(ad='Diğer Kurum', kod='OTH')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='AUD-M')
        self.yil = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)

        self.owner = User.objects.create_user(username='aud-owner', password='x')
        self.peer = User.objects.create_user(username='aud-peer', password='x')
        _grant(self.owner, 'aud_bulk_role', 'communication.bulk', 'communication.read')
        _grant(self.peer, 'aud_bulk_role', 'communication.bulk', 'communication.read')
        Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Owner', soyad='Test', user=self.owner)
        Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Peer', soyad='Test', user=self.peer)

        self.waba_a = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Hat A',
            department='COACHING',
            phone_number_id='111000111',
            waba_id='WABA-A',
            is_active=True,
        )
        self.waba_b = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Hat B',
            department='ACCOUNTING',
            phone_number_id='222000222',
            waba_id='WABA-B',
            is_active=True,
        )
        self.other_kurum_cfg = CommunicationChannelConfig.objects.create(
            kurum=self.other_kurum,
            channel=Channel.WHATSAPP,
            name='Diğer Kurum Hattı',
            department='COACHING',
            phone_number_id='333000333',
            waba_id='WABA-OTHER',
            is_active=True,
        )
        self.hdr = {'HTTP_X_KURUM_ID': str(self.kurum.id), 'HTTP_X_SUBE_ID': str(self.sube.id)}

    def test_sanitize_user_send_options_strips_internal_keys(self):
        cleaned = _sanitize_user_send_options({
            'template_context': {'mesaj': 'Merhaba'},
            'quiet_hours_ack': True,
            'notes': 'test',
            'channel_config_id': str(self.other_kurum_cfg.id),
            'template_name': 'evil_tpl',
            'template_language': 'en',
            'draft_only': True,
            '_rate_defer_count': 99,
            'session_fallback': True,
        })
        self.assertEqual(
            set(cleaned.keys()),
            {'template_context', 'quiet_hours_ack', 'notes'},
        )

    def test_resolve_channel_config_blocks_cross_tenant_id(self):
        conv = Conversation.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            contact_phone='+905321112233',
            channel_config=self.waba_a,
        )
        msg = Message.objects.create(
            conversation=conv,
            direction=MessageDirection.OUTBOUND,
            body='Test',
            status=MessageStatus.PENDING,
        )
        item = OutboundQueueItem.objects.create(
            kurum=self.kurum,
            message=msg,
            next_attempt_at=timezone.now(),
            send_options={'channel_config_id': str(self.other_kurum_cfg.id)},
        )
        resolved = _resolve_channel_config(item)
        self.assertIsNotNone(resolved)
        self.assertEqual(resolved.kurum_id, self.kurum.id)
        self.assertNotEqual(resolved.id, self.other_kurum_cfg.id)

    def test_get_approved_does_not_fallback_across_wabas(self):
        WhatsAppMetaTemplate.objects.create(
            kurum=self.kurum,
            channel_config=self.waba_b,
            name='only_on_b',
            language='tr',
            meta_category='UTILITY',
            status=MetaTemplateStatus.APPROVED,
            body_named='Merhaba {{ad}}',
        )
        found_on_a = MetaTemplateService.get_approved(
            self.kurum.id,
            name='only_on_b',
            language='tr',
            channel_config_id=self.waba_a.id,
        )
        self.assertIsNone(found_on_a)

        found_on_b = MetaTemplateService.get_approved(
            self.kurum.id,
            name='only_on_b',
            language='tr',
            channel_config_id=self.waba_b.id,
        )
        self.assertIsNotNone(found_on_b)

    def test_null_channel_config_campaign_hidden_from_non_manager_peer(self):
        OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=None,
            title='Gizli Kampanya',
            body_template='İçerik',
            status=CampaignStatus.COMPLETED,
        )
        client = APIClient()
        client.force_authenticate(user=self.peer)
        resp = client.get('/api/communication/campaigns/', **self.hdr)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['total'], 0)

    def test_client_token_replay_returns_409_for_other_user(self):
        OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            client_token='shared-tok-123',
            title='İlk Kampanya',
            body_template='İçerik',
            status=CampaignStatus.QUEUED,
        )
        client = APIClient()
        client.force_authenticate(user=self.peer)
        resp = client.post(
            '/api/communication/campaigns/',
            {
                'client_token': 'shared-tok-123',
                'title': 'Tekrar',
                'body': 'İçerik',
                'audience_filter': {'audience_type': 'custom_ids', 'personel_ids': []},
            },
            format='json',
            **self.hdr,
        )
        self.assertEqual(resp.status_code, 409)

    def test_cancel_pending_leaves_sent_and_retry_resets_rate_defer(self):
        campaign = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            title='İptal Test',
            body_template='Test',
            status=CampaignStatus.PROCESSING,
            total_recipients=3,
        )
        conv = Conversation.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            contact_phone='+905321110001',
            channel_config=self.waba_a,
        )
        m_pending = Message.objects.create(
            conversation=conv, campaign=campaign,
            direction=MessageDirection.OUTBOUND,
            body='p', status=MessageStatus.PENDING,
        )
        m_sent = Message.objects.create(
            conversation=conv, campaign=campaign,
            direction=MessageDirection.OUTBOUND,
            body='s', status=MessageStatus.SENT,
        )
        m_failed = Message.objects.create(
            conversation=conv, campaign=campaign,
            direction=MessageDirection.OUTBOUND,
            body='f', status=MessageStatus.FAILED, failed_reason='Hata',
        )
        now = timezone.now()
        OutboundQueueItem.objects.create(kurum=self.kurum, message=m_pending, campaign=campaign, next_attempt_at=now)
        OutboundQueueItem.objects.create(kurum=self.kurum, message=m_sent, campaign=campaign, next_attempt_at=now)
        OutboundQueueItem.objects.create(
            kurum=self.kurum, message=m_failed, campaign=campaign, next_attempt_at=now,
            attempt_count=3, send_options={'_rate_defer_count': 7},
        )

        cancelled = OutboundQueueRepository.cancel_pending_for_campaign(campaign)
        self.assertEqual(cancelled, 1)
        m_pending.refresh_from_db()
        m_sent.refresh_from_db()
        self.assertEqual(m_pending.status, MessageStatus.CANCELLED)
        self.assertEqual(m_sent.status, MessageStatus.SENT)

        # cancel_requested_at set olduğu için retry_failed reddetmeli
        with self.assertRaises(ValidationError):
            CampaignService().retry_failed(campaign)

        # Retry doğrudan repository seviyesinde _rate_defer_count'ı temizlemeli
        retried = OutboundQueueRepository.retry_failed_for_campaign(campaign)
        self.assertEqual(retried, 1)
        failed_item = OutboundQueueItem.objects.get(message=m_failed)
        self.assertNotIn('_rate_defer_count', failed_item.send_options)

    def test_campaign_stats_marks_all_cancelled_as_cancelled(self):
        campaign = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            title='Tam İptal',
            body_template='Test',
            status=CampaignStatus.PROCESSING,
            total_recipients=1,
            materialized_count=1,
        )
        conv = Conversation.objects.create(
            kurum=self.kurum, channel=Channel.WHATSAPP, contact_phone='+905321110099',
        )
        Message.objects.create(
            conversation=conv, campaign=campaign,
            direction=MessageDirection.OUTBOUND,
            body='x', status=MessageStatus.CANCELLED,
        )
        CampaignStatsService.refresh_campaign_stats(campaign.id)
        campaign.refresh_from_db()
        self.assertEqual(campaign.status, CampaignStatus.CANCELLED)

    def test_apply_list_filters_invalid_uuid_returns_empty(self):
        OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            title='UUID Test',
            body_template='Test',
            status=CampaignStatus.COMPLETED,
        )
        qs = OutboundCampaignRepository.apply_list_filters(
            OutboundCampaign.objects.filter(kurum=self.kurum),
            channel_config_id='not-a-valid-uuid',
        )
        self.assertEqual(qs.count(), 0)

    def test_eval_staff_tree_respects_or_join(self):
        role_a = Role.objects.create(code='aud_role_a', name='Rol A', level=10)
        role_b = Role.objects.create(code='aud_role_b', name='Rol B', level=10)
        p_a = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Ali', soyad='A', aktif_mi=True)
        p_b = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Berna', soyad='B', aktif_mi=True)
        PersonelGorevlendirme.objects.create(
            personel=p_a, kurum=self.kurum, gorev_sube=self.sube, rol=role_a, egitim_yili=self.yil, aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=p_b, kurum=self.kurum, gorev_sube=self.sube, rol=role_b, egitim_yili=self.yil, aktif_mi=True,
        )
        ids = AudienceQueryService._eval_staff_tree(
            self.kurum.id,
            {
                'join': 'or',
                'groups': [{
                    'join': 'or',
                    'filters': [
                        {'field': 'personel_rol_id', 'op': 'in', 'value': [role_a.id]},
                        {'field': 'personel_rol_id', 'op': 'in', 'value': [role_b.id]},
                    ],
                }],
            },
            context_sube_id=self.sube.id,
            context_egitim_yili_id=self.yil.id,
        )
        self.assertEqual(ids, {p_a.id, p_b.id})

    def test_scheduled_command_skips_draft_only(self):
        from io import StringIO
        from django.core.management import call_command

        past = timezone.now() - timedelta(minutes=10)
        draft = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            title='Manuel Taslak',
            body_template='Gönderme',
            status=CampaignStatus.DRAFT,
            scheduled_at=past,
            send_options_json={'draft_only': True},
        )
        call_command('process_scheduled_campaigns', stdout=StringIO())
        draft.refresh_from_db()
        self.assertEqual(draft.status, CampaignStatus.DRAFT)

    def test_saved_audience_get_404_and_include_counts_zero(self):
        client = APIClient()
        client.force_authenticate(user=self.owner)
        # Missing ID -> 404 (not 403)
        missing = client.get('/api/communication/campaigns/saved-audiences/00000000-0000-0000-0000-000000000000/', **self.hdr)
        self.assertEqual(missing.status_code, 404)

        created = client.post(
            '/api/communication/campaigns/saved-audiences/',
            {
                'name': 'Hızlı Kitle',
                'query': {'person_types': ['personel'], 'tree': {'join': 'or', 'groups': []}},
            },
            format='json',
            **self.hdr,
        )
        self.assertEqual(created.status_code, 201)
        aid = created.data['id']

        detail = client.get(f'/api/communication/campaigns/saved-audiences/{aid}/?include_counts=0', **self.hdr)
        self.assertEqual(detail.status_code, 200)
        self.assertNotIn('counts', detail.data)

        listed = client.get('/api/communication/campaigns/saved-audiences/?include_counts=0', **self.hdr)
        self.assertEqual(listed.status_code, 200)
        self.assertGreaterEqual(listed.data['total'], 1)
        self.assertNotIn('counts', listed.data['items'][0])

    def test_explicit_unauthorized_sube_id_in_tree_returns_empty(self):
        from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
        from apps.sinif.domain.models import Sinif

        other_sube = Sube.objects.create(kurum=self.kurum, ad='Diğer Şube', kod='AUD-D')
        sinif = Sinif.objects.create(
            kurum=self.kurum, sube=other_sube, ad='9-D', kod='9D', egitim_yili=self.yil, aktif_mi=True,
        )
        o = Ogrenci.objects.create(
            kurum=self.kurum, sube=other_sube, ad='Gizli', soyad='Öğr', telefon='05327778899', aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=o, sinif=sinif, egitim_yili=self.yil, kurum=self.kurum, sube=other_sube, aktif_mi=True,
        )
        # self.peer only belongs to self.sube; asking explicitly for other_sube must yield 0
        result = AudienceQueryService.resolve(
            self.kurum.id,
            {
                'person_types': ['ogrenci'],
                'tree': {
                    'join': 'and',
                    'groups': [{
                        'join': 'and',
                        'filters': [{'field': 'sube_id', 'op': 'in', 'value': [other_sube.id]}],
                    }],
                },
            },
            user=self.peer,
            context_sube_id=self.sube.id,
            context_egitim_yili_id=self.yil.id,
        )
        self.assertEqual(len(result.people), 0)

    def test_export_streaming_csv_and_write_only_xlsx(self):
        campaign = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            created_by=self.owner,
            channel_config=self.waba_a,
            title='Export Test',
            body_template='Test',
            status=CampaignStatus.COMPLETED,
        )
        client = APIClient()
        client.force_authenticate(user=self.owner)
        r_csv = client.get(f'/api/communication/campaigns/{campaign.id}/deliveries/export/?file_format=csv', **self.hdr)
        self.assertEqual(r_csv.status_code, 200)
        self.assertTrue(r_csv.streaming)
        body = b''.join(r_csv.streaming_content).decode('utf-8-sig')
        self.assertIn('Öğrenci,Alıcı', body)

        r_xlsx = client.get(f'/api/communication/campaigns/{campaign.id}/deliveries/export/?file_format=xlsx', **self.hdr)
        self.assertEqual(r_xlsx.status_code, 200)
        self.assertTrue(r_xlsx.content.startswith(b'PK'))

    def test_audience_recipients_deliverability_filter(self):
        from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
        from apps.sinif.domain.models import Sinif

        sinif = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, ad='10-A', kod='10A', egitim_yili=self.yil, aktif_mi=True,
        )
        o_ok = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Uygun', soyad='Test',
            telefon='05324445566', whatsapp_uygun=True, aktif_mi=True,
        )
        o_bad = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Numarasiz', soyad='Test',
            telefon='', whatsapp_uygun=True, aktif_mi=True,
        )
        OgrenciKayit.objects.create(ogrenci=o_ok, sinif=sinif, egitim_yili=self.yil, kurum=self.kurum, sube=self.sube, aktif_mi=True)
        OgrenciKayit.objects.create(ogrenci=o_bad, sinif=sinif, egitim_yili=self.yil, kurum=self.kurum, sube=self.sube, aktif_mi=True)

        client = APIClient()
        client.force_authenticate(user=self.owner)
        query = {'person_types': ['ogrenci'], 'tree': {'join': 'or', 'groups': []}}

        r_all = client.post('/api/communication/campaigns/audience/recipients/', {'query': query, 'deliverability': 'all'}, format='json', **self.hdr)
        self.assertEqual(r_all.status_code, 200)
        self.assertEqual(r_all.data['all_total'], 2)
        self.assertEqual(r_all.data['deliverable_total'], 1)
        self.assertEqual(r_all.data['unsuitable_total'], 1)

        r_ok = client.post('/api/communication/campaigns/audience/recipients/', {'query': query, 'deliverability': 'deliverable'}, format='json', **self.hdr)
        self.assertEqual(r_ok.status_code, 200)
        self.assertEqual(r_ok.data['recipients_total'], 1)
        self.assertTrue(r_ok.data['recipients'][0]['deliverable'])

        r_bad = client.post('/api/communication/campaigns/audience/recipients/', {'query': query, 'deliverability': 'unsuitable'}, format='json', **self.hdr)
        self.assertEqual(r_bad.status_code, 200)
        self.assertEqual(r_bad.data['recipients_total'], 1)
        self.assertFalse(r_bad.data['recipients'][0]['deliverable'])

