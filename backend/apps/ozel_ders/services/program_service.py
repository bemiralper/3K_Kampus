from __future__ import annotations

import re
from typing import Any, Optional

from django.db import transaction

from apps.ozel_ders.domain.models import (
    BirebirOgrenciProgrami,
    ProgramDurumu,
)
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.scope_guard import (
    ensure_egitim_yili,
    ensure_ogrenci,
    ensure_paketler,
    ensure_term,
)

_TIME_RE = re.compile(r'^\d{2}:\d{2}$')


def _clamp_int(value: Any, *, default: int, min_v: int, max_v: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        return default
    return max(min_v, min(max_v, n))


def _normalize_zaman_baslangic(value: Any, default: str = '09:00') -> str:
    raw = str(value or '').strip()[:5]
    if _TIME_RE.match(raw):
        return raw
    return default


def _collect_slot_bundle(program_ids: list[int]) -> dict[str, dict[int, Any]]:
    """Tüm aktif slotları TEK sorguda çekip 5 türetilmiş özeti hesaplar (N+1 yok)."""
    from collections import defaultdict
    from django.utils import timezone

    from apps.ozel_ders.domain.models import BirebirHaftalikSlot

    if not program_ids:
        return {
            'slot_counts': {},
            'guncel_dersler': {},
            'hedef_toplam': {},
            'slot_ozeti': {},
            'ogretmenler': {},
        }

    today = timezone.localdate()
    slots = list(
        BirebirHaftalikSlot.objects.filter(program_id__in=program_ids, aktif=True)
        .select_related('ders', 'ogretmen')
        .order_by('gun', 'baslangic', 'id')
    )

    slot_counts: dict[int, int] = defaultdict(int)
    guncel_dersler: dict[int, dict[str, int]] = defaultdict(dict)
    hedef_by_prog_ders: dict[tuple[int, int], int] = {}
    slot_ozeti: dict[int, list[dict[str, Any]]] = defaultdict(list)
    teachers_seen: dict[int, dict[int, dict[str, Any]]] = defaultdict(dict)

    for s in slots:
        pid = s.program_id
        slot_counts[pid] += 1

        if s.hedef_dakika and s.hedef_dakika > 0:
            key = (pid, s.ders_id)
            if s.hedef_dakika > hedef_by_prog_ders.get(key, 0):
                hedef_by_prog_ders[key] = s.hedef_dakika

        if s.bitis_tarihi is None or s.bitis_tarihi >= today:
            d_key = str(s.ders_id)
            guncel_dersler[pid][d_key] = guncel_dersler[pid].get(d_key, 0) + 1

            ders_obj = s.ders
            ders_ad = getattr(ders_obj, 'ad', None) or str(s.ders_id)
            ders_kisa = (getattr(ders_obj, 'kisa_ad', None) or '').strip()
            ogr_obj = s.ogretmen
            ogr_ad = (
                getattr(ogr_obj, 'tam_ad', None)
                or f'{getattr(ogr_obj, "ad", "")} {getattr(ogr_obj, "soyad", "")}'.strip()
                or str(s.ogretmen_id)
            )
            slot_ozeti[pid].append({
                'id': s.id,
                'gun': s.gun,
                'baslangic': s.baslangic.strftime('%H:%M'),
                'bitis': s.bitis.strftime('%H:%M'),
                'ders_id': s.ders_id,
                'ders_ad': ders_ad,
                'ders_kisa_ad': ders_kisa,
                'ogretmen_id': s.ogretmen_id,
                'ogretmen_ad': ogr_ad,
            })
            if s.ogretmen_id and s.ogretmen_id not in teachers_seen[pid]:
                teachers_seen[pid][s.ogretmen_id] = {
                    'id': s.ogretmen_id,
                    'ad': ogr_ad,
                }

    hedef_toplam: dict[int, int] = defaultdict(int)
    for (pid, _), hedef in hedef_by_prog_ders.items():
        hedef_toplam[pid] += hedef

    ogretmenler = {
        pid: sorted(t_map.values(), key=lambda x: x['ad'].lower())
        for pid, t_map in teachers_seen.items()
    }

    return {
        'slot_counts': dict(slot_counts),
        'guncel_dersler': dict(guncel_dersler),
        'hedef_toplam': dict(hedef_toplam),
        'slot_ozeti': dict(slot_ozeti),
        'ogretmenler': ogretmenler,
    }


def _program_progress_stats(
    program_ids: list[int],
    hedef_toplam: Optional[dict[int, int]] = None,
) -> dict[int, dict[str, int]]:
    """Program bazlı işlenen ders/dakika ve toplam hedef dakika."""
    from collections import defaultdict
    from apps.ozel_ders.domain.models import (
        BirebirDersOturumu,
        OturumDurumu,
        OturumTuru,
    )

    if not program_ids:
        return {}
    if hedef_toplam is None:
        hedef_toplam = _collect_slot_bundle(program_ids)['hedef_toplam']

    stats: dict[int, dict[str, int]] = defaultdict(
        lambda: {'islenen_ders': 0, 'islenen_dakika': 0, 'hedef_dakika_toplam': 0},
    )
    for prog_id, hedef in hedef_toplam.items():
        stats[prog_id]['hedef_dakika_toplam'] = hedef

    attended = BirebirDersOturumu.objects.filter(
        program_id__in=program_ids,
        is_active=True,
        oturum_turu__in=(OturumTuru.OZEL, OturumTuru.TELAFI),
        durum__in=(OturumDurumu.ISLENDI, OturumDurumu.ONLINE),
    ).only('program_id', 'start_time', 'end_time')
    for o in attended:
        st = stats[o.program_id]
        st['islenen_ders'] += 1
        st['islenen_dakika'] += o.duration_minutes()
    return dict(stats)


def _ogrenci_sinif_map(
    student_ids: list[int],
    *,
    kurum_id: int,
    egitim_yili_id: Optional[int] = None,
) -> dict[int, Optional[str]]:
    """Öğrencilerin aktif kayıt sınıfı veya seviye/alan etiketini toplu çözer."""
    from apps.ogrenci.domain.models import OgrenciKayit

    if not student_ids:
        return {}
    qs = OgrenciKayit.objects.filter(
        kurum_id=kurum_id,
        ogrenci_id__in=student_ids,
        aktif_mi=True,
    ).select_related('sinif', 'sinif_seviyesi', 'alan')
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    else:
        qs = qs.order_by('-egitim_yili_id', '-id')

    out: dict[int, Optional[str]] = {}
    for k in qs:
        if k.ogrenci_id in out:
            continue
        if k.sinif_id and k.sinif:
            out[k.ogrenci_id] = k.sinif.ad
        else:
            parts = [
                k.sinif_seviyesi.ad if k.sinif_seviyesi_id and k.sinif_seviyesi else '',
                k.alan.ad if k.alan_id and k.alan else '',
            ]
            label = ' · '.join(p for p in parts if p)
            out[k.ogrenci_id] = label or None
    return out


_UNSET = object()


def serialize_program(
    p: BirebirOgrenciProgrami,
    guncel_slot_dersleri: Optional[dict[str, int]] = None,
    progress: Optional[dict[str, int]] = None,
    slot_count: Optional[int] = None,
    paket_dersleri: Optional[list[dict]] = None,
    slot_ozeti: Any = _UNSET,
    ogretmenler: Any = _UNSET,
    ogrenci_sinif_ad: Any = _UNSET,
) -> dict:
    from apps.ozel_ders.services.sync_service import resolve_paket_dersleri

    if (
        guncel_slot_dersleri is None
        or progress is None
        or slot_count is None
        or slot_ozeti is _UNSET
        or ogretmenler is _UNSET
    ):
        bundle = _collect_slot_bundle([p.id])
        if guncel_slot_dersleri is None:
            guncel_slot_dersleri = bundle['guncel_dersler'].get(p.id, {})
        if slot_count is None:
            slot_count = bundle['slot_counts'].get(p.id, 0)
        if slot_ozeti is _UNSET:
            slot_ozeti = bundle['slot_ozeti'].get(p.id, [])
        if ogretmenler is _UNSET:
            ogretmenler = bundle['ogretmenler'].get(p.id, [])
        if progress is None:
            progress = _program_progress_stats([p.id], bundle['hedef_toplam']).get(
                p.id, {'islenen_ders': 0, 'islenen_dakika': 0, 'hedef_dakika_toplam': 0},
            )
    if paket_dersleri is None:
        paket_dersleri = resolve_paket_dersleri(p)
    if ogrenci_sinif_ad is _UNSET:
        ogrenci_sinif_ad = _ogrenci_sinif_map(
            [p.ogrenci_id],
            kurum_id=p.kurum_id,
            egitim_yili_id=p.egitim_yili_id,
        ).get(p.ogrenci_id)

    ogrenci = p.ogrenci
    ad = ''
    if hasattr(ogrenci, 'tam_ad'):
        ad = ogrenci.tam_ad
    elif hasattr(ogrenci, 'ad'):
        ad = f'{getattr(ogrenci, "ad", "")} {getattr(ogrenci, "soyad", "")}'.strip()
    return {
        'id': p.id,
        'kurum': p.kurum_id,
        'sube': p.sube_id,
        'egitim_yili': p.egitim_yili_id,
        'term': p.term_id,
        'ogrenci': p.ogrenci_id,
        'ogrenci_ad': ad,
        'ogrenci_sinif_ad': ogrenci_sinif_ad,
        'ogrenci_egitim_paketi': p.ogrenci_egitim_paketi_id,
        'premium_paket': p.premium_paket_id,
        'premium_paket_ad': p.premium_paket.ad if p.premium_paket_id else None,
        'ozel_ders_paket': p.ozel_ders_paket_id,
        'ozel_ders_paket_ad': p.ozel_ders_paket.ad if p.ozel_ders_paket_id else None,
        'baslangic_tarihi': p.baslangic_tarihi.isoformat(),
        'bitis_tarihi': p.bitis_tarihi.isoformat() if p.bitis_tarihi else None,
        'zaman_baslangic': p.zaman_baslangic or '09:00',
        'zaman_sure_dk': p.zaman_sure_dk or 50,
        'zaman_ara_dk': p.zaman_ara_dk if p.zaman_ara_dk is not None else 10,
        'zaman_ders_adet': p.zaman_ders_adet or 8,
        'durum': p.durum,
        'durum_display': p.get_durum_display(),
        'notlar': p.notlar,
        'slot_count': slot_count,
        'guncel_slot_dersleri': guncel_slot_dersleri,
        'slot_ozeti': slot_ozeti,
        'ogretmenler': ogretmenler,
        'paket_dersleri': paket_dersleri,
        'islenen_ders': progress.get('islenen_ders', 0),
        'islenen_dakika': progress.get('islenen_dakika', 0),
        'hedef_dakika_toplam': progress.get('hedef_dakika_toplam', 0),
        'created_at': p.created_at.isoformat() if p.created_at else None,
        'updated_at': p.updated_at.isoformat() if p.updated_at else None,
    }


def list_programs(
    *,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: Optional[int] = None,
    ogrenci_id: Optional[int] = None,
    durum: Optional[str] = None,
) -> list[dict]:
    qs = BirebirOgrenciProgrami.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
    ).select_related('ogrenci', 'premium_paket', 'ozel_ders_paket')
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    if ogrenci_id:
        qs = qs.filter(ogrenci_id=ogrenci_id)
    if durum:
        qs = qs.filter(durum=durum)
    from apps.ozel_ders.services.sync_service import resolve_paket_dersleri_batch

    programs = list(qs)
    program_ids = [p.id for p in programs]
    student_ids = list({p.ogrenci_id for p in programs})
    bundle = _collect_slot_bundle(program_ids)
    progress_map = _program_progress_stats(program_ids, bundle['hedef_toplam'])
    paket_map = resolve_paket_dersleri_batch(programs)
    sinif_map = _ogrenci_sinif_map(
        student_ids,
        kurum_id=kurum_id,
        egitim_yili_id=egitim_yili_id,
    )
    empty_prog = {'islenen_ders': 0, 'islenen_dakika': 0, 'hedef_dakika_toplam': 0}
    return [
        serialize_program(
            p,
            bundle['guncel_dersler'].get(p.id, {}),
            progress_map.get(p.id, empty_prog),
            slot_count=bundle['slot_counts'].get(p.id, 0),
            paket_dersleri=paket_map.get(p.id, []),
            slot_ozeti=bundle['slot_ozeti'].get(p.id, []),
            ogretmenler=bundle['ogretmenler'].get(p.id, []),
            ogrenci_sinif_ad=sinif_map.get(p.ogrenci_id),
        )
        for p in programs
    ]


