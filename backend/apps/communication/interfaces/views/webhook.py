"""
Meta WhatsApp webhook endpoint — auth dışı, CSRF exempt.

İmza doğrulaması hesap bazlıdır: payload'daki `phone_number_id` ile hat bulunur,
o hattın `app_secret_encrypted` değeri kullanılır; boşsa global
`WHATSAPP_APP_SECRET`. Hiç secret yoksa istek reddedilir (W-01). Geçersiz
imzalı istek yalnız loglanır; veritabanına yazılmaz (W-02). Doğrulanan
payload Celery varsa arka planda işlenir (B-03).
"""
from __future__ import annotations

import hmac
import json
import logging

from django.conf import settings
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from apps.communication.application.inbound_processor import InboundProcessor
from apps.communication.infrastructure.repository import ChannelConfigRepository

logger = logging.getLogger(__name__)


def _verify_webhook_token(token: str) -> bool:
    if not token:
        return False
    expected = settings.WHATSAPP_VERIFY_TOKEN or ''
    if expected and hmac.compare_digest(token, expected):
        return True
    return ChannelConfigRepository.verify_token_exists(token)


def _payload_phone_number_ids(payload: dict) -> list[str]:
    ids: list[str] = []
    entries = payload.get('entry')
    if not isinstance(entries, list):
        return ids
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        changes = entry.get('changes')
        if not isinstance(changes, list):
            continue
        for change in changes:
            if not isinstance(change, dict):
                continue
            value = change.get('value')
            if not isinstance(value, dict):
                continue
            metadata = value.get('metadata')
            if not isinstance(metadata, dict):
                continue
            pn = metadata.get('phone_number_id')
            if pn and str(pn) not in ids:
                ids.append(str(pn))
    return ids


def _candidate_secrets(payload: dict) -> tuple[list[str], str | None]:
    """
    Her `phone_number_id` için tekil app secret çözer.

    - Hattın kendi `app_secret_encrypted` değeri varsa SADECE o kullanılır (global
      secret eklenmez; aksi halde tek hesaplı webhook'larda `len(secrets) == 2` ile
      yanlış 403 "Ambiguous multi-account webhook batch" hatası oluşuyordu).
    - Hattın şifreli secret'ı çözülemiyorsa fail-closed hata döner; global secret'a
      sessizce düşülmez.
    - `phone_number_id` yoksa veya hatta özel secret tanımlı değilse global
      `WHATSAPP_APP_SECRET` kullanılır.
    """
    from apps.communication.application.token_crypto import decrypt_access_token

    secrets: list[str] = []
    phone_ids = _payload_phone_number_ids(payload)
    use_account_secret = getattr(settings, 'COMMUNICATION_WEBHOOK_ACCOUNT_SECRET', True)
    global_secret = settings.WHATSAPP_APP_SECRET or ''

    if use_account_secret and phone_ids:
        for pn in phone_ids:
            cfg = ChannelConfigRepository.get_by_phone_number_id(pn)
            if cfg is not None and cfg.app_secret_encrypted:
                secret = decrypt_access_token(cfg.app_secret_encrypted)
                if not secret:
                    logger.error(
                        'webhook: hesap app_secret çözülemedi phone_number_id=%s cfg_id=%s',
                        pn, cfg.id,
                    )
                    return [], 'Account webhook secret could not be decrypted'
                if secret not in secrets:
                    secrets.append(secret)
            elif global_secret and global_secret not in secrets:
                secrets.append(global_secret)
        return secrets, None

    if global_secret:
        secrets.append(global_secret)
    return secrets, None


def _signature_valid(processor: InboundProcessor, body: bytes, signature: str, secrets: list[str]) -> bool:
    return any(processor.verify_signature(body, signature, secret) for secret in secrets)


def _webhook_secret_required() -> bool:
    """Secret'sız kabul yalnız DEBUG/test ortamında (dev)."""
    if getattr(settings, 'COMMUNICATION_WEBHOOK_ALLOW_UNSIGNED', None) is not None:
        return not settings.COMMUNICATION_WEBHOOK_ALLOW_UNSIGNED
    return not getattr(settings, 'DEBUG', False)


@csrf_exempt
@require_http_methods(['GET', 'POST'])
def whatsapp_webhook_view(request):
    processor = InboundProcessor()

    if request.method == 'GET':
        mode = request.GET.get('hub.mode', '')
        token = request.GET.get('hub.verify_token', '')
        challenge = request.GET.get('hub.challenge', '')
        if mode == 'subscribe' and _verify_webhook_token(token):
            return HttpResponse(challenge, content_type='text/plain')
        return HttpResponse('Forbidden', status=403)

    try:
        raw_body = request.body.decode('utf-8') if request.body else '{}'
    except UnicodeDecodeError:
        return JsonResponse({'error': 'Invalid encoding'}, status=400)
    try:
        payload = json.loads(raw_body) if raw_body else {}
    except json.JSONDecodeError:
        return JsonResponse({'error': 'Invalid JSON'}, status=400)
    if not isinstance(payload, dict):
        return JsonResponse({'error': 'Invalid payload'}, status=400)

    signature = request.headers.get('X-Hub-Signature-256', '')
    secrets, secret_err = _candidate_secrets(payload)

    if secret_err:
        return JsonResponse({'error': secret_err}, status=403)

    if not secrets:
        if _webhook_secret_required():
            logger.error('webhook: app secret tanımlı değil, istek reddedildi')
            return JsonResponse({'error': 'Webhook secret not configured'}, status=403)
        signature_valid = True
    elif len(secrets) > 1:
        logger.warning(
            'webhook: çoklu app secret içeren batch payload reddedildi phone_number_ids=%s',
            _payload_phone_number_ids(payload),
        )
        return JsonResponse({'error': 'Ambiguous multi-account webhook batch'}, status=403)
    else:
        signature_valid = _signature_valid(processor, request.body, signature, secrets)

    if not signature_valid:
        # Geçersiz imza DB'ye yazılmaz — sahte istek log tablolarını şişirmesin (W-02)
        logger.warning(
            'webhook: geçersiz imza phone_number_ids=%s', _payload_phone_number_ids(payload),
        )
        return JsonResponse({'error': 'Invalid signature'}, status=403)

    from apps.communication.application.celery_dispatch import dispatch_process_webhook

    queued = dispatch_process_webhook(payload, raw_body)
    if queued:
        return JsonResponse({'success': True, 'accepted': True})

    result = processor.process_webhook(payload, signature_valid=True, raw_body=raw_body)
    return JsonResponse({'success': True, **result})
