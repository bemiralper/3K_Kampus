"""
Yönetici Hayalet Kullanıcı (Impersonation) servisi.

Süper admin veya `sistem.admin` yetkisine sahip yöneticilerin, herhangi bir
aktif personelin hesabına geçerek ekranları birebir onun gözünden görmesini
ve tek tıkla yönetici oturumuna geri dönmesini sağlar.
Tüm giriş ve çıkışlar SystemAuditLog + PersonelAktiviteLog'a kaydedilir.
"""
from __future__ import annotations

import time
from typing import Any

from django.conf import settings
from django.contrib.auth import get_user_model, login
from django.db.models import Q
from django.utils import timezone

from apps.auth_custom.application.portals import (
    PORTAL_ADMIN,
    PORTAL_COACH,
    PORTAL_MUHASEBE,
    has_teacher_assignment,
    portal_is_selectable,
    portal_roles,
    portals_payload,
    session_portal,
    set_session_portal,
)
from apps.personel.application.activity_log import log_personel_activity
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.personel.domain.user_account import personel_user_account_meta
from apps.sistem_yonetimi.services.audit import write_audit
from shared.kurum_access import get_allowed_kurumlar_for_user, user_can_access_kurum
from shared.middleware.session_idle_timeout import SESSION_LAST_ACTIVITY_KEY
from shared.permissions import user_has_permission

User = get_user_model()

SESSION_KEY = '_impersonator'
MODEL_BACKEND = 'django.contrib.auth.backends.ModelBackend'

PORTAL_HOME = {
    PORTAL_ADMIN: '/dashboard',
    PORTAL_COACH: '/coach/dashboard',
    PORTAL_MUHASEBE: '/muhasebe/dashboard',
    'teacher': '/ogretmen',
}


def can_impersonate_user(user) -> bool:
    if not user or not getattr(user, 'is_authenticated', False):
        return False
    if getattr(user, 'is_superuser', False):
        return True
    return user_has_permission(user, 'sistem.admin')


def get_impersonation_info(request) -> dict[str, Any] | None:
    if request is None:
        return None
    session = getattr(request, 'session', None)
    if session is None:
        return None
    raw = session.get(SESSION_KEY)
    if not isinstance(raw, dict) or not raw.get('user_id'):
        return None
    return {
        'active': True,
        'target_type': raw.get('target_type', 'personel'),
        'original_user_id': raw.get('user_id'),
        'original_username': raw.get('username', ''),
        'original_name': raw.get('full_name', ''),
        'target_personel_id': raw.get('target_personel_id'),
        'target_ogrenci_id': raw.get('target_ogrenci_id'),
        'target_name': raw.get('target_name', ''),
        'target_role': raw.get('target_role', ''),
        'return_portal': raw.get('return_portal', PORTAL_ADMIN),
        'started_at': raw.get('started_at', ''),
    }


def _resolve_target_portals(target_user) -> tuple[list[dict[str, str]], str]:
    """Hedef personelin girebileceği portallar ve varsayılan portal."""
    items = []
    roles = portal_roles(target_user)
    teacher = has_teacher_assignment(target_user)

    for item in portals_payload(target_user):
        items.append({
            'code': item['code'],
            'label': item['label'],
        })
    if teacher:
        items.append({
            'code': 'teacher',
            'label': 'Öğretmen Portalı',
        })

    codes = {i['code'] for i in items}
    if PORTAL_COACH in codes:
        default_portal = PORTAL_COACH
    elif PORTAL_MUHASEBE in codes:
        default_portal = PORTAL_MUHASEBE
    elif teacher and PORTAL_ADMIN not in codes:
        default_portal = 'teacher'
    elif PORTAL_ADMIN in codes:
        default_portal = PORTAL_ADMIN
    elif teacher:
        default_portal = 'teacher'
    else:
        default_portal = PORTAL_ADMIN

    if not items:
        if getattr(target_user, 'is_staff', False) or getattr(target_user, 'is_superuser', False):
            items.append({'code': PORTAL_ADMIN, 'label': 'Yönetici Paneli'})
        elif roles:
            first_code = next(iter(roles))
            items.append({'code': first_code, 'label': first_code.title()})

    return items, default_portal


