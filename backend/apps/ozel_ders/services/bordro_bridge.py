"""Onaylı birebir hakedişleri AylikHakedis.ozel_ders_hakedis_toplam alanına aktarır."""
from __future__ import annotations

from datetime import date
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum

from apps.ozel_ders.domain.models import BirebirHakedis, HakedisDurumu
from apps.ozel_ders.services.errors import OzelDersError


def _transfer_plan(*, kurum_id, sube_id, yil, ay, ogretmen_id=None, egitim_yili_id=None, lock=False):
    from apps.personel.application.lesson_pay_service import active_lesson_contract
    from apps.personel.domain.sozlesme_models import AylikHakedis, PersonelSozlesme
    from apps.personel.infrastructure.sozlesme_repository import HakedisRepository

    if not (2000 <= yil <= 2100 and 1 <= ay <= 12):
        raise OzelDersError('Geçersiz bordro dönemi.', 'period')
    start = date(yil, ay, 1)
    end = date(yil + (ay == 12), 1 if ay == 12 else ay + 1, 1)
    qs = BirebirHakedis.objects.filter(
        oturum__kurum_id=kurum_id, oturum__sube_id=sube_id,
        durum=HakedisDurumu.ONAYLANDI, tarih__gte=start, tarih__lt=end,
    ).select_related('oturum', 'ogretmen').order_by('pk')
    if egitim_yili_id:
        qs = qs.filter(oturum__egitim_yili_id=egitim_yili_id)
    from apps.ozel_ders.services.hakedis_service import get_hakedis_cutoff_date
    cutoff = get_hakedis_cutoff_date(kurum_id, sube_id)
    if cutoff:
        qs = qs.filter(tarih__gte=cutoff)
    if ogretmen_id is not None:
        qs = qs.filter(ogretmen_id=ogretmen_id)
    if lock:
        # Kilit sırası standardı: PersonelSozlesme → AylikHakedis → BirebirHakedis
        candidate_rows = list(qs.values('pk', 'ogretmen_id', 'tarih', 'hesap_detayi', 'oturum__egitim_yili_id'))
        contract_ids = sorted({
            r['hesap_detayi'].get('sozlesme_id')
            for r in candidate_rows
            if r.get('hesap_detayi') and r['hesap_detayi'].get('sozlesme_id')
        })
        if contract_ids:
            list(
                PersonelSozlesme.objects.select_for_update()
                .filter(pk__in=contract_ids, kurum_id=kurum_id, sube_id=sube_id)
                .order_by('pk')
            )
            list(
                AylikHakedis.objects.select_for_update()
                .filter(sozlesme_id__in=contract_ids, yil=yil, ay=ay)
                .order_by('pk')
            )
        qs = qs.select_for_update(of=('self',))

    groups, errors = {}, []
    for row in qs:
        scope = (row.ogretmen_id, row.oturum.egitim_yili_id)
        saved_contract = row.hesap_detayi.get('sozlesme_id')
        if saved_contract:
            from django.db.models import Q
            contract = PersonelSozlesme.objects.filter(
                pk=saved_contract, personel_id=scope[0], egitim_yili_id=scope[1],
                kurum_id=kurum_id, sube_id=sube_id,
                durum__in=('AKTIF', 'FESHEDILDI', 'SURESI_DOLMU'),
                baslangic_tarihi__lte=row.tarih,
            ).filter(
                Q(fesih_tarihi__isnull=True, bitis_tarihi__gte=row.tarih)
                | Q(fesih_tarihi__isnull=False, fesih_tarihi__gte=row.tarih)
            ).first()
        else:
            contract = active_lesson_contract(scope[0], row.tarih, kurum_id, sube_id, scope[1])
        name = row.ogretmen.tam_ad
        if not contract or contract.sube_id != sube_id:
            errors.append({'ogretmen': name, 'hakedis_id': row.pk, 'tutar': str(row.tutar),
                           'neden': 'Ders tarihinde geçerli şube sözleşmesi bulunamadı.'})
            continue
        groups.setdefault(contract.pk, (contract, name, []))[2].append(row)

    preview = []
    for contract_id, (contract, name, rows) in sorted(groups.items()):
        total = sum((row.tutar for row in rows), Decimal('0'))
        payroll = AylikHakedis.objects.filter(sozlesme_id=contract_id, yil=yil, ay=ay).first()
        reason = ''
        try:
            HakedisRepository.validate_contract_month(
                contract, yil, ay, allow_terminated_within_period=True,
            )
        except ValueError as exc:
            reason = str(exc)
        if payroll and payroll.durum != 'HESAPLANDI':
            reason = f'Bordro kilitli ({payroll.get_durum_display()}).'
        entry = {'ogretmen': name, 'sozlesme_id': contract_id, 'bordro_id': payroll.pk if payroll else None,
                 'adet': len(rows), 'tutar': str(total), 'neden': reason}
        preview.append(entry)
        if reason:
            errors.append(entry)
    return groups, preview, errors


