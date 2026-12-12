"""Yerel yedek depolama."""

from __future__ import annotations

import os
import shutil
import stat
import tempfile
import time
from pathlib import Path

from django.conf import settings

WORK_DIR_NAME = '.work'


def safe_backup_filename(name: str) -> str:
    """Yüklenen addan dizin parçasını atar. Yalnızca yedek uzantıları kalır."""
    base = Path(name or '').name
    if not base or base in {'.', '..'}:
        raise ValueError('Geçersiz yedek dosya adı')
    allowed = base.endswith('.zip') or base.endswith('.zip.enc') or base.endswith('.enc')
    if not allowed or '/' in base or '\\' in base or '\x00' in base:
        raise ValueError('Geçersiz yedek dosya adı')
    return base


def resolve_storage_path(storage_key: str) -> Path:
    """Depo kökünün dışına çıkan anahtarı reddeder (mutlak yol ve .. dahil)."""
    root = local_root().resolve()
    key = (storage_key or '').strip()
    if not key or key.startswith(('/', '\\')) or '\x00' in key:
        raise ValueError('Geçersiz depolama anahtarı')
    candidate = (root / key).resolve()
    if candidate != root and root not in candidate.parents:
        raise ValueError('Yedek yolu depo dışına çıkıyor')
    return candidate


def local_root() -> Path:
    cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
    root = Path(cfg.get('local_root') or (Path(settings.BASE_DIR) / 'private' / 'backups'))
    root.mkdir(parents=True, exist_ok=True)
    return root


def work_root() -> Path:
    """Ham dump + ZIP için disk üstü geçici dizin.

    /tmp çoğu sunucuda küçük bir tmpfs'tir; tam yedek oraya sığmaz.
    Varsayılan: yedeklerle aynı diskteki ``<local_root>/.work``.
    """
    cfg = getattr(settings, 'BACKUP_CONFIG', {}) or {}
    configured = cfg.get('work_root')
    root = Path(configured) if configured else (local_root() / WORK_DIR_NAME)
    root.mkdir(parents=True, exist_ok=True)
    _apply_storage_mode(root)
    return root


def make_work_dir(prefix: str = 'backup_') -> Path:
    path = Path(tempfile.mkdtemp(prefix=prefix, dir=str(work_root())))
    _apply_storage_mode(path)
    return path


def cleanup_stale_work_dirs(*, max_age_hours: float = 3) -> int:
    """Yarım kalmış geçici klasörleri siler (çökme / Errno 28 sonrası)."""
    try:
        root = work_root()
    except OSError:
        return 0
    cutoff = time.time() - max(0.1, float(max_age_hours)) * 3600
    removed = 0
    try:
        children = list(root.iterdir())
    except OSError:
        return 0
    for child in children:
        if not child.is_dir():
            continue
        try:
            if child.stat().st_mtime >= cutoff:
                continue
            shutil.rmtree(child, ignore_errors=True)
            removed += 1
        except OSError:
            continue
    return removed


def _apply_storage_mode(path: Path) -> None:
    """Cron (lms) ve gunicorn aynı grupta dosyayı okuyup silebilsin."""
    try:
        path.chmod(0o775 if path.is_dir() else 0o664)
    except OSError:
        pass


def _ensure_removable(path: Path) -> None:
    if not path.exists():
        return
    try:
        mode = path.stat().st_mode
        path.chmod(mode | stat.S_IWUSR | stat.S_IWGRP)
    except OSError:
        pass


SCHEDULER_HEARTBEAT_NAME = '.scheduler_heartbeat'


def write_scheduler_heartbeat() -> None:
    try:
        (local_root() / SCHEDULER_HEARTBEAT_NAME).write_text(str(int(time.time())), encoding='utf-8')
    except OSError:
        pass


def read_scheduler_heartbeat() -> float | None:
    try:
        return (local_root() / SCHEDULER_HEARTBEAT_NAME).stat().st_mtime
    except OSError:
        return None


def store_file(src: Path, storage_key: str, *, move: bool = False, replicate: bool = True) -> Path:
    """Dosyayı depoya yazar. move=True ise aynı diskte taşınır (ikinci kopya yok).

    Kopya önce geçici adla yazılıp sonra yeniden adlandırılır; yarım dosya
    hiçbir zaman nihai adla görünmez.
    """
    dest = resolve_storage_path(storage_key)
    dest.parent.mkdir(parents=True, exist_ok=True)
    _apply_storage_mode(dest.parent)
    moved = False
    if move:
        try:
            os.replace(src, dest)
            moved = True
        except OSError:
            moved = False
    if not moved:
        partial = dest.with_name(f'.{dest.name}.partial')
        shutil.copy2(src, partial)
        os.replace(partial, dest)
    _apply_storage_mode(dest)
    if replicate:
        replicate_file(storage_key, dest)
    return dest


def replicate_file(storage_key: str, path: Path) -> bool | None:
    """Off-site kopya. Uzak depo kapalıysa None, başarısızsa False."""
    try:
        from apps.yedekleme.engine import remote
        if not remote.remote_enabled():
            return None
        return remote.upload(storage_key, path)
    except Exception:  # noqa: BLE001
        return False


def fetch_file(storage_key: str) -> Path:
    path = resolve_storage_path(storage_key)
    if not path.exists():
        # Yerel eksikse uzaktan (varsa) indirmeyi dene.
        try:
            from apps.yedekleme.engine import remote
            if remote.download(storage_key, path):
                _apply_storage_mode(path)
                return path
        except Exception:  # noqa: BLE001
            pass
        raise FileNotFoundError(storage_key)
    return path


def _try_rmdir_empty(path: Path, stop_at: Path) -> None:
    current = path
    while current != stop_at and current.exists():
        try:
            if any(current.iterdir()):
                break
            _ensure_removable(current)
            current.rmdir()
        except OSError:
            break
        current = current.parent


def delete_file(storage_key: str) -> None:
    root = local_root().resolve()
    path = resolve_storage_path(storage_key)
    if path.exists():
        _ensure_removable(path)
        try:
            path.unlink()
        except PermissionError as exc:
            raise PermissionError(
                f'Yedek dosyası silinemedi ({path}): '
                f'BACKUP_LOCAL_ROOT ({root}) sahibi uygulama kullanıcısı (lms) olmalı. '
                f'Sunucuda: sudo chown -R lms:www-data {root}'
            ) from exc
    _try_rmdir_empty(path.parent, root)
    # Uzaktan da sil (opt-in; kapalıysa no-op).
    try:
        from apps.yedekleme.engine import remote
        remote.delete(storage_key)
    except Exception:  # noqa: BLE001
        pass
