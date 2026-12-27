"""Dosya/klasör kaynak handler'ı."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from django.conf import settings

from apps.yedekleme.engine.handlers.base import (
    DryRunReport,
    ExportResult,
    RestoreAnalysis,
    RestoreResult,
)


ALLOWED_RELATIVE_ROOTS = ('media', 'log_dir')


def validate_file_directory_config(config: dict | None) -> str | None:
    """file_directory kaynak yapılandırmasını doğrular. Hata varsa mesaj döner."""
    cfg = config or {}
    if not isinstance(cfg, dict):
        return 'Yapılandırma geçersiz'
    relative_to = (cfg.get('relative_to') or 'media').strip()
    if relative_to not in ALLOWED_RELATIVE_ROOTS:
        return f'İzin verilmeyen kök dizin: {relative_to}. Yalnızca {", ".join(ALLOWED_RELATIVE_ROOTS)} kullanılabilir.'
    raw_path = str(cfg.get('path') or '').strip()
    if '\x00' in raw_path or raw_path.startswith(('/', '\\')) or (len(raw_path) > 1 and raw_path[1] == ':'):
        return 'Alt yol mutlak olamaz.'
    if raw_path:
        parts = raw_path.replace('\\', '/').split('/')
        if any(p == '..' for p in parts):
            return 'Alt yolda üst dizine (..) çıkılamaz.'
    return None


def _resolve_source_path(config: dict) -> Path | None:
    cfg = config or {}
    relative_to = (cfg.get('relative_to') or 'media').strip()
    raw_path = str(cfg.get('path') or '').strip()
    if validate_file_directory_config(cfg):
        return None
    if relative_to == 'media':
        base = Path(settings.MEDIA_ROOT).resolve()
    elif relative_to == 'log_dir':
        log_dir = getattr(settings, 'LOG_DIR', None)
        if not log_dir:
            return None
        base = Path(log_dir).resolve()
    else:
        return None
    candidate = (base / raw_path).resolve() if raw_path else base
    if candidate != base and base not in candidate.parents:
        return None
    return candidate


def _should_exclude(name: str, patterns: list[str]) -> bool:
    import fnmatch
    return any(fnmatch.fnmatch(name, p) for p in patterns)


class FileDirectoryHandler:
    key = 'file_directory'

    def export(self, resource, work_dir: Path, log) -> ExportResult:
        work_dir.mkdir(parents=True, exist_ok=True)
        src = _resolve_source_path(resource.config or {})
        exclude = list(
            (resource.config or {}).get('exclude_patterns')
            or settings.BACKUP_CONFIG.get('exclude_patterns')
            or []
        )
        files_meta = []
        total = 0
        dest_root = work_dir / 'files'
        if src is None or not src.exists():
            meta = {'missing': True, 'source': str(src) if src else None}
            (work_dir / 'meta.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')
            log.info('file_directory.missing', resource=resource.code, source=str(src))
            return ExportResult(files=['meta.json'], meta=meta, bytes_written=0)

        # L3: Tek dosya boyut sınırı (0/None = sınırsız). Loglar gibi sınırsız
        # büyüyen kaynaklarda devasa dosyaları yedeğe almamak için.
        max_file_bytes = int((resource.config or {}).get('max_file_bytes') or 0)
        skipped_large = 0

        dest_root.mkdir(parents=True, exist_ok=True)
        for path in src.rglob('*'):
            if path.is_dir():
                continue
            rel = path.relative_to(src)
            if any(_should_exclude(part, exclude) for part in rel.parts):
                continue
            try:
                if max_file_bytes and path.stat().st_size > max_file_bytes:
                    skipped_large += 1
                    continue
            except OSError:
                continue
            target = dest_root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)
            size = target.stat().st_size
            total += size
            files_meta.append({'path': str(rel).replace('\\', '/'), 'size': size})
        meta = {
            'source': str(src),
            'file_count': len(files_meta),
            'skipped_large': skipped_large,
            'max_file_bytes': max_file_bytes or None,
            'files': files_meta[:5000],
        }
        (work_dir / 'meta.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')
        log.info('file_directory.exported', count=len(files_meta), bytes=total)
        return ExportResult(files=['files', 'meta.json'], meta=meta, bytes_written=total)

    def analyze_restore(self, resource, payload_dir: Path) -> RestoreAnalysis:
        meta_path = payload_dir / 'meta.json'
        files_dir = payload_dir / 'files'
        if not meta_path.exists():
            return RestoreAnalysis(resource_code=resource.code, present=False, missing_files=['meta.json'])
        meta = json.loads(meta_path.read_text(encoding='utf-8'))
        missing = []
        if meta.get('missing'):
            return RestoreAnalysis(
                resource_code=resource.code,
                present=False,
                incompatibilities=['Kaynak dizin yedek anında yoktu'],
                details=meta,
            )
        size = 0
        if files_dir.exists():
            for p in files_dir.rglob('*'):
                if p.is_file():
                    size += p.stat().st_size
        else:
            missing.append('files/')
        dest = _resolve_source_path(resource.config or {})
        conflicts = []
        if dest and dest.exists():
            conflicts.append(f'Hedef dizin mevcut dosyaların üzerine yazılacak: {dest}')
        return RestoreAnalysis(
            resource_code=resource.code,
            present=not missing,
            size_bytes=size,
            estimated_seconds=max(1.0, size / (10 * 1024 * 1024)),
            missing_files=missing,
            conflicts=conflicts,
            details=meta,
        )

    def dry_run(self, resource, payload_dir: Path) -> DryRunReport:
        analysis = self.analyze_restore(resource, payload_dir)
        meta = analysis.details or {}
        backup_files = {f['path'] for f in meta.get('files') or []}
        dest = _resolve_source_path(resource.config or {})
        existing = set()
        if dest and dest.exists():
            for p in dest.rglob('*'):
                if p.is_file():
                    existing.add(str(p.relative_to(dest)).replace('\\', '/'))
        to_add = len(backup_files - existing)
        to_replace = len(backup_files & existing)
        to_delete = 0  # replace strategy does not delete extras by default
        return DryRunReport(
            resource_code=resource.code,
            files_to_add=to_add,
            files_to_replace=to_replace,
            files_to_delete=to_delete,
            notes=['Dosya restore: yedekteki dosyalar hedefe kopyalanır (üzerine yazma).'],
            details={'backup_file_count': len(backup_files), 'existing_count': len(existing)},
        )

    def restore(self, resource, payload_dir: Path, *, dry_run: bool = False) -> RestoreResult:
        if dry_run:
            report = self.dry_run(resource, payload_dir)
            return RestoreResult(ok=True, message='dry-run', meta={'dry_run': report.__dict__})
        files_dir = payload_dir / 'files'
        dest = _resolve_source_path(resource.config or {})
        if dest is None:
            return RestoreResult(ok=False, message='Hedef path çözülemedi')

        meta: dict = {}
        meta_path = payload_dir / 'meta.json'
        if meta_path.exists():
            try:
                meta = json.loads(meta_path.read_text(encoding='utf-8'))
            except Exception:  # noqa: BLE001
                meta = {}

        # Yedek anında klasör yoktu (veya boş) — yıkıcı hata değil, atla.
        if meta.get('missing'):
            return RestoreResult(
                ok=True,
                message='atlandı (yedek anında kaynak dizin yoktu)',
                meta={'skipped': True, 'missing': True, 'source': meta.get('source')},
            )
        if not files_dir.exists():
            return RestoreResult(
                ok=True,
                message='atlandı (files/ yok — yedekte dosya yok)',
                meta={'skipped': True, 'files_missing': True},
            )

        dest.mkdir(parents=True, exist_ok=True)
        count = 0
        for path in files_dir.rglob('*'):
            if path.is_dir():
                continue
            rel = path.relative_to(files_dir)
            target = dest / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, target)
            count += 1
        return RestoreResult(ok=True, message=f'{count} dosya geri yüklendi', meta={'files': count})