def _pick_portal_and_redirect(target_user, requested_portal: str | None) -> tuple[str | None, str]:
    available, default_portal = _resolve_target_portals(target_user)
    available_codes = {item['code'] for item in available}
    req = (requested_portal or '').strip().lower()

    chosen = req if (req and (req in available_codes or portal_is_selectable(target_user, req))) else default_portal

    if chosen == 'teacher':
        if has_teacher_assignment(target_user):
            return None, '/ogretmen'
        chosen = default_portal if default_portal != 'teacher' else PORTAL_ADMIN

    if chosen in (PORTAL_ADMIN, PORTAL_COACH, PORTAL_MUHASEBE):
        if portal_is_selectable(target_user, chosen):
            return chosen, PORTAL_HOME[chosen]

    if default_portal == 'teacher' and has_teacher_assignment(target_user):
        return None, '/ogretmen'
    return PORTAL_ADMIN, '/dashboard'


def list_student_impersonation_candidates(
    actor,
    *,
    query: str = '',
    limit: int = 8,
    offset: int = 0,
) -> dict[str, Any]:
    if not can_impersonate_user(actor):
        return {'candidates': [], 'total': 0, 'has_more': False}

    from apps.ogrenci.domain.models import OgrenciKayit
    from apps.student_portal.models import StudentPortalAccount

    limit = max(1, min(int(limit or 8), 50))
    offset = max(0, int(offset or 0))

    active_enrollment_ogrenci_ids = OgrenciKayit.objects.filter(
        aktif_mi=True,
    ).values_list('ogrenci_id', flat=True).distinct()

    qs = (
        StudentPortalAccount.objects.filter(
            is_enabled=True,
            user__is_active=True,
            ogrenci__aktif_mi=True,
            ogrenci_id__in=active_enrollment_ogrenci_ids,
        )
        .select_related('ogrenci', 'ogrenci__kurum', 'ogrenci__sube', 'user', 'user__user_role')
        .order_by('ogrenci__ad', 'ogrenci__soyad', 'id')
    )

    if not getattr(actor, 'is_superuser', False):
        allowed_kurum_ids = list(get_allowed_kurumlar_for_user(actor).values_list('id', flat=True))
        qs = qs.filter(ogrenci__kurum_id__in=allowed_kurum_ids)

    q = (query or '').strip()
    if q:
        matched_ids = list(
            OgrenciKayit.objects.filter(
                aktif_mi=True,
            )
            .filter(
                Q(okul_no__icontains=q)
                | Q(sinif__ad__icontains=q)
            )
            .values_list('ogrenci_id', flat=True)[:500]
        )
        qs = qs.filter(
            Q(ogrenci__ad__icontains=q)
            | Q(ogrenci__soyad__icontains=q)
            | Q(ogrenci__tc_kimlik_no__icontains=q)
            | Q(user__username__icontains=q)
            | Q(ogrenci__sube__ad__icontains=q)
            | Q(ogrenci_id__in=matched_ids)
        )

    total = qs.count()
    accounts = list(qs[offset:offset + limit])
    ogrenci_ids = [acc.ogrenci_id for acc in accounts]
    kayit_map: dict[int, Any] = {}
    if ogrenci_ids:
        kayitlar = (
            OgrenciKayit.objects.filter(ogrenci_id__in=ogrenci_ids, aktif_mi=True)
            .select_related('egitim_yili', 'sinif', 'sube', 'kurum')
            .order_by('-egitim_yili__aktif_mi', '-egitim_yili__baslangic_yil', '-id')
        )
        for k in kayitlar:
            kayit_map.setdefault(k.ogrenci_id, k)

    results: list[dict[str, Any]] = []
    for acc in accounts:
        kayit = kayit_map.get(acc.ogrenci_id)
        if kayit is None:
            continue
        ogrenci = acc.ogrenci
        user = acc.user
        must_change = False
        try:
            must_change = bool(user.user_role and user.user_role.must_change_password)
        except Exception:
            pass
        fotograf = None
        if ogrenci.profil_foto:
            try:
                fotograf = ogrenci.profil_foto.url
            except Exception:
                fotograf = None
        results.append({
            'target_type': 'student',
            'ogrenci_id': ogrenci.id,
            'user_id': user.id,
            'tam_ad': f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
            'username': user.username,
            'okul_no': kayit.okul_no or '',
            'sinif_ad': kayit.sinif.ad if kayit.sinif else '',
            'kurum_id': kayit.kurum_id,
            'kurum_ad': kayit.kurum.ad if kayit.kurum else '',
            'sube_id': kayit.sube_id,
            'sube_ad': kayit.sube.ad if kayit.sube else '',
            'fotograf': fotograf,
            'must_change_password': must_change,
        })
    return {
        'candidates': results,
        'total': total,
        'has_more': (offset + len(accounts)) < total,
    }


