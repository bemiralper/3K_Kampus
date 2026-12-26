"""
Kampanya ek dosyası yükleme API.
"""
import os

from django.core.exceptions import ValidationError

from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response

from apps.communication.application.attachment_service import (
    ALLOWED_EXTENSIONS,
    AttachmentService,
    IMAGE_EXTENSIONS,
    MAX_BYTES as MAX_ATTACHMENT_BYTES,
    META_MAX_IMAGE_BYTES,
)
from apps.communication.interfaces.sube_context import assert_record_sube_access
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.permissions import CommunicationBulkPermission


class AttachmentUploadView(CommunicationAPIView):
    permission_classes = [CommunicationBulkPermission]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        upload = request.FILES.get('file')
        if not upload:
            return Response({'error': 'file alanı zorunludur.'}, status=status.HTTP_400_BAD_REQUEST)

        ext = os.path.splitext(upload.name)[1].lower()
        if ext not in ALLOWED_EXTENSIONS:
            return Response(
                {'error': f'Desteklenmeyen dosya türü: {ext}'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if ext in IMAGE_EXTENSIONS and upload.size > META_MAX_IMAGE_BYTES:
            return Response({'error': 'Görsel boyutu 5 MB sınırını aşıyor.'}, status=status.HTTP_400_BAD_REQUEST)
        if upload.size > MAX_ATTACHMENT_BYTES:
            return Response(
                {'error': f'Dosya boyutu {MAX_ATTACHMENT_BYTES // (1024 * 1024)} MB sınırını aşıyor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        try:
            attachment = AttachmentService().upload(
                kurum_id,
                upload,
                sube_id=sube_id,
                uploaded_by_id=request.user.id if request.user.is_authenticated else None,
            )
        except ValidationError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        return Response({
            'id': str(attachment.id),
            'original_name': attachment.original_name,
            'mime_type': attachment.mime_type,
            'file_size': attachment.file_size,
            'created_at': attachment.created_at.isoformat(),
        }, status=status.HTTP_201_CREATED)


from django.http import FileResponse
from apps.communication.domain.models import Conversation, MessageAttachment
from apps.communication.application.coach_scope import filter_conversations_for_user


class MessageAttachmentDownloadView(CommunicationAPIView):
    """Kimlik doğrulamalı, sohbet/şube/departman yetki kontrollü mesaj eki indirme."""

    def get(self, request, attachment_id):
        from shared.kurum_access import user_can_access_kurum
        from shared.sube_access import get_allowed_subeler_for_user

        att = (
            MessageAttachment.objects.select_related('message__conversation')
            .filter(id=attachment_id)
            .first()
        )
        if not att or not att.file:
            return Response({'error': 'Dosya bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        conv = att.message.conversation
        kurum_id = conv.kurum_id
        sube_id = conv.sube_id

        # İstek açıkça kurum_id/sube_id gönderdiyse çakışma kontrolü yap
        req_kurum = request.query_params.get('kurum_id') or request.headers.get('X-Kurum-ID')
        if req_kurum:
            try:
                if int(req_kurum) != kurum_id:
                    return Response({'error': 'Dosya bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)
            except (TypeError, ValueError):
                return Response({'error': 'Geçersiz kurum_id.'}, status=status.HTTP_400_BAD_REQUEST)

        if not user_can_access_kurum(request.user, kurum_id):
            return Response({'error': 'Bu dosyaya erişim yetkiniz yok.'}, status=status.HTTP_403_FORBIDDEN)

        if sube_id and not request.user.is_superuser:
            if not get_allowed_subeler_for_user(request.user, kurum_id=kurum_id).filter(id=sube_id).exists():
                return Response({'error': 'Bu dosyaya erişim yetkiniz yok.'}, status=status.HTTP_403_FORBIDDEN)

        allowed = filter_conversations_for_user(
            Conversation.objects.filter(id=conv.id, kurum_id=kurum_id),
            request.user,
        )
        if not allowed.exists():
            return Response({'error': 'Bu dosyaya erişim yetkiniz yok.'}, status=status.HTTP_403_FORBIDDEN)

        safe_name = os.path.basename(att.original_name or att.file.name or 'dosya').replace('"', '')
        mime = (att.mime_type or '').lower().split(';')[0].strip()
        want_inline = (request.query_params.get('inline') or '').strip() in ('1', 'true', 'yes')
        safe_inline = mime in (
            'application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif',
        )
        as_attachment = not (want_inline and safe_inline)
        resp = FileResponse(att.file.open('rb'), as_attachment=as_attachment, filename=safe_name)
        resp['Content-Type'] = mime or 'application/octet-stream'
        resp['X-Content-Type-Options'] = 'nosniff'
        resp['Cache-Control'] = 'private, max-age=300'
        return resp


class AttachmentDetailView(CommunicationAPIView):
    permission_classes = [CommunicationBulkPermission]

    def get(self, request, attachment_id):
        kurum_id, sube_id, err = resolve_kurum_and_sube(request)
        if err:
            return err

        attachment = AttachmentService().get(kurum_id, attachment_id, sube_id=sube_id)
        if not attachment:
            return Response({'error': 'Ek bulunamadı.'}, status=status.HTTP_404_NOT_FOUND)

        gate = assert_record_sube_access(request, kurum_id, attachment.sube_id)
        if gate:
            return gate

        return Response({
            'id': str(attachment.id),
            'original_name': attachment.original_name,
            'mime_type': attachment.mime_type,
            'file_size': attachment.file_size,
            'created_at': attachment.created_at.isoformat(),
        })
