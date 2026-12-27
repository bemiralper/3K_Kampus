"""İçerik hash'i (SHA-256) ile tekilleştirilmiş (deduplicated) dosya depolama.

Aynı PDF / görsel / belge birden fazla kez yüklendiğinde veya yüzlerce alıcıya
gönderildiğinde diskte yalnızca bir fiziksel kopya tutulur:
    <prefix>/sha256/<ilk2>/<sha256><uzanti>

Bu yol yapısı `attachment_retention.py` içindeki `_PURGE_PREFIXES` ile tam
uyumludur; aynı dosyayı kullanan yeni bir mesaj/kampanya olduğu sürece
saklama temizliği dosyayı silmez.
"""

from __future__ import annotations

import hashlib
import os
import re
import threading
from pathlib import Path

from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

_SAFE_EXT_RE = re.compile(r'^\.[a-z0-9]{1,10}$')


def _safe_ext(filename: str) -> str:
    ext = os.path.splitext(os.path.basename(filename or ''))[1].lower()
    return ext if _SAFE_EXT_RE.match(ext) else ''


def _normalize_prefix(prefix: str) -> str:
    cleaned = (prefix or '').strip().strip('/')
    if not cleaned:
        raise ValueError('Depolama öneki boş olamaz.')
    return cleaned


def _write_if_missing(storage_key: str, data: bytes) -> str:
    """Hedef yolda dosya yoksa atomik olarak yazar (Django rastgele sonek eklemez)."""
    if default_storage.exists(storage_key):
        return storage_key

    # Yerel dosya sisteminde atomik yazım (eşzamanlı yüklemelerde yarış güvenli).
    if hasattr(default_storage, 'path') and getattr(settings, 'MEDIA_ROOT', None):
        try:
            target = Path(default_storage.path(storage_key))
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                return storage_key
            tmp = target.with_name(f'.{target.name}.{os.getpid()}.{threading.get_ident()}.tmp')
            try:
                tmp.write_bytes(data)
                os.replace(tmp, target)
            finally:
                if tmp.exists():
                    try:
                        tmp.unlink()
                    except OSError:
                        pass
            return storage_key
        except NotImplementedError:
            pass

    # Uzak / özel storage backend fallback (S3 vb.).
    return default_storage.save(storage_key, ContentFile(data))


def save_deduped_bytes(prefix: str, data: bytes, filename: str = '') -> tuple[str, int]:
    """Ham baytları SHA-256 yoluna kaydeder; (storage_key, byte_size) döner."""
    norm_prefix = _normalize_prefix(prefix)
    # Django FileField varsayılan max_length=100 olduğundan 32 karakterlik (128-bit)
    # SHA-256 öneki kullanılır: max ~83 karakter (migration gerektirmez).
    digest = hashlib.sha256(data).hexdigest()[:32]
    ext = _safe_ext(filename)
    storage_key = f'{norm_prefix}/h/{digest[:2]}/{digest}{ext}'
    saved_key = _write_if_missing(storage_key, data)
    return saved_key, len(data)


def save_deduped_upload(prefix: str, uploaded_file, filename: str = '') -> tuple[str, int]:
    """Django UploadedFile nesnesini okuyup SHA-256 yoluna kaydeder."""
    chunks: list[bytes] = []
    if hasattr(uploaded_file, 'seek'):
        uploaded_file.seek(0)
    if hasattr(uploaded_file, 'chunks'):
        for chunk in uploaded_file.chunks():
            chunks.append(chunk)
    else:
        chunks.append(uploaded_file.read())
    data = b''.join(chunks)
    return save_deduped_bytes(prefix, data, filename or getattr(uploaded_file, 'name', ''))
