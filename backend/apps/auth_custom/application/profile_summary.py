"""
Yönetici ve kullanıcı profil özeti — rol/yetki matrisi, erişilebilir kurum/şube,
aktif oturum/cihaz verileri ve gerçek güvenlik/aktivite geçmişi.
"""
from __future__ import annotations

from datetime import timedelta
from typing import Any

from django.conf import settings
from django.contrib.sessions.models import Session
from django.utils import timezone

from apps.personel.application.activity_log import describe_user_agent, personel_for_user
from apps.personel.domain.models import PersonelAktiviteLog
from apps.sistem_yonetimi.domain.models import SystemAuditLog
from apps.sistem_yonetimi.services.audit import client_ip
from shared.kurum_access import get_allowed_kurumlar_for_user, serialize_kurum
from shared.permissions import user_permission_codes
from shared.sube_access import get_allowed_subeler_for_user, serialize_sube

MODULE_LABELS = {
    'ogrenci': 'Öğrenciler',
    'ogrenci_kayit': 'Öğrenci Kayıt',
    'personel': 'Personel',
    'finans': 'Finans',
    'odeme_takip': 'Ödeme Takip',
    'coaching': 'Koçluk',
    'olcme': 'Ölçme & Sınav',
    'sinif': 'Sınıflar & Akademik',
    'egitim_tanimlari': 'Eğitim Tanımları',
    'egitim_paketleri': 'Eğitim Paketleri',
    'ozel_ders': 'Özel Ders',
    'resources': 'Kaynak Kütüphanesi',
    'kutuphane': 'Kütüphane',
    'etut_merkezi': 'Etüt Merkezi',
    'takvim': 'Takvim',
    'gorev': 'Görev Yönetimi',
    'communication': 'İletişim & WhatsApp',
    'kurum': 'Kurum Yönetimi',
    'sube': 'Şubeler',
    'roller': 'Roller & Yetkiler',
    'website': 'Web Sitesi',
    'yedekleme': 'Yedekleme',
    'sistem': 'Sistem Yönetimi',
}

AUDIT_ACTION_LABELS = {
    'LOGIN': 'Giriş',
    'LOGOUT': 'Çıkış',
    'LOGIN_FAILED': 'Başarısız Giriş',
    'PASSWORD_CHANGE': 'Şifre Değişikliği',
    'PROFILE_UPDATE': 'Profil Güncelleme',
    'IMPERSONATE_START': 'Hayalet Giriş',
    'IMPERSONATE_STOP': 'Hayalet Çıkış',
    'AVATAR_UPDATE': 'Fotoğraf Güncelleme',
}


def _count_active_sessions(user_id: int) -> int:
    """Kullanıcının süresi dolmamış aktif Django oturum sayısını sayar."""
    try:
        now = timezone.now()
        active_sessions = Session.objects.filter(expire_date__gte=now).only('session_data')
        count = 0
        target = str(user_id)
        for s in active_sessions[:500]:
            try:
                decoded = s.get_decoded()
                if str(decoded.get('_auth_user_id', '')) == target:
                    count += 1
            except Exception:
                continue
        return max(count, 1)
    except Exception:
        return 1


def _group_permissions(codes: list[str]) -> list[dict[str, Any]]:
    groups: dict[str, list[str]] = {}
    for code in codes:
        if '.' in code:
            mod, action = code.split('.', 1)
        else:
            mod, action = code, 'full'
        groups.setdefault(mod, []).append(action)

    result = []
    for mod in sorted(groups.keys()):
        result.append({
            'module': mod,
            'label': MODULE_LABELS.get(mod, mod.replace('_', ' ').title()),
            'actions': sorted(set(groups[mod])),
        })
    return result


