"""Personel sözleşmeleri API — ortak yardımcılar ve serileştiriciler."""
import json
import io
import logging
from datetime import date
from decimal import Decimal, InvalidOperation
from xml.sax.saxutils import escape

from django.http import JsonResponse, HttpResponse
from django.views.decorators.cache import never_cache
from django.views.decorators.http import require_http_methods
from django.utils.http import content_disposition_header
from django.contrib.auth.decorators import login_required
from shared.permissions import require_module_permission

from django.db import transaction
from django.db.models import Sum, Count, Min, Max, F, Q

from apps.personel.interfaces.sozlesme_serializers import (
    serialize_sozlesme,
    serialize_sozlesme_list_item,
    parse_sozlesme_body,
    parse_haftalik_calisma_gun,
)
from apps.personel.application.contract_calc_service import calc_ozet_metrikleri
from apps.personel.application.sozlesme_service import (
    SozlesmeService, HakedisService, AvansService, ContractRevisionConflict,
)
from apps.personel.domain.sozlesme_models import (
    PersonelSozlesme, DersUcretTanim, AylikHakedis, AvansKaydi,
    UcretDonemi, SozlesmeTuru, SozlesmeDurumu, UcretTipi, HakedisDurumu,
)

logger = logging.getLogger(__name__)


def _ctx(request):
    """Header'lardan kurum / egitim_yili context bilgisini oku."""
    kurum_id = request.headers.get('X-Kurum-ID') or request.session.get('active_kurum_id')
    ey_id = request.headers.get('X-EgitimYili-ID') or request.session.get('active_egitim_yili_id')
    kurum_id = int(kurum_id) if kurum_id else None
    ey_id = int(ey_id) if ey_id else None

    if not kurum_id:
        from apps.kurum.domain.models import Kurum
        k = Kurum.objects.filter(aktif_mi=True).first()
        kurum_id = k.id if k else None
    if not ey_id:
        from apps.egitim_yili.domain.models import EgitimYili
        e = EgitimYili.objects.filter(aktif_mi=True).first()
        ey_id = e.id if e else None

    return kurum_id, ey_id


def _aktif_sube_ctx(request):
    """Bordro uçları seçili şubenin sözleşmeleriyle sınırlıdır."""
    from apps.personel.interfaces.sube_context import mandatory_personel_context
    ctx, err = mandatory_personel_context(request)
    if err:
        return None, err
    return ctx, None


def _reject_if_other_sube(request, hakedis):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    if hakedis.sozlesme.sube_id != ctx['sube_id'] or hakedis.sozlesme.kurum_id != ctx['kurum_id']:
        return JsonResponse(
            {'success': False, 'error': 'Bu bordro seçili şubeye ait değil.'},
            status=403,
        )
    return None


def _parse_json_dict(request):
    try:
        body = json.loads(request.body)
    except (json.JSONDecodeError, TypeError, ValueError):
        return None, JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)
    if not isinstance(body, dict):
        return None, JsonResponse({'success': False, 'error': 'JSON nesnesi bekleniyor.'}, status=400)
    return body, None


def _parse_int(val, label='Parametre'):
    if isinstance(val, bool) or val in (None, ''):
        raise ValueError(f'{label} geçersiz.')
    try:
        return int(val)
    except (TypeError, ValueError) as exc:
        raise ValueError(f'{label} geçerli bir tam sayı olmalıdır.') from exc


def _guard_contract(request, contract_id):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    try:
        cid = _parse_int(contract_id, 'Sözleşme kimliği')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    contract = PersonelSozlesme.objects.filter(pk=cid).first()
    if contract is None:
        return JsonResponse({'success': False, 'error': 'Sözleşme bulunamadı.'}, status=404)
    if contract.kurum_id != ctx['kurum_id'] or contract.sube_id != ctx['sube_id']:
        return JsonResponse({'success': False, 'error': 'Sözleşmeye erişim yetkiniz yok.'}, status=403)
    return None


