"""Anasayfa footer link varsayılanları."""
from __future__ import annotations

from apps.kurum.domain.models import Kurum
from apps.website.models import SiteFooterLink

DEFAULT_FOOTER_LINKS: tuple[tuple[str, str, str, int], ...] = (
    ('kurumsal', 'Hakkımızda', '/hakkimizda', 0),
    ('kurumsal', '3K Sistemi', '/3k-sistemi', 1),
    ('hizli', 'Duyurular', '#duyurular', 0),
    ('hizli', 'Sınav Takvimi', '#sinav-takvimi', 1),
    ('hizli', 'İletişim', '/iletisim', 2),
    ('yasal', 'KVKK', '/yasal/kvkk', 0),
    ('yasal', 'Gizlilik Politikası', '/yasal/gizlilik', 1),
    ('yasal', 'Kullanım Koşulları', '/yasal/kullanim', 2),
    ('yasal', 'Çerez Politikası', '/yasal/cerez', 3),
    ('yasal', 'Veri Silme Talebi', '/veri-silme', 4),
)

REQUIRED_YASAL_URLS = frozenset(
    url for kolon, _etiket, url, _sira in DEFAULT_FOOTER_LINKS if kolon == 'yasal'
)


def ensure_site_footer_links(kurum: Kurum) -> int:
    """Eksik footer linklerini ekler / günceller; mevcut özel linkleri silmez.

    Not: Her public landing GET isteğinde çağrıldığı için toplu SELECT ile
    çalışır; değişiklik yoksa hiçbir UPDATE/INSERT sorgusu üretmez (N+1 önler).
    """
    changed = 0
    existing_rows = list(SiteFooterLink.objects.filter(kurum=kurum))
    by_key = {(row.kolon, row.etiket): row for row in existing_rows}

    to_create: list[SiteFooterLink] = []
    to_update: list[SiteFooterLink] = []

    for row in existing_rows:
        if row.url == '/sayfa/veri-silme':
            row.url = '/veri-silme'
            to_update.append(row)

    for kolon, etiket, url, sira in DEFAULT_FOOTER_LINKS:
        existing = by_key.get((kolon, etiket))
        if existing is None:
            to_create.append(
                SiteFooterLink(
                    kurum=kurum,
                    kolon=kolon,
                    etiket=etiket,
                    url=url,
                    sira=sira,
                    aktif=True,
                )
            )
            continue
        dirty = False
        if existing.url != url:
            existing.url = url
            dirty = True
        if existing.sira != sira:
            existing.sira = sira
            dirty = True
        if not existing.aktif:
            existing.aktif = True
            dirty = True
        if dirty and existing not in to_update:
            to_update.append(existing)

    if to_create:
        SiteFooterLink.objects.bulk_create(to_create)
        changed += len(to_create)
    if to_update:
        SiteFooterLink.objects.bulk_update(to_update, ['url', 'sira', 'aktif'])
        changed += len(to_update)
    return changed
