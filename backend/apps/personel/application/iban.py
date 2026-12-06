"""Personel IBAN doğrulama ve hesap sahibi adı.

TR IBAN 26 karakterdir. Kayıt boşluksuz ve büyük harfle tutulur.
Hesap sahibi adı boşsa personelin kendi adı yazılır. Liste, hesap sahibi
personelle aynıysa bu adı ayrıca göstermez; farklıysa gösterir.
"""
from __future__ import annotations

import re

_TR_FOLD = str.maketrans({
    'İ': 'i',
    'I': 'ı',
    'Ş': 'ş',
    'Ğ': 'ğ',
    'Ü': 'ü',
    'Ö': 'ö',
    'Ç': 'ç',
})
_IBAN_KEYS = ('iban', 'iban_ad', 'iban_soyad')


def normalize_tr_iban(value) -> str:
    if value is None:
        return ''
    return re.sub(r'\s+', '', str(value)).upper()


def format_tr_iban(value) -> str:
    compact = normalize_tr_iban(value)
    return ' '.join(compact[i:i + 4] for i in range(0, len(compact), 4))


def iban_mod97_ok(iban: str) -> bool:
    rearranged = iban[4:] + iban[:4]
    digits = ''.join(str(int(ch, 36)) for ch in rearranged)
    remainder = 0
    for ch in digits:
        remainder = (remainder * 10 + int(ch)) % 97
    return remainder == 1


def validate_tr_iban(iban: str) -> str | None:
    if not iban:
        return None
    if not iban.startswith('TR') or len(iban) != 26 or not iban.isascii() or not iban[2:].isdigit():
        return 'IBAN TR ile başlamalı ve boşluksuz 26 karakter olmalıdır.'
    if not iban_mod97_ok(iban):
        return 'IBAN doğrulanamadı. Banka hesap numarasını kontrol edin.'
    return None


def fold_name(value: str) -> str:
    text = (value or '').strip().translate(_TR_FOLD).casefold()
    return ' '.join(text.split())


def account_holder_label(person) -> str:
    """Hesap sahibi personelle aynıysa boş döner; farklıysa ad soyadı döner."""
    ad = (getattr(person, 'iban_ad', '') or person.ad or '').strip()
    soyad = (getattr(person, 'iban_soyad', '') or person.soyad or '').strip()
    holder = f'{ad} {soyad}'.strip()
    person_name = f'{person.ad} {person.soyad}'.strip()
    if fold_name(holder) == fold_name(person_name):
        return ''
    return holder


def iban_public(person) -> dict:
    return {
        'iban': format_tr_iban(getattr(person, 'iban', '')),
        'iban_ad': (getattr(person, 'iban_ad', '') or person.ad or ''),
        'iban_soyad': (getattr(person, 'iban_soyad', '') or person.soyad or ''),
    }


def apply_iban_fields(data: dict, *, ad: str, soyad: str, only_if_present: bool = False) -> dict:
    """Kayıt sözlüğüne doğrulanmış IBAN ve hesap sahibi adını yazar."""
    if only_if_present and not any(key in data for key in _IBAN_KEYS):
        return data

    if not only_if_present or 'iban' in data:
        iban = normalize_tr_iban(data.get('iban') or '')
        error = validate_tr_iban(iban)
        if error:
            raise ValueError(error)
        data['iban'] = iban

    if not only_if_present or 'iban_ad' in data or 'iban' in data:
        holder_ad = (data.get('iban_ad') or '').strip()
        data['iban_ad'] = holder_ad or (ad or '').strip()
    if not only_if_present or 'iban_soyad' in data or 'iban' in data:
        holder_soyad = (data.get('iban_soyad') or '').strip()
        data['iban_soyad'] = holder_soyad or (soyad or '').strip()
    return data
