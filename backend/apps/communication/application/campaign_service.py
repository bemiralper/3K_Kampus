"""
Toplu gönderim kampanyası — alıcı çözümleme ve yaşam döngüsü.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from django.core.exceptions import PermissionDenied, ValidationError
from django.db import transaction
from django.utils import timezone

from apps.coaching.services.coach_access import (
    get_coach_profile,
    is_resource_admin,
    scoped_student_ids,
)
from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.domain.enums import (
    CampaignStatus,
    Channel,
    MessageDirection,
    MessageStatus,
    MessageType,
    MetaTemplateStatus,
    RecipientType,
)
from apps.communication.domain.constants import OPT_IN_CATEGORY
from apps.communication.domain.models import OutboundCampaign
from apps.communication.infrastructure.repository import (
    ConversationRepository,
    MessageRepository,
    OutboundCampaignRepository,
    OutboundQueueRepository,
)



def _campaign_requires_template() -> bool:
    """
    Toplu gönderim yalnızca Meta onaylı şablonla yapılır.

    24 saatlik pencere kitlenin çok küçük bir kısmında açıktır; serbest metin
    toplu gönderimde alıcıların büyük bölümüne ulaşmaz.
    """
    from django.conf import settings

    return bool(getattr(settings, 'COMMUNICATION_CAMPAIGN_REQUIRE_TEMPLATE', True))


@dataclass
class AudienceRecipient:
    e164: str
    recipient_type: str
    ogrenci_id: int | None = None
    veli_id: int | None = None
    personel_id: int | None = None
    display_name: str = ''
    raw_phone: str = ''
    # Aynı numaraya bağlı diğer öğrenciler: (ogrenci_id, veli_id).
    linked_ogrenci_ids: list[int] = field(default_factory=list)
    student_links: list[tuple[int, int | None]] = field(default_factory=list)


@dataclass
class AudiencePreview:
    total_recipients: int = 0
    ogrenci_count: int = 0
    veli_count: int = 0
    personel_count: int = 0
    estimated_messages: int = 0
    invalid_phones: int = 0
    attachment_count: int = 0
    estimated_cost_usd: str = '0'
    ai_used: bool = False
    merged_count: int = 0
    recipients: list[AudienceRecipient] = field(default_factory=list)

    def to_dict(self, *, include_recipients: bool = False) -> dict[str, Any]:
        data = {
            'total_recipients': self.total_recipients,
            'ogrenci_count': self.ogrenci_count,
            'veli_count': self.veli_count,
            'personel_count': self.personel_count,
            'estimated_messages': self.estimated_messages,
            'invalid_phones': self.invalid_phones,
            'merged_count': self.merged_count,
            'attachment_count': self.attachment_count,
            'estimated_cost_usd': self.estimated_cost_usd,
            'ai_used': self.ai_used,
        }
        if include_recipients:
            data['recipients'] = [
                {
                    'e164': r.e164,
                    'recipient_type': r.recipient_type,
                    'ogrenci_id': r.ogrenci_id,
                    'veli_id': r.veli_id,
                    'personel_id': r.personel_id,
                    'display_name': r.display_name,
                }
                for r in self.recipients
            ]
        return data


# Sunucuda gerçekten uygulanan gelişmiş filtre anahtarları. Eskiden listede olan
# `whatsapp_default_only`, `rehber_ids`, `ogretmen_ids` hiçbir koleksiyoncuda
# kullanılmıyordu (M-04); yanıltıcı olduğu için kaldırıldı — ürün kararı 2:
# tüm veliler kitleye girer, `telefon` alanı kullanılır.
ADVANCED_FILTER_KEYS = frozenset({
    'sinif_seviyesi_ids', 'sinif_ids', 'alan_ids', 'coach_ids', 'school_ids',
    'kalemler', 'kalem_turu', 'kalem_id', 'giris_turu', 'kayit_turu', 'cinsiyet',
    'durum', 'mali_durum', 'has_phone', 'contact_kinds',
})


_ROLE_RANK = {
    RecipientType.VELI: 0,
    RecipientType.OGRENCI: 1,
    RecipientType.PERSONEL: 2,
}


def dedupe_key(e164: str, recipient_type: str, ogrenci_id) -> tuple:
    """Kampanya içinde tek WhatsApp anahtarı: normalize telefon.

    Aynı numara birden fazla öğrencinin velisiyse veya hem personel hem veli
    kaydıysa tek mesaj gider. `recipient_type` ve `ogrenci_id` çağrı
    uyumluluğu için durur; anahtara girmez.
    """
    del recipient_type, ogrenci_id
    phone = (e164 or '').strip()
    if phone:
        try:
            phone = ContactResolver.normalize(phone)
        except (ValidationError, Exception):
            pass
    return (phone,)


def recipient_links(recipient: AudienceRecipient) -> list[tuple[int, int | None]]:
    """(öğrenci, veli) çiftleri. Birincil kayıt önce gelir."""
    links: list[tuple[int, int | None]] = []
    seen: set[int] = set()

    def add(ogrenci_id, veli_id) -> None:
        if ogrenci_id is None:
            return
        try:
            oid = int(ogrenci_id)
        except (TypeError, ValueError):
            return
        if oid in seen:
            return
        seen.add(oid)
        vid: int | None
        try:
            vid = int(veli_id) if veli_id else None
        except (TypeError, ValueError):
            vid = None
        links.append((oid, vid))

    if recipient.recipient_type != RecipientType.PERSONEL:
        add(
            recipient.ogrenci_id,
            recipient.veli_id if recipient.recipient_type == RecipientType.VELI else None,
        )
    for item in recipient.student_links or []:
        if isinstance(item, (list, tuple)) and item:
            add(item[0], item[1] if len(item) > 1 else None)
        else:
            add(item, None)
    for oid in recipient.linked_ogrenci_ids or []:
        add(oid, None)
    return links


def apply_student_links(recipient: AudienceRecipient, links: list[tuple[int, int | None]]) -> None:
    """Birincil öğrenciyi ilk çift yapar; kalanı bağlı listeye yazar."""
    if recipient.recipient_type == RecipientType.PERSONEL or not links:
        recipient.student_links = list(links)
        recipient.linked_ogrenci_ids = [oid for oid, _vid in links]
        return
    primary_ogrenci, primary_veli = links[0]
    recipient.ogrenci_id = primary_ogrenci
    if recipient.recipient_type == RecipientType.VELI:
        recipient.veli_id = primary_veli
    recipient.student_links = list(links[1:])
    recipient.linked_ogrenci_ids = [oid for oid, _vid in links[1:]]


def recipient_student_ids(recipient: AudienceRecipient) -> list[int]:
    """Mesajda adı geçecek öğrenciler."""
    return [oid for oid, _vid in recipient_links(recipient)]


def join_tr(parts: list[str]) -> str:
    """'Ali', 'Ayşe' ve 'Mehmet' → 'Ali, Ayşe ve Mehmet'."""
    names = [p.strip() for p in parts if p and str(p).strip()]
    if not names:
        return ''
    if len(names) == 1:
        return names[0]
    if len(names) == 2:
        return f'{names[0]} ve {names[1]}'
    return ', '.join(names[:-1]) + f' ve {names[-1]}'


def _merge_recipients(current: AudienceRecipient, incoming: AudienceRecipient) -> AudienceRecipient:
    """Aynı numarada veli kaydı personel ve öğrenci kaydının önüne geçer."""
    current_rank = _ROLE_RANK.get(current.recipient_type, 9)
    incoming_rank = _ROLE_RANK.get(incoming.recipient_type, 9)
    if incoming_rank < current_rank:
        winner, loser = incoming, current
    else:
        winner, loser = current, incoming
    links = recipient_links(winner)
    seen = {oid for oid, _vid in links}
    for oid, vid in recipient_links(loser):
        if oid not in seen:
            links.append((oid, vid))
            seen.add(oid)
    apply_student_links(winner, links)
    if loser.personel_id and not winner.personel_id:
        winner.personel_id = loser.personel_id
    return winner


def remember_phone_key(seen: set[tuple], stored) -> None:
    """Eski (telefon, öğrenci) anahtarlarını da telefon bazında kapatır."""
    if not stored:
        return
    tup = tuple(stored) if not isinstance(stored, tuple) else stored
    seen.add(tup)
    phone = tup[0] if tup else None
    if isinstance(phone, str) and phone:
        seen.add(dedupe_key(phone, '', None))


class AudienceResolver:
    """Filtre JSON → alıcı listesi."""

    @classmethod
    def resolve(
        cls,
        kurum_id: int,
        filter_json: dict | None,
        *,
        user=None,
        include_invalid: bool = False,
    ) -> AudiencePreview:
        filter_json = filter_json or {}
        audience_type = filter_json.get('audience_type', 'filtered')
        egitim_yili_id = filter_json.get('egitim_yili_id')
        scope_sube_id = filter_json.get('sube_id')

        allowed_student_ids = cls._scope_student_ids(user, kurum_id, filter_json)
        # Taslağa yazılmış koç kapsamı (K-04): confirm / materialize / zamanlanmış
        # komut `user` bilmez; kapsam JSON'dan gelir ve canlı kapsamla kesişir.
        frozen_scope = cls._frozen_scope_ids(filter_json)
        if frozen_scope is not None:
            allowed_student_ids = (
                frozen_scope if allowed_student_ids is None
                else allowed_student_ids & frozen_scope
            )
        if allowed_student_ids is not None and not allowed_student_ids:
            return AudiencePreview()

        raw_entries: list[tuple[str, str, int | None, int | None, str]] = []

        if audience_type == 'query':
            from apps.communication.application.audience_query import AudienceQueryService

            result = AudienceQueryService.resolve(
                kurum_id,
                filter_json,
                user=user,
                context_sube_id=scope_sube_id,
                context_egitim_yili_id=egitim_yili_id,
                include_unsuitable=include_invalid,
                allowed_student_ids=allowed_student_ids,
            )
            preview = AudienceQueryService.to_audience_preview(result)
            if frozen_scope is not None:
                preview = cls._restrict_preview_to_scope(preview, frozen_scope)
            return preview

        if audience_type == 'advanced' or cls._has_advanced_filters(filter_json):
            raw_entries.extend(
                cls._collect_advanced(kurum_id, filter_json, allowed_student_ids)
            )
        elif audience_type == 'all_veliler':
            raw_entries.extend(
                cls._collect_veliler(kurum_id, allowed_student_ids, sube_id=scope_sube_id)
            )
        elif audience_type == 'all_ogrenciler':
            raw_entries.extend(
                cls._collect_ogrenciler(kurum_id, allowed_student_ids, sube_id=scope_sube_id)
            )
        elif audience_type == 'sinif':
            sinif_id = filter_json.get('sinif_id')
            if sinif_id:
                raw_entries.extend(
                    cls._collect_by_sinif(kurum_id, int(sinif_id), egitim_yili_id, allowed_student_ids)
                )
        elif audience_type == 'sube':
            sube_id = filter_json.get('sube_id')
            if sube_id:
                raw_entries.extend(
                    cls._collect_by_sube(kurum_id, int(sube_id), allowed_student_ids)
                )
        elif audience_type == 'coach_students':
            coach_id = filter_json.get('coach_id') or cls._coach_id_from_user(user)
            if coach_id:
                raw_entries.extend(cls._collect_coach_students(kurum_id, int(coach_id)))
        elif audience_type == 'coach_parents':
            coach_id = filter_json.get('coach_id') or cls._coach_id_from_user(user)
            if coach_id:
                raw_entries.extend(cls._collect_coach_parents(kurum_id, int(coach_id)))
        elif audience_type == 'custom_ids':
            ogrenci_ids = filter_json.get('ogrenci_ids') or []
            veli_ids = filter_json.get('veli_ids') or []
            personel_ids = filter_json.get('personel_ids') or []
            raw_entries.extend(cls._collect_custom_ids(
                kurum_id, ogrenci_ids, veli_ids, allowed_student_ids,
                personel_ids=personel_ids,
            ))
        elif audience_type == 'all_personeller':
            # Personel kitleleri koç öğrenci kapsamına bağlı değildir (yalnızca admin bulk).
            if allowed_student_ids is None:
                raw_entries.extend(cls._collect_personeller(kurum_id, filter_json))
        else:
            # filtered — combine optional filters
            if filter_json.get('sinif_id'):
                raw_entries.extend(
                    cls._collect_by_sinif(
                        kurum_id,
                        int(filter_json['sinif_id']),
                        egitim_yili_id,
                        allowed_student_ids,
                    )
                )
            if filter_json.get('sube_id'):
                raw_entries.extend(
                    cls._collect_by_sube(kurum_id, int(filter_json['sube_id']), allowed_student_ids)
                )
            if filter_json.get('coach_id'):
                raw_entries.extend(cls._collect_coach_parents(kurum_id, int(filter_json['coach_id'])))
            ogrenci_ids = filter_json.get('ogrenci_ids') or []
            veli_ids = filter_json.get('veli_ids') or []
            personel_ids = filter_json.get('personel_ids') or []
            if ogrenci_ids or veli_ids or personel_ids:
                raw_entries.extend(
                    cls._collect_custom_ids(
                        kurum_id, ogrenci_ids, veli_ids, allowed_student_ids,
                        personel_ids=personel_ids,
                    )
                )
            if not raw_entries and audience_type in ('filtered',):
                if filter_json.get('include_students'):
                    raw_entries.extend(
                        cls._collect_ogrenciler(kurum_id, allowed_student_ids, sube_id=scope_sube_id)
                    )
                if filter_json.get('include_veliler'):
                    raw_entries.extend(
                        cls._collect_veliler(kurum_id, allowed_student_ids, sube_id=scope_sube_id)
                    )

        raw_entries = cls._apply_manual_include_exclude(
            kurum_id, raw_entries, filter_json, allowed_student_ids,
        )
        if allowed_student_ids is not None:
            # Son güvence: hangi toplayıcıdan gelmiş olsun, kapsam dışı öğrenci/veli
            # ve öğrenci bağı olmayan personel satırları koç kitlesine girmez.
            raw_entries = [
                e for e in raw_entries
                if e[2] is not None and int(e[2]) in allowed_student_ids
            ]
        return cls._dedupe_and_count(raw_entries, include_invalid=include_invalid)

    @staticmethod
    def _frozen_scope_ids(filter_json: dict) -> set[int] | None:
        """`create_draft` sırasında yazılan koç kapsamı; yoksa None."""
        raw = filter_json.get('scope_student_ids')
        if raw is None:
            return None
        try:
            return {int(x) for x in raw}
        except (TypeError, ValueError):
            return set()

    @staticmethod
    def _restrict_preview_to_scope(preview: AudiencePreview, scope: set[int]) -> AudiencePreview:
        """Öğrenci bağı olmayan (personel vb.) alıcılar koç kapsamında yer almaz."""
        kept = []
        for recipient in preview.recipients:
            in_scope = [link for link in recipient_links(recipient) if link[0] in scope]
            if not in_scope:
                continue
            apply_student_links(recipient, in_scope)
            kept.append(recipient)
        return AudiencePreview(
            total_recipients=len(kept),
            ogrenci_count=sum(1 for r in kept if r.recipient_type == RecipientType.OGRENCI),
            veli_count=sum(1 for r in kept if r.recipient_type == RecipientType.VELI),
            personel_count=0,
            estimated_messages=len(kept),
            invalid_phones=preview.invalid_phones,
            attachment_count=preview.attachment_count,
            estimated_cost_usd=preview.estimated_cost_usd,
            ai_used=preview.ai_used,
            merged_count=preview.merged_count,
            recipients=kept,
        )

    @classmethod
    def _has_advanced_filters(cls, filter_json: dict) -> bool:
        return any(k in filter_json and filter_json[k] not in (None, '', [], {}) for k in ADVANCED_FILTER_KEYS)

    @classmethod
    def _collect_advanced(
        cls,
        kurum_id: int,
        filter_json: dict,
        allowed_student_ids,
    ) -> list[tuple]:
        from apps.ogrenci.domain.models import OgrenciVeli
        from apps.ogrenci.interfaces.list_helpers import build_kayit_queryset, parse_kalem_filter_param

        sube_id = filter_json.get('sube_id')
        if not sube_id:
            return []

        egitim_yili_id = filter_json.get('egitim_yili_id')
        sinif_ids = list(filter_json.get('sinif_ids') or [])
        if filter_json.get('sinif_id') and int(filter_json['sinif_id']) not in sinif_ids:
            sinif_ids.append(int(filter_json['sinif_id']))

        kalemler = filter_json.get('kalemler') or []
        if isinstance(kalemler, str):
            kalemler = parse_kalem_filter_param(kalemler)
        elif kalemler and isinstance(kalemler[0], dict):
            kalemler = [(k['turu'], int(k['id'])) for k in kalemler if k.get('turu') and k.get('id')]
        if not kalemler and filter_json.get('kalem_turu') and filter_json.get('kalem_id'):
            kalemler = [(filter_json['kalem_turu'], int(filter_json['kalem_id']))]

        coach_ids = list(filter_json.get('coach_ids') or [])
        if filter_json.get('coach_id'):
            coach_ids.append(int(filter_json['coach_id']))

        params = {
            'q': (filter_json.get('q') or '').strip(),
            'all_years': bool(filter_json.get('all_years')),
            'durum': filter_json.get('durum') or 'aktif',
            'sinif_seviyesi_ids': list(filter_json.get('sinif_seviyesi_ids') or []),
            'giris_turu': filter_json.get('giris_turu') or None,
            'kayit_turu': filter_json.get('kayit_turu') or None,
            'cinsiyet': filter_json.get('cinsiyet') or None,
            'paket_id': filter_json.get('paket_id'),
            'paket_turu': filter_json.get('paket_turu') or None,
            'kalemler': kalemler,
            'sinif_ids': sinif_ids,
            'school_ids': list(filter_json.get('school_ids') or []),
            'alan_ids': list(filter_json.get('alan_ids') or []),
            'coach_ids': coach_ids,
            'kayit_tarihi_bas': None,
            'kayit_tarihi_bit': None,
            'sort': 'created_at_desc',
        }
        ctx = {
            'kurum_id': kurum_id,
            'sube_id': int(sube_id),
            'egitim_yili_id': int(egitim_yili_id) if egitim_yili_id else None,
        }
        qs, _ = build_kayit_queryset(ctx, params, apply_durum=True)
        ogrenci_ids = list(qs.values_list('ogrenci_id', flat=True).distinct())
        if allowed_student_ids is not None:
            ogrenci_ids = [oid for oid in ogrenci_ids if oid in allowed_student_ids]

        mali = filter_json.get('mali_durum')
        if mali in ('borclu', 'borcu_yok', 'geciken'):
            ogrenci_ids = cls._filter_by_mali(kurum_id, int(sube_id), ogrenci_ids, mali)

        if not ogrenci_ids:
            return []

        contact_kinds = set(filter_json.get('contact_kinds') or ['ogrenci', 'anne', 'baba', 'vasi'])
        entries: list[tuple] = []

        if 'ogrenci' in contact_kinds:
            from apps.ogrenci.domain.models import Ogrenci
            oqs = Ogrenci.objects.filter(id__in=ogrenci_ids, kurum_id=kurum_id)
            if filter_json.get('has_phone') is True:
                oqs = oqs.exclude(telefon='')
            elif filter_json.get('has_phone') is False:
                oqs = oqs.filter(telefon='')
            for o in oqs:
                if not o.telefon and filter_json.get('has_phone') is not False:
                    continue
                if o.telefon and o.whatsapp_uygun:
                    entries.append((o.telefon, RecipientType.OGRENCI, o.id, None, o.tam_ad))

        veli_kinds = contact_kinds & {'anne', 'baba', 'vasi', 'veli'}
        if veli_kinds:
            veli_qs = OgrenciVeli.objects.filter(
                ogrenci_id__in=ogrenci_ids,
            ).exclude(telefon='').select_related('ogrenci')
            if 'veli' not in veli_kinds:
                veli_qs = veli_qs.filter(veli_turu__in=list(veli_kinds))
            for veli in veli_qs:
                if not ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                    continue
                entries.append((
                    veli.telefon,
                    RecipientType.VELI,
                    veli.ogrenci_id,
                    veli.id,
                    veli.tam_ad,
                ))
        return entries

    @classmethod
    def _filter_by_mali(
        cls,
        kurum_id: int,
        sube_id: int,
        ogrenci_ids: list[int],
        mali: str,
    ) -> list[int]:
        if not ogrenci_ids:
            return []
        from apps.odeme_takip.domain.models import Sozlesme, Taksit
        from apps.odeme_takip.domain.enums import SozlesmeDurum
        from apps.odeme_takip.domain.overdue import overdue_base_q

        soz = Sozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            ogrenci_id__in=ogrenci_ids,
            durum=SozlesmeDurum.AKTIF,
        )
        if mali == 'geciken':
            overdue = (
                Taksit.objects.filter(sozlesme__in=soz)
                .filter(overdue_base_q())
                .values_list('sozlesme__ogrenci_id', flat=True)
                .distinct()
            )
            return list(set(overdue) & set(ogrenci_ids))

        debt_ids = set()
        for s in soz:
            kalan = float(getattr(s, 'kalan_borc', 0) or 0)
            if kalan > 0.01:
                debt_ids.add(s.ogrenci_id)
        if mali == 'borclu':
            return [oid for oid in ogrenci_ids if oid in debt_ids]
        if mali == 'borcu_yok':
            return [oid for oid in ogrenci_ids if oid not in debt_ids]
        return ogrenci_ids

    @classmethod
    def _apply_manual_include_exclude(
        cls,
        kurum_id: int,
        raw_entries: list[tuple],
        filter_json: dict,
        allowed_student_ids,
    ) -> list[tuple]:
        excluded_ogrenci = set(int(x) for x in (filter_json.get('excluded_ogrenci_ids') or []))
        excluded_veli = set(int(x) for x in (filter_json.get('excluded_veli_ids') or []))
        excluded_personel = set(int(x) for x in (filter_json.get('excluded_personel_ids') or []))
        # Legacy keys
        excluded_ids = set(int(x) for x in (filter_json.get('excluded_ids') or []))

        filtered = []
        for entry in raw_entries:
            if len(entry) >= 6:
                phone, rtype, oid, vid, name, pid = entry[:6]
            else:
                phone, rtype, oid, vid, name = entry[:5]
                pid = None
            if oid and (oid in excluded_ogrenci or oid in excluded_ids):
                continue
            if vid and (vid in excluded_veli or vid in excluded_ids):
                continue
            if pid and pid in excluded_personel:
                continue
            filtered.append(entry)

        include_ogrenci = filter_json.get('included_ogrenci_ids') or filter_json.get('included_ids') or []
        include_veli = filter_json.get('included_veli_ids') or []
        include_personel = filter_json.get('included_personel_ids') or []
        if include_ogrenci or include_veli or include_personel:
            filtered.extend(
                cls._collect_custom_ids(
                    kurum_id,
                    include_ogrenci if include_ogrenci else [],
                    include_veli,
                    allowed_student_ids,
                    personel_ids=include_personel or None,
                )
            )
        return filtered

    @classmethod
    def _collect_personeller(cls, kurum_id: int, filter_json: dict) -> list[tuple]:
        """Aktif personeller — opsiyonel rol / şube / eğitim yılı filtresi."""
        from django.db.models import Q

        from apps.personel.domain.models import Personel, PersonelGorevlendirme

        rol_ids = [int(x) for x in (filter_json.get('rol_ids') or []) if x is not None]
        sube_id = filter_json.get('sube_id')
        egitim_yili_id = filter_json.get('egitim_yili_id')

        qs = Personel.objects.filter(kurum_id=kurum_id, aktif_mi=True)

        if rol_ids:
            # Rol seçiliyse görevlendirmeden çöz (eğitim yılı / şube daraltması ile).
            gorev_qs = PersonelGorevlendirme.objects.filter(
                kurum_id=kurum_id,
                aktif_mi=True,
                rol_id__in=rol_ids,
            )
            if sube_id:
                gorev_qs = gorev_qs.filter(gorev_sube_id=int(sube_id))
            if egitim_yili_id:
                gorev_qs = gorev_qs.filter(egitim_yili_id=int(egitim_yili_id))
            personel_ids = list(gorev_qs.values_list('personel_id', flat=True).distinct())
            if not personel_ids:
                return []
            qs = qs.filter(id__in=personel_ids)
        elif sube_id:
            # Ev şubesi veya bu şubede aktif görevlendirme
            gorev_qs = PersonelGorevlendirme.objects.filter(
                kurum_id=kurum_id,
                aktif_mi=True,
                gorev_sube_id=int(sube_id),
            )
            if egitim_yili_id:
                gorev_qs = gorev_qs.filter(egitim_yili_id=int(egitim_yili_id))
            gorev_ids = gorev_qs.values_list('personel_id', flat=True)
            qs = qs.filter(Q(sube_id=int(sube_id)) | Q(id__in=gorev_ids))

        entries: list[tuple] = []
        for p in qs:
            phone = (getattr(p, 'cep_telefon', None) or getattr(p, 'telefon', None) or '').strip()
            if not phone:
                continue
            entries.append((
                phone,
                RecipientType.PERSONEL,
                None,
                None,
                p.tam_ad,
                p.id,
            ))
        return entries

    #: Koç (bulk yetkili olsa da) yalnız bu kitle tiplerini kullanabilir (ürün kararı 6).
    COACH_AUDIENCE_TYPES = frozenset({
        'query', 'coach_students', 'coach_parents', 'custom_ids', 'filtered',
    })

    @classmethod
    def _scope_student_ids(cls, user, kurum_id: int, filter_json: dict):
        """Kullanıcının kitle kapsamı: None = kısıt yok; set = yalnız bu öğrenciler.

        Koç profili olan, yönetici olmayan kullanıcı `communication.bulk`
        taşısa bile HER kitle tipinde kendi öğrencileriyle sınırlıdır — önizleme,
        alıcı listesi ve gönderim aynı kuralı uygular (H-08). Eskiden bulk
        yetkisi legacy tiplerde (`all_veliler` vb.) kapsamı kaldırıyordu.
        """
        if not user or not user.is_authenticated:
            return None
        from apps.communication.application.coach_scope import is_coach_bulk_user
        from apps.communication.permissions import user_can_bulk_communicate

        audience_type = filter_json.get('audience_type', '')
        if is_coach_bulk_user(user):
            if audience_type and audience_type not in cls.COACH_AUDIENCE_TYPES:
                raise PermissionDenied('Koç yalnızca kendi öğrenci/veli kitlesine gönderebilir.')
            allowed = scoped_student_ids(user)
            return set(allowed) if allowed is not None else set()
        if is_resource_admin(user) or user_can_bulk_communicate(user):
            if audience_type in ('coach_students', 'coach_parents'):
                coach_id = filter_json.get('coach_id') or cls._coach_id_from_user(user)
                if coach_id and not is_resource_admin(user):
                    return cls._student_ids_for_coach(int(coach_id))
            return None
        allowed = scoped_student_ids(user)
        return allowed

    @classmethod
    def _coach_id_from_user(cls, user) -> int | None:
        profile = get_coach_profile(user)
        return profile.id if profile else None

    @classmethod
    def _student_ids_for_coach(cls, coach_id: int) -> set[int]:
        from apps.coaching.models import CoachStudentAssignment

        return set(
            CoachStudentAssignment.objects.filter(
                coach_id=coach_id,
                end_date__isnull=True,
            ).values_list('student_id', flat=True)
        )

    @classmethod
    def _collect_veliler(cls, kurum_id: int, allowed_student_ids, *, sube_id=None) -> list[tuple]:
        from apps.ogrenci.domain.models import OgrenciVeli
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        qs = OgrenciVeli.objects.filter(
            ogrenci__kurum_id=kurum_id,
            ogrenci__aktif_mi=True,
        ).exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE).exclude(telefon='').select_related('ogrenci')
        # Şube bağlamı verildiyse kurum geneli yerine o şube (M-05)
        if sube_id:
            qs = qs.filter(ogrenci__sube_id=int(sube_id))
        if allowed_student_ids is not None:
            qs = qs.filter(ogrenci_id__in=allowed_student_ids)
        entries = []
        for veli in qs:
            if not ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                continue
            entries.append((
                veli.telefon,
                RecipientType.VELI,
                veli.ogrenci_id,
                veli.id,
                veli.tam_ad,
            ))
        return entries

    @classmethod
    def _collect_ogrenciler(cls, kurum_id: int, allowed_student_ids, *, sube_id=None) -> list[tuple]:
        from apps.ogrenci.domain.models import Ogrenci
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        qs = Ogrenci.objects.filter(
            kurum_id=kurum_id, aktif_mi=True, whatsapp_uygun=True,
        ).exclude(kayit_turu=GUNU_BIRLIK_CODE).exclude(telefon='')
        if sube_id:
            qs = qs.filter(sube_id=int(sube_id))
        if allowed_student_ids is not None:
            qs = qs.filter(id__in=allowed_student_ids)
        return [
            (o.telefon, RecipientType.OGRENCI, o.id, None, o.tam_ad)
            for o in qs
        ]

    @classmethod
    def _collect_by_sinif(
        cls,
        kurum_id: int,
        sinif_id: int,
        egitim_yili_id,
        allowed_student_ids,
    ) -> list[tuple]:
        from apps.ogrenci.domain.models import OgrenciKayit, OgrenciVeli
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        qs = (
            OgrenciKayit.objects.filter(
                kurum_id=kurum_id,
                sinif_id=sinif_id,
                aktif_mi=True,
                ogrenci__aktif_mi=True,
            )
            .exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
            .select_related('ogrenci')
        )
        if egitim_yili_id:
            qs = qs.filter(egitim_yili_id=int(egitim_yili_id))
        if allowed_student_ids is not None:
            qs = qs.filter(ogrenci_id__in=allowed_student_ids)

        entries: list[tuple] = []
        ogrenci_ids = list(qs.values_list('ogrenci_id', flat=True))
        for kayit in qs:
            o = kayit.ogrenci
            if o.telefon and o.whatsapp_uygun:
                entries.append((o.telefon, RecipientType.OGRENCI, o.id, None, o.tam_ad))

        veli_qs = OgrenciVeli.objects.filter(
            ogrenci_id__in=ogrenci_ids,
        ).exclude(telefon='').select_related('ogrenci')
        for veli in veli_qs:
            if ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                entries.append((
                    veli.telefon,
                    RecipientType.VELI,
                    veli.ogrenci_id,
                    veli.id,
                    veli.tam_ad,
                ))
        return entries

    @classmethod
    def _collect_by_sube(cls, kurum_id: int, sube_id: int, allowed_student_ids) -> list[tuple]:
        from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        qs = (
            Ogrenci.objects.filter(
                kurum_id=kurum_id,
                sube_id=sube_id,
                aktif_mi=True,
            )
            .exclude(kayit_turu=GUNU_BIRLIK_CODE)
            .exclude(telefon='')
        )
        if allowed_student_ids is not None:
            qs = qs.filter(id__in=allowed_student_ids)
        entries = [
            (o.telefon, RecipientType.OGRENCI, o.id, None, o.tam_ad)
            for o in qs
            if o.whatsapp_uygun
        ]
        ogrenci_ids = list(qs.values_list('id', flat=True))
        veli_qs = OgrenciVeli.objects.filter(ogrenci_id__in=ogrenci_ids).exclude(telefon='')
        for veli in veli_qs:
            if ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                entries.append((
                    veli.telefon,
                    RecipientType.VELI,
                    veli.ogrenci_id,
                    veli.id,
                    veli.tam_ad,
                ))
        return entries

    @classmethod
    def _collect_coach_students(cls, kurum_id: int, coach_id: int) -> list[tuple]:
        student_ids = cls._student_ids_for_coach(coach_id)
        return cls._collect_ogrenciler(kurum_id, student_ids)

    @classmethod
    def _collect_coach_parents(cls, kurum_id: int, coach_id: int) -> list[tuple]:
        from apps.ogrenci.domain.models import OgrenciVeli
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        student_ids = cls._student_ids_for_coach(coach_id)
        if not student_ids:
            return []
        veli_qs = OgrenciVeli.objects.filter(
            ogrenci_id__in=student_ids,
            ogrenci__kurum_id=kurum_id,
            ogrenci__aktif_mi=True,
        ).exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE).exclude(telefon='')
        entries = []
        for veli in veli_qs:
            if ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                entries.append((
                    veli.telefon,
                    RecipientType.VELI,
                    veli.ogrenci_id,
                    veli.id,
                    veli.tam_ad,
                ))
        return entries

    @classmethod
    def _collect_custom_ids(
        cls,
        kurum_id: int,
        ogrenci_ids: list,
        veli_ids: list,
        allowed_student_ids,
        *,
        personel_ids: list | None = None,
    ) -> list[tuple]:
        from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli

        entries: list[tuple] = []
        if ogrenci_ids:
            qs = Ogrenci.objects.filter(
                kurum_id=kurum_id,
                id__in=ogrenci_ids,
                aktif_mi=True,
            ).exclude(telefon='')
            if allowed_student_ids is not None:
                qs = qs.filter(id__in=allowed_student_ids)
            for o in qs:
                if o.whatsapp_uygun:
                    entries.append((o.telefon, RecipientType.OGRENCI, o.id, None, o.tam_ad))

        if veli_ids:
            veli_qs = OgrenciVeli.objects.filter(
                id__in=veli_ids,
                ogrenci__kurum_id=kurum_id,
                ogrenci__aktif_mi=True,  # pasif öğrencinin velisi elle de eklenemez (ürün kararı 3)
            ).exclude(telefon='').select_related('ogrenci')
            if allowed_student_ids is not None:
                veli_qs = veli_qs.filter(ogrenci_id__in=allowed_student_ids)
            for veli in veli_qs:
                if ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY):
                    entries.append((
                        veli.telefon,
                        RecipientType.VELI,
                        veli.ogrenci_id,
                        veli.id,
                        veli.tam_ad,
                    ))

        # Koç kapsamı (allowed_student_ids) personel seçimine izin vermez
        if personel_ids and allowed_student_ids is None:
            from apps.personel.domain.models import Personel

            pqs = Personel.objects.filter(
                kurum_id=kurum_id,
                id__in=personel_ids,
                aktif_mi=True,
            )
            for p in pqs:
                phone = (getattr(p, 'cep_telefon', None) or getattr(p, 'telefon', None) or '').strip()
                if not phone:
                    continue
                entries.append((
                    phone,
                    RecipientType.PERSONEL,
                    None,
                    None,
                    p.tam_ad,
                    p.id,
                ))
        return entries

    @classmethod
    def _dedupe_and_count(
        cls,
        raw_entries: list[tuple],
        *,
        include_invalid: bool = False,
    ) -> AudiencePreview:
        by_phone: dict[str, AudienceRecipient] = {}
        order: list[str] = []
        invalid = 0
        merged = 0

        for entry in raw_entries:
            if len(entry) >= 6:
                phone, rtype, ogrenci_id, veli_id, display_name, personel_id = entry[:6]
            else:
                phone, rtype, ogrenci_id, veli_id, display_name = entry[:5]
                personel_id = None
            try:
                e164 = ContactResolver.normalize(phone)
            except (ValidationError, Exception):
                invalid += 1
                continue
            candidate = AudienceRecipient(
                e164=e164,
                recipient_type=rtype,
                ogrenci_id=ogrenci_id,
                veli_id=veli_id,
                personel_id=personel_id,
                display_name=display_name,
                raw_phone=phone,
            )
            current = by_phone.get(e164)
            if current is None:
                by_phone[e164] = candidate
                order.append(e164)
                continue
            merged += 1
            by_phone[e164] = _merge_recipients(current, candidate)

        recipients = [by_phone[phone] for phone in order]
        ogrenci_count = sum(1 for r in recipients if r.recipient_type == RecipientType.OGRENCI)
        veli_count = sum(1 for r in recipients if r.recipient_type == RecipientType.VELI)
        personel_count = sum(1 for r in recipients if r.recipient_type == RecipientType.PERSONEL)

        preview = AudiencePreview(
            total_recipients=len(recipients),
            ogrenci_count=ogrenci_count,
            veli_count=veli_count,
            personel_count=personel_count,
            estimated_messages=len(recipients),
            invalid_phones=invalid,
            merged_count=merged,
            recipients=recipients,
        )
        return preview


_ALLOWED_USER_SEND_OPTIONS = frozenset({
    'template_context',
    'quiet_hours_ack',
    'notes',
})


def _sanitize_user_send_options(raw_options) -> dict:
    """Kullanıcıdan gelen send_options içinden yalnızca güvenli alanları alır.

    `channel_config_id`, `account_id`, `template_name`, `template_language`,
    `template_components_json`, `session_fallback` gibi sistem alanları enjekte
    edilerek hat/kurum yetkisi ve Meta şablon doğrulaması atlatılamaz.
    """
    if not isinstance(raw_options, dict):
        return {}
    return {k: v for k, v in raw_options.items() if k in _ALLOWED_USER_SEND_OPTIONS}


class CampaignService:
    """Kampanya CRUD ve kuyruk üretimi."""

    @staticmethod
    def _validate_attachment_header_match(attachments, header_type: str) -> None:
        """Ek MIME tipi ile Meta şablon header türünün uyumunu zorunlu kılar."""
        htype = (header_type or '').upper()
        if not attachments:
            if htype in ('IMAGE', 'DOCUMENT', 'VIDEO'):
                raise ValidationError(
                    f'Seçilen şablon {htype} header bekliyor ancak ek yok. '
                    'Metin duyurusu için TEXT header’lı şablon seçin '
                    '(örn. duyuru_metin) veya uygun ek yükleyin.',
                )
            return
        mime = (attachments[0].mime_type or '').lower()
        if mime.startswith('image/'):
            if htype != 'IMAGE':
                raise ValidationError(
                    'Görsel ek yüklendi; IMAGE header’lı şablon seçin '
                    '(örn. duyuru_gorsel).',
                )
        else:
            if htype != 'DOCUMENT':
                raise ValidationError(
                    'PDF/belge ek yüklendi; DOCUMENT header’lı şablon seçin '
                    '(örn. duyuru_pdf).',
                )

    def preview(
        self,
        kurum_id: int,
        filter_json: dict | None,
        *,
        user=None,
        attachment_count: int = 0,
        ai_used: bool = False,
    ) -> dict:
        from apps.communication.application.cost_estimator import estimate_campaign_cost

        preview = AudienceResolver.resolve(kurum_id, filter_json, user=user)
        preview.attachment_count = attachment_count
        preview.ai_used = ai_used
        cost = estimate_campaign_cost(preview.estimated_messages, attachment_count=attachment_count)
        preview.estimated_cost_usd = str(cost)
        return preview.to_dict()

    def resolve_recipients(
        self,
        kurum_id: int,
        filter_json: dict | None,
        *,
        user=None,
    ) -> dict:
        preview = AudienceResolver.resolve(kurum_id, filter_json, user=user, include_invalid=True)
        return preview.to_dict(include_recipients=True)

    def create_draft(
        self,
        kurum_id: int,
        *,
        created_by_id: int | None,
        sube_id: int | None = None,
        title: str = '',
        body: str = '',
        template_name: str = '',
        template_language: str = 'tr',
        template_components_json: list | None = None,
        audience_filter: dict | None = None,
        user=None,
        attachment_ids: list | None = None,
        template_id=None,
        scheduled_at=None,
        send_options: dict | None = None,
        save_as_template: bool = False,
        template_category: str = '',
        channel_config_id=None,
        client_token: str = '',
    ) -> OutboundCampaign:
        from apps.communication.application.account_resolver import AccountResolveError, AccountResolver
        from apps.communication.application.cost_estimator import estimate_campaign_cost
        from apps.communication.application.template_service import TemplateService
        from apps.communication.domain.models import CampaignAttachment, MessageTemplate

        audience_filter = audience_filter or {}
        if sube_id:
            audience_type = audience_filter.get('audience_type')
            if audience_type in (
                'all_veliler', 'all_ogrenciler', 'all_personeller', 'advanced', 'filtered', 'query',
            ):
                audience_filter = {**audience_filter, 'sube_id': sube_id}
            elif not audience_filter.get('sube_id'):
                audience_filter = {**audience_filter, 'sube_id': sube_id}
        if (
            user
            and user.is_authenticated
            and not getattr(user, 'is_superuser', False)
            and audience_filter.get('sube_id') not in (None, '')
        ):
            from shared.sube_access import get_allowed_subeler_for_user
            try:
                target_sube_id = int(audience_filter['sube_id'])
            except (TypeError, ValueError):
                raise ValidationError('Geçersiz şube seçimi.')
            if not get_allowed_subeler_for_user(user, kurum_id=kurum_id).filter(id=target_sube_id).exists():
                raise PermissionDenied('Bu şubedeki alıcılara gönderim yetkiniz yok.')
        if not body and not template_name and not template_id:
            raise ValidationError('Mesaj metni veya şablon adı zorunludur.')

        # İstemciden gelen kapsam anahtarları sunucu politikası değildir — sil;
        # kapsamı aşağıda yalnız sunucu yazar (L-01).
        audience_filter = {
            k: v for k, v in audience_filter.items()
            if k not in ('scope_student_ids', 'scope_user_id')
        }
        self._validate_audience_scope(kurum_id, audience_filter, user)
        # Koç kapsamını taslağa dondur: confirm/materialize ve zamanlanmış komut
        # `user` bilmeden aynı kapsamı uygular (K-04).
        frozen = self._scope_to_freeze(user)
        if frozen is not None:
            audience_filter = {
                **audience_filter,
                'scope_student_ids': sorted(frozen),
                'scope_user_id': getattr(user, 'id', None),
            }

        from apps.communication.infrastructure.repository import ChannelConfigRepository

        try:
            channel_config = AccountResolver.resolve(
                kurum_id=kurum_id,
                user=user,
                sube_id=sube_id,
                preferred_id=channel_config_id,
                raise_if_missing=bool(channel_config_id),
            )
        except AccountResolveError as exc:
            raise ValidationError(exc.message) from exc
        if channel_config is None:
            # Geriye uyum: henüz hesap tanımlanmamış kurumlarda stub/env gönderim
            channel_config = ChannelConfigRepository.get_whatsapp_config(kurum_id)

        attachment_ids = attachment_ids or []
        attachment_qs = CampaignAttachment.objects.filter(kurum_id=kurum_id, id__in=attachment_ids)
        if sube_id:
            attachment_qs = attachment_qs.filter(sube_id=sube_id)
        attachments = list(attachment_qs)
        if attachment_ids and len(attachments) != len(set(str(a) for a in attachment_ids)):
            raise ValidationError('Geçersiz ek dosya kimliği.')

        message_template = None
        if template_id:
            template_qs = MessageTemplate.objects.filter(
                kurum_id=kurum_id,
                id=template_id,
                is_active=True,
            )
            if sube_id:
                template_qs = template_qs.filter(sube_id=sube_id)
            message_template = template_qs.first()
            if not message_template:
                raise ValidationError('Şablon bulunamadı.')
            if not body:
                body = message_template.body
            # Uygulama şablonunun Meta karşılığı varsa toplu gönderim onu kullanır
            if not template_name and message_template.meta_template_id:
                paired = message_template.meta_template
                if paired and paired.status == MetaTemplateStatus.APPROVED:
                    template_name = paired.name
                    template_language = paired.language or template_language

        if not template_name and _campaign_requires_template():
            raise ValidationError(
                'Toplu gönderimde Meta onaylı bir şablon seçilmelidir. WhatsApp, '
                'toplu serbest metin mesajlarını iletmez.',
            )

        preview_data = AudienceResolver.resolve(kurum_id, audience_filter, user=user)
        if preview_data.total_recipients == 0:
            raise ValidationError('Seçilen filtreye uygun alıcı bulunamadı.')

        if template_name:
            from apps.communication.application.meta_template_service import MetaTemplateService
            from apps.communication.application.template_media_header import (
                meta_template_header_type,
            )
            from apps.communication.domain.models import WhatsAppMetaTemplate

            lang = template_language or 'tr'
            acct_id = channel_config.id if channel_config else channel_config_id
            approved = MetaTemplateService.get_approved(
                kurum_id,
                name=template_name,
                language=lang,
                channel_config_id=acct_id,
            )
            if approved is None:
                blocked = WhatsAppMetaTemplate.objects.filter(
                    kurum_id=kurum_id,
                    name=template_name,
                    language=lang,
                ).exclude(status=MetaTemplateStatus.APPROVED).first()
                if blocked:
                    raise ValidationError(
                        f'Meta şablon onaylı değil (durum: {blocked.status}). '
                        'Yalnızca onaylanmış şablonlar gönderilebilir.',
                    )
            else:
                if not body:
                    body = approved.body_named
                header_type = meta_template_header_type(approved)
                self._validate_attachment_header_match(attachments, header_type)
            audience_filter = {
                **audience_filter,
                'template_name': template_name,
                'template_language': lang,
            }
            if acct_id:
                audience_filter['channel_config_id'] = str(acct_id)
            if template_components_json:
                audience_filter['template_components_json'] = template_components_json

        cost = estimate_campaign_cost(
            preview_data.estimated_messages,
            attachment_count=len(attachments),
        )

        send_options = _sanitize_user_send_options(send_options)
        if scheduled_at:
            send_options = {**send_options, 'scheduled': True}
        # Manuel şablon değişkenleri (örn. {{mesaj}}) — gönderimde context'e eklenir
        template_context = send_options.get('template_context')
        if isinstance(template_context, dict) and template_context:
            audience_filter = {
                **audience_filter,
                'template_context': {
                    str(k): ('' if v is None else str(v))
                    for k, v in template_context.items()
                },
            }

        campaign = OutboundCampaignRepository.create_draft(
            kurum_id,
            created_by_id,
            {
                'sube_id': sube_id,
                'channel_config': channel_config,
                'title': title or f'Toplu gönderim {timezone.now():%d.%m.%Y %H:%M}',
                'body_template': body or template_name,
                'recipient_filter_json': audience_filter,
                'preview_stats_json': {
                    **preview_data.to_dict(),
                    'attachment_count': len(attachments),
                    'estimated_cost_usd': str(cost),
                },
                'total_recipients': preview_data.total_recipients,
                'status': CampaignStatus.DRAFT,
                'template': message_template,
                'scheduled_at': scheduled_at,
                'send_options_json': send_options,
                'client_token': (client_token or '')[:64],
                'estimated_cost_usd': cost,
            },
        )

        if attachments:
            campaign.attachments.set(attachments)

        if save_as_template and body and user:
            TemplateService().create(
                kurum_id,
                sube_id=sube_id,
                user=user,
                name=title or f'Şablon {timezone.now():%d.%m.%Y}',
                body=body,
                category=template_category or 'ozel',
                attachment_ids_json=[str(a.id) for a in attachments],
            )

        if message_template:
            TemplateService().increment_usage(message_template)

        return campaign

    def confirm(
        self,
        campaign: OutboundCampaign,
        *,
        sender_user_id: int | None = None,
        enqueue_async: bool = False,
    ) -> OutboundCampaign:
        """
        Kampanyayı onayla.

        HTTP isteklerinde enqueue_async=True: alıcı kuyruğu arka planda üretilir,
        yanıt hemen CONFIRMED döner (45 sn tarayıcı timeout'una takılmaz).
        Cron / test / hook'lar varsayılan senkron yolu kullanır.
        """
        from apps.communication.application.celery_dispatch import dispatch_materialize_campaign

        with transaction.atomic():
            locked = OutboundCampaign.objects.select_for_update().get(pk=campaign.pk)

            if locked.status in (
                CampaignStatus.QUEUED,
                CampaignStatus.PROCESSING,
                CampaignStatus.COMPLETED,
                CampaignStatus.PARTIAL,
            ):
                return locked

            if locked.status == CampaignStatus.CONFIRMED:
                if locked.scheduled_at and locked.scheduled_at > timezone.now():
                    return locked
                if enqueue_async:
                    campaign_id = locked.id
                    transaction.on_commit(
                        lambda: dispatch_materialize_campaign(campaign_id, sender_user_id),
                    )
                    return locked
            elif locked.status != CampaignStatus.DRAFT:
                raise ValidationError('Sadece taslak kampanyalar onaylanabilir.')
            else:
                if locked.scheduled_at and locked.scheduled_at > timezone.now():
                    locked.status = CampaignStatus.CONFIRMED
                    locked.save(update_fields=['status', 'updated_at'])
                    return locked

                if not locked.total_recipients:
                    preview = AudienceResolver.resolve(
                        locked.kurum_id,
                        locked.recipient_filter_json,
                    )
                    if preview.total_recipients == 0:
                        raise ValidationError('Alıcı listesi boş.')
                    locked.total_recipients = preview.total_recipients
                    locked.preview_stats_json = preview.to_dict()

                locked.status = CampaignStatus.CONFIRMED
                locked.save(update_fields=[
                    'status', 'total_recipients', 'preview_stats_json', 'updated_at',
                ])

                if enqueue_async:
                    campaign_id = locked.id
                    transaction.on_commit(
                        lambda: dispatch_materialize_campaign(campaign_id, sender_user_id),
                    )
                    return locked

        return self.materialize_queue(locked, sender_user_id=sender_user_id)

    #: Parçalı materialize: her dilim kendi transaction'ında (H-06)
    MATERIALIZE_CHUNK_SIZE = 300

    def materialize_queue(
        self,
        campaign: OutboundCampaign,
        *,
        sender_user_id: int | None = None,
        chunk_size: int | None = None,
    ) -> OutboundCampaign:
        """Alıcı listesini mesaj + outbound kuyruk kayıtlarına çevir.

        Eskiden tek dev transaction'dı (10k alıcıda dakikalarca kilit, thread
        düşünce hiç kayıt yok). Şimdi:
        - Kısa bir kilitli adımda durum kontrolü ve `materialized_count` okunur,
        - alıcılar `MATERIALIZE_CHUNK_SIZE`'lık dilimlerde ayrı transaction'larda
          yazılır, her dilim sonunda ilerleme damgalanır,
        - yarıda kalan iş (deploy/timeout) `materialized_count`'tan devam eder,
        - dilimler arasında iptal isteği görülürse durur,
        - şablon onayı gönderim anında değil burada da doğrulanır (M-02),
        - `Message.body` Meta'ya giden parametrelerle aynı yoldan üretilir (M-01).
        """
        chunk = int(chunk_size or self.MATERIALIZE_CHUNK_SIZE)

        # Aynı kampanyayı iki süreç (arka plan thread + cron / Celery) aynı anda
        # üretmesin: oturum düzeyi advisory lock; alınamazsa diğeri çalışıyordur.
        if not self._try_materialize_lock(campaign.pk):
            return OutboundCampaign.objects.get(pk=campaign.pk)
        try:
            return self._materialize_locked(
                campaign, sender_user_id=sender_user_id, chunk=chunk,
            )
        finally:
            self._release_materialize_lock(campaign.pk)

    @staticmethod
    def _materialize_lock_key(campaign_pk) -> str:
        return f'comm:campaign:materialize:{campaign_pk}'

    @classmethod
    def _try_materialize_lock(cls, campaign_pk) -> bool:
        from django.db import connection

        if connection.vendor != 'postgresql':
            return True
        with connection.cursor() as cur:
            cur.execute('SELECT pg_try_advisory_lock(hashtext(%s))', [cls._materialize_lock_key(campaign_pk)])
            return bool(cur.fetchone()[0])

    @classmethod
    def _release_materialize_lock(cls, campaign_pk) -> None:
        from django.db import connection

        if connection.vendor != 'postgresql':
            return
        try:
            with connection.cursor() as cur:
                cur.execute('SELECT pg_advisory_unlock(hashtext(%s))', [cls._materialize_lock_key(campaign_pk)])
        except Exception:  # bağlantı kapanmış olabilir; kilit zaten düşer
            pass

    def _materialize_locked(
        self,
        campaign: OutboundCampaign,
        *,
        sender_user_id: int | None,
        chunk: int,
    ) -> OutboundCampaign:
        from apps.communication.application.meta_template_mapper import render_body_with_parameters
        from apps.communication.application.meta_template_service import MetaTemplateService
        from apps.communication.application.variable_resolver import (
            aktif_sinif_ad,
            build_recipient_context,
            resolve_variables,
        )
        from apps.communication.domain.models import (
            Message,
            MessageAttachment,
            WhatsAppMetaTemplate,
        )
        from apps.kurum.domain.models import Kurum
        from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli
        from apps.personel.domain.models import Personel

        # --- Adım 1: kısa kilitli kontrol
        with transaction.atomic():
            locked = OutboundCampaign.objects.select_for_update().get(pk=campaign.pk)
            if locked.status in (
                CampaignStatus.QUEUED,
                CampaignStatus.PROCESSING,
                CampaignStatus.COMPLETED,
                CampaignStatus.PARTIAL,
                CampaignStatus.CANCELLED,
                CampaignStatus.FAILED,
            ):
                return locked
            if locked.status not in (CampaignStatus.DRAFT, CampaignStatus.CONFIRMED):
                return locked
            existing_messages = Message.objects.filter(campaign=locked).count()
            if existing_messages and not locked.materialized_count:
                # Eski (tek transaction) yolla üretilmiş kampanya: tamam sayılır
                locked.status = CampaignStatus.QUEUED
                locked.materialized_count = existing_messages
                locked.save(update_fields=['status', 'materialized_count', 'updated_at'])
                return locked
            already = int(locked.materialized_count or 0)

        # --- Adım 2: alıcı listesi (salt okuma; kilit dışında)
        materialized_keys = set()
        if already:
            rows = Message.objects.filter(campaign=locked).order_by().values_list(
                'send_options', 'queue_item__send_options', 'conversation__contact_phone',
                'conversation__contact_type', 'conversation__ogrenci_id',
            )
            for options, queue_options, phone, recipient_type, student_id in rows.iterator():
                key = (options or {}).get('campaign_recipient_key') or (
                    queue_options or {}
                ).get('campaign_recipient_key')
                if key:
                    remember_phone_key(materialized_keys, key)
                else:
                    remember_phone_key(
                        materialized_keys,
                        dedupe_key(phone, recipient_type, student_id),
                    )

        preview = AudienceResolver.resolve(
            locked.kurum_id,
            locked.recipient_filter_json,
        )
        if preview.total_recipients == 0 and not already:
            self._fail_materialize(locked, 'Alıcı listesi boş.')
            raise ValidationError('Alıcı listesi boş.')

        filter_json = locked.recipient_filter_json or {}
        template_name = filter_json.get('template_name', '')
        template_language = filter_json.get('template_language') or 'tr'
        message_type = MessageType.TEMPLATE if template_name else MessageType.TEXT
        body_template = locked.body_template or template_name

        # --- Adım 3: şablon onayı (M-02) ve tek render yolu (M-01)
        meta_tpl = None
        vmap: dict = {}
        if template_name:
            meta_tpl = MetaTemplateService.get_approved(
                locked.kurum_id,
                name=template_name,
                language=template_language,
                channel_config_id=locked.channel_config_id,
            )
            if meta_tpl is None:
                blocked_qs = WhatsAppMetaTemplate.objects.filter(
                    kurum_id=locked.kurum_id,
                    name=template_name,
                    language=template_language,
                ).exclude(status=MetaTemplateStatus.APPROVED)
                if locked.channel_config_id:
                    blocked_qs = blocked_qs.filter(channel_config_id=locked.channel_config_id)
                blocked = blocked_qs.first()
                if blocked:
                    reason = (
                        f'Meta şablonu "{template_name}" artık onaylı değil (durum: {blocked.status}). '
                        'Kampanya kuyruğa alınmadı.'
                    )
                    self._fail_materialize(locked, reason)
                    raise ValidationError(reason)
            else:
                vmap = MetaTemplateService.ensure_variable_map(meta_tpl) or {}

        kurum = Kurum.objects.filter(id=locked.kurum_id).first()
        campaign_attachments = list(locked.attachments.all())

        # Aynı numara önizlemede iki satır kaldıysa burada da birleşir.
        by_phone: dict[str, AudienceRecipient] = {}
        remaining = []
        for recipient in preview.recipients:
            key = dedupe_key(recipient.e164, recipient.recipient_type, recipient.ogrenci_id)
            if key in materialized_keys:
                continue
            current = by_phone.get(key[0])
            if current is None:
                by_phone[key[0]] = recipient
                remaining.append(recipient)
                continue
            winner = _merge_recipients(current, recipient)
            by_phone[key[0]] = winner
            remaining[remaining.index(current)] = winner
        total = already + len(remaining)

        ogrenci_ids = set()
        for recipient in remaining:
            ogrenci_ids.update(recipient_student_ids(recipient))
        veli_ids = {r.veli_id for r in remaining if r.veli_id and r.recipient_type != RecipientType.PERSONEL}
        personel_ids = {r.personel_id for r in remaining if r.personel_id}
        ogrenciler = {o.id: o for o in Ogrenci.objects.select_related('sube').filter(id__in=ogrenci_ids)}
        veliler = {v.id: v for v in OgrenciVeli.objects.filter(id__in=veli_ids)}
        personeller = {p.id: p for p in Personel.objects.select_related('sube').filter(id__in=personel_ids)}

        extra_ctx = {}
        send_opts = locked.send_options_json or {}
        if isinstance(send_opts.get('template_context'), dict):
            extra_ctx.update(send_opts['template_context'])
        if isinstance(filter_json.get('template_context'), dict):
            extra_ctx.update(filter_json['template_context'])

        OutboundCampaign.objects.filter(pk=locked.pk).update(
            total_recipients=total,
            preview_stats_json=preview.to_dict(),
            updated_at=timezone.now(),
        )

        def _context_for(recipient, ogrenci, veli, personel) -> dict:
            sube_ad = ''
            if ogrenci and getattr(ogrenci, 'sube', None):
                sube_ad = getattr(ogrenci.sube, 'ad', '') or ''
            elif personel and getattr(personel, 'sube', None):
                sube_ad = getattr(personel.sube, 'ad', '') or ''
            ctx = build_recipient_context(
                display_name=recipient.display_name,
                recipient_type=recipient.recipient_type,
                ogrenci=ogrenci,
                veli=veli,
                personel=personel,
                kurum=kurum,
                sinif_ad=aktif_sinif_ad(ogrenci),
                sube_ad=sube_ad,
            )
            for key, value in extra_ctx.items():
                if value is None or str(value).strip() == '':
                    continue
                ctx[str(key)] = str(value)
            student_ids = recipient_student_ids(recipient)
            if len(student_ids) > 1:
                names = []
                classes = []
                subes = []
                for oid in student_ids:
                    student = ogrenciler.get(oid)
                    if student is None:
                        continue
                    label = f'{getattr(student, "ad", "")} {getattr(student, "soyad", "")}'.strip()
                    if label and label not in names:
                        names.append(label)
                    class_name = aktif_sinif_ad(student)
                    if class_name and class_name not in classes:
                        classes.append(class_name)
                    sube_name = ''
                    if getattr(student, 'sube', None):
                        sube_name = getattr(student.sube, 'ad', '') or ''
                    if sube_name and sube_name not in subes:
                        subes.append(sube_name)
                if names:
                    ctx['ogrenci_ad'] = join_tr(names)
                if classes:
                    ctx['sinif'] = join_tr(classes)
                if subes:
                    ctx['sube'] = join_tr(subes)
            return ctx

        # --- Adım 4: dilimler
        done = already
        for offset in range(0, len(remaining), chunk):
            batch = remaining[offset:offset + chunk]
            with transaction.atomic():
                state = OutboundCampaign.objects.filter(pk=locked.pk).values_list(
                    'status', 'cancel_requested_at',
                ).first()
                if not state or state[0] == CampaignStatus.CANCELLED or state[1] is not None:
                    return OutboundCampaign.objects.get(pk=locked.pk)
                for recipient in batch:
                    is_personel = recipient.recipient_type == RecipientType.PERSONEL
                    ogrenci = None if is_personel else ogrenciler.get(recipient.ogrenci_id)
                    veli = None if is_personel else veliler.get(recipient.veli_id)
                    personel = personeller.get(recipient.personel_id) if recipient.personel_id else None
                    context = _context_for(recipient, ogrenci, veli, personel)
                    if meta_tpl is not None and meta_tpl.body_named:
                        body = render_body_with_parameters(meta_tpl.body_named, vmap, context)
                    else:
                        body = resolve_variables(body_template, context)
                    resolved = ContactResolver.resolve_contact(locked.kurum_id, recipient.e164)
                    conversation, _ = ConversationRepository.get_or_create_for_contact(
                        kurum_id=locked.kurum_id,
                        channel=locked.channel or Channel.WHATSAPP,
                        contact_phone=recipient.e164,
                        contact_type=recipient.recipient_type,
                        contact_identity=resolved.identity,
                        ogrenci_id=None if is_personel else (recipient.ogrenci_id or resolved.ogrenci_id),
                        veli_id=None if is_personel else (recipient.veli_id or resolved.veli_id),
                        channel_config=locked.channel_config,
                        department=getattr(locked.channel_config, 'department', None),
                    )
                    if is_personel and personel:
                        update_fields = []
                        if conversation.contact_type != RecipientType.PERSONEL:
                            conversation.contact_type = RecipientType.PERSONEL
                            update_fields.append('contact_type')
                        if conversation.subject != (personel.tam_ad or ''):
                            conversation.subject = personel.tam_ad or ''
                            update_fields.append('subject')
                        if conversation.ogrenci_id is not None:
                            conversation.ogrenci_id = None
                            update_fields.append('ogrenci_id')
                        if conversation.veli_id is not None:
                            conversation.veli_id = None
                            update_fields.append('veli_id')
                        if update_fields:
                            update_fields.append('updated_at')
                            conversation.save(update_fields=update_fields)
                    msg_type = message_type
                    if campaign_attachments and not template_name:
                        first = campaign_attachments[0]
                        msg_type = (
                            MessageType.IMAGE if (first.mime_type or '').startswith('image/')
                            else MessageType.DOCUMENT
                        )
                    message = MessageRepository.create(
                        conversation=conversation,
                        campaign=locked,
                        direction=MessageDirection.OUTBOUND,
                        message_type=msg_type,
                        body=body,
                        status=MessageStatus.PENDING,
                        sender_user_id=sender_user_id,
                        source_module='campaign',
                        source_ref_id=str(locked.id),
                    )
                    if campaign_attachments:
                        MessageAttachment.objects.bulk_create([
                            MessageAttachment(
                                message=message,
                                file=att.file,
                                original_name=att.original_name,
                                mime_type=att.mime_type,
                                file_size=att.file_size,
                                provider_media_id=att.provider_media_id or '',
                            )
                            for att in campaign_attachments
                        ])
                    ConversationRepository.update_on_message(
                        conversation,
                        preview=body[:255],
                        direction=MessageDirection.OUTBOUND,
                        source_module='campaign',
                    )
                    OutboundQueueRepository.enqueue(
                        kurum_id=locked.kurum_id,
                        message=message,
                        campaign=locked,
                        next_attempt_at=timezone.now(),
                        send_options={
                            **(locked.send_options_json or {}),
                            'campaign_recipient_key': dedupe_key(
                                recipient.e164, recipient.recipient_type, recipient.ogrenci_id,
                            ),
                            'campaign_recipient_context': context,
                        },
                    )
                done += len(batch)
                OutboundCampaign.objects.filter(pk=locked.pk).update(
                    materialized_count=done, updated_at=timezone.now(),
                )

        # --- Adım 5: bitir
        with transaction.atomic():
            final = OutboundCampaign.objects.select_for_update().get(pk=locked.pk)
            if final.status in (CampaignStatus.DRAFT, CampaignStatus.CONFIRMED):
                final.status = CampaignStatus.QUEUED
                final.save(update_fields=['status', 'updated_at'])

        from apps.communication.application.celery_dispatch import dispatch_process_outbound_queue

        # Tek batch (20) yerine kuyruğu boşalt: kampanyanın kalanı cron'a kalmasın.
        dispatch_process_outbound_queue(drain=True, background=True)
        return final

    @staticmethod
    def _fail_materialize(campaign: OutboundCampaign, reason: str) -> None:
        """Kuyruğa alınamayan kampanya: FAILED + gerekçe (tekrar denenmez, UI gösterir)."""
        opts = dict(campaign.send_options_json or {})
        opts['materialize_error'] = reason
        OutboundCampaign.objects.filter(pk=campaign.pk).update(
            status=CampaignStatus.FAILED,
            send_options_json=opts,
            updated_at=timezone.now(),
        )
        campaign.status = CampaignStatus.FAILED
        campaign.send_options_json = opts

    @transaction.atomic
    def cancel(self, campaign: OutboundCampaign) -> OutboundCampaign:
        locked = OutboundCampaign.objects.select_for_update().get(pk=campaign.pk)
        if locked.status in (CampaignStatus.COMPLETED, CampaignStatus.CANCELLED):
            raise ValidationError('Bu kampanya iptal edilemez.')

        OutboundQueueRepository.cancel_pending_for_campaign(locked)
        locked.status = CampaignStatus.CANCELLED
        locked.save(update_fields=['status', 'updated_at'])
        opts = locked.send_options_json if isinstance(locked.send_options_json, dict) else {}
        if opts.get('source') == 'olcme_publish':
            from apps.coaching.application.olcme_publish import cancel_dispatches_for_campaign

            cancel_dispatches_for_campaign(locked.id)
        transaction.on_commit(lambda: CampaignStatsService.refresh_campaign_stats(locked.id))
        locked.refresh_from_db()
        return locked

    @transaction.atomic
    def retry_failed(self, campaign: OutboundCampaign, message_ids=None) -> dict:
        locked = OutboundCampaign.objects.select_for_update().get(pk=campaign.pk)
        if locked.status == CampaignStatus.CANCELLED or locked.cancel_requested_at is not None:
            raise ValidationError('İptal edilmiş kampanya yeniden denenemez.')

        retried = OutboundQueueRepository.retry_failed_for_campaign(
            locked, message_ids=message_ids,
        )
        if retried:
            if locked.status in (CampaignStatus.PARTIAL, CampaignStatus.FAILED, CampaignStatus.COMPLETED):
                locked.status = CampaignStatus.QUEUED
                locked.save(update_fields=['status', 'updated_at'])
            from apps.communication.application.celery_dispatch import dispatch_process_outbound_queue

            transaction.on_commit(lambda: dispatch_process_outbound_queue(drain=True, background=True))
        campaign.status = locked.status
        return {'retried_count': retried}

    @staticmethod
    def _scope_to_freeze(user) -> set[int] | None:
        """Koç bulk kullanıcısı için taslağa yazılacak öğrenci kapsamı; diğerlerinde None."""
        from apps.communication.application.coach_scope import is_coach_bulk_user

        if not user or not getattr(user, 'is_authenticated', False):
            return None
        if not is_coach_bulk_user(user):
            return None
        allowed = scoped_student_ids(user)
        if allowed is None:
            return None
        return set(int(x) for x in allowed)

    def _validate_audience_scope(self, kurum_id: int, audience_filter: dict, user) -> None:
        from apps.communication.application.coach_scope import is_coach_bulk_user

        if not user or not user.is_authenticated:
            return
        if not is_coach_bulk_user(user):
            return

        allowed = scoped_student_ids(user)
        if allowed is None:
            return
        if not allowed:
            raise PermissionDenied('Toplu gönderim için yetkiniz yok.')

        audience_type = audience_filter.get('audience_type', '')
        if audience_type not in (
            'coach_students', 'coach_parents', 'custom_ids', 'filtered', 'query',
        ):
            raise PermissionDenied('Koç yalnızca kendi öğrenci/veli kitlesine gönderebilir.')

        # coach_id yalnız kendi profili olabilir (K-04/2)
        requested_coach = audience_filter.get('coach_id')
        if requested_coach not in (None, ''):
            own = AudienceResolver._coach_id_from_user(user)
            if own is None or int(requested_coach) != int(own):
                raise PermissionDenied('Koç yalnızca kendi öğrenci/veli kitlesine gönderebilir.')

        ogrenci_ids = list(audience_filter.get('ogrenci_ids') or [])
        ogrenci_ids += list(audience_filter.get('included_ogrenci_ids') or [])
        ogrenci_ids += list(audience_filter.get('included_ids') or [])
        for oid in ogrenci_ids:
            if int(oid) not in allowed:
                raise PermissionDenied('Seçilen alıcılar koç kapsamının dışında.')

        veli_ids = list(audience_filter.get('veli_ids') or [])
        veli_ids += list(audience_filter.get('included_veli_ids') or [])
        if veli_ids:
            from apps.ogrenci.domain.models import OgrenciVeli

            for vid in veli_ids:
                veli = OgrenciVeli.objects.filter(id=vid, ogrenci__kurum_id=kurum_id).first()
                if veli and veli.ogrenci_id not in allowed:
                    raise PermissionDenied('Seçilen alıcılar koç kapsamının dışında.')

        if audience_filter.get('personel_ids') or audience_filter.get('included_personel_ids'):
            raise PermissionDenied('Koç personel kitlesine toplu gönderim yapamaz.')


class CampaignStatsService:
    """Kampanya sayaçları — tek aggregate sorgu + kısa süreli tekrar-önleme.

    Eskiden her gönderim ve her webhook olayında 7 ayrı COUNT çalışıyordu
    (10k alıcıda ~320k sayım). Şimdi:
    - `refresh_campaign_stats`: tek `aggregate(Count(filter=...))` + yanıt sayımı,
      `(campaign, status)` indeksiyle.
    - `schedule_refresh`: aynı kampanya için `REFRESH_THROTTLE_SECONDS` içinde
      ikinci bir yenilemeyi ertelemek yerine "kirli" işareti bırakır; detay
      görüntülenirken (`refresh_if_dirty`) veya kuyruk boşalırken kesin
      yenileme yapılır. Böylece sayaçlar en geç bir sonraki bakışta doğrudur.
    """

    REFRESH_THROTTLE_SECONDS = 2

    @staticmethod
    def _throttle_key(campaign_id) -> str:
        return f'comm:campaign:stats:throttle:{campaign_id}'

    @staticmethod
    def _dirty_key(campaign_id) -> str:
        return f'comm:campaign:stats:dirty:{campaign_id}'

    @classmethod
    def schedule_refresh(cls, campaign_id) -> None:
        """Sık olaylarda (gönderim, webhook) çağrılır."""
        from django.core.cache import cache

        if not campaign_id:
            return
        if cache.add(cls._throttle_key(campaign_id), 1, timeout=cls.REFRESH_THROTTLE_SECONDS):
            cls.refresh_campaign_stats(campaign_id)
        else:
            cache.set(cls._dirty_key(campaign_id), 1, timeout=3600)

    @classmethod
    def refresh_if_dirty(cls, campaign_id) -> None:
        """Detay/liste görüntülenirken ertelenmiş yenilemeyi tamamla."""
        from django.core.cache import cache

        if campaign_id and cache.get(cls._dirty_key(campaign_id)):
            cls.refresh_campaign_stats(campaign_id)

    @classmethod
    def refresh_campaign_stats(cls, campaign_id) -> None:
        from django.core.cache import cache
        from django.db.models import Count, Q

        from apps.communication.domain.models import Message

        campaign = OutboundCampaign.objects.filter(id=campaign_id).first()
        if not campaign:
            return

        from apps.communication.infrastructure.repository import OutboundQueueRepository
        # Aktif olmayan veya uzun süredir SENDING kalan mesajları kurtarma işi
        # GET yolundan çıkarıldı; process_scheduled_campaigns / worker yürütür.

        msgs = Message.objects.filter(campaign_id=campaign_id, direction=MessageDirection.OUTBOUND)
        agg = msgs.aggregate(
            sent=Count('id', filter=Q(status__in=[
                MessageStatus.SENT, MessageStatus.DELIVERED, MessageStatus.READ,
            ])),
            delivered=Count('id', filter=Q(status__in=[MessageStatus.DELIVERED, MessageStatus.READ])),
            read=Count('id', filter=Q(status=MessageStatus.READ)),
            failed=Count('id', filter=Q(status=MessageStatus.FAILED)),
            pending=Count('id', filter=Q(status__in=[MessageStatus.PENDING, MessageStatus.SENDING])),
            cancelled=Count('id', filter=Q(status=MessageStatus.CANCELLED)),
        )

        replied = Message.objects.filter(
            conversation_id__in=msgs.values_list('conversation_id', flat=True),
            direction=MessageDirection.INBOUND,
            created_at__gte=campaign.created_at,
        ).values('conversation_id').distinct().count()

        campaign.sent_count = agg['sent']
        campaign.delivered_count = agg['delivered']
        campaign.read_count = agg['read']
        campaign.failed_count = agg['failed']
        campaign.replied_count = replied
        campaign.save(update_fields=[
            'sent_count', 'delivered_count', 'read_count', 'failed_count',
            'replied_count', 'updated_at',
        ])
        cache.delete(cls._dirty_key(campaign_id))

        cls._update_campaign_status(campaign, agg['pending'], agg['failed'], agg['cancelled'])

    @classmethod
    def _update_campaign_status(
        cls,
        campaign: OutboundCampaign,
        pending: int,
        failed: int,
        cancelled: int,
    ) -> None:
        if campaign.status == CampaignStatus.CANCELLED:
            return

        total = campaign.total_recipients or 0
        done = total - pending

        if pending > 0 and campaign.status in (CampaignStatus.QUEUED, CampaignStatus.CONFIRMED):
            campaign.status = CampaignStatus.PROCESSING
            campaign.save(update_fields=['status', 'updated_at'])
            return

        if pending > 0:
            return

        opts = campaign.send_options_json if isinstance(campaign.send_options_json, dict) else {}
        if opts.get('source') == 'olcme_publish' and opts.get('expected_recipients') and not opts.get('finalize_totals'):
            if campaign.status in (CampaignStatus.QUEUED, CampaignStatus.CONFIRMED) and done > 0:
                campaign.status = CampaignStatus.PROCESSING
                campaign.save(update_fields=['status', 'updated_at'])
            return

        if done == 0:
            return

        sent_ok = (campaign.sent_count or 0) > 0
        if cancelled > 0 and not sent_ok and failed == 0:
            new_status = CampaignStatus.CANCELLED
        else:
            new_status = CampaignStatus.PARTIAL if failed > 0 else CampaignStatus.COMPLETED

        if campaign.status != new_status:
            campaign.status = new_status
            campaign.save(update_fields=['status', 'updated_at'])
