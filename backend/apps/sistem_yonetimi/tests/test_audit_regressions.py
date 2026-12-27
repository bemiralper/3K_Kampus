import json
from datetime import timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.utils import timezone

from apps.roller.models import Permission, Role, RolePermission, UserRole
from apps.sistem_yonetimi.domain.models import JobRunStatus, SystemErrorEvent, SystemJobRun, SystemMetricSample
from apps.sistem_yonetimi.services.jobs import start_job


class SistemYonetimiAuditRegressionTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.admin = User.objects.create_superuser(username='sy_admin', email='sy@test.local', password='pw')
        self.readonly = User.objects.create_user(username='sy_reader', email='sr@test.local', password='pw')
        perm, _ = Permission.objects.get_or_create(
            code='sistem_yonetimi.read',
            defaults={'name': 'SY Read', 'module': 'sistem_yonetimi', 'permission_type': 'read'},
        )
        role = Role.objects.create(code='sy_read_only', name='SY Read Only', level=10)
        RolePermission.objects.create(role=role, permission=perm)
        UserRole.objects.create(user=self.readonly, role=role)
        self.client = Client()

    def test_readonly_user_cannot_download_raw_logs(self):
        self.client.force_login(self.readonly)
        res = self.client.get('/sistem-yonetimi/api/logs/download/?source=django')
        self.assertEqual(res.status_code, 403)

    def test_logs_invalid_and_negative_offset_return_400(self):
        self.client.force_login(self.admin)
        self.assertEqual(self.client.get('/sistem-yonetimi/api/logs/?source=django&offset=abc').status_code, 400)
        self.assertEqual(self.client.get('/sistem-yonetimi/api/logs/?source=django&offset=-5').status_code, 400)

    def test_error_patch_validates_status_and_preserves_last_seen_at(self):
        old_time = timezone.now() - timedelta(days=5)
        err = SystemErrorEvent.objects.create(
            fingerprint='old-fp',
            message='eski hata',
            error_type='RuntimeError',
            status='open',
        )
        SystemErrorEvent.objects.filter(pk=err.pk).update(last_seen_at=old_time)

        self.client.force_login(self.admin)
        bad = self.client.patch(
            f'/sistem-yonetimi/api/errors/{err.pk}/',
            data=json.dumps({'status': 'invalid_state'}),
            content_type='application/json',
        )
        self.assertEqual(bad.status_code, 400)

        ok = self.client.patch(
            f'/sistem-yonetimi/api/errors/{err.pk}/',
            data=json.dumps({'status': 'resolved'}),
            content_type='application/json',
        )
        self.assertEqual(ok.status_code, 200)
        err.refresh_from_db()
        self.assertEqual(err.status, 'resolved')
        self.assertLess(abs((err.last_seen_at - old_time).total_seconds()), 2)

    def test_settings_validates_numeric_and_bounds(self):
        self.client.force_login(self.admin)
        self.assertEqual(
            self.client.put(
                '/sistem-yonetimi/api/settings/',
                data=json.dumps({'poll_interval_sec': 'abc'}),
                content_type='application/json',
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.put(
                '/sistem-yonetimi/api/settings/',
                data=json.dumps({'poll_interval_sec': 0}),
                content_type='application/json',
            ).status_code,
            400,
        )
        self.assertEqual(
            self.client.put(
                '/sistem-yonetimi/api/settings/',
                data=json.dumps({'disk_warn_percent': 92, 'disk_critical_percent': 85}),
                content_type='application/json',
            ).status_code,
            400,
        )

    def test_duplicate_running_job_is_rejected(self):
        SystemJobRun.objects.create(job_code='collect_metrics', status=JobRunStatus.RUNNING)
        with self.assertRaises(ValueError):
            start_job('collect_metrics', user=self.admin)

    def test_dashboard_runs_health_checks_once(self):
        self.client.force_login(self.admin)
        with mock.patch('apps.sistem_yonetimi.services.dashboard.run_health_checks', return_value=[]) as rh:
            with mock.patch('apps.sistem_yonetimi.services.alerts.all_health_checks', return_value=[]) as ah:
                res = self.client.get('/sistem-yonetimi/api/dashboard/')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(rh.call_count, 1)
        self.assertEqual(ah.call_count, 0)

    def test_metrics_series_returns_newest_points_in_order(self):
        now = timezone.now()
        samples = [
            SystemMetricSample(collected_at=now - timedelta(minutes=i), cpu_percent=float(i))
            for i in range(3)
        ]
        SystemMetricSample.objects.bulk_create(samples)
        self.client.force_login(self.admin)
        res = self.client.get('/sistem-yonetimi/api/performance/?range=1h')
        self.assertEqual(res.status_code, 200)
        pts = res.json()['points']
        self.assertEqual([p['cpu'] for p in pts], [2.0, 1.0, 0.0])

    def test_dashboard_kpi_uses_health_fallback_when_systemd_unknown(self):
        from apps.sistem_yonetimi.registry.specs import ServiceSpec
        self.client.force_login(self.admin)
        fake_health = [
            {'code': 'nginx', 'label': 'Nginx', 'category': 'service', 'status': 'stopped', 'message': 'TCP probe', 'detail': {}, 'checked_at': ''},
            {'code': 'gunicorn', 'label': 'Gunicorn', 'category': 'service', 'status': 'up', 'message': '8000 probe', 'detail': {}, 'checked_at': ''},
            {'code': 'mail', 'label': 'Mail', 'category': 'comm', 'status': 'warn', 'message': 'SMTP yok', 'detail': {}, 'checked_at': ''},
        ]
        fake_services = [
            ServiceSpec(code='nginx', label='Nginx', unit='nginx'),
            ServiceSpec(code='lms-backend', label='Gunicorn', unit='lms-backend'),
        ]
        with mock.patch('apps.sistem_yonetimi.services.dashboard.run_health_checks', return_value=fake_health), \
                mock.patch('apps.sistem_yonetimi.services.dashboard.all_services', return_value=fake_services), \
                mock.patch('apps.sistem_yonetimi.services.dashboard.display_unit_status', return_value={'status': 'unknown'}):
            res = self.client.get('/sistem-yonetimi/api/dashboard/')
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body['nginx']['status'], 'stopped')
        self.assertEqual(body['gunicorn']['status'], 'up')
        self.assertEqual(len(body['health_preview']), 3)
        self.assertEqual(body['health_preview'][2]['code'], 'mail')

    def test_evaluate_alerts_upserts_existing_code_without_integrity_error(self):
        from apps.sistem_yonetimi.domain.models import SystemAlertState
        from apps.sistem_yonetimi.services.alerts import evaluate_alerts

        # İlk değerlendirme sırasında satır dışarıdan eklenmiş gibi simüle et.
        SystemAlertState.objects.create(
            code='swap_warn',
            active=False,
            severity='warning',
            title='Eski',
            message='Eski',
        )
        fake_host = {'available': True, 'disk_percent': 10, 'ram_percent': 20, 'swap_percent': 60, 'swap_total_bytes': 1024}
        with mock.patch('apps.sistem_yonetimi.services.alerts.collect_host_metrics', return_value=fake_host), \
                mock.patch('apps.sistem_yonetimi.services.alerts.postgres_status', return_value={'status': 'up'}):
            alerts = evaluate_alerts(health_results=[])
        codes = {a['code'] for a in alerts}
        self.assertIn('swap_warn', codes)
        self.assertEqual(SystemAlertState.objects.filter(code='swap_warn').count(), 1)
        self.assertTrue(SystemAlertState.objects.get(code='swap_warn').active)
