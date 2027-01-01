"""Avans yönetimi, yıllık maliyet raporu ve personel ödeme geçmişi uçları."""
from apps.personel.interfaces.sozlesme_api.common import *  # noqa: F401,F403

from apps.personel.interfaces.sozlesme_api.common import (
    _AY_ADLARI, _aktif_sube_ctx, _ay_adi, _brans_gorev, _ctx, _dec, _guard_contract,
    _guard_contract_update, _parse_int, _parse_json_dict, _personel_iban_fields,
    _reject_if_other_sube, _serialize_avans, _serialize_hakedis,
    _serialize_hakedis_list, _serialize_sozlesme, logger,
)

@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_rapor_yillik(request):
    """Personel maliyet raporu.

    Eğitim yılı (Eylül–Ağustos) içinde yıllık, dönem veya seçili aylar.
    `yil` tek başına gelirse eski takvim yılı kırılımı korunur.
    """
    from apps.egitim_yili.domain.models import EgitimYili
    from apps.personel.application.rapor_donem import (
        AY_KISA, DONEM_AD, resolve_rapor_aylari,
    )

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    kurum_id = ctx['kurum_id']
    header_ey = ctx['egitim_yili_id']

    ey = None
    ey_param = request.GET.get('egitim_yili_id')
    kapsam = (request.GET.get('kapsam') or '').strip().lower()
    if ey_param or kapsam:
        try:
            ey_id = _parse_int(ey_param, 'Eğitim yılı') if ey_param else header_ey
        except ValueError:
            return JsonResponse({'success': False, 'error': 'Eğitim yılı geçersiz.'}, status=400)
        ey = EgitimYili.objects.filter(pk=ey_id).first() if ey_id else None
        if not ey:
            return JsonResponse({'success': False, 'error': 'Eğitim yılı bulunamadı.'}, status=404)
        try:
            ay_ciftleri = resolve_rapor_aylari(
                baslangic_yil=ey.baslangic_yil,
                bitis_yil=ey.bitis_yil,
                kapsam=kapsam or 'yillik',
                donem=request.GET.get('donem'),
                aylar_param=request.GET.get('aylar'),
            )
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        kapsam = kapsam or 'yillik'
    else:
        try:
            yil = _parse_int(request.GET.get('yil', date.today().year), 'Yıl')
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        ay_ciftleri = [(yil, m) for m in range(1, 13)]
        kapsam = 'yillik'

    qs = AylikHakedis.objects.filter(
        sozlesme__kurum_id=kurum_id,
        sozlesme__sube_id=ctx['sube_id'],
    ).exclude(durum=HakedisDurumu.IPTAL)
    if ey:
        qs = qs.filter(sozlesme__egitim_yili_id=ey.id)
    elif header_ey:
        qs = qs.filter(sozlesme__egitim_yili_id=header_ey)
    ay_q = Q()
    for yil_i, ay_i in ay_ciftleri:
        ay_q |= Q(yil=yil_i, ay=ay_i)
    qs = qs.filter(ay_q)

    def _ay_satiri(yil_i, ay_i, ay_qs):
        agg = ay_qs.aggregate(
            brut=Sum('brut_toplam'),
            net=Sum('net_hakedis'),
            ders_saat=Sum('toplam_ders_saati'),
            ders_ucret=Sum('ders_ucreti_toplam'),
            sabit_maas=Sum('sabit_maas'),
            prim=Sum('prim'),
            fazla_mesai=Sum('fazla_mesai'),
            ek_odeme=Sum('ek_odeme'),
            ozel_ders=Sum('ozel_ders_hakedis_toplam'),
            avans=Sum('avans'),
            kesinti=Sum('kesintiler'),
        )
        return {
            'yil': yil_i,
            'ay': ay_i,
            'ay_adi': _ay_adi(ay_i),
            'etiket': AY_KISA.get(ay_i, str(ay_i)),
            'personel_sayisi': ay_qs.values('sozlesme__personel_id').distinct().count(),
            'brut_toplam': float(agg['brut'] or 0),
            'net_toplam': float(agg['net'] or 0),
            'ders_saat_toplam': float(agg['ders_saat'] or 0),
            'ders_ucret_toplam': float(agg['ders_ucret'] or 0),
            'sabit_maas_toplam': float(agg['sabit_maas'] or 0),
            'prim_toplam': float(agg['prim'] or 0),
            'fazla_mesai_toplam': float(agg['fazla_mesai'] or 0),
            'ek_odeme_toplam': float(agg['ek_odeme'] or 0),
            'ozel_ders_toplam': float(agg['ozel_ders'] or 0),
            'avans_toplam': float(agg['avans'] or 0),
            'kesinti_toplam': float(agg['kesinti'] or 0),
        }

    aylik = [_ay_satiri(yil_i, ay_i, qs.filter(yil=yil_i, ay=ay_i)) for yil_i, ay_i in ay_ciftleri]

    # Yıl genel toplamı
    genel = qs.aggregate(
        brut=Sum('brut_toplam'),
        net=Sum('net_hakedis'),
        ders_saat=Sum('toplam_ders_saati'),
    )

    # Tür bazlı dağılım
    tur_dagilimi = list(
        qs.values(tur=F('sozlesme__sozlesme_turu'))
        .annotate(
            toplam_brut=Sum('brut_toplam'),
            toplam_net=Sum('net_hakedis'),
            kisi_sayisi=Count('sozlesme__personel_id', distinct=True),
        )
        .order_by('tur')
    )
    for t in tur_dagilimi:
        t['toplam_brut'] = float(t['toplam_brut'] or 0)
        t['toplam_net'] = float(t['toplam_net'] or 0)

    # Durum dağılımı (ödeme durumu)
    durum_dagilimi = list(
        qs.values('durum')
        .annotate(sayi=Count('id'), toplam=Sum('net_hakedis'))
        .order_by('durum')
    )
    for d in durum_dagilimi:
        d['toplam'] = float(d['toplam'] or 0)

    donem_anahtar = (request.GET.get('donem') or '').strip().lower() if kapsam == 'donem' else ''
    ilk = aylik[0] if aylik else None
    son = aylik[-1] if aylik else None
    if ilk and son and (ilk['yil'], ilk['ay']) != (son['yil'], son['ay']):
        aralik = f"{ilk['ay_adi']} {ilk['yil']} – {son['ay_adi']} {son['yil']}"
    elif ilk:
        aralik = f"{ilk['ay_adi']} {ilk['yil']}"
    else:
        aralik = ''

    return JsonResponse({
        'success': True,
        'data': {
            'yil': ay_ciftleri[0][0] if ay_ciftleri else date.today().year,
            'egitim_yili_id': ey.id if ey else None,
            'egitim_yili': ey.yil_str if ey else '',
            'kapsam': kapsam,
            'donem': donem_anahtar or None,
            'donem_adi': DONEM_AD.get(donem_anahtar, ''),
            'aralik': aralik,
            'ay_sayisi': len(aylik),
            'aylik': aylik,
            'genel_brut': float(genel['brut'] or 0),
            'genel_net': float(genel['net'] or 0),
            'genel_ders_saat': float(genel['ders_saat'] or 0),
            'genel_kisi': qs.values('sozlesme__personel_id').distinct().count(),
            'tur_dagilimi': tur_dagilimi,
            'durum_dagilimi': durum_dagilimi,
        },
    })