def _guard_contract_update(pk, data):
    """Yetkili nesnenin ilişkilerini değiştirerek kapsam dışına taşınmasını önler."""
    contract = PersonelSozlesme.objects.get(pk=pk)
    for key in ('personel_id', 'sube_id', 'kurum_id', 'egitim_yili_id'):
        if key in data and str(data[key]) != str(getattr(contract, key)):
            return JsonResponse({'success': False, 'error': 'Sözleşmenin personel/kurum/şube/yıl bağlantısı değiştirilemez.'}, status=403)
    if data.get('gorevlendirme_id'):
        from apps.personel.domain.models import PersonelGorevlendirme
        if not PersonelGorevlendirme.objects.filter(
            pk=data['gorevlendirme_id'], personel_id=contract.personel_id,
            kurum_id=contract.kurum_id, gorev_sube_id=contract.sube_id,
            egitim_yili_id=contract.egitim_yili_id,
        ).exists():
            return JsonResponse({'success': False, 'error': 'Görevlendirme sözleşmeyle eşleşmiyor.'}, status=403)
    return None


def _serialize_sozlesme(s):
    return serialize_sozlesme(s)


def _personel_iban_fields(person):
    """Bordro satırında havale için gösterilecek IBAN ve hesap sahibi."""
    from apps.personel.application.iban import format_tr_iban

    iban = format_tr_iban(getattr(person, 'iban', '') or '')
    if not iban:
        return '', ''
    ad = (getattr(person, 'iban_ad', '') or person.ad or '').strip()
    soyad = (getattr(person, 'iban_soyad', '') or person.soyad or '').strip()
    return iban, f'{ad} {soyad}'.strip()


