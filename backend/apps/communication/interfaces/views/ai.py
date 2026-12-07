from rest_framework import status
from rest_framework.response import Response

from apps.communication.interfaces.views._context import resolve_kurum_and_sube
from apps.communication.interfaces.views.base import CommunicationAPIView
from apps.communication.permissions import CommunicationManagePermission


class AiSuggestReplyView(CommunicationAPIView):
    permission_classes = [CommunicationManagePermission]

    def post(self, request):
        _, _, error = resolve_kurum_and_sube(request)
        if error:
            return error
        return Response(
            {'error': 'AI asistan için sağlayıcı yapılandırılmadı.'},
            status=status.HTTP_501_NOT_IMPLEMENTED,
        )
