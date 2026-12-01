"""Onaylı birebir hakedişleri AylikHakedis.ozel_ders_hakedis_toplam alanına aktarır."""
from __future__ import annotations

import calendar
from datetime import date
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum

from apps.ozel_ders.domain.models import BirebirHakedis, HakedisDurumu
from apps.ozel_ders.services.errors import OzelDersError


@transaction.atomic
def apply_approved_to_bordro(
    *,
    kurum_id: int,
    sube_id: int,
    yil: int,
    ay: int,
    ogretmen_id: int | None = None,
) -> dict:
    from apps.personel.domain.sozlesme_models import (
        AylikHakedis,
        PersonelSozlesme,
        SozlesmeDurumu,
    )

    if not (1 <= ay <= 12) or yil < 2000:
        raise OzelDersError('Geçersiz yıl / ay.', 'period')

    qs = BirebirHakedis.objects.filter(
        oturum__kurum_id=kurum_id,
        oturum__sube_id=sube_id,
        durum=HakedisDurumu.ONAYLANDI,
        tarih__year=yil,
        tarih__month=ay,
    ).select_for_update(of=('self',)).select_related('oturum')
    if ogretmen_id:
        qs = qs.filter(ogretmen_id=ogretmen_id)

    by_teacher: dict[tuple[int, int], list[BirebirHakedis]] = {}
    for h in qs:
        by_teacher.setdefault((h.ogretmen_id, h.oturum.egitim_yili_id), []).append(h)

    ay_basi = date(yil, ay, 1)
    ay_sonu = date(yil, ay, calendar.monthrange(yil, ay)[1])

    updated = 0
    linked = 0
    for (teacher_id, egitim_yili_id), items in sorted(by_teacher.items()):
        base = PersonelSozlesme.objects.filter(
            personel_id=teacher_id,
            kurum_id=kurum_id,
            durum=SozlesmeDurumu.AKTIF,
            egitim_yili_id=egitim_yili_id,
            sube_id=sube_id,
        )
        in_period = base.filter(
            baslangic_tarihi__lte=min(h.tarih for h in items),
            bitis_tarihi__gte=max(h.tarih for h in items),
        )
        soz = in_period.order_by('-id').first()
        if not soz:
            raise OzelDersError(
                f'Öğretmen #{teacher_id} için aktif sözleşme bulunamadı.',
                'no_contract',
            )

        toplam = sum((h.tutar for h in items), Decimal('0.00'))
        from apps.personel.infrastructure.sozlesme_repository import HakedisRepository
        bordro, _ = HakedisRepository().prepare_month(soz, yil, ay)
        if bordro.durum in ('ONAYLANDI', 'ODENDI', 'IPTAL'):
            raise OzelDersError(
                f'Bordro kilitli ({teacher_id} {ay}/{yil}).',
                'bordro_locked',
            )

        # Mevcut ozel_ders toplamını yeniden yaz (yalnızca bu ayın ONAYLANDI aktarımı)
        # Daha önce BORDOYA_ISLENDI olanlar zaten toplamda — onları koru
        already = BirebirHakedis.objects.filter(
            aylik_hakedis=bordro,
            durum=HakedisDurumu.BORDOYA_ISLENDI,
        ).aggregate(t=Sum('tutar'))['t'] or Decimal('0.00')

        new_total = already + toplam
        bordro.ozel_ders_hakedis_toplam = new_total
        bordro.hesapla()
        bordro.save()
        updated += 1

        for h in items:
            h.durum = HakedisDurumu.BORDOYA_ISLENDI
            h.aylik_hakedis = bordro
            h.save(update_fields=['durum', 'aylik_hakedis', 'updated_at'])
            linked += 1

    return {
        'bordro_updated': updated,
        'hakedis_linked': linked,
        'yil': yil,
        'ay': ay,
    }


def list_for_bordro(aylik_hakedis_id: int) -> list[dict]:
    from apps.ozel_ders.services.hakedis_service import serialize_hakedis

    qs = BirebirHakedis.objects.filter(
        aylik_hakedis_id=aylik_hakedis_id,
    ).select_related('ogretmen', 'ders', 'oturum')
    return [serialize_hakedis(h) for h in qs]


@transaction.atomic
def unapply_from_open_bordro(*, aylik_hakedis_id: int, kurum_id: int, sube_id: int) -> dict:
    """Ödeme/onay öncesinde özel ders aktarımını güvenle geri al."""
    from apps.personel.domain.sozlesme_models import AylikHakedis

    bordro = (
        AylikHakedis.objects.select_for_update()
        .select_related('sozlesme')
        .filter(
            pk=aylik_hakedis_id,
            sozlesme__kurum_id=kurum_id,
            sozlesme__sube_id=sube_id,
        )
        .first()
    )
    if not bordro:
        raise OzelDersError('Bordro bulunamadı.', 'not_found', 404)
    if bordro.durum != 'HESAPLANDI':
        raise OzelDersError('Yalnız hesaplanmış bordronun özel ders aktarımı geri alınabilir.', 'locked')

    rows = list(
        BirebirHakedis.objects.select_for_update(of=('self',)).filter(
            aylik_hakedis=bordro,
            durum=HakedisDurumu.BORDOYA_ISLENDI,
        )
    )
    if not rows:
        return {'geri_alinan': 0, 'aylik_hakedis_id': bordro.pk}

    BirebirHakedis.objects.filter(pk__in=[row.pk for row in rows]).update(
        durum=HakedisDurumu.ONAYLANDI,
        aylik_hakedis=None,
    )
    remaining = (
        BirebirHakedis.objects.filter(
            aylik_hakedis=bordro,
            durum=HakedisDurumu.BORDOYA_ISLENDI,
        ).aggregate(t=Sum('tutar'))['t']
        or Decimal('0.00')
    )
    bordro.ozel_ders_hakedis_toplam = remaining
    bordro.hesapla()
    bordro.save(update_fields=[
        'ozel_ders_hakedis_toplam', 'ders_ucreti_toplam',
        'brut_toplam', 'net_hakedis', 'updated_at',
    ])
    return {'geri_alinan': len(rows), 'aylik_hakedis_id': bordro.pk}
