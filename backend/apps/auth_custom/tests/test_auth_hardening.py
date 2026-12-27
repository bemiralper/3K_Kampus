import json
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import Client, TestCase

from apps.auth_custom.interfaces.views import LOGIN_RATE_LIMIT_MAX_ATTEMPTS

User = get_user_model()

LOGIN_URL = '/auth/api/login/'
LOGOUT_URL = '/auth/api/logout/'


class AuthHardeningTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = Client()
        self.user = User.objects.create_user(
            username='sec.user',
            password=' SpacePass! ',
        )

    def tearDown(self):
        cache.clear()

    def _post_login(self, username, password):
        return self.client.post(
            LOGIN_URL,
            data=json.dumps({'username': username, 'password': password}),
            content_type='application/json',
        )

    def test_login_preserves_password_whitespace(self):
        res_stripped = self._post_login('sec.user', 'SpacePass!')
        self.assertEqual(res_stripped.status_code, 401)
        res_exact = self._post_login('sec.user', ' SpacePass! ')
        self.assertEqual(res_exact.status_code, 200)

    def test_login_rate_limit_blocks_after_max_failures_and_resets_on_success(self):
        for _ in range(LOGIN_RATE_LIMIT_MAX_ATTEMPTS):
            res = self._post_login('sec.user', 'wrong-pass')
            self.assertEqual(res.status_code, 401)

        blocked = self._post_login('sec.user', ' SpacePass! ')
        self.assertEqual(blocked.status_code, 429)

        cache.clear()
        ok = self._post_login('sec.user', ' SpacePass! ')
        self.assertEqual(ok.status_code, 200)

    def test_login_and_logout_do_not_leak_exception_text(self):
        with patch('apps.auth_custom.interfaces.views.authenticate', side_effect=RuntimeError('SECRET_DB_TOKEN')):
            res = self._post_login('sec.user', ' SpacePass! ')
            self.assertEqual(res.status_code, 500)
            self.assertNotIn('SECRET_DB_TOKEN', res.json()['error'])

        with patch('apps.auth_custom.interfaces.views.logout', side_effect=RuntimeError('SECRET_LOGOUT_TOKEN')):
            res = self.client.post(LOGOUT_URL)
            self.assertEqual(res.status_code, 500)
            self.assertNotIn('SECRET_LOGOUT_TOKEN', res.json()['error'])
