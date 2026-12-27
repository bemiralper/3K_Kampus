"""
Authentication API Views
"""
from django.http import JsonResponse
from django.contrib.auth import authenticate, login, logout, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.views.decorators.http import require_http_methods
from django.views.decorators.csrf import csrf_exempt, ensure_csrf_cookie
from django.middleware.csrf import get_token
import hashlib
import json
import logging

logger = logging.getLogger(__name__)

LOGIN_RATE_LIMIT_MAX_ATTEMPTS = 10
LOGIN_RATE_LIMIT_WINDOW_SECONDS = 300


def _client_ip(request) -> str:
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    if forwarded:
        return forwarded.split(',')[0].strip()
    return request.META.get('REMOTE_ADDR', '') or 'unknown'


def _login_throttle_key(request, username: str) -> str:
    raw = f"{_client_ip(request)}:{username.strip().lower()}"
    digest = hashlib.sha256(raw.encode('utf-8')).hexdigest()
    return f"auth:login_fail:{digest}"

from apps.auth_custom.application.portals import (
    portal_is_selectable,
    has_teacher_assignment,
    portals_payload,
    session_portal,
    set_session_portal,
)
from apps.personel.application.activity_log import log_personel_activity
from apps.personel.domain.user_account import personel_user_login_allowed
from shared.permissions import user_permission_codes

User = get_user_model()

INACTIVE_PERSONEL_LOGIN_ERROR = 'Bu personel kaydı pasif duruma alınmış. Giriş yapamazsınız.'
INACTIVE_ACCOUNT_LOGIN_ERROR = 'Bu hesap devre dışı bırakılmış'


def _resolve_login_username(raw: str) -> str:
    """
    Giriş alanına yazılan değeri Django username'e çevirir.
    Kullanıcı adı, e-posta veya personel TC kimlik no ile giriş desteklenir.
    """
    identifier = raw.strip()
    if not identifier:
        return identifier

    User = get_user_model()
    if User.objects.filter(username=identifier).exists():
        return identifier

    by_email = User.objects.filter(email__iexact=identifier).values_list('username', flat=True).first()
    if by_email:
        return by_email

    try:
        from apps.personel.domain.models import Personel

        personel = (
            Personel.objects.filter(tc_kimlik_no=identifier, user__isnull=False)
            .select_related('user')
            .first()
        )
        if personel and personel.user:
            return personel.user.username
    except Exception:
        pass

    try:
        from apps.student_portal.auth import resolve_student_login_username

        student_username = resolve_student_login_username(identifier)
        if student_username:
            return student_username
    except Exception:
        pass

    try:
        from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit

        ogrenci = Ogrenci.objects.filter(tc_kimlik_no=identifier).first()
        if ogrenci is not None:
            okul_no = (
                OgrenciKayit.objects.filter(ogrenci=ogrenci, aktif_mi=True)
                .exclude(okul_no='')
                .values_list('okul_no', flat=True)
                .first()
            )
            if okul_no and User.objects.filter(username=okul_no).exists():
                return okul_no
    except Exception:
        pass

    return identifier