@transaction.atomic
def create_program(data: dict[str, Any], *, user=None) -> BirebirOgrenciProgrami:
    required = ['kurum_id', 'sube_id', 'egitim_yili_id', 'ogrenci_id', 'baslangic_tarihi']
    for key in required:
        if not data.get(key):
            raise OzelDersError(f'{key} zorunlu.', key)

    bitis = data.get('bitis_tarihi')
    if bitis and bitis < data['baslangic_tarihi']:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'bitis_tarihi')
    durum = data.get('durum') or ProgramDurumu.AKTIF
    if durum not in ProgramDurumu.values:
        raise OzelDersError('Geçersiz program durumu.', 'durum')

    egitim_yili_id = ensure_egitim_yili(data['egitim_yili_id'], kurum_id=data['kurum_id'])
    term_id = ensure_term(data.get('term_id'), kurum_id=data['kurum_id'], sube_id=data['sube_id'])
    ogrenci_id = ensure_ogrenci(data['ogrenci_id'], kurum_id=data['kurum_id'])
    ensure_paketler(
        kurum_id=data['kurum_id'],
        ogrenci_id=ogrenci_id,
        ogrenci_egitim_paketi_id=data.get('ogrenci_egitim_paketi_id'),
        premium_paket_id=data.get('premium_paket_id'),
        ozel_ders_paket_id=data.get('ozel_ders_paket_id'),
    )

    return BirebirOgrenciProgrami.objects.create(
        kurum_id=data['kurum_id'],
        sube_id=data['sube_id'],
        egitim_yili_id=egitim_yili_id,
        term_id=term_id,
        ogrenci_id=ogrenci_id,
        ogrenci_egitim_paketi_id=data.get('ogrenci_egitim_paketi_id'),
        premium_paket_id=data.get('premium_paket_id'),
        ozel_ders_paket_id=data.get('ozel_ders_paket_id'),
        baslangic_tarihi=data['baslangic_tarihi'],
        bitis_tarihi=bitis,
        zaman_baslangic=_normalize_zaman_baslangic(data.get('zaman_baslangic')),
        zaman_sure_dk=_clamp_int(data.get('zaman_sure_dk'), default=50, min_v=15, max_v=180),
        zaman_ara_dk=_clamp_int(data.get('zaman_ara_dk'), default=10, min_v=0, max_v=60),
        zaman_ders_adet=_clamp_int(data.get('zaman_ders_adet'), default=8, min_v=1, max_v=16),
        durum=durum,
        notlar=data.get('notlar') or '',
        created_by=user if user and getattr(user, 'is_authenticated', False) else None,
    )