def list_impersonation_candidates(
    actor,
    *,
    query: str = '',
    portal_filter: str = '',
    limit: int = 8,
    offset: int = 0,
) -> dict[str, Any]:
    if not can_impersonate_user(actor):
        return {'candidates': [], 'total': 0, 'has_more': False}

    limit = max(1, min(int(limit or 8), 50))
    offset = max(0, int(offset or 0))

    qs = (
        Personel.objects.filter(aktif_mi=True)
        .select_related('kurum', 'sube', 'user', 'user__user_role__role', 'coach_profile')
        .order_by('ad', 'soyad', 'id')
    )

    if not getattr(actor, 'is_superuser', False):
        allowed_kurum_ids = list(get_allowed_kurumlar_for_user(actor).values_list('id', flat=True))
        qs = qs.filter(kurum_id__in=allowed_kurum_ids)

    q = (query or '').strip()
    if q:
        qs = qs.filter(
            Q(ad__icontains=q)
            | Q(soyad__icontains=q)
            | Q(email__icontains=q)
            | Q(user__username__icontains=q)
            | Q(sube__ad__icontains=q)
        )

    personeller = list(qs[:500])
    personel_ids = [p.id for p in personeller]

    # Aktif görevlendirme rollerini tek sorguda çek
    gorev_map: dict[int, list[dict[str, str]]] = {}
    if personel_ids:
        rows = (
            PersonelGorevlendirme.objects.filter(
                personel_id__in=personel_ids,
                aktif_mi=True,
                rol__isnull=False,
                rol__silindi_mi=False,
                rol__is_active=True,
            )
            .select_related('rol')
            .order_by('rol__level', 'id')
        )
        for row in rows:
            bucket = gorev_map.setdefault(row.personel_id, [])
            if not any(r['code'] == row.rol.code for r in bucket):
                bucket.append({'code': row.rol.code, 'name': row.rol.name})

    p_filter = (portal_filter or '').strip().lower()
    all_matches: list[dict[str, Any]] = []

    for p in personeller:
        linked_user = p.user
        if linked_user is None:
            meta = personel_user_account_meta(p, heal_link=False)
            linked_user = meta.get('user')
        if linked_user is None or not linked_user.is_active:
            continue
        if linked_user.pk == actor.pk:
            continue
        if not getattr(actor, 'is_superuser', False) and getattr(linked_user, 'is_superuser', False):
            continue

        portals, default_portal = _resolve_target_portals(linked_user)
        portal_codes = [item['code'] for item in portals]
        if p_filter and p_filter not in portal_codes:
            continue

        roles = list(gorev_map.get(p.id, []))
        try:
            ur = linked_user.user_role
            if ur and ur.role and not any(r['code'] == ur.role.code for r in roles):
                roles.insert(0, {'code': ur.role.code, 'name': ur.role.name})
        except Exception:
            pass
        try:
            cp = p.coach_profile
            if cp and cp.is_active and cp.is_coach and not any(r['code'] == 'koc' for r in roles):
                roles.append({'code': 'koc', 'name': 'Koç'})
        except Exception:
            pass

        all_matches.append({
            'personel_id': p.id,
            'user_id': linked_user.id,
            'tam_ad': p.tam_ad,
            'username': linked_user.username,
            'email': linked_user.email or p.email or '',
            'fotograf': p.fotograf.url if p.fotograf else None,
            'kurum_id': p.kurum_id,
            'kurum_ad': p.kurum.ad if p.kurum else '',
            'sube_id': p.sube_id,
            'sube_ad': p.sube.ad if p.sube else '',
            'roles': roles,
            'portals': portals,
            'default_portal': default_portal,
        })

    total = len(all_matches)
    sliced = all_matches[offset:offset + limit]
    return {
        'candidates': sliced,
        'total': total,
        'has_more': (offset + len(sliced)) < total,
    }


