from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from django.db import transaction
from django.utils import timezone

from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirHakedis,
    HakedisDurumu,
    OturumDurumu,
)
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.ucret_engine import evaluate


def serialize_hakedis(h: BirebirHakedis, *, include_history=True) -> dict:
    return {
        'id': h.id or -h.oturum_id,
        'hesap_detayi': h.hesap_detayi,
        'islem_gecmisi': h.islem_gecmisi if include_history else [],
        'manuel_iptal': h.manuel_iptal,
        'oturum': h.oturum_id,
        'ogretmen': h.ogretmen_id,
        'ogretmen_ad': getattr(h.ogretmen, 'tam_ad', str(h.ogretmen_id)),
        'ders': h.ders_id,
        'ders_ad': getattr(h.ders, 'ad', None) or str(h.ders_id),
        'ders_kisa_ad': (getattr(h.ders, 'kisa_ad', None) or '').strip(),
        'tarih': h.tarih.isoformat(),
        'sure_dk': h.sure_dk,
        'birim_ucret': Decimal(h.birim_ucret or 0).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP),
        'tutar': Decimal(h.tutar or 0).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP),
        'aciklama': h.aciklama,
        'durum': h.durum,
        'durum_display': h.get_durum_display(),
        'aylik_hakedis': h.aylik_hakedis_id,
        'aylik_hakedis_durum': h.aylik_hakedis.durum if h.aylik_hakedis_id and getattr(h, 'aylik_hakedis', None) else None,
        'aylik_hakedis_durum_display': (
            h.aylik_hakedis.get_durum_display()
            if h.aylik_hakedis_id and getattr(h, 'aylik_hakedis', None)
            else ''
        ),
        'session_date': h.oturum.session_date.isoformat() if h.oturum_id else None,
        'start_time': h.oturum.start_time.strftime('%H:%M') if h.oturum_id else None,
        'end_time': h.oturum.end_time.strftime('%H:%M') if h.oturum_id and h.oturum.end_time else None,
        'oturum_turu': h.oturum.oturum_turu if h.oturum_id else None,
        'oturum_turu_display': h.oturum.get_oturum_turu_display() if h.oturum_id else '',
        'oturum_durumu': h.oturum.durum if h.oturum_id else None,
        'oturum_durumu_display': h.oturum.get_durum_display() if h.oturum_id else '',
        'ogrenci': h.oturum.ogrenci_id if h.oturum_id else None,
        'ogrenci_ad': (
            getattr(h.oturum.ogrenci, 'tam_ad', '') or ''
            if h.oturum_id and getattr(h.oturum, 'ogrenci_id', None)
            else ''
        ),
    }


def resolve_history_actors(rows: list[dict]) -> list[dict]:
    """islem_gecmisi satırlarındaki kullanici_id değerlerini tek sorguyla kullanici_ad olarak çözer."""
    ids = {
        ev.get('kullanici_id')
        for row in rows
        for ev in (row.get('islem_gecmisi') or [])
        if isinstance(ev, dict) and ev.get('kullanici_id')
    }
    if not ids:
        return rows
    from django.contrib.auth import get_user_model

    User = get_user_model()
    names: dict[int, str] = {}
    for u in User.objects.filter(pk__in=ids).only('id', 'first_name', 'last_name', 'username'):
        full = f'{u.first_name or ""} {u.last_name or ""}'.strip()
        names[u.id] = full or u.username or f'Kullanıcı #{u.id}'

    for row in rows:
        hist = row.get('islem_gecmisi')
        if not hist:
            continue
        row['islem_gecmisi'] = [
            {
                **ev,
                'kullanici_ad': names.get(ev.get('kullanici_id'), f'Kullanıcı #{ev.get("kullanici_id")}')
                if ev.get('kullanici_id')
                else 'Sistem',
            }
            if isinstance(ev, dict)
            else ev
            for ev in hist
        ]
    return rows


