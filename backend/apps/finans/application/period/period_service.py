"""
Dönem özeti ve detay aggregation — sözleşme + gelir + cari kaynakları.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date

from apps.finans.application.money import as_money

from django.db.models import Q, Sum, Count
from django.utils import timezone

from apps.finans.application.cari_balance import cari_bagimsiz_tahsilat_q
from apps.finans.constants.cari_types import CariHareketTuru
from apps.finans.constants.gider_types import OdemeDurum
from apps.finans.constants.payment_types import OdemeYontemiTipi
from apps.finans.domain.cari_hareket import CariHareket
from apps.finans.domain.gelir_tahsilat import GelirTahsilat
from apps.odeme_takip.domain.enums import SozlesmeDurum, TahsilatDurum, TahsilatTuru
from apps.odeme_takip.domain.models import Sozlesme, Tahsilat, Taksit


KAYNAK_LABELS = {
    'sozlesme': 'Sözleşme Tahsilatı',
    'gelir': 'Gelir Kaydı',
    'cari': 'Cari Hesap',
    'cek_senet': 'Çek / Senet Portföyü',
}


def parse_date(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _optional_scope(field: str, value, *, bos_kayit_dahil: bool) -> Q:
    """Seçili şube/yıl. Dashboard kasa hareketinde yılı boş kayıtlar da aynı şubeye dahildir."""
    if not value:
        return Q()
    q = Q(**{field: value})
    if bos_kayit_dahil:
        q |= Q(**{f'{field}__isnull': True})
    return q


def _sozlesme_ids(kurum_id, sube_id=None, egitim_yili_id=None) -> list[int]:
    f = Q(kurum_id=kurum_id, durum__in=[
        SozlesmeDurum.AKTIF, SozlesmeDurum.DONDURULMUS, SozlesmeDurum.TAMAMLANDI,
    ])
    if sube_id:
        f &= Q(sube_id=sube_id)
    if egitim_yili_id:
        f &= Q(egitim_yili_id=egitim_yili_id)
    return list(Sozlesme.objects.filter(f).values_list('id', flat=True))


def _normalize_kaynak(kaynak: str | None) -> str | None:
    if not kaynak or kaynak == 'hepsi':
        return None
    return kaynak


def _cek_senet_aktif_qs(*, kurum_id: int, baslangic: date, bitis: date, sube_id=None):
    """Alınan, aktif (portföy) çek/senet — vadesi dönem içinde."""
    from apps.odeme_takip.domain.cek_senet import CekSenetDetay, CekSenetDurum, CekSenetYon

    q = Q(
        kurum_id=kurum_id,
        yon=CekSenetYon.ALINAN,
        durum__in=list(CekSenetDurum.AKTIF_DURUMLAR),
        vade_tarihi__gte=baslangic,
        vade_tarihi__lte=bitis,
    )
    if sube_id:
        q &= Q(sube_id=sube_id)
    return CekSenetDetay.objects.filter(q)


def _cek_senet_linked_taksit_ids(kurum_id, baslangic, bitis, sube_id=None) -> set[int]:
    """Portföyde görünen (çift sayılmasın diye) sözleşme taksit id'leri."""
    return set(
        _cek_senet_aktif_qs(
            kurum_id=kurum_id, baslangic=baslangic, bitis=bitis, sube_id=sube_id,
        )
        .exclude(taksit_id__isnull=True)
        .values_list('taksit_id', flat=True)
    )


def _cek_senet_row(detay) -> dict:
    from apps.odeme_takip.domain.cek_senet import CekSenetDurum

    tip = detay.arac_tipi  # 'cek' | 'senet'
    cari = getattr(detay, 'cari_hesap', None)
    cari_ad = None
    if cari is not None:
        cari_ad = getattr(cari, 'unvan', None) or getattr(cari, 'gorunen_ad', None)
    kisi = cari_ad or detay.keside_eden or detay.cek_senet_no or f'Çek/Senet #{detay.id}'
    no = detay.cek_senet_no or f'#{detay.id}'
    return {
        'id': detay.id,
        'kaynak': 'cek_senet',
        'kaynak_label': KAYNAK_LABELS['cek_senet'],
        'kisi_adi': kisi,
        'tutar': as_money(detay.tutar or 0),
        'toplam_tutar': as_money(detay.tutar or 0),
        'odenen_tutar': 0,
        'kalan_tutar': as_money(detay.tutar or 0),
        'tahsil_durumu': 'bekliyor',
        'tahsil_durumu_label': CekSenetDurum.get_label(detay.durum) or 'Portföyde',
        'odeme_yontemi': _yontem_label(tip),
        'odeme_yontemi_tipi': tip,
        'odeme_yontemi_tipleri': [tip],
        'tarih': detay.vade_tarihi.isoformat(),
        'vade_tarihi': detay.vade_tarihi.isoformat(),
        'aciklama': detay.aciklama or f'{_yontem_label(tip)} {no}',
        'sozlesme_id': None,
        'sozlesme_no': None,
        'gelir_id': None,
        'cari_hesap_id': detay.cari_hesap_id,
        'cek_senet_id': detay.id,
    }


