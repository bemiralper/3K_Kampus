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
    # Liste için bildirimleri tek tek sorgulamamak — boş bırak, detayda dolu gelir
    return [
        serialize_oturum(o, include_bildirimler=False)
        for o in qs.order_by('session_date', 'start_time')
    ]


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
def toplu_set_durum(
    ids: list[int],
    new_durum: str = OturumDurumu.ISLENDI,
    *,
    kurum_id: int,
    sube_id: int,
    notes: str | None = None,
    user=None,
) -> list[BirebirDersOturumu]:
    """Birden fazla planlı oturumu atomik biçimde İşlendi/Online olarak onaylar (WhatsApp sessiz)."""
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
            send_whatsapp=False,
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