@transaction.atomic
def update_program(program_id: int, data: dict[str, Any], *, kurum_id: int, sube_id: int) -> BirebirOgrenciProgrami:
    try:
        p = BirebirOgrenciProgrami.objects.get(
            pk=program_id, kurum_id=kurum_id, sube_id=sube_id,
        )
    except BirebirOgrenciProgrami.DoesNotExist:
        raise OzelDersError('Program bulunamadı.', 'not_found', 404)

    if data.get('durum') == ProgramDurumu.AKTIF:
        ensure_ogrenci(p.ogrenci_id, kurum_id=kurum_id)

    ensure_paketler(
        kurum_id=kurum_id,
        ogrenci_id=p.ogrenci_id,
        ogrenci_egitim_paketi_id=data.get('ogrenci_egitim_paketi_id'),
        premium_paket_id=data.get('premium_paket_id'),
        ozel_ders_paket_id=data.get('ozel_ders_paket_id'),
    )
    if 'durum' in data and data['durum'] not in ProgramDurumu.values:
        raise OzelDersError('Geçersiz program durumu.', 'durum')
    was_active = p.durum == ProgramDurumu.AKTIF

    if 'egitim_yili_id' in data and data.get('egitim_yili_id') is not None:
        ensure_egitim_yili(data['egitim_yili_id'], kurum_id=kurum_id)
    if 'term_id' in data:
        p.term_id = ensure_term(data.get('term_id'), kurum_id=kurum_id, sube_id=sube_id)
    if 'ogrenci_egitim_paketi_id' in data:
        p.ogrenci_egitim_paketi_id = data['ogrenci_egitim_paketi_id']
    if 'premium_paket_id' in data:
        p.premium_paket_id = data['premium_paket_id']
    if 'ozel_ders_paket_id' in data:
        p.ozel_ders_paket_id = data['ozel_ders_paket_id']
    if 'baslangic_tarihi' in data:
        p.baslangic_tarihi = data['baslangic_tarihi']
    if 'bitis_tarihi' in data:
        p.bitis_tarihi = data['bitis_tarihi']
    if 'zaman_baslangic' in data:
        p.zaman_baslangic = _normalize_zaman_baslangic(data.get('zaman_baslangic'), p.zaman_baslangic or '09:00')
    if 'zaman_sure_dk' in data:
        p.zaman_sure_dk = _clamp_int(data.get('zaman_sure_dk'), default=p.zaman_sure_dk or 50, min_v=15, max_v=180)
    if 'zaman_ara_dk' in data:
        p.zaman_ara_dk = _clamp_int(
            data.get('zaman_ara_dk'),
            default=p.zaman_ara_dk if p.zaman_ara_dk is not None else 10,
            min_v=0,
            max_v=60,
        )
    if 'zaman_ders_adet' in data:
        p.zaman_ders_adet = _clamp_int(
            data.get('zaman_ders_adet'),
            default=p.zaman_ders_adet or 8,
            min_v=1,
            max_v=16,
        )
    if 'durum' in data:
        p.durum = data['durum']
    if 'notlar' in data:
        p.notlar = data['notlar'] or ''

    if p.bitis_tarihi and p.baslangic_tarihi and p.bitis_tarihi < p.baslangic_tarihi:
        raise OzelDersError('Bitiş tarihi başlangıçtan önce olamaz.', 'bitis_tarihi')

    date_changed = 'baslangic_tarihi' in data or 'bitis_tarihi' in data
    p.save()
    if was_active and p.durum != ProgramDurumu.AKTIF:
        close_future_program_sessions(p)
    elif date_changed and p.durum == ProgramDurumu.AKTIF:
        from apps.ozel_ders.services.materialize_service import sync_future_sessions_for_slot
        for slot in p.slots.filter(aktif=True):
            sync_future_sessions_for_slot(slot)
    return p