class ImpersonationError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.message = message
        self.status = status


def start_student_impersonation(
    request,
    *,
    ogrenci_id: int,
) -> dict[str, Any]:
    actor = getattr(request, 'user', None)
    if not actor or not actor.is_authenticated:
        raise ImpersonationError('Oturum açılmamış.', 401)
    if get_impersonation_info(request):
        raise ImpersonationError('Zaten hayalet oturumdasınız. Önce yönetici oturumuna dönün.', 400)
    if not can_impersonate_user(actor):
        raise ImpersonationError('Hayalet kullanıcı girişi için yetkiniz yok.', 403)

    from apps.student_portal.auth import _active_enrollment_qs
    from apps.student_portal.models import StudentPortalAccount

    account = (
        StudentPortalAccount.objects.select_related('ogrenci', 'ogrenci__kurum', 'ogrenci__sube', 'user')
        .filter(ogrenci_id=ogrenci_id)
        .first()
    )
    if account is None:
        raise ImpersonationError('Bu öğrencinin tanımlı bir portal hesabı yok.', 400)
    if not account.is_enabled:
        raise ImpersonationError('Bu öğrencinin portal erişimi kapatılmış.', 400)
    if not account.ogrenci.aktif_mi:
        raise ImpersonationError('Pasif öğrenci hesabına hayalet giriş yapılamaz.', 400)
    if not account.user or not account.user.is_active:
        raise ImpersonationError('Öğrencinin kullanıcı hesabı pasif durumda.', 400)
    if not getattr(actor, 'is_superuser', False) and not user_can_access_kurum(actor, account.ogrenci.kurum_id):
        raise ImpersonationError('Bu kurumdaki öğrenciye erişim yetkiniz yok.', 403)

    kayit = _active_enrollment_qs(ogrenci_id).first()
    if kayit is None:
        raise ImpersonationError('Öğrencinin aktif dönem kaydı bulunamadı.', 400)

    target_user = account.user
    ogrenci = account.ogrenci
    tam_ad = f'{ogrenci.ad} {ogrenci.soyad}'.strip()

    return_portal = session_portal(request) or PORTAL_ADMIN
    return_kurum_id = request.session.get(settings.TENANT_SESSION_KEYS['kurum'])
    return_sube_id = request.session.get(settings.TENANT_SESSION_KEYS['sube'])
    return_yil_id = request.session.get(settings.TENANT_SESSION_KEYS['egitim_yili'])

    orig_meta = {
        'target_type': 'student',
        'user_id': actor.pk,
        'username': actor.username,
        'full_name': actor.get_full_name() or actor.username,
        'return_portal': return_portal,
        'return_kurum_id': return_kurum_id,
        'return_sube_id': return_sube_id,
        'return_yil_id': return_yil_id,
        'target_personel_id': None,
        'target_ogrenci_id': ogrenci.id,
        'target_user_id': target_user.pk,
        'target_name': tam_ad,
        'target_role': 'Öğrenci',
        'started_at': timezone.now().isoformat(),
    }

    login(request, target_user, backend=MODEL_BACKEND)
    request.session[SESSION_KEY] = orig_meta
    request.session[SESSION_LAST_ACTIVITY_KEY] = time.time()
    request.session.set_expiry(int(getattr(settings, 'SESSION_COOKIE_AGE', 86400 * 7)))
    request.session[settings.TENANT_SESSION_KEYS['kurum']] = kayit.kurum_id
    request.session[settings.TENANT_SESSION_KEYS['sube']] = kayit.sube_id
    request.session[settings.TENANT_SESSION_KEYS['egitim_yili']] = kayit.egitim_yili_id
    request.session.pop('active_portal', None)
    request.active_portal = None
    request.session.modified = True

    write_audit(
        user=actor,
        module='auth',
        action='IMPERSONATE_START',
        description=f'{actor.username} → {tam_ad} ({target_user.username}) öğrenci hayalet giriş yaptı',
        metadata={
            'actor_user_id': actor.pk,
            'target_user_id': target_user.pk,
            'target_ogrenci_id': ogrenci.id,
            'target_type': 'student',
            'portal': 'student',
        },
        request=request,
    )
    log_personel_activity(
        user=actor,
        eylem='OTHER',
        request=request,
        detay=f'Öğrenci hayalet giriş başlatıldı: {tam_ad} (@{target_user.username})',
    )

    return {
        'user': target_user,
        'redirect_path': '/ogrenci',
        'portal': 'student',
        'kurum_id': kayit.kurum_id,
        'sube_id': kayit.sube_id,
    }


