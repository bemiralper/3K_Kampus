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

from apps.auth_custom.application.impersonation import (
    ImpersonationError,
    can_impersonate_user,
    get_impersonation_info,
    list_impersonation_candidates,
    list_student_impersonation_candidates,
    start_impersonation,
    start_student_impersonation,
    stop_impersonation,
)
from apps.auth_custom.application.portals import (
    is_admin_portal_operator,
    portal_is_selectable,
    has_teacher_assignment,
    portals_payload,
    session_portal,
    set_session_portal,
)
from apps.auth_custom.application.profile_summary import build_profile_summary
from apps.auth_custom.models import UserAccountProfile
from apps.personel.application.activity_log import log_personel_activity
from apps.personel.domain.user_account import personel_user_login_allowed
from apps.sistem_yonetimi.services.audit import write_audit
from shared.permissions import user_permission_codes


def _write_auth_audit(*, user, action: str, description: str, request=None) -> None:
    try:
        if user is None or not getattr(user, 'pk', None):
            return
        write_audit(
            user=user,
            module='auth',
            action=action,
            description=description,
            request=request,
        )
    except Exception:
        logger.debug('auth audit write skipped', exc_info=True)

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
                _write_auth_audit(
                    user=user,
                    action='LOGIN',
                    description='Sisteme giriş yapıldı',
                    request=request,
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
                _write_auth_audit(
                    user=candidate,
                    action='LOGIN_FAILED',
                    description='Hatalı şifre denemesi',
                    request=request,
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
        _write_auth_audit(
            user=user,
            action='LOGOUT',
            description='Sistemden çıkış yapıldı',
            request=request,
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
        'role_name': None,
        'personel_id': None,
        'coach_profile_id': None,
        'personel_fotograf': None,
        'personel_telefon': None,
        'personel_sabit_telefon': None,
        'personel_email': None,
        'must_change_password': False,
        'permissions': [],
    }

    # Rol bilgisi (roller.UserRole → OneToOne). Panel seçildiyse etkili rol öne geçer.
    try:
        user_role = user.user_role  # related_name='user_role'
        if user_role and user_role.role:
            data['role_code'] = user_role.role.code
            data['role_name'] = user_role.role.name
            data['must_change_password'] = user_role.must_change_password
    except Exception:
        pass

    portal_role = getattr(user, '_portal_role', None)
    if portal_role is not None:
        data['role_code'] = portal_role.code
        data['role_name'] = portal_role.name

    # Personel bilgisi (personel.Personel.user → OneToOne, related_name='personel')
    try:
        personel = user.personel  # related_name='personel'
        if personel:
            data['personel_id'] = personel.id
            if personel.fotograf:
                data['personel_fotograf'] = personel.fotograf.url
            data['personel_telefon'] = personel.cep_telefon or personel.telefon or ''
            data['personel_sabit_telefon'] = personel.telefon or ''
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

    # Personel kaydı olmayan kullanıcılar için ek profil bilgisi fallback'i
    try:
        acc_profile = user.account_profile
        if acc_profile:
            if not data['personel_fotograf'] and acc_profile.avatar:
                data['personel_fotograf'] = acc_profile.avatar.url
            if not data['personel_telefon']:
                data['personel_telefon'] = acc_profile.cep_telefon or acc_profile.telefon or ''
            if not data['personel_sabit_telefon']:
                data['personel_sabit_telefon'] = acc_profile.telefon or ''
    except Exception:
        pass

    data['permissions'] = sorted(user_permission_codes(user))
    data['portals'] = portals_payload(user)
    data['teacher_portal'] = has_teacher_assignment(user)
    data['active_portal'] = session_portal(request)
    data['is_admin_operator'] = is_admin_portal_operator(user)
    imp = get_impersonation_info(request)
    data['impersonation'] = imp
    data['can_impersonate'] = bool(not imp and can_impersonate_user(user))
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
        saved_on_personel = False
        try:
            personel = user.personel
            if personel:
                for k, v in personel_fields.items():
                    setattr(personel, k, v)
                personel.save(update_fields=list(personel_fields.keys()))
                saved_on_personel = True
        except Exception:
            pass
        if not saved_on_personel:
            profile_obj, _ = UserAccountProfile.objects.get_or_create(user=user)
            profile_fields = []
            if 'telefon' in personel_fields:
                profile_obj.telefon = personel_fields['telefon']
                profile_fields.append('telefon')
            if 'cep_telefon' in personel_fields:
                profile_obj.cep_telefon = personel_fields['cep_telefon']
                profile_fields.append('cep_telefon')
            if profile_fields:
                profile_obj.save(update_fields=[*profile_fields, 'updated_at'])

    if update_user_fields or personel_fields:
        log_personel_activity(
            user=user,
            eylem='PROFILE_UPDATE',
            request=request,
            detay='Profil bilgileri güncellendi',
        )
        _write_auth_audit(
            user=user,
            action='PROFILE_UPDATE',
            description='Profil bilgileri güncellendi',
            request=request,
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
    _write_auth_audit(
        user=user,
        action='PASSWORD_CHANGE',
        description='Hesap şifresi değiştirildi',
        request=request,
    )

    return JsonResponse({
        'success': True,
        'message': 'Şifreniz güncellendi.',
        'user': _build_user_data(user, request),
    })


@require_http_methods(["POST", "DELETE"])
def my_avatar_api(request):
    """Oturum açmış kullanıcının kendi profil fotoğrafını yükler veya siler."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açmanız gerekiyor.'}, status=401)

    user = request.user
    personel = None
    try:
        personel = user.personel
    except Exception:
        personel = None

    if request.method == 'DELETE':
        if personel is not None:
            if personel.fotograf:
                personel.fotograf.delete(save=True)
        else:
            try:
                acc = user.account_profile
                if acc and acc.avatar:
                    acc.avatar.delete(save=True)
            except UserAccountProfile.DoesNotExist:
                pass
        _write_auth_audit(
            user=user,
            action='AVATAR_UPDATE',
            description='Profil fotoğrafı kaldırıldı',
            request=request,
        )
        return JsonResponse({
            'success': True,
            'message': 'Profil fotoğrafı kaldırıldı.',
            'user': _build_user_data(user, request),
        })

    if 'fotograf' not in request.FILES:
        return JsonResponse({'success': False, 'error': 'Fotoğraf dosyası bulunamadı.'}, status=400)

    fotograf = request.FILES['fotograf']
    if fotograf.size > 5 * 1024 * 1024:
        return JsonResponse({'success': False, 'error': 'Dosya boyutu 5MB\'dan küçük olmalıdır.'}, status=400)

    allowed_types = ['image/jpeg', 'image/png', 'image/gif', 'image/webp']
    if fotograf.content_type not in allowed_types:
        return JsonResponse({'success': False, 'error': 'Sadece JPEG, PNG, GIF veya WebP dosyaları kabul edilir.'}, status=400)

    try:
        from PIL import Image
        with Image.open(fotograf) as img:
            img.verify()
        fotograf.seek(0)
    except Exception:
        return JsonResponse({'success': False, 'error': 'Geçersiz veya bozuk görsel dosyası.'}, status=400)

    if personel is not None:
        if personel.fotograf:
            personel.fotograf.delete(save=False)
        personel.fotograf = fotograf
        personel.save(update_fields=['fotograf'])
    else:
        acc, _ = UserAccountProfile.objects.get_or_create(user=user)
        if acc.avatar:
            acc.avatar.delete(save=False)
        acc.avatar = fotograf
        acc.save(update_fields=['avatar', 'updated_at'])

    _write_auth_audit(
        user=user,
        action='AVATAR_UPDATE',
        description='Profil fotoğrafı güncellendi',
        request=request,
    )

    return JsonResponse({
        'success': True,
        'message': 'Profil fotoğrafı güncellendi.',
        'user': _build_user_data(user, request),
    })


@require_http_methods(["GET"])
def profile_summary_api(request):
    """Yönetici / kullanıcı profil özeti: rol, yetkiler, kapsam, oturum ve güvenlik logları."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açmanız gerekiyor.'}, status=401)
    return JsonResponse({
        'success': True,
        'summary': build_profile_summary(request.user, request),
    })


@require_http_methods(["GET"])
def impersonate_candidates_api(request):
    """Hayalet giriş yapılabilecek aktif personel veya öğrenci listesi."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açmanız gerekiyor.'}, status=401)
    if get_impersonation_info(request):
        return JsonResponse({'success': False, 'error': 'Önce mevcut hayalet oturumdan çıkın.'}, status=400)
    if not can_impersonate_user(request.user):
        return JsonResponse({'success': False, 'error': 'Bu işlem için yetkiniz yok.'}, status=403)

    q = request.GET.get('q', '')
    try:
        limit = int(request.GET.get('limit') or (12 if q.strip() else 6))
    except (TypeError, ValueError):
        limit = 6
    try:
        offset = int(request.GET.get('offset') or 0)
    except (TypeError, ValueError):
        offset = 0

    target_type = (request.GET.get('type') or 'personel').strip().lower()
    if target_type in ('student', 'ogrenci'):
        page = list_student_impersonation_candidates(
            request.user, query=q, limit=limit, offset=offset,
        )
    else:
        portal_filter = request.GET.get('portal', '')
        page = list_impersonation_candidates(
            request.user, query=q, portal_filter=portal_filter, limit=limit, offset=offset,
        )
    return JsonResponse({
        'success': True,
        'target_type': 'student' if target_type in ('student', 'ogrenci') else 'personel',
        'candidates': page['candidates'],
        'total': page['total'],
        'has_more': page['has_more'],
    })


@require_http_methods(["POST"])
def impersonate_start_api(request):
    """Yönetici olarak seçilen personelin veya öğrencinin oturumuna hayalet geçiş yapar."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açmanız gerekiyor.'}, status=401)

    try:
        body = json.loads(request.body or '{}')
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON formatı'}, status=400)

    raw_ogrenci_id = body.get('ogrenci_id')
    raw_personel_id = body.get('personel_id')

    try:
        if raw_ogrenci_id is not None:
            ogrenci_id = int(raw_ogrenci_id)
            result = start_student_impersonation(request, ogrenci_id=ogrenci_id)
        else:
            personel_id = int(raw_personel_id)
            target_portal = body.get('portal')
            result = start_impersonation(request, personel_id=personel_id, target_portal=target_portal)
    except (TypeError, ValueError):
        return JsonResponse({'success': False, 'error': 'Geçerli bir personel veya öğrenci seçin.'}, status=400)
    except ImpersonationError as exc:
        return JsonResponse({'success': False, 'error': exc.message}, status=exc.status)

    get_token(request)
    return JsonResponse({
        'success': True,
        'user': _build_user_data(result['user'], request),
        'redirect_path': result['redirect_path'],
        'portal': result['portal'],
        'kurum_id': result['kurum_id'],
        'sube_id': result['sube_id'],
    })


@require_http_methods(["POST"])
def impersonate_stop_api(request):
    """Hayalet oturumu sonlandırıp asıl yönetici hesabına geri döner."""
    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Oturum açmanız gerekiyor.'}, status=401)

    try:
        result = stop_impersonation(request)
    except ImpersonationError as exc:
        return JsonResponse({'success': False, 'error': exc.message}, status=exc.status)

    get_token(request)
    return JsonResponse({
        'success': True,
        'user': _build_user_data(result['user'], request),
        'redirect_path': result['redirect_path'],
        'kurum_id': result['kurum_id'],
        'sube_id': result['sube_id'],
    })