@csrf_exempt
@require_http_methods(["POST"])
def login_api(request):
    """
    Login API endpoint
    """
    try:
        data = json.loads(request.body)
        raw_username = data.get('username', '')
        username = _resolve_login_username(raw_username)
        password = data.get('password') or ''
        
        if not raw_username.strip() or not password:
            return JsonResponse({
                'success': False,
                'error': 'Kullanıcı adı ve şifre gereklidir'
            }, status=400)

        throttle_key = _login_throttle_key(request, username)
        attempts = cache.get(throttle_key, 0) or 0
        if attempts >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS:
            return JsonResponse({
                'success': False,
                'error': 'Çok fazla başarısız giriş denemesi yapıldı. Lütfen birkaç dakika sonra tekrar deneyin.',
            }, status=429)

        from apps.student_portal.auth import student_user_login_allowed

        candidate = User.objects.filter(username=username).first()
        if candidate is not None and candidate.check_password(password):
            if not personel_user_login_allowed(candidate):
                log_personel_activity(
                    user=candidate,
                    eylem='LOGIN_FAILED',
                    request=request,
                    detay='Pasif personel giriş denemesi',
                )
                return JsonResponse({
                    'success': False,
                    'error': INACTIVE_PERSONEL_LOGIN_ERROR,
                }, status=403)
            student_ok, student_err = student_user_login_allowed(candidate)
            if not student_ok:
                return JsonResponse({
                    'success': False,
                    'error': student_err or INACTIVE_ACCOUNT_LOGIN_ERROR,
                }, status=403)
            if not candidate.is_active:
                log_personel_activity(
                    user=candidate,
                    eylem='LOGIN_FAILED',
                    request=request,
                    detay='Devre dışı hesap giriş denemesi',
                )
                return JsonResponse({
                    'success': False,
                    'error': INACTIVE_ACCOUNT_LOGIN_ERROR,
                }, status=403)
        
        user = authenticate(request, username=username, password=password)
        
        if user is not None:
            if not personel_user_login_allowed(user):
                log_personel_activity(
                    user=user,
                    eylem='LOGIN_FAILED',
                    request=request,
                    detay='Pasif personel giriş denemesi',
                )
                return JsonResponse({
                    'success': False,
                    'error': INACTIVE_PERSONEL_LOGIN_ERROR,
                }, status=403)
            student_ok, student_err = student_user_login_allowed(user)
            if not student_ok:
                return JsonResponse({
                    'success': False,
                    'error': student_err or INACTIVE_ACCOUNT_LOGIN_ERROR,
                }, status=403)
            if user.is_active:
                cache.delete(throttle_key)
                login(request, user)
                from shared.middleware.session_idle_timeout import ensure_student_persistent_session

                ensure_student_persistent_session(request, user=user)
                get_token(request)
                log_personel_activity(
                    user=user,
                    eylem='LOGIN',
                    request=request,
                    detay='Sisteme giriş yapıldı',
                )
                return JsonResponse({
                    'success': True,
                    'user': _build_user_data(user, request),
                })
            else:
                log_personel_activity(
                    user=user,
                    eylem='LOGIN_FAILED',
                    request=request,
                    detay='Devre dışı hesap giriş denemesi',
                )
                return JsonResponse({
                    'success': False,
                    'error': INACTIVE_ACCOUNT_LOGIN_ERROR,
                }, status=403)
        else:
            cache.set(throttle_key, attempts + 1, LOGIN_RATE_LIMIT_WINDOW_SECONDS)
            if candidate is not None:
                log_personel_activity(
                    user=candidate,
                    eylem='LOGIN_FAILED',
                    request=request,
                    detay='Hatalı şifre',
                )
            return JsonResponse({
                'success': False,
                'error': 'Geçersiz kullanıcı adı veya şifre'
            }, status=401)
            
    except json.JSONDecodeError:
        return JsonResponse({
            'success': False,
            'error': 'Geçersiz JSON formatı'
        }, status=400)
    except Exception:
        logger.exception('login_api unexpected error')
        return JsonResponse({
            'success': False,
            'error': 'Giriş sırasında beklenmeyen bir hata oluştu.'
        }, status=500)


@csrf_exempt
@require_http_methods(["POST"])
def logout_api(request):
    """
    Logout API endpoint
    """
    try:
        user = request.user if getattr(request, 'user', None) and request.user.is_authenticated else None
        log_personel_activity(
            user=user,
            eylem='LOGOUT',
            request=request,
            detay='Sistemden çıkış yapıldı',
        )
        logout(request)
        return JsonResponse({
            'success': True,
            'message': 'Başarıyla çıkış yapıldı'
        })
    except Exception:
        logger.exception('logout_api unexpected error')
        return JsonResponse({
            'success': False,
            'error': 'Çıkış sırasında beklenmeyen bir hata oluştu.'
        }, status=500)


def _build_user_data(user, request=None):
    """
    Kullanıcı verisini oluştur — rol, personel, koç bilgisi dahil.
    me_api ve login_api'den ortak kullanılır.
    Seçili panel varsa role_code ve permissions o panelin rolünden gelir.
    """
    data = {
        'id': user.id,
        'username': user.username,
        'email': user.email,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'full_name': user.get_full_name() or user.username,
        'is_staff': user.is_staff,
        'is_superuser': user.is_superuser,
        'role_code': None,
        'personel_id': None,
        'coach_profile_id': None,
        'personel_fotograf': None,
        'personel_telefon': None,
        'personel_email': None,
        'must_change_password': False,
        'permissions': [],
    }

    # Rol bilgisi (roller.UserRole → OneToOne). Panel seçildiyse etkili rol öne geçer.
    try:
        user_role = user.user_role  # related_name='user_role'
        if user_role and user_role.role:
            data['role_code'] = user_role.role.code
            data['must_change_password'] = user_role.must_change_password
    except Exception:
        pass

    portal_role = getattr(user, '_portal_role', None)
    if portal_role is not None:
        data['role_code'] = portal_role.code

    # Personel bilgisi (personel.Personel.user → OneToOne, related_name='personel')
    try:
        personel = user.personel  # related_name='personel'
        if personel:
            data['personel_id'] = personel.id
            if personel.fotograf:
                data['personel_fotograf'] = personel.fotograf.url
            data['personel_telefon'] = personel.cep_telefon or personel.telefon or ''
            data['personel_email'] = personel.email or user.email or ''
            # Koç profili (coaching.CoachProfile.teacher → OneToOne, related_name='coach_profile')
            try:
                cp = personel.coach_profile
                if cp and cp.is_active and cp.is_coach:
                    data['coach_profile_id'] = cp.id
            except Exception:
                pass
    except Exception:
        pass

    data['permissions'] = sorted(user_permission_codes(user))
    data['portals'] = portals_payload(user)
    data['teacher_portal'] = has_teacher_assignment(user)
    data['active_portal'] = session_portal(request)
    try:
        spa = user.student_portal_account
        if spa:
            data['ogrenci_id'] = spa.ogrenci_id
    except Exception:
        pass

    return data


