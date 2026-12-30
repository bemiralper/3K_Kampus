from __future__ import annotations

from datetime import date, datetime, time
from typing import Any, Optional

from django.db import transaction
from django.db.models import Prefetch
from django.utils import timezone

from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirOgrenciProgrami,
    HakedisDurumu,
    OturumDurumu,
    OturumTuru,
    ProgramDurumu,
    SebepKodu,
    TelafiDurumu,
)
from apps.ozel_ders.services.conflict_service import check_all_for_occurrence
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.hakedis_service import sync_hakedis_for_oturum
from apps.ozel_ders.services.scope_guard import (
    ensure_ders,
    ensure_egitim_yili,
    ensure_oda,
    ensure_ogrenci,
    ensure_ogretmen,
    ensure_oturum,
    ensure_program,
)


PAYABLE_STATUSES = {OturumDurumu.ISLENDI, OturumDurumu.ONLINE}
ATTENDANCE_STATUSES = PAYABLE_STATUSES | {
    OturumDurumu.OGRETMEN_GELMEDI,
    OturumDurumu.OGRENCI_GELMEDI,
}
REASON_REQUIRED = {
    OturumDurumu.OGRETMEN_GELMEDI,
    OturumDurumu.OGRENCI_GELMEDI,
    OturumDurumu.IPTAL,
}
TELAFI_CHOICE_STATUSES = {
    OturumDurumu.OGRENCI_GELMEDI,
    OturumDurumu.IPTAL,
}
USER_TELAFI_CHOICES = {TelafiDurumu.GEREKMIYOR, TelafiDurumu.BEKLENIYOR}

ALLOWED_TRANSITIONS = {
    OturumDurumu.PLANLANDI: {
        OturumDurumu.ISLENDI,
        OturumDurumu.ONLINE,
        OturumDurumu.OGRETMEN_GELMEDI,
        OturumDurumu.OGRENCI_GELMEDI,
        OturumDurumu.IPTAL,
    },
    OturumDurumu.ONLINE: {
        OturumDurumu.ISLENDI,
        OturumDurumu.IPTAL,
        OturumDurumu.PLANLANDI,
    },
    OturumDurumu.ISLENDI: {
        OturumDurumu.PLANLANDI,
        OturumDurumu.IPTAL,
    },
    OturumDurumu.OGRENCI_GELMEDI: {
        OturumDurumu.PLANLANDI,
        OturumDurumu.IPTAL,
        OturumDurumu.OGRENCI_GELMEDI,  # sebep/telafi güncelleme
    },
    OturumDurumu.OGRETMEN_GELMEDI: {
        OturumDurumu.PLANLANDI,
        OturumDurumu.IPTAL,
        OturumDurumu.OGRETMEN_GELMEDI,
    },
    OturumDurumu.IPTAL: {
        OturumDurumu.PLANLANDI,
        OturumDurumu.IPTAL,
    },
}


def _oturum_ozet(o: BirebirDersOturumu | None) -> dict | None:
    if o is None:
        return None
    return {
        'id': o.id,
        'session_date': o.session_date.isoformat(),
        'start_time': o.start_time.strftime('%H:%M'),
        'end_time': o.end_time.strftime('%H:%M'),
        'ders_ad': getattr(o.ders, 'ad', None) or str(o.ders_id),
        'ogretmen_ad': getattr(o.ogretmen, 'tam_ad', str(o.ogretmen_id)),
        'durum': o.durum,
        'durum_display': o.get_durum_display(),
        'telafi_durumu': o.telafi_durumu,
        'telafi_durumu_display': o.get_telafi_durumu_display(),
        'oturum_turu': o.oturum_turu,
    }


def serialize_oturum(o: BirebirDersOturumu, *, include_bildirimler: bool = True) -> dict:
    ogrenci_ad = getattr(o.ogrenci, 'tam_ad', None)
    if not ogrenci_ad:
        ogrenci_ad = f'{getattr(o.ogrenci, "ad", "")} {getattr(o.ogrenci, "soyad", "")}'.strip()

    kaynak = None
    if o.replaces_oturum_id:
        kaynak_obj = getattr(o, 'replaces_oturum', None)
        if kaynak_obj is None:
            try:
                kaynak_obj = BirebirDersOturumu.objects.select_related(
                    'ders', 'ogretmen',
                ).get(pk=o.replaces_oturum_id)
            except BirebirDersOturumu.DoesNotExist:
                kaynak_obj = None
        kaynak = _oturum_ozet(kaynak_obj)

    telafi_child = None
    children = getattr(o, '_prefetched_objects_cache', {}).get('telafi_oturumlari')
    if children is not None:
        active = [c for c in children if c.is_active]
        if active:
            telafi_child = _oturum_ozet(sorted(active, key=lambda x: x.id)[-1])
    else:
        child = (
            o.telafi_oturumlari.filter(is_active=True)
            .select_related('ders', 'ogretmen')
            .order_by('-id')
            .first()
        )
        telafi_child = _oturum_ozet(child)

    sebep_display = ''
    if o.sebep_kodu:
        sebep_display = dict(SebepKodu.choices).get(o.sebep_kodu, o.sebep_kodu)
        if o.sebep_aciklama:
            sebep_display = f'{sebep_display} — {o.sebep_aciklama}' if o.sebep_kodu != SebepKodu.DIGER else o.sebep_aciklama
    elif o.sebep_aciklama:
        sebep_display = o.sebep_aciklama

    data = {
        'id': o.id,
        'program': o.program_id,
        'source_slot': o.source_slot_id,
        'kurum': o.kurum_id,
        'sube': o.sube_id,
        'egitim_yili': o.egitim_yili_id,
        'session_date': o.session_date.isoformat(),
        'start_time': o.start_time.strftime('%H:%M'),
        'end_time': o.end_time.strftime('%H:%M'),
        'sure_dk': o.duration_minutes(),
        'ogrenci': o.ogrenci_id,
        'ogrenci_ad': ogrenci_ad,
        'ders': o.ders_id,
        'ders_ad': getattr(o.ders, 'ad', None) or str(o.ders_id),
        'ders_kisa_ad': (getattr(o.ders, 'kisa_ad', None) or '').strip(),
        'ogretmen': o.ogretmen_id,
        'ogretmen_ad': getattr(o.ogretmen, 'tam_ad', str(o.ogretmen_id)),
        'oda': o.oda_id,
        'oda_ad': o.oda.ad if o.oda_id else None,
        'oturum_turu': o.oturum_turu,
        'oturum_turu_display': o.get_oturum_turu_display(),
        'durum': o.durum,
        'durum_display': o.get_durum_display(),
        'telafi_durumu': o.telafi_durumu,
        'telafi_durumu_display': o.get_telafi_durumu_display(),
        'sebep_kodu': o.sebep_kodu or '',
        'sebep_aciklama': o.sebep_aciklama or '',
        'sebep_display': sebep_display,
        'replaces_oturum': o.replaces_oturum_id,
        'kaynak_oturum': kaynak,
        'telafi_oturum': telafi_child,
        'notes': o.notes,
        'is_active': o.is_active,
        'has_hakedis': _has_active_hakedis(o),
        'hakedis_durum': getattr(_hakedis_or_none(o), 'durum', None),
    }
    if include_bildirimler:
        from apps.ozel_ders.services.notify_service import serialize_bildirimler
        data['bildirimler'] = serialize_bildirimler(o)
    else:
        data['bildirimler'] = []
    return data


