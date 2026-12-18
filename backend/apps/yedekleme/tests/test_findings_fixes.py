"""Yedekleme denetim bulgularının düzeltmeleri.

Kilit devri, arka plan yedek yanıtı, doğrulama, indirme yoklaması, restore
kilidi, tam restore sonrası kayıt koruma ve zamanlayıcı sağlığı.
"""

from __future__ import annotations

import fcntl
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from datetime import timedelta
from pathlib import Path
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import Client, SimpleTestCase, TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupJob,
    BackupKind,
    BackupOperationAction,
    BackupOperationLog,
    BackupSchedule,
    BackupSettings,
    BackupStatus,
    BackupTrigger,
    ScheduleFrequency,
)
from apps.yedekleme.engine.archive import read_zip_json, verify_zip_checksums
from apps.yedekleme.engine.orchestrator import BackupEngine, _owner_meta

User = get_user_model()
BACKEND_DIR = Path(__file__).resolve().parents[3]


def _config(root: Path, **extra) -> dict:
    cfg = {'local_root': root, 'file_roots': [], 'exclude_patterns': [], 'retention': {}}
    cfg.update(extra)
    return cfg


def _write_zip(path: Path, *, corrupt: bool = False) -> None:
    import hashlib

    payload = b'{"ok": true}'
    digest = hashlib.sha256(payload).hexdigest()
    if corrupt:
        digest = '0' * 64
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, 'w') as zf:
        zf.writestr('manifest.json', json.dumps({'version': '2.0', 'resources': []}))
        zf.writestr('data/meta.json', payload)
        zf.writestr('checksums.sha256', f'{digest}  data/meta.json\n')


CHILD = r'''
import os, sys
sys.path.insert(0, sys.argv[1])
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings')
import django
django.setup()
from apps.yedekleme.engine.run_guard import BackupRunGuard
guard = BackupRunGuard()
ok = guard.try_acquire()
print('acquired' if ok else 'blocked')
if ok:
    guard.release()
'''