def open_periods_summary(
    *,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id=None,
    exclude_yil: Optional[int] = None,
    exclude_ay: Optional[int] = None,
) -> list[dict]:
    """Tüm aylardaki açık TASLAK / INCELEME / ONAYLANDI ve kayıtsız İşlendi/Online oturum özetini döndürür."""
    from django.db.models import Count, Q, Sum
    from django.db.models.functions import TruncMonth

    hk_qs = BirebirHakedis.objects.filter(
        oturum__kurum_id=kurum_id,
        oturum__sube_id=sube_id,
        durum__in=(HakedisDurumu.INCELEME, HakedisDurumu.TASLAK, HakedisDurumu.ONAYLANDI),
    )
    missing_qs = BirebirDersOturumu.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        is_active=True,
        durum__in=(OturumDurumu.ISLENDI, OturumDurumu.ONLINE),
        hakedis__isnull=True,
    )
    if egitim_yili_id:
        hk_qs = hk_qs.filter(oturum__egitim_yili_id=egitim_yili_id)
        missing_qs = missing_qs.filter(egitim_yili_id=egitim_yili_id)

    buckets: dict[tuple[int, int], dict] = {}

    def _slot(y: int, m: int) -> dict:
        key = (y, m)
        if key not in buckets:
            buckets[key] = {
                'yil': y,
                'ay': m,
                'taslak_count': 0,
                'taslak_total': Decimal('0.00'),
                'inceleme_count': 0,
                'onayli_count': 0,
                'onayli_total': Decimal('0.00'),
                'missing_count': 0,
            }
        return buckets[key]

    for row in (
        hk_qs.annotate(ym=TruncMonth('tarih'))
        .values('ym')
        .annotate(
            taslak_count=Count('id', filter=Q(durum=HakedisDurumu.TASLAK)),
            taslak_total=Sum('tutar', filter=Q(durum=HakedisDurumu.TASLAK)),
            inceleme_count=Count('id', filter=Q(durum=HakedisDurumu.INCELEME)),
            onayli_count=Count('id', filter=Q(durum=HakedisDurumu.ONAYLANDI)),
            onayli_total=Sum('tutar', filter=Q(durum=HakedisDurumu.ONAYLANDI)),
        )
    ):
        ym = row['ym']
        if not ym:
            continue
        s = _slot(ym.year, ym.month)
        s['taslak_count'] = int(row['taslak_count'] or 0)
        s['taslak_total'] = Decimal(row['taslak_total'] or 0).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        s['inceleme_count'] = int(row['inceleme_count'] or 0)
        s['onayli_count'] = int(row['onayli_count'] or 0)
        s['onayli_total'] = Decimal(row['onayli_total'] or 0).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)

    for row in (
        missing_qs.annotate(ym=TruncMonth('session_date'))
        .values('ym')
        .annotate(c=Count('id'))
    ):
        ym = row['ym']
        if not ym:
            continue
        _slot(ym.year, ym.month)['missing_count'] = int(row['c'] or 0)

    out = []
    for (y, m), item in sorted(buckets.items(), reverse=True):
        if exclude_yil and exclude_ay and y == exclude_yil and m == exclude_ay:
            continue
        action_total = (
            item['taslak_count']
            + item['inceleme_count']
            + item['onayli_count']
            + item['missing_count']
        )
        if action_total <= 0:
            continue
        out.append({
            **item,
            'taslak_total': float(item['taslak_total']),
            'onayli_total': float(item['onayli_total']),
        })
    return out


@transaction.atomic
def sync_hakedis_for_oturum(oturum: BirebirDersOturumu, *, force: bool = False) -> Optional[BirebirHakedis]:
    """
    Yoklama sonrası çağrılır.
    Ücretlenebilir durumdaysa TASLAK hakediş oluştur/güncelle;
    değilse henüz bordroya işlenmemiş hakedişi iptal et.
    """
    existing = BirebirHakedis.objects.select_for_update().filter(oturum=oturum).first()
    if existing and (existing.manuel_iptal or existing.durum in (
        HakedisDurumu.ONAYLANDI, HakedisDurumu.BORDOYA_ISLENDI,
    )):
        return existing

    attended = oturum.durum in (OturumDurumu.ISLENDI, OturumDurumu.ONLINE)
    if not attended:
        if existing:
            existing.durum = HakedisDurumu.IPTAL
            existing.aciklama = 'Yoklama durumu ücretlendirmeye uygun değil.'
            existing.save(update_fields=['durum', 'aciklama', 'updated_at'])
        return existing
    # Olağan yoklama tekrarında tarihsel tarife kaydını koru. Durum değişince
    # (örneğin yüz yüze dersten çevrimiçi derse) kural yeniden değerlendirilir.
    if not force and existing and existing.durum == HakedisDurumu.TASLAK and (
        not existing.hesap_detayi or existing.hesap_detayi.get('oturum_durumu') == oturum.durum
    ):
        return existing

    sonuc = evaluate(oturum)
    state = HakedisDurumu.TASLAK if sonuc.payable else (
        HakedisDurumu.INCELEME if sonuc.inceleme else HakedisDurumu.UCRETSIZ
    )
    row = existing or BirebirHakedis(oturum=oturum)
    row.ogretmen_id = oturum.ogretmen_id
    row.ders_id = oturum.ders_id
    row.tarih = oturum.session_date
    row.sure_dk = sonuc.sure_dk
    row.birim_ucret = sonuc.birim_ucret
    row.tutar = sonuc.tutar
    row.aciklama = sonuc.reason
    row.durum = state
    row.hesap_detayi = {**(sonuc.detay or {}), 'oturum_durumu': oturum.durum}
    row.save()
    return row