def start_impersonation(
    request,
    *,
    personel_id: int,
    target_portal: str | None = None,
) -> dict[str, Any]:
    actor = getattr(request, 'user', None)
    if not actor or not actor.is_authenticated:
        raise ImpersonationError('Oturum açılmamış.', 401)
    if get_impersonation_info(request):
        raise ImpersonationError('Zaten hayalet oturumdasınız. Önce yönetici oturumuna dönün.', 400)
    if not can_impersonate_user(actor):
        raise ImpersonationError('Hayalet kullanıcı girişi için yetkiniz yok.', 403)

    try:
        personel = Personel.objects.select_related('kurum', 'sube', 'user').get(pk=personel_id)
    except Personel.DoesNotExist:
        raise ImpersonationError('Personel bulunamadı.', 404)

    if not personel.aktif_mi:
        raise ImpersonationError('Pasif personel hesabına hayalet giriş yapılamaz.', 400)

    if not getattr(actor, 'is_superuser', False) and not user_can_access_kurum(actor, personel.kurum_id):
        raise ImpersonationError('Bu kurumdaki personele erişim yetkiniz yok.', 403)

    target_user = personel.user
    if target_user is None:
        target_user = personel_user_account_meta(personel, heal_link=False).get('user')
    if target_user is None:
        raise ImpersonationError('Bu personelin tanımlı bir kullanıcı hesabı yok.', 400)
    if not target_user.is_active:
        raise ImpersonationError('Hedef personelin kullanıcı hesabı pasif durumda.', 400)
    if target_user.pk == actor.pk:
        raise ImpersonationError('Kendi hesabınıza hayalet giriş yapamazsınız.', 400)
    if not getattr(actor, 'is_superuser', False) and getattr(target_user, 'is_superuser', False):
        raise ImpersonationError('Süper admin hesabına hayalet giriş yapılamaz.', 403)

    return_portal = session_portal(request) or PORTAL_ADMIN
    return_kurum_id = request.session.get(settings.TENANT_SESSION_KEYS['kurum'])
    return_sube_id = request.session.get(settings.TENANT_SESSION_KEYS['sube'])
    return_yil_id = request.session.get(settings.TENANT_SESSION_KEYS['egitim_yili'])

    target_role_label = ''
    try:
        ur = target_user.user_role
        if ur and ur.role:
            target_role_label = ur.role.name
    except Exception:
        pass

    orig_meta = {
        'user_id': actor.pk,
        'username': actor.username,
        'full_name': actor.get_full_name() or actor.username,
        'return_portal': return_portal,
        'return_kurum_id': return_kurum_id,
        'return_sube_id': return_sube_id,
        'return_yil_id': return_yil_id,
        'target_personel_id': personel.id,
        'target_user_id': target_user.pk,
        'target_name': personel.tam_ad,
        'target_role': target_role_label,
        'started_at': timezone.now().isoformat(),
    }

    session_portal_code, redirect_path = _pick_portal_and_redirect(target_user, target_portal)

    login(request, target_user, backend=MODEL_BACKEND)
    request.session[SESSION_KEY] = orig_meta
    request.session[SESSION_LAST_ACTIVITY_KEY] = time.time()
    request.session[settings.TENANT_SESSION_KEYS['kurum']] = personel.kurum_id
    request.session[settings.TENANT_SESSION_KEYS['sube']] = personel.sube_id
    if return_yil_id is not None:
        request.session[settings.TENANT_SESSION_KEYS['egitim_yili']] = return_yil_id
    request.session.modified = True

    if session_portal_code:
        set_session_portal(request, session_portal_code)
    else:
        request.session.pop('active_portal', None)
        request.active_portal = None

    write_audit(
        user=actor,
        module='auth',
        action='IMPERSONATE_START',
        description=f'{actor.username} → {personel.tam_ad} ({target_user.username}) hayalet giriş yaptı',
        metadata={
            'actor_user_id': actor.pk,
            'target_user_id': target_user.pk,
            'target_personel_id': personel.id,
            'portal': session_portal_code or 'teacher',
        },
        request=request,
    )
    log_personel_activity(
        user=actor,
        eylem='OTHER',
        request=request,
        detay=f'Hayalet giriş başlatıldı: {personel.tam_ad} (@{target_user.username})',
    )

    return {
        'user': target_user,
        'redirect_path': redirect_path,
        'portal': session_portal_code or 'teacher',
        'kurum_id': personel.kurum_id,
        'sube_id': personel.sube_id,
    }


