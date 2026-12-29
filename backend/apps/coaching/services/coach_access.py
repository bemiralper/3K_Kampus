"""
Koç–öğrenci erişim kapsamı (kaynak havuzu, manuel ödev).
"""


def get_coach_profile(user):
    """Giriş yapmış kullanıcının aktif koç profili."""
    if not user or not user.is_authenticated:
        return None
    try:
        personel = user.personel
        cp = personel.coach_profile
        if cp and cp.is_active and cp.is_coach:
            return cp
    except Exception:
        pass
    return None


_RESOURCE_ADMIN_ROLES = ('super_admin', 'admin', 'mudur', 'mudir_yardimcisi')


def _has_resource_admin_role(user):
    try:
        return user.user_role.role.code in _RESOURCE_ADMIN_ROLES
    except Exception:
        return False


def is_resource_admin(user):
    """
    Kurum yöneticisi / admin — tüm öğrencilere erişim.

    Süper kullanıcı ve super_admin / admin / müdür rolleri koç profilinden
    önce gelir: Kitap Atamaları detayı yönetici olarak açılabilmeli.

    is_staff olan rehberler (rolü yönetici değil) aktif koç profili varsa
    kurum geneli liste görmez; koç kapsamı (scoped_student_ids) uygulanır.
    """
    if not user or not user.is_authenticated:
        return False
    if user.is_superuser or _has_resource_admin_role(user):
        return True
    # An inactive coach is not promoted to institution admin by is_staff.
    if hasattr(getattr(user, 'personel', None), 'coach_profile'):
        return False
    return bool(user.is_staff)


def can_access_all_coaches(user) -> bool:
    """Admin veya muhasebe — koç yönetimi/atama ekranlarında tam koç listesi."""
    if is_resource_admin(user):
        return True
    from shared.permissions import user_can_manage_coach_assignment

    return user_can_manage_coach_assignment(user) and get_coach_profile(user) is None


def _open_assignment_ids(coach_profile, *, primary_only):
    from apps.coaching.models import CoachStudentAssignment
    from apps.coaching.services.coach_student_visibility import (
        release_hidden_coach_assignments,
        visible_coach_student_queryset,
    )

    qs = CoachStudentAssignment.objects.filter(
        coach=coach_profile,
        end_date__isnull=True,
    )
    if primary_only:
        qs = qs.filter(is_primary=True)
    raw_ids = list(qs.values_list('student_id', flat=True))
    release_hidden_coach_assignments(raw_ids)
    visible = visible_coach_student_queryset().filter(id__in=raw_ids or [0]).values('pk')
    return CoachStudentAssignment.objects.filter(
        coach=coach_profile,
        end_date__isnull=True,
        student_id__in=visible,
        **({'is_primary': True} if primary_only else {}),
    ).values_list('student_id', flat=True)


def get_active_coach_student_ids(coach_profile):
    """Yönetici sayısı ile aynı: yalnızca aktif birincil atama.

    Pasif, kaydı kapanmış veya sözleşmesi iptal/fesih olan öğrenciler
    bu kapsamdan düşer; açık atamaları kapanır.
    """
    return _open_assignment_ids(coach_profile, primary_only=True)


def get_active_assignment_student_ids(coach_profile):
    """Aktif tüm atamalar (birincil + yardımcı). Sohbet görünürlüğü için."""
    return _open_assignment_ids(coach_profile, primary_only=False)


def scoped_student_ids(user):
    """
    Erişilebilir öğrenci ID'leri.
    None → admin, filtre yok.
    Koç → yalnızca aktif birincil atama (ödev/kaynak eski öğrenciyi listede tutmaz).
    """
    if is_resource_admin(user):
        return None

    coach_profile = get_coach_profile(user)
    if coach_profile is not None:
        return set(get_active_coach_student_ids(coach_profile))

    if hasattr(getattr(user, 'personel', None), 'coach_profile'):
        return set()

    allowed = set()
    from apps.student_resources.models import StudentResourceAssignment

    allowed.update(
        StudentResourceAssignment.objects.filter(coach=user, is_active=True)
        .values_list('student_id', flat=True)
    )

    from apps.coaching.assignment_manual.models import ManualAssignment

    allowed.update(
        ManualAssignment.objects.filter(coach=user, is_active=True)
        .values_list('student_id', flat=True)
    )

    return allowed


def user_can_access_student(user, student_id, *, visibility_verified: bool = False):
    if is_resource_admin(user):
        return True
    try:
        sid = int(student_id)
    except (TypeError, ValueError):
        return False

    coach_profile = get_coach_profile(user)
    if coach_profile is not None:
        from apps.coaching.models import CoachStudentAssignment

        has_open = CoachStudentAssignment.objects.filter(
            coach=coach_profile,
            student_id=sid,
            end_date__isnull=True,
            is_primary=True,
        ).exists()
        if not has_open:
            return False
        if visibility_verified:
            return True

        from apps.coaching.services.coach_student_visibility import (
            portal_visible_student_ids,
            release_hidden_coach_assignments,
        )

        if sid in portal_visible_student_ids([sid]):
            return True
        release_hidden_coach_assignments([sid])
        return False

    if hasattr(getattr(user, 'personel', None), 'coach_profile'):
        return False

    from apps.coaching.assignment_manual.models import ManualAssignment
    from apps.student_resources.models import StudentResourceAssignment

    return (
        StudentResourceAssignment.objects.filter(
            coach=user, is_active=True, student_id=sid,
        ).exists()
        or ManualAssignment.objects.filter(
            coach=user, is_active=True, student_id=sid,
        ).exists()
    )


def filter_by_student_scope(queryset, user, student_field='student_id'):
    allowed = scoped_student_ids(user)
    if allowed is None:
        return queryset
    if not allowed:
        return queryset.none()
    return queryset.filter(**{f'{student_field}__in': allowed})


def filter_manual_assignments(queryset, user):
    return filter_by_student_scope(queryset, user)


def filter_by_assignment_scope(queryset, user, assignment_prefix='assignment'):
    return filter_by_student_scope(queryset, user, f'{assignment_prefix}__student_id')