def _load_payroll_enrichments(rows):
    """Bordro satırları için tek geçişli bekleyen özel ders ve planlanan ders saati bilgisi."""
    import calendar
    from datetime import timedelta
    from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
    from apps.ozel_ders.domain.models import BirebirDersOturumu, HakedisDurumu as BirebirDurum

    pending_by_key = {}
    planned_by_row = {}
    attended_by_row = {}
    future_avans_by_row = {}
    ozel_summary_by_row = {}
    if not rows:
        return pending_by_key, planned_by_row, attended_by_row, future_avans_by_row, ozel_summary_by_row

    # 1) Bekleyen özel dersler (şube + eğitim yılı + yıl + ay + öğretmen bazında toplu sorgu)
    periods = {(h.yil, h.ay) for h in rows}
    kurum_ids = {h.sozlesme.kurum_id for h in rows if h.sozlesme.kurum_id}
    sube_ids = {h.sozlesme.sube_id for h in rows if h.sozlesme.sube_id}
    ey_ids = {h.sozlesme.egitim_yili_id for h in rows if h.sozlesme.egitim_yili_id}
    personel_ids = {h.sozlesme.personel_id for h in rows}

    if kurum_ids and personel_ids and periods:
        from apps.ozel_ders.services.hakedis_service import get_hakedis_cutoff_map
        cutoff_map = get_hakedis_cutoff_map(kurum_ids, sube_ids)
        date_q = Q()
        for yil, ay in periods:
            m_start = date(yil, ay, 1)
            m_end = date(yil, ay, calendar.monthrange(yil, ay)[1])
            date_q |= Q(session_date__range=(m_start, m_end))
        sess_qs = BirebirDersOturumu.objects.filter(
            kurum_id__in=kurum_ids,
            ogretmen_id__in=personel_ids,
            is_active=True,
            durum__in=('ISLENDI', 'ONLINE'),
        ).filter(date_q)
        if sube_ids:
            sess_qs = sess_qs.filter(sube_id__in=sube_ids)
        if ey_ids:
            sess_qs = sess_qs.filter(egitim_yili_id__in=ey_ids)
        for s_row in sess_qs.values(
            'kurum_id', 'sube_id', 'egitim_yili_id', 'ogretmen_id', 'session_date', 'hakedis__durum', 'hakedis__tutar',
        ):
            d = s_row['session_date']
            cutoff = cutoff_map.get((s_row['kurum_id'], s_row['sube_id']))
            if cutoff and d < cutoff:
                continue
            h_durum = s_row['hakedis__durum']
            if h_durum in (BirebirDurum.BORDOYA_ISLENDI, BirebirDurum.IPTAL, BirebirDurum.UCRETSIZ):
                continue
            key = (s_row['sube_id'], s_row['egitim_yili_id'], s_row['ogretmen_id'], d.year, d.month)
            bucket = pending_by_key.setdefault(key, {
                'onayli_adet': 0, 'onayli_tutar': 0.0, 'taslak_adet': 0, 'inceleme_adet': 0,
            })
            if h_durum == BirebirDurum.ONAYLANDI:
                bucket['onayli_adet'] += 1
                bucket['onayli_tutar'] = round(bucket['onayli_tutar'] + float(s_row['hakedis__tutar'] or 0), 2)
            elif h_durum == BirebirDurum.INCELEME or h_durum is None:
                bucket['inceleme_adet'] += 1
            elif h_durum == BirebirDurum.TASLAK:
                bucket['taslak_adet'] += 1

    # 2) Planlanan ders saati önerisi (salt okunur — bordroyu otomatik değiştirmez)
    weekly_map = {}
    if kurum_ids and personel_ids and ey_ids:
        cell_qs = ProgramGridCell.objects.filter(
            ogretmen_id__in=personel_ids,
            sinif__kurum_id__in=kurum_ids,
            is_active=True,
            status=CellStatus.FILLED,
            schedule_version__is_active=True,
            schedule_version__egitim_yili_id__in=ey_ids,
        )
        if sube_ids:
            cell_qs = cell_qs.filter(sinif__sube_id__in=sube_ids)
        for c in cell_qs.values(
            'sinif__sube_id', 'schedule_version__egitim_yili_id', 'ogretmen_id', 'weekly_day__day_of_week',
        ).annotate(adet=Count('id')):
            dow = c['weekly_day__day_of_week']
            if dow is None:
                continue
            wkey = (c['sinif__sube_id'], c['schedule_version__egitim_yili_id'], c['ogretmen_id'])
            weekly_map.setdefault(wkey, {})[dow] = weekly_map.get(wkey, {}).get(dow, 0) + c['adet']

    for h in rows:
        c = h.sozlesme
        if c.sozlesme_turu == SozlesmeTuru.TAM_ZAMANLI and not c.ders_ucreti_aktif:
            planned_by_row[h.pk] = 0.0
            continue
        wkey = (c.sube_id, c.egitim_yili_id, c.personel_id)
        dow_counts = weekly_map.get(wkey)
        if not dow_counts:
            planned_by_row[h.pk] = 0.0
            continue
        m_start = date(h.yil, h.ay, 1)
        m_end = date(h.yil, h.ay, calendar.monthrange(h.yil, h.ay)[1])
        eff_start = max(m_start, c.baslangic_tarihi) if c.baslangic_tarihi else m_start
        eff_end = c.fesih_tarihi or c.bitis_tarihi
        eff_end = min(m_end, eff_end) if eff_end else m_end
        if eff_start > eff_end:
            planned_by_row[h.pk] = 0.0
            continue
        total_slots = 0
        cur = eff_start
        while cur <= eff_end:
            total_slots += dow_counts.get(cur.weekday(), 0)
            cur += timedelta(days=1)
        planned_by_row[h.pk] = float(total_slots)

    from apps.personel.infrastructure.sozlesme_repository import load_payable_attended_lesson_stats
    attended_by_row = {
        pk: {'units': float(stat['units']), 'has_marked': bool(stat['has_marked'])}
        for pk, stat in load_payable_attended_lesson_stats(rows).items()
    }

    # 3) Gelecek aylara mahsuplu avanslar (tek sorgu — N+1 yok)
    sozlesme_ids = {h.sozlesme_id for h in rows if h.sozlesme_id}
    avans_by_contract = {}
    if sozlesme_ids:
        for a_row in (
            AvansKaydi.objects
            .filter(sozlesme_id__in=sozlesme_ids)
            .values('sozlesme_id', 'mahsup_yil', 'mahsup_ay')
            .annotate(toplam=Sum('tutar'), adet=Count('id'))
            .order_by('mahsup_yil', 'mahsup_ay')
        ):
            avans_by_contract.setdefault(a_row['sozlesme_id'], []).append({
                'yil': a_row['mahsup_yil'],
                'ay': a_row['mahsup_ay'],
                'ay_display': _ay_adi(a_row['mahsup_ay']),
                'tutar': round(float(a_row['toplam'] or 0), 2),
                'adet': int(a_row['adet'] or 0),
            })

    for h in rows:
        entries = [
            item
            for item in avans_by_contract.get(h.sozlesme_id, ())
            if (item['yil'], item['ay']) > (h.yil, h.ay)
        ]
        total_future = round(sum(item['tutar'] for item in entries), 2)
        future_avans_by_row[h.pk] = (total_future, entries)

    # 4) Bordroya işlenen özel ders adedi ve birim ücret özeti (tek sorgu — N+1 yok)
    from apps.ozel_ders.domain.models import BirebirHakedis
    row_ids = [h.pk for h in rows if h.pk]
    if row_ids:
        for o_row in (
            BirebirHakedis.objects
            .filter(aylik_hakedis_id__in=row_ids, durum=BirebirDurum.BORDOYA_ISLENDI)
            .values('aylik_hakedis_id')
            .annotate(
                adet=Count('id'),
                min_ucret=Min('birim_ucret'),
                max_ucret=Max('birim_ucret'),
            )
        ):
            min_u = float(o_row['min_ucret']) if o_row['min_ucret'] is not None else 0.0
            max_u = float(o_row['max_ucret']) if o_row['max_ucret'] is not None else 0.0
            ozel_summary_by_row[o_row['aylik_hakedis_id']] = {
                'adet': int(o_row['adet'] or 0),
                'birim_ucret': round(min_u, 2) if min_u > 0 and abs(max_u - min_u) < 0.01 else None,
            }

    return pending_by_key, planned_by_row, attended_by_row, future_avans_by_row, ozel_summary_by_row


