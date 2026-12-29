"""Ölçme API testleri için yetki ve personel şube atama."""
from apps.roller.models import Permission, Role, RolePermission, UserRole


def attach_personel(user, kurum, sube=None, *, all_subes: bool = True):
    """Test kullanıcısına kurum içi sentetik Personel (+ çok şubeli görevlendirme) bağlar."""
    if not kurum:
        return None
    from apps.egitim_yili.domain.models import EgitimYili
    from apps.personel.domain.models import Personel, PersonelGorevlendirme
    from apps.sube.domain.models import Sube

    existing = Personel.objects.filter(user=user).first()
    if existing:
        return existing

    sube_qs = Sube.objects.filter(kurum=kurum, aktif_mi=True).order_by('id')
    home_sube = sube or sube_qs.first()
    personel = Personel.objects.create(
        user=user,
        kurum=kurum,
        sube=home_sube,
        ad=(user.first_name or user.username or 'Test')[:50],
        soyad=(user.last_name or 'Personel')[:50],
        aktif_mi=True,
    )
    if all_subes and sube is None:
        subes = list(sube_qs)
        if len(subes) > 1:
            yil = EgitimYili.objects.filter(aktif_mi=True).first() or EgitimYili.objects.first()
            if yil:
                for sb in subes:
                    PersonelGorevlendirme.objects.get_or_create(
                        personel=personel,
                        kurum=kurum,
                        egitim_yili=yil,
                        gorev_sube=sb,
                        defaults={'aktif_mi': True},
                    )
    return personel


def grant_olcme_manage(user, kurum=None, sube=None):
    perm, _ = Permission.objects.get_or_create(
        code='olcme.manage',
        defaults={
            'name': 'Ölçme Yönetimi',
            'module': 'olcme',
            'permission_type': 'manage',
        },
    )
    role, _ = Role.objects.get_or_create(
        code='olcme_manage_test',
        defaults={'name': 'Ölçme Yönetimi Test', 'level': 30},
    )
    RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(
        user=user,
        defaults={'role': role, 'kurum': kurum},
    )
    if kurum is not None:
        attach_personel(user, kurum, sube=sube)
    return role


def grant_olcme_write(user, kurum=None, sube=None):
    perm, _ = Permission.objects.get_or_create(
        code='olcme.write',
        defaults={
            'name': 'Ölçme Yazma',
            'module': 'olcme',
            'permission_type': 'write',
        },
    )
    role, _ = Role.objects.get_or_create(
        code='olcme_write_test',
        defaults={'name': 'Ölçme Yazma Test', 'level': 80},
    )
    RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(
        user=user,
        defaults={'role': role, 'kurum': kurum},
    )
    if kurum is not None:
        attach_personel(user, kurum, sube=sube)
    return role


def grant_olcme_read(user, kurum=None, sube=None):
    perm, _ = Permission.objects.get_or_create(
        code='olcme.read',
        defaults={
            'name': 'Ölçme Okuma',
            'module': 'olcme',
            'permission_type': 'read',
        },
    )
    role, _ = Role.objects.get_or_create(
        code='olcme_read_test',
        defaults={'name': 'Ölçme Okuma Test', 'level': 40},
    )
    RolePermission.objects.get_or_create(role=role, permission=perm)
    UserRole.objects.update_or_create(
        user=user,
        defaults={'role': role, 'kurum': kurum},
    )
    if kurum is not None:
        attach_personel(user, kurum, sube=sube)
    return role