def record_action(row, action, *, user_id=None, reason=''):
    row.islem_gecmisi = [
        *row.islem_gecmisi,
        {'islem': action, 'kullanici_id': user_id, 'zaman': timezone.now().isoformat(), 'gerekce': reason},
    ]


@transaction.atomic
def recalculate_for_session(oturum_id, *, kurum_id, sube_id, egitim_yili_id=None, user_id=None):
    qs = BirebirDersOturumu.objects.select_for_update().filter(
        pk=oturum_id, kurum_id=kurum_id, sube_id=sube_id, is_active=True,
        durum__in=(OturumDurumu.ISLENDI, OturumDurumu.ONLINE),
    )
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    oturum = qs.first()
    if not oturum:
        raise OzelDersError('Tamamlanmış ders bulunamadı.', 'not_found', 404)
    existing = BirebirHakedis.objects.filter(oturum=oturum).first()
    if existing and existing.durum not in (HakedisDurumu.INCELEME, HakedisDurumu.UCRETSIZ, HakedisDurumu.TASLAK):
        raise OzelDersError('Bu kayıt yeniden hesaplamaya açık değil.', 'locked')
    row = sync_hakedis_for_oturum(oturum, force=True)
    record_action(row, 'Yeniden hesaplandı', user_id=user_id)
    row.save(update_fields=['islem_gecmisi', 'updated_at'])
    return row


def _lock_entitlement_session(hakedis_id, kurum_id, sube_id):
    # Yoklama da önce oturumu kilitler; onay ve yoklama aynı sırayı kullanır.
    ids = BirebirHakedis.objects.filter(
        pk=hakedis_id, oturum__kurum_id=kurum_id, oturum__sube_id=sube_id,
    ).values_list('oturum_id', flat=True)
    list(BirebirDersOturumu.objects.select_for_update().filter(pk__in=ids))


@transaction.atomic
def approve_hakedis(hakedis_id: int, *, kurum_id: int, sube_id: int, egitim_yili_id=None, user_id=None) -> BirebirHakedis:
    _lock_entitlement_session(hakedis_id, kurum_id, sube_id)
    try:
        h = BirebirHakedis.objects.select_for_update(of=('self',)).select_related('oturum', 'ogretmen', 'ders').get(
            pk=hakedis_id,
            oturum__kurum_id=kurum_id,
            oturum__sube_id=sube_id,
        )
    except BirebirHakedis.DoesNotExist:
        raise OzelDersError('Hakediş bulunamadı.', 'not_found', 404)

    if egitim_yili_id and h.oturum.egitim_yili_id != egitim_yili_id:
        raise OzelDersError('Hakediş seçili eğitim yılına ait değil.', 'not_found', 404)

    if h.durum == HakedisDurumu.BORDOYA_ISLENDI:
        raise OzelDersError('Bordroya işlenmiş hakediş onaylanamaz.', 'locked')
    if h.durum == HakedisDurumu.IPTAL:
        raise OzelDersError('İptal hakediş onaylanamaz.', 'cancelled')
    if h.tutar <= 0:
        raise OzelDersError('Sıfır tutarlı hakediş onaylanamaz.', 'zero_amount')

    if h.durum == HakedisDurumu.ONAYLANDI:
        return h
    if h.durum != HakedisDurumu.TASLAK:
        raise OzelDersError('Yalnız taslak kayıt onaylanabilir.', 'invalid_state')
    if not h.oturum.is_active or h.oturum.durum not in (OturumDurumu.ISLENDI, OturumDurumu.ONLINE):
        raise OzelDersError('Dersin yoklama durumu onaya uygun değil.', 'attendance')
    if not h.ogretmen.aktif_mi:
        raise OzelDersError(f'{h.ogretmen.tam_ad} — Personel pasif.', 'inactive_teacher')
    h.durum = HakedisDurumu.ONAYLANDI
    record_action(h, 'Onaylandı', user_id=user_id)
    h.save(update_fields=['durum', 'islem_gecmisi', 'updated_at'])
    return h