@transaction.atomic
def apply_approved_to_bordro(
    *, kurum_id: int, sube_id: int, yil: int, ay: int, ogretmen_id: int | None = None,
    egitim_yili_id=None, preview=False, user_id=None,
) -> dict:
    from apps.ozel_ders.services.hakedis_service import record_action
    from apps.personel.infrastructure.sozlesme_repository import HakedisRepository

    groups, entries, errors = _transfer_plan(
        kurum_id=kurum_id, sube_id=sube_id, yil=yil, ay=ay, ogretmen_id=ogretmen_id,
        egitim_yili_id=egitim_yili_id, lock=not preview,
    )
    if preview:
        return {'satirlar': entries, 'engeller': errors, 'yil': yil, 'ay': ay}
    if errors:
        raise OzelDersError(' '.join(f"{e['ogretmen']} — {e['neden']}" for e in errors), 'transfer_blocked')

    for _, (contract, name, rows) in sorted(groups.items()):
        try:
            payroll, _ = HakedisRepository().prepare_month(
                contract, yil, ay, allow_terminated_within_period=True, user_id=user_id,
            )
        except ValueError as exc:
            raise OzelDersError(f'{name} — {exc}', 'payroll_invalid') from exc
        if payroll.durum != 'HESAPLANDI':
            raise OzelDersError(f'{name} — Bordro kilitli.', 'bordro_locked')
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )
        once = snapshot(payroll)
        for row in rows:
            row.durum = HakedisDurumu.BORDOYA_ISLENDI
            row.aylik_hakedis = payroll
            record_action(row, 'Bordroya aktarıldı', user_id=user_id)
            row.save(update_fields=['durum', 'aylik_hakedis', 'islem_gecmisi', 'updated_at'])
        payroll.ozel_ders_hakedis_toplam = payroll.birebir_hakedisler.filter(
            durum=HakedisDurumu.BORDOYA_ISLENDI,
        ).aggregate(total=Sum('tutar'))['total'] or Decimal('0')
        payroll.hesapla()
        payroll.save(update_fields=['ozel_ders_hakedis_toplam', 'ders_ucreti_toplam',
                                    'brut_toplam', 'net_hakedis', 'updated_at'])
        log_bordro_islemi(
            payroll, BordroIslemTuru.OZEL_DERS, once=once, user_id=user_id, force=True,
            aciklama=f'{len(rows)} onaylı özel ders hakedişi bordroya aktarıldı.',
        )

    return {'bordro_updated': len(groups), 'hakedis_linked': sum(len(group[2]) for group in groups.values()),
            'yil': yil, 'ay': ay}


def list_for_bordro(aylik_hakedis_id: int) -> list[dict]:
    from apps.ozel_ders.services.hakedis_service import serialize_hakedis

    qs = BirebirHakedis.objects.filter(
        aylik_hakedis_id=aylik_hakedis_id,
    ).select_related('ogretmen', 'ders', 'oturum', 'oturum__ogrenci', 'aylik_hakedis')
    return [serialize_hakedis(h) for h in qs]


@transaction.atomic
def unapply_from_open_bordro(*, aylik_hakedis_id: int, kurum_id: int, sube_id: int, egitim_yili_id=None, user_id=None) -> dict:
    """Ödeme/onay öncesinde özel ders aktarımını güvenle geri al."""
    from apps.personel.domain.sozlesme_models import AylikHakedis, PersonelSozlesme

    meta = (
        AylikHakedis.objects.filter(
            pk=aylik_hakedis_id,
            sozlesme__kurum_id=kurum_id,
            sozlesme__sube_id=sube_id,
        )
        .values_list('sozlesme_id', 'sozlesme__egitim_yili_id')
        .first()
    )
    if not meta or (egitim_yili_id and meta[1] != egitim_yili_id):
        raise OzelDersError('Bordro bulunamadı.', 'not_found', 404)

    # Kilit sırası standardı: PersonelSozlesme → AylikHakedis → BirebirHakedis
    PersonelSozlesme.objects.select_for_update().filter(pk=meta[0]).first()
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
    if not bordro or (egitim_yili_id and bordro.sozlesme.egitim_yili_id != egitim_yili_id):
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

    from apps.ozel_ders.services.hakedis_service import record_action
    from apps.personel.application.payroll_audit import (
        BordroIslemTuru, log_bordro_islemi, snapshot,
    )
    once = snapshot(bordro)
    for row in rows:
        row.durum = HakedisDurumu.ONAYLANDI
        row.aylik_hakedis = None
        record_action(row, 'Bordro aktarımı geri alındı', user_id=user_id)
        row.save(update_fields=['durum', 'aylik_hakedis', 'islem_gecmisi', 'updated_at'])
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
    log_bordro_islemi(
        bordro, BordroIslemTuru.OZEL_DERS, once=once, user_id=user_id, force=True,
        aciklama=f'{len(rows)} özel ders hakedişinin bordro aktarımı geri alındı.',
    )
    return {'geri_alinan': len(rows), 'aylik_hakedis_id': bordro.pk}
