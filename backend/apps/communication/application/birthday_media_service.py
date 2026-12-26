"""Doğum günü görsel havuzu CRUD."""
from __future__ import annotations

import mimetypes
import os

from django.core.exceptions import ValidationError
from django.db.models import Q

from apps.communication.domain.models import BirthdayMediaAsset

ALLOWED_EXTENSIONS = {'.png', '.jpg', '.jpeg', '.webp'}
MAX_BYTES = 5 * 1024 * 1024


def _detect_image_mime(upload) -> str | None:
    """Dosya içeriğinin ilk baytlarından gerçek görsel MIME türünü doğrular."""
    pos = None
    try:
        if hasattr(upload, 'tell'):
            pos = upload.tell()
        if hasattr(upload, 'seek'):
            upload.seek(0)
        head = upload.read(16) or b''
    finally:
        if hasattr(upload, 'seek'):
            upload.seek(pos or 0)
    if head.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image/png'
    if head.startswith(b'\xff\xd8\xff'):
        return 'image/jpeg'
    if len(head) >= 12 and head[:4] == b'RIFF' and head[8:12] == b'WEBP':
        return 'image/webp'
    return None


class BirthdayMediaService:
    def list_assets(self, kurum_id: int, *, sube_id: int | None = None, active_only: bool = False):
        qs = BirthdayMediaAsset.objects.filter(kurum_id=kurum_id)
        if sube_id is not None:
            qs = qs.filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True))
        if active_only:
            qs = qs.filter(is_active=True)
        return qs.order_by('sort_order', '-created_at')

    def get(self, kurum_id: int, asset_id) -> BirthdayMediaAsset | None:
        return BirthdayMediaAsset.objects.filter(kurum_id=kurum_id, id=asset_id).first()

    def upload(
        self,
        kurum_id: int,
        upload,
        *,
        sube_id: int | None = None,
        uploaded_by_id: int | None = None,
        sort_order: int = 0,
    ) -> BirthdayMediaAsset:
        if not upload:
            raise ValidationError('Dosya zorunludur.')
        if not upload.size:
            raise ValidationError('Dosya boş olamaz.')
        if upload.size > MAX_BYTES:
            raise ValidationError('Görsel en fazla 5 MB olabilir.')
        safe_name = os.path.basename(upload.name or 'birthday.jpg')
        ext = os.path.splitext(safe_name)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise ValidationError(
                f'Desteklenmeyen dosya türü ({ext or "bilinmiyor"}). '
                'PNG, JPG veya WEBP yükleyin (HEIC desteklenmez).',
            )
        detected_mime = _detect_image_mime(upload)
        if not detected_mime:
            raise ValidationError(
                'Dosya içeriği geçerli bir PNG, JPG veya WEBP görseli değil.',
            )
        if sort_order < 0:
            raise ValidationError('Sıralama değeri negatif olamaz.')

        mime = detected_mime or mimetypes.guess_type(safe_name)[0] or 'application/octet-stream'
        asset = BirthdayMediaAsset(
            kurum_id=kurum_id,
            sube_id=sube_id,
            original_name=safe_name[:255],
            mime_type=mime,
            file_size=int(upload.size or 0),
            sort_order=sort_order,
            created_by_id=uploaded_by_id,
            is_active=True,
        )
        asset.file.save(safe_name, upload, save=True)
        return asset

    def update(self, asset: BirthdayMediaAsset, **fields) -> BirthdayMediaAsset:
        if 'sort_order' in fields and fields['sort_order'] is not None and int(fields['sort_order']) < 0:
            raise ValidationError('Sıralama değeri negatif olamaz.')
        allowed = {'is_active', 'sort_order', 'sube_id'}
        for key, value in fields.items():
            if key in allowed:
                setattr(asset, key, value)
        asset.save()
        return asset

    def delete(self, asset: BirthdayMediaAsset) -> None:
        from django.db import transaction

        storage = asset.file.storage if asset.file else None
        file_name = asset.file.name if asset.file else ''
        asset.delete()
        if storage and file_name:
            transaction.on_commit(lambda: storage.delete(file_name))