@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'POST'])
def api_avans_list_create(request):
    """Avans kayıtlarını listele veya yeni oluştur."""
    svc = AvansService()
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    kurum_id = ctx['kurum_id']

    if request.method == 'GET':
        sozlesme_id = request.GET.get('sozlesme_id')
        personel_id = request.GET.get('personel_id')
        yil = request.GET.get('yil')
        ay = request.GET.get('ay')

        try:
            if sozlesme_id and yil and ay:
                qs = svc.list_for_hakedis(
                    _parse_int(sozlesme_id, 'Sözleşme kimliği'),
                    _parse_int(yil, 'Yıl'),
                    _parse_int(ay, 'Ay'),
                )
            elif sozlesme_id:
                qs = svc.list_for_sozlesme(_parse_int(sozlesme_id, 'Sözleşme kimliği'))
            elif personel_id:
                qs = svc.list_for_personel(_parse_int(personel_id, 'Personel kimliği'), kurum_id)
            else:
                from apps.personel.domain.sozlesme_models import AvansKaydi as AK
                qs = AK.objects.select_related(
                    'sozlesme', 'sozlesme__personel', 'olusturan',
                ).filter(sozlesme__kurum_id=kurum_id).order_by('-tarih')
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)

        qs = qs.filter(sozlesme__kurum_id=ctx['kurum_id'], sozlesme__sube_id=ctx['sube_id'])
        rows = list(qs)
        from apps.personel.domain.sozlesme_models import AylikHakedis, HakedisDurumu
        soz_ids = {a.sozlesme_id for a in rows}
        status_map: dict[tuple[int, int, int], tuple[str, str]] = {}
        if soz_ids:
            for hk in AylikHakedis.objects.filter(sozlesme_id__in=soz_ids).only(
                'sozlesme_id', 'yil', 'ay', 'durum',
            ):
                status_map[(hk.sozlesme_id, hk.yil, hk.ay)] = (hk.durum, hk.get_durum_display())
        grup_locked: dict[str, bool] = {}
        for a in rows:
            st = status_map.get((a.sozlesme_id, a.mahsup_yil, a.mahsup_ay))
            if st and st[0] != HakedisDurumu.HESAPLANDI:
                grup_locked[str(a.grup_id)] = True
        serialized = []
        for a in rows:
            item = _serialize_avans(a)
            st = status_map.get((a.sozlesme_id, a.mahsup_yil, a.mahsup_ay))
            item['mahsup_durum'] = st[0] if st else None
            item['mahsup_durum_display'] = st[1] if st else ''
            item['mahsup_kilitli'] = bool(grup_locked.get(str(a.grup_id), False))
            serialized.append(item)
        return JsonResponse({
            'success': True,
            'data': serialized,
        })

    # POST — oluştur
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err
    try:
        soz_id = _parse_int(body.get('sozlesme_id'), 'Sözleşme kimliği')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    sozlesme = PersonelSozlesme.objects.filter(pk=soz_id).first()
    if not sozlesme or sozlesme.kurum_id != ctx['kurum_id'] or sozlesme.sube_id != ctx['sube_id']:
        return JsonResponse(
            {'success': False, 'error': 'Avans yalnızca seçili şubenin sözleşmesine yazılabilir.'},
            status=400,
        )

    data = {
        'sozlesme_id': sozlesme.id,
        'grup_id': body.get('avans_grup_id'),
        'tarih': body.get('tarih'),
        'tutar': _dec(body.get('tutar'), '0'),
        'aciklama': body.get('aciklama', ''),
        'mahsup_yil': body.get('mahsup_yil'),
        'mahsup_ay': body.get('mahsup_ay'),
    }
    if hasattr(request, 'user') and request.user.is_authenticated:
        data['olusturan'] = request.user

    from apps.finans.application.finans_v2.audit import get_client_ip
    from apps.personel.application.payroll_finance_service import create_avans_plan_with_finance

    try:
        kayitlar = create_avans_plan_with_finance(
            ctx,
            data,
            taksit_sayisi=body.get('taksit_sayisi', 1),
            body=body,
            user=request.user,
            ip_adresi=get_client_ip(request),
        )
        return JsonResponse({
            'success': True,
            'data': {
                'adet': len(kayitlar),
                'kayitlar': [_serialize_avans(a) for a in kayitlar],
            },
        }, status=201)
    except PermissionError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=403)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    except Exception:
        logger.exception('Avans oluşturma hatası.')
        return JsonResponse({'success': False, 'error': 'Avans kaydı oluşturulamadı.'}, status=400)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_avans_iptal(request, pk):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    existing = AvansKaydi.objects.filter(pk=pk).first()
    if not existing:
        return JsonResponse({'success': False, 'error': 'Avans kaydı bulunamadı.'}, status=404)
    blocked = _guard_contract(request, existing.sozlesme_id)
    if blocked:
        return blocked

    from apps.finans.application.finans_v2.audit import get_client_ip
    from apps.personel.application.payroll_finance_service import cancel_avans_group

    try:
        result = cancel_avans_group(
            ctx,
            pk,
            user=request.user,
            ip_adresi=get_client_ip(request),
        )
    except PermissionError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=403)
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    return JsonResponse({'success': True, 'data': result})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'PUT', 'DELETE'])
def api_avans_detail(request, pk):
    existing = AvansKaydi.objects.filter(pk=pk).first()
    if not existing:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    blocked = _guard_contract(request, existing.sozlesme_id)
    if blocked:
        return blocked
    svc = AvansService()

    if request.method == 'GET':
        avans = svc.get(pk)
        if not avans:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        return JsonResponse({'success': True, 'data': _serialize_avans(avans)})

    if request.method == 'PUT':
        body, json_err = _parse_json_dict(request)
        if json_err:
            return json_err

        data = {}
        try:
            if 'tarih' in body:
                data['tarih'] = body['tarih']
            if 'tutar' in body:
                data['tutar'] = _dec(body['tutar'])
            if 'aciklama' in body:
                data['aciklama'] = body['aciklama']
            if 'mahsup_yil' in body:
                data['mahsup_yil'] = _parse_int(body['mahsup_yil'], 'Mahsup yılı')
            if 'mahsup_ay' in body:
                data['mahsup_ay'] = _parse_int(body['mahsup_ay'], 'Mahsup ayı')
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)

        updated, err = svc.update(pk, data, user=request.user)
        if err:
            return JsonResponse({'success': False, 'error': err}, status=400)
        return JsonResponse({'success': True, 'data': _serialize_avans(updated)})

    # DELETE
    ok, err = svc.delete(pk, user=request.user)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True}, status=204)