def stop_impersonation(request) -> dict[str, Any]:
    imp = get_impersonation_info(request)
    if not imp:
        raise ImpersonationError('Aktif bir hayalet oturum bulunamadı.', 400)

    try:
        orig_user = User.objects.get(pk=imp['original_user_id'])
    except User.DoesNotExist:
        raise ImpersonationError('Asıl yönetici hesabı bulunamadı.', 404)

    if not orig_user.is_active or not can_impersonate_user(orig_user):
        raise ImpersonationError('Yönetici hesabına dönüş izni doğrulanamadı.', 403)

    session_raw = request.session.get(SESSION_KEY, {})
    return_portal = session_raw.get('return_portal') or PORTAL_ADMIN
    return_kurum_id = session_raw.get('return_kurum_id')
    return_sube_id = session_raw.get('return_sube_id')
    return_yil_id = session_raw.get('return_yil_id')
    target_name = session_raw.get('target_name', '')
    target_personel_id = session_raw.get('target_personel_id')

    login(request, orig_user, backend=MODEL_BACKEND)
    request.session[SESSION_LAST_ACTIVITY_KEY] = time.time()

    if return_kurum_id is not None:
        request.session[settings.TENANT_SESSION_KEYS['kurum']] = return_kurum_id
    if return_sube_id is not None:
        request.session[settings.TENANT_SESSION_KEYS['sube']] = return_sube_id
    if return_yil_id is not None:
        request.session[settings.TENANT_SESSION_KEYS['egitim_yili']] = return_yil_id

    if return_portal in (PORTAL_ADMIN, PORTAL_COACH, PORTAL_MUHASEBE) and portal_is_selectable(orig_user, return_portal):
        set_session_portal(request, return_portal)
    else:
        set_session_portal(request, PORTAL_ADMIN)
        return_portal = PORTAL_ADMIN

    request.session.modified = True

    write_audit(
        user=orig_user,
        module='auth',
        action='IMPERSONATE_STOP',
        description=f'{orig_user.username} hayalet oturumdan döndü ({target_name})',
        metadata={
            'actor_user_id': orig_user.pk,
            'target_personel_id': target_personel_id,
        },
        request=request,
    )
    log_personel_activity(
        user=orig_user,
        eylem='OTHER',
        request=request,
        detay=f'Hayalet oturum sonlandırıldı: {target_name}',
    )

    return {
        'user': orig_user,
        'redirect_path': PORTAL_HOME.get(return_portal, '/dashboard'),
        'kurum_id': return_kurum_id,
        'sube_id': return_sube_id,
    }