def _load_devreden(rows):
    """Önceki dönemlerden ödenmemiş (Hesaplandı/Onaylandı, net > 0) bordro tutarı.

    Kişi + kurum + şube bazlıdır; eski eğitim yılı veya feshedilmiş sözleşmeden
    kalan borcu da kapsar. Tek sorgu — N+1 yok.
    """
    result = {}
    rows = [h for h in rows if h.pk]
    if not rows:
        return result
    personel_ids = {h.sozlesme.personel_id for h in rows}
    kurum_ids = {h.sozlesme.kurum_id for h in rows}
    sube_ids = {h.sozlesme.sube_id for h in rows}
    max_period = max((h.yil, h.ay) for h in rows)
    open_by_key = {}
    for pid, kid, sid, yil, ay, net in AylikHakedis.objects.filter(
        sozlesme__personel_id__in=personel_ids,
        sozlesme__kurum_id__in=kurum_ids,
        sozlesme__sube_id__in=sube_ids,
        durum__in=(HakedisDurumu.HESAPLANDI, HakedisDurumu.ONAYLANDI),
        net_hakedis__gt=0,
        yil__lte=max_period[0],
    ).values_list(
        'sozlesme__personel_id', 'sozlesme__kurum_id', 'sozlesme__sube_id',
        'yil', 'ay', 'net_hakedis',
    ):
        open_by_key.setdefault((pid, kid, sid), []).append(((yil, ay), Decimal(net)))
    for h in rows:
        key = (h.sozlesme.personel_id, h.sozlesme.kurum_id, h.sozlesme.sube_id)
        earlier = [net for period, net in open_by_key.get(key, ()) if period < (h.yil, h.ay)]
        tutar = sum(earlier, Decimal('0'))
        result[h.pk] = (float(tutar.quantize(Decimal('0.01'))), len(earlier))
    return result


def _odeme_durumu(h):
    if h.durum == HakedisDurumu.ODENDI:
        return 'ODENDI', 'Ödendi'
    if h.durum == HakedisDurumu.IPTAL:
        return 'IPTAL', 'İptal'
    if Decimal(h.net_hakedis or 0) <= 0:
        return 'ODEME_YOK', 'Ödeme yok'
    return 'BEKLIYOR', 'Ödenmedi'


def _brans_gorev(sozlesme):
    gorevlendirme = getattr(sozlesme, 'gorevlendirme', None) if sozlesme.gorevlendirme_id else None
    brans = (sozlesme.brans_snapshot or '').strip()
    gorev = (sozlesme.gorev_snapshot or '').strip()
    if gorevlendirme is not None:
        if not brans and gorevlendirme.brans_id:
            brans = gorevlendirme.brans.ad
        if not gorev and gorevlendirme.rol_id:
            gorev = gorevlendirme.rol.name
    return brans, gorev


