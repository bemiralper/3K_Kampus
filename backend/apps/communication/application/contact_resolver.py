"""
Telefon normalizasyonu ve kişi eşleştirme.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from django.core.cache import cache
from django.core.exceptions import ValidationError
from django.db.models import Q

from apps.communication.domain.enums import RecipientType
from apps.communication.domain.models import ContactIdentity
from apps.communication.infrastructure.repository import ContactIdentityRepository
from apps.kimlik.application.kisi_service import KisiService


@dataclass
class ResolvedContact:
    e164: str
    contact_type: str
    identity: ContactIdentity | None
    ogrenci_id: int | None = None
    veli_id: int | None = None
    personel_id: int | None = None
    display_name: str = ''


class ContactResolver:
    """E.164 normalizasyon ve kurum içi kişi çözümleme."""

    TR_MOBILE_PATTERN = re.compile(r'^(\+90|0)?5\d{9}$')

    # Telefon → kişi haritası kurum başına cache'lenir; veli/öğrenci telefonu
    # değişince PhoneChangeSync tarafından geçersiz kılınır.
    LOOKUP_MAP_CACHE_TTL = 60

    # sms_bildirimleri kodları — duyuru/genel mesajlar için
    GENERAL_OPT_IN_CODES = {'duyuru', 'genel', 'general', 'announcement'}
    OPERATIONAL_OPT_IN = ('duyuru', 'devamsizlik', 'odeme')
    # Tercih kaydedilmemiş veliler için varsayılan operasyonel bildirimler
    DEFAULT_OPT_IN_CATEGORIES = GENERAL_OPT_IN_CODES | {'devamsizlik', 'odeme'}
    # Eski veli kaydı varsayılanı (ödeme kutusu yoktu). Ödeme sözleşmesel
    # hatırlatmadır; bu tam listeyi "ödeme opt-out" saymayız.
    # sms_tercih_kayitli=True olan kayıtlarda bu istisna uygulanmaz.
    LEGACY_DEFAULT_OPT_IN = frozenset({'duyuru', 'devamsizlik'})
    TRANSACTIONAL_CATEGORIES = frozenset({'odeme'})
    FEATURE_PHONE_ERROR = 'Bu numarada WhatsApp yok.'
    FEATURE_PHONE_SKIP = 'WhatsApp yok'

    @classmethod
    def ogrenci_outbound_skip(cls, ogrenci, *, empty: str) -> str:
        """Öğrenci şablon önizlemesi: boş numara veya WhatsApp'ı kapalı numara.

        WhatsApp'ı olmayan numara hata değildir; alıcı listesinde atlanır.
        """
        phone = (getattr(ogrenci, 'telefon', None) or '').strip()
        if not phone:
            return empty
        if not getattr(ogrenci, 'whatsapp_uygun', True):
            return cls.FEATURE_PHONE_SKIP
        return ''

    #: Uluslararası E.164: ülke kodu 1-3 hane, toplam 8-15 hane (ITU-T E.164)
    INTL_E164_PATTERN = re.compile(r'^\+[1-9]\d{7,14}$')

    @classmethod
    def normalize(cls, phone: str) -> str:
        """Telefonu E.164 formatına çevirir.

        Türkiye biçimleri (`05xx`, `5xx`, `90 5xx`, `+90 5xx`) TR mobil kuralıyla
        doğrulanır. `+` ile başlayan yabancı numaralar E.164 uzunluk kuralına
        uyuyorsa kabul edilir (ürün kararı 4); yalnız TR mobil olması şartı
        kaldırıldı. `+90` ile başlayan numara yine 5 ile başlayan 10 haneli
        mobil olmalıdır (sabit hat WhatsApp'ta yok).
        """
        if not phone:
            raise ValidationError('Telefon numarası boş olamaz.')

        raw = phone.strip()
        digits = re.sub(r'\D', '', raw)
        if raw.startswith('+') and not digits.startswith('90'):
            # Yabancı numara: yalnız uzunluk / biçim denetimi
            e164 = f'+{digits}'
            if not cls.INTL_E164_PATTERN.match(e164):
                raise ValidationError(f'Geçersiz uluslararası numara: {phone}')
            return e164
        if raw.startswith('00') and len(digits) >= 10:
            if not digits[2:].startswith('90'):
                e164 = f'+{digits[2:]}'
                if not cls.INTL_E164_PATTERN.match(e164):
                    raise ValidationError(f'Geçersiz uluslararası numara: {phone}')
                return e164
            digits = digits[2:]

        if digits.startswith('90') and len(digits) == 12:
            e164 = f'+{digits}'
        elif digits.startswith('0') and len(digits) == 11:
            e164 = f'+9{digits}'
        elif len(digits) == 10 and digits.startswith('5'):
            e164 = f'+90{digits}'
        elif raw.startswith('+') and len(digits) >= 10:
            e164 = f'+{digits}'
        else:
            raise ValidationError(f'Geçersiz telefon formatı: {phone}')

        if not (e164.startswith('+90') and len(e164) == 13 and e164[3] == '5'):
            raise ValidationError(f'Geçersiz TR mobil numarası: {phone}')

        return e164

    @classmethod
    def resolve_by_phone(cls, kurum_id: int, phone: str) -> ContactIdentity | None:
        """Normalize edilmiş telefona göre ContactIdentity döndürür."""
        resolved = cls.resolve_contact(kurum_id, phone)
        return resolved.identity

    @classmethod
    def _apply_entity_match(cls, match: dict) -> tuple:
        """DB lookup sonucu tek kaynak; eski identity alanları birleştirilmez."""
        ogrenci_id = match.get('ogrenci_id')
        veli_id = match.get('veli_id')
        personel_id = match.get('personel_id')
        display_name = match.get('display_name') or ''
        if veli_id:
            contact_type = RecipientType.VELI
        elif ogrenci_id:
            contact_type = RecipientType.OGRENCI
        elif personel_id:
            contact_type = RecipientType.PERSONEL
        else:
            contact_type = RecipientType.RAW_PHONE
        return ogrenci_id, veli_id, personel_id, contact_type, display_name

    @classmethod
    def resolve_contact(cls, kurum_id: int, phone: str) -> ResolvedContact:
        """
        Telefonu E.164'e çevirir, veli/öğrenci/personel ile eşleştirir,
        gerekirse ContactIdentity oluşturur.
        """
        e164 = cls.normalize(phone)
        identity = ContactIdentityRepository.get_by_e164(kurum_id, e164)

        ogrenci_id = None
        veli_id = None
        personel_id = None
        contact_type = RecipientType.RAW_PHONE
        display_name = e164

        match = cls._lookup_entities(kurum_id, e164)
        if match:
            ogrenci_id, veli_id, personel_id, contact_type, display_name = cls._apply_entity_match(match)
            kisi_id = KisiService.resolve_kisi_id_for_entity(
                ogrenci_id=ogrenci_id,
                veli_id=veli_id,
                personel_id=personel_id,
            )
            identity, _ = ContactIdentityRepository.update_or_create(
                kurum_id=kurum_id,
                e164=e164,
                defaults={
                    'ogrenci_id': ogrenci_id,
                    'veli_id': veli_id,
                    'personel_id': personel_id,
                    'kisi_id': kisi_id,
                },
            )
        elif identity:
            ogrenci_id = identity.ogrenci_id
            veli_id = identity.veli_id
            personel_id = identity.personel_id
            if veli_id and identity.veli:
                contact_type = RecipientType.VELI
                display_name = identity.veli.tam_ad
            elif ogrenci_id and identity.ogrenci:
                contact_type = RecipientType.OGRENCI
                display_name = f'{identity.ogrenci.ad} {identity.ogrenci.soyad}'.strip()
            elif personel_id and identity.personel:
                contact_type = RecipientType.PERSONEL
                display_name = f'{identity.personel.ad} {identity.personel.soyad}'.strip()

        return ResolvedContact(
            e164=e164,
            contact_type=contact_type,
            identity=identity,
            ogrenci_id=ogrenci_id,
            veli_id=veli_id,
            personel_id=personel_id,
            display_name=display_name,
        )

    @classmethod
    def refresh_identity_for_entity(cls, kurum_id: int, phone: str) -> None:
        """Veli/öğrenci telefonu değişince ContactIdentity güncelle."""
        if not phone:
            return
        try:
            cls.resolve_contact(kurum_id, phone)
        except ValidationError:
            pass

    @classmethod
    def _digits_match(cls, stored_phone: str | None, e164: str) -> bool:
        stored = re.sub(r'\D', '', stored_phone or '')
        digits = re.sub(r'\D', '', e164)
        suffix = digits[-10:] if len(digits) >= 10 else digits
        if not suffix or len(stored) < len(suffix):
            return False
        return stored.endswith(suffix)

    @classmethod
    def _phone_suffix(cls, phone: str | None) -> str | None:
        digits = re.sub(r'\D', '', phone or '')
        return digits[-10:] if len(digits) >= 10 else None

    @classmethod
    def build_kurum_lookup_maps(cls, kurum_id: int) -> dict:
        """
        Kurum genelinde telefon-son-10-hane → kişi eşleme tabloları.

        Sohbet listesi gibi çok satırlı gösterimlerde her satır için ayrı ayrı
        veli/öğrenci/personel tablolarını taramak yerine (N+1) tek seferlik
        oluşturulup istek boyunca (request-scoped) yeniden kullanılmak üzere
        tasarlanmıştır. `_digits_match` ile aynı eşleşme kuralını uygular:
        son 10 hane eşleşirse kişi bulunmuş sayılır.
        """
        from apps.ogrenci.domain.models import Ogrenci, OgrenciVeli
        from apps.personel.domain.models import Personel

        veli_map: dict[str, dict] = {}
        # Varsayılan veli önce — aynı telefon birden fazla çocukta varsa önce o bağlanır.
        for veli_id, ogrenci_id, ad, soyad, telefon, telefonlar in (
            OgrenciVeli.objects.filter(ogrenci__kurum_id=kurum_id)
            .order_by('-varsayilan', 'id')
            .values_list('id', 'ogrenci_id', 'ad', 'soyad', 'telefon', 'telefonlar')
        ):
            phones = [telefon] if telefon else []
            if isinstance(telefonlar, list):
                for item in telefonlar:
                    if isinstance(item, dict) and item.get('numara'):
                        phones.append(item['numara'])
                    elif isinstance(item, str) and item.strip():
                        phones.append(item)
            for phone in phones:
                suffix = cls._phone_suffix(phone)
                if not suffix:
                    continue
                if suffix not in veli_map:
                    veli_map[suffix] = {
                        'veli_id': veli_id,
                        'ogrenci_id': ogrenci_id,
                        'display_name': f'{ad} {soyad}'.strip(),
                        'sibling_ogrenci_ids': [ogrenci_id] if ogrenci_id else [],
                    }
                elif ogrenci_id:
                    siblings = veli_map[suffix].setdefault('sibling_ogrenci_ids', [])
                    if ogrenci_id not in siblings:
                        siblings.append(ogrenci_id)

        ogrenci_map: dict[str, dict] = {}
        for ogrenci_id, ad, soyad, telefon in (
            Ogrenci.objects.filter(kurum_id=kurum_id)
            .exclude(telefon='')
            .order_by('id')
            .values_list('id', 'ad', 'soyad', 'telefon')
        ):
            suffix = cls._phone_suffix(telefon)
            if suffix and suffix not in ogrenci_map:
                ogrenci_map[suffix] = {
                    'ogrenci_id': ogrenci_id,
                    'display_name': f'{ad} {soyad}'.strip(),
                }

        personel_map: dict[str, dict] = {}
        for personel_id, ad, soyad, telefon, cep_telefon in (
            Personel.objects.filter(kurum_id=kurum_id)
            .order_by('id')
            .values_list('id', 'ad', 'soyad', 'telefon', 'cep_telefon')
        ):
            display_name = f'{ad} {soyad}'.strip()
            for phone in (telefon, cep_telefon):
                suffix = cls._phone_suffix(phone)
                if suffix and suffix not in personel_map:
                    personel_map[suffix] = {
                        'personel_id': personel_id,
                        'display_name': display_name,
                    }

        return {'veli': veli_map, 'ogrenci': ogrenci_map, 'personel': personel_map}

    @staticmethod
    def _lookup_map_cache_key(kurum_id: int) -> str:
        return f'comm:contact_lookup_maps:{kurum_id}'

    @classmethod
    def get_kurum_lookup_maps(cls, kurum_id: int) -> dict:
        """Cache'li `build_kurum_lookup_maps` — istek başına yeniden kurulmaz."""
        key = cls._lookup_map_cache_key(kurum_id)
        maps = cache.get(key)
        if maps is None:
            maps = cls.build_kurum_lookup_maps(kurum_id)
            cache.set(key, maps, cls.LOOKUP_MAP_CACHE_TTL)
        return maps

    @classmethod
    def invalidate_kurum_lookup_maps(cls, kurum_id: int) -> None:
        cache.delete(cls._lookup_map_cache_key(kurum_id))

    @classmethod
    def lookup_display_name(cls, kurum_id: int, phone: str, maps: dict) -> str:
        """`build_kurum_lookup_maps` çıktısı üzerinden yalnızca isim çözer (yazma yapmaz)."""
        try:
            e164 = cls.normalize(phone)
        except ValidationError:
            return ''
        suffix = cls._phone_suffix(e164)
        if not suffix:
            return ''
        entry = maps['veli'].get(suffix) or maps['ogrenci'].get(suffix) or maps['personel'].get(suffix)
        return (entry or {}).get('display_name') or ''

    @classmethod
    def _lookup_entities(cls, kurum_id: int, e164: str) -> dict:
        """
        Telefon → veli / öğrenci / personel eşlemesi.

        Kurum haritası üzerinden çalışır (`get_kurum_lookup_maps`); her çağrıda
        veli/öğrenci/personel tablolarını Python'da taramak yerine cache'li
        son-10-hane indeksinden okur. Eşleşme kuralı `_digits_match` ile aynıdır.
        """
        suffix = cls._phone_suffix(e164)
        if not suffix:
            return {}
        maps = cls.get_kurum_lookup_maps(kurum_id)
        for bucket in ('veli', 'ogrenci', 'personel'):
            entry = maps.get(bucket, {}).get(suffix)
            if entry:
                return dict(entry)
        return {}

    @classmethod
    def _canonical_sms_code(cls, raw) -> str:
        code = str(raw or '').lower().strip()
        if code in cls.GENERAL_OPT_IN_CODES:
            return 'duyuru'
        return code

    @classmethod
    def effective_veli_sms_categories(cls, veli) -> list[str]:
        """Formun göstermesi ve gönderimin kullanması gereken konu listesi.

        sms_tercih_kayitli ise liste aynen geçerlidir; boş liste hiçbir
        otomatik bildirime izin vermez. Eski kayıtlarda boş liste ve
        {duyuru, devamsizlik} üç konuyu da açık sayar.
        """
        if not veli:
            return list(cls.OPERATIONAL_OPT_IN)
        seen: list[str] = []
        for raw in (getattr(veli, 'sms_bildirimleri', None) or []):
            code = cls._canonical_sms_code(raw)
            if code in cls.OPERATIONAL_OPT_IN and code not in seen:
                seen.append(code)
        if getattr(veli, 'sms_tercih_kayitli', False):
            return seen
        if not seen or set(seen) == cls.LEGACY_DEFAULT_OPT_IN:
            return list(cls.OPERATIONAL_OPT_IN)
        return seen

    @classmethod
    def veli_allows_outbound(cls, veli, category: str = 'duyuru') -> bool:
        """Veli sms_bildirimleri opt-in kontrolü."""
        if not veli:
            return True
        cat = cls._canonical_sms_code(category)
        if cat == 'genel':
            cat = 'duyuru'
        return cat in cls.effective_veli_sms_categories(veli)

    @classmethod
    def whatsapp_number_allowed(cls, kurum_id: int, phone: str) -> bool:
        """WhatsApp'ı kapalı işaretli öğrenci numarasına mesaj gitmez."""
        if not kurum_id or not phone:
            return True
        try:
            e164 = cls.normalize(phone)
        except ValidationError:
            return True
        suffix = cls._phone_suffix(e164)
        if not suffix:
            return True
        from apps.ogrenci.domain.models import Ogrenci

        for stored in (
            Ogrenci.objects.filter(kurum_id=kurum_id, whatsapp_uygun=False)
            .exclude(telefon='')
            .values_list('telefon', flat=True)
        ):
            if cls._phone_suffix(stored) == suffix:
                return False
        return True

    @classmethod
    def upsert_identity(
        cls,
        kurum_id: int,
        phone: str,
        *,
        ogrenci_id=None,
        veli_id=None,
        personel_id=None,
        label: str = '',
    ) -> tuple[ContactIdentity, list[str]]:
        """Telefon kimliği oluşturur veya günceller."""
        errors: list[str] = []
        try:
            e164 = cls.normalize(phone)
        except ValidationError as exc:
            return None, [str(exc.message if hasattr(exc, 'message') else exc)]

        existing = ContactIdentityRepository.get_by_e164(kurum_id, e164)
        if existing:
            if veli_id and existing.veli_id and existing.veli_id != veli_id:
                errors.append('Bu telefon numarası başka bir veliye atanmış.')
                return existing, errors
            if ogrenci_id and existing.ogrenci_id and existing.ogrenci_id != ogrenci_id:
                errors.append('Bu telefon numarası başka bir öğrenciye atanmış.')
                return existing, errors

        identity, _ = ContactIdentityRepository.update_or_create(
            kurum_id=kurum_id,
            e164=e164,
            defaults={
                'ogrenci_id': ogrenci_id,
                'veli_id': veli_id,
                'personel_id': personel_id,
                'label': label,
                'kisi_id': KisiService.resolve_kisi_id_for_entity(
                    ogrenci_id=ogrenci_id,
                    veli_id=veli_id,
                    personel_id=personel_id,
                ),
            },
        )
        return identity, errors
