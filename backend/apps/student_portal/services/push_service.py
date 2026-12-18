"""
Öğrenci Portalı — Standartlara Tam Uyumlu PWA Web Push Servisi (RFC 8291 + RFC 8292).

- Ek pip bağımlılığı gerektirmez: yalnızca mevcut `cryptography` ve Python standart kütüphanesini kullanır.
- Apple Web Push (iOS/iPadOS 16.4+ PWA), Google FCM (Chrome/Android/Edge) ve Mozilla Autopush ile tam uyumludur.
- VAPID anahtarları ortam değişkeninden (`WEBPUSH_VAPID_PUBLIC_KEY` / `WEBPUSH_VAPID_PRIVATE_KEY`) okunabilir;
  tanımlı değilse ilk kullanımda otomatik üretilip `StudentPushVapidConfig` tablosunda kalıcı saklanır.
- HTTP 404/410 (süresi dolmuş abonelik) veya ardışık 5 hata durumunda abonelik otomatik pasifleştirilir.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import os
import struct
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings
from django.db import IntegrityError, close_old_connections, transaction
from django.utils import timezone

from ..auth import StudentPortalError
from ..models import StudentPortalAccount, StudentPushSubscription, StudentPushVapidConfig

logger = logging.getLogger(__name__)

DEFAULT_PUSH_CATEGORIES = {
    'coach_chat': True,
    'homework': True,
    'exam': True,
    'announcements': True,
    'streak_reminder': True,
}

PUSH_CATEGORY_META = (
    ('coach_chat', 'Koç Mesajları', 'Koçun sohbetten yeni mesaj gönderdiğinde anında bildir.'),
    ('homework', 'Ödev Atama & Kontrol', 'Yeni koç ödevi atandığında veya ödev kontrolü tamamlandığında bildir.'),
    ('exam', 'Deneme Sınavı & Karne', 'Deneme sınavı bilgisi, sonuç veya karne PDF paylaşıldığında bildir.'),
    ('announcements', 'Kampüs Duyuruları', 'Kurum duyurusu, ders notu veya önemli bilgilendirmelerde bildir.'),
    ('streak_reminder', 'Seri Koruma Hatırlatması', 'Çalışma serin kırılma riskindeyken akşam nazik hatırlatma gönder.'),
)

_VAPID_CACHE: dict[str, object] = {}


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii')


def _b64url_decode(data: str) -> bytes:
    cleaned = (data or '').strip()
    padding = '=' * ((4 - len(cleaned) % 4) % 4)
    return base64.urlsafe_b64decode(cleaned + padding)


def _hkdf_extract(salt: bytes, ikm: bytes) -> bytes:
    return hmac.new(salt, ikm, hashlib.sha256).digest()


def _hkdf_expand(prk: bytes, info: bytes, length: int) -> bytes:
    # RFC 5869 HKDF-Expand (Web Push'ta length <= 32 byte -> tek tur yeterli)
    out = b''
    prev = b''
    counter = 1
    while len(out) < length:
        prev = hmac.new(prk, prev + info + bytes([counter]), hashlib.sha256).digest()
        out += prev
        counter += 1
    return out[:length]


def _generate_vapid_keypair() -> tuple[str, str]:
    private_key = ec.generate_private_key(ec.SECP256R1())
    pub_bytes = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )
    priv_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode('ascii')
    return _b64url_encode(pub_bytes), priv_pem


def get_or_create_vapid_keys() -> tuple[str, ec.EllipticCurvePrivateKey, str]:
    """
    Aktif VAPID (public_b64url, private_key_obj, subject) üçlüsünü döndürür.
    Öncelik: Django settings / ortam değişkenleri -> Veritabanı singleton kaydı -> Otomatik üretim.
    """
    env_pub = (
        getattr(settings, 'WEBPUSH_VAPID_PUBLIC_KEY', None)
        or os.environ.get('WEBPUSH_VAPID_PUBLIC_KEY', '')
    ).strip()
    env_priv = (
        getattr(settings, 'WEBPUSH_VAPID_PRIVATE_KEY', None)
        or os.environ.get('WEBPUSH_VAPID_PRIVATE_KEY', '')
    ).strip()
    env_sub = (
        getattr(settings, 'WEBPUSH_VAPID_SUBJECT', None)
        or os.environ.get('WEBPUSH_VAPID_SUBJECT', '')
        or 'mailto:bildirim@3kkampus.com'
    ).strip()

    if env_pub and env_priv:
        cache_key = f'env:{env_pub}'
        cached = _VAPID_CACHE.get(cache_key)
        if cached is not None:
            return cached  # type: ignore[return-value]
        pem_text = env_priv.replace('\\n', '\n')
        priv_obj = serialization.load_pem_private_key(pem_text.encode('ascii'), password=None)
        result = (env_pub, priv_obj, env_sub)
        _VAPID_CACHE[cache_key] = result
        return result

    cached_db = _VAPID_CACHE.get('db:default')
    if cached_db is not None:
        return cached_db  # type: ignore[return-value]

    cfg = StudentPushVapidConfig.objects.filter(singleton_key='default').first()
    if cfg is None:
        pub_b64, priv_pem = _generate_vapid_keypair()
        try:
            cfg = StudentPushVapidConfig.objects.create(
                singleton_key='default',
                public_key=pub_b64,
                private_key_pem=priv_pem,
                subject=env_sub,
            )
        except IntegrityError:
            cfg = StudentPushVapidConfig.objects.get(singleton_key='default')

    priv_obj = serialization.load_pem_private_key(cfg.private_key_pem.encode('ascii'), password=None)
    result = (cfg.public_key, priv_obj, cfg.subject or env_sub)
    _VAPID_CACHE['db:default'] = result
    return result


def build_vapid_authorization(endpoint: str, private_key: ec.EllipticCurvePrivateKey, public_b64: str, subject: str) -> str:
    """RFC 8292 ES256 VAPID Authorization başlığını üretir."""
    parsed = urlparse(endpoint)
    aud = f'{parsed.scheme}://{parsed.netloc}'
    header_b64 = _b64url_encode(json.dumps({'typ': 'JWT', 'alg': 'ES256'}, separators=(',', ':')).encode('utf-8'))
    payload_b64 = _b64url_encode(
        json.dumps(
            {
                'aud': aud,
                'exp': int(time.time()) + 43200,  # 12 saat
                'sub': subject,
            },
            separators=(',', ':'),
        ).encode('utf-8')
    )
    signing_input = f'{header_b64}.{payload_b64}'.encode('ascii')
    der_sig = private_key.sign(signing_input, ec.ECDSA(hashes.SHA256()))
    r, s = decode_dss_signature(der_sig)
    raw_sig = r.to_bytes(32, 'big') + s.to_bytes(32, 'big')
    jwt_token = f'{header_b64}.{payload_b64}.{_b64url_encode(raw_sig)}'
    return f'vapid t={jwt_token}, k={public_b64}'


def encrypt_webpush_payload(payload_bytes: bytes, p256dh_b64: str, auth_b64: str) -> bytes:
    """
    RFC 8291 (`aes128gcm` içerik kodlaması) ile Web Push yükünü şifreler.
    86 baytlık başlık (`salt(16) || rs(4) || idlen(1) || keyid(65)`) + AES-128-GCM şifreli gövde döner.
    """
    ua_pub_bytes = _b64url_decode(p256dh_b64)
    auth_secret = _b64url_decode(auth_b64)
    if len(ua_pub_bytes) != 65 or ua_pub_bytes[0] != 0x04:
        raise ValueError('Geçersiz p256dh anahtarı (65 bayt sıkıştırılmamış P-256 bekleniyor).')
    if len(auth_secret) != 16:
        raise ValueError('Geçersiz auth gizli anahtarı (16 bayt bekleniyor).')

    ua_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ua_pub_bytes)
    as_priv = ec.generate_private_key(ec.SECP256R1())
    as_pub_bytes = as_priv.public_key().public_bytes(
        encoding=serialization.Encoding.X962,
        format=serialization.PublicFormat.UncompressedPoint,
    )

    ecdh_secret = as_priv.exchange(ec.ECDH(), ua_pub)
    prk_key = _hkdf_extract(auth_secret, ecdh_secret)
    key_info = b'WebPush: info\x00' + ua_pub_bytes + as_pub_bytes
    ikm = _hkdf_expand(prk_key, key_info, 32)

    salt = os.urandom(16)
    prk = _hkdf_extract(salt, ikm)
    cek = _hkdf_expand(prk, b'Content-Encoding: aes128gcm\x00', 16)
    nonce = _hkdf_expand(prk, b'Content-Encoding: nonce\x00', 12)

    # RFC 8188: son kayıt sınırlayıcı baytı 0x02
    padded = payload_bytes + b'\x02'
    ciphertext = AESGCM(cek).encrypt(nonce, padded, None)

    header = salt + struct.pack('!I', 4096) + bytes([len(as_pub_bytes)]) + as_pub_bytes
    return header + ciphertext


def _resolve_push_categories(account: StudentPortalAccount | None) -> dict[str, bool]:
    prefs = account.preferences if (account and isinstance(account.preferences, dict)) else {}
    saved = prefs.get('push_categories') if isinstance(prefs.get('push_categories'), dict) else {}
    return {
        code: bool(saved.get(code, default_val))
        for code, default_val in DEFAULT_PUSH_CATEGORIES.items()
    }


def _endpoint_hash(endpoint: str) -> str:
    return hashlib.sha256(endpoint.strip().encode('utf-8')).hexdigest()


def _infer_device_label(user_agent: str, explicit_label: str = '') -> str:
    clean = (explicit_label or '').strip()[:120]
    if clean:
        return clean
    ua = (user_agent or '').lower()
    if 'ipad' in ua:
        return 'iPad'
    if 'iphone' in ua:
        return 'iPhone'
    if 'android' in ua:
        return 'Android Cihaz'
    if 'mac os' in ua or 'macintosh' in ua:
        return 'Mac Tarayıcı'
    if 'windows' in ua:
        return 'Windows Tarayıcı'
    return 'Web Tarayıcı'


def _serialize_subscription(sub: StudentPushSubscription) -> dict:
    return {
        'id': sub.id,
        'endpoint': sub.endpoint,
        'device_label': sub.device_label or 'Cihaz',
        'is_active': sub.is_active,
        'last_pushed_at': sub.last_pushed_at.isoformat() if sub.last_pushed_at else None,
        'created_at': sub.created_at.isoformat() if sub.created_at else None,
    }


def get_student_push_status(scope: dict) -> dict:
    account: StudentPortalAccount = scope['account']
    pub_b64, _, _ = get_or_create_vapid_keys()
    subs = list(
        StudentPushSubscription.objects.filter(
            account_id=account.id,
            is_active=True,
        ).order_by('-updated_at', '-id')
    )
    cats = _resolve_push_categories(account)
    return {
        'vapid_public_key': pub_b64,
        'active_device_count': len(subs),
        'categories': cats,
        'category_items': [
            {
                'code': code,
                'label': label,
                'description': desc,
                'enabled': cats.get(code, True),
            }
            for code, label, desc in PUSH_CATEGORY_META
        ],
        'subscriptions': [_serialize_subscription(s) for s in subs],
    }


def register_push_subscription(
    scope: dict,
    *,
    endpoint: str,
    p256dh: str,
    auth: str,
    device_label: str = '',
    user_agent: str = '',
) -> dict:
    ep = (endpoint or '').strip()
    p256 = (p256dh or '').strip()
    auth_key = (auth or '').strip()

    parsed = urlparse(ep)
    if parsed.scheme not in ('https', 'http') or not parsed.netloc:
        raise StudentPortalError('validation_error', 'Geçerli bir Web Push endpoint adresi gerekli.', 400)
    try:
        pub_raw = _b64url_decode(p256)
        auth_raw = _b64url_decode(auth_key)
        if len(pub_raw) != 65 or pub_raw[0] != 0x04 or len(auth_raw) != 16:
            raise ValueError('invalid key length')
    except Exception:
        raise StudentPortalError('validation_error', 'Web Push şifreleme anahtarları geçersiz.', 400)

    account: StudentPortalAccount = scope['account']
    ogrenci = scope['ogrenci']
    ep_hash = _endpoint_hash(ep)
    label = _infer_device_label(user_agent, device_label)

    StudentPushSubscription.objects.update_or_create(
        endpoint_hash=ep_hash,
        defaults={
            'account': account,
            'student': ogrenci,
            'kurum_id': scope['kurum_id'],
            'endpoint': ep,
            'p256dh': p256,
            'auth': auth_key,
            'device_label': label,
            'user_agent': (user_agent or '')[:255],
            'is_active': True,
            'failure_count': 0,
            'last_error': '',
        },
    )
    return get_student_push_status(scope)


def unregister_push_subscription(
    scope: dict,
    *,
    endpoint: str | None = None,
    subscription_id: int | None = None,
) -> dict:
    account: StudentPortalAccount = scope['account']
    qs = StudentPushSubscription.objects.filter(account_id=account.id)
    if subscription_id is not None:
        qs.filter(pk=subscription_id).delete()
    elif endpoint:
        qs.filter(endpoint_hash=_endpoint_hash(endpoint)).delete()
    return get_student_push_status(scope)


def update_push_preferences(scope: dict, categories: dict) -> dict:
    account: StudentPortalAccount = scope['account']
    if not isinstance(categories, dict):
        raise StudentPortalError('validation_error', 'Bildirim tercihleri nesne olmalıdır.', 400)
    current = _resolve_push_categories(account)
    for code in DEFAULT_PUSH_CATEGORIES:
        if code in categories:
            current[code] = bool(categories[code])
    prefs = dict(account.preferences) if isinstance(account.preferences, dict) else {}
    prefs['push_categories'] = current
    account.preferences = prefs
    account.save(update_fields=['preferences', 'updated_at'])
    return get_student_push_status(scope)


def send_webpush_to_subscription(
    sub: StudentPushSubscription,
    payload: dict,
    *,
    ttl: int = 86400,
    urgency: str = 'normal',
    timeout: float = 8.0,
) -> dict:
    """Tek bir push aboneliğine şifreli RFC 8291 Web Push isteği gönderir."""
    pub_b64, priv_key, subject = get_or_create_vapid_keys()
    body_bytes = json.dumps(payload, ensure_ascii=False).encode('utf-8')
    encrypted = encrypt_webpush_payload(body_bytes, sub.p256dh, sub.auth)
    auth_header = build_vapid_authorization(sub.endpoint, priv_key, pub_b64, subject)

    req = Request(
        sub.endpoint,
        data=encrypted,
        method='POST',
        headers={
            'Content-Type': 'application/octet-stream',
            'Content-Encoding': 'aes128gcm',
            'TTL': str(max(60, int(ttl))),
            'Urgency': urgency,
            'Authorization': auth_header,
        },
    )

    now = timezone.now()
    try:
        with urlopen(req, timeout=timeout) as resp:
            status_code = getattr(resp, 'status', 201)
            StudentPushSubscription.objects.filter(pk=sub.pk).update(
                failure_count=0,
                last_error='',
                last_pushed_at=now,
                updated_at=now,
            )
            return {'ok': True, 'status': status_code, 'subscription_id': sub.id}
    except HTTPError as exc:
        code = int(getattr(exc, 'code', 0) or 0)
        err_msg = f'HTTP {code}'
        new_fail = (sub.failure_count or 0) + 1
        # 404/410: tarayıcı aboneliği kalıcı olarak iptal etti; anında pasifleştir.
        # Geçici 429/5xx hatalarında aboneliği hemen öldürme (ardışık 20 hataya kadar bekle).
        deactivate = code in (404, 410) or new_fail >= 20
        StudentPushSubscription.objects.filter(pk=sub.pk).update(
            failure_count=new_fail,
            last_error=err_msg[:255],
            is_active=not deactivate,
            updated_at=now,
        )
        logger.info('Web Push HTTP %s for sub=%s (deactivated=%s)', code, sub.id, deactivate)
        return {'ok': False, 'status': code, 'error': err_msg, 'deactivated': deactivate, 'subscription_id': sub.id}
    except (URLError, TimeoutError, OSError) as exc:
        err_msg = str(exc)[:240]
        new_fail = (sub.failure_count or 0) + 1
        deactivate = new_fail >= 20
        StudentPushSubscription.objects.filter(pk=sub.pk).update(
            failure_count=new_fail,
            last_error=err_msg,
            is_active=not deactivate,
            updated_at=now,
        )
        logger.warning('Web Push network error for sub=%s: %s', sub.id, err_msg)
        return {'ok': False, 'status': 0, 'error': err_msg, 'deactivated': deactivate, 'subscription_id': sub.id}


def _deliver_to_student_sync(student_id: int, category: str, payload: dict, *, urgency: str = 'normal') -> list[dict]:
    account = (
        StudentPortalAccount.objects.filter(ogrenci_id=student_id, is_enabled=True)
        .only('id', 'preferences')
        .first()
    )
    if account is None:
        return []
    if category != 'test':
        cats = _resolve_push_categories(account)
        if not cats.get(category, True):
            return []

    subs = list(
        StudentPushSubscription.objects.filter(
            account_id=account.id,
            is_active=True,
        )
    )
    if not subs:
        return []

    results = []
    for sub in subs:
        results.append(send_webpush_to_subscription(sub, payload, urgency=urgency))
    return results


def dispatch_push_to_student(
    student_id: int,
    *,
    category: str,
    title: str,
    body: str,
    url: str = '/ogrenci',
    tag: str | None = None,
    urgency: str = 'normal',
    async_dispatch: bool = True,
) -> list[dict]:
    """
    Öğrencinin tüm aktif PWA cihazlarına Web Push gönderir.
    Varsayılan olarak `transaction.on_commit` sonrası arka plan thread'inde çalışır
    (HTTP yanıtlarını yavaşlatmaz ve hata fırlatmaz).
    """
    payload = {
        'title': (title or '3K Kampüs')[:90],
        'body': (body or '')[:220],
        'url': url if url.startswith('/') else '/ogrenci',
        'tag': tag or f'3k-{category}-{student_id}',
        'category': category,
        'icon': '/icons/student-192.png',
        'badge': '/icons/student-192.png',
    }

    if not async_dispatch:
        return _deliver_to_student_sync(student_id, category, payload, urgency=urgency)

    # Aktif abonelik yoksa hiç arka plan thread'i açmadan sıfır maliyetle çık
    if not StudentPushSubscription.objects.filter(student_id=student_id, is_active=True).exists():
        return []

    def _run_bg():
        close_old_connections()
        try:
            _deliver_to_student_sync(student_id, category, payload, urgency=urgency)
        except Exception:
            logger.exception('Unexpected Web Push background dispatch error for student=%s', student_id)
        finally:
            close_old_connections()

    def _schedule():
        t = threading.Thread(target=_run_bg, name=f'sp-webpush-{student_id}', daemon=True)
        t.start()

    try:
        transaction.on_commit(_schedule)
    except Exception:
        _schedule()
    return []


def send_test_push_to_student(scope: dict) -> dict:
    account: StudentPortalAccount = scope['account']
    subs = list(
        StudentPushSubscription.objects.filter(account_id=account.id, is_active=True)
    )
    if not subs:
        raise StudentPortalError(
            'no_subscription',
            'Kayıtlı aktif bir bildirim cihazı bulunamadı. Önce bu cihazda bildirimleri aç.',
            400,
        )
    payload = {
        'title': '3K Kampüs · Bildirimler Aktif',
        'body': f"Harika {scope['ogrenci'].ad}! Koç mesajları, ödevler ve deneme sonuçları artık anında burada.",
        'url': '/ogrenci/profil',
        'tag': f'3k-test-{account.id}',
        'category': 'test',
        'icon': '/icons/student-192.png',
        'badge': '/icons/student-192.png',
    }
    results = [send_webpush_to_subscription(s, payload, urgency='high') for s in subs]
    sent_count = sum(1 for r in results if r.get('ok'))
    failed_count = len(results) - sent_count
    return {
        'sent_count': sent_count,
        'failed_count': failed_count,
        'results': results,
        'status': get_student_push_status(scope),
    }