class InheritedLockTests(SimpleTestCase):
    """Cron betiği kilidi tutup Django'yu açınca Django kendi kilidine takılmamalı."""

    def _run_child(self, lock: Path, fd: int, *, inherit: bool) -> str:
        env = {k: v for k, v in os.environ.items() if k != 'LMS_BACKUP_LOCK_FD'}
        env['LMS_BACKUP_LOCK'] = str(lock)
        env['LMS_BACKUP_HEARTBEAT'] = str(lock.parent / 'beat')
        if inherit:
            env['LMS_BACKUP_LOCK_FD'] = str(fd)
        out = subprocess.run(
            [sys.executable, '-c', CHILD, str(BACKEND_DIR)],
            env=env,
            pass_fds=(fd,),
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertEqual(out.returncode, 0, out.stderr)
        return out.stdout.strip()

    def test_child_uses_inherited_fd(self):
        with tempfile.TemporaryDirectory() as td:
            lock = Path(td) / 'lms-backup.lock'
            fd = os.open(lock, os.O_RDWR | os.O_CREAT, 0o644)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.assertEqual(self._run_child(lock, fd, inherit=True), 'acquired')
                # Eski davranış: devir yoksa betiğin kendi kilidine takılır.
                self.assertEqual(self._run_child(lock, fd, inherit=False), 'blocked')
            finally:
                os.close(fd)

    def test_inherited_fd_for_other_file_is_ignored(self):
        with tempfile.TemporaryDirectory() as td:
            lock = Path(td) / 'lms-backup.lock'
            other = Path(td) / 'other.lock'
            lock.write_bytes(b'')
            fd = os.open(other, os.O_RDWR | os.O_CREAT, 0o644)
            holder = os.open(lock, os.O_RDWR)
            try:
                fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.assertEqual(self._run_child(lock, fd, inherit=True), 'blocked')
            finally:
                os.close(fd)
                os.close(holder)


class ArchiveHelpersTests(SimpleTestCase):
    def test_verify_zip_checksums_without_extract(self):
        with tempfile.TemporaryDirectory() as td:
            good = Path(td) / 'good.zip'
            bad = Path(td) / 'bad.zip'
            _write_zip(good)
            _write_zip(bad, corrupt=True)
            self.assertEqual(verify_zip_checksums(good), (True, []))
            ok, errors = verify_zip_checksums(bad)
            self.assertFalse(ok)
            self.assertTrue(errors)
            self.assertEqual(read_zip_json(good, 'manifest.json')['version'], '2.0')
            with self.assertRaises(FileNotFoundError):
                read_zip_json(good, 'missing.json')

    def test_store_file_move_leaves_no_copy(self):
        from apps.yedekleme.engine.storage import store_file

        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / 'store'
            src = Path(td) / 'work' / 'a.zip'
            src.parent.mkdir(parents=True)
            src.write_bytes(b'data')
            with override_settings(BACKUP_CONFIG=_config(root)):
                dest = store_file(src, 'k/a.zip', move=True, replicate=False)
            self.assertFalse(src.exists())
            self.assertEqual(dest.read_bytes(), b'data')
            self.assertEqual([p.name for p in dest.parent.iterdir()], ['a.zip'])


class _ApiBase(TestCase):
    def setUp(self):
        self.client = Client()
        self.user = User.objects.create_user(username='yedek_fix', password='pass', is_superuser=True)
        self.client.force_login(self.user)
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.cfg = override_settings(BACKUP_CONFIG=_config(self.root))
        self.cfg.enable()

    def tearDown(self):
        self.cfg.disable()
        self.tmp.cleanup()

    def _artifact(self, *, status=BackupStatus.COMPLETED, key='a/a.zip', write=True, **kw) -> BackupArtifact:
        if write:
            _write_zip(self.root / key)
        started_at = kw.pop('started_at', None)
        art = BackupArtifact.objects.create(
            filename=Path(key).name,
            storage_key=key,
            size_bytes=1,
            checksum='x',
            status=status,
            kind=kw.pop('kind', BackupKind.DATABASE),
            format_version='2.0',
            **kw,
        )
        if started_at is not None:
            BackupArtifact.objects.filter(pk=art.pk).update(started_at=started_at)
            art.refresh_from_db()
        return art


class RequestValidationTests(_ApiBase):
    def test_bad_json_is_400(self):
        res = self.client.post('/yedekleme/api/backups/', data='{nope', content_type='application/json')
        self.assertEqual(res.status_code, 400)
        res = self.client.put('/yedekleme/api/schedule/', data='[1]', content_type='application/json')
        self.assertEqual(res.status_code, 400)

    def test_schedule_validation(self):
        res = self.client.put(
            '/yedekleme/api/schedule/',
            data=json.dumps({'frequency': 'daily', 'hour': 25, 'minute': 0}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn('errors', res.json())
        res = self.client.put(
            '/yedekleme/api/schedule/',
            data=json.dumps({'frequency': 'hourly'}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 400)
        res = self.client.put(
            '/yedekleme/api/schedule/',
            data=json.dumps({'frequency': 'daily', 'kind': 'selected', 'resource_codes': []}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 400)
        res = self.client.put(
            '/yedekleme/api/schedule/',
            data=json.dumps({'frequency': 'daily', 'enabled': True, 'hour': 3, 'minute': 15, 'kind': 'database'}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 200, res.content)
        schedule = BackupSchedule.get_singleton()
        self.assertEqual((schedule.hour, schedule.minute), (3, 15))

    def test_encrypt_rejected_when_disabled_in_settings(self):
        s = BackupSettings.get_singleton()
        s.encryption_enabled = False
        s.save()
        res = self.client.post(
            '/yedekleme/api/backups/',
            data=json.dumps({'kind': 'database', 'encrypt': True}),
            content_type='application/json',
        )
        self.assertEqual(res.status_code, 400)


class AsyncStartTests(_ApiBase):
    def test_long_backup_returns_202_with_job(self):
        art = self._artifact(status=BackupStatus.RUNNING, write=False)
        job = BackupJob.objects.create(artifact=art, action=BackupOperationAction.CREATE, status=BackupStatus.RUNNING)
        release = threading.Event()

        def slow_create(self_engine, **kwargs):
            kwargs['on_job_created'](art, job)
            release.wait(10)
            return art, job

        try:
            with override_settings(BACKUP_HTTP_ASYNC=True, BACKUP_CONFIG=_config(self.root, http_wait_seconds=1)), \
                    mock.patch.object(BackupEngine, 'create_backup', slow_create):
                res = self.client.post(
                    '/yedekleme/api/backups/',
                    data=json.dumps({'kind': 'database'}),
                    content_type='application/json',
                )
        finally:
            release.set()
        self.assertEqual(res.status_code, 202, res.content)
        body = res.json()
        self.assertTrue(body['accepted'])
        self.assertEqual(body['job']['id'], job.id)

    def test_short_backup_still_returns_201(self):
        art = self._artifact()
        job = BackupJob.objects.create(artifact=art, action=BackupOperationAction.CREATE, status=BackupStatus.COMPLETED)

        def quick_create(self_engine, **kwargs):
            if kwargs.get('on_job_created'):
                kwargs['on_job_created'](art, job)
            return art, job

        with override_settings(BACKUP_HTTP_ASYNC=True, BACKUP_CONFIG=_config(self.root, http_wait_seconds=5)), \
                mock.patch.object(BackupEngine, 'create_backup', quick_create):
            res = self.client.post(
                '/yedekleme/api/backups/',
                data=json.dumps({'kind': 'database'}),
                content_type='application/json',
            )
        self.assertEqual(res.status_code, 201, res.content)


class DownloadAndPreviewTests(_ApiBase):
    def test_probe_does_not_log_download(self):
        art = self._artifact()
        res = self.client.get(f'/yedekleme/api/backups/{art.id}/download/?probe=1')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['filename'], art.filename)
        self.assertFalse(BackupOperationLog.objects.filter(action=BackupOperationAction.DOWNLOAD).exists())
        res = self.client.get(f'/yedekleme/api/backups/{art.id}/download/')
        self.assertEqual(res.status_code, 200)
        b''.join(res.streaming_content)
        self.assertEqual(BackupOperationLog.objects.filter(action=BackupOperationAction.DOWNLOAD).count(), 1)

    def test_failed_artifact_cannot_be_downloaded_or_previewed(self):
        art = self._artifact(status=BackupStatus.FAILED, write=False)
        res = self.client.get(f'/yedekleme/api/backups/{art.id}/download/?probe=1')
        self.assertEqual(res.status_code, 409)
        res = self.client.get(f'/yedekleme/api/backups/{art.id}/preview/')
        self.assertGreaterEqual(res.status_code, 400)

    def test_preview_reads_manifest_without_extracting(self):
        art = self._artifact()
        with mock.patch('apps.yedekleme.engine.orchestrator.extract_zip') as extract:
            data = BackupEngine().preview(art)
        extract.assert_not_called()
        self.assertIn('manifest', data)


class RestoreLockTests(_ApiBase):
    def test_second_restore_is_409(self):
        art = self._artifact(kind=BackupKind.FULL)
        BackupJob.objects.create(
            artifact=art,
            action=BackupOperationAction.RESTORE,
            status=BackupStatus.RUNNING,
            result=_owner_meta(),
        )
        with mock.patch('apps.yedekleme.interfaces.views._restore_worker') as worker:
            res = self.client.post(
                f'/yedekleme/api/backups/{art.id}/restore/',
                data=json.dumps({'confirm': 'RESTORE'}),
                content_type='application/json',
            )
        self.assertEqual(res.status_code, 409, res.content)
        worker.assert_not_called()

    def test_backup_refused_while_restore_runs(self):
        art = self._artifact(kind=BackupKind.FULL)
        BackupJob.objects.create(
            artifact=art,
            action=BackupOperationAction.RESTORE,
            status=BackupStatus.RUNNING,
            result=_owner_meta(),
        )
        with self.assertRaises(RuntimeError):
            BackupEngine().create_backup(kind=BackupKind.DATABASE, trigger=BackupTrigger.MANUAL)


class FullRestoreStatePreservationTests(_ApiBase):
    def test_newer_backups_and_schedule_survive_old_restore(self):
        old = self._artifact(key='old/old.zip', started_at=timezone.now() - timedelta(days=3))
        newer = self._artifact(key='new/new.zip')
        newer_started = newer.started_at
        schedule = BackupSchedule.get_singleton()
        schedule.frequency = ScheduleFrequency.DAILY
        schedule.enabled = True
        schedule.hour = 2
        schedule.save()

        engine = BackupEngine()
        state = engine._snapshot_backup_state(old)

        # Eski yedeğin veritabanı: yeni kayıt yok, zamanlama kapalı.
        BackupArtifact.objects.filter(pk=newer.pk).delete()
        BackupSchedule.objects.filter(pk=1).update(frequency=ScheduleFrequency.OFF, enabled=False, hour=3)
        ghost = self._artifact(key='ghost/ghost.zip', write=False)

        summary = engine._restore_backup_state(state)

        restored = BackupArtifact.objects.get(pk=newer.pk)
        self.assertEqual(restored.started_at, newer_started)
        self.assertFalse(BackupArtifact.objects.filter(pk=ghost.pk).exists())
        schedule = BackupSchedule.get_singleton()
        self.assertEqual((schedule.frequency, schedule.enabled, schedule.hour), (ScheduleFrequency.DAILY, True, 2))
        self.assertGreaterEqual(summary['artifacts'], 2)


class TableRestoreSequenceTests(TransactionTestCase):
    def test_sequence_moves_past_restored_ids(self):
        from django.db import connection

        from apps.yedekleme.domain.models import BackupResource, ResourceType

        with tempfile.TemporaryDirectory() as td, override_settings(BACKUP_CONFIG=_config(Path(td))):
            BackupResource.objects.create(
                code='test.auth_user_seq',
                name='Auth User',
                resource_type=ResourceType.DATABASE_TABLE,
                handler_key='database_table',
                config={'tables': ['auth_user']},
                is_active=True,
                is_restorable=True,
            )
            users = [User.objects.create_user(username=f'seq_user_{i}', password='x') for i in range(3)]
            engine = BackupEngine()
            artifact, _job = engine.create_backup(
                kind=BackupKind.SELECTED,
                resource_codes=['test.auth_user_seq'],
                trigger=BackupTrigger.MANUAL,
                encrypt=False,
            )
            self.assertEqual(artifact.status, BackupStatus.COMPLETED, artifact.error_message)

            # Boş kurulum: satırlar yok, sequence başa sarılmış.
            User.objects.filter(pk__in=[u.pk for u in users]).delete()
            with connection.cursor() as cur:
                cur.execute("SELECT setval(pg_get_serial_sequence('auth_user', 'id'), 1, false)")

            job = engine.create_restore_job(artifact)
            engine.restore(artifact, confirm='RESTORE', job=job)

            self.assertTrue(User.objects.filter(username='seq_user_2').exists())
            fresh = User.objects.create_user(username='after_restore', password='x')
            self.assertGreater(fresh.pk, max(u.pk for u in users))


class AutomationHealthTests(_ApiBase):
    def test_dashboard_warns_when_scheduler_silent(self):
        schedule = BackupSchedule.get_singleton()
        schedule.frequency = ScheduleFrequency.DAILY
        schedule.enabled = True
        schedule.save()
        data = self.client.get('/yedekleme/api/dashboard/').json()
        automation = data['automation']
        self.assertTrue(automation['enabled'])
        self.assertFalse(automation['scheduler_ok'])
        self.assertTrue(automation['warnings'])
        self.assertIsNotNone(automation['next_run_at'])
        self.assertIn('free_bytes', data['disk'])
        self.assertIn('min_keep', data['retention'])

    def test_fresh_heartbeat_is_ok(self):
        from apps.yedekleme.engine.storage import write_scheduler_heartbeat

        schedule = BackupSchedule.get_singleton()
        schedule.frequency = ScheduleFrequency.DAILY
        schedule.enabled = True
        schedule.save()
        self._artifact(trigger=BackupTrigger.DAILY)
        write_scheduler_heartbeat()
        automation = self.client.get('/yedekleme/api/dashboard/').json()['automation']
        self.assertTrue(automation['scheduler_ok'])
        self.assertFalse(automation['overdue'])
        self.assertEqual(automation['warnings'], [])

    def test_stale_heartbeat_and_overdue(self):
        from apps.yedekleme.engine.storage import SCHEDULER_HEARTBEAT_NAME

        schedule = BackupSchedule.get_singleton()
        schedule.frequency = ScheduleFrequency.DAILY
        schedule.enabled = True
        schedule.save()
        BackupSchedule.objects.filter(pk=1).update(updated_at=timezone.now() - timedelta(days=5))
        self._artifact(trigger=BackupTrigger.DAILY, started_at=timezone.now() - timedelta(days=3))
        beat = self.root / SCHEDULER_HEARTBEAT_NAME
        beat.write_text('0')
        old = time.time() - 3600
        os.utime(beat, (old, old))
        automation = self.client.get('/yedekleme/api/dashboard/').json()['automation']
        self.assertFalse(automation['scheduler_ok'])
        self.assertTrue(automation['overdue'])
        self.assertEqual(len(automation['warnings']), 2)

    def test_last_error_resolved_after_success(self):
        BackupOperationLog.objects.create(action=BackupOperationAction.CREATE, step='Hata', success=False, error_message='disk')
        res = self.client.get('/yedekleme/api/dashboard/').json()
        self.assertFalse(res['last_error']['resolved'])
        BackupOperationLog.objects.create(action=BackupOperationAction.CREATE, step='Yedek başladı', success=True)
        self.assertFalse(self.client.get('/yedekleme/api/dashboard/').json()['last_error']['resolved'])
        BackupOperationLog.objects.create(action=BackupOperationAction.CREATE, step='Başarılı', success=True)
        self.assertTrue(self.client.get('/yedekleme/api/dashboard/').json()['last_error']['resolved'])


class RestoreChecksumVerificationTests(_ApiBase):
    def test_restore_verifies_zip_before_extracting(self):
        _write_zip(self.root / 'a/a.zip', corrupt=True)
        art = self._artifact(write=False)
        with mock.patch('apps.yedekleme.engine.orchestrator.extract_zip') as extract:
            with self.assertRaisesRegex(RuntimeError, 'Bozuk yedek'):
                BackupEngine().restore(art, confirm='RESTORE')
        extract.assert_not_called()

    def test_restore_accepts_case_variant_entries_inside_valid_zip(self):
        import hashlib

        upper_name = 'payload/system.media/files/ogretmen_programi_İrem_Yavuz_Eğitim_Yılı.pdf'
        lower_name = 'payload/system.media/files/ogretmen_programi_İrem_Yavuz_Eğitim_yılı.pdf'
        upper_bytes = b'%PDF-upper'
        lower_bytes = b'%PDF-lower'
        manifest = json.dumps({'version': '2.0', 'resources': []}).encode('utf-8')
        checksums = '\n'.join([
            f'{hashlib.sha256(manifest).hexdigest()}  manifest.json',
            f'{hashlib.sha256(upper_bytes).hexdigest()}  {upper_name}',
            f'{hashlib.sha256(lower_bytes).hexdigest()}  {lower_name}',
        ]) + '\n'

        storage_key = 'case_variant.zip'
        zip_path = self.root / storage_key
        with zipfile.ZipFile(zip_path, 'w') as zf:
            zf.writestr('manifest.json', manifest)
            zf.writestr(upper_name, upper_bytes)
            zf.writestr(lower_name, lower_bytes)
            zf.writestr('checksums.sha256', checksums)

        art = BackupArtifact.objects.create(
            filename=storage_key,
            storage_key=storage_key,
            size_bytes=zip_path.stat().st_size,
            checksum=hashlib.sha256(zip_path.read_bytes()).hexdigest(),
            status=BackupStatus.COMPLETED,
            kind=BackupKind.SELECTED,
            manifest={'version': '2.0', 'resources': []},
        )
        result = BackupEngine().restore(art, confirm='RESTORE')
        self.assertTrue(result['restored'])
