"""Günlük ve manuel yedekler 5 günde silinir. Haftalık medya 21 güne kadar kalır."""

import os
import tempfile
import time
from datetime import timedelta
from pathlib import Path

from django.test import TestCase, override_settings
from django.utils import timezone

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupKind,
    BackupSchedule,
    BackupStatus,
    BackupTrigger,
)
from apps.yedekleme.engine.retention import RetentionService


def _artifact(name: str, *, trigger: str, status: str = BackupStatus.COMPLETED) -> BackupArtifact:
    return BackupArtifact.objects.create(
        filename=name,
        storage_key=name,
        size_bytes=1,
        checksum='x',
        status=status,
        kind=BackupKind.FULL,
        trigger=trigger,
    )


class RetentionAgeTests(TestCase):
    def test_deletes_backups_older_than_five_days_despite_manual_quota(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={
                'local_root': root,
                'retention': {
                    'daily': 7,
                    'weekly': 4,
                    'monthly': 12,
                    'manual': 30,
                    'pre_restore': 5,
                    'max_age_days': 5,
                    'min_keep': 0,
                },
            }):
                old = _artifact('old.zip', trigger=BackupTrigger.MANUAL)
                recent = _artifact('recent.zip', trigger=BackupTrigger.MANUAL)
                running = _artifact('running.zip', trigger=BackupTrigger.DAILY, status=BackupStatus.RUNNING)
                (root / 'old.zip').write_bytes(b'old')
                (root / 'recent.zip').write_bytes(b'new')
                (root / 'running.zip').write_bytes(b'run')
                orphan = root / 'import_old' / 'leftover.zip'
                orphan.parent.mkdir()
                orphan.write_bytes(b'left')
                old_ts = time.time() - 8 * 86400
                os.utime(orphan, (old_ts, old_ts))
                BackupArtifact.objects.filter(pk=old.pk).update(
                    started_at=timezone.now() - timedelta(days=6),
                )
                BackupArtifact.objects.filter(pk=running.pk).update(
                    started_at=timezone.now() - timedelta(days=10),
                )

                result = RetentionService().purge()

                self.assertGreaterEqual(result['deleted'], 1)
                self.assertFalse(BackupArtifact.objects.filter(pk=old.pk).exists())
                self.assertFalse((root / 'old.zip').exists())
                self.assertTrue(BackupArtifact.objects.filter(pk=recent.pk).exists())
                self.assertTrue((root / 'recent.zip').exists())
                self.assertTrue(BackupArtifact.objects.filter(pk=running.pk).exists())
                self.assertTrue((root / 'running.zip').exists())
                self.assertFalse(orphan.exists())

    def test_age_cap_runs_when_count_cleanup_is_off(self):
        schedule = BackupSchedule.get_singleton()
        schedule.auto_delete_old = False
        schedule.save(update_fields=['auto_delete_old'])
        with tempfile.TemporaryDirectory() as td:
            with override_settings(BACKUP_CONFIG={
                'local_root': Path(td),
                'retention': {'max_age_days': 5, 'manual': 30, 'min_keep': 0},
            }):
                old = _artifact('aged.zip', trigger=BackupTrigger.MANUAL)
                kept = _artifact('weekly.zip', trigger=BackupTrigger.WEEKLY)
                expired_media = _artifact('weekly-old.zip', trigger=BackupTrigger.WEEKLY)
                BackupArtifact.objects.filter(pk=old.pk).update(
                    started_at=timezone.now() - timedelta(days=8),
                )
                BackupArtifact.objects.filter(pk=kept.pk).update(
                    started_at=timezone.now() - timedelta(days=8),
                )
                BackupArtifact.objects.filter(pk=expired_media.pk).update(
                    started_at=timezone.now() - timedelta(days=22),
                )
                result = RetentionService().purge()
        self.assertTrue(result.get('age_only'))
        self.assertFalse(BackupArtifact.objects.filter(pk=old.pk).exists())
        self.assertTrue(BackupArtifact.objects.filter(pk=kept.pk).exists())
        self.assertFalse(BackupArtifact.objects.filter(pk=expired_media.pk).exists())

    def test_weekly_media_keeps_two_newest_inside_twenty_one_days(self):
        schedule = BackupSchedule.get_singleton()
        schedule.auto_delete_old = True
        schedule.max_artifacts = 1
        schedule.save(update_fields=['auto_delete_old', 'max_artifacts'])
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={
                'local_root': root,
                'retention': {
                    'daily': 7,
                    'weekly': 4,
                    'monthly': 12,
                    'manual': 30,
                    'pre_restore': 5,
                    'max_age_days': 5,
                    'min_keep': 0,
                },
            }):
                newest = _artifact('w1.zip', trigger=BackupTrigger.WEEKLY)
                middle = _artifact('w2.zip', trigger=BackupTrigger.WEEKLY)
                oldest = _artifact('w3.zip', trigger=BackupTrigger.WEEKLY)
                manual = _artifact('m.zip', trigger=BackupTrigger.MANUAL)
                for name in ('w1.zip', 'w2.zip', 'w3.zip', 'm.zip'):
                    (root / name).write_bytes(b'x')
                now = timezone.now()
                BackupArtifact.objects.filter(pk=newest.pk).update(started_at=now - timedelta(days=1))
                BackupArtifact.objects.filter(pk=middle.pk).update(started_at=now - timedelta(days=3))
                BackupArtifact.objects.filter(pk=oldest.pk).update(started_at=now - timedelta(days=6))
                BackupArtifact.objects.filter(pk=manual.pk).update(started_at=now - timedelta(days=6))

                RetentionService().purge()

        self.assertTrue(BackupArtifact.objects.filter(pk=newest.pk).exists())
        self.assertTrue(BackupArtifact.objects.filter(pk=middle.pk).exists())
        self.assertFalse(BackupArtifact.objects.filter(pk=oldest.pk).exists())
        self.assertFalse(BackupArtifact.objects.filter(pk=manual.pk).exists())

    def test_files_kind_survives_five_day_cap(self):
        with tempfile.TemporaryDirectory() as td:
            with override_settings(BACKUP_CONFIG={
                'local_root': Path(td),
                'retention': {'max_age_days': 5, 'daily': 7, 'manual': 30},
            }):
                media = _artifact('media.zip', trigger=BackupTrigger.DAILY)
                media.kind = BackupKind.FILES
                media.save(update_fields=['kind'])
                BackupArtifact.objects.filter(pk=media.pk).update(
                    started_at=timezone.now() - timedelta(days=6),
                )
                RetentionService().purge()
        self.assertTrue(BackupArtifact.objects.filter(pk=media.pk).exists())