def _manual_cek_rows(*, kurum_id, baslangic, bitis, sube_id=None,
                     egitim_yili_id=None, odeme_yontemi_tipi=None,
                     odeme_yontemi_tipleri=None, odeme_yontemi_ids=None, **kwargs):
    """Carisiz manuel çek tahsili; carili olanlar cari kaynağında zaten sayılır."""
    from apps.finans.domain.bakiye_hareketi import BakiyeHareketi
    from apps.odeme_takip.domain.cek_senet import CekSenetDetay
    movements = BakiyeHareketi.objects.filter(
        kurum_id=kurum_id, kaynak_tip='CekSenetDetay', kaynak='tahsilat', yon='giris')
    bos = bool(kwargs.get('bos_kayit_dahil'))
    if egitim_yili_id:
        movements = movements.filter(_optional_scope('egitim_yili_id', egitim_yili_id, bos_kayit_dahil=bos))
    qs = CekSenetDetay.objects.filter(
        kurum_id=kurum_id, yon='alinan', durum='tahsil_edildi', taksit__isnull=True,
        cari_hesap__isnull=True, tahsil_tarihi__range=(baslangic, bitis),
        pk__in=movements.values('kaynak_id'),
    ).filter(_yontem_filter(odeme_yontemi_tipi, odeme_yontemi_tipleri, odeme_yontemi_ids))
    if sube_id:
        qs = qs.filter(_optional_scope('sube_id', sube_id, bos_kayit_dahil=bos))
    rows = []
    for det in qs.select_related('odeme_yontemi'):
        rows.append({
            'id': det.pk, 'kaynak': 'cek_senet', 'kaynak_label': KAYNAK_LABELS['cek_senet'],
            'kisi_adi': det.keside_eden or det.cek_senet_no or f'Çek/Senet #{det.pk}',
            'tutar': as_money(det.tutar), 'odeme_yontemi': det.odeme_yontemi.ad,
            'odeme_yontemi_tipi': det.odeme_yontemi.tip, 'odeme_yontemi_id': det.odeme_yontemi_id,
            'tahsil_durumu': 'odendi', 'tahsil_durumu_label': 'Alındı',
            'tarih': det.tahsil_tarihi.isoformat(), 'vade_tarihi': det.vade_tarihi.isoformat(),
            'aciklama': det.aciklama, 'sozlesme_id': None, 'sozlesme_no': None,
            'gelir_id': None, 'cari_hesap_id': None, 'cek_senet_id': det.pk,
        })
    return rows


def _yontem_filter(
    odeme_yontemi_tipi=None,
    odeme_yontemi_tipleri: list[str] | None = None,
    odeme_yontemi_ids=None,
) -> Q:
    q = Q()
    tips: list[str] = list(odeme_yontemi_tipleri or [])
    if odeme_yontemi_tipi:
        tips.append(odeme_yontemi_tipi)
    tips = list(dict.fromkeys(t for t in tips if t))
    if tips:
        q &= Q(odeme_yontemi__tip__in=tips)
    if odeme_yontemi_ids:
        q &= Q(odeme_yontemi_id__in=odeme_yontemi_ids)
    return q


def _yontem_label(tip: str | None) -> str:
    if not tip:
        return 'Belirtilmemiş'
    return OdemeYontemiTipi.get_label(tip) or tip


def _tahsil_durumu(odenen: int, kalan: int) -> str:
    if kalan <= 0 and odenen > 0:
        return 'odendi'
    if odenen > 0 and kalan > 0:
        return 'kismi'
    return 'bekliyor'


def _tahsil_durumu_label(durum: str) -> str:
    return {
        'odendi': 'Alındı',
        'kismi': 'Kısmi Alındı',
        'bekliyor': 'Alınmadı',
    }.get(durum, durum)


def _selected_yontem_tipleri(kwargs) -> list[str]:
    tips: list[str] = list(kwargs.get('odeme_yontemi_tipleri') or [])
    tip = kwargs.get('odeme_yontemi_tipi')
    if tip:
        tips.append(tip)
    return list(dict.fromkeys(t for t in tips if t))


def _taksit_yontem_tipleri(taksit_id: int) -> set[str]:
    return set(
        Tahsilat.objects.filter(
            taksit_id=taksit_id,
            durum=TahsilatDurum.AKTIF,
        )
        .exclude(tahsilat_turu=TahsilatTuru.IADE)
        .exclude(odeme_yontemi__tip__isnull=True)
        .exclude(odeme_yontemi__tip='')
        .values_list('odeme_yontemi__tip', flat=True)
        .distinct()
    )


def _taksit_yontem_label(taksit_id: int) -> str | None:
    tips = sorted(_taksit_yontem_tipleri(taksit_id))
    if not tips:
        return None
    return ', '.join(_yontem_label(t) for t in tips)


def _gelir_yontem_tipleri(gelir_id: int) -> set[str]:
    return set(
        GelirTahsilat.objects.filter(
            gelir_kaydi_id=gelir_id,
            durum=OdemeDurum.TAMAMLANDI,
        )
        .exclude(odeme_yontemi__tip__isnull=True)
        .exclude(odeme_yontemi__tip='')
        .values_list('odeme_yontemi__tip', flat=True)
        .distinct()
    )


def _gelir_yontem_label(gelir_id: int) -> str | None:
    tips = sorted(_gelir_yontem_tipleri(gelir_id))
    if not tips:
        return None
    return ', '.join(_yontem_label(t) for t in tips)


def _beklenen_row_matches_yontem(row: dict, selected_tips: list[str]) -> bool:
    if not selected_tips:
        return True
    row_tips = set(row.get('odeme_yontemi_tipleri') or [])
    if row.get('odeme_yontemi_tipi'):
        row_tips.add(row['odeme_yontemi_tipi'])
    if row_tips:
        return bool(row_tips & set(selected_tips))
    # Yöntem henüz atanmamış bekleyen satır — filtreyi bozma
    return row.get('tahsil_durumu') == 'bekliyor'


