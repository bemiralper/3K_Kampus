"""Regression tests for İletişim Ayarları MOD 2 audit fixes."""
from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

from cryptography.fernet import Fernet
from django.contrib.auth import get_user_model
from django.test import Client, TestCase, override_settings
from rest_framework.test import APIClient

from apps.communication.application.account_resolver import AccountResolver
from apps.communication.application.google_contacts.oauth import (
    GoogleOAuthError,
    build_authorization_url,
    load_state,
    save_app_credentials,
)
from apps.communication.application.sla_service import sla_minutes
from apps.communication.application.token_crypto import _build_fernet, encrypt_access_token
from apps.communication.domain.enums import Channel, WhatsAppAccountScope
from apps.communication.domain.models import (
    CommunicationChannelConfig,
    ConversationRoutingRule,
    GoogleContactsAccount,
    GoogleContactsAppCredential,
)
from apps.kurum.domain.models import Kurum
from apps.roller.models import Role
from apps.sube.domain.models import Sube

User = get_user_model()
FERNET_KEY = Fernet.generate_key().decode('utf-8')


def _sign(body: bytes, secret: str) -> str:
    return 'sha256=' + hmac.new(secret.encode('utf-8'), body, hashlib.sha256).hexdigest()


class WebhookSecurityRegressionTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='WH Audit', kod='WHA')
        _build_fernet.cache_clear()

    @override_settings(
        COMMUNICATION_TOKEN_ENCRYPTION_KEY=FERNET_KEY,
        WHATSAPP_APP_SECRET='global-secret',
        COMMUNICATION_WEBHOOK_ALLOW_UNSIGNED=False,
    )
    def test_single_account_with_own_and_global_secret_succeeds(self):
        cfg = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            phone_number_id='100200300',
            app_secret_encrypted=encrypt_access_token('acct-secret'),
            is_active=True,
        )
        self.assertTrue(cfg.app_secret_encrypted.startswith('gAAAAA'))
        body = json.dumps({
            'entry': [{
                'changes': [{
                    'field': 'messages',
                    'value': {'metadata': {'phone_number_id': '100200300'}, 'statuses': []},
                }],
            }],
        }).encode('utf-8')
        resp = self.client.post(
            '/api/communication/webhook/',
            data=body,
            content_type='application/json',
            HTTP_X_HUB_SIGNATURE_256=_sign(body, 'acct-secret'),
        )
        self.assertEqual(resp.status_code, 200, resp.content)

    @override_settings(
        COMMUNICATION_TOKEN_ENCRYPTION_KEY=FERNET_KEY,
        WHATSAPP_APP_SECRET='global-secret',
        COMMUNICATION_WEBHOOK_ALLOW_UNSIGNED=False,
    )
    def test_corrupt_account_fernet_secret_fails_closed(self):
        CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            phone_number_id='100200301',
            app_secret_encrypted='gAAAAA-corrupted-ciphertext',
            is_active=True,
        )
        body = json.dumps({
            'entry': [{
                'changes': [{
                    'field': 'messages',
                    'value': {'metadata': {'phone_number_id': '100200301'}},
                }],
            }],
        }).encode('utf-8')
        resp = self.client.post(
            '/api/communication/webhook/',
            data=body,
            content_type='application/json',
            HTTP_X_HUB_SIGNATURE_256=_sign(body, 'global-secret'),
        )
        self.assertEqual(resp.status_code, 403)

    def test_invalid_utf8_webhook_returns_400(self):
        resp = self.client.post(
            '/api/communication/webhook/',
            data=b'\xff\xfe\xfd',
            content_type='application/json',
        )
        self.assertEqual(resp.status_code, 400)


class GoogleContactsAuditRegressionTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='GC Audit', kod='GCA')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='GCA-1')
        self.user = User.objects.create_superuser(username='gc_admin', email='gc@test.local', password='pw')
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)
        self.api.defaults['HTTP_X_KURUM_ID'] = str(self.kurum.id)
        self.api.defaults['HTTP_X_SUBE_ID'] = str(self.sube.id)

    @override_settings(COMMUNICATION_TOKEN_ENCRYPTION_KEY=FERNET_KEY, DEBUG=True)
    def test_oauth_state_nonce_is_single_use(self):
        save_app_credentials(kurum_id=self.kurum.id, client_id='cid-1.apps', client_secret='sec-1')
        url = build_authorization_url(kurum_id=self.kurum.id, user_id=self.user.id, origin='http://localhost:3000')
        state = parse_qs(urlparse(url).query)['state'][0]
        payload = load_state(state, consume=True)
        self.assertEqual(payload['kurum_id'], self.kurum.id)
        with self.assertRaises(GoogleOAuthError):
            load_state(state, consume=True)

    @override_settings(COMMUNICATION_TOKEN_ENCRYPTION_KEY=FERNET_KEY)
    def test_client_id_rotation_requires_new_secret(self):
        save_app_credentials(kurum_id=self.kurum.id, client_id='old-id', client_secret='old-sec')
        self.assertEqual(GoogleContactsAppCredential.objects.filter(kurum=self.kurum).count(), 1)
        with self.assertRaises(GoogleOAuthError):
            save_app_credentials(kurum_id=self.kurum.id, client_id='new-id', client_secret='')

    def test_callback_redirects_to_settings_hub_google_tab(self):
        resp = self.client.get('/api/communication/google-contacts/oauth/callback/?error=access_denied')
        self.assertEqual(resp.status_code, 302)
        self.assertIn('/admin/iletisim/whatsapp-hesaplari?tab=google', resp['Location'])

    def test_sync_invalid_uuid_returns_400(self):
        resp = self.api.post(
            f'/api/communication/google-contacts/sync/?kurum_id={self.kurum.id}',
            {'account_id': 'not-a-uuid'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400)

    def test_disconnect_string_false_purge_does_not_purge(self):
        acct = GoogleContactsAccount.objects.create(
            kurum=self.kurum,
            email='test@example.com',
            is_active=True,
            is_default=True,
            refresh_token_encrypted='tok',
        )
        with patch('apps.communication.interfaces.views.google_contacts.disconnect_account') as mock_disc:
            mock_disc.return_value = {'disconnected': True, 'remaining': 0, 'failed': 0}
            resp = self.api.post(
                f'/api/communication/google-contacts/accounts/{acct.id}/disconnect/?kurum_id={self.kurum.id}',
                {'purge': 'false'},
                format='json',
            )
            self.assertEqual(resp.status_code, 200)
            mock_disc.assert_called_once()
            self.assertFalse(mock_disc.call_args.kwargs['purge'])


class AccountsAndRoutingAuditRegressionTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Acc Audit', kod='ACA')
        self.other_kurum = Kurum.objects.create(ad='Other Kurum', kod='OTK')
        self.sube1 = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='ACA-1')
        self.other_sube = Sube.objects.create(kurum=self.other_kurum, ad='Diger', kod='OTK-1')
        self.role = Role.objects.create(name='TestKoc', code='test_koc_audit')
        self.user = User.objects.create_superuser(username='acc_admin', email='acc@test.local', password='pw')
        self.api = APIClient()
        self.api.force_authenticate(user=self.user)
        self.api.defaults['HTTP_X_KURUM_ID'] = str(self.kurum.id)
        self.api.defaults['HTTP_X_SUBE_ID'] = str(self.sube1.id)

    def test_invalid_role_and_cross_kurum_sube_return_400(self):
        r1 = self.api.post(
            f'/api/communication/accounts/?kurum_id={self.kurum.id}',
            {'name': 'Bad Role', 'phone_number_id': '111222333', 'role_ids': [999999]},
            format='json',
        )
        self.assertEqual(r1.status_code, 400)
        r2 = self.api.post(
            f'/api/communication/accounts/?kurum_id={self.kurum.id}',
            {
                'name': 'Bad Sube',
                'phone_number_id': '111222334',
                'scope_type': 'SELECTED_SUBES',
                'sube_ids': [self.other_sube.id],
            },
            format='json',
        )
        self.assertEqual(r2.status_code, 400)

    def test_non_numeric_phone_number_id_returns_400(self):
        resp = self.api.post(
            f'/api/communication/accounts/?kurum_id={self.kurum.id}',
            {'name': 'Alpha', 'phone_number_id': '+90 555'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400)

    def test_source_for_shared_meta_does_not_fallback_on_missing_id(self):
        CommunicationChannelConfig.objects.create(
            kurum=self.kurum, channel=Channel.WHATSAPP, phone_number_id='999888777', is_active=True, is_default=True,
        )
        self.assertIsNone(AccountResolver.source_for_shared_meta(self.kurum.id, uuid.uuid4()))

    def test_put_selected_subes_without_sube_ids_preserves_existing(self):
        cfg = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            phone_number_id='444555666',
            scope_type=WhatsAppAccountScope.SELECTED_SUBES,
            is_active=True,
        )
        cfg.allowed_subes.add(self.sube1)
        resp = self.api.put(
            f'/api/communication/accounts/{cfg.id}/?kurum_id={self.kurum.id}',
            {'scope_type': 'SELECTED_SUBES', 'name': 'Renamed'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(list(cfg.allowed_subes.values_list('id', flat=True)), [self.sube1.id])

    def test_soft_delete_clears_is_default(self):
        cfg = CommunicationChannelConfig.objects.create(
            kurum=self.kurum, channel=Channel.WHATSAPP, phone_number_id='555666777', is_active=True, is_default=True,
        )
        resp = self.api.delete(f'/api/communication/accounts/{cfg.id}/?kurum_id={self.kurum.id}')
        self.assertEqual(resp.status_code, 200)
        cfg.refresh_from_db()
        self.assertFalse(cfg.is_active)
        self.assertFalse(cfg.is_default)

    def test_duplicate_active_phone_requires_reuse_flag(self):
        CommunicationChannelConfig.objects.create(
            kurum=self.kurum, channel=Channel.WHATSAPP, phone_number_id='777888999', is_active=True, is_default=True,
        )
        resp = self.api.post(
            f'/api/communication/accounts/?kurum_id={self.kurum.id}',
            {'name': 'Dup', 'phone_number_id': '777888999'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400)

    def test_routing_rules_validation_and_detail_get(self):
        r_zero = self.api.post(
            f'/api/communication/routing-rules/?kurum_id={self.kurum.id}',
            {'name': 'Prio 0', 'priority': 0, 'is_active': 'false'},
            format='json',
        )
        self.assertEqual(r_zero.status_code, 201, r_zero.data)
        self.assertEqual(r_zero.data['priority'], 0)
        self.assertFalse(r_zero.data['is_active'])

        r_get = self.api.get(f"/api/communication/routing-rules/{r_zero.data['id']}/?kurum_id={self.kurum.id}")
        self.assertEqual(r_get.status_code, 200)

        r_bad_prio = self.api.post(
            f'/api/communication/routing-rules/?kurum_id={self.kurum.id}',
            {'name': 'Huge', 'priority': 99999},
            format='json',
        )
        self.assertEqual(r_bad_prio.status_code, 400)

        r_bad_dept = self.api.post(
            f'/api/communication/routing-rules/?kurum_id={self.kurum.id}',
            {'name': 'Bad Dept', 'actions': {'set_department': 'UNKNOWN'}},
            format='json',
        )
        self.assertEqual(r_bad_dept.status_code, 400)

        self.assertEqual(ConversationRoutingRule.objects.filter(kurum=self.kurum).count(), 1)

    @override_settings(COMMUNICATION_SLA_MINUTES=0)
    def test_sla_minutes_clamped_to_at_least_one(self):
        self.assertEqual(sla_minutes(), 1)

    def test_legacy_config_write_and_test_endpoints_removed(self):
        r_put = self.api.put('/api/communication/config/whatsapp/', {'name': 'X'}, format='json')
        self.assertEqual(r_put.status_code, 405)
        r_test = self.api.post('/api/communication/config/whatsapp/test/', {}, format='json')
        self.assertEqual(r_test.status_code, 404)

    def test_branch_scoped_config_user_isolated_on_accounts_endpoints(self):
        from apps.roller.models import Permission, RolePermission, UserRole

        sube2 = Sube.objects.create(kurum=self.kurum, ad='Sube 2', kod='ACA-2')
        acc1 = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            phone_number_id='111000111',
            scope_type=WhatsAppAccountScope.SELECTED_SUBES,
            is_active=True,
        )
        acc1.allowed_subes.add(self.sube1)
        acc2 = CommunicationChannelConfig.objects.create(
            kurum=self.kurum,
            channel=Channel.WHATSAPP,
            phone_number_id='222000222',
            scope_type=WhatsAppAccountScope.SELECTED_SUBES,
            is_active=True,
        )
        acc2.allowed_subes.add(sube2)

        scoped_user = User.objects.create_user(username='cfg_scoped', password='pw')
        perm, _ = Permission.objects.get_or_create(
            code='communication.config',
            defaults={'name': 'communication.config', 'module': 'communication', 'permission_type': 'write'},
        )
        RolePermission.objects.get_or_create(role=self.role, permission=perm)
        UserRole.objects.create(user=scoped_user, role=self.role, kurum=self.kurum)

        client = APIClient()
        client.force_authenticate(user=scoped_user)
        client.defaults['HTTP_X_KURUM_ID'] = str(self.kurum.id)
        client.defaults['HTTP_X_SUBE_ID'] = str(self.sube1.id)

        r_list = client.get('/api/communication/accounts/')
        self.assertEqual(r_list.status_code, 200)
        ids = {row['id'] for row in r_list.data['accounts']}
        self.assertIn(str(acc1.id), ids)
        self.assertNotIn(str(acc2.id), ids)

        self.assertEqual(client.get(f'/api/communication/accounts/{acc2.id}/').status_code, 403)
        self.assertEqual(client.put(f'/api/communication/accounts/{acc2.id}/', {'name': 'X'}, format='json').status_code, 403)
        self.assertEqual(client.delete(f'/api/communication/accounts/{acc2.id}/').status_code, 403)
        self.assertEqual(client.post(f'/api/communication/accounts/{acc2.id}/test/').status_code, 403)

    @override_settings(COMMUNICATION_TOKEN_ENCRYPTION_KEY=FERNET_KEY, DEBUG=True)
    def test_oauth_nonce_cookie_mismatch_rejected(self):
        save_app_credentials(kurum_id=self.kurum.id, client_id='cid-ck.apps', client_secret='sec-ck')
        url = build_authorization_url(kurum_id=self.kurum.id, user_id=self.user.id, origin='http://localhost:3000')
        state = parse_qs(urlparse(url).query)['state'][0]
        with self.assertRaises(GoogleOAuthError):
            load_state(state, consume=True, expected_nonce='wrong-cookie-nonce')
        # Mismatch should not consume the valid nonce from cache
        payload = load_state(state, consume=True)
        self.assertEqual(payload['kurum_id'], self.kurum.id)

    def test_dispatch_drain_google_contacts_uses_celery_when_enabled(self):
        from apps.communication.application.celery_dispatch import dispatch_drain_google_contacts

        with override_settings(CELERY_BROKER_URL='redis://localhost:6379/0'):
            with patch('apps.communication.tasks.drain_google_contacts_task.delay') as mock_delay:
                ok = dispatch_drain_google_contacts(self.kurum.id, 'acc-uuid', retry_failed=True)
                self.assertTrue(ok)
                mock_delay.assert_called_once_with(self.kurum.id, 'acc-uuid', True)

        with override_settings(CELERY_BROKER_URL=''):
            with patch('apps.communication.application.celery_dispatch._run_in_thread') as mock_thread:
                ok = dispatch_drain_google_contacts(self.kurum.id, 'acc-uuid', retry_failed=False)
                self.assertTrue(ok)
                mock_thread.assert_called_once()