def _write_backup_zip(path: Path, *, kind: str = 'database', created_at: str = '') -> None:
    import json
    import zipfile

    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, 'w') as zf:
        zf.writestr('manifest.json', json.dumps({
            'version': '2.0',
            'kind': kind,
            'created_at': created_at,
            'resources': [{'code': 'system.database'}],
        }))
        zf.writestr('checksums.sha256', '')


class RetentionFloorTests(TestCase):
    def test_failed_days_never_leave_zero_backups(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={
                'local_root': root,
                'retention': {'max_age_days': 5, 'daily': 7, 'min_keep': 3},
            }):
                arts = []
                for idx in range(5):
                    art = _artifact(f'd{idx}.zip', trigger=BackupTrigger.DAILY)
                    (root / f'd{idx}.zip').write_bytes(b'x')
                    BackupArtifact.objects.filter(pk=art.pk).update(
                        started_at=timezone.now() - timedelta(days=10 + idx),
                    )
                    arts.append(art)
                RetentionService().purge()
                remaining = set(BackupArtifact.objects.values_list('filename', flat=True))
        self.assertEqual(remaining, {'d0.zip', 'd1.zip', 'd2.zip'})

    def test_floor_ignores_failed_and_pre_restore(self):
        with tempfile.TemporaryDirectory() as td:
            with override_settings(BACKUP_CONFIG={
                'local_root': Path(td),
                'retention': {'max_age_days': 5, 'min_keep': 1},
            }):
                good = _artifact('good.zip', trigger=BackupTrigger.DAILY)
                failed = _artifact('bad.zip', trigger=BackupTrigger.DAILY, status=BackupStatus.FAILED)
                pre = _artifact('pre.zip', trigger=BackupTrigger.PRE_RESTORE)
                old = timezone.now() - timedelta(days=9)
                BackupArtifact.objects.filter(pk=good.pk).update(started_at=old - timedelta(days=1))
                BackupArtifact.objects.filter(pk__in=[failed.pk, pre.pk]).update(started_at=old)
                RetentionService().purge()
        self.assertTrue(BackupArtifact.objects.filter(pk=good.pk).exists())
        self.assertFalse(BackupArtifact.objects.filter(pk=failed.pk).exists())
        self.assertFalse(BackupArtifact.objects.filter(pk=pre.pk).exists())