def _aggregate_yontem_rows(yontem_rows: list[dict], toplam_tutar: int) -> list[dict]:
    """Ödeme yöntemlerini tip bazında birleştirir (banka/POS ayrımı yok)."""
    yontem_map: dict[str, dict] = {}
    for y in yontem_rows:
        tip = y.get('odeme_yontemi__tip') or ''
        key = tip or '_belirtilmemis'
        if key not in yontem_map:
            yontem_map[key] = {'toplam': 0, 'adet': 0, 'yontem_tipi': tip}
        yontem_map[key]['toplam'] += as_money(y.get('toplam') or 0)
        yontem_map[key]['adet'] += int(y.get('adet') or 0)

    yontem_dagilimi = []
    for item in sorted(yontem_map.values(), key=lambda x: -x['toplam']):
        oran = (item['toplam'] / toplam_tutar * 100) if toplam_tutar else 0
        yontem_dagilimi.append({
            'yontem': _yontem_label(item['yontem_tipi']),
            'yontem_tipi': item['yontem_tipi'],
            'toplam': item['toplam'],
            'adet': item['adet'],
            'oran': round(oran, 1),
        })
    return yontem_dagilimi


def _kayit_zamani(dt) -> str | None:
    if not dt:
        return None
    return timezone.localtime(dt).isoformat()


