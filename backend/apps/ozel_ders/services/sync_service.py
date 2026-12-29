"""
Özel ders / premium paket → BirebirOgrenciProgrami senkronu.

Slot veya öğretmen oluşturmaz; yalnızca program kaydı + paket ders listesi.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any, Optional

from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone

from apps.ozel_ders.domain.models import (
    BirebirOgrenciProgrami,
    PremiumPaketDersKota,
    ProgramDurumu,
)
from apps.ozel_ders.services.errors import OzelDersError

SYNCABLE_PAKET_TURLERI = frozenset({'ozel_ders', 'premium'})

# Kayıt / sözleşme tarafında görülebilen alternatif kodlar
_PAKET_TURU_NORMALIZE = {
    'ozel_ders': 'ozel_ders',
    'ozel_dersler': 'ozel_ders',
    'premium': 'premium',
    'premium_paketler': 'premium',
}


_LOCK_NS_OGRENCI = 7101
_LOCK_NS_SUBE_SYNC = 7102


def _advisory_xact_lock(namespace: int, key: int) -> None:
    """Transaction sonuna kadar süren PostgreSQL kilidi — eşzamanlı senkron mükerrer program açmasın."""
    if connection.vendor != 'postgresql' or not key:
        return
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(%s, %s)', [namespace, int(key)])


def normalize_paket_turu(paket_turu: Optional[str]) -> Optional[str]:
    if not paket_turu:
        return None
    return _PAKET_TURU_NORMALIZE.get(str(paket_turu).strip().lower())


def _serialize_ders_row(d) -> dict[str, Any]:
    return {
        'id': d.id,
        'ad': d.ad,
        'kisa_ad': (getattr(d, 'kisa_ad', None) or '').strip(),
    }


def _infer_dersler_from_paket(
    paket,
    *,
    kurum_id: int,
    sube_id: Optional[int],
    cached_dersler: Optional[list] = None,
) -> list[dict[str, Any]]:
    """M2M boş paketlerde ad/kod ile katalog dersini eşle (Matematik Özel Ders → Matematik)."""
    from apps.egitim_tanimlari.models import Ders

    raw_ad = (getattr(paket, 'ad', None) or '').strip()
    raw_kod = (getattr(paket, 'kod', None) or '').strip()
    if not raw_ad and not raw_kod:
        return []

    if cached_dersler is not None:
        raw_ad_l = raw_ad.lower()
        raw_kod_l = raw_kod.lower()
        exact = [
            d for d in cached_dersler
            if (raw_ad and ((d.ad or '').lower() == raw_ad_l or (d.kisa_ad or '').lower() == raw_ad_l))
            or (raw_kod and (d.kod or '').lower() == raw_kod_l)
        ][:20]
        if exact:
            return [_serialize_ders_row(d) for d in exact]
        token = re.split(r'[\s\-_/]+', raw_ad, maxsplit=1)[0] if raw_ad else ''
        if len(token) >= 3:
            tok_l = token.lower()
            named = [
                d for d in cached_dersler
                if (d.ad or '').lower() == tok_l or (d.kisa_ad or '').lower() == tok_l
            ][:5]
            if len(named) == 1:
                return [_serialize_ders_row(named[0])]
        return []

    qs = Ders.objects.filter(aktif_mi=True, kurum_id=kurum_id)
    scoped = qs.filter(sube_id=sube_id) if sube_id else qs
    if sube_id and not scoped.exists():
        scoped = qs

    filters = Q()
    if raw_ad:
        filters |= Q(ad__iexact=raw_ad) | Q(kisa_ad__iexact=raw_ad)
    if raw_kod:
        filters |= Q(kod__iexact=raw_kod)
    exact = list(scoped.filter(filters).order_by('ad')[:20]) if filters else []
    if exact:
        return [_serialize_ders_row(d) for d in exact]

    token = re.split(r'[\s\-_/]+', raw_ad, maxsplit=1)[0] if raw_ad else ''
    if len(token) >= 3:
        named = list(
            scoped.filter(Q(ad__iexact=token) | Q(kisa_ad__iexact=token)).order_by('ad')[:5]
        )
        if len(named) == 1:
            return [_serialize_ders_row(named[0])]
    return []


def resolve_paket_dersleri_batch(
    programs: list[BirebirOgrenciProgrami],
) -> dict[int, list[dict[str, Any]]]:
    """Program listesi için paket derslerini toplu (N+1 olmadan) çözer."""
    from apps.egitim_paketleri.models import OzelDers
    from apps.egitim_tanimlari.models import Ders

    if not programs:
        return {}

    ozel_ids = {p.ozel_ders_paket_id for p in programs if p.ozel_ders_paket_id}
    prem_ids = {p.premium_paket_id for p in programs if p.premium_paket_id}

    ozel_map: dict[int, OzelDers] = {}
    if ozel_ids:
        ozel_map = {
            pak.id: pak
            for pak in OzelDers.objects.filter(pk__in=ozel_ids).prefetch_related('dersler')
        }

    prem_map: dict[int, list[dict[str, Any]]] = {}
    if prem_ids:
        for k in (
            PremiumPaketDersKota.objects.filter(premium_paket_id__in=prem_ids)
            .select_related('ders')
            .order_by('ders__ad')
        ):
            if not k.ders_id:
                continue
            prem_map.setdefault(k.premium_paket_id, []).append({
                'id': k.ders_id,
                'ad': k.ders.ad,
                'kisa_ad': (getattr(k.ders, 'kisa_ad', None) or '').strip(),
                'haftalik_adet': k.haftalik_adet,
                'varsayilan_sure_dk': k.varsayilan_sure_dk,
            })

    need_infer_kurums = {
        (p.kurum_id, p.sube_id)
        for p in programs
        if p.ozel_ders_paket_id
        and p.ozel_ders_paket_id in ozel_map
        and not any(d.aktif_mi for d in ozel_map[p.ozel_ders_paket_id].dersler.all())
    }
    ders_cache: dict[tuple[int, Optional[int]], list] = {}
    if need_infer_kurums:
        kurum_ids = {k for k, _ in need_infer_kurums}
        all_active_ders = list(
            Ders.objects.filter(aktif_mi=True, kurum_id__in=kurum_ids).order_by('ad')
        )
        for kid, sid in need_infer_kurums:
            scoped = [d for d in all_active_ders if d.kurum_id == kid and (not sid or d.sube_id == sid)]
            if sid and not scoped:
                scoped = [d for d in all_active_ders if d.kurum_id == kid]
            ders_cache[(kid, sid)] = scoped

    result: dict[int, list[dict[str, Any]]] = {}
    for p in programs:
        if p.ozel_ders_paket_id:
            paket = ozel_map.get(p.ozel_ders_paket_id)
            if not paket:
                result[p.id] = []
                continue
            active_dersler = sorted(
                (d for d in paket.dersler.all() if d.aktif_mi),
                key=lambda d: (d.ad or '').lower(),
            )
            if active_dersler:
                result[p.id] = [_serialize_ders_row(d) for d in active_dersler]
            else:
                result[p.id] = _infer_dersler_from_paket(
                    paket,
                    kurum_id=p.kurum_id,
                    sube_id=p.sube_id,
                    cached_dersler=ders_cache.get((p.kurum_id, p.sube_id), []),
                )
        elif p.premium_paket_id:
            result[p.id] = prem_map.get(p.premium_paket_id, [])
        else:
            result[p.id] = []
    return result


def resolve_paket_dersleri(program: BirebirOgrenciProgrami) -> list[dict[str, Any]]:
    """Paketten gelen ders listesi (öğretmen/saat yok)."""
    if program.ozel_ders_paket_id:
        from apps.egitim_paketleri.models import OzelDers

        try:
            paket = OzelDers.objects.prefetch_related('dersler').get(pk=program.ozel_ders_paket_id)
        except OzelDers.DoesNotExist:
            return []
        rows = [
            _serialize_ders_row(d)
            for d in paket.dersler.filter(aktif_mi=True).order_by('ad')
        ]
        if rows:
            return rows
        return _infer_dersler_from_paket(
            paket, kurum_id=program.kurum_id, sube_id=program.sube_id,
        )

    if program.premium_paket_id:
        kotalar = (
            PremiumPaketDersKota.objects.filter(premium_paket_id=program.premium_paket_id)
            .select_related('ders')
            .order_by('ders__ad')
        )
        return [
            {
                'id': k.ders_id,
                'ad': k.ders.ad,
                'kisa_ad': (getattr(k.ders, 'kisa_ad', None) or '').strip(),
                'haftalik_adet': k.haftalik_adet,
                'varsayilan_sure_dk': k.varsayilan_sure_dk,
            }
            for k in kotalar
            if k.ders_id
        ]

    return []


def _ensure_program_for_package_unlocked(
    *,
    ogrenci_id: int,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: int,
    paket_turu: str,
    paket_id: int,
    ogrenci_egitim_paketi_id: Optional[int] = None,
    baslangic: Optional[date] = None,
    user=None,
) -> tuple[Optional[BirebirOgrenciProgrami], str]:
    tur = normalize_paket_turu(paket_turu)
    if tur not in SYNCABLE_PAKET_TURLERI or not paket_id:
        return None, 'noop'

    if not all([ogrenci_id, kurum_id, sube_id, egitim_yili_id]):
        raise OzelDersError('Senkron için öğrenci/kurum/şube/yıl zorunlu.', 'sync_context')
    from apps.ogrenci.domain.models import Ogrenci
    from apps.egitim_paketleri.models import OzelDers, PremiumPaket
    student = Ogrenci.objects.select_for_update().filter(pk=ogrenci_id, kurum_id=kurum_id).first()
    if student is None or not student.aktif_mi:
        return None, 'noop'
    catalog = OzelDers if tur == 'ozel_ders' else PremiumPaket
    if not catalog.objects.select_for_update().filter(pk=paket_id, kurum_id=kurum_id, sube_id=sube_id).exists():
        raise OzelDersError('Paket bu kurum ve şubeye ait değil veya silinmiş.', 'paket_id')
    _advisory_xact_lock(_LOCK_NS_OGRENCI, ogrenci_id)

    qs = BirebirOgrenciProgrami.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili_id=egitim_yili_id,
        ogrenci_id=ogrenci_id,
        durum=ProgramDurumu.AKTIF,
    )
    if tur == 'ozel_ders':
        qs = qs.filter(ozel_ders_paket_id=paket_id)
    else:
        qs = qs.filter(premium_paket_id=paket_id)

    program = qs.first()
    start = baslangic or timezone.localdate()

    if program is None:
        pasif_qs = BirebirOgrenciProgrami.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            ogrenci_id=ogrenci_id,
            durum=ProgramDurumu.PASIF,
        )
        if tur == 'ozel_ders':
            pasif_qs = pasif_qs.filter(ozel_ders_paket_id=paket_id)
        else:
            pasif_qs = pasif_qs.filter(premium_paket_id=paket_id)
        program = pasif_qs.order_by('-id').first()
        if program is not None:
            program.durum = ProgramDurumu.AKTIF
            program.bitis_tarihi = None
            if ogrenci_egitim_paketi_id:
                program.ogrenci_egitim_paketi_id = ogrenci_egitim_paketi_id
            if tur == 'ozel_ders':
                program.ozel_ders_paket_id = paket_id
                program.premium_paket_id = None
            else:
                program.premium_paket_id = paket_id
                program.ozel_ders_paket_id = None
            program.save()
            return program, 'updated'

    if program is None:
        program = BirebirOgrenciProgrami.objects.create(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            ogrenci_id=ogrenci_id,
            ogrenci_egitim_paketi_id=ogrenci_egitim_paketi_id,
            premium_paket_id=paket_id if tur == 'premium' else None,
            ozel_ders_paket_id=paket_id if tur == 'ozel_ders' else None,
            baslangic_tarihi=start,
            durum=ProgramDurumu.AKTIF,
            notlar='',
            created_by=user if user and getattr(user, 'is_authenticated', False) else None,
        )
        return program, 'created'

    changed = False
    if ogrenci_egitim_paketi_id and program.ogrenci_egitim_paketi_id != ogrenci_egitim_paketi_id:
        program.ogrenci_egitim_paketi_id = ogrenci_egitim_paketi_id
        changed = True
    if tur == 'ozel_ders' and program.ozel_ders_paket_id != paket_id:
        program.ozel_ders_paket_id = paket_id
        program.premium_paket_id = None
        changed = True
    if tur == 'premium' and program.premium_paket_id != paket_id:
        program.premium_paket_id = paket_id
        program.ozel_ders_paket_id = None
        changed = True
    if changed:
        program.save()
        return program, 'updated'
    return program, 'skipped'


@transaction.atomic
def ensure_program_for_package(
    *,
    ogrenci_id: int,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: int,
    paket_turu: str,
    paket_id: int,
    ogrenci_egitim_paketi_id: Optional[int] = None,
    baslangic: Optional[date] = None,
    user=None,
) -> tuple[Optional[BirebirOgrenciProgrami], str]:
    """
    Aktif birebir program yoksa oluşturur; varsa paket FK'lerini günceller.

    Returns: (program|None, action) where action in created|updated|skipped|noop
    """
    return _ensure_program_for_package_unlocked(
        ogrenci_id=ogrenci_id,
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili_id=egitim_yili_id,
        paket_turu=paket_turu,
        paket_id=paket_id,
        ogrenci_egitim_paketi_id=ogrenci_egitim_paketi_id,
        baslangic=baslangic,
        user=user,
    )


def ensure_program_from_enrollment(
    *,
    ogrenci,
    egitim_yili_id: int,
    paket_turu: str,
    paket_id: int,
    ogrenci_egitim_paketi_id: Optional[int] = None,
    baslangic: Optional[date] = None,
    kurum_id: Optional[int] = None,
    sube_id: Optional[int] = None,
    user=None,
) -> tuple[Optional[BirebirOgrenciProgrami], str]:
    """Kayıt finalize sonrası çağrı — kayıt şubesi varsa onu, yoksa öğrenci şubesini kullanır."""
    return ensure_program_for_package(
        ogrenci_id=ogrenci.id if hasattr(ogrenci, 'id') else int(ogrenci),
        kurum_id=kurum_id or getattr(ogrenci, 'kurum_id', None),
        sube_id=sube_id or getattr(ogrenci, 'sube_id', None),
        egitim_yili_id=egitim_yili_id,
        paket_turu=paket_turu,
        paket_id=paket_id,
        ogrenci_egitim_paketi_id=ogrenci_egitim_paketi_id,
        baslangic=baslangic,
        user=user,
    )


def _ensure_ogrenci_egitim_paketi(
    *,
    ogrenci_id: int,
    paket_turu: str,
    paket_id: int,
    paket_adi: str = '',
    baslangic: Optional[date] = None,
) -> Optional[int]:
    from apps.ogrenci.domain.models import OgrenciEgitimPaketi

    tur = normalize_paket_turu(paket_turu)
    if tur not in SYNCABLE_PAKET_TURLERI or not paket_id:
        return None
    ep = (
        OgrenciEgitimPaketi.objects.filter(
            ogrenci_id=ogrenci_id,
            paket_turu=tur,
            paket_id=paket_id,
        )
        .order_by('-id')
        .first()
    )
    if ep:
        changed = False
        if not ep.aktif_mi:
            ep.aktif_mi = True
            changed = True
        if paket_adi and not ep.paket_adi:
            ep.paket_adi = paket_adi
            changed = True
        if changed:
            ep.save(update_fields=['aktif_mi', 'paket_adi', 'updated_at'])
        return ep.id
    ep = OgrenciEgitimPaketi.objects.create(
        ogrenci_id=ogrenci_id,
        paket_turu=tur,
        paket_id=paket_id,
        paket_adi=paket_adi or '',
        aktif_mi=True,
        baslangic_tarihi=baslangic,
    )
    return ep.id


def _catalog_sync_kind(kalem, *, kurum_id=None, sube_id=None) -> Optional[str]:
    """Eski `paket` kalemini katalog adı + id ile çöz.

    Canlıda aynı id birden fazla katalogda durur (Özel Ders 2 = AYT Matematik,
    Grup 2 = Mezun Eşit Ağırlık). Sadece id'ye bakmak grup satırını özel ders
    sanır veya tam tersi atlar; ad eşleşmesi şart.
    """
    from apps.egitim_paketleri.models import OzelDers, PremiumPaket

    kid = getattr(kalem, 'kalem_id', None)
    ad = (getattr(kalem, 'kalem_adi', None) or '').strip()
    if not ad:
        return None
    ozel_qs = OzelDers.objects.filter(ad__iexact=ad)
    prem_qs = PremiumPaket.objects.filter(ad__iexact=ad)
    if kurum_id is not None:
        ozel_qs = ozel_qs.filter(kurum_id=kurum_id)
        prem_qs = prem_qs.filter(kurum_id=kurum_id)
    if sube_id is not None:
        ozel_qs = ozel_qs.filter(sube_id=sube_id)
        prem_qs = prem_qs.filter(sube_id=sube_id)
    if kid:
        if ozel_qs.filter(pk=kid).exists():
            return 'ozel_ders'
        if prem_qs.filter(pk=kid).exists():
            return 'premium'
        return None
    if ozel_qs.exists():
        return 'ozel_ders'
    if prem_qs.exists():
        return 'premium'
    return None


def _kalem_sync_kind(kalem, sozlesme=None) -> Optional[str]:
    tur = getattr(kalem, 'kalem_turu', None)
    normalized = normalize_paket_turu(tur)
    if normalized in SYNCABLE_PAKET_TURLERI:
        return normalized
    if tur == 'paket' and sozlesme:
        root = normalize_paket_turu(getattr(sozlesme, 'paket_turu', None))
        if root in SYNCABLE_PAKET_TURLERI and getattr(sozlesme, 'paket_id', None) == getattr(kalem, 'kalem_id', None):
            return root
        return _catalog_sync_kind(
        kalem,
        kurum_id=getattr(sozlesme, 'kurum_id', None) if sozlesme else None,
        sube_id=getattr(sozlesme, 'sube_id', None) if sozlesme else None,
    )
    if not normalized:
        return _catalog_sync_kind(
        kalem,
        kurum_id=getattr(sozlesme, 'kurum_id', None) if sozlesme else None,
        sube_id=getattr(sozlesme, 'sube_id', None) if sozlesme else None,
    )
    return None


def iter_sozlesme_syncable_packages(sozlesme) -> list[tuple[str, int, str]]:
    """Sözleşme kökü + kalemlerden özel ders / premium paketleri topla."""
    seen: set[tuple[str, int]] = set()
    items: list[tuple[str, int, str]] = []

    def _add(tur: Optional[str], paket_id, ad: str = ''):
        kind = normalize_paket_turu(tur)
        if kind not in SYNCABLE_PAKET_TURLERI or not paket_id:
            return
        key = (kind, int(paket_id))
        if key in seen:
            return
        seen.add(key)
        items.append((kind, int(paket_id), ad or ''))

    _add(getattr(sozlesme, 'paket_turu', None), getattr(sozlesme, 'paket_id', None), getattr(sozlesme, 'paket_adi', '') or '')
    kalemler = getattr(sozlesme, 'kalemler', None)
    if kalemler is not None:
        for kalem in kalemler.all():
            _add(_kalem_sync_kind(kalem, sozlesme), kalem.kalem_id, kalem.kalem_adi or '')
    return items


@transaction.atomic
def ensure_program_from_sozlesme_kalem(sozlesme, kalem, *, user=None) -> tuple[Optional[BirebirOgrenciProgrami], str]:
    from apps.odeme_takip.application.services.sozlesme_erisim_sync import GRANTING_DURUMLAR
    if sozlesme.durum not in GRANTING_DURUMLAR or not sozlesme.ogrenci.aktif_mi:
        return None, 'noop'
    tur = _kalem_sync_kind(kalem, sozlesme)
    if tur not in SYNCABLE_PAKET_TURLERI or not getattr(kalem, 'kalem_id', None):
        return None, 'noop'
    ep_id = _ensure_ogrenci_egitim_paketi(
        ogrenci_id=sozlesme.ogrenci_id,
        paket_turu=tur,
        paket_id=kalem.kalem_id,
        paket_adi=getattr(kalem, 'kalem_adi', '') or '',
        baslangic=getattr(sozlesme, 'baslangic_tarihi', None) or timezone.localdate(),
    )
    return ensure_program_for_package(
        ogrenci_id=sozlesme.ogrenci_id,
        kurum_id=sozlesme.kurum_id,
        sube_id=sozlesme.sube_id,
        egitim_yili_id=sozlesme.egitim_yili_id,
        paket_turu=tur,
        paket_id=kalem.kalem_id,
        ogrenci_egitim_paketi_id=ep_id,
        baslangic=getattr(sozlesme, 'baslangic_tarihi', None) or timezone.localdate(),
        user=user,
    )


def deactivate_program_for_sozlesme_kalem(sozlesme, kalem, *, user=None) -> str:
    """Kaldırılacak satırı hariç tut; diğer sözleşmelerin hakkını koru."""
    closed = reconcile_contract_programs(sozlesme, excluded_kalem_id=kalem.pk, user=user)
    return 'deactivated' if closed else 'skipped'


@transaction.atomic
def deactivate_programs(programs, *, dry_run=False) -> int:
    """Geçmiş ders/yoklama ve kilitli hakedişlere dokunmadan programı kapat."""
    from apps.ozel_ders.services.program_service import close_future_program_sessions
    count = 0
    for program in programs.select_for_update().filter(durum=ProgramDurumu.AKTIF):
        count += 1
        if dry_run:
            continue
        program.durum = ProgramDurumu.PASIF
        today = timezone.localdate()
        program.bitis_tarihi = max(today, program.baslangic_tarihi) if program.baslangic_tarihi else today
        program.save(update_fields=['durum', 'bitis_tarihi', 'updated_at'])
        close_future_program_sessions(program)
    return count


@transaction.atomic
def reconcile_contract_programs(sozlesme, *, excluded_kalem_id=None, user=None, dry_run=False) -> int:
    """Program hakkını aynı öğrenci/kurum/şube/yıldaki TÜM sözleşmelerden türet."""
    from apps.odeme_takip.domain.models import Sozlesme
    from apps.odeme_takip.application.services.sozlesme_erisim_sync import GRANTING_DURUMLAR
    from apps.ogrenci.domain.models import Ogrenci

    student = Ogrenci.objects.select_for_update().filter(pk=sozlesme.ogrenci_id).first()
    _advisory_xact_lock(_LOCK_NS_OGRENCI, sozlesme.ogrenci_id)
    desired = set()
    student_active = bool(student and student.aktif_mi)
    contracts = Sozlesme.objects.filter(
        ogrenci_id=sozlesme.ogrenci_id, kurum_id=sozlesme.kurum_id,
        sube_id=sozlesme.sube_id, egitim_yili_id=sozlesme.egitim_yili_id,
        durum__in=GRANTING_DURUMLAR,
    ).prefetch_related('kalemler')
    if student_active:
        for contract in contracts:
            # İstisna yalnızca henüz silinmemiş kaleme uygulanır.
            if excluded_kalem_id:
                root = normalize_paket_turu(contract.paket_turu)
                items = [(root, contract.paket_id, contract.paket_adi)] if root and contract.paket_id else []
                items += [(_kalem_sync_kind(k, contract), k.kalem_id, k.kalem_adi)
                          for k in contract.kalemler.all() if k.pk != excluded_kalem_id]
            else:
                items = iter_sozlesme_syncable_packages(contract)
            for tur, pid, name in items:
                if tur not in SYNCABLE_PAKET_TURLERI or not pid:
                    continue
                from apps.egitim_paketleri.models import OzelDers, PremiumPaket
                catalog = OzelDers if tur == 'ozel_ders' else PremiumPaket
                if not catalog.objects.filter(pk=pid, kurum_id=contract.kurum_id, sube_id=contract.sube_id).exists():
                    continue
                desired.add((tur, pid))
                if not dry_run:
                    ep_id = _ensure_ogrenci_egitim_paketi(
                        ogrenci_id=contract.ogrenci_id, paket_turu=tur, paket_id=pid,
                        paket_adi=name, baslangic=contract.baslangic_tarihi,
                    )
                    ensure_program_for_package(
                        ogrenci_id=contract.ogrenci_id, kurum_id=contract.kurum_id,
                        sube_id=contract.sube_id, egitim_yili_id=contract.egitim_yili_id,
                        paket_turu=tur, paket_id=pid, ogrenci_egitim_paketi_id=ep_id,
                        baslangic=contract.baslangic_tarihi, user=user,
                    )
    programs = BirebirOgrenciProgrami.objects.filter(
        ogrenci_id=sozlesme.ogrenci_id, kurum_id=sozlesme.kurum_id,
        sube_id=sozlesme.sube_id, egitim_yili_id=sozlesme.egitim_yili_id,
    )
    keep = Q(pk__in=[])
    for tur, pid in desired:
        keep |= Q(**{('ozel_ders_paket_id' if tur == 'ozel_ders' else 'premium_paket_id'): pid})
    return deactivate_programs(programs.exclude(keep), dry_run=dry_run)


@transaction.atomic
def ensure_program_from_sozlesme(sozlesme, *, user=None) -> tuple[Optional[BirebirOgrenciProgrami], str]:
    from apps.odeme_takip.application.services.sozlesme_erisim_sync import GRANTING_DURUMLAR
    if sozlesme.durum not in GRANTING_DURUMLAR or not sozlesme.ogrenci.aktif_mi:
        return None, 'noop'
    last_program = None
    last_action = 'noop'
    for tur, paket_id, paket_adi in iter_sozlesme_syncable_packages(sozlesme):
        ep_id = _ensure_ogrenci_egitim_paketi(
            ogrenci_id=sozlesme.ogrenci_id,
            paket_turu=tur,
            paket_id=paket_id,
            paket_adi=paket_adi,
            baslangic=getattr(sozlesme, 'baslangic_tarihi', None) or timezone.localdate(),
        )
        last_program, last_action = ensure_program_for_package(
            ogrenci_id=sozlesme.ogrenci_id,
            kurum_id=sozlesme.kurum_id,
            sube_id=sozlesme.sube_id,
            egitim_yili_id=sozlesme.egitim_yili_id,
            paket_turu=tur,
            paket_id=paket_id,
            ogrenci_egitim_paketi_id=ep_id,
            baslangic=getattr(sozlesme, 'baslangic_tarihi', None) or timezone.localdate(),
            user=user,
        )
    return last_program, last_action


@transaction.atomic
def sync_sube_programs(
    *,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: int,
    user=None,
) -> dict[str, int]:
    """Aktif özel ders / premium OgrenciEgitimPaketi kayıtlarından program üret."""
    from apps.ogrenci.domain.models import OgrenciEgitimPaketi

    if not egitim_yili_id:
        raise OzelDersError('egitim_yili_id zorunlu.', 'egitim_yili_id')
    _advisory_xact_lock(_LOCK_NS_SUBE_SYNC, sube_id)

    from apps.ogrenci.domain.models import OgrenciKayit

    kayit_ogrenci_ids = OgrenciKayit.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili_id=egitim_yili_id,
        aktif_mi=True,
        ogrenci__aktif_mi=True,
    ).values_list('ogrenci_id', flat=True)

    packages = (
        OgrenciEgitimPaketi.objects.filter(
            aktif_mi=True,
            paket_turu__in=list(SYNCABLE_PAKET_TURLERI),
        )
        .filter(ogrenci_id__in=kayit_ogrenci_ids, ogrenci__aktif_mi=True)
        .select_related('ogrenci')
        .order_by('id')
        .distinct()
    )

    from apps.egitim_paketleri.models import OzelDers, PremiumPaket
    valid_ozel_ids = set(
        OzelDers.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, egitim_yili_id=egitim_yili_id,
        ).values_list('id', flat=True)
    )
    valid_prem_ids = set(
        PremiumPaket.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, egitim_yili_id=egitim_yili_id,
        ).values_list('id', flat=True)
    )

    summary = {'created': 0, 'updated': 0, 'skipped': 0, 'noop': 0}
    for ep in packages:
        if ep.paket_turu == 'ozel_ders':
            if ep.paket_id not in valid_ozel_ids:
                continue
        elif ep.paket_id not in valid_prem_ids:
            continue
        _, action = _ensure_program_for_package_unlocked(
            ogrenci_id=ep.ogrenci_id,
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            paket_turu=ep.paket_turu,
            paket_id=ep.paket_id,
            ogrenci_egitim_paketi_id=ep.id,
            baslangic=ep.baslangic_tarihi or timezone.localdate(),
            user=user,
        )
        summary[action] = summary.get(action, 0) + 1

    from apps.odeme_takip.application.services.sozlesme_erisim_sync import GRANTING_DURUMLAR
    from apps.odeme_takip.domain.models import Sozlesme

    sozlesmeler = (
        Sozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            durum__in=list(GRANTING_DURUMLAR),
            ogrenci__aktif_mi=True,
        )
        .prefetch_related('kalemler')
        .order_by('id')
    )
    for sozlesme in sozlesmeler:
        _, action = ensure_program_from_sozlesme(sozlesme, user=user)
        summary[action] = summary.get(action, 0) + 1
    return summary