def _hakedis_or_none(o: BirebirDersOturumu):
    from django.core.exceptions import ObjectDoesNotExist
    try:
        return o.hakedis
    except ObjectDoesNotExist:
        return None


def _has_active_hakedis(o: BirebirDersOturumu) -> bool:
    h = _hakedis_or_none(o)
    return h is not None and h.durum != 'IPTAL'


def _active_telafi_child(o: BirebirDersOturumu) -> BirebirDersOturumu | None:
    return (
        o.telafi_oturumlari.filter(is_active=True)
        .exclude(durum=OturumDurumu.IPTAL)
        .order_by('-id')
        .first()
    )


def lock_oturum(oturum_id) -> None:
    """Aynı oturum üzerinde eşzamanlı yoklama / telafi işlemlerini sıraya sokar."""
    list(BirebirDersOturumu.objects.select_for_update().filter(pk=oturum_id).values_list('pk', flat=True))


def _parse_time(value) -> time:
    if isinstance(value, time):
        return value
    for fmt in ('%H:%M:%S', '%H:%M'):
        try:
            return datetime.strptime(value, fmt).time()
        except (ValueError, TypeError):
            continue
    raise OzelDersError('Geçersiz saat.', 'time')


def _parse_date(value) -> date:
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    return date.fromisoformat(str(value)[:10])


def get_oturum(oturum_id: int, *, kurum_id: int, sube_id: int) -> BirebirDersOturumu:
    try:
        return BirebirDersOturumu.objects.select_related(
            'ogrenci', 'ders', 'ogretmen', 'oda', 'hakedis', 'replaces_oturum',
            'replaces_oturum__ders', 'replaces_oturum__ogretmen',
        ).prefetch_related('telafi_oturumlari').get(
            pk=oturum_id, kurum_id=kurum_id, sube_id=sube_id, is_active=True,
        )
    except BirebirDersOturumu.DoesNotExist:
        raise OzelDersError('Oturum bulunamadı.', 'not_found', 404)


def list_oturumlar(
    *,
    kurum_id: int,
    sube_id: int,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    durum: Optional[str] = None,
    telafi_durumu: Optional[str] = None,
    oturum_turu: Optional[str] = None,
    ogretmen_id: Optional[int] = None,
    ogrenci_id: Optional[int] = None,
    program_id: Optional[int] = None,
    egitim_yili_id: Optional[int] = None,
) -> list[dict]:
    qs = BirebirDersOturumu.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        is_active=True,
    ).select_related(
        'ogrenci', 'ders', 'ogretmen', 'oda', 'hakedis', 'replaces_oturum',
        'replaces_oturum__ders', 'replaces_oturum__ogretmen',
    ).prefetch_related(
        Prefetch(
            'telafi_oturumlari',
            queryset=BirebirDersOturumu.objects.filter(is_active=True).select_related(
                'ders', 'ogretmen',
            ),
        ),
    )
    if start_date:
        qs = qs.filter(session_date__gte=_parse_date(start_date))
    if end_date:
        qs = qs.filter(session_date__lte=_parse_date(end_date))
    if durum:
        qs = qs.filter(durum=durum)
    if telafi_durumu:
        qs = qs.filter(telafi_durumu=telafi_durumu)
    if oturum_turu:
        qs = qs.filter(oturum_turu=oturum_turu)
    if ogretmen_id:
        qs = qs.filter(ogretmen_id=ogretmen_id)
    if ogrenci_id:
        qs = qs.filter(ogrenci_id=ogrenci_id)
    if program_id:
        qs = qs.filter(program_id=program_id)
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    # Liste için bildirimleri tek sorguda özetle (detayda tam liste gelir)
    objs = list(qs.order_by('session_date', 'start_time'))
    summary_by_id: dict[int, dict] = {}
    if objs:
        from apps.ozel_ders.domain.models import BirebirOturumBildirimLog

        ids = [o.id for o in objs]
        sent_ok_statuses = {'SENT', 'DELIVERED', 'READ', 'PENDING', 'SENDING'}
        pending_statuses = {'PENDING', 'SENDING'}
        rank_map = {
            'FAILED': 6,
            'PENDING': 2,
            'SENDING': 3,
            'SENT': 4,
            'DELIVERED': 5,
            'READ': 5,
        }
        for oid, msg_status in (
            BirebirOturumBildirimLog.objects
            .filter(oturum_id__in=ids)
            .values_list('oturum_id', 'message__status')
        ):
            st = (msg_status or 'FAILED').upper()
            bucket = summary_by_id.setdefault(oid, {
                'count': 0,
                'sent_count': 0,
                'pending_count': 0,
                'delivered_count': 0,
                'read_count': 0,
                'failed_count': 0,
                'last_status': '',
            })
            bucket['count'] += 1
            if st in sent_ok_statuses:
                bucket['sent_count'] += 1
            if st in pending_statuses:
                bucket['pending_count'] += 1
            elif st == 'DELIVERED':
                bucket['delivered_count'] += 1
            elif st == 'READ':
                bucket['read_count'] += 1
            elif st not in sent_ok_statuses:
                bucket['failed_count'] += 1

            # En önemli durumu koru (READ > DELIVERED > SENT > PENDING; FAILED varsa öncelikli)
            cur = bucket['last_status']
            if not cur:
                bucket['last_status'] = st
            elif st == 'FAILED' or (cur != 'FAILED' and rank_map.get(st, 0) >= rank_map.get(cur, 0)):
                # DELIVERED vs READ aynı rank=5; READ kazansın
                if not (cur == 'READ' and st == 'DELIVERED'):
                    bucket['last_status'] = st

    out = []
    for o in objs:
        row = serialize_oturum(o, include_bildirimler=False)
        row['bildirim_ozeti'] = summary_by_id.get(o.id)
        out.append(row)
    return out