def build_profile_summary(user, request) -> dict[str, Any]:
    now = timezone.now()
    week_ago = now - timedelta(days=7)
    month_ago = now - timedelta(days=30)

    # Rol bilgisi
    role_name = 'Süper Admin' if user.is_superuser else ('Yönetici' if user.is_staff else 'Kullanıcı')
    role_code = None
    role_level = None
    try:
        ur = user.user_role
        if ur and ur.role:
            role_code = ur.role.code
            if not user.is_superuser:
                role_name = ur.role.name
            role_level = ur.role.level
    except Exception:
        pass

    perm_codes = sorted(user_permission_codes(user))

    # Kurum & Şube kapsamı
    kurumlar = [serialize_kurum(k) for k in get_allowed_kurumlar_for_user(user)]
    subeler = [serialize_sube(s) for s in get_allowed_subeler_for_user(user)]

    # Güncel oturum cihaz/IP
    ua = (request.META.get('HTTP_USER_AGENT') or '')[:500]
    ua_desc = describe_user_agent(ua)
    current_session = {
        'ip_adresi': client_ip(request) or 'Bilinmiyor',
        'cihaz': ua_desc['cihaz'] or 'Tarayıcı',
        'isletim_sistemi': ua_desc['isletim_sistemi'] or 'Bilinmiyor',
        'user_agent': ua[:160],
    }

    # Aktivite ve Güvenlik Logları
    personel = personel_for_user(user)
    activity_logs: list[dict[str, Any]] = []
    toplam_giris = 0
    bu_ay_giris = 0
    bu_hafta_giris = 0
    basarisiz_30g = 0
    son_giris = None
    son_cikis = None

    if personel is not None:
        p_logs = PersonelAktiviteLog.objects.filter(personel=personel).order_by('-created_at')
        toplam_giris = p_logs.filter(eylem='LOGIN').count()
        bu_ay_giris = p_logs.filter(eylem='LOGIN', created_at__gte=month_ago).count()
        bu_hafta_giris = p_logs.filter(eylem='LOGIN', created_at__gte=week_ago).count()
        basarisiz_30g = p_logs.filter(eylem='LOGIN_FAILED', created_at__gte=month_ago).count()
        first_in = p_logs.filter(eylem='LOGIN').first()
        first_out = p_logs.filter(eylem='LOGOUT').first()
        son_giris = first_in.created_at.isoformat() if first_in else None
        son_cikis = first_out.created_at.isoformat() if first_out else None

        for row in p_logs[:25]:
            desc = describe_user_agent(row.user_agent)
            activity_logs.append({
                'id': f'p-{row.id}',
                'source': 'personel',
                'eylem': row.eylem,
                'eylem_display': row.get_eylem_display(),
                'detay': row.detay or '',
                'ip_adresi': row.ip_adresi or '',
                'cihaz': desc['cihaz'],
                'isletim_sistemi': desc['isletim_sistemi'],
                'created_at': row.created_at.isoformat(),
            })

    # SystemAuditLog (özellikle personel kaydı olmayan süper admin & hayalet giriş kayıtları için)
    audit_qs = SystemAuditLog.objects.filter(user=user).order_by('-created_at')
    if personel is None:
        toplam_giris = audit_qs.filter(module='auth', action='LOGIN').count()
        bu_ay_giris = audit_qs.filter(module='auth', action='LOGIN', created_at__gte=month_ago).count()
        bu_hafta_giris = audit_qs.filter(module='auth', action='LOGIN', created_at__gte=week_ago).count()
        basarisiz_30g = audit_qs.filter(module='auth', action='LOGIN_FAILED', created_at__gte=month_ago).count()
        first_in = audit_qs.filter(module='auth', action='LOGIN').first()
        first_out = audit_qs.filter(module='auth', action='LOGOUT').first()
        son_giris = first_in.created_at.isoformat() if first_in else (user.last_login.isoformat() if user.last_login else None)
        son_cikis = first_out.created_at.isoformat() if first_out else None

    for a in audit_qs[:25]:
        # Aynı saniyede PersonelAktiviteLog'a da yazılan LOGIN/LOGOUT'u çift gösterme
        if personel is not None and a.module == 'auth' and a.action in ('LOGIN', 'LOGOUT', 'LOGIN_FAILED', 'PASSWORD_CHANGE', 'PROFILE_UPDATE'):
            continue
        desc = describe_user_agent(a.user_agent)
        activity_logs.append({
            'id': f'a-{a.id}',
            'source': 'audit',
            'eylem': a.action,
            'eylem_display': AUDIT_ACTION_LABELS.get(a.action, a.action.replace('_', ' ').title()),
            'detay': a.description or '',
            'ip_adresi': a.ip_address or '',
            'cihaz': desc['cihaz'],
            'isletim_sistemi': desc['isletim_sistemi'],
            'created_at': a.created_at.isoformat(),
        })

    activity_logs.sort(key=lambda item: item['created_at'], reverse=True)
    activity_logs = activity_logs[:25]

    if son_giris is None and user.last_login:
        son_giris = user.last_login.isoformat()

    idle_seconds = int(getattr(settings, 'SESSION_IDLE_TIMEOUT_SECONDS', 1800))

    return {
        'account': {
            'id': user.id,
            'username': user.username,
            'date_joined': user.date_joined.isoformat() if user.date_joined else None,
            'last_login': user.last_login.isoformat() if user.last_login else None,
            'is_superuser': user.is_superuser,
            'is_staff': user.is_staff,
            'role_name': role_name,
            'role_code': role_code,
            'role_level': role_level,
        },
        'permissions_summary': {
            'total_count': len(perm_codes),
            'is_full_admin': bool(user.is_superuser or 'sistem.admin' in perm_codes),
            'modules': _group_permissions(perm_codes),
        },
        'accessible_scope': {
            'kurumlar': kurumlar,
            'subeler': subeler,
        },
        'security_stats': {
            'toplam_giris': toplam_giris,
            'bu_ay_giris': bu_ay_giris,
            'bu_hafta_giris': bu_hafta_giris,
            'basarisiz_giris_30g': basarisiz_30g,
            'son_giris': son_giris,
            'son_cikis': son_cikis,
            'active_session_count': _count_active_sessions(user.id),
            'idle_timeout_minutes': max(1, idle_seconds // 60),
        },
        'current_session': current_session,
        'activity_logs': activity_logs,
    }
