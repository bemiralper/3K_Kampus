"""
Session idle timeout — oturum hareketsizlik süresi aşılırsa çıkış.
"""
import time

from django.conf import settings
from django.contrib.auth import logout


SESSION_LAST_ACTIVITY_KEY = '_last_activity'


def _resolve_idle_timeout_seconds() -> int:
    return int(getattr(settings, 'SESSION_IDLE_TIMEOUT_SECONDS', 1800))


def _resolve_student_session_cookie_age() -> int:
    return int(getattr(settings, 'STUDENT_SESSION_COOKIE_AGE', 86400 * 180))


def is_persistent_student_user(user) -> bool:
    """
    Yalnızca saf öğrenci portalı hesaplarını (personel/staff/superuser olmayan) tanır.
    Yönetici, koç, öğretmen ve muhasebe oturumlarının 30 dk güvenlik kilidine asla dokunulmaz.
    """
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if getattr(user, 'is_staff', False) or getattr(user, 'is_superuser', False):
        return False
    try:
        ur = getattr(user, 'user_role', None)
        if ur and ur.role:
            code = (ur.role.code or '').strip().lower()
            if code and code != 'ogrenci':
                return False
            if code == 'ogrenci':
                return True
    except Exception:
        pass
    try:
        from apps.student_portal.auth import is_student_role_user

        return is_student_role_user(user)
    except Exception:
        return False


def ensure_student_persistent_session(request, user=None) -> bool:
    """
    Öğrenci hesabı için oturum süresini kayan 180 gün (STUDENT_SESSION_COOKIE_AGE)
    olarak sabitler. `SESSION_SAVE_EVERY_REQUEST = True` ile her istekte yenilenir.
    """
    target_user = user if user is not None else getattr(request, 'user', None)
    if not is_persistent_student_user(target_user):
        return False
    student_age = _resolve_student_session_cookie_age()
    if student_age > 0 and request.session.get('_session_expiry') != student_age:
        request.session.set_expiry(student_age)
    return True


def _is_exempt_path(path: str) -> bool:
    exempt_prefixes = (
        '/auth/api/login/',
        '/auth/api/logout/',
        '/admin/login/',
    )
    if any(path.startswith(prefix) for prefix in exempt_prefixes):
        return True
    # Uzun süren yedekleme işlemleri — oturum tablosu restore sırasında değişebilir.
    normalized = path.rstrip('/')
    if normalized.endswith('/restore') and '/yedekleme/api/backups/' in path:
        return True
    return False


def _wants_json_response(request) -> bool:
    accept = request.META.get('HTTP_ACCEPT', '')
    if 'application/json' in accept:
        return True
    path = request.path or ''
    return '/api/' in path or path.endswith('/api/me/')


class SessionIdleTimeoutMiddleware:
    """30 dk (varsayılan) işlem yoksa oturumu sonlandır."""

    def __init__(self, get_response):
        self.get_response = get_response
        self.timeout_seconds = _resolve_idle_timeout_seconds()

    def __call__(self, request):
        if (
            request.user.is_authenticated
            and not _is_exempt_path(request.path)
        ):
            # Hayalet modda öğrenci hesabına girildiğinde yöneticinin 30 dk kilidi korunur.
            is_impersonating = bool(request.session.get('_impersonator'))
            # Öğrenci PWA hesapları çıkış yapmadıkça açık kalır (kayan 180 gün);
            # yönetici/personel hesapları için 30 dk hareketsizlik kilidi korunur.
            if not is_impersonating and ensure_student_persistent_session(request):
                return self.get_response(request)

            now = time.time()
            last_activity = request.session.get(SESSION_LAST_ACTIVITY_KEY)

            if last_activity is not None:
                idle_seconds = now - float(last_activity)
                if idle_seconds > self.timeout_seconds:
                    logout(request)
                    try:
                        request.session.flush()
                    except Exception:
                        pass

                    if _wants_json_response(request):
                        from django.http import JsonResponse
                        if request.path.rstrip('/').endswith('/auth/api/me'):
                            return JsonResponse(
                                {
                                    'success': True,
                                    'authenticated': False,
                                    'user': None,
                                    'session_expired': True,
                                    'code': 'session_idle_timeout',
                                },
                                status=200,
                            )
                        return JsonResponse(
                            {
                                'error': 'Oturum süresi doldu. Lütfen tekrar giriş yapın.',
                                'code': 'session_idle_timeout',
                            },
                            status=401,
                        )

            request.session[SESSION_LAST_ACTIVITY_KEY] = now

        return self.get_response(request)
