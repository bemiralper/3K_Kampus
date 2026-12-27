"""Kaynak kütüphanesi: admin ve aktif koçlar okuyup yazabilir."""
from rest_framework.permissions import SAFE_METHODS, BasePermission

from apps.coaching.services.coach_access import get_coach_profile, is_resource_admin


def can_manage_resources(user):
    """Kitap/ünite/konu/içerik yazma — admin veya aktif koç."""
    if not user or not user.is_authenticated:
        return False
    if is_resource_admin(user):
        return True
    return get_coach_profile(user) is not None


class IsAuthenticatedResourceReadOrAdminWrite(BasePermission):
    """Kaynak kütüphanesi: yalnızca admin veya aktif koç okuyup yazabilir.

    Öğrenci, veli ve diğer standart kullanıcılar kaynak kataloğunu göremez."""

    def has_permission(self, request, view):
        return can_manage_resources(request.user)


class IsResourceManagerReadOrAdminWrite(BasePermission):
    """Global tanımlar (örn. BookType): admin + aktif koç okuyabilir, sadece admin yazabilir."""

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if request.method in SAFE_METHODS:
            return can_manage_resources(user)
        return is_resource_admin(user)


class IsResourceManager(BasePermission):
    """Kaynak analitikleri/raporları — sadece admin veya aktif koç görebilir.

    Öğrenci/veli gibi diğer authenticated kullanıcılar kurum çapındaki
    kaynak kullanım istatistiklerini görmemelidir (okuma dahil)."""

    def has_permission(self, request, view):
        return can_manage_resources(request.user)
