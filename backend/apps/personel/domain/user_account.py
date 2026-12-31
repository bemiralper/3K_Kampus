"""Personel giriş hesabı çözümleme — kurum genelinde tekil User."""
from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence

from django.contrib.auth import get_user_model
from django.db.models import Q
from django.db.models.functions import Lower

from apps.kimlik.domain.phone import normalize_phone
from apps.personel.domain.models import Personel

User = get_user_model()


def _same_person_identity(a: Personel, b: Personel) -> bool:
    """Aynı gerçek kişi mi (çift personel kaydı senaryosu)."""
    if a.kisi_id and b.kisi_id and a.kisi_id == b.kisi_id:
        return True
    if a.kisi_id and b.kisi_id and a.kisi_id != b.kisi_id:
        return False
    if a.tc_kimlik_no and b.tc_kimlik_no and a.tc_kimlik_no == b.tc_kimlik_no:
        return True
    if a.tc_kimlik_no and b.tc_kimlik_no and a.tc_kimlik_no != b.tc_kimlik_no:
        return False
    if (
        a.ad.strip().lower() == b.ad.strip().lower()
        and a.soyad.strip().lower() == b.soyad.strip().lower()
    ):
        pa = normalize_phone(a.cep_telefon or a.telefon or '')
        pb = normalize_phone(b.cep_telefon or b.telefon or '')
        if pa and pb and pa == pb:
            return True
        ea = (a.email or '').strip().lower()
        eb = (b.email or '').strip().lower()
        if ea and eb and ea == eb:
            return True
    return False


def _find_sibling_with_user(personel: Personel) -> Personel | None:
    """Aynı kurumda aynı kişiye ait user bağlı personel kaydı."""
    base = Personel.objects.filter(
        kurum_id=personel.kurum_id,
        user__isnull=False,
    ).exclude(pk=personel.pk).select_related('user', 'sube')

    if personel.tc_kimlik_no:
        match = base.filter(tc_kimlik_no=personel.tc_kimlik_no).first()
        if match:
            return match

    if personel.kisi_id:
        match = base.filter(kisi_id=personel.kisi_id).first()
        if match:
            return match

    if personel.email:
        email = personel.email.strip()
        for match in base.filter(email__iexact=email):
            if _same_person_identity(personel, match):
                return match

    phone = normalize_phone(personel.cep_telefon or personel.telefon or '')
    if phone:
        for candidate in base.filter(
            ad__iexact=personel.ad.strip(),
            soyad__iexact=personel.soyad.strip(),
        )[:20]:
            cp = normalize_phone(candidate.cep_telefon or candidate.telefon or '')
            if cp == phone:
                return candidate

    return None


def personel_user_login_allowed(user) -> bool:
    """Personel kaydı yoksa True; varsa yalnızca aktif personel giriş yapabilir."""
    if not user:
        return False
    personel = Personel.objects.filter(user_id=user.pk).only('aktif_mi').first()
    if personel is None:
        return True
    return bool(personel.aktif_mi)


def resolve_personel_user(personel: Personel, *, heal_link: bool = False) -> User | None:
    """
    Personelin sisteme giriş User kaydını döndürür.

    Öncelik: doğrudan FK → aynı kişinin diğer personel kaydı → username/e-posta eşleşmesi.
    heal_link yalnızca User başka personelde kullanılmıyorsa FK yazar (OneToOne güvenliği).
    """
    if not personel:
        return None

    if personel.user_id:
        return personel.user

    sibling = _find_sibling_with_user(personel)
    if sibling and sibling.user:
        return sibling.user

    candidates: list[str] = []
    if personel.tc_kimlik_no:
        candidates.append(personel.tc_kimlik_no)
    if personel.email:
        candidates.append(personel.email.strip())

    for username in candidates:
        user = User.objects.filter(Q(username=username) | Q(username__iexact=username)).first()
        if not user and personel.email:
            user = User.objects.filter(email__iexact=personel.email.strip()).first()
        if not user:
            continue

        owner = Personel.objects.filter(user=user).select_related('sube').first()
        if owner and owner.id != personel.id:
            if _same_person_identity(personel, owner):
                return user
            continue

        if not owner and user.username != personel.tc_kimlik_no:
            from apps.roller.models import UserRole
            same_tenant=UserRole.objects.filter(user=user,kurum_id=personel.kurum_id).exists()
            same_name=(user.first_name.strip().casefold()==personel.ad.strip().casefold()
                       and user.last_name.strip().casefold()==personel.soyad.strip().casefold())
            if not same_tenant or not same_name:
                continue

        if heal_link and not owner:
            personel.user = user
            personel.save(update_fields=['user_id'])

        return user

    return None