def _serialize_hakedis(h, odeme_hesaplari=None, enrich=None, devreden=None):
    """Hakediş → dict. Liste çağrıları hesap satırlarını ve ek özetleri önceden yükler."""
    import calendar
    if devreden is None:
        devreden = _load_devreden([h]).get(h.pk, (0.0, 0))
    if odeme_hesaplari is None:
        from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
        odeme_hesaplari = load_odeme_hesaplari([h]).get(h.pk, []) if h.finans_gider_id else []
    if enrich is None:
        pending_map, planned_map, attended_map, future_avans_map, ozel_map = _load_payroll_enrichments([h])
        pending = pending_map.get((h.sozlesme.sube_id, h.sozlesme.egitim_yili_id, h.sozlesme.personel_id, h.yil, h.ay))
        planned_hours = planned_map.get(h.pk, 0.0)
        attended_stat = attended_map.get(h.pk) or {'units': 0.0, 'has_marked': False}
        future_avans_total, future_avans_list = future_avans_map.get(h.pk, (0.0, []))
        ozel_summary = ozel_map.get(h.pk) or {'adet': 0, 'birim_ucret': None}
    else:
        pending, planned_hours, attended_stat, future_avans_total, future_avans_list, ozel_summary = enrich
    attended_hours = float(attended_stat.get('units') or 0)
    personel = h.sozlesme.personel
    personel_iban, personel_iban_sahibi = _personel_iban_fields(personel)
    m_start = date(h.yil, h.ay, 1)
    m_end = date(h.yil, h.ay, calendar.monthrange(h.yil, h.ay)[1])
    c_start = h.sozlesme.baslangic_tarihi
    c_end = h.sozlesme.fesih_tarihi or h.sozlesme.bitis_tarihi
    ay_ici_hareket = bool(
        (c_start and m_start < c_start <= m_end)
        or (c_end and m_start <= c_end < m_end)
    )
    brans, gorev = _brans_gorev(h.sozlesme)
    odeme_durumu, odeme_durumu_display = _odeme_durumu(h)
    net = float(h.net_hakedis)
    return {
        'id': h.id,
        'sozlesme_id': h.sozlesme_id,
        'personel_ad': personel.tam_ad,
        'personel_aktif': personel.aktif_mi,
        'personel_id': h.sozlesme.personel_id,
        'brans': brans,
        'gorev': gorev,
        'odeme_durumu': odeme_durumu,
        'odeme_durumu_display': odeme_durumu_display,
        'odenen_tutar': net if odeme_durumu == 'ODENDI' else 0.0,
        'kalan_tutar': net if odeme_durumu == 'BEKLIYOR' else 0.0,
        'devreden_tutar': devreden[0],
        'devreden_adet': devreden[1],
        'finans_bagli': bool(h.finans_gider_id),
        'updated_at': h.updated_at.isoformat() if getattr(h, 'updated_at', None) else None,
        'personel_iban': personel_iban,
        'personel_iban_sahibi': personel_iban_sahibi,
        'eksik_iban': not bool(personel_iban),
        'sozlesme_turu': h.sozlesme.sozlesme_turu,
        'sozlesme_turu_display': h.sozlesme.get_sozlesme_turu_display(),
        'baslangic_tarihi': c_start.isoformat() if c_start else None,
        'bitis_tarihi': h.sozlesme.bitis_tarihi.isoformat() if h.sozlesme.bitis_tarihi else None,
        'fesih_tarihi': h.sozlesme.fesih_tarihi.isoformat() if h.sozlesme.fesih_tarihi else None,
        'ay_ici_hareket': ay_ici_hareket,
        'yil': h.yil,
        'ay': h.ay,
        'ay_display': _ay_adi(h.ay),
        'sabit_maas': float(h.sabit_maas),
        'toplam_ders_saati': float(h.toplam_ders_saati),
        'yoklama_ders_saati': attended_hours,
        # En az bir yoklama kararı var mı (0 ücretli ders olsa da ders adedi yoklamadan gelir)
        'yoklama_isaretli': bool(attended_stat.get('has_marked')),
        'planlanan_ders_saati': planned_hours,
        'ders_basi_ucret': float(h.ders_basi_ucret),
        'ders_ucreti_toplam': float(h.ders_ucreti_toplam),
        'ozel_ders_hakedis_toplam': float(getattr(h, 'ozel_ders_hakedis_toplam', 0) or 0),
        'ozel_ders_adet': int(ozel_summary.get('adet') or 0),
        'ozel_ders_birim_ucret': ozel_summary.get('birim_ucret'),
        'bekleyen_ozel_ders': pending or {
            'onayli_adet': 0, 'onayli_tutar': 0.0, 'taslak_adet': 0, 'inceleme_adet': 0,
        },
        'prim': float(h.prim),
        'fazla_mesai': float(h.fazla_mesai),
        'ek_odeme': float(h.ek_odeme),
        'avans': float(h.avans),
        'gelecek_avans_toplam': future_avans_total,
        'gelecek_avans_ozet': future_avans_list,
        'kesintiler': float(h.kesintiler),
        'brut_toplam': float(h.brut_toplam),
        'net_hakedis': float(h.net_hakedis),
        'durum': h.durum,
        'durum_display': h.get_durum_display(),
        'odeme_tarihi': h.odeme_tarihi.isoformat() if h.odeme_tarihi else None,
        'finans_gider_id': h.finans_gider_id,
        'odeme_hesaplari': odeme_hesaplari,
        'notlar': h.notlar,
    }


