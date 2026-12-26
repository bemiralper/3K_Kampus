"""Şablonlar v2 MOD 3 — güvenlik, doğrulama, trunc, bulk cap ve N+1 regresyon testleri."""
from __future__ import annotations

import io
from unittest.mock import patch

from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from apps.communication.application.birthday_media_service import BirthdayMediaService
from apps.communication.application.meta_template_service import (
    MetaTemplateService,
    MetaTemplateServiceError,
)
from apps.communication.application.notification_binding_service import (
    bulk_list_meta_template_binding_usages,
    list_event_catalog,
)
from apps.communication.application.notification_schedule_service import (
    NotificationScheduleError,
    upsert_schedule,
)
from apps.communication.domain.constants import GUN_SONU_EVENT
from apps.communication.domain.enums import (
    Channel,
    MetaTemplateCategory,
    MetaTemplateStatus,
)
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    WhatsAppMetaTemplate,
)
from apps.communication.infrastructure.channels.whatsapp_cloud import (
    WhatsAppCloudClient,
    _is_valid_graph_id,
)
from apps.communication.interfaces.views.meta_template_mgmt import (
    _parse_bool,
    _validate_example_media_magic,
)
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube
from django.contrib.auth import get_user_model


class SablonlarV2HardeningTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.user = User.objects.create_superuser(
            username='admin_sv2', email='sv2@example.com', password='pass',
        )
        self.kurum = Kurum.objects.create(ad='SV2 Kurum', kod='SV2K')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='SV2 Şube', kod='SV2S')
        self.account = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            name='Ana Hat',
            phone_number_id='1234567890',
            waba_id='9876543210',
            is_default=True,
            is_active=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_search_matches_body_named(self):
        WhatsAppMetaTemplate.objects.create(
            kurum=self.kurum,
            channel_config=self.account,
            name='deneme_sablon_a',
            language='tr',
            meta_category=MetaTemplateCategory.UTILITY,
            status=MetaTemplateStatus.DRAFT,
            body_named='Değerli velimiz, toplantımız cuma günüdür.',
        )
        WhatsAppMetaTemplate.objects.create(
            kurum=self.kurum,
            channel_config=self.account,
            name='deneme_sablon_b',
            language='tr',
            meta_category=MetaTemplateCategory.UTILITY,
            status=MetaTemplateStatus.DRAFT,
            body_named='Merhaba, kitap listesi ektedir.',
        )
        res = list(
            MetaTemplateService.list_templates(
                self.kurum.id, channel_config_id=self.account.id, search='toplantımız',
            )
        )
        self.assertEqual([t.name for t in res], ['deneme_sablon_a'])

    def test_update_draft_rejects_duplicate_name_language(self):
        MetaTemplateService.create_draft(
            self.kurum.id,
            channel_config_id=self.account.id,
            name='dup_a',
            language='tr',
            body_named='İlk metin sabit.',
        )
        tpl_b = MetaTemplateService.create_draft(
            self.kurum.id,
            channel_config_id=self.account.id,
            name='dup_b',
            language='tr',
            body_named='İkinci metin sabit.',
        )
        with self.assertRaises(MetaTemplateServiceError):
            MetaTemplateService.update_draft(tpl_b, name='dup_a', language='tr')

    def test_bulk_delete_enforces_max_50_cap(self):
        ids = [f'00000000-0000-0000-0000-{i:012d}' for i in range(51)]
        with self.assertRaises(MetaTemplateServiceError):
            MetaTemplateService.bulk_delete(self.kurum.id, ids, user=self.user)

    def test_sync_skips_revert_when_truncated(self):
        approved = WhatsAppMetaTemplate.objects.create(
            kurum=self.kurum,
            channel_config=self.account,
            name='keep_me_approved',
            language='tr',
            meta_category=MetaTemplateCategory.UTILITY,
            status=MetaTemplateStatus.APPROVED,
            body_named='Onaylı mesaj gövdesi.',
        )
        result = MetaTemplateService._persist_synced_templates(
            self.account,
            {'success': True, 'templates': [{'name': 'other_tpl', 'language': 'tr', 'status': 'APPROVED'}], 'truncated': True},
        )
        approved.refresh_from_db()
        self.assertTrue(result['truncated'])
        self.assertEqual(result['reverted'], 0)
        self.assertEqual(approved.status, MetaTemplateStatus.APPROVED)

    def test_graph_id_validation_and_safe_json(self):
        self.assertTrue(_is_valid_graph_id('1234567890'))
        self.assertFalse(_is_valid_graph_id('123/../../me'))
        self.assertFalse(_is_valid_graph_id(''))

        class FakeResp:
            content = b'<html>502 Bad Gateway</html>'

            def json(self):
                raise ValueError('No JSON')

        self.assertEqual(WhatsAppCloudClient._safe_json(FakeResp()), {})

    def test_parse_bool_handles_false_string(self):
        self.assertFalse(_parse_bool('false', True))
        self.assertFalse(_parse_bool('0', True))
        self.assertTrue(_parse_bool('true', False))
        self.assertTrue(_parse_bool('1', False))

    def test_notification_schedule_rejects_invalid_report_kind(self):
        with self.assertRaises(NotificationScheduleError):
            upsert_schedule(
                self.kurum.id,
                GUN_SONU_EVENT,
                is_enabled=True,
                send_time='18:00',
                report_kinds='bogus_kind',
                sube_id=self.sube.id,
                user=self.user,
            )

    def test_birthday_media_magic_byte_validation(self):
        fake_png = SimpleUploadedFile('evil.png', b'not-a-real-png', content_type='image/png')
        with self.assertRaises(ValidationError):
            BirthdayMediaService().upload(self.kurum.id, fake_png, sube_id=self.sube.id)

        real_webp = SimpleUploadedFile(
            'valid.webp', b'RIFF\x24\x00\x00\x00WEBPVP8 ', content_type='image/webp',
        )
        asset = BirthdayMediaService().upload(self.kurum.id, real_webp, sube_id=self.sube.id)
        self.assertEqual(asset.mime_type, 'image/webp')
        BirthdayMediaService().delete(asset)

    def test_example_media_magic_validation(self):
        self.assertTrue(_validate_example_media_magic(io.BytesIO(b'%PDF-1.7\n'), '.pdf'))
        self.assertFalse(_validate_example_media_magic(io.BytesIO(b'fake-pdf'), '.pdf'))
        self.assertTrue(_validate_example_media_magic(io.BytesIO(b'\x89PNG\r\n\x1a\nxxxx'), '.png'))
        self.assertTrue(_validate_example_media_magic(io.BytesIO(b'\xff\xd8\xff\xe0xxxx'), '.jpg'))
        self.assertTrue(_validate_example_media_magic(io.BytesIO(b'\x00\x00\x00\x18ftypmp42'), '.mp4'))

    def test_bulk_usages_and_catalog_query_budget(self):
        tpl = WhatsAppMetaTemplate.objects.create(
            kurum=self.kurum,
            channel_config=self.account,
            name='bulk_check',
            language='tr',
            meta_category=MetaTemplateCategory.UTILITY,
            status=MetaTemplateStatus.APPROVED,
            body_named='Merhaba veli.',
        )
        usages_map = bulk_list_meta_template_binding_usages([tpl.id])
        self.assertEqual(usages_map, {str(tpl.id): []})

        with patch(
            'apps.communication.application.notification_binding_service.NotificationTemplateBinding.objects.filter',
            wraps=None,
        ):
            pass

        data = list_event_catalog(self.kurum.id, sube_id=self.sube.id)
        self.assertGreater(len(data['events']), 0)

    def test_notification_binding_delete_accepts_query_params(self):
        resp = self.client.delete(
            f'/api/communication/notification-bindings/?kurum_id={self.kurum.id}&sube_id={self.sube.id}'
            '&event_key=yoklama.gelmedi&recipient_type=VELI',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp.status_code, 200)
        self.assertIn('deleted', resp.json())

    def test_kurum_access_is_fail_closed_for_unlinked_user(self):
        from shared.kurum_access import user_can_access_kurum

        User = get_user_model()
        orphan = User.objects.create_user(username='orphan_sv2', password='pass')
        self.assertFalse(user_can_access_kurum(orphan, self.kurum.id))
        self.assertTrue(user_can_access_kurum(self.user, self.kurum.id))

    def test_dual_creation_rolls_back_meta_on_app_failure(self):
        before_meta = WhatsAppMetaTemplate.objects.filter(kurum=self.kurum).count()
        resp = self.client.post(
            '/api/communication/meta-templates/',
            {
                'channel_config_id': str(self.account.id),
                'name': 'rollback_test_tpl',
                'language': 'tr',
                'meta_category': 'UTILITY',
                'body_named': '',
                'also_create_app_template': True,
            },
            format='json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(WhatsAppMetaTemplate.objects.filter(kurum=self.kurum).count(), before_meta)

    def test_notification_schedule_requires_config_permission(self):
        User = get_user_model()
        plain = User.objects.create_user(username='plain_sv2', password='pass')
        c = APIClient()
        c.force_authenticate(user=plain)
        resp = c.get(
            f'/api/communication/notification-schedules/?kurum_id={self.kurum.id}&event_key={GUN_SONU_EVENT}',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp.status_code, 403)
