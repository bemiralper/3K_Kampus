"""
Genel toplu gönderim — AND/OR kitle sorgusu.

Filtre ağacı kullanıcıya SQL/JSON olarak gösterilmez; arka planda şu şekildedir:

{
  "audience_type": "query",
  "person_types": ["ogrenci", "veli"],
  "label": "11-A velileri",
  "tree": {
    "join": "or",
    "groups": [
      {
        "join": "and",
        "filters": [
          {"field": "sinif_id", "op": "in", "value": [12]},
          {"field": "coach_id", "op": "in", "value": [3]}
        ]
      }
    ]
  },
  "excluded_ogrenci_ids": [],
  "excluded_veli_ids": [],
  "excluded_personel_ids": [],
  "included_ogrenci_ids": [],
  "included_veli_ids": [],
  "included_personel_ids": []
}
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from django.db.models import Q

from apps.communication.application.contact_resolver import ContactResolver
from apps.communication.domain.constants import OPT_IN_CATEGORY
from apps.communication.domain.enums import RecipientType

PERSON_OGRENCI = 'ogrenci'
PERSON_VELI = 'veli'
PERSON_PERSONEL = 'personel'
ALL_PERSON_TYPES = (PERSON_OGRENCI, PERSON_VELI, PERSON_PERSONEL)

STUDENT_FIELDS = frozenset({
    'kurum_id', 'sube_id', 'egitim_yili_id',
    'sinif_seviyesi_id', 'sinif_id',
    'paket', 'ek_hizmet_id', 'ek_hizmet_turu',
    'kayit_turu', 'giris_turu',
    'ogrenci_durum', 'cinsiyet',
    'coach_id', 'rehber_id', 'kocluk_durumu',
})
STAFF_FIELDS = frozenset({
    'kurum_id', 'sube_id', 'egitim_yili_id',
    'personel_rol_id', 'calisma_durumu',
})

FIELD_LABELS = {
    'kurum_id': 'Kurum',
    'sube_id': 'Şube',
    'egitim_yili_id': 'Eğitim yılı',
    'sinif_seviyesi_id': 'Sınıf',
    'sinif_id': 'Sınıf şubesi',
    'paket': 'Eğitim paketi',
    'ek_hizmet_id': 'Ek hizmet',
    'ek_hizmet_turu': 'Ek hizmet türü',
    'kayit_turu': 'Kayıt türü',
    'giris_turu': 'Giriş türü',
    'ogrenci_durum': 'Öğrenci durumu',
    'cinsiyet': 'Cinsiyet',
    'coach_id': 'Koç',
    'rehber_id': 'Rehber',
    'kocluk_durumu': 'Koçluk durumu',
    'personel_rol_id': 'Personel rolü',
    'calisma_durumu': 'Çalışma durumu',
}


@dataclass
class AudiencePerson:
    person_type: str
    ogrenci_id: int | None = None
    veli_id: int | None = None
    personel_id: int | None = None
    display_name: str = ''
    class_or_role: str = ''
    sube_name: str = ''
    coach_name: str = ''
    phone: str = ''
    e164: str = ''
    deliverable: bool = False
    skip_reason: str = ''
    linked_ogrenci_ids: list[int] = field(default_factory=list)
    student_links: list[tuple[int, int | None]] = field(default_factory=list)
    student_names: list[str] = field(default_factory=list)

    @property
    def key(self) -> str:
        if self.person_type == PERSON_OGRENCI:
            return f'ogrenci:{self.ogrenci_id}'
        if self.person_type == PERSON_VELI:
            return f'veli:{self.veli_id}'
        return f'personel:{self.personel_id}'

    def to_row(self) -> dict[str, Any]:
        return {
            'key': self.key,
            'person_type': self.person_type,
            'ogrenci_id': self.ogrenci_id,
            'veli_id': self.veli_id,
            'personel_id': self.personel_id,
            'display_name': self.display_name,
            'class_or_role': self.class_or_role,
            'sube_name': self.sube_name,
            'coach_name': self.coach_name,
            'phone': self.phone,
            'e164': self.e164,
            'deliverable': self.deliverable,
            'skip_reason': self.skip_reason,
            'covered_students': ', '.join(self.student_names) if len(self.student_names) > 1 else '',
        }


@dataclass
class AudienceQueryResult:
    people: list[AudiencePerson] = field(default_factory=list)
    total: int = 0
    ogrenci_count: int = 0
    veli_count: int = 0
    personel_count: int = 0
    deliverable_count: int = 0
    unsuitable_count: int = 0
    label: str = ''
    merged_count: int = 0

    def to_preview_dict(self) -> dict[str, Any]:
        return {
            'total_recipients': self.deliverable_count,
            'matched_count': self.total,
            'ogrenci_count': self.ogrenci_count,
            'veli_count': self.veli_count,
            'personel_count': self.personel_count,
            'deliverable_count': self.deliverable_count,
            'unsuitable_count': self.unsuitable_count,
            'invalid_phones': self.unsuitable_count,
            'estimated_messages': self.deliverable_count,
            'merged_count': self.merged_count,
            'label': self.label,
        }


def _student_ids(person: AudiencePerson) -> list[int]:
    ids: list[int] = []
    if person.person_type != PERSON_PERSONEL and person.ogrenci_id:
        ids.append(int(person.ogrenci_id))
    for raw in person.linked_ogrenci_ids or []:
        try:
            oid = int(raw)
        except (TypeError, ValueError):
            continue
        if oid not in ids:
            ids.append(oid)
    return ids


def empty_query(person_types: list[str] | None = None) -> dict[str, Any]:
    return {
        'audience_type': 'query',
        'person_types': list(person_types or []),
        'tree': {'join': 'or', 'groups': []},
        'excluded_ogrenci_ids': [],
        'excluded_veli_ids': [],
        'excluded_personel_ids': [],
        'included_ogrenci_ids': [],
        'included_veli_ids': [],
        'included_personel_ids': [],
        'label': '',
    }


def normalize_query(raw: dict | None) -> dict[str, Any]:
    data = dict(raw or {})
    data['audience_type'] = 'query'
    types = [t for t in (data.get('person_types') or []) if t in ALL_PERSON_TYPES]
    data['person_types'] = types
    tree = data.get('tree') or {}
    groups = []
    for group in tree.get('groups') or []:
        filters = []
        for item in group.get('filters') or []:
            field_name = str(item.get('field') or '')
            if not field_name:
                continue
            filters.append({
                'field': field_name,
                'op': item.get('op') or 'in',
                'value': item.get('value'),
            })
        groups.append({
            'join': 'and' if (group.get('join') or 'and') != 'or' else 'or',
            'filters': filters,
        })
    data['tree'] = {
        'join': 'and' if (tree.get('join') or 'or') == 'and' else 'or',
        'groups': groups,
    }
    for key in (
        'excluded_ogrenci_ids', 'excluded_veli_ids', 'excluded_personel_ids',
        'included_ogrenci_ids', 'included_veli_ids', 'included_personel_ids',
    ):
        data[key] = _int_list(data.get(key))
    data['label'] = str(data.get('label') or '')
    return data


def describe_query(query: dict | None) -> str:
    data = normalize_query(query)
    if data.get('label'):
        return data['label']
    types = data.get('person_types') or []
    type_labels = {
        PERSON_OGRENCI: 'öğrenciler',
        PERSON_VELI: 'veliler',
        PERSON_PERSONEL: 'personeller',
    }
    who = ' + '.join(type_labels[t] for t in types if t in type_labels) or 'kişiler'
    groups = (data.get('tree') or {}).get('groups') or []
    if not groups or all(not g.get('filters') for g in groups):
        return f'Tüm {who}'
    parts = []
    for group in groups:
        chips = []
        for item in group.get('filters') or []:
            chips.append(FIELD_LABELS.get(item.get('field'), item.get('field')))
        if chips:
            parts.append(' ve '.join(chips))
    join = (data.get('tree') or {}).get('join') or 'or'
    glue = ' veya ' if join == 'or' else ' ve '
    return f'{who} · {glue.join(parts)}'


def _int_list(raw) -> list[int]:
    if raw is None:
        return []
    if isinstance(raw, (int, float)):
        return [int(raw)]
    if isinstance(raw, str):
        raw = [p.strip() for p in raw.split(',') if p.strip()]
    result = []
    seen = set()
    for item in raw:
        try:
            value = int(item)
        except (TypeError, ValueError):
            continue
        if value in seen:
            continue
        seen.add(value)
        result.append(value)
    return result


def _values(item: dict) -> list:
    value = item.get('value')
    if value is None or value == '':
        return []
    if isinstance(value, list):
        return value
    return [value]


def _packet_values(raw) -> list[tuple[str, int]]:
    items = raw if isinstance(raw, list) else [raw]
    packets = []
    for item in items:
        if isinstance(item, dict):
            turu = str(item.get('turu') or item.get('paket_turu') or '')
            try:
                pid = int(item.get('id') or item.get('paket_id'))
            except (TypeError, ValueError):
                continue
            if turu and pid:
                packets.append((turu, pid))
        elif isinstance(item, str) and ':' in item:
            turu, pid_raw = item.split(':', 1)
            try:
                packets.append((turu.strip(), int(pid_raw)))
            except ValueError:
                continue
    return packets


def _tree_has_field(tree: dict, field_name: str) -> bool:
    for group in tree.get('groups') or []:
        for item in group.get('filters') or []:
            if item.get('field') == field_name and item.get('value') not in (None, '', [], {}):
                return True
    return False


def _combine_sets(sets: list[set[int]], join: str) -> set[int]:
    if not sets:
        return set()
    result = sets[0]
    for extra in sets[1:]:
        result = result & extra if join == 'and' else result | extra
    return result


class AudienceQueryService:
    """Filtre ağacını kurum/şube/yetki kapsamında kişi listesine çevirir."""

    @classmethod
    def resolve(
        cls,
        kurum_id: int,
        filter_json: dict | None,
        *,
        user=None,
        context_sube_id: int | None = None,
        context_egitim_yili_id: int | None = None,
        include_unsuitable: bool = True,
        allowed_student_ids: set[int] | None = None,
    ) -> AudienceQueryResult:
        query = normalize_query(filter_json)
        person_types = set(query['person_types'])
        has_includes = bool(
            query.get('included_ogrenci_ids')
            or query.get('included_veli_ids')
            or query.get('included_personel_ids')
        )
        if not person_types and not has_includes:
            return AudienceQueryResult(label=describe_query(query))

        if allowed_student_ids is not None:
            allowed = set(allowed_student_ids)
        else:
            allowed = cls._scope_student_ids(user, kurum_id)
        if allowed is not None and not allowed and person_types & {PERSON_OGRENCI, PERSON_VELI}:
            if PERSON_PERSONEL not in person_types:
                return AudienceQueryResult(label=describe_query(query))

        # Yetkisiz açık sube_id ağaç filtresiyle şube dışına çıkılmasını engelle (BE-P1-6)
        tree = query['tree']
        if (
            user
            and user.is_authenticated
            and not getattr(user, 'is_superuser', False)
            and _tree_has_field(tree, 'sube_id')
        ):
            from shared.sube_access import get_allowed_subeler_for_user
            allowed_sube_ids = set(
                get_allowed_subeler_for_user(user, kurum_id=kurum_id).values_list('id', flat=True)
            )
            clamped_groups = []
            for grp in (tree.get('groups') or []):
                new_filters = []
                for flt in (grp.get('filters') or []):
                    if flt.get('field') == 'sube_id':
                        requested = _int_list(_values(flt))
                        permitted = [sid for sid in requested if sid in allowed_sube_ids]
                        # Boş liste _student_filter_q tarafından None dönülüp atlanmasın
                        new_filters.append({**flt, 'value': permitted if permitted else [-1]})
                    else:
                        new_filters.append(flt)
                clamped_groups.append({**grp, 'filters': new_filters})
            tree = {**tree, 'groups': clamped_groups}

        student_ids: set[int] = set()
        personel_ids: set[int] = set()
        # Tür kartı seçilmeden yalnızca tek tek eklenen kişiler
        if person_types and person_types & {PERSON_OGRENCI, PERSON_VELI}:
            student_ids = cls._eval_student_tree(
                kurum_id,
                tree,
                allowed,
                context_sube_id=context_sube_id,
                context_egitim_yili_id=context_egitim_yili_id,
            )
        if PERSON_PERSONEL in person_types:
            if allowed is not None:
                personel_ids = set()
            else:
                personel_ids = cls._eval_staff_tree(
                    kurum_id,
                    tree,
                    context_sube_id=context_sube_id,
                    context_egitim_yili_id=context_egitim_yili_id,
                )

        people = cls._collect_people(
            kurum_id,
            person_types,
            student_ids,
            personel_ids,
            context_egitim_yili_id=context_egitim_yili_id,
        )
        people = cls._apply_manual_adjustments(
            kurum_id, people, query, allowed,
            context_egitim_yili_id=context_egitim_yili_id,
        )
        people = cls._dedupe(people)
        if not include_unsuitable:
            people = [p for p in people if p.deliverable]
        people, merged = cls._collapse_same_phone(people)
        result = cls._to_result(people, describe_query(query))
        result.merged_count = merged
        return result

    @classmethod
    def to_audience_preview(cls, result: AudienceQueryResult):
        from apps.communication.application.campaign_service import AudiencePreview, AudienceRecipient

        from apps.communication.application.campaign_service import dedupe_key

        recipients: list[AudienceRecipient] = []
        seen_keys: set[tuple] = set()
        for person in result.people:
            if not person.deliverable:
                continue
            rtype = {
                PERSON_OGRENCI: RecipientType.OGRENCI,
                PERSON_VELI: RecipientType.VELI,
                PERSON_PERSONEL: RecipientType.PERSONEL,
            }[person.person_type]
            # Aynı telefon (çok çocuklu veli veya personel+veli) → tek mesaj
            key = dedupe_key(person.e164, rtype, person.ogrenci_id)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            recipients.append(AudienceRecipient(
                e164=person.e164,
                recipient_type=rtype,
                ogrenci_id=person.ogrenci_id,
                veli_id=person.veli_id,
                personel_id=person.personel_id,
                display_name=person.display_name,
                raw_phone=person.phone,
                linked_ogrenci_ids=list(person.linked_ogrenci_ids or []),
                student_links=list(person.student_links or []),
            ))
        return AudiencePreview(
            total_recipients=len(recipients),
            ogrenci_count=sum(1 for r in recipients if r.recipient_type == RecipientType.OGRENCI),
            veli_count=sum(1 for r in recipients if r.recipient_type == RecipientType.VELI),
            personel_count=sum(1 for r in recipients if r.recipient_type == RecipientType.PERSONEL),
            estimated_messages=len(recipients),
            invalid_phones=result.unsuitable_count,
            merged_count=result.merged_count,
            recipients=recipients,
        )

    @classmethod
    def _scope_student_ids(cls, user, kurum_id: int):
        from apps.communication.application.coach_scope import scope_student_ids_for_bulk

        return scope_student_ids_for_bulk(user)

    @classmethod
    def _eval_student_tree(
        cls,
        kurum_id: int,
        tree: dict,
        allowed,
        *,
        context_sube_id: int | None,
        context_egitim_yili_id: int | None,
    ) -> set[int]:
        from apps.ogrenci.domain.models import OgrenciKayit
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        groups = tree.get('groups') or []
        implicit_sube = context_sube_id if not _tree_has_field(tree, 'sube_id') else None
        implicit_year = (
            context_egitim_yili_id if not _tree_has_field(tree, 'egitim_yili_id') else None
        )
        default_aktif = not _tree_has_field(tree, 'ogrenci_durum')
        explicit_kayit_turu = _tree_has_field(tree, 'kayit_turu')

        def base_qs():
            qs = OgrenciKayit.objects.filter(kurum_id=kurum_id)
            if not explicit_kayit_turu:
                qs = qs.exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
            if implicit_sube:
                qs = qs.filter(sube_id=implicit_sube)
            if implicit_year:
                qs = qs.filter(egitim_yili_id=implicit_year)
            if default_aktif:
                qs = qs.filter(aktif_mi=True, ogrenci__aktif_mi=True)
            if allowed is not None:
                qs = qs.filter(ogrenci_id__in=allowed)
            return qs

        if not groups or all(not g.get('filters') for g in groups):
            return set(base_qs().values_list('ogrenci_id', flat=True))

        sets: list[set[int]] = []
        for group in groups:
            raw_filters = group.get('filters') or []
            if not raw_filters:
                continue
            filters = [f for f in raw_filters if f.get('field') in STUDENT_FIELDS]
            if not filters:
                sets.append(set())
                continue
            qs = base_qs()
            join = group.get('join') or 'and'
            if join == 'or' and filters:
                q_obj = Q()
                matched_any = False
                for item in filters:
                    part = cls._student_filter_q(item, egitim_yili_id=implicit_year)
                    if part is not None:
                        q_obj |= part
                        matched_any = True
                if not matched_any:
                    sets.append(set(qs.values_list('ogrenci_id', flat=True)))
                    continue
                qs = qs.filter(q_obj)
            else:
                for item in filters:
                    qs = cls._apply_student_filter(qs, item, egitim_yili_id=implicit_year)
            sets.append(set(qs.values_list('ogrenci_id', flat=True)))

        return _combine_sets(sets, tree.get('join') or 'or')

    @classmethod
    def _eval_staff_tree(
        cls,
        kurum_id: int,
        tree: dict,
        *,
        context_sube_id: int | None,
        context_egitim_yili_id: int | None,
    ) -> set[int]:
        from apps.personel.domain.models import Personel

        groups = tree.get('groups') or []
        implicit_sube = context_sube_id if not _tree_has_field(tree, 'sube_id') else None
        default_aktif = not _tree_has_field(tree, 'calisma_durumu')

        def base_qs():
            qs = Personel.objects.filter(kurum_id=kurum_id)
            if default_aktif:
                qs = qs.filter(aktif_mi=True)
            if implicit_sube:
                qs = cls._filter_staff_sube(qs, [implicit_sube], context_egitim_yili_id)
            return qs

        if not groups or all(not g.get('filters') for g in groups):
            return set(base_qs().values_list('id', flat=True))

        sets: list[set[int]] = []
        for group in groups:
            raw_filters = group.get('filters') or []
            if not raw_filters:
                continue
            filters = [f for f in raw_filters if f.get('field') in STAFF_FIELDS]
            if not filters:
                sets.append(set())
                continue
            join = group.get('join') or 'and'
            if join == 'or':
                or_ids: set[int] = set()
                for item in filters:
                    part_qs = cls._apply_staff_filter(base_qs(), item, context_egitim_yili_id)
                    or_ids.update(part_qs.values_list('id', flat=True))
                sets.append(or_ids)
            else:
                qs = base_qs()
                for item in filters:
                    qs = cls._apply_staff_filter(qs, item, context_egitim_yili_id)
                sets.append(set(qs.values_list('id', flat=True)))
        return _combine_sets(sets, tree.get('join') or 'or')

    @classmethod
    def _apply_student_filter(cls, qs, item: dict, egitim_yili_id=None):
        q_obj = cls._student_filter_q(item, egitim_yili_id=egitim_yili_id)
        return qs.filter(q_obj) if q_obj is not None else qs

    @classmethod
    def _student_filter_q(cls, item: dict, egitim_yili_id=None) -> Q | None:
        from apps.coaching.models import CoachStudentAssignment
        from apps.ogrenci.domain.models import OgrenciEgitimPaketi, OgrenciEkHizmet

        field_name = item.get('field')
        values = _values(item)
        if not values and field_name != 'paket':
            return None

        if field_name == 'sube_id':
            return Q(sube_id__in=_int_list(values))
        if field_name == 'kurum_id':
            return Q(kurum_id__in=_int_list(values))
        if field_name == 'egitim_yili_id':
            return Q(egitim_yili_id__in=_int_list(values))
        if field_name == 'sinif_seviyesi_id':
            ids = _int_list(values)
            return Q(sinif_seviyesi_id__in=ids) | Q(sinif__sinif_seviyesi_id__in=ids)
        if field_name == 'sinif_id':
            return Q(sinif_id__in=_int_list(values))
        if field_name == 'kayit_turu':
            return Q(ogrenci__kayit_turu__in=[str(v) for v in values])
        if field_name == 'giris_turu':
            return Q(giris_turu__in=[str(v) for v in values])
        if field_name == 'cinsiyet':
            return Q(ogrenci__cinsiyet__in=[str(v) for v in values])
        if field_name == 'ogrenci_durum':
            tokens = {str(v) for v in values}
            if tokens == {'aktif'}:
                return Q(aktif_mi=True, ogrenci__aktif_mi=True)
            if tokens == {'pasif'}:
                return Q(aktif_mi=False) | Q(ogrenci__aktif_mi=False)
            return None
        if field_name in ('coach_id', 'rehber_id'):
            student_ids = CoachStudentAssignment.objects.filter(
                coach_id__in=_int_list(values),
                end_date__isnull=True,
            ).values('student_id')
            return Q(ogrenci_id__in=student_ids)
        if field_name == 'kocluk_durumu':
            assigned = list(CoachStudentAssignment.objects.filter(
                end_date__isnull=True,
            ).values_list('student_id', flat=True))
            tokens = {str(v) for v in values}
            if tokens == {'atanmis'}:
                return Q(ogrenci_id__in=assigned)
            if tokens == {'atanmamis'}:
                return ~Q(ogrenci_id__in=assigned)
            return None
        if field_name == 'paket':
            packets = _packet_values(item.get('value'))
            if not packets:
                return None
            q_obj = Q()
            for paket_turu, paket_id in packets:
                q_obj |= Q(paket_turu=paket_turu, paket_id=paket_id, aktif_mi=True)
            ids = OgrenciEgitimPaketi.objects.filter(q_obj).values_list('ogrenci_id', flat=True)
            return Q(ogrenci_id__in=list(ids))
        if field_name in ('ek_hizmet_id', 'ek_hizmet_turu'):
            # Hizmeti "alan" öğrenci = aktif OgrenciEkHizmet kaydı. Pakete dahil
            # gelen hizmetler de sayılır (dahil_mi filtresi yok); kütüphane modülü
            # erişim kapısını aynı şekilde belirliyor.
            qs = OgrenciEkHizmet.objects.filter(aktif_mi=True)
            if field_name == 'ek_hizmet_id':
                qs = qs.filter(ek_hizmet_id__in=_int_list(values))
            else:
                qs = qs.filter(ek_hizmet__hizmet_turu__in=[str(v) for v in values])
            if egitim_yili_id:
                qs = qs.filter(egitim_yili_id=egitim_yili_id)
            return Q(ogrenci_id__in=list(qs.values_list('ogrenci_id', flat=True)))
        return None

    @classmethod
    def _apply_staff_filter(cls, qs, item: dict, egitim_yili_id: int | None):
        from apps.personel.domain.models import PersonelGorevlendirme

        field_name = item.get('field')
        values = _values(item)
        if field_name == 'sube_id':
            return cls._filter_staff_sube(qs, _int_list(values), egitim_yili_id)
        if field_name == 'kurum_id':
            return qs.filter(kurum_id__in=_int_list(values))
        if field_name == 'calisma_durumu':
            tokens = {str(v) for v in values}
            if tokens == {'aktif'}:
                return qs.filter(aktif_mi=True)
            if tokens == {'pasif'}:
                return qs.filter(aktif_mi=False)
            return qs
        if field_name == 'personel_rol_id':
            gorev = PersonelGorevlendirme.objects.filter(
                aktif_mi=True,
                rol_id__in=_int_list(values),
                personel__in=qs,
            )
            if egitim_yili_id:
                gorev = gorev.filter(egitim_yili_id=egitim_yili_id)
            return qs.filter(id__in=gorev.values_list('personel_id', flat=True))
        if field_name == 'egitim_yili_id':
            gorev = PersonelGorevlendirme.objects.filter(
                aktif_mi=True,
                egitim_yili_id__in=_int_list(values),
                personel__in=qs,
            )
            return qs.filter(id__in=gorev.values_list('personel_id', flat=True))
        return qs

    @classmethod
    def _filter_staff_sube(cls, qs, sube_ids: list[int], egitim_yili_id: int | None):
        from apps.personel.domain.models import PersonelGorevlendirme

        gorev = PersonelGorevlendirme.objects.filter(
            aktif_mi=True,
            gorev_sube_id__in=sube_ids,
        )
        if egitim_yili_id:
            gorev = gorev.filter(egitim_yili_id=egitim_yili_id)
        return qs.filter(
            Q(sube_id__in=sube_ids) | Q(id__in=gorev.values_list('personel_id', flat=True))
        )

    @classmethod
    def _collect_people(
        cls,
        kurum_id: int,
        person_types: set[str],
        student_ids: set[int],
        personel_ids: set[int],
        *,
        context_egitim_yili_id: int | None,
    ) -> list[AudiencePerson]:
        people: list[AudiencePerson] = []
        meta = cls._student_meta(kurum_id, student_ids, context_egitim_yili_id)

        if PERSON_OGRENCI in person_types and student_ids:
            from apps.ogrenci.domain.models import Ogrenci

            for o in Ogrenci.objects.filter(id__in=student_ids, kurum_id=kurum_id):
                people.append(cls._person_from_student(o, meta.get(o.id) or {}))

        if PERSON_VELI in person_types and student_ids:
            from apps.ogrenci.domain.models import OgrenciVeli

            for veli in OgrenciVeli.objects.filter(ogrenci_id__in=student_ids).select_related('ogrenci'):
                people.append(cls._person_from_parent(veli, meta.get(veli.ogrenci_id) or {}))

        if PERSON_PERSONEL in person_types and personel_ids:
            from apps.personel.domain.models import Personel, PersonelGorevlendirme

            staff = list(
                Personel.objects.filter(id__in=personel_ids, kurum_id=kurum_id).select_related('sube')
            )
            role_map: dict[int, str] = {}
            gorev_qs = PersonelGorevlendirme.objects.filter(
                personel_id__in=personel_ids,
                aktif_mi=True,
            ).select_related('rol')
            if context_egitim_yili_id:
                gorev_qs = gorev_qs.filter(egitim_yili_id=context_egitim_yili_id)
            for g in gorev_qs:
                if g.personel_id not in role_map and g.rol_id:
                    role_map[g.personel_id] = g.rol.name
            for p in staff:
                people.append(cls._person_from_staff(p, role_map.get(p.id, '')))
        return people

    @classmethod
    def _student_meta(
        cls,
        kurum_id: int,
        student_ids: set[int],
        egitim_yili_id: int | None,
    ) -> dict[int, dict[str, str]]:
        if not student_ids:
            return {}
        from apps.coaching.models import CoachStudentAssignment
        from apps.ogrenci.domain.models import OgrenciKayit

        kayit_qs = OgrenciKayit.objects.filter(
            kurum_id=kurum_id,
            ogrenci_id__in=student_ids,
        ).select_related('sinif', 'sube', 'sinif_seviyesi')
        if egitim_yili_id:
            kayit_qs = kayit_qs.filter(egitim_yili_id=egitim_yili_id)
        meta: dict[int, dict[str, str]] = {}
        for k in kayit_qs:
            if k.sinif_id:
                sinif_ad = k.sinif.ad
            elif k.sinif_seviyesi_id:
                sinif_ad = k.sinif_seviyesi.ad
            else:
                sinif_ad = ''
            meta[k.ogrenci_id] = {
                'class_or_role': sinif_ad,
                'sube_name': k.sube.ad if k.sube_id else '',
            }
        coach_qs = CoachStudentAssignment.objects.filter(
            student_id__in=student_ids,
            end_date__isnull=True,
            is_primary=True,
        ).select_related('coach__teacher')
        for a in coach_qs:
            row = meta.setdefault(a.student_id, {})
            row['coach_name'] = a.coach.teacher.tam_ad
        return meta

    @classmethod
    def _apply_deliverability(
        cls,
        person: AudiencePerson,
        *,
        opt_in_ok: bool = True,
        opt_out_reason: str = 'WhatsApp gönderimine uygun değil',
    ) -> AudiencePerson:
        phone = (person.phone or '').strip()
        if not phone:
            person.deliverable = False
            person.skip_reason = 'Telefon yok'
            return person
        try:
            person.e164 = ContactResolver.normalize(phone)
        except Exception:
            person.deliverable = False
            person.skip_reason = 'Geçersiz telefon'
            return person
        if not opt_in_ok:
            person.deliverable = False
            person.skip_reason = opt_out_reason
            return person
        person.deliverable = True
        person.skip_reason = ''
        return person

    @classmethod
    def _person_from_student(cls, ogrenci, info: dict) -> AudiencePerson:
        allowed = bool(getattr(ogrenci, 'whatsapp_uygun', True))
        name = (getattr(ogrenci, 'tam_ad', '') or '').strip()
        return cls._apply_deliverability(AudiencePerson(
            person_type=PERSON_OGRENCI,
            ogrenci_id=ogrenci.id,
            display_name=name,
            class_or_role=info.get('class_or_role', ''),
            sube_name=info.get('sube_name', ''),
            coach_name=info.get('coach_name', ''),
            phone=(ogrenci.telefon or '').strip(),
            student_names=[name] if name else [],
        ), opt_in_ok=allowed, opt_out_reason=ContactResolver.FEATURE_PHONE_SKIP)

    @classmethod
    def _person_from_parent(cls, veli, info: dict) -> AudiencePerson:
        opt_in = ContactResolver.veli_allows_outbound(veli, OPT_IN_CATEGORY)
        student = getattr(veli, 'ogrenci', None)
        student_name = (getattr(student, 'tam_ad', '') or '').strip() if student is not None else ''
        return cls._apply_deliverability(AudiencePerson(
            person_type=PERSON_VELI,
            ogrenci_id=veli.ogrenci_id,
            veli_id=veli.id,
            display_name=veli.tam_ad,
            class_or_role=info.get('class_or_role', ''),
            sube_name=info.get('sube_name', ''),
            coach_name=info.get('coach_name', ''),
            phone=(veli.telefon or '').strip(),
            student_names=[student_name] if student_name else [],
        ), opt_in_ok=opt_in)

    @classmethod
    def _person_from_staff(cls, personel, role_name: str) -> AudiencePerson:
        phone = (getattr(personel, 'cep_telefon', None) or getattr(personel, 'telefon', None) or '').strip()
        return cls._apply_deliverability(AudiencePerson(
            person_type=PERSON_PERSONEL,
            personel_id=personel.id,
            display_name=personel.tam_ad,
            class_or_role=role_name,
            sube_name=personel.sube.ad if getattr(personel, 'sube_id', None) else '',
            phone=phone,
        ))

    @classmethod
    def _apply_manual_adjustments(
        cls,
        kurum_id: int,
        people: list[AudiencePerson],
        query: dict,
        allowed,
        *,
        context_egitim_yili_id: int | None,
    ) -> list[AudiencePerson]:
        excluded_o = set(query.get('excluded_ogrenci_ids') or [])
        excluded_v = set(query.get('excluded_veli_ids') or [])
        excluded_p = set(query.get('excluded_personel_ids') or [])
        kept = []
        for person in people:
            if person.person_type == PERSON_OGRENCI and person.ogrenci_id in excluded_o:
                continue
            if person.person_type == PERSON_VELI and person.veli_id in excluded_v:
                continue
            if person.person_type == PERSON_PERSONEL and person.personel_id in excluded_p:
                continue
            kept.append(person)

        include_o = set(query.get('included_ogrenci_ids') or [])
        include_v = set(query.get('included_veli_ids') or [])
        include_p = set(query.get('included_personel_ids') or [])
        if include_o:
            extra_o = include_o if allowed is None else {oid for oid in include_o if oid in allowed}
            if extra_o:
                kept.extend(cls._collect_people(
                    kurum_id, {PERSON_OGRENCI}, extra_o, set(),
                    context_egitim_yili_id=context_egitim_yili_id,
                ))
        if include_v:
            from apps.ogrenci.domain.models import OgrenciVeli
            extra_v_students = set(
                OgrenciVeli.objects.filter(
                    id__in=include_v,
                    ogrenci__kurum_id=kurum_id,
                    ogrenci__aktif_mi=True,  # pasif öğrencinin velisi elle de eklenemez (ürün kararı 3)
                ).values_list('ogrenci_id', flat=True)
            )
            if allowed is not None:
                extra_v_students = {oid for oid in extra_v_students if oid in allowed}
            if extra_v_students:
                extras = cls._collect_people(
                    kurum_id, {PERSON_VELI}, extra_v_students, set(),
                    context_egitim_yili_id=context_egitim_yili_id,
                )
                kept.extend([p for p in extras if p.veli_id in include_v])
        if include_p and allowed is None:
            kept.extend(cls._collect_people(
                kurum_id, {PERSON_PERSONEL}, set(), include_p,
                context_egitim_yili_id=context_egitim_yili_id,
            ))
        return kept

    @classmethod
    def _dedupe(cls, people: list[AudiencePerson]) -> list[AudiencePerson]:
        seen: set[str] = set()
        result = []
        for person in people:
            if person.key in seen:
                continue
            seen.add(person.key)
            result.append(person)
        return result

    @classmethod
    def _collapse_same_phone(cls, people: list[AudiencePerson]) -> tuple[list[AudiencePerson], int]:
        """Aynı WhatsApp numarasına bir satır. Veli, öğrenci ve personelden önce gelir."""
        rank = {PERSON_VELI: 0, PERSON_OGRENCI: 1, PERSON_PERSONEL: 2}
        by_phone: dict[str, AudiencePerson] = {}
        order: list[str] = []
        rest: list[AudiencePerson] = []
        merged = 0
        for person in people:
            phone = (person.e164 or '').strip()
            if not person.deliverable or not phone:
                rest.append(person)
                continue
            current = by_phone.get(phone)
            if current is None:
                person.linked_ogrenci_ids = _student_ids(person)
                if person.ogrenci_id:
                    person.linked_ogrenci_ids = [
                        oid for oid in person.linked_ogrenci_ids if oid != person.ogrenci_id
                    ]
                by_phone[phone] = person
                order.append(phone)
                continue
            merged += 1
            current_rank = rank.get(current.person_type, 9)
            incoming_rank = rank.get(person.person_type, 9)
            if incoming_rank < current_rank:
                winner, loser = person, current
            else:
                winner, loser = current, person
            ids = _student_ids(winner)
            loser_ids = _student_ids(loser)
            winner.linked_ogrenci_ids = [oid for oid in ids if oid != winner.ogrenci_id]
            for oid in loser_ids:
                if oid not in ids and oid != winner.ogrenci_id:
                    winner.linked_ogrenci_ids.append(oid)
                    ids.append(oid)
            for pair in list(loser.student_links or []):
                if pair[0] != winner.ogrenci_id and pair not in winner.student_links:
                    winner.student_links.append(pair)
            if (
                loser.person_type == PERSON_VELI
                and loser.ogrenci_id
                and int(loser.ogrenci_id) != winner.ogrenci_id
            ):
                pair = (int(loser.ogrenci_id), int(loser.veli_id) if loser.veli_id else None)
                if pair not in winner.student_links:
                    winner.student_links.append(pair)
            names: list[str] = []
            for p_entry in (winner, loser):
                for name in p_entry.student_names or []:
                    if name and name not in names:
                        names.append(name)
            winner.student_names = names
            if loser.personel_id and not winner.personel_id:
                winner.personel_id = loser.personel_id
            if winner.person_type != PERSON_PERSONEL and loser.person_type != PERSON_PERSONEL:
                classes: list[str] = []
                for label in (winner.class_or_role, loser.class_or_role):
                    for part in (label or '').split(','):
                        part = part.strip()
                        if part and part not in classes:
                            classes.append(part)
                if classes:
                    winner.class_or_role = ', '.join(classes)
                subes: list[str] = []
                for label in (winner.sube_name, loser.sube_name):
                    for part in (label or '').split(','):
                        part = part.strip()
                        if part and part not in subes:
                            subes.append(part)
                if subes:
                    winner.sube_name = ', '.join(subes)
            by_phone[phone] = winner
        return [by_phone[phone] for phone in order] + rest, merged

    @classmethod
    def _to_result(cls, people: list[AudiencePerson], label: str) -> AudienceQueryResult:
        return AudienceQueryResult(
            people=people,
            total=len(people),
            ogrenci_count=sum(1 for p in people if p.person_type == PERSON_OGRENCI),
            veli_count=sum(1 for p in people if p.person_type == PERSON_VELI),
            personel_count=sum(1 for p in people if p.person_type == PERSON_PERSONEL),
            deliverable_count=sum(1 for p in people if p.deliverable),
            unsuitable_count=sum(1 for p in people if not p.deliverable),
            label=label,
        )