def _resolve_program_id(data: dict[str, Any], *, kurum_id: int, sube_id: int) -> Optional[int]:
    """Tek seferlik oturumu öğrencinin aktif birebir programına bağlar."""
    if data.get('program_id'):
        try:
            return int(data['program_id'])
        except (TypeError, ValueError):
            return None
    ogrenci_id = data.get('ogrenci_id')
    if not ogrenci_id:
        return None
    qs = BirebirOgrenciProgrami.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        ogrenci_id=ogrenci_id,
        durum=ProgramDurumu.AKTIF,
    )
    ey = data.get('egitim_yili_id')
    if ey:
        qs = qs.filter(egitim_yili_id=ey)
    programs = list(qs.order_by('-id'))
    if not programs:
        return None
    ders_id = data.get('ders_id')
    if ders_id:
        from apps.ozel_ders.services.sync_service import resolve_paket_dersleri
        try:
            ders_id = int(ders_id)
        except (TypeError, ValueError):
            ders_id = None
        if ders_id:
            for program in programs:
                if any(d.get('id') == ders_id for d in resolve_paket_dersleri(program)):
                    return program.id
    return programs[0].id


def _create_oturum_record(
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
    user=None,
) -> tuple[BirebirDersOturumu, list[dict]]:
    required = ['session_date', 'start_time', 'end_time', 'ogrenci_id', 'ders_id', 'ogretmen_id', 'egitim_yili_id']
    for key in required:
        if not data.get(key):
            raise OzelDersError(f'{key} zorunlu.', key)

    data = dict(data)
    data['egitim_yili_id'] = ensure_egitim_yili(data['egitim_yili_id'], kurum_id=kurum_id)
    data['ogrenci_id'] = ensure_ogrenci(data['ogrenci_id'], kurum_id=kurum_id)
    data['ders_id'] = ensure_ders(data['ders_id'], kurum_id=kurum_id)
    data['ogretmen_id'] = ensure_ogretmen(data['ogretmen_id'], kurum_id=kurum_id)
    data['oda_id'] = ensure_oda(data.get('oda_id'), kurum_id=kurum_id)
    data['program_id'] = ensure_program(
        data.get('program_id'), kurum_id=kurum_id, sube_id=sube_id, ogrenci_id=data['ogrenci_id'],
    )
    data['replaces_oturum_id'] = ensure_oturum(
        data.get('replaces_oturum_id'), kurum_id=kurum_id, sube_id=sube_id, ogrenci_id=data['ogrenci_id'],
    )
    oturum_turu = data.get('oturum_turu') or OturumTuru.OZEL
    if oturum_turu not in OturumTuru.values:
        raise OzelDersError('Geçersiz ders türü.', 'oturum_turu')
    telafi_durumu = data.get('telafi_durumu') or TelafiDurumu.GEREKMIYOR
    if telafi_durumu not in TelafiDurumu.values:
        raise OzelDersError('Geçersiz telafi durumu.', 'telafi_durumu')

    session_date = _parse_date(data['session_date'])
    start = _parse_time(data['start_time'])
    end = _parse_time(data['end_time'])
    warnings = check_all_for_occurrence(
        ogretmen_id=data['ogretmen_id'],
        ogrenci_id=data['ogrenci_id'],
        oda_id=data.get('oda_id'),
        kurum_id=kurum_id,
        sube_id=sube_id,
        session_date=session_date,
        start=start,
        end=end,
    )

    oturum = BirebirDersOturumu.objects.create(
        program_id=_resolve_program_id(data, kurum_id=kurum_id, sube_id=sube_id),
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili_id=data['egitim_yili_id'],
        session_date=session_date,
        start_time=start,
        end_time=end,
        ogrenci_id=data['ogrenci_id'],
        ders_id=data['ders_id'],
        ogretmen_id=data['ogretmen_id'],
        oda_id=data.get('oda_id'),
        oturum_turu=oturum_turu,
        durum=OturumDurumu.PLANLANDI,
        telafi_durumu=telafi_durumu,
        replaces_oturum_id=data.get('replaces_oturum_id'),
        notes=data.get('notes') or '',
        created_by=user if user and getattr(user, 'is_authenticated', False) else None,
    )
    return oturum, warnings


@transaction.atomic
def create_oturum(
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
    user=None,
) -> tuple[BirebirDersOturumu, list[dict]]:
    # Tek seferlik oluşturma: Telafi Dersi → kaynak üzerinden create_telafi
    if (data.get('oturum_turu') == OturumTuru.TELAFI or data.get('oturum_turu') == 'TELAFI') and data.get('replaces_oturum_id'):
        return create_telafi(
            int(data['replaces_oturum_id']),
            data,
            kurum_id=kurum_id,
            sube_id=sube_id,
            user=user,
        )
    return _create_oturum_record(data, kurum_id=kurum_id, sube_id=sube_id, user=user)


def _validate_sebep(new_durum: str, sebep_kodu: str | None, sebep_aciklama: str | None) -> tuple[str, str]:
    kod = (sebep_kodu or '').strip()
    aciklama = (sebep_aciklama or '').strip()
    if new_durum in REASON_REQUIRED:
        if not kod or kod not in SebepKodu.values:
            raise OzelDersError('Gelmeme / iptal sebebi zorunludur.', 'sebep_kodu')
        if kod == SebepKodu.DIGER and not aciklama:
            raise OzelDersError('Diğer seçildiğinde açıklama zorunludur.', 'sebep_aciklama')
    else:
        kod = ''
        aciklama = ''
    return kod, aciklama


def _resolve_telafi_durumu(
    oturum: BirebirDersOturumu,
    new_durum: str,
    telafi_durumu: str | None,
) -> str:
    if new_durum in (OturumDurumu.ISLENDI, OturumDurumu.ONLINE):
        return TelafiDurumu.GEREKMIYOR
    if new_durum == OturumDurumu.IPTAL and oturum.oturum_turu == OturumTuru.TELAFI:
        # İptal edilen telafinin borcu kaynak derse döner; ikinci bir borç açılmaz.
        return TelafiDurumu.GEREKMIYOR
    if new_durum == OturumDurumu.OGRETMEN_GELMEDI:
        # Aktif telafi çocuğu varsa PLANLANDI/EDILDI korunabilir; yoksa BEKLENIYOR
        child = _active_telafi_child(oturum)
        if child:
            if child.durum in PAYABLE_STATUSES:
                return TelafiDurumu.EDILDI
            return TelafiDurumu.PLANLANDI
        # Vazgeçilmiş borç, yoklama yeniden kaydedilince kendiliğinden açılmaz.
        if oturum.telafi_durumu == TelafiDurumu.VAZGECILDI and telafi_durumu != TelafiDurumu.BEKLENIYOR:
            return TelafiDurumu.VAZGECILDI
        return TelafiDurumu.BEKLENIYOR
    if new_durum in TELAFI_CHOICE_STATUSES:
        if not telafi_durumu or telafi_durumu not in USER_TELAFI_CHOICES:
            raise OzelDersError(
                'Telafi durumu seçilmelidir (Telafi Gerekmiyor / Telafi Bekleniyor).',
                'telafi_durumu',
            )
        # Zaten planlanmış çocuk varsa kullanıcı GEREKMIYOR dese bile ilişkiyi bozma
        child = _active_telafi_child(oturum)
        if child:
            if child.durum in PAYABLE_STATUSES:
                return TelafiDurumu.EDILDI
            return TelafiDurumu.PLANLANDI
        return telafi_durumu
    if new_durum == OturumDurumu.PLANLANDI:
        return TelafiDurumu.GEREKMIYOR
    return oturum.telafi_durumu or TelafiDurumu.GEREKMIYOR