def close_future_program_sessions(p: BirebirOgrenciProgrami) -> int:
    """Aktif olmayan programın bugünden sonraki planlı derslerini kapatır.

    Yoklaması girilmiş veya hakedişi kilitli dersler korunur.
    """
    from django.db.models import Q
    from django.utils import timezone

    from apps.ozel_ders.domain.models import BirebirDersOturumu, HakedisDurumu, OturumDurumu

    qs = BirebirDersOturumu.objects.filter(
        program=p,
        is_active=True,
        durum=OturumDurumu.PLANLANDI,
        session_date__gt=timezone.localdate(),
    ).filter(
        Q(hakedis__isnull=True)
        | ~Q(hakedis__durum__in=(HakedisDurumu.ONAYLANDI, HakedisDurumu.BORDOYA_ISLENDI))
    )
    return qs.update(is_active=False, updated_at=timezone.now())


def get_program(program_id: int, *, kurum_id: int, sube_id: int) -> BirebirOgrenciProgrami:
    try:
        return BirebirOgrenciProgrami.objects.select_related(
            'ogrenci', 'premium_paket', 'ozel_ders_paket',
        ).get(pk=program_id, kurum_id=kurum_id, sube_id=sube_id)
    except BirebirOgrenciProgrami.DoesNotExist:
        raise OzelDersError('Program bulunamadı.', 'not_found', 404)
