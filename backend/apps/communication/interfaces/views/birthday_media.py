"""Doğum günü görsel havuzu API."""
from django.core.exceptions import ValidationError
from django.http import FileResponse
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from apps.coaching.services.coach_access import is_resource_admin
from apps.communication.application.birthday_media_service import BirthdayMediaService
from apps.communication.interfaces.sube_context import assert_record_sube_access
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.permissions import (
    CommunicationConfigPermission,
    CommunicationModulePermission,
    user_has_any_permission,
)


def _serialize(asset) -> dict:
    url = f'/api/communication/birthday-media/{asset.id}/file/' if asset.file else ''
    return {
        'id': str(asset.id),
        'original_name': asset.original_name,
        'mime_type': asset.mime_type,
        'file_size': asset.file_size,
        'is_active': asset.is_active,
        'sort_order': asset.sort_order,
        'sube_id': asset.sube_id,
        'url': url,
        'created_at': asset.created_at.isoformat() if asset.created_at else None,
    }


def _gate_birthday_asset(request, kurum_id: int, asset, *, for_write: bool):
    if asset.sube_id is None:
        if for_write and not (
            is_resource_admin(request.user)
            or user_has_any_permission(request.user, 'communication.manage')
        ):
            return Response(
                {'error': 'Kurum geneli doğum günü görseli için yönetim yetkisi gerekir.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        return None
    return assert_record_sube_access(request, kurum_id, asset.sube_id)


class BirthdayMediaListCreateView(CommunicationAPIView):
    # Bildirim şablonları ile aynı: config veya manage
    permission_classes = [CommunicationConfigPermission]
    parser_classes = [MultiPartParser, FormParser]

    def get(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        active_only = request.query_params.get('active_only') in ('1', 'true', 'True')
        assets = list(BirthdayMediaService().list_assets(
            kurum_id, sube_id=sube_id, active_only=active_only,
        ))
        return Response({
            'assets': [_serialize(a) for a in assets],
            'total': len(assets),
        })

    def post(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        upload = request.FILES.get('file')
        if not upload:
            return Response({'error': 'file alanı zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            sort_order = int(request.data.get('sort_order') or 0)
        except (TypeError, ValueError):
            sort_order = 0
        try:
            asset = BirthdayMediaService().upload(
                kurum_id,
                upload,
                sube_id=sube_id,
                uploaded_by_id=request.user.id if request.user.is_authenticated else None,
                sort_order=sort_order,
            )
        except ValidationError as exc:
            msg = '; '.join(exc.messages) if hasattr(exc, 'messages') else str(exc)
            return Response({'error': msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize(asset), status=status.HTTP_201_CREATED)


class BirthdayMediaDetailView(CommunicationAPIView):
    permission_classes = [CommunicationConfigPermission]

    def patch(self, request, asset_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        asset = BirthdayMediaService().get(kurum_id, asset_id)
        if not asset:
            return Response({'error': 'Görsel bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        gate = _gate_birthday_asset(request, kurum_id, asset, for_write=True)
        if gate:
            return gate
        fields = {}
        if 'is_active' in request.data:
            fields['is_active'] = request.data.get('is_active') in (True, 'true', 'True', '1', 1)
        if 'sort_order' in request.data:
            try:
                fields['sort_order'] = int(request.data.get('sort_order'))
            except (TypeError, ValueError):
                return Response({'error': 'sort_order geçersiz.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            asset = BirthdayMediaService().update(asset, **fields)
        except ValidationError as exc:
            msg = '; '.join(exc.messages) if hasattr(exc, 'messages') else str(exc)
            return Response({'error': msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize(asset))

    def delete(self, request, asset_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        asset = BirthdayMediaService().get(kurum_id, asset_id)
        if not asset:
            return Response({'error': 'Görsel bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        gate = _gate_birthday_asset(request, kurum_id, asset, for_write=True)
        if gate:
            return gate
        BirthdayMediaService().delete(asset)
        return Response({'success': True})


class BirthdayMediaFileView(CommunicationAPIView):
    """Nginx internal /media/communication/ arkasındaki doğum günü görselini yetkili olarak sunar."""

    permission_classes = [CommunicationModulePermission]

    def get(self, request, asset_id):
        kurum_id, _sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err
        asset = BirthdayMediaService().get(kurum_id, asset_id)
        if not asset or not asset.file:
            return Response({'error': 'Görsel bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
        gate = _gate_birthday_asset(request, kurum_id, asset, for_write=False)
        if gate:
            return gate
        try:
            fh = asset.file.open('rb')
        except OSError:
            return Response({'error': 'Görsel dosyasına ulaşılamadı.'}, status=status.HTTP_404_NOT_FOUND)
        resp = FileResponse(fh, content_type=asset.mime_type or 'application/octet-stream')
        resp['X-Content-Type-Options'] = 'nosniff'
        resp['Cache-Control'] = 'private, max-age=3600'
        return resp