def _ancestors(telafi: BirebirDersOturumu, limit: int = 10) -> list[BirebirDersOturumu]:
    chain: list[BirebirDersOturumu] = []
    seen = {telafi.id}
    parent_id = telafi.replaces_oturum_id
    while parent_id and parent_id not in seen and len(chain) < limit:
        parent = BirebirDersOturumu.objects.filter(pk=parent_id).first()
        if not parent:
            break
        chain.append(parent)
        seen.add(parent.id)
        parent_id = parent.replaces_oturum_id
    return chain


def _set_telafi_durumu(o: BirebirDersOturumu, value: str) -> None:
    if o.telafi_durumu != value:
        o.telafi_durumu = value
        o.save(update_fields=['telafi_durumu', 'updated_at'])


def _sync_kaynak_chain(telafi: BirebirDersOturumu) -> None:
    """Telafi dersinin yoklamasına göre kaynak zincirini hizalar.

    İşlendi → tüm üst dersler "telafi edildi".
    İptal → borç doğrudan kaynağa döner ("telafi bekleniyor").
    Planlandı / gelmedi → üst dersler "telafi planlandı" (borcu bu telafi taşır).
    """
    if not telafi.replaces_oturum_id:
        return
    chain = _ancestors(telafi)
    if not chain:
        return
    if telafi.durum in PAYABLE_STATUSES:
        for parent in chain:
            if parent.telafi_durumu in (TelafiDurumu.PLANLANDI, TelafiDurumu.BEKLENIYOR):
                _set_telafi_durumu(parent, TelafiDurumu.EDILDI)
        return
    if telafi.durum == OturumDurumu.IPTAL:
        parent = chain[0]
        if parent.telafi_durumu in (TelafiDurumu.PLANLANDI, TelafiDurumu.EDILDI) and _active_telafi_child(parent) is None:
            _set_telafi_durumu(parent, TelafiDurumu.BEKLENIYOR)
        return
    for parent in chain:
        if parent.telafi_durumu == TelafiDurumu.EDILDI:
            _set_telafi_durumu(parent, TelafiDurumu.PLANLANDI)


@transaction.atomic
def create_telafi(
    source_oturum_id: int,
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
    user=None,
) -> tuple[BirebirDersOturumu, list[dict]]:
    lock_oturum(source_oturum_id)
    source = get_oturum(source_oturum_id, kurum_id=kurum_id, sube_id=sube_id)
    if source.telafi_durumu != TelafiDurumu.BEKLENIYOR:
        raise OzelDersError(
            'Yalnızca "Telafi Bekleniyor" durumundaki dersler için telafi oluşturulabilir.',
            'telafi_durumu',
        )

    payload = {
        'session_date': data.get('session_date'),
        'start_time': data.get('start_time'),
        'end_time': data.get('end_time'),
        'ogrenci_id': source.ogrenci_id,
        'ders_id': source.ders_id,
        'ogretmen_id': data.get('ogretmen_id') or source.ogretmen_id,
        'oda_id': data.get('oda_id', source.oda_id),
        'egitim_yili_id': source.egitim_yili_id,
        'program_id': source.program_id,
        'oturum_turu': OturumTuru.TELAFI,
        'telafi_durumu': TelafiDurumu.GEREKMIYOR,
        'replaces_oturum_id': source.id,
        'notes': data.get('notes') or f'Telafi: oturum #{source.id}',
    }
    if _active_telafi_child(source) is not None:
        raise OzelDersError('Bu ders için zaten planlanmış bir telafi var.', 'telafi_exists')
    oturum, warnings = _create_oturum_record(payload, kurum_id=kurum_id, sube_id=sube_id, user=user)

    source.telafi_durumu = TelafiDurumu.PLANLANDI
    source.save(update_fields=['telafi_durumu', 'updated_at'])

    raw_send_wa = data.get('send_whatsapp', True)
    send_wa = (
        raw_send_wa.strip().lower() not in ('false', '0', 'no', 'hayir', 'hayır', '')
        if isinstance(raw_send_wa, str)
        else bool(raw_send_wa)
    )
    if send_wa:
        user_id = getattr(user, 'id', None) if user else None
        from apps.ozel_ders.services.notify_service import notify_telafi_planlandi
        notify_telafi_planlandi(
            source, oturum, sent_by_user_id=user_id, veli_notu=data.get('veli_notu') or '',
        )

    return oturum, warnings


def _append_note(notes: str, line: str) -> str:
    current = (notes or '').strip()
    if line in current:
        return current
    return f'{current}\n{line}'.strip()


@transaction.atomic
def vazgec_telafi(
    oturum_id: int,
    *,
    kurum_id: int,
    sube_id: int,
    user=None,
) -> BirebirDersOturumu:
    """Bekleyen telafi borcunu kapatır. Yoklama, sebep ve hakediş durur; çocuk oturum açılmaz."""
    del user
    lock_oturum(oturum_id)
    oturum = get_oturum(oturum_id, kurum_id=kurum_id, sube_id=sube_id)
    if oturum.telafi_durumu != TelafiDurumu.BEKLENIYOR:
        raise OzelDersError(
            'Yalnızca telafi bekleyen derslerden vazgeçilebilir.',
            'telafi_durumu',
        )
    if _active_telafi_child(oturum) is not None:
        raise OzelDersError(
            'Bu dersin planlanmış bir telafisi var. Önce o oturumu iptal edin.',
            'telafi_oturum',
        )

    stamp = timezone.localdate().strftime('%d.%m.%Y')
    oturum.telafi_durumu = TelafiDurumu.VAZGECILDI
    oturum.notes = _append_note(oturum.notes, f'Telafiden vazgeçildi ({stamp}).')
    oturum.save(update_fields=['telafi_durumu', 'notes', 'updated_at'])
    return get_oturum(oturum.id, kurum_id=kurum_id, sube_id=sube_id)


