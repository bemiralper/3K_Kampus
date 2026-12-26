"""
Access token Fernet encryption for CommunicationChannelConfig.
"""
from __future__ import annotations

import logging
from functools import lru_cache

from django.conf import settings

logger = logging.getLogger(__name__)


@lru_cache(maxsize=8)
def _build_fernet(raw_key: str):
    from cryptography.fernet import Fernet, MultiFernet

    keys = [k.strip() for k in raw_key.split(',') if k.strip()]
    if not keys:
        return None
    if len(keys) == 1:
        return Fernet(keys[0].encode('utf-8'))
    return MultiFernet([Fernet(k.encode('utf-8')) for k in keys])


def _get_fernet():
    key = getattr(settings, 'COMMUNICATION_TOKEN_ENCRYPTION_KEY', '') or ''
    if isinstance(key, bytes):
        key = key.decode('utf-8')
    if not key.strip():
        return None
    try:
        return _build_fernet(key)
    except ImportError:
        logger.warning('cryptography package missing — tokens stored as plaintext')
        return None
    except ValueError:
        logger.error('Invalid COMMUNICATION_TOKEN_ENCRYPTION_KEY format')
        return None


def encrypt_access_token(plaintext: str) -> str:
    if not plaintext:
        return ''
    fernet = _get_fernet()
    if not fernet:
        return plaintext
    return fernet.encrypt(plaintext.encode('utf-8')).decode('utf-8')


def decrypt_access_token(stored: str) -> str:
    if not stored:
        return ''
    fernet = _get_fernet()
    if not fernet:
        return stored
    try:
        return fernet.decrypt(stored.encode('utf-8')).decode('utf-8')
    except Exception:
        # Gerçek şifreli Fernet metni bozuksa ham ciphertext'i Bearer token olarak sızdırma
        if stored.startswith('gAAAAA'):
            logger.error('Failed to decrypt Fernet WhatsApp access token — check encryption key')
            return ''
        # Backward compatibility: legacy plaintext tokens
        return stored