def resolve_personel_users_batch(personeller: Sequence[Personel]) -> dict[int, User | None]:
    """Birden çok personel kaydının User eşleşmesini sabit sayıda sorguyla çözer.

    resolve_personel_user(p, heal_link=False) ile aynı öncelik ve güvenlik kurallarını uygular.
    """
    result: dict[int, User | None] = {}
    unresolved: list[Personel] = []

    for p in personeller:
        if p.user_id:
            result[p.id] = p.user
        else:
            unresolved.append(p)

    if not unresolved:
        return result

    kurum_ids = {p.kurum_id for p in unresolved if p.kurum_id}
    siblings = list(
        Personel.objects.filter(kurum_id__in=kurum_ids, user__isnull=False)
        .select_related('user', 'sube')
        .order_by('id')
    ) if kurum_ids else []

    sib_by_tc: dict[tuple[int, str], list[Personel]] = defaultdict(list)
    sib_by_kisi: dict[tuple[int, int], list[Personel]] = defaultdict(list)
    sib_by_email: dict[tuple[int, str], list[Personel]] = defaultdict(list)
    sib_by_name: dict[tuple[int, str, str], list[Personel]] = defaultdict(list)

    for s in siblings:
        if s.tc_kimlik_no:
            sib_by_tc[(s.kurum_id, s.tc_kimlik_no)].append(s)
        if s.kisi_id:
            sib_by_kisi[(s.kurum_id, s.kisi_id)].append(s)
        if s.email:
            sib_by_email[(s.kurum_id, s.email.strip().lower())].append(s)
        sib_by_name[(s.kurum_id, s.ad.strip().lower(), s.soyad.strip().lower())].append(s)

    def _find_sibling_cached(p: Personel) -> Personel | None:
        if p.tc_kimlik_no:
            for match in sib_by_tc.get((p.kurum_id, p.tc_kimlik_no), ()):
                if match.pk != p.pk:
                    return match
        if p.kisi_id:
            for match in sib_by_kisi.get((p.kurum_id, p.kisi_id), ()):
                if match.pk != p.pk:
                    return match
        if p.email:
            key = (p.kurum_id, p.email.strip().lower())
            for match in sib_by_email.get(key, ()):
                if match.pk != p.pk and _same_person_identity(p, match):
                    return match
        phone = normalize_phone(p.cep_telefon or p.telefon or '')
        if phone:
            key = (p.kurum_id, p.ad.strip().lower(), p.soyad.strip().lower())
            checked = 0
            for candidate in sib_by_name.get(key, ()):
                if candidate.pk == p.pk:
                    continue
                if normalize_phone(candidate.cep_telefon or candidate.telefon or '') == phone:
                    return candidate
                checked += 1
                if checked >= 20:
                    break
        return None

    still_unresolved: list[Personel] = []
    for p in unresolved:
        sibling = _find_sibling_cached(p)
        if sibling and sibling.user:
            result[p.id] = sibling.user
        else:
            still_unresolved.append(p)

    if not still_unresolved:
        return result

    lower_usernames: set[str] = set()
    lower_emails: set[str] = set()
    for p in still_unresolved:
        if p.tc_kimlik_no:
            lower_usernames.add(p.tc_kimlik_no.lower())
        if p.email:
            stripped = p.email.strip().lower()
            if stripped:
                lower_usernames.add(stripped)
                lower_emails.add(stripped)

    user_q = Q()
    if lower_usernames:
        user_q |= Q(_u_lower__in=lower_usernames)
    if lower_emails:
        user_q |= Q(_e_lower__in=lower_emails)

    if not user_q:
        for p in still_unresolved:
            result[p.id] = None
        return result

    matched_users = list(
        User.objects.annotate(_u_lower=Lower('username'), _e_lower=Lower('email'))
        .filter(user_q)
        .order_by('id')
    )
    users_by_exact_username: dict[str, User] = {}
    users_by_lower_username: dict[str, User] = {}
    users_by_lower_email: dict[str, User] = {}
    for u in matched_users:
        users_by_exact_username.setdefault(u.username, u)
        users_by_lower_username.setdefault(u.username.lower(), u)
        if u.email:
            users_by_lower_email.setdefault(u.email.lower(), u)

    all_user_ids = [u.id for u in matched_users]
    owners_by_user_id: dict[int, Personel] = {}
    role_pairs: set[tuple[int, int]] = set()
    if all_user_ids:
        owners_by_user_id = {
            o.user_id: o
            for o in Personel.objects.filter(user_id__in=all_user_ids).select_related('sube')
        }
        ownerless_ids = [uid for uid in all_user_ids if uid not in owners_by_user_id]
        if ownerless_ids and kurum_ids:
            from apps.roller.models import UserRole

            role_pairs = set(
                UserRole.objects.filter(
                    user_id__in=ownerless_ids,
                    kurum_id__in=kurum_ids,
                ).values_list('user_id', 'kurum_id')
            )

    for p in still_unresolved:
        candidates: list[str] = []
        if p.tc_kimlik_no:
            candidates.append(p.tc_kimlik_no)
        email_stripped = p.email.strip() if p.email else ''
        if email_stripped:
            candidates.append(email_stripped)

        resolved_user = None
        for username in candidates:
            user = (
                users_by_exact_username.get(username)
                or users_by_lower_username.get(username.lower())
            )
            if not user and email_stripped:
                user = users_by_lower_email.get(email_stripped.lower())
            if not user:
                continue

            owner = owners_by_user_id.get(user.id)
            if owner and owner.id != p.id:
                if _same_person_identity(p, owner):
                    resolved_user = user
                    break
                continue

            if not owner and user.username != p.tc_kimlik_no:
                same_tenant = (user.id, p.kurum_id) in role_pairs
                same_name = (
                    user.first_name.strip().casefold() == p.ad.strip().casefold()
                    and user.last_name.strip().casefold() == p.soyad.strip().casefold()
                )
                if not same_tenant or not same_name:
                    continue

            resolved_user = user
            break

        result[p.id] = resolved_user

    return result


def personel_user_account_meta(personel: Personel, *, heal_link: bool = False) -> dict:
    """Detay API: hesap durumu + paylaşımlı kaynak bilgisi."""
    user = resolve_personel_user(personel, heal_link=heal_link)
    owner = Personel.objects.filter(user=user).select_related('sube').first() if user else None
    shared = bool(user and owner and owner.id != personel.id)
    return {
        'user': user,
        'has_user_account': user is not None,
        'user_account_shared': shared,
        'user_account_owner_personel_id': owner.id if shared and owner else None,
        'user_account_owner_sube_ad': owner.sube.ad if shared and owner and owner.sube else None,
    }