@transaction.atomic
def vazgec_telafi_toplu(
    ids: list[int],
    *,
    kurum_id: int,
    sube_id: int,
    user=None,
) -> list[BirebirDersOturumu]:
    clean = []
    for raw in ids or []:
        try:
            clean.append(int(raw))
        except (TypeError, ValueError):
            raise OzelDersError('Geçersiz oturum listesi.', 'ids')
    if not clean:
        raise OzelDersError('Vazgeçilecek kayıt yok.', 'ids')
    return [
        vazgec_telafi(oturum_id, kurum_id=kurum_id, sube_id=sube_id, user=user)
        for oturum_id in clean
    ]


@transaction.atomic
def set_durum(
    oturum_id: int,
    new_durum: str,
    *,
    kurum_id: int,
    sube_id: int,
    notes: str | None = None,
    sebep_kodu: str | None = None,
    sebep_aciklama: str | None = None,
    telafi_durumu: str | None = None,
    send_whatsapp: bool | None = None,
    veli_notu: str | None = None,
    user=None,
) -> BirebirDersOturumu:
    lock_oturum(oturum_id)
    oturum = get_oturum(oturum_id, kurum_id=kurum_id, sube_id=sube_id)
    if new_durum not in OturumDurumu.values:
        raise OzelDersError('Geçersiz durum.', 'durum')

    allowed = ALLOWED_TRANSITIONS.get(oturum.durum, set())
    if new_durum != oturum.durum and new_durum not in allowed:
        raise OzelDersError(
            f'{oturum.get_durum_display()} → {dict(OturumDurumu.choices).get(new_durum, new_durum)} geçişi yapılamaz.',
            'invalid_transition',
        )

    if new_durum != oturum.durum:
        h = _hakedis_or_none(oturum)
        if h and h.durum == HakedisDurumu.BORDOYA_ISLENDI:
            raise OzelDersError(
                'Bordroya işlenmiş oturumun durumu değiştirilemez.',
                'bordro_locked',
            )
        if h and h.durum == HakedisDurumu.ONAYLANDI:
            raise OzelDersError(
                'Bu dersin hakedişi onaylandı. Durumu değiştirmek için önce Hakediş Takibi’nden onayı geri alın.',
                'hakedis_locked',
            )

    if new_durum in ATTENDANCE_STATUSES and oturum.session_date > timezone.localdate():
        raise OzelDersError(
            'Henüz gerçekleşmemiş bir ders için yoklama girilemez.',
            'future_session',
        )

    if new_durum in PAYABLE_STATUSES | {OturumDurumu.PLANLANDI} and _active_telafi_child(oturum) is not None:
        raise OzelDersError(
            'Bu dersin telafisi planlandı. Bu değişiklik için önce telafi dersini iptal edin.',
            'telafi_exists',
        )

    kod, aciklama = _validate_sebep(new_durum, sebep_kodu, sebep_aciklama)
    resolved_telafi = _resolve_telafi_durumu(oturum, new_durum, telafi_durumu)

    oturum.durum = new_durum
    oturum.sebep_kodu = kod
    oturum.sebep_aciklama = aciklama
    oturum.telafi_durumu = resolved_telafi
    if notes is not None:
        oturum.notes = notes
    oturum.save()
    sync_hakedis_for_oturum(oturum)

    if oturum.oturum_turu == OturumTuru.TELAFI:
        _sync_kaynak_chain(oturum)

    # WhatsApp varsayılanları
    if send_whatsapp is None:
        if new_durum in (
            OturumDurumu.OGRETMEN_GELMEDI,
            OturumDurumu.OGRENCI_GELMEDI,
            OturumDurumu.IPTAL,
        ):
            send_whatsapp = True
        else:
            send_whatsapp = False

    from apps.ozel_ders.services.notify_service import notify_yoklama
    notify_yoklama(
        oturum,
        send_whatsapp=bool(send_whatsapp),
        sent_by_user_id=getattr(user, 'id', None) if user else None,
        veli_notu=veli_notu or '',
    )

    return get_oturum(oturum.id, kurum_id=kurum_id, sube_id=sube_id)


@transaction.atomic
def change_teacher(
    oturum_id: int,
    ogretmen_id: int,
    *,
    kurum_id: int,
    sube_id: int,
) -> tuple[BirebirDersOturumu, list[dict]]:
    if not ogretmen_id:
        raise OzelDersError('Öğretmen seçimi zorunlu.', 'ogretmen_id')
    ogretmen_id = ensure_ogretmen(ogretmen_id, kurum_id=kurum_id)
    lock_oturum(oturum_id)
    oturum = get_oturum(oturum_id, kurum_id=kurum_id, sube_id=sube_id)
    if oturum.durum != OturumDurumu.PLANLANDI:
        raise OzelDersError('Sadece planlı oturumlarda öğretmen değiştirilebilir.', 'status')

    warnings = check_all_for_occurrence(
        ogretmen_id=ogretmen_id,
        ogrenci_id=oturum.ogrenci_id,
        oda_id=oturum.oda_id,
        kurum_id=kurum_id,
        sube_id=sube_id,
        session_date=oturum.session_date,
        start=oturum.start_time,
        end=oturum.end_time,
        exclude_id=oturum.id,
    )
    oturum.ogretmen_id = ogretmen_id
    oturum.save(update_fields=['ogretmen_id', 'updated_at'])
    return oturum, warnings