class OrphanAdoptionTests(TestCase):
    def test_orphan_backup_is_registered_instead_of_deleted(self):
        from apps.yedekleme.engine.adoption import adopt_orphan_backups

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={'local_root': root, 'retention': {}}):
                orphan = root / '20261201_030000_abcd1234' / '3k-backup_20261201_030000_abcd1234.zip'
                _write_backup_zip(orphan, created_at=(timezone.now() - timedelta(days=1)).isoformat())
                junk = root / 'junk' / 'notbackup.zip'
                junk.parent.mkdir()
                junk.write_bytes(b'not a zip')
                fresh = root / 'fresh' / '3k-backup_fresh.zip'
                _write_backup_zip(fresh)
                old_ts = time.time() - 3600
                for path in (orphan, junk):
                    os.utime(path, (old_ts, old_ts))

                adopted = adopt_orphan_backups()

                self.assertEqual(adopted, 1)
                art = BackupArtifact.objects.get(filename=orphan.name)
                self.assertEqual(art.status, BackupStatus.COMPLETED)
                self.assertEqual(art.kind, BackupKind.DATABASE)
                self.assertTrue(art.manifest.get('adopted_from_disk'))
                self.assertLess(art.started_at, timezone.now() - timedelta(hours=12))
                self.assertFalse(BackupArtifact.objects.filter(filename='notbackup.zip').exists())
                self.assertFalse(BackupArtifact.objects.filter(filename=fresh.name).exists())
                self.assertEqual(adopt_orphan_backups(), 0)

    def test_purge_adopts_recent_orphan_and_keeps_its_file(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={
                'local_root': root,
                'retention': {'max_age_days': 5, 'min_keep': 0},
            }):
                orphan = root / 'x' / '3k-backup_x.zip'
                _write_backup_zip(orphan, created_at=(timezone.now() - timedelta(days=2)).isoformat())
                old_ts = time.time() - 6 * 86400
                os.utime(orphan, (old_ts, old_ts))
                result = RetentionService().purge()
                self.assertEqual(result['adopted'], 1)
                self.assertTrue(orphan.exists())
                self.assertTrue(BackupArtifact.objects.filter(filename=orphan.name).exists())

    def test_heartbeat_dotfile_is_not_purged(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            with override_settings(BACKUP_CONFIG={'local_root': root, 'retention': {'max_age_days': 1}}):
                beat = root / '.scheduler_heartbeat'
                beat.write_text('x')
                old_ts = time.time() - 3 * 86400
                os.utime(beat, (old_ts, old_ts))
                RetentionService().purge()
                self.assertTrue(beat.exists())
