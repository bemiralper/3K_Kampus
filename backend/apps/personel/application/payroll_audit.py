"""Bordro denetim izi — her hesap, düzeltme ve durum değişikliğini kaydeder.

Kullanım:
    once = snapshot(hakedis)
    ... değişiklik ...
    log_bordro_islemi(hakedis, BordroIslemTuru.DUZELTME, once=once, user=request.user)

Kayıt yazımı ana işlemle aynı transaction içinde olur; işlem geri alınırsa
kayıt da geri alınır (yalancı geçmiş oluşmaz).
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal

from apps.personel.domain.sozlesme_models import (
    AylikHakedis,
    BordroIslemKaydi,
    BordroIslemTuru,
)

TRACKED_FIELDS = (
    'sabit_maas',
    'toplam_ders_saati',
    'ders_basi_ucret',
    'ders_ucreti_toplam',
    'ozel_ders_hakedis_toplam',
    'prim',
    'fazla_mesai',
    'ek_odeme',
    'avans',
    'kesintiler',
    'brut_toplam',
    'net_hakedis',
    'durum',
    'odeme_tarihi',
    'notlar',
)

FIELD_LABELS = {
    'sabit_maas': 'Sabit maaş',
    'toplam_ders_saati': 'Ders adedi',
    'ders_basi_ucret': 'Ders birim ücreti',
    'ders_ucreti_toplam': 'Ders ücreti',
    'ozel_ders_hakedis_toplam': 'Özel ders',
    'prim': 'Prim',
    'fazla_mesai': 'Fazla mesai',
    'ek_odeme': 'Ek ödeme',
    'avans': 'Avans',
    'kesintiler': 'Kesinti',
    'brut_toplam': 'Toplam hakediş',
    'net_hakedis': 'Net',
    'durum': 'Durum',
    'odeme_tarihi': 'Ödeme tarihi',
    'notlar': 'Not',
}


def _plain(value):
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, date):
        return value.isoformat()
    return value


def snapshot(hakedis: AylikHakedis | None) -> dict:
    if hakedis is None or hakedis.pk is None:
        return {}
    return {field: _plain(getattr(hakedis, field, None)) for field in TRACKED_FIELDS}


def diff(before: dict, after: dict) -> dict:
    changes = {}
    for field in TRACKED_FIELDS:
        old = before.get(field)
        new = after.get(field)
        if field in ('notlar',):
            if (old or '') != (new or ''):
                changes[field] = [old or '', new or '']
            continue
        if old is None and new is None:
            continue
        try:
            if old is not None and new is not None and field not in ('durum', 'odeme_tarihi'):
                if Decimal(str(old)) == Decimal(str(new)):
                    continue
        except Exception:  # noqa: BLE001 — karşılaştırma yapılamazsa metin olarak düşer
            pass
        if old != new:
            changes[field] = [old, new]
    return changes


def _resolve_user(user=None, user_id=None):
    if user is not None and getattr(user, 'is_authenticated', False) and getattr(user, 'pk', None):
        return user.pk
    return user_id or None


def log_bordro_islemi(
    hakedis: AylikHakedis,
    islem: str,
    *,
    once: dict | None = None,
    user=None,
    user_id=None,
    aciklama: str = '',
    force: bool = False,
) -> BordroIslemKaydi | None:
    """Bordro işlemini kaydeder.

    `once` verilirse yalnız gerçekten değişen alanlar yazılır; değişiklik yoksa ve
    `force` False ise kayıt oluşturulmaz (gürültü yapmaz).
    """
    after = snapshot(hakedis)
    changes = diff(once or {}, after) if once is not None else {}
    if once is not None and not changes and not force:
        return None
    net_once = once.get('net_hakedis') if once else None
    return BordroIslemKaydi.objects.create(
        hakedis=hakedis if hakedis.pk else None,
        sozlesme_id=hakedis.sozlesme_id,
        yil=hakedis.yil,
        ay=hakedis.ay,
        islem=islem,
        aciklama=(aciklama or '')[:500],
        degisiklikler=changes,
        net_once=Decimal(str(net_once)) if net_once not in (None, '') else None,
        net_sonra=hakedis.net_hakedis,
        kullanici_id=_resolve_user(user, user_id),
    )


def serialize_islem(kayit: BordroIslemKaydi) -> dict:
    user = kayit.kullanici
    if user is not None:
        kullanici = (user.get_full_name() or user.get_username() or '').strip()
    else:
        kullanici = 'Sistem'
    return {
        'id': kayit.pk,
        'islem': kayit.islem,
        'islem_display': kayit.get_islem_display(),
        'aciklama': kayit.aciklama,
        'degisiklikler': [
            {
                'alan': field,
                'etiket': FIELD_LABELS.get(field, field),
                'eski': values[0],
                'yeni': values[1],
            }
            for field, values in (kayit.degisiklikler or {}).items()
            if isinstance(values, (list, tuple)) and len(values) == 2
        ],
        'net_once': float(kayit.net_once) if kayit.net_once is not None else None,
        'net_sonra': float(kayit.net_sonra) if kayit.net_sonra is not None else None,
        'kullanici': kullanici,
        'tarih': kayit.created_at.isoformat() if kayit.created_at else None,
    }


__all__ = [
    'BordroIslemTuru',
    'FIELD_LABELS',
    'log_bordro_islemi',
    'serialize_islem',
    'snapshot',
]
