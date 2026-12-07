"""
E-posta kanal stub — sağlayıcı yapılandırılmadı.
"""
from __future__ import annotations

from typing import Any

from apps.communication.domain.enums import Channel
from apps.communication.infrastructure.channels.base import BaseChannelClient


class EmailStubClient(BaseChannelClient):
    channel = Channel.EMAIL
    unavailable_reason = 'E-posta sağlayıcısı yapılandırılmadı.'

    def send_text(
        self, kurum_id: int, to_e164: str, text: str, *, context_message_id: str | None = None,
    ) -> dict[str, Any]:
        return {'success': False, 'stub': True, 'error': self.unavailable_reason}

    def test_connection(self, kurum_id: int) -> dict[str, Any]:
        return {
            'success': False,
            'configured': False,
            'stub': True,
            'message': self.unavailable_reason,
        }
