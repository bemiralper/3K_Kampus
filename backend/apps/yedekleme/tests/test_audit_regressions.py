from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
import json

from apps.yedekleme.domain.models import BackupOperationAction, BackupOperationLog, BackupResource, ResourceType
from apps.yedekleme.engine.handlers.configuration import _redact_value
from apps.yedekleme.engine.handlers.file_directory import _resolve_source_path, validate_file_directory_config


class YedeklemeAuditRegressionTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.user = User.objects.create_superuser(
            username='audit_admin',
            email='audit_admin@example.com',
            password='pw',
        )
        self.client.force_login(self.user)

    def test_configuration_redacts_sensitive_keys(self):
        data = _redact_value({
            's3_bucket': 'my-bucket',
            's3_access_key': 'AKIASECRET',
            's3_secret_key': 'supersecret',
            'nested': {'api_token': 'tok123', 'safe': 'ok', 'empty_password': ''},
        }, 'BACKUP_CONFIG')
        self.assertEqual(data['s3_bucket'], 'my-bucket')
        self.assertEqual(data['s3_access_key'], '[REDACTED]')
        self.assertEqual(data['s3_secret_key'], '[REDACTED]')
        self.assertEqual(data['nested']['api_token'], '[REDACTED]')
        self.assertEqual(data['nested']['safe'], 'ok')
        self.assertEqual(data['nested']['empty_password'], '')

    def test_file_directory_blocks_absolute_and_traversal(self):
        self.assertIsNotNone(validate_file_directory_config({'relative_to': 'absolute', 'path': '/etc'}))
        self.assertIsNotNone(validate_file_directory_config({'relative_to': 'media', 'path': '../../etc'}))
        self.assertIsNotNone(validate_file_directory_config({'relative_to': 'other_root', 'path': 'x'}))
        self.assertIsNone(validate_file_directory_config({'relative_to': 'media', 'path': 'kurum'}))
        self.assertIsNone(_resolve_source_path({'relative_to': 'absolute', 'path': '/etc'}))
        self.assertIsNone(_resolve_source_path({'relative_to': 'media', 'path': '../secret'}))

    @override_settings(BACKUP_CONFIG={'local_root': '/tmp/test_backups'})
    def test_resource_create_rejects_invalid_type_and_path(self):
        res_bad_type = self.client.post(
            '/yedekleme/api/resources/',
            data=json.dumps({'code': 'bad_t', 'name': 'Bad Type', 'resource_type': 'invalid_type'}),
            content_type='application/json',
        )
        self.assertEqual(res_bad_type.status_code, 400)

        res_bad_path = self.client.post(
            '/yedekleme/api/resources/',
            data=json.dumps({
                'code': 'bad_p',
                'name': 'Bad Path',
                'resource_type': ResourceType.OTHER,
                'handler_key': 'file_directory',
                'config': {'relative_to': 'absolute', 'path': '/etc'},
            }),
            content_type='application/json',
        )
        self.assertEqual(res_bad_path.status_code, 400)

    def test_resource_patch_and_deactivate_write_audit_logs(self):
        r = BackupResource.objects.create(
            code='test_audit_res',
            name='Test Audit',
            resource_type=ResourceType.OTHER,
            handler_key='other',
        )
        patch_res = self.client.patch(
            f'/yedekleme/api/resources/{r.id}/',
            data=json.dumps({'priority': 42}),
            content_type='application/json',
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertTrue(
            BackupOperationLog.objects.filter(
                action=BackupOperationAction.RESOURCE_UPDATE,
                step='Kaynak güncellendi',
            ).exists()
        )
        deact_res = self.client.post(f'/yedekleme/api/resources/{r.id}/deactivate/')
        self.assertEqual(deact_res.status_code, 200)
        self.assertTrue(
            BackupOperationLog.objects.filter(
                action=BackupOperationAction.RESOURCE_UPDATE,
                step='Kaynak pasifleştirildi',
            ).exists()
        )

    def test_logs_server_side_success_and_query_filters(self):
        BackupOperationLog.objects.create(action=BackupOperationAction.CREATE, step='Tam yedek', success=True)
        BackupOperationLog.objects.create(action=BackupOperationAction.VERIFY, step='Hash kontrol', success=False, error_message='Disk hatasi')

        res_err = self.client.get('/yedekleme/api/logs/?success=error&q=Disk')
        self.assertEqual(res_err.status_code, 200)
        payload = res_err.json()
        self.assertEqual(payload['count'], 1)
        self.assertEqual(payload['results'][0]['step'], 'Hash kontrol')

    def test_backups_omit_storage_key(self):
        res = self.client.get('/yedekleme/api/backups/')
        self.assertEqual(res.status_code, 200)
        for item in res.json()['results']:
            self.assertNotIn('storage_key', item)

    def test_logs_export_csv_utf8_bom_and_formula_safe(self):
        BackupOperationLog.objects.create(
            action=BackupOperationAction.CREATE,
            step='=HYPERLINK("http://evil")',
            success=False,
            error_message='+cmd',
        )
        res = self.client.get('/yedekleme/api/logs/export/?success=error')
        self.assertEqual(res.status_code, 200)
        self.assertIn('text/csv', res['Content-Type'])
        body = res.content.decode('utf-8')
        self.assertTrue(body.startswith('\ufeff'))
        self.assertIn("'=HYPERLINK", body)
        self.assertIn("'+cmd", body)

    def test_dashboard_includes_remote_status(self):
        res = self.client.get('/yedekleme/api/dashboard/')
        self.assertEqual(res.status_code, 200)
        remote = res.json().get('remote')
        self.assertIsInstance(remote, dict)
        self.assertIn('enabled', remote)
        self.assertIn('provider', remote)
