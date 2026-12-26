"""Telefon normalizasyonu — kimlik çözümleme ve kayıt akışlarında ortak."""
import re


def normalize_phone(value: str | None) -> str:
    """+90 / 0090 / (532) 123 45 67 -> 05321234567"""
    if not value:
        return ''
    from apps.ogrenci.application.veli_telefon import normalize_tr_phone_digits

    digits = normalize_tr_phone_digits(str(value))
    if not digits:
        return ''
    if len(digits) == 10:
        return '0' + digits
    raw = re.sub(r'\D', '', str(value))
    if len(raw) == 10 and raw.startswith('5'):
        return '0' + raw
    return raw


def phone_lookup_variants(normalized: str) -> list[str]:
    """Arama için olası telefon varyantları."""
    if not normalized:
        return []
    variants = {normalized}
    if normalized.startswith('0') and len(normalized) == 11:
        core = normalized[1:]
        variants.add(core)
        variants.add('90' + core)
    elif len(normalized) == 10 and normalized.startswith('5'):
        variants.add('0' + normalized)
        variants.add('90' + normalized)
    return list(variants)