class PeriodService:
    """Dönem bazlı alınan / beklenen tutar aggregation."""

    @classmethod
    def period_summary(
        cls,
        *,
        kurum_id: int,
        baslangic: date,
        bitis: date,
        mode: str = 'alinan',
        sube_id=None,
        egitim_yili_id=None,
        odeme_yontemi_tipi: str | None = None,
        odeme_yontemi_tipleri: list[str] | None = None,
        odeme_yontemi_ids: list[int] | None = None,
        kaynak: str | None = None,
        bos_kayit_dahil: bool = False,
    ) -> dict:
        mode = (mode or 'alinan').lower()
        kaynak = _normalize_kaynak(kaynak)
        if mode == 'beklenen':
            return cls._summary_beklenen(
                kurum_id=kurum_id,
                baslangic=baslangic,
                bitis=bitis,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
                odeme_yontemi_tipi=odeme_yontemi_tipi,
                odeme_yontemi_tipleri=odeme_yontemi_tipleri,
                kaynak=kaynak,
            )
        return cls._summary_alinan(
            kurum_id=kurum_id,
            baslangic=baslangic,
            bitis=bitis,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            odeme_yontemi_tipi=odeme_yontemi_tipi,
            odeme_yontemi_tipleri=odeme_yontemi_tipleri,
            odeme_yontemi_ids=odeme_yontemi_ids,
            kaynak=kaynak,
            bos_kayit_dahil=bos_kayit_dahil,
        )

    @classmethod
    def _build_kaynak_kirilimi(cls, kaynaklar: dict[str, dict], toplam_tutar: int = 0) -> list[dict]:
        return [
            {
                'kaynak': key,
                'kaynak_label': KAYNAK_LABELS.get(key, key),
                'toplam': as_money(kaynaklar[key]['toplam'] or 0),
                'adet': int(kaynaklar[key]['adet'] or 0),
                'oran': round(as_money(kaynaklar[key]['toplam'] or 0) / toplam_tutar * 100, 1) if toplam_tutar else 0,
            }
            for key in ('sozlesme', 'gelir', 'cari', 'cek_senet')
            if kaynaklar.get(key, {}).get('toplam') or kaynaklar.get(key, {}).get('adet')
        ]

    @classmethod
    def _daily_grafik(cls, rows: list[dict]) -> list[dict]:
        by_day: dict[str, int] = defaultdict(int)
        for row in rows:
            day = str(row.get('tarih', ''))[:10]
            if day:
                by_day[day] += as_money(row.get('tutar') or 0)
        return [
            {'label': day, 'tutar': tutar}
            for day, tutar in sorted(by_day.items())
        ]

    @classmethod
    def _summary_alinan(cls, **kwargs) -> dict:
        kurum_id = kwargs['kurum_id']
        baslangic = kwargs['baslangic']
        bitis = kwargs['bitis']
        sube_id = kwargs.get('sube_id')
        egitim_yili_id = kwargs.get('egitim_yili_id')
        odeme_yontemi_tipi = kwargs.get('odeme_yontemi_tipi')
        odeme_yontemi_tipleri = kwargs.get('odeme_yontemi_tipleri')
        odeme_yontemi_ids = kwargs.get('odeme_yontemi_ids')
        kaynak = kwargs.get('kaynak')
        yontem_q = _yontem_filter(odeme_yontemi_tipi, odeme_yontemi_tipleri, odeme_yontemi_ids)

        sozlesme_data = {'toplam': 0, 'adet': 0}
        gelir_data = {'toplam': 0, 'adet': 0}
        cari_data = {'toplam': 0, 'adet': 0}
        yontem_rows: list[dict] = []
        detail_rows: list[dict] = []

        if not kaynak or kaynak == 'sozlesme':
            soz_ids = _sozlesme_ids(kurum_id, sube_id, egitim_yili_id)
            th_q = Q(
                sozlesme_id__in=soz_ids,
                durum=TahsilatDurum.AKTIF,
                tahsilat_tarihi__gte=baslangic,
                tahsilat_tarihi__lte=bitis,
            ) & ~Q(tahsilat_turu=TahsilatTuru.IADE) & yontem_q
            agg = Tahsilat.objects.filter(th_q).aggregate(t=Sum('tutar'), a=Count('id'))
            sozlesme_data = {'toplam': as_money(agg['t'] or 0), 'adet': int(agg['a'] or 0)}
            yontem_rows.extend(
                Tahsilat.objects.filter(th_q)
                .values('odeme_yontemi__tip', 'odeme_yontemi__ad')
                .annotate(toplam=Sum('tutar'), adet=Count('id'))
            )
            for th in Tahsilat.objects.filter(th_q).only('tahsilat_tarihi', 'tutar'):
                detail_rows.append({'tarih': th.tahsilat_tarihi.isoformat(), 'tutar': th.tutar})

        if not kaynak or kaynak == 'gelir':
            from apps.finans.application.cari_balance import gelir_gercek_tahsilat_q
            gt_q = Q(
                gelir_kaydi__kurum_id=kurum_id,
                durum=OdemeDurum.TAMAMLANDI,
                tahsilat_tarihi__gte=baslangic,
                tahsilat_tarihi__lte=bitis,
            ) & gelir_gercek_tahsilat_q() & yontem_q
            bos = bool(kwargs.get('bos_kayit_dahil'))
            gt_q &= _optional_scope('gelir_kaydi__sube_id', sube_id, bos_kayit_dahil=bos)
            gt_q &= _optional_scope('gelir_kaydi__egitim_yili_id', egitim_yili_id, bos_kayit_dahil=bos)
            agg = GelirTahsilat.objects.filter(gt_q).aggregate(t=Sum('tutar'), a=Count('id'))
            gelir_data = {'toplam': as_money(agg['t'] or 0), 'adet': int(agg['a'] or 0)}
            yontem_rows.extend(
                GelirTahsilat.objects.filter(gt_q)
                .values('odeme_yontemi__tip', 'odeme_yontemi__ad')
                .annotate(toplam=Sum('tutar'), adet=Count('id'))
            )
            for gt in GelirTahsilat.objects.filter(gt_q).only('tahsilat_tarihi', 'tutar'):
                detail_rows.append({'tarih': gt.tahsilat_tarihi.isoformat(), 'tutar': as_money(gt.tutar)})

        if not kaynak or kaynak == 'cari':
            ch_q = Q(
                kurum_id=kurum_id,
                islem_turu=CariHareketTuru.TAHSILAT,
                islem_tarihi__gte=baslangic,
                islem_tarihi__lte=bitis,
            ) & cari_bagimsiz_tahsilat_q()
            bos = bool(kwargs.get('bos_kayit_dahil'))
            ch_q &= _optional_scope('sube_id', sube_id, bos_kayit_dahil=bos)
            ch_q &= _optional_scope('egitim_yili_id', egitim_yili_id, bos_kayit_dahil=bos)
            agg = CariHareket.objects.filter(ch_q).aggregate(t=Sum('tutar'), a=Count('id'))
            cari_data = {'toplam': as_money(agg['t'] or 0), 'adet': int(agg['a'] or 0)}
            for ch in CariHareket.objects.filter(ch_q).only('islem_tarihi', 'tutar'):
                detail_rows.append({'tarih': ch.islem_tarihi.isoformat(), 'tutar': as_money(ch.tutar)})

        manual_rows = _manual_cek_rows(**kwargs) if not kaynak or kaynak == 'cek_senet' else []
        detail_rows.extend(manual_rows)
        for row in manual_rows:
            yontem_rows.append({'odeme_yontemi__tip': row['odeme_yontemi_tipi'],
                                'toplam': row['tutar'], 'adet': 1})
        kaynaklar = {'sozlesme': sozlesme_data, 'gelir': gelir_data, 'cari': cari_data}
        kaynaklar['cek_senet'] = {'toplam': sum(r['tutar'] for r in manual_rows), 'adet': len(manual_rows)}
        toplam_tutar = sum(k['toplam'] for k in kaynaklar.values())
        toplam_adet = sum(k['adet'] for k in kaynaklar.values())

        yontem_dagilimi = _aggregate_yontem_rows(yontem_rows, toplam_tutar)

        beklenen = cls._expected_total(
            kurum_id=kurum_id,
            baslangic=baslangic,
            bitis=bitis,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            kaynak=kaynak,
        )
        tahsil_orani = None
        if beklenen > 0:
            tahsil_orani = round(toplam_tutar / beklenen * 100, 1)

        return {
            'mode': 'alinan',
            'baslangic': baslangic.isoformat(),
            'bitis': bitis.isoformat(),
            'ozet': {
                'toplam_tutar': toplam_tutar,
                'toplam_adet': toplam_adet,
                'tahsil_orani': tahsil_orani,
                'beklenen_tutar': beklenen if beklenen else None,
                'yontem_dagilimi': yontem_dagilimi,
                'kaynak_kirilimi': cls._build_kaynak_kirilimi(kaynaklar, toplam_tutar),
                'grafik': cls._daily_grafik(detail_rows),
            },
        }

    @classmethod
    def _expected_total(cls, **kwargs) -> int:
        data = cls._summary_beklenen_raw(**kwargs)
        return sum(as_money(v['toplam']) for v in data.values())

    @classmethod
    def _summary_beklenen_raw(cls, **kwargs) -> dict[str, dict]:
        kurum_id = kwargs['kurum_id']
        baslangic = kwargs['baslangic']
        bitis = kwargs['bitis']
        sube_id = kwargs.get('sube_id')
        egitim_yili_id = kwargs.get('egitim_yili_id')
        kaynak = kwargs.get('kaynak')

        sozlesme_beklenen = {'toplam': 0, 'adet': 0, 'alinan': 0, 'kalan': 0}
        gelir_beklenen = {'toplam': 0, 'adet': 0, 'alinan': 0, 'kalan': 0}
        cari_beklenen = {'toplam': 0, 'adet': 0, 'alinan': 0, 'kalan': 0}
        cek_senet_beklenen = {'toplam': 0, 'adet': 0, 'alinan': 0, 'kalan': 0}

        linked_taksit_ids: set[int] = set()
        if not kaynak:
            # hepsi: portföy satırı olarak sayılacak taksitleri sözleşme listesinden çıkar
            linked_taksit_ids = _cek_senet_linked_taksit_ids(
                kurum_id, baslangic, bitis, sube_id,
            )

        if not kaynak or kaynak == 'sozlesme':
            soz_ids = _sozlesme_ids(kurum_id, sube_id, egitim_yili_id)
            adet = 0
            toplam = 0
            alinan = 0
            kalan = 0
            for t in Taksit.objects.filter(
                sozlesme_id__in=soz_ids,
                vade_tarihi__gte=baslangic,
                vade_tarihi__lte=bitis,
            ):
                if t.id in linked_taksit_ids:
                    continue
                tutar = as_money(t.tutar or 0)
                odenen = as_money(t.odenen_tutar or 0)
                kalan_t = as_money(t.kalan_tutar or 0)
                toplam += tutar
                alinan += odenen
                kalan += kalan_t
                adet += 1
            sozlesme_beklenen = {'toplam': toplam, 'adet': adet, 'alinan': alinan, 'kalan': kalan}

        if not kaynak or kaynak == 'gelir':
            from apps.finans.domain.gelir_kaydi import GelirKaydi
            from apps.finans.constants.cari_types import GelirDurum

            gq = Q(
                kurum_id=kurum_id,
                durum__in=[GelirDurum.ONAYLANDI, GelirDurum.KISMI_TAHSIL, GelirDurum.TAHSIL_EDILDI],
                vade_tarihi__gte=baslangic,
                vade_tarihi__lte=bitis,
            )
            if sube_id:
                gq &= Q(sube_id=sube_id)
            if egitim_yili_id:
                gq &= Q(egitim_yili_id=egitim_yili_id)
            adet = 0
            toplam = 0
            alinan = 0
            kalan = 0
            for g in GelirKaydi.objects.filter(gq).prefetch_related('tahsilatlar'):
                brut = g.net_tutar
                odenen = sum(
                    t.tutar for t in g.tahsilatlar.filter(durum=OdemeDurum.TAMAMLANDI)
                )
                kalan_t = brut - odenen
                toplam += brut
                alinan += odenen
                kalan += max(kalan_t, 0)
                adet += 1
            gelir_beklenen = {'toplam': toplam, 'adet': adet, 'alinan': alinan, 'kalan': kalan}

        if not kaynak or kaynak == 'cek_senet':
            qs = _cek_senet_aktif_qs(
                kurum_id=kurum_id, baslangic=baslangic, bitis=bitis, sube_id=sube_id,
            )
            adet = 0
            toplam = 0
            for detay in qs.only('tutar'):
                tutar = as_money(detay.tutar or 0)
                toplam += tutar
                adet += 1
            cek_senet_beklenen = {
                'toplam': toplam,
                'adet': adet,
                'alinan': 0,
                'kalan': toplam,
            }

        return {
            'sozlesme': sozlesme_beklenen,
            'gelir': gelir_beklenen,
            'cari': cari_beklenen,
            'cek_senet': cek_senet_beklenen,
        }

    @classmethod
    def _beklenen_yontem_dagilimi(cls, **kwargs) -> list[dict]:
        """Vadesi dönem içinde olan kalemlere yapılan tahsilatların yöntem dağılımı."""
        kurum_id = kwargs['kurum_id']
        baslangic = kwargs['baslangic']
        bitis = kwargs['bitis']
        sube_id = kwargs.get('sube_id')
        egitim_yili_id = kwargs.get('egitim_yili_id')
        kaynak = kwargs.get('kaynak')
        selected_tips = _selected_yontem_tipleri(kwargs)
        yontem_rows: list[dict] = []

        if not kaynak or kaynak == 'sozlesme':
            soz_ids = _sozlesme_ids(kurum_id, sube_id, egitim_yili_id)
            taksit_ids = list(Taksit.objects.filter(
                sozlesme_id__in=soz_ids,
                vade_tarihi__gte=baslangic,
                vade_tarihi__lte=bitis,
            ).values_list('id', flat=True))
            if taksit_ids:
                th_q = Q(
                    taksit_id__in=taksit_ids,
                    durum=TahsilatDurum.AKTIF,
                ) & ~Q(tahsilat_turu=TahsilatTuru.IADE)
                if selected_tips:
                    th_q &= Q(odeme_yontemi__tip__in=selected_tips)
                yontem_rows.extend(
                    Tahsilat.objects.filter(th_q)
                    .values('odeme_yontemi__tip')
                    .annotate(toplam=Sum('tutar'), adet=Count('id'))
                )

        if not kaynak or kaynak == 'gelir':
            from apps.finans.domain.gelir_kaydi import GelirKaydi
            from apps.finans.constants.cari_types import GelirDurum

            gq = Q(
                kurum_id=kurum_id,
                durum__in=[GelirDurum.ONAYLANDI, GelirDurum.KISMI_TAHSIL, GelirDurum.TAHSIL_EDILDI],
                vade_tarihi__gte=baslangic,
                vade_tarihi__lte=bitis,
            )
            if sube_id:
                gq &= Q(sube_id=sube_id)
            if egitim_yili_id:
                gq &= Q(egitim_yili_id=egitim_yili_id)
            gelir_ids = list(GelirKaydi.objects.filter(gq).values_list('id', flat=True))
            if gelir_ids:
                from apps.finans.application.cari_balance import gelir_gercek_tahsilat_q
                gt_q = Q(
                    gelir_kaydi_id__in=gelir_ids,
                    durum=OdemeDurum.TAMAMLANDI,
                ) & gelir_gercek_tahsilat_q()
                if selected_tips:
                    gt_q &= Q(odeme_yontemi__tip__in=selected_tips)
                yontem_rows.extend(
                    GelirTahsilat.objects.filter(gt_q)
                    .values('odeme_yontemi__tip')
                    .annotate(toplam=Sum('tutar'), adet=Count('id'))
                )

        if not kaynak or kaynak == 'cek_senet':
            qs = _cek_senet_aktif_qs(
                kurum_id=kurum_id, baslangic=baslangic, bitis=bitis, sube_id=sube_id,
            )
            if selected_tips:
                qs = qs.filter(arac_tipi__in=selected_tips)
            for row in qs.values('arac_tipi').annotate(toplam=Sum('tutar'), adet=Count('id')):
                yontem_rows.append({
                    'odeme_yontemi__tip': row['arac_tipi'],
                    'toplam': row['toplam'],
                    'adet': row['adet'],
                })

        toplam_alinan = sum(as_money(y.get('toplam') or 0) for y in yontem_rows)
        return _aggregate_yontem_rows(yontem_rows, toplam_alinan)

    @classmethod
    def _summary_beklenen(cls, **kwargs) -> dict:
        baslangic = kwargs['baslangic']
        bitis = kwargs['bitis']
        kaynaklar = cls._summary_beklenen_raw(**kwargs)
        toplam_beklenen = sum(as_money(v['toplam']) for v in kaynaklar.values())
        toplam_alinan = sum(as_money(v.get('alinan') or 0) for v in kaynaklar.values())
        toplam_kalan = sum(as_money(v.get('kalan') or 0) for v in kaynaklar.values())
        toplam_adet = sum(int(v['adet']) for v in kaynaklar.values())

        rows = cls.period_details(mode='beklenen', **kwargs)
        grafik_rows = [
            {'tarih': r.get('vade_tarihi') or r.get('tarih'), 'tutar': r.get('toplam_tutar') or r['tutar']}
            for r in rows
        ]
        yontem_dagilimi = cls._beklenen_yontem_dagilimi(**kwargs)
        tahsil_orani = round(toplam_alinan / toplam_beklenen * 100, 1) if toplam_beklenen else None

        kirilim_kaynaklar = {
            k: {'toplam': v['toplam'], 'adet': v['adet']}
            for k, v in kaynaklar.items()
        }

        return {
            'mode': 'beklenen',
            'baslangic': baslangic.isoformat(),
            'bitis': bitis.isoformat(),
            'ozet': {
                'toplam_tutar': toplam_beklenen,
                'toplam_adet': toplam_adet,
                'toplam_alinan': toplam_alinan,
                'toplam_kalan': toplam_kalan,
                'tahsil_orani': tahsil_orani,
                'beklenen_tutar': toplam_beklenen,
                'yontem_dagilimi': yontem_dagilimi,
                'kaynak_kirilimi': cls._build_kaynak_kirilimi(kirilim_kaynaklar, toplam_beklenen),
                'grafik': cls._daily_grafik(grafik_rows),
            },
        }

    @classmethod
    def period_details(
        cls,
        *,
        kurum_id: int,
        baslangic: date,
        bitis: date,
        mode: str = 'alinan',
        sube_id=None,
        egitim_yili_id=None,
        odeme_yontemi_tipi: str | None = None,
        odeme_yontemi_tipleri: list[str] | None = None,
        odeme_yontemi_ids: list[int] | None = None,
        kaynak: str | None = None,
        bos_kayit_dahil: bool = False,
    ) -> list[dict]:
        mode = (mode or 'alinan').lower()
        kaynak = _normalize_kaynak(kaynak)
        yontem_q = _yontem_filter(odeme_yontemi_tipi, odeme_yontemi_tipleri, odeme_yontemi_ids)
        rows: list[dict] = []

        if mode == 'beklenen':
            selected_tips = _selected_yontem_tipleri({
                'odeme_yontemi_tipi': odeme_yontemi_tipi,
                'odeme_yontemi_tipleri': odeme_yontemi_tipleri,
            })
            linked_taksit_ids: set[int] = set()
            if not kaynak:
                linked_taksit_ids = _cek_senet_linked_taksit_ids(
                    kurum_id, baslangic, bitis, sube_id,
                )
            soz_ids = _sozlesme_ids(kurum_id, sube_id, egitim_yili_id)
            if not kaynak or kaynak == 'sozlesme':
                for t in Taksit.objects.filter(
                    sozlesme_id__in=soz_ids,
                    vade_tarihi__gte=baslangic,
                    vade_tarihi__lte=bitis,
                ).select_related('sozlesme__ogrenci', 'sozlesme__sube'):
                    if t.id in linked_taksit_ids:
                        continue
                    ogr = t.sozlesme.ogrenci
                    kisi = f'{ogr.ad} {ogr.soyad}'.strip() if ogr else '—'
                    toplam_t = as_money(t.tutar or 0)
                    odenen = as_money(t.odenen_tutar or 0)
                    kalan = as_money(t.kalan_tutar or 0)
                    durum = _tahsil_durumu(odenen, kalan)
                    yontem_tipleri = sorted(_taksit_yontem_tipleri(t.id))
                    rows.append({
                        'id': t.id,
                        'kaynak': 'sozlesme',
                        'kaynak_label': KAYNAK_LABELS['sozlesme'],
                        'kisi_adi': kisi,
                        'tutar': kalan,
                        'toplam_tutar': toplam_t,
                        'odenen_tutar': odenen,
                        'kalan_tutar': kalan,
                        'tahsil_durumu': durum,
                        'tahsil_durumu_label': _tahsil_durumu_label(durum),
                        'odeme_yontemi': _taksit_yontem_label(t.id),
                        'odeme_yontemi_tipi': yontem_tipleri[0] if len(yontem_tipleri) == 1 else None,
                        'odeme_yontemi_tipleri': yontem_tipleri,
                        'tarih': t.vade_tarihi.isoformat(),
                        'vade_tarihi': t.vade_tarihi.isoformat(),
                        'aciklama': f"Sözleşme {t.sozlesme.sozlesme_no} — Taksit {t.taksit_no}",
                        'sozlesme_id': t.sozlesme_id,
                        'sozlesme_no': t.sozlesme.sozlesme_no,
                        'gelir_id': None,
                        'cari_hesap_id': None,
                        'cek_senet_id': None,
                    })
            if not kaynak or kaynak == 'gelir':
                from apps.finans.domain.gelir_kaydi import GelirKaydi
                from apps.finans.constants.cari_types import GelirDurum

                gq = Q(
                    kurum_id=kurum_id,
                    durum__in=[GelirDurum.ONAYLANDI, GelirDurum.KISMI_TAHSIL, GelirDurum.TAHSIL_EDILDI],
                    vade_tarihi__gte=baslangic,
                    vade_tarihi__lte=bitis,
                )
                if sube_id:
                    gq &= Q(sube_id=sube_id)
                if egitim_yili_id:
                    gq &= Q(egitim_yili_id=egitim_yili_id)
                for g in GelirKaydi.objects.filter(gq).select_related('cari_hesap'):
                    odenen = sum(
                        t.tutar for t in g.tahsilatlar.filter(durum=OdemeDurum.TAMAMLANDI)
                    )
                    toplam_t = g.net_tutar
                    kalan = toplam_t - odenen
                    durum = _tahsil_durumu(odenen, max(kalan, 0))
                    yontem_tipleri = sorted(_gelir_yontem_tipleri(g.id))
                    rows.append({
                        'id': g.id,
                        'kaynak': 'gelir',
                        'kaynak_label': KAYNAK_LABELS['gelir'],
                        'kisi_adi': g.cari_hesap.unvan if g.cari_hesap_id else (g.fatura_no or f'Gelir #{g.id}'),
                        'tutar': max(kalan, 0),
                        'toplam_tutar': toplam_t,
                        'odenen_tutar': odenen,
                        'kalan_tutar': max(kalan, 0),
                        'tahsil_durumu': durum,
                        'tahsil_durumu_label': _tahsil_durumu_label(durum),
                        'odeme_yontemi': _gelir_yontem_label(g.id),
                        'odeme_yontemi_tipi': yontem_tipleri[0] if len(yontem_tipleri) == 1 else None,
                        'odeme_yontemi_tipleri': yontem_tipleri,
                        'tarih': g.vade_tarihi.isoformat() if g.vade_tarihi else '',
                        'vade_tarihi': g.vade_tarihi.isoformat() if g.vade_tarihi else None,
                        'aciklama': g.fatura_no or f'Gelir #{g.id}',
                        'sozlesme_id': None,
                        'sozlesme_no': None,
                        'gelir_id': g.id,
                        'cari_hesap_id': g.cari_hesap_id,
                        'cek_senet_id': None,
                    })
            if not kaynak or kaynak == 'cek_senet':
                qs = _cek_senet_aktif_qs(
                    kurum_id=kurum_id, baslangic=baslangic, bitis=bitis, sube_id=sube_id,
                ).select_related('cari_hesap', 'odeme_yontemi')
                for detay in qs:
                    rows.append(_cek_senet_row(detay))
            if selected_tips:
                rows = [r for r in rows if _beklenen_row_matches_yontem(r, selected_tips)]
            rows.sort(key=lambda r: (r['tarih'], r['id']))
            return rows

        if not kaynak or kaynak == 'sozlesme':
            soz_ids = _sozlesme_ids(kurum_id, sube_id, egitim_yili_id)
            th_q = Q(
                sozlesme_id__in=soz_ids,
                durum=TahsilatDurum.AKTIF,
                tahsilat_tarihi__gte=baslangic,
                tahsilat_tarihi__lte=bitis,
            ) & ~Q(tahsilat_turu=TahsilatTuru.IADE) & yontem_q
            for th in Tahsilat.objects.filter(th_q).select_related(
                'sozlesme__ogrenci', 'sozlesme__sube', 'odeme_yontemi',
            ):
                ogr = th.sozlesme.ogrenci
                kisi = f'{ogr.ad} {ogr.soyad}'.strip() if ogr else '—'
                rows.append({
                    'id': th.id,
                    'kaynak': 'sozlesme',
                    'kaynak_label': KAYNAK_LABELS['sozlesme'],
                    'kisi_adi': kisi,
                    'tutar': th.tutar,
                    'odeme_yontemi': _yontem_label(th.odeme_yontemi.tip) if th.odeme_yontemi_id else None,
                    'odeme_yontemi_tipi': th.odeme_yontemi.tip if th.odeme_yontemi_id else None,
                    'tahsil_durumu': 'odendi',
                    'tahsil_durumu_label': 'Alındı',
                    'tarih': th.tahsilat_tarihi.isoformat(),
                    'kayit_zamani': _kayit_zamani(th.created_at),
                    'vade_tarihi': None,
                    'aciklama': f"Söz. {th.sozlesme.sozlesme_no}",
                    'sozlesme_id': th.sozlesme_id,
                    'sozlesme_no': th.sozlesme.sozlesme_no,
                    'gelir_id': None,
                    'cari_hesap_id': None,
                })

        if not kaynak or kaynak == 'gelir':
            from apps.finans.application.cari_balance import gelir_gercek_tahsilat_q
            gt_q = Q(
                gelir_kaydi__kurum_id=kurum_id,
                durum=OdemeDurum.TAMAMLANDI,
                tahsilat_tarihi__gte=baslangic,
                tahsilat_tarihi__lte=bitis,
            ) & gelir_gercek_tahsilat_q() & yontem_q
            gt_q &= _optional_scope('gelir_kaydi__sube_id', sube_id, bos_kayit_dahil=bos_kayit_dahil)
            gt_q &= _optional_scope('gelir_kaydi__egitim_yili_id', egitim_yili_id, bos_kayit_dahil=bos_kayit_dahil)
            for gt in GelirTahsilat.objects.filter(gt_q).select_related(
                'gelir_kaydi__sube', 'gelir_kaydi__cari_hesap', 'odeme_yontemi',
            ):
                gk = gt.gelir_kaydi
                kisi = (
                    gk.cari_hesap.unvan if gk.cari_hesap_id
                    else (gk.fatura_no or f'Gelir #{gk.id}')
                )
                rows.append({
                    'id': gt.id,
                    'kaynak': 'gelir',
                    'kaynak_label': KAYNAK_LABELS['gelir'],
                    'kisi_adi': kisi,
                    'tutar': as_money(gt.tutar),
                    'odeme_yontemi': _yontem_label(gt.odeme_yontemi.tip) if gt.odeme_yontemi_id else None,
                    'odeme_yontemi_tipi': gt.odeme_yontemi.tip if gt.odeme_yontemi_id else None,
                    'tahsil_durumu': 'odendi',
                    'tahsil_durumu_label': 'Alındı',
                    'tarih': gt.tahsilat_tarihi.isoformat(),
                    'kayit_zamani': _kayit_zamani(gt.created_at),
                    'vade_tarihi': None,
                    'aciklama': gk.fatura_no or f'Gelir #{gk.id}',
                    'sozlesme_id': None,
                    'sozlesme_no': None,
                    'gelir_id': gk.id,
                    'cari_hesap_id': gk.cari_hesap_id,
                })

        if not kaynak or kaynak == 'cari':
            ch_q = Q(
                kurum_id=kurum_id,
                islem_turu=CariHareketTuru.TAHSILAT,
                islem_tarihi__gte=baslangic,
                islem_tarihi__lte=bitis,
            ) & cari_bagimsiz_tahsilat_q()
            ch_q &= _optional_scope('sube_id', sube_id, bos_kayit_dahil=bos_kayit_dahil)
            ch_q &= _optional_scope('egitim_yili_id', egitim_yili_id, bos_kayit_dahil=bos_kayit_dahil)
            for ch in CariHareket.objects.filter(ch_q).select_related('sube', 'cari_hesap'):
                rows.append({
                    'id': ch.id,
                    'kaynak': 'cari',
                    'kaynak_label': KAYNAK_LABELS['cari'],
                    'kisi_adi': str(ch.cari_hesap) if ch.cari_hesap_id else '—',
                    'tutar': as_money(ch.tutar),
                    'odeme_yontemi': None,
                    'odeme_yontemi_tipi': None,
                    'tahsil_durumu': 'odendi',
                    'tahsil_durumu_label': 'Alındı',
                    'tarih': ch.islem_tarihi.isoformat(),
                    'kayit_zamani': _kayit_zamani(ch.created_at),
                    'vade_tarihi': None,
                    'aciklama': ch.aciklama or str(ch.cari_hesap),
                    'sozlesme_id': None,
                    'sozlesme_no': None,
                    'gelir_id': None,
                    'cari_hesap_id': ch.cari_hesap_id,
                })

        if not kaynak or kaynak == 'cek_senet':
            rows.extend(_manual_cek_rows(
                kurum_id=kurum_id, baslangic=baslangic, bitis=bitis, sube_id=sube_id,
                egitim_yili_id=egitim_yili_id, odeme_yontemi_tipi=odeme_yontemi_tipi,
                odeme_yontemi_tipleri=odeme_yontemi_tipleri, odeme_yontemi_ids=odeme_yontemi_ids,
                bos_kayit_dahil=bos_kayit_dahil))
        rows.sort(key=lambda r: (r['tarih'], r['id']))
        return rows

    @classmethod
    def period_report_payload(cls, **kwargs) -> dict:
        """Tam rapor dışa aktarma için özet + tüm satırlar."""
        summary = cls.period_summary(**kwargs)
        rows = cls.period_details(**kwargs)
        return {**summary, 'rows': rows, 'count': len(rows)}