@transaction.atomic
def update_oturum(
    oturum_id: int,
    data: dict[str, Any],
    *,
    kurum_id: int,
    sube_id: int,
) -> tuple[BirebirDersOturumu, list[dict]]:
    """Oturum tarih/saat/derslik/öğretmen/not güncelleme (not her durumda, zaman/oda/öğrt yalnızca PLANLANDI)."""
    from django.db import IntegrityError

    lock_oturum(oturum_id)
    oturum = get_oturum(oturum_id, kurum_id=kurum_id, sube_id=sube_id)

    schedule_keys = {'session_date', 'start_time', 'end_time', 'ogretmen_id', 'oda_id'}
    has_schedule_change = any(k in data for k in schedule_keys)
    has_notes_change = 'notes' in data

    if not has_schedule_change and not has_notes_change:
        return oturum, []

    warnings: list[dict] = []
    update_fields: list[str] = ['updated_at']

    if has_notes_change:
        oturum.notes = str(data.get('notes') or '')
        update_fields.append('notes')

    if has_schedule_change:
        new_date = _parse_date(data['session_date']) if 'session_date' in data and data['session_date'] else oturum.session_date
        new_start = _parse_time(data['start_time']) if 'start_time' in data and data['start_time'] else oturum.start_time
        new_end = _parse_time(data['end_time']) if 'end_time' in data and data['end_time'] else oturum.end_time
        new_teacher = (
            ensure_ogretmen(data['ogretmen_id'], kurum_id=kurum_id)
            if 'ogretmen_id' in data and data['ogretmen_id'] not in (None, '')
            else oturum.ogretmen_id
        )
        if 'oda_id' in data:
            raw_oda = data.get('oda_id')
            new_oda = None if raw_oda in (None, '', 0, '0') else ensure_oda(raw_oda, kurum_id=kurum_id)
        else:
            new_oda = oturum.oda_id

        actually_changed = (
            new_date != oturum.session_date
            or new_start != oturum.start_time
            or new_end != oturum.end_time
            or new_teacher != oturum.ogretmen_id
            or new_oda != oturum.oda_id
        )
        if actually_changed:
            if oturum.durum != OturumDurumu.PLANLANDI:
                raise OzelDersError(
                    'Tarih, saat, derslik veya öğretmen yalnızca Planlandı durumundaki oturumlarda değiştirilebilir.',
                    'status',
                )
            h = _hakedis_or_none(oturum)
            if h and h.durum in (HakedisDurumu.ONAYLANDI, HakedisDurumu.BORDOYA_ISLENDI):
                raise OzelDersError('Hakedişi onaylı veya bordroya işlenmiş oturum düzenlenemez.', 'hakedis_locked')
            if new_end <= new_start:
                raise OzelDersError('Bitiş saati başlangıçtan sonra olmalıdır.', 'time')

            warnings = check_all_for_occurrence(
                ogretmen_id=new_teacher,
                ogrenci_id=oturum.ogrenci_id,
                oda_id=new_oda,
                kurum_id=kurum_id,
                sube_id=sube_id,
                session_date=new_date,
                start=new_start,
                end=new_end,
                exclude_id=oturum.id,
            )
            oturum.session_date = new_date
            oturum.start_time = new_start
            oturum.end_time = new_end
            oturum.ogretmen_id = new_teacher
            oturum.oda_id = new_oda
            update_fields.extend(['session_date', 'start_time', 'end_time', 'ogretmen_id', 'oda_id'])

    try:
        oturum.save(update_fields=list(dict.fromkeys(update_fields)))
    except IntegrityError:
        raise OzelDersError('Bu tarih için aynı şablon slotuna ait başka bir oturum zaten mevcut.', 'duplicate')

    return get_oturum(oturum.id, kurum_id=kurum_id, sube_id=sube_id), warnings


@transaction.atomic
def toplu_change_teacher(
    ids: list[int],
    ogretmen_id: int,
    *,
    kurum_id: int,
    sube_id: int,
) -> tuple[list[BirebirDersOturumu], list[dict]]:
    """Birden fazla planlı oturumu atomik biçimde başka öğretmene devreder."""
    if not ogretmen_id:
        raise OzelDersError('Öğretmen seçimi zorunlu.', 'ogretmen_id')
    clean_ids: list[int] = []
    seen: set[int] = set()
    for raw in ids or []:
        try:
            oid = int(raw)
        except (TypeError, ValueError):
            raise OzelDersError('Geçersiz oturum kimliği.', 'ids')
        if oid not in seen:
            seen.add(oid)
            clean_ids.append(oid)
    if not clean_ids:
        raise OzelDersError('Devredilecek oturum seçin.', 'ids')
    if len(clean_ids) > 100:
        raise OzelDersError('Tek seferde en fazla 100 oturum devredilebilir.', 'ids')

    results: list[BirebirDersOturumu] = []
    all_warnings: list[dict] = []
    for oid in clean_ids:
        updated, w = change_teacher(
            oid, ogretmen_id, kurum_id=kurum_id, sube_id=sube_id,
        )
        results.append(updated)
        all_warnings.extend(w)
    return results, all_warnings


def summary_counts(
    *,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: Optional[int] = None,
) -> dict[str, Any]:
    """Tarih filtresinden bağımsız güncel operasyon sayaçları (tek toplu SQL sorgusu)."""
    from django.db.models import Count, Min, Q

    today = timezone.localdate()
    now_t = timezone.localtime().time().replace(second=0, microsecond=0)

    base = BirebirDersOturumu.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        is_active=True,
    )
    if egitim_yili_id:
        base = base.filter(egitim_yili_id=egitim_yili_id)

    agg = base.aggregate(
        past_day_overdue=Count(
            'id',
            filter=Q(durum=OturumDurumu.PLANLANDI, session_date__lt=today),
        ),
        today_past_pending=Count(
            'id',
            filter=Q(
                durum=OturumDurumu.PLANLANDI,
                session_date=today,
                end_time__lte=now_t,
            ),
        ),
        oldest=Min(
            'session_date',
            filter=Q(durum=OturumDurumu.PLANLANDI, session_date__lt=today),
        ),
        today_total=Count('id', filter=Q(session_date=today)),
        today_pending=Count(
            'id',
            filter=Q(session_date=today, durum=OturumDurumu.PLANLANDI),
        ),
        today_done=Count(
            'id',
            filter=Q(session_date=today) & ~Q(durum=OturumDurumu.PLANLANDI),
        ),
        telafi_pending=Count(
            'id',
            filter=Q(telafi_durumu=TelafiDurumu.BEKLENIYOR),
        ),
    )

    past_day_overdue = agg['past_day_overdue'] or 0
    today_past_pending = agg['today_past_pending'] or 0
    oldest = agg['oldest']

    return {
        'overdue_pending_count': past_day_overdue + today_past_pending,
        'past_day_overdue_count': past_day_overdue,
        'today_past_pending_count': today_past_pending,
        'oldest_overdue_date': oldest.isoformat() if oldest else None,
        'today_total': agg['today_total'] or 0,
        'today_pending_count': agg['today_pending'] or 0,
        'today_done_count': agg['today_done'] or 0,
        'telafi_pending_count': agg['telafi_pending'] or 0,
    }