@transaction.atomic
def cancel_hakedis(hakedis_id: int, *, kurum_id: int, sube_id: int, egitim_yili_id=None, user_id=None, reason='', undo=False, restore=False) -> BirebirHakedis:
    _lock_entitlement_session(hakedis_id, kurum_id, sube_id)
    try:
        h = BirebirHakedis.objects.select_for_update(of=('self',)).select_related('oturum').get(
            pk=hakedis_id,
            oturum__kurum_id=kurum_id,
            oturum__sube_id=sube_id,
        )
    except BirebirHakedis.DoesNotExist:
        raise OzelDersError('Hakediş bulunamadı.', 'not_found', 404)

    if egitim_yili_id and h.oturum.egitim_yili_id != egitim_yili_id:
        raise OzelDersError('Hakediş seçili eğitim yılına ait değil.', 'not_found', 404)
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 500:
        raise OzelDersError('1–500 karakterlik işlem gerekçesi girin.', 'reason')
    if restore:
        if h.durum != HakedisDurumu.IPTAL or not h.manuel_iptal:
            raise OzelDersError('Yalnız manuel iptal edilen kayıt geri açılabilir.', 'locked')
        if h.oturum.durum not in (OturumDurumu.ISLENDI, OturumDurumu.ONLINE) or not h.oturum.is_active:
            raise OzelDersError('Yoklama ücretlendirmeye uygun olmadığı için kayıt geri açılamaz.', 'attendance')
        h.manuel_iptal = False
        # Eski tutarı yalnızca bilinen bir tarife kaydı varsa koru.
        h.durum = HakedisDurumu.TASLAK if h.hesap_detayi.get('ucret_tipi') and h.tutar > 0 else HakedisDurumu.INCELEME
        action = 'İptal geri alındı'
    elif undo:
        if h.durum != HakedisDurumu.ONAYLANDI:
            raise OzelDersError('Yalnız onaylı hakedişin onayı geri alınabilir.', 'locked')
        h.durum = HakedisDurumu.TASLAK
        action = 'Onay geri alındı'
    else:
        if h.durum not in (HakedisDurumu.TASLAK, HakedisDurumu.ONAYLANDI):
            raise OzelDersError('Yalnız taslak veya onaylı hakediş iptal edilebilir.', 'locked')
        h.durum = HakedisDurumu.IPTAL
        h.manuel_iptal = True
        action = 'İptal edildi'
    record_action(h, action, user_id=user_id, reason=reason.strip())
    h.save(update_fields=['durum', 'manuel_iptal', 'islem_gecmisi', 'updated_at'])
    return h


def list_hakedis(
    *,
    kurum_id: int,
    sube_id: int,
    durum: Optional[str] = None,
    ogretmen_id: Optional[int] = None,
    yil: Optional[int] = None,
    ay: Optional[int] = None,
    egitim_yili_id=None,
    include_missing=False,
    include_history=True,
) -> list[dict]:
    qs = BirebirHakedis.objects.filter(
        oturum__kurum_id=kurum_id,
        oturum__sube_id=sube_id,
    ).select_related('ogretmen', 'ders', 'oturum', 'oturum__ogrenci', 'aylik_hakedis')
    if egitim_yili_id:
        qs = qs.filter(oturum__egitim_yili_id=egitim_yili_id)
    if durum:
        qs = qs.filter(durum=durum)
    if ogretmen_id:
        qs = qs.filter(ogretmen_id=ogretmen_id)
    if yil and ay:
        start = date(yil, ay, 1)
        end = date(yil + (ay == 12), 1 if ay == 12 else ay + 1, 1)
        qs = qs.filter(tarih__gte=start, tarih__lt=end)
    elif yil:
        qs = qs.filter(tarih__year=yil)
    elif ay:
        qs = qs.filter(tarih__month=ay)
    if not include_history:
        qs = qs.defer('islem_gecmisi')
    rows = [serialize_hakedis(h, include_history=include_history) for h in qs]
    if include_missing and yil and ay and durum in (None, '', HakedisDurumu.INCELEME):
        missing = BirebirDersOturumu.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, session_date__gte=start, session_date__lt=end,
            is_active=True, hakedis__isnull=True, durum__in=(OturumDurumu.ISLENDI, OturumDurumu.ONLINE),
        ).select_related('ogretmen', 'ders', 'ogrenci')
        if egitim_yili_id:
            missing = missing.filter(egitim_yili_id=egitim_yili_id)
        if ogretmen_id:
            missing = missing.filter(ogretmen_id=ogretmen_id)
        for oturum in missing:
            rows.append(serialize_hakedis(BirebirHakedis(
                oturum=oturum, ogretmen=oturum.ogretmen, ders=oturum.ders,
                tarih=oturum.session_date, sure_dk=oturum.duration_minutes(),
                durum=HakedisDurumu.INCELEME, aciklama='Geçmiş oturum için kayıt yok. Tarife doğrulanmalı.',
            )))
    sorted_rows = sorted(rows, key=lambda row: (row['tarih'], row['start_time'] or '', row['id']), reverse=True)
    if include_history:
        resolve_history_actors(sorted_rows)
    return sorted_rows