@csrf_exempt
@require_http_methods(["POST"])
def select_portal_api(request):
    """Oturumda çalışılacak paneli seçer. Yetkiler bu panelin rolüne daralır."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açılmamış'}, status=401)

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON formatı'}, status=400)

    portal = (body.get('portal') or '').strip().lower()
    if not portal_is_selectable(request.user, portal):
        return JsonResponse({'success': False, 'error': 'Bu panele erişiminiz yok'}, status=403)

    set_session_portal(request, portal)
    return JsonResponse({
        'success': True,
        'user': _build_user_data(request.user, request),
    })


@ensure_csrf_cookie
@require_http_methods(["GET", "PATCH"])
def me_api(request):
    """
    Get / update current user info — rol, personel, koç bilgisi dahil.
    PATCH: username, email, first_name, last_name (+ personel telefon alanları).
    """
    if not request.user.is_authenticated:
        return JsonResponse({
            'success': True,
            'authenticated': False,
            'user': None
        })

    from apps.student_portal.auth import student_user_login_allowed

    student_ok, _ = student_user_login_allowed(request.user)
    if not personel_user_login_allowed(request.user) or not student_ok or not request.user.is_active:
        logout(request)
        return JsonResponse({
            'success': True,
            'authenticated': False,
            'user': None,
        })

    if request.method == 'PATCH':
        return _update_profile(request)

    return JsonResponse({
        'success': True,
        'authenticated': True,
        'user': _build_user_data(request.user, request),
    })


def _update_profile(request):
    try:
        data = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON formatı'}, status=400)

    user = request.user
    update_user_fields = []

    username = (data.get('username') or '').strip()
    if username and username != user.username:
        if User.objects.filter(username=username).exclude(pk=user.pk).exists():
            return JsonResponse({'success': False, 'error': 'Bu kullanıcı adı zaten kullanılıyor.'}, status=400)
        user.username = username
        update_user_fields.append('username')

    if 'email' in data:
        user.email = (data.get('email') or '').strip()
        update_user_fields.append('email')
    if 'first_name' in data:
        user.first_name = (data.get('first_name') or '').strip()
        update_user_fields.append('first_name')
    if 'last_name' in data:
        user.last_name = (data.get('last_name') or '').strip()
        update_user_fields.append('last_name')

    if update_user_fields:
        user.save(update_fields=update_user_fields)

    personel_fields = {}
    for field in ('telefon', 'cep_telefon'):
        if field in data:
            personel_fields[field] = (data.get(field) or '').strip()
    if 'personel_email' in data:
        personel_fields['email'] = (data.get('personel_email') or '').strip()

    if personel_fields:
        try:
            personel = user.personel
            if personel:
                for k, v in personel_fields.items():
                    setattr(personel, k, v)
                personel.save(update_fields=list(personel_fields.keys()))
        except Exception:
            pass

    if update_user_fields or personel_fields:
        log_personel_activity(
            user=user,
            eylem='PROFILE_UPDATE',
            request=request,
            detay='Profil bilgileri güncellendi',
        )

    return JsonResponse({
        'success': True,
        'message': 'Profil güncellendi.',
        'user': _build_user_data(user, request),
    })


@csrf_exempt
@require_http_methods(["POST"])
def change_password_api(request):
    """Koç / personel kendi şifresini değiştirir."""
    if not request.user.is_authenticated:
        return JsonResponse({
            'success': False,
            'error': 'Oturum açmanız gerekiyor.',
        }, status=401)

    try:
        data = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({
            'success': False,
            'error': 'Geçersiz JSON formatı',
        }, status=400)

    current_password = data.get('current_password', '')
    new_password = data.get('new_password', '')
    new_password_confirm = data.get('new_password_confirm', '')

    if not current_password or not new_password:
        return JsonResponse({
            'success': False,
            'error': 'Mevcut şifre ve yeni şifre gereklidir.',
        }, status=400)

    if new_password != new_password_confirm:
        return JsonResponse({
            'success': False,
            'error': 'Yeni şifreler eşleşmiyor.',
        }, status=400)

    user = authenticate(
        request,
        username=request.user.username,
        password=current_password,
    )
    if user is None:
        return JsonResponse({
            'success': False,
            'error': 'Mevcut şifre hatalı.',
        }, status=400)

    try:
        validate_password(new_password, user=user)
    except ValidationError as exc:
        return JsonResponse({
            'success': False,
            'error': ' '.join(exc.messages),
        }, status=400)

    user.set_password(new_password)
    user.save(update_fields=['password'])

    try:
        user_role = user.user_role
        if user_role and user_role.must_change_password:
            user_role.must_change_password = False
            user_role.save(update_fields=['must_change_password'])
    except Exception:
        pass

    login(request, user)
    log_personel_activity(
        user=user,
        eylem='PASSWORD_CHANGE',
        request=request,
        detay='Şifre değiştirildi',
    )

    return JsonResponse({
        'success': True,
        'message': 'Şifreniz güncellendi.',
        'user': _build_user_data(user, request),
    })