def suggest_telafi_slots(
    oturum_id: int,
    *,
    kurum_id: int,
    sube_id: int,
    limit: int = 5,
    days_ahead: int = 10,
) -> list[dict[str, str]]:
    """Kaynak dersin öğretmeni ve öğrencisi için önümüzdeki günlerde çakışmasız boş saat önerileri."""
    from datetime import timedelta
    from apps.ozel_ders.services.conflict_service import blocked_holiday_dates

    oturum = get_oturum(oturum_id, kurum_id=kurum_id, sube_id=sube_id)
    duration_min = max(oturum.duration_minutes() or 50, 30)
    today = timezone.localdate()
    now_min = timezone.localtime().hour * 60 + timezone.localtime().minute
    start_day = today
    end_day = today + timedelta(days=days_ahead)

    blocked = blocked_holiday_dates(kurum_id, sube_id, start_day, end_day)

    def _to_min(t: time) -> int:
        return t.hour * 60 + t.minute

    def _overlaps(a0: int, a1: int, b0: int, b1: int) -> bool:
        return a0 < b1 and a1 > b0

    student_busy_by_day: dict[date, list[tuple[int, int]]] = {}
    for row in (
        BirebirDersOturumu.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            ogrenci_id=oturum.ogrenci_id,
            session_date__gte=start_day,
            session_date__lte=end_day,
            is_active=True,
        )
        .exclude(durum=OturumDurumu.IPTAL)
        .values_list('session_date', 'start_time', 'end_time')
    ):
        student_busy_by_day.setdefault(row[0], []).append((_to_min(row[1]), _to_min(row[2])))

    # Öğretmen doluluklarını gün başına sorgulamak yerine tek aralık sorgularıyla önceden yükle
    teacher_busy_by_day: dict[date, list[tuple[int, int]]] = {}
    for row in (
        BirebirDersOturumu.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            ogretmen_id=oturum.ogretmen_id,
            session_date__gte=start_day,
            session_date__lte=end_day,
            is_active=True,
        )
        .exclude(durum=OturumDurumu.IPTAL)
        .values_list('session_date', 'start_time', 'end_time')
    ):
        teacher_busy_by_day.setdefault(row[0], []).append((_to_min(row[1]), _to_min(row[2])))

    try:
        from apps.academic.domain.lesson_session import LessonSession, SessionStatus

        for row in (
            LessonSession.objects.filter(
                is_active=True,
                ogretmen_id=oturum.ogretmen_id,
                session_date__gte=start_day,
                session_date__lte=end_day,
                sinif__kurum_id=kurum_id,
                sinif__sube_id=sube_id,
            )
            .exclude(status__in=[SessionStatus.CANCELLED, SessionStatus.POSTPONED])
            .values_list('session_date', 'start_time', 'end_time')
        ):
            teacher_busy_by_day.setdefault(row[0], []).append((_to_min(row[1]), _to_min(row[2])))
    except ImportError:
        pass

    preferred_start = _to_min(oturum.start_time)
    base_candidates = [10 * 60, 11 * 60, 13 * 60, 14 * 60, 15 * 60, 16 * 60, 17 * 60, 18 * 60, 19 * 60, 20 * 60]
    if preferred_start not in base_candidates and 9 * 60 <= preferred_start <= 20 * 60:
        base_candidates.append(preferred_start)
    # Kaynak saatle aynı saati önceliklendir, sonra öğleden sonrayı öne al
    candidate_mins = sorted(set(base_candidates), key=lambda m: (0 if m == preferred_start else 1, abs(m - preferred_start)))

    suggestions: list[dict[str, str]] = []
    for offset in range(days_ahead + 1):
        d = start_day + timedelta(days=offset)
        if d in blocked:
            continue
        iso = d.isoformat()
        teacher_ranges = teacher_busy_by_day.get(d, [])
        student_ranges = student_busy_by_day.get(d, [])

        picked_for_day = False
        for sm in candidate_mins:
            em = sm + duration_min
            if em > 22 * 60:
                continue
            if d == today and sm <= now_min + 30:
                continue
            if any(_overlaps(sm, em, b0, b1) for b0, b1 in teacher_ranges):
                continue
            if any(_overlaps(sm, em, b0, b1) for b0, b1 in student_ranges):
                continue
            suggestions.append({
                'session_date': iso,
                'start_time': f'{sm // 60:02d}:{sm % 60:02d}',
                'end_time': f'{em // 60:02d}:{em % 60:02d}',
                'sure_dk': str(duration_min),
            })
            picked_for_day = True
            break
        if picked_for_day and len(suggestions) >= limit:
            break

    return suggestions


@transaction.atomic
def toplu_eski_kapat(
    *,
    before_date: str,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: Optional[int] = None,
    reason_note: str = '',
    dry_run: bool = False,
    user=None,
) -> dict[str, Any]:
    """Belirtilen tarihten önceki eski Planlandı oturumları sessizce İptal (Telafisiz) olarak kapatır.

    - Hiçbir satır silinmez (is_active=True korunur; istenirse tek tek Planlandıya Al ile geri açılabilir).
    - Veliye WhatsApp mesajı gönderilmez.
    - Öğretmen hakedişi veya telafi borcu oluşturulmaz.
    - Kapatma aktörü, zamanı ve açıklaması her satırın `notes` alanına tek SQL ile eklenir ve loglanır.
    """
    import logging
    from django.db.models import Case, Exists, OuterRef, TextField, Value, When
    from django.db.models.functions import Concat

    audit_logger = logging.getLogger(__name__)
    cutoff = _parse_date(before_date)
    today = timezone.localdate()
    if cutoff > today:
        raise OzelDersError('Kapatma tarihi bugünden ileri olamaz.', 'before_date')

    active_telafi_exists = BirebirDersOturumu.objects.filter(
        replaces_oturum_id=OuterRef('pk'),
        is_active=True,
    ).exclude(durum=OturumDurumu.IPTAL)

    qs = (
        BirebirDersOturumu.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            is_active=True,
            durum=OturumDurumu.PLANLANDI,
            session_date__lt=cutoff,
        )
        .exclude(hakedis__durum__in=[HakedisDurumu.ONAYLANDI, HakedisDurumu.BORDOYA_ISLENDI])
        .annotate(has_active_telafi=Exists(active_telafi_exists))
        .filter(has_active_telafi=False)
    )
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)

    count = qs.count()
    if dry_run:
        return {'count': count, 'closed_count': 0, 'before_date': cutoff.isoformat(), 'dry_run': True}

    note = (reason_note or '').strip()[:240] or 'Eski dönem toplu kapatıldı'
    actor_id = getattr(user, 'id', None) if user and getattr(user, 'is_authenticated', False) else None
    actor_label = (
        (getattr(user, 'get_full_name', lambda: '')() or getattr(user, 'username', '') or f'user#{actor_id}').strip()
        if actor_id
        else 'sistem'
    )
    stamp = timezone.localtime().strftime('%d.%m.%Y %H:%M')
    audit_line = f'[Eski dönem kapatma · {actor_label} · {stamp}] {note}'

    updated = qs.update(
        durum=OturumDurumu.IPTAL,
        telafi_durumu=TelafiDurumu.GEREKMIYOR,
        sebep_kodu=SebepKodu.DIGER,
        sebep_aciklama=note,
        notes=Case(
            When(notes='', then=Value(audit_line)),
            default=Concat('notes', Value('\n' + audit_line)),
            output_field=TextField(),
        ),
        updated_at=timezone.now(),
    )
    audit_logger.info(
        'ozel_ders.toplu_eski_kapat closed=%s kurum=%s sube=%s before=%s actor_id=%s',
        updated, kurum_id, sube_id, cutoff.isoformat(), actor_id,
    )
    return {'count': count, 'closed_count': updated, 'before_date': cutoff.isoformat(), 'dry_run': False}