@transaction.atomic
def bulk_recalculate_month(
    *,
    kurum_id: int,
    sube_id: int,
    yil: int,
    ay: int,
    ogretmen_id: Optional[int] = None,
    egitim_yili_id=None,
    user_id=None,
    include_all_open: bool = False,
) -> dict:
    """Seçili ayda açık hakediş oturumlarını topluca yeniden hesaplar.

    - include_all_open=False (varsayılan): eksik ve INCELEME oturumlar.
    - include_all_open=True: eksik, INCELEME, UCRETSIZ ve TASLAK oturumlar (ONAYLANDI/BORDOYA_ISLENDI/IPTAL kilitlidir).
    """
    from collections import defaultdict
    from django.db.models import Q

    start = date(yil, ay, 1)
    end = date(yil + (ay == 12), 1 if ay == 12 else ay + 1, 1)

    target_statuses = (
        (HakedisDurumu.INCELEME, HakedisDurumu.UCRETSIZ, HakedisDurumu.TASLAK)
        if include_all_open
        else (HakedisDurumu.INCELEME,)
    )
    oturum_qs = (
        BirebirDersOturumu.objects.select_for_update(of=('self',))
        .filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            session_date__gte=start,
            session_date__lt=end,
            is_active=True,
            durum__in=(OturumDurumu.ISLENDI, OturumDurumu.ONLINE),
        )
        .filter(Q(hakedis__isnull=True) | Q(hakedis__durum__in=target_statuses))
        .select_related('ogretmen', 'ders')
        .order_by('session_date', 'start_time')
    )
    if egitim_yili_id:
        oturum_qs = oturum_qs.filter(egitim_yili_id=egitim_yili_id)
    if ogretmen_id:
        oturum_qs = oturum_qs.filter(ogretmen_id=ogretmen_id)

    oturumlar = list(oturum_qs)
    resolved_count = 0
    still_review_count = 0
    free_count = 0
    gap_buckets: dict[tuple[int, str, str], int] = defaultdict(int)

    for oturum in oturumlar:
        row = sync_hakedis_for_oturum(oturum, force=include_all_open)
        if not row:
            continue
        record_action(row, 'Toplu yeniden hesaplandı', user_id=user_id)
        row.save(update_fields=['islem_gecmisi', 'updated_at'])
        if row.durum == HakedisDurumu.TASLAK:
            resolved_count += 1
        elif row.durum == HakedisDurumu.UCRETSIZ:
            free_count += 1
        elif row.durum == HakedisDurumu.INCELEME:
            still_review_count += 1
            t_name = getattr(oturum.ogretmen, 'tam_ad', None) or f'Öğretmen #{oturum.ogretmen_id}'
            gap_buckets[(oturum.ogretmen_id, t_name, row.aciklama or 'Tarife / sözleşme eksik')] += 1

    gap_summary = sorted(
        [
            {
                'ogretmen_id': tid,
                'ogretmen_ad': tname,
                'reason': reason,
                'count': cnt,
            }
            for (tid, tname, reason), cnt in gap_buckets.items()
        ],
        key=lambda x: (-x['count'], x['ogretmen_ad']),
    )

    return {
        'total_checked': len(oturumlar),
        'resolved_count': resolved_count,
        'still_review_count': still_review_count,
        'free_count': free_count,
        'gap_summary': gap_summary,
    }