def _load_personel_contracts_for_ctx(personel_id, ctx):
    return list(
        PersonelSozlesme.objects.filter(
            personel_id=personel_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ctx['egitim_yili_id'],
        )
        .select_related('sube', 'gorevlendirme__brans', 'gorevlendirme__rol')
        .order_by('-baslangic_tarihi', '-id')
    )


def _load_personel_odeme_gecmisi(request, personel_id):
    """Seçili şube ve eğitim yılındaki ödeme geçmişi."""
    from apps.personel.domain.models import Personel
    from apps.personel.interfaces.sube_context import personel_visible_in_sube

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return None, err
    kurum_id = ctx['kurum_id']
    sube_id = ctx['sube_id']
    ey_id = ctx['egitim_yili_id']

    personel = Personel.objects.select_related('sube', 'kurum').filter(pk=personel_id, kurum_id=kurum_id).first()
    if not personel:
        return None, JsonResponse({'success': False, 'error': 'Personel bulunamadı.'}, status=404)

    contracts = PersonelSozlesme.objects.filter(
        personel_id=personel_id, kurum_id=kurum_id, sube_id=sube_id, egitim_yili_id=ey_id,
    )
    if not personel_visible_in_sube(personel, sube_id, ey_id) and not contracts.exists():
        return None, JsonResponse({'success': False, 'error': 'Personel bulunamadı.'}, status=404)

    hakedisler = list(
        AylikHakedis.objects.filter(sozlesme__in=contracts)
        .exclude(durum=HakedisDurumu.IPTAL)
        .select_related('sozlesme', 'sozlesme__personel', 'sozlesme__sube')
        .order_by('-yil', '-ay', '-id')
    )
    avanslar = list(AvansService().list_for_personel(personel_id, kurum_id).filter(
        sozlesme__sube_id=sube_id,
        sozlesme__egitim_yili_id=ey_id,
    ))
    return (ctx, personel, hakedisler, avanslar), None


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_personel_odeme_gecmisi(request, personel_id):
    from apps.personel.application.iban import normalize_tr_iban, validate_tr_iban
    from apps.personel.domain.models import PersonelGorevlendirme

    records, err = _load_personel_odeme_gecmisi(request, personel_id)
    if err:
        return err
    ctx, personel, hakedisler, avanslar = records
    contracts = _load_personel_contracts_for_ctx(personel_id, ctx)

    odenen = [h for h in hakedisler if h.durum == HakedisDurumu.ODENDI]
    bekleyen = [
        h for h in hakedisler
        if h.durum in (HakedisDurumu.HESAPLANDI, HakedisDurumu.ONAYLANDI) and h.net_hakedis > 0
    ]
    odenecek = sum((h.net_hakedis for h in bekleyen), Decimal('0'))

    hakedis_by_period = {(h.sozlesme_id, h.yil, h.ay): h for h in hakedisler}
    avans_rows = []
    for a in avanslar:
        item = _serialize_avans(a)
        hk = hakedis_by_period.get((a.sozlesme_id, a.mahsup_yil, a.mahsup_ay))
        item['mahsup_durum'] = hk.durum if hk else None
        item['mahsup_durum_display'] = hk.get_durum_display() if hk else ''
        item['mahsup_kilitli'] = bool(hk and hk.durum != HakedisDurumu.HESAPLANDI)
        avans_rows.append(item)

    sozlesme_rows = []
    primary_brans = ''
    primary_gorev = ''
    for c in contracts:
        c_brans, c_gorev = _brans_gorev(c)
        if c.durum == SozlesmeDurumu.AKTIF or (not primary_brans and not primary_gorev):
            primary_brans = primary_brans or c_brans
            primary_gorev = primary_gorev or c_gorev
        sozlesme_rows.append({
            'id': c.id,
            'sozlesme_no': c.sozlesme_no or '',
            'sozlesme_turu': c.sozlesme_turu,
            'sozlesme_turu_display': c.get_sozlesme_turu_display(),
            'durum': c.durum,
            'durum_display': c.get_durum_display(),
            'baslangic_tarihi': c.baslangic_tarihi.isoformat() if c.baslangic_tarihi else None,
            'bitis_tarihi': c.bitis_tarihi.isoformat() if c.bitis_tarihi else None,
            'net_maas': float(c.net_maas or 0),
            'ders_ucreti_aktif': bool(c.ders_ucreti_aktif),
            'ders_birim_ucret': float(c.ders_birim_ucret or 0),
            'ders_ucret_tipi': c.ders_ucret_tipi or '',
            'brans': c_brans,
            'gorev': c_gorev,
        })

    if not primary_brans and not primary_gorev:
        assign = (
            PersonelGorevlendirme.objects.filter(
                personel_id=personel.id,
                kurum_id=ctx['kurum_id'],
                egitim_yili_id=ctx['egitim_yili_id'],
                aktif_mi=True,
            )
            .filter(Q(gorev_sube_id=ctx['sube_id']) | Q(gorev_sube_id__isnull=True))
            .select_related('brans', 'rol')
            .first()
        )
        if assign:
            primary_brans = assign.brans.ad if assign.brans_id else ''
            primary_gorev = assign.rol.name if assign.rol_id else ''

    formatted_iban, iban_holder = _personel_iban_fields(personel)
    compact_iban = normalize_tr_iban(personel.iban or '')
    iban_valid = bool(compact_iban) and validate_tr_iban(compact_iban) is None

    toplam_avans_mahsup = sum((Decimal(h.avans or 0) for h in hakedisler), Decimal('0'))
    toplam_verilen_avans = sum((Decimal(a.tutar or 0) for a in avanslar), Decimal('0'))
    kalan_avans = max(Decimal('0'), toplam_verilen_avans - toplam_avans_mahsup)

    return JsonResponse({
        'success': True,
        'data': {
            'personel': {
                'id': personel.id,
                'ad': personel.ad,
                'soyad': personel.soyad,
                'tam_ad': personel.tam_ad,
                'fotograf': personel.fotograf.url if personel.fotograf else None,
                'aktif_mi': bool(personel.aktif_mi),
                'brans': primary_brans,
                'gorev': primary_gorev,
                'sube_ad': contracts[0].sube.ad if contracts and contracts[0].sube else (personel.sube.ad if personel.sube else ''),
                'iban': formatted_iban,
                'iban_sahibi': iban_holder,
                'eksik_iban': not iban_valid,
            },
            'sozlesmeler': sozlesme_rows,
            'hakedisler': _serialize_hakedis_list(hakedisler),
            'avanslar': avans_rows,
            'ozet': {
                'toplam_ay': len(hakedisler),
                'toplam_brut': float(sum((h.brut_toplam for h in hakedisler), Decimal('0'))),
                'toplam_net': float(sum((h.net_hakedis for h in hakedisler), Decimal('0'))),
                'toplam_ders_saat': float(sum((h.toplam_ders_saati for h in hakedisler), Decimal('0'))),
                'toplam_sabit_maas': float(sum((h.sabit_maas for h in hakedisler), Decimal('0'))),
                'toplam_ders_ucreti': float(sum((h.ders_ucreti_toplam for h in hakedisler), Decimal('0'))),
                'toplam_ozel_ders': float(sum((h.ozel_ders_hakedis_toplam for h in hakedisler), Decimal('0'))),
                'toplam_ek_kazanc': float(sum((h.prim + h.fazla_mesai + h.ek_odeme for h in hakedisler), Decimal('0'))),
                'toplam_kesinti': float(sum((h.kesintiler for h in hakedisler), Decimal('0'))),
                'toplam_avans': float(toplam_avans_mahsup),
                'toplam_verilen_avans': float(toplam_verilen_avans),
                'kalan_avans': float(kalan_avans),
                'toplam_odenen': float(sum((h.net_hakedis for h in odenen), Decimal('0'))),
                'toplam_odenecek': float(odenecek),
                'odenen_ay': len(odenen),
                'bekleyen_ay': len(bekleyen),
            },
        },
    })

