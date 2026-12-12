"""Diskte olup kaydı olmayan yedek dosyalarını yeniden kayda alır.

Eski bir tam veritabanı yedeği geri yüklenince yedekleme_artifact tablosu da
o ana döner. Sonradan alınmış yedeklerin dosyası diskte kalır ama listede
görünmez; temizlik onları sahipsiz sanıp silerdi. Bu modül önce onları kayda
alır, sonra normal saklama kuralı uygulanır.
"""

from __future__ import annotations

import json
import time
import zipfile
from datetime import datetime, timezone as dt_timezone
from pathlib import Path

from django.utils import timezone

from apps.yedekleme.domain.models import (
    BackupArtifact,
    BackupKind,
    BackupStatus,
    BackupTrigger,
)
from apps.yedekleme.engine.archive import sha256_file
from apps.yedekleme.engine.storage import WORK_DIR_NAME, local_root

BACKUP_SUFFIXES = ('.zip', '.zip.enc')
# Yazılmakta olan dosya kayda alınmasın.
MIN_FILE_AGE_SECONDS = 600


def is_backup_file(path: Path) -> bool:
    name = path.name
    return not name.startswith('.') and name.endswith(BACKUP_SUFFIXES)


def read_zip_manifest(path: Path) -> dict | None:
    """Şifresiz arşivden yalnızca manifest.json okunur (arşiv açılmaz)."""
    try:
        with zipfile.ZipFile(path, 'r') as zf:
            with zf.open('manifest.json') as fh:
                data = json.loads(fh.read().decode('utf-8'))
    except (KeyError, OSError, ValueError, zipfile.BadZipFile):
        return None
    return data if isinstance(data, dict) else None


def _parse_created_at(manifest: dict | None, path: Path) -> datetime:
    raw = (manifest or {}).get('created_at')
    if isinstance(raw, str) and raw:
        try:
            parsed = datetime.fromisoformat(raw)
            if timezone.is_naive(parsed):
                parsed = timezone.make_aware(parsed, dt_timezone.utc)
            return parsed
        except ValueError:
            pass
    return datetime.fromtimestamp(path.stat().st_mtime, tz=dt_timezone.utc)


def adopt_orphan_backups(*, min_age_seconds: int = MIN_FILE_AGE_SECONDS) -> int:
    try:
        root = local_root()
    except OSError:
        return 0
    referenced = set(
        BackupArtifact.objects.exclude(storage_key='').values_list('storage_key', flat=True)
    )
    cutoff = time.time() - max(0, min_age_seconds)
    adopted = 0
    for path in root.rglob('*'):
        if WORK_DIR_NAME in path.parts or not path.is_file() or not is_backup_file(path):
            continue
        rel = path.relative_to(root).as_posix()
        if rel in referenced:
            continue
        try:
            stat = path.stat()
        except OSError:
            continue
        if stat.st_mtime > cutoff:
            continue

        encrypted = path.name.endswith('.enc')
        manifest = None if encrypted else read_zip_manifest(path)
        if not encrypted and manifest is None:
            # Manifesti okunamayan zip yedek değildir; temizliğe bırakılır.
            continue
        kind = (manifest or {}).get('kind') or BackupKind.FULL
        if kind not in {c.value for c in BackupKind}:
            kind = BackupKind.FULL
        try:
            checksum = sha256_file(path)
        except OSError:
            continue
        started = _parse_created_at(manifest, path)
        artifact = BackupArtifact.objects.create(
            filename=path.name,
            storage_key=rel,
            size_bytes=stat.st_size,
            checksum=checksum,
            status=BackupStatus.COMPLETED,
            kind=kind,
            trigger=BackupTrigger.MANUAL,
            resource_codes=[
                r.get('code') for r in ((manifest or {}).get('resources') or []) if r.get('code')
            ],
            manifest={**(manifest or {}), 'adopted_from_disk': True},
            encrypted=encrypted or bool((manifest or {}).get('encrypted')),
            format_version=str((manifest or {}).get('version') or '2.0'),
            finished_at=started,
            duration_ms=0,
        )
        BackupArtifact.objects.filter(pk=artifact.pk).update(started_at=started)
        referenced.add(rel)
        adopted += 1
    return adopted
