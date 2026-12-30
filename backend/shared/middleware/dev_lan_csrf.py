"""
DEBUG ortamında yerel ağ (LAN) Origin adreslerini CSRF origin kontrolünde kabul eder.

Django 4.2 CsrfViewMiddleware.allowed_origins_exact bir @cached_property olduğu için
settings.CSRF_TRUSTED_ORIGINS listesini istek sırasında değiştirmek ilk istekten sonra
etkisiz kalır (örn. localhost sonrası http://192.168.0.15:3000 403 döner).
Bu sınıf CsrfViewMiddleware alt sınıfı olarak yalnızca development.py içinde kullanılır.
"""
import re

from django.conf import settings
from django.middleware.csrf import CsrfViewMiddleware

_PRIVATE_NETWORK_ORIGIN = re.compile(
    r'^https?://'
    r'(localhost|127\.0\.0\.1|\[::1\]|'
    r'192\.168\.\d{1,3}\.\d{1,3}|'
    r'10\.\d{1,3}\.\d{1,3}\.\d{1,3}|'
    r'172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})'
    r'(:\d+)?$'
)


class DevLanCsrfViewMiddleware(CsrfViewMiddleware):
    def _origin_verified(self, request):
        if super()._origin_verified(request):
            return True
        if not settings.DEBUG:
            return False
        origin = request.META.get('HTTP_ORIGIN', '')
        return bool(origin and _PRIVATE_NETWORK_ORIGIN.match(origin))