def _serialize_hakedis_list(rows):
    from apps.personel.application.payroll_finance_service import load_odeme_hesaplari

    from django.db.models import prefetch_related_objects

    rows = list(rows)
    # Branş/görev ve sözleşme ilişkileri tek seferde (her çağıran select_related yapmayabilir).
    prefetch_related_objects(
        rows, 'sozlesme__personel', 'sozlesme__gorevlendirme__brans', 'sozlesme__gorevlendirme__rol',
    )
    hesaplar = load_odeme_hesaplari(rows)
    devreden_map = _load_devreden(rows)
    pending_map, planned_map, attended_map, future_avans_map, ozel_map = _load_payroll_enrichments(rows)
    return [
        _serialize_hakedis(
            h,
            hesaplar.get(h.pk, []),
            (
                pending_map.get((h.sozlesme.sube_id, h.sozlesme.egitim_yili_id, h.sozlesme.personel_id, h.yil, h.ay)),
                planned_map.get(h.pk, 0.0),
                attended_map.get(h.pk) or {'units': 0.0, 'has_marked': False},
                *future_avans_map.get(h.pk, (0.0, [])),
                ozel_map.get(h.pk) or {'adet': 0, 'birim_ucret': None},
            ),
            devreden_map.get(h.pk, (0.0, 0)),
        )
        for h in rows
    ]


_AY_ADLARI = {
    1: 'Ocak', 2: 'Şubat', 3: 'Mart', 4: 'Nisan',
    5: 'Mayıs', 6: 'Haziran', 7: 'Temmuz', 8: 'Ağustos',
    9: 'Eylül', 10: 'Ekim', 11: 'Kasım', 12: 'Aralık',
}

def _ay_adi(ay):
    return _AY_ADLARI.get(ay, str(ay))


def _dec(val, default='0.00'):
    try:
        return Decimal(str(val)) if val not in (None, '') else Decimal(default)
    except (InvalidOperation, ValueError):
        return Decimal(default)

def _serialize_avans(a):
    """AvansKaydi → dict"""
    return {
        'id': a.id,
        'sozlesme_id': a.sozlesme_id,
        'personel_ad': a.sozlesme.personel.tam_ad,
        'personel_id': a.sozlesme.personel_id,
        'tarih': a.tarih.isoformat(),
        'tutar': float(a.tutar),
        'aciklama': a.aciklama,
        'mahsup_yil': a.mahsup_yil,
        'mahsup_ay': a.mahsup_ay,
        'mahsup_ay_display': _ay_adi(a.mahsup_ay),
        'grup_id': str(a.grup_id),
        'finans_gider_id': a.finans_gider_id,
        'olusturan': a.olusturan.get_full_name() if a.olusturan else None,
        'created_at': a.created_at.isoformat() if a.created_at else None,
    }

