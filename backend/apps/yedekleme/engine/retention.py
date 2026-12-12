"""Retention / eski yedek temizliği."""

from __future__ import annotations

import time
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupKind,
    BackupSchedule,
    BackupStatus,
    BackupTrigger,
)
from apps.yedekleme.engine.storage import WORK_DIR_NAME, delete_file, local_root

# Haftalık ve dosya yedekleri 5 günlük tavana girmez: son N kopya, en fazla 21 gün.
LONG_LIVED = Q(trigger=BackupTrigger.WEEKLY) | Q(kind=BackupKind.FILES)
MEDIA_MAX_AGE_DAYS = 21
DEFAULT_MEDIA_KEEP = 2
# Yaş ve sayı kuralı ne derse desin bu kadar başarılı veritabanı yedeği kalır.
# Yedekler günlerce başarısız olursa gece temizliği elde hiç yedek bırakmasın.
DEFAULT_MIN_KEEP = 3
DB_KINDS = (BackupKind.FULL, BackupKind.DATABASE, BackupKind.SELECTED)


def _retention_cfg() -> dict:
    return (getattr(settings, 'BACKUP_CONFIG', {}) or {}).get('retention') or {}


def _int_cfg(retention: dict, key: str, default: int) -> int:
    raw = retention.get(key)
    if raw is None or raw == '':
        return default
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return default


class RetentionService:
    def protected_ids(self) -> set[int]:
        retention = _retention_cfg()
        min_keep = _int_cfg(retention, 'min_keep', DEFAULT_MIN_KEEP)
        media_keep = _int_cfg(retention, 'media_keep', DEFAULT_MEDIA_KEEP)
        completed = BackupArtifact.objects.filter(status=BackupStatus.COMPLETED)
        ids: set[int] = set()
        if min_keep:
            ids.update(
                completed.exclude(LONG_LIVED)
                .exclude(trigger=BackupTrigger.PRE_RESTORE)
                .filter(kind__in=DB_KINDS)
                .order_by('-started_at')
                .values_list('id', flat=True)[:min_keep]
            )
        if media_keep:
            # Pazar medya işi aksarsa son medya kopyası 21 günde silinmesin.
            ids.update(
                completed.filter(LONG_LIVED)
                .order_by('-started_at')
                .values_list('id', flat=True)[:1]
            )
        return ids

    def purge(self) -> dict:
        from apps.yedekleme.engine.adoption import adopt_orphan_backups

        schedule = BackupSchedule.get_singleton()
        retention = _retention_cfg()
        deleted = 0
        adopted = adopt_orphan_backups()
        protected = self.protected_ids()

        # Kısa yaş tavanı günlük/manuel kopyalar içindir. Haftalık medya bunu uzatır.
        max_age_days = retention.get('max_age_days')
        if max_age_days:
            cutoff = timezone.now() - timedelta(days=int(max_age_days))
            aged = BackupArtifact.objects.exclude(
                status=BackupStatus.RUNNING,
            ).exclude(LONG_LIVED).exclude(id__in=protected).filter(started_at__lt=cutoff)
            deleted += self._delete_artifacts(aged)
            media_cutoff = timezone.now() - timedelta(days=MEDIA_MAX_AGE_DAYS)
            aged_media = BackupArtifact.objects.exclude(
                status=BackupStatus.RUNNING,
            ).filter(LONG_LIVED, started_at__lt=media_cutoff).exclude(id__in=protected)
            deleted += self._delete_artifacts(aged_media)
            deleted += self._purge_unreferenced_files(int(max_age_days))

        if not schedule.auto_delete_old:
            return {'deleted': deleted, 'adopted': adopted, 'protected': len(protected), 'age_only': True}

        max_n = schedule.max_artifacts or 10
        completed = BackupArtifact.objects.filter(status=BackupStatus.COMPLETED)
        completed_short = completed.exclude(LONG_LIVED)
        completed_long = completed.filter(LONG_LIVED)

        # Korunacak id'lerin birleşimi — bir yedek herhangi bir sayı kuralına
        # uyuyorsa, yaş tavanının içindeyse silinmez.
        keep_ids: set[int] = set(protected)

        pre_cap = int(retention.get('pre_restore') or 5)
        keep_ids.update(
            completed.filter(trigger=BackupTrigger.PRE_RESTORE)
            .order_by('-started_at')
            .values_list('id', flat=True)[:pre_cap]
        )

        keep_ids.update(
            completed_short.exclude(trigger=BackupTrigger.PRE_RESTORE)
            .order_by('-started_at')
            .values_list('id', flat=True)[:max_n]
        )

        for trigger, key in [
            (BackupTrigger.DAILY, 'daily'),
            (BackupTrigger.MONTHLY, 'monthly'),
            (BackupTrigger.MANUAL, 'manual'),
        ]:
            limit = retention.get(key)
            if not limit:
                continue
            keep_ids.update(
                completed_short.filter(trigger=trigger)
                .order_by('-started_at')
                .values_list('id', flat=True)[: int(limit)]
            )

        media_keep = _int_cfg(retention, 'media_keep', DEFAULT_MEDIA_KEEP)
        keep_ids.update(
            completed_long.order_by('-started_at').values_list('id', flat=True)[:media_keep]
        )

        extras = completed.exclude(id__in=keep_ids)
        deleted += self._delete_artifacts(extras)
        return {'deleted': deleted, 'adopted': adopted, 'protected': len(protected)}

    def _delete_artifacts(self, qs) -> int:
        deleted = 0
        for art in qs.iterator():
            try:
                if art.storage_key:
                    delete_file(art.storage_key)
            except Exception:  # noqa: BLE001
                pass
            art.delete()
            deleted += 1
        return deleted

    def _purge_unreferenced_files(self, max_age_days: int) -> int:
        """Kayıtlı olmayan, süresi dolmuş yedek dosyalarını siler (eski içe aktarmalar)."""
        try:
            root = local_root()
        except OSError:
            return 0
        cutoff = time.time() - max_age_days * 86400
        referenced = {
            key for key in BackupArtifact.objects.values_list('storage_key', flat=True) if key
        }
        deleted = 0
        for path in root.rglob('*'):
            if not path.is_file() or WORK_DIR_NAME in path.parts:
                continue
            # Kökteki nokta dosyaları (ör. zamanlayıcı nabzı) yedek değildir.
            if path.parent == root and path.name.startswith('.'):
                continue
            try:
                if path.stat().st_mtime >= cutoff:
                    continue
            except OSError:
                continue
            rel = path.relative_to(root).as_posix()
            if rel in referenced:
                continue
            try:
                path.unlink()
                deleted += 1
                self._prune_empty(path.parent, root)
            except OSError:
                continue
        return deleted

    @staticmethod
    def _prune_empty(start: Path, stop: Path) -> None:
        current = start
        while current != stop and current.exists():
            try:
                if any(current.iterdir()):
                    break
                current.rmdir()
            except OSError:
                break
            current = current.parent
