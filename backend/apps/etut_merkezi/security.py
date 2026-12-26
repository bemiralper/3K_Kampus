"""
Etüt Merkezi v2 — merkezi auth, tenant/şube izolasyonu, rol matrisi ve validasyon katmanı.
Hiçbir endpoint @etut_endpoint olmadan tanımlanmaz; anonim istekler her zaman 401 alır.
"""
from __future__ import annotations

import json
from datetime import date, datetime, time
from functools import wraps
from typing import Iterable

from django.http import JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime, parse_time

from apps.coaching.services.coach_access import get_coach_profile, is_resource_admin
from apps.ogrenci.domain.models import Ogrenci
from shared.context import get_secili_kurum_id
from shared.sube_context import resolve_mandatory_sube


def json_ok(data=None, status: int = 200, **extra):
    payload = {'success': True}
    if data is not None:
        payload['data'] = data
    payload.update(extra)
    return JsonResponse(payload, status=status)


def json_err(message: str, status: int = 400, code: str | None = None):
    payload = {'success': False, 'error': message}
    if code:
        payload['code'] = code
    return JsonResponse(payload, status=status)


def _role_code(user) -> str | None:
    try:
        return user.user_role.role.code
    except Exception:
        return None


def _has_finans_perm(user) -> bool:
    try:
        perms = set(user.user_role.role.get_all_permissions().values_list('code', flat=True))
        return bool(perms & {'finans.manage', 'finans.write', 'finans.read'})
    except Exception:
        return False


def is_etut_admin(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser or is_resource_admin(user):
        return True
    return _role_code(user) == 'muhasebe' or _has_finans_perm(user)


def is_etut_coach(user) -> bool:
    if not user or not user.is_authenticated:
        return False
    if is_etut_admin(user):
        return True
    return get_coach_profile(user) is not None


def actor_display_name(user) -> str:
    if not user or not user.is_authenticated:
        return ''
    full = f'{getattr(user, "first_name", "")} {getattr(user, "last_name", "")}'.strip()
    return full or getattr(user, 'username', '') or f'Kullanıcı #{user.pk}'


def etut_endpoint(access: str = 'READ', methods: Iterable[str] | None = None):
    """
    access:
      - 'READ': oturum açmış, geçerli kurum+şube erişimine sahip koç/admin
      - 'COACH_OPS': admin veya aktif koç profili (yoklama, geçici oturma, izin, atama)
      - 'ADMIN_WRITE': yalnızca admin/muhasebe/finans altyapı yöneticileri
    """
    allowed_methods = {m.upper() for m in methods} if methods else None

    def decorator(view_fn):
        @wraps(view_fn)
        def wrapped(request, *args, **kwargs):
            if allowed_methods and request.method.upper() not in allowed_methods:
                return json_err('Bu HTTP metodu desteklenmiyor.', status=405)

            user = getattr(request, 'user', None)
            if not user or not user.is_authenticated:
                return json_err('Oturum açmanız gerekiyor.', status=401, code='AUTH_REQUIRED')

            admin_flag = is_etut_admin(user)
            coach_flag = is_etut_coach(user)

            if access == 'ADMIN_WRITE' and not admin_flag:
                return json_err('Bu işlem yalnızca yöneticilere açıktır.', status=403, code='ADMIN_ONLY')
            if access in ('COACH_OPS', 'READ') and not coach_flag:
                return json_err('Etüt Merkezi erişim yetkiniz bulunmuyor.', status=403, code='FORBIDDEN')

            kurum_id = get_secili_kurum_id(request)
            if not kurum_id:
                return json_err('Kurum bağlamı zorunludur.', status=400, code='KURUM_REQUIRED')

            # Doğrulama: admin olmayan kullanıcı X-Kurum-ID ile başka kuruma geçemesin.
            user_kurum_id = getattr(user, 'kurum_id', None)
            if user_kurum_id and not user.is_superuser and int(kurum_id) != int(user_kurum_id):
                return json_err('Bu kuruma erişim yetkiniz yok.', status=403, code='KURUM_FORBIDDEN')

            sube_id, err = resolve_mandatory_sube(request, int(kurum_id))
            if err:
                return json_err(err['error'], status=err['status'])

            request.etut_ctx = {
                'kurum_id': int(kurum_id),
                'sube_id': int(sube_id),
                'user_id': user.pk,
                'actor_name': actor_display_name(user),
                'is_admin': admin_flag,
                'is_coach': coach_flag,
            }
            return view_fn(request, *args, **kwargs)

        return wrapped

    return decorator


def read_json_body(request) -> tuple[dict | None, JsonResponse | None]:
    if not request.body:
        return {}, None
    try:
        data = json.loads(request.body.decode('utf-8'))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, json_err('Geçersiz JSON gövdesi.', status=400)
    if not isinstance(data, dict):
        return None, json_err('JSON nesnesi bekleniyor.', status=400)
    return data, None


def pick_allowed(data: dict, allowed: Iterable[str]) -> dict:
    allowed_set = set(allowed)
    return {k: v for k, v in data.items() if k in allowed_set}


def parse_safe_date(raw: str | None, *, default: date | None = None) -> date | None:
    if raw is None or raw == '':
        return default
    if isinstance(raw, date) and not isinstance(raw, datetime):
        return raw
    d = parse_date(str(raw).strip())
    if d is None:
        raise ValueError(f'Geçersiz tarih: {raw}')
    return d


def parse_safe_time(raw: str | None) -> time | None:
    if raw is None or raw == '':
        return None
    if isinstance(raw, time):
        return raw
    t = parse_time(str(raw).strip())
    if t is None:
        raise ValueError(f'Geçersiz saat: {raw}')
    return t


def parse_safe_datetime(raw: str | None) -> datetime | None:
    if raw is None or raw == '':
        return None
    dt = parse_datetime(str(raw).strip())
    if dt is None:
        raise ValueError(f'Geçersiz tarih/saat: {raw}')
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


def assert_student_in_scope(ctx: dict, ogrenci_id: int) -> Ogrenci:
    """Öğrencinin aynı kurum/şubede olduğunu doğrular (cross-tenant IDOR engeli)."""
    try:
        oid = int(ogrenci_id)
    except (TypeError, ValueError):
        raise ValueError('Geçersiz öğrenci ID.')
    qs = Ogrenci.objects.filter(id=oid, kurum_id=ctx['kurum_id'])
    # Öğrencinin sube_id alanı varsa doğrula
    if hasattr(Ogrenci, 'sube_id'):
        student = qs.filter(sube_id=ctx['sube_id']).first()
    else:
        student = qs.first()
    if not student:
        raise PermissionError('Öğrenci bu kurum/şube kapsamında bulunamadı.')
    return student