@transaction.atomic
def toplu_set_durum(
    ids: list[int],
    new_durum: str = OturumDurumu.ISLENDI,
    *,
    kurum_id: int,
    sube_id: int,
    notes: str | None = None,
    send_whatsapp: bool = False,
    user=None,
) -> list[BirebirDersOturumu]:
    """Birden fazla planlı oturumu atomik biçimde İşlendi/Online olarak onaylar."""
    if new_durum not in PAYABLE_STATUSES:
        raise OzelDersError(
            'Toplu onay yalnızca İşlendi veya Online durumları için kullanılabilir.',
            'durum',
        )
    clean_ids: list[int] = []
    seen: set[int] = set()
    for raw in ids or []:
        try:
            oid = int(raw)
        except (TypeError, ValueError):
            raise OzelDersError('Geçersiz oturum kimliği.', 'ids')
        if oid not in seen:
            seen.add(oid)
            clean_ids.append(oid)
    if not clean_ids:
        raise OzelDersError('Onaylanacak oturum seçin.', 'ids')
    if len(clean_ids) > 200:
        raise OzelDersError('Tek seferde en fazla 200 oturum onaylanabilir.', 'ids')

    results: list[BirebirDersOturumu] = []
    for oid in clean_ids:
        updated = set_durum(
            oid,
            new_durum,
            kurum_id=kurum_id,
            sube_id=sube_id,
            notes=notes,
            send_whatsapp=bool(send_whatsapp),
            user=user,
        )
        results.append(updated)
    return results


def teacher_day_schedule(
    *,
    kurum_id: int,
    sube_id: int,
    ogretmen_id: int,
    gun: Optional[int] = None,
    session_date: Optional[str] = None,
) -> list[dict[str, str]]:
    """Öğretmenin ilgili gün veya tarihteki dolu saat bloklarını döndürür (birebir + sınıf)."""
    from apps.ozel_ders.domain.models import BirebirHaftalikSlot

    items: list[dict[str, str]] = []
    parsed_date: Optional[date] = None
    if session_date:
        parsed_date = _parse_date(session_date)
        if not gun:
            gun = parsed_date.isoweekday()

    if parsed_date:
        oturum_qs = (
            BirebirDersOturumu.objects.filter(
                kurum_id=kurum_id,
                sube_id=sube_id,
                ogretmen_id=ogretmen_id,
                session_date=parsed_date,
                is_active=True,
            )
            .exclude(durum=OturumDurumu.IPTAL)
            .select_related('ogrenci', 'ders')
            .order_by('start_time')
        )
        for o in oturum_qs:
            og_ad = getattr(o.ogrenci, 'tam_ad', None) or f'{getattr(o.ogrenci, "ad", "")} {getattr(o.ogrenci, "soyad", "")}'.strip()
            items.append({
                'start_time': o.start_time.strftime('%H:%M'),
                'end_time': o.end_time.strftime('%H:%M'),
                'kind': 'ozel',
                'title': f'{og_ad} · {getattr(o.ders, "ad", "")}'.strip(' ·'),
            })
        try:
            from apps.academic.domain.lesson_session import LessonSession, SessionStatus
            class_qs = (
                LessonSession.objects.filter(
                    is_active=True,
                    ogretmen_id=ogretmen_id,
                    session_date=parsed_date,
                    sinif__kurum_id=kurum_id,
                    sinif__sube_id=sube_id,
                )
                .exclude(status__in=[SessionStatus.CANCELLED, SessionStatus.POSTPONED])
                .select_related('sinif', 'ders')
                .order_by('start_time')
            )
            for ls in class_qs:
                sinif_ad = ls.sinif.ad if ls.sinif_id else 'Sınıf'
                ders_ad = ls.ders.ad if ls.ders_id else 'Ders'
                items.append({
                    'start_time': ls.start_time.strftime('%H:%M'),
                    'end_time': ls.end_time.strftime('%H:%M'),
                    'kind': 'sinif',
                    'title': f'{sinif_ad} · {ders_ad}',
                })
        except ImportError:
            pass
    elif gun:
        slots_qs = (
            BirebirHaftalikSlot.objects.filter(
                aktif=True,
                gun=gun,
                ogretmen_id=ogretmen_id,
                program__kurum_id=kurum_id,
                program__sube_id=sube_id,
                program__durum=ProgramDurumu.AKTIF,
            )
            .select_related('program__ogrenci', 'ders')
            .order_by('baslangic')
        )
        for s in slots_qs:
            og = s.program.ogrenci
            og_ad = getattr(og, 'tam_ad', None) or f'{getattr(og, "ad", "")} {getattr(og, "soyad", "")}'.strip()
            items.append({
                'start_time': s.baslangic.strftime('%H:%M'),
                'end_time': s.bitis.strftime('%H:%M'),
                'kind': 'ozel',
                'title': f'{og_ad} · {getattr(s.ders, "ad", "")}'.strip(' ·'),
            })
        try:
            from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
            grid_qs = (
                ProgramGridCell.objects.filter(
                    is_active=True,
                    status=CellStatus.FILLED,
                    ogretmen_id=ogretmen_id,
                    schedule_version__is_active=True,
                    schedule_version__term__kurum_id=kurum_id,
                    schedule_version__term__sube_id=sube_id,
                    weekly_day__day_of_week=gun,
                )
                .select_related('timeslot', 'sinif', 'ders')
                .order_by('timeslot__start_time')
            )
            for cell in grid_qs:
                if cell.timeslot_id and cell.timeslot.start_time and cell.timeslot.end_time:
                    sinif_ad = cell.sinif.ad if cell.sinif_id else 'Sınıf'
                    ders_ad = cell.ders.ad if cell.ders_id else 'Ders'
                    items.append({
                        'start_time': cell.timeslot.start_time.strftime('%H:%M'),
                        'end_time': cell.timeslot.end_time.strftime('%H:%M'),
                        'kind': 'sinif',
                        'title': f'{sinif_ad} · {ders_ad}',
                    })
        except ImportError:
            pass

    items.sort(key=lambda x: (x['start_time'], x['end_time'], x['kind']))
    return items
