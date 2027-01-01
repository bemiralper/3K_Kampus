"""Aylık hakediş / bordro CRUD ve toplu onay/ödeme uçları."""
from apps.personel.interfaces.sozlesme_api.common import *  # noqa: F401,F403

from apps.personel.interfaces.sozlesme_api.common import (
    _AY_ADLARI, _aktif_sube_ctx, _ay_adi, _ctx, _dec, _guard_contract,
    _guard_contract_update, _parse_int, _parse_json_dict, _personel_iban_fields,
    _reject_if_other_sube, _serialize_avans, _serialize_hakedis,
    _serialize_hakedis_list, _serialize_sozlesme, logger,
)

def _strict_money(val, label):
    """Para/ders adedi girdisi — geçersiz metinleri sessizce sıfırlamak yerine reddeder."""
    from decimal import InvalidOperation
    if isinstance(val, bool):
        raise ValueError(f'{label} sayı olmalıdır.')
    if val in (None, ''):
        return Decimal('0.00')
    try:
        d = Decimal(str(val).strip().replace(',', '.'))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise ValueError(f'{label} geçerli bir sayı olmalıdır.') from exc
    if not d.is_finite():
        raise ValueError(f'{label} geçerli bir sayı olmalıdır.')
    return d


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'POST'])
def api_hakedis_list_create(request):
    svc = HakedisService()
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    if request.method == 'GET':
        try:
            yil = int(request.GET['yil']) if 'yil' in request.GET else None
            ay = int(request.GET['ay']) if 'ay' in request.GET else None
        except (TypeError, ValueError):
            return JsonResponse({'success': False, 'error': 'Bordro dönemi geçersiz.'}, status=400)
        if (yil is not None and not 1 <= yil <= 9999) or (ay is not None and not 1 <= ay <= 12):
            return JsonResponse({'success': False, 'error': 'Bordro dönemi geçersiz.'}, status=400)
        filters = {
            'durum': request.GET.get('durum', ''),
            'egitim_yili_id': ctx['egitim_yili_id'],
            'sube_id': ctx['sube_id'],
        }
        qs = svc.list(ctx['kurum_id'], yil, ay, filters)
        return JsonResponse({
            'success': True,
            'data': _serialize_hakedis_list(qs),
        })

    # POST — tekil oluştur
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    blocked = _guard_contract(request, body.get('sozlesme_id'))
    if blocked:
        return blocked

    try:
        sozlesme_id = _parse_int(body.get('sozlesme_id'), 'Sözleşme kimliği')
        yil = _parse_int(body.get('yil'), 'Yıl')
        ay = _parse_int(body.get('ay'), 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)

    data = {
        'sozlesme_id': sozlesme_id,
        'yil': yil,
        'ay': ay,
    }
    # Yalnız gönderilen elle girilebilir kalemler uygulanır; gönderilmeyen alan
    # sıfırlanmaz (önceden tüm kalemler 0 ile eziliyordu).
    try:
        for field, label in (
            ('toplam_ders_saati', 'Ders adedi'),
            ('prim', 'Prim'),
            ('fazla_mesai', 'Fazla mesai'),
            ('ek_odeme', 'Ek ödeme'),
            ('kesintiler', 'Kesintiler'),
        ):
            if field in body and body.get(field) not in (None, ''):
                data[field] = _strict_money(body.get(field), label)
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if 'notlar' in body:
        data['notlar'] = '' if body['notlar'] is None else str(body['notlar'])

    try:
        hakedis = svc.create(data, user=request.user)
        return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)}, status=201)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    except Exception:
        logger.exception('Hakediş oluşturma hatası.')
        return JsonResponse({'success': False, 'error': 'Hakediş oluşturulamadı.'}, status=400)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'PUT', 'DELETE'])
def api_hakedis_detail(request, pk):
    svc = HakedisService()

    if request.method == 'GET':
        h = svc.get(pk)
        if not h:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        blocked = _reject_if_other_sube(request, h)
        if blocked:
            return blocked
        return JsonResponse({'success': True, 'data': _serialize_hakedis(h)})

    if request.method == 'PUT':
        body, json_err = _parse_json_dict(request)
        if json_err:
            return json_err

        data = {}
        try:
            for field, label in (
                ('toplam_ders_saati', 'Ders adedi'),
                ('prim', 'Prim'),
                ('fazla_mesai', 'Fazla mesai'),
                ('ek_odeme', 'Ek ödeme'),
                ('kesintiler', 'Kesintiler'),
            ):
                if field in body:
                    data[field] = _strict_money(body[field], label)
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        if 'notlar' in body:
            data['notlar'] = '' if body['notlar'] is None else str(body['notlar'])

        existing = svc.get(pk)
        if not existing:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        blocked = _reject_if_other_sube(request, existing)
        if blocked:
            return blocked

        hakedis, err = svc.update(
            pk, data, user=request.user,
            aciklama=str(body.get('duzeltme_nedeni') or '')[:500],
        )
        if err:
            return JsonResponse({'success': False, 'error': err}, status=400)
        return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})

    # DELETE
    existing = svc.get(pk)
    if not existing:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, existing)
    if blocked:
        return blocked
    ok, err = svc.delete(pk, user=request.user)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True}, status=204)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_onayla(request, pk):
    svc = HakedisService()
    existing = svc.get(pk)
    if existing:
        blocked = _reject_if_other_sube(request, existing)
        if blocked:
            return blocked
    hakedis, err = svc.onayla(pk, user=request.user)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_onay_geri_al(request, pk):
    svc = HakedisService()
    existing = svc.get(pk)
    if not existing:
        return JsonResponse({'success': False, 'error': 'Hakediş bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, existing)
    if blocked:
        return blocked
    hakedis, err = svc.onay_geri_al(pk, user=request.user)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_odendi(request, pk):
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    odeme_tarihi = body.get('odeme_tarihi')
    if not odeme_tarihi:
        return JsonResponse({'success': False, 'error': '"odeme_tarihi" zorunlu.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    svc = HakedisService()
    existing = svc.get(pk)
    if existing:
        blocked = _reject_if_other_sube(request, existing)
        if blocked:
            return blocked

    from apps.finans.application.finans_v2.audit import get_client_ip
    from apps.personel.application.payroll_finance_service import (
        is_model_a_enabled,
        pay_hakedis_with_finance,
    )

    model_a_enabled = is_model_a_enabled()
    model_a_fields = {'odemeler', 'gider_kategorisi_id', 'skip_finans', 'skip_finans_nedeni'}
    if not model_a_enabled and model_a_fields.intersection(body):
        return JsonResponse({
            'success': False,
            'error': 'Model A finans entegrasyonu bu ortamda kapalıdır.',
        }, status=400)

    if model_a_enabled:
        try:
            hakedis = pay_hakedis_with_finance(
                ctx,
                pk,
                body,
                user=request.user,
                ip_adresi=get_client_ip(request),
            )
        except PermissionError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=403)
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})

    hakedis, err = svc.odendi_isaretle(pk, odeme_tarihi, user=request.user)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_odeme_iptal(request, pk):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    svc = HakedisService()
    existing = svc.get(pk)
    if not existing:
        return JsonResponse({'success': False, 'error': 'Hakediş bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, existing)
    if blocked:
        return blocked

    from apps.finans.application.finans_v2.audit import get_client_ip
    from apps.personel.application.payroll_finance_service import cancel_hakedis_payment

    try:
        hakedis = cancel_hakedis_payment(
            ctx,
            pk,
            user=request.user,
            ip_adresi=get_client_ip(request),
        )
    except PermissionError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=403)
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_ozel_ders_geri_al(request, pk):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    from apps.ozel_ders.services.bordro_bridge import unapply_from_open_bordro
    from apps.ozel_ders.services.errors import OzelDersError

    try:
        result = unapply_from_open_bordro(
            aylik_hakedis_id=pk,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            egitim_yili_id=ctx.get('egitim_yili_id'), user_id=request.user.pk,
        )
    except OzelDersError as exc:
        return JsonResponse(
            {'success': False, 'error': str(exc)},
            status=getattr(exc, 'status', 400),
        )
    return JsonResponse({'success': True, 'data': result})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_toplu_olustur(request):
    """Aktif sözleşmeler için belirtilen aya toplu hakediş oluştur."""
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    try:
        yil = _parse_int(body.get('yil'), 'Yıl')
        ay = _parse_int(body.get('ay'), 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if not (1 <= ay <= 12) or yil < 2020:
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)

    svc = HakedisService()
    try:
        created = svc.toplu_olustur(
            ctx['kurum_id'], ctx['egitim_yili_id'], yil, ay, sube_id=ctx['sube_id'], user=request.user,
        )
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    return JsonResponse({
        'success': True,
        'data': {
            'olusturulan': len(created),
            'hakedisler': _serialize_hakedis_list(created),
        }
    })


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_hakedis_stats(request):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    yil_raw = request.GET.get('yil')
    ay_raw = request.GET.get('ay')
    if not yil_raw or not ay_raw:
        return JsonResponse({'success': False, 'error': 'yil ve ay zorunlu.'}, status=400)
    try:
        yil = _parse_int(yil_raw, 'Yıl')
        ay = _parse_int(ay_raw, 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if not (1 <= ay <= 12) or yil < 2000:
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)
    svc = HakedisService()
    stats = svc.stats(
        ctx['kurum_id'], yil, ay,
        sube_id=ctx['sube_id'], egitim_yili_id=ctx['egitim_yili_id'],
    )
    import calendar
    from apps.ozel_ders.domain.models import BirebirDersOturumu, HakedisDurumu as BirebirDurum

    prev_yil, prev_ay = (yil - 1, 12) if ay == 1 else (yil, ay - 1)
    prev_stats = svc.stats(
        ctx['kurum_id'], prev_yil, prev_ay,
        sube_id=ctx['sube_id'], egitim_yili_id=ctx['egitim_yili_id'],
    )
    m_start = date(yil, ay, 1)
    m_end = date(yil, ay, calendar.monthrange(yil, ay)[1])
    base_qs = AylikHakedis.objects.filter(
        sozlesme__kurum_id=ctx['kurum_id'],
        sozlesme__sube_id=ctx['sube_id'],
        sozlesme__egitim_yili_id=ctx['egitim_yili_id'],
        yil=yil, ay=ay,
    ).exclude(durum=HakedisDurumu.IPTAL).select_related('sozlesme', 'sozlesme__personel')

    extras = base_qs.aggregate(
        toplam_avans=Sum('avans'),
        toplam_kesinti=Sum('kesintiler'),
        sifir_net_sayisi=Count('id', filter=Q(net_hakedis__lte=0)),
        eksik_iban_sayisi=Count('id', filter=Q(sozlesme__personel__iban='') | Q(sozlesme__personel__iban__isnull=True)),
    )
    ay_ici_sayisi = 0
    for cs, cb, cf in base_qs.values_list(
        'sozlesme__baslangic_tarihi', 'sozlesme__bitis_tarihi', 'sozlesme__fesih_tarihi',
    ):
        ce = cf or cb
        if (cs and m_start < cs <= m_end) or (ce and m_start <= ce < m_end):
            ay_ici_sayisi += 1

    from apps.ozel_ders.services.hakedis_service import get_hakedis_cutoff_date
    pending_qs = BirebirDersOturumu.objects.filter(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=ctx['egitim_yili_id'],
        session_date__range=(m_start, m_end),
        is_active=True,
        durum__in=('ISLENDI', 'ONLINE'),
    ).exclude(
        hakedis__durum__in=(BirebirDurum.BORDOYA_ISLENDI, BirebirDurum.IPTAL, BirebirDurum.UCRETSIZ),
    )
    cutoff = get_hakedis_cutoff_date(ctx['kurum_id'], ctx['sube_id'])
    if cutoff:
        pending_qs = pending_qs.filter(session_date__gte=cutoff)
    pending_agg = pending_qs.aggregate(
        onayli_adet=Count('id', filter=Q(hakedis__durum=BirebirDurum.ONAYLANDI)),
        onayli_tutar=Sum('hakedis__tutar', filter=Q(hakedis__durum=BirebirDurum.ONAYLANDI)),
        taslak_adet=Count('id', filter=Q(hakedis__durum=BirebirDurum.TASLAK)),
        inceleme_adet=Count('id', filter=Q(hakedis__durum=BirebirDurum.INCELEME) | Q(hakedis__isnull=True)),
    )

    stats.update({
        'toplam_avans': float(extras['toplam_avans'] or 0),
        'toplam_kesinti': float(extras['toplam_kesinti'] or 0),
        'sifir_net_sayisi': int(extras['sifir_net_sayisi'] or 0),
        'eksik_iban_sayisi': int(extras['eksik_iban_sayisi'] or 0),
        'ay_ici_hareket_sayisi': ay_ici_sayisi,
        'bekleyen_ozel_ders': {
            'onayli_adet': int(pending_agg['onayli_adet'] or 0),
            'onayli_tutar': float(pending_agg['onayli_tutar'] or 0),
            'taslak_adet': int(pending_agg['taslak_adet'] or 0),
            'inceleme_adet': int(pending_agg['inceleme_adet'] or 0),
        },
        'onceki_ay': {
            'yil': prev_yil,
            'ay': prev_ay,
            'kayit_sayisi': prev_stats['kayit_sayisi'],
            'toplam_brut': prev_stats['toplam_brut'],
            'toplam_net': prev_stats['toplam_net'],
            'toplam_ders_saat': prev_stats['toplam_ders_saat'],
        },
    })
    return JsonResponse({'success': True, 'data': stats})

def _bulk_payroll_ids(ids):
    if not isinstance(ids, list) or not ids:
        return None
    try:
        if any(
            isinstance(value, bool) or not isinstance(value, (int, str))
            or not str(value).isascii() or not str(value).isdecimal()
            or not 0 < int(value) <= 2**63 - 1 for value in ids
        ):
            return None
        return sorted({int(value) for value in ids})
    except (TypeError, ValueError):
        return None


def _bulk_approval_ids(request):
    try:
        body = json.loads(request.body)
    except (TypeError, ValueError):
        return None
    return _bulk_payroll_ids(body.get('ids')) if isinstance(body, dict) else None


def _bulk_payroll_people(ctx, ids):
    rows = AylikHakedis.objects.filter(
        pk__in=ids, sozlesme__kurum_id=ctx['kurum_id'], sozlesme__sube_id=ctx['sube_id'],
    ).values_list('pk', 'sozlesme__personel__ad', 'sozlesme__personel__soyad')
    return {pk: f'{ad} {soyad}'.strip() for pk, ad, soyad in rows}


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
@transaction.atomic
def api_hakedis_toplu_onayla(request):
    """Birden çok hakediş'i toplu onayla."""
    ids = _bulk_approval_ids(request)
    if not ids:
        return JsonResponse({'success': False, 'error': 'Geçerli bir bordro ID listesi gönderin.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    people = _bulk_payroll_people(ctx, ids)

    svc = HakedisService()
    ok = 0
    errors = []
    for hid in ids:
        if hid not in people:
            errors.append(f'#{hid}: Bu bordro seçili şubeye ait değil.')
            continue
        hakedis, err = svc.onayla(hid, user=request.user)
        if err:
            errors.append(f'{people[hid] or f"Bordro #{hid}"}: {err}')
        else:
            ok += 1

    if errors:
        transaction.set_rollback(True)
        ok = 0

    return JsonResponse({
        'success': not errors,
        'data': {'onaylanan': ok, 'hatalar': errors},
        'error': (
            'Toplu onay tamamlanamadı; hiçbir bordro değiştirilmedi. ' + ' · '.join(errors)
            if errors else None
        ),
    }, status=400 if errors else 200)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
@transaction.atomic
def api_hakedis_toplu_onay_geri_al(request):
    """Seçilen onaylı bordroları birlikte Hesaplandı durumuna alır."""
    ids = _bulk_approval_ids(request)
    if not ids:
        return JsonResponse({'success': False, 'error': 'Geçerli bir bordro ID listesi gönderin.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    people = _bulk_payroll_people(ctx, ids)

    svc = HakedisService()
    ok = 0
    errors = []
    for hid in ids:
        if hid not in people:
            errors.append(f'#{hid}: Bu bordro seçili şubeye ait değil.')
            continue
        hakedis, err = svc.onay_geri_al(hid, user=request.user)
        if err:
            errors.append(f'{people[hid] or f"Bordro #{hid}"}: {err}')
        else:
            ok += 1

    if errors:
        transaction.set_rollback(True)
        ok = 0

    return JsonResponse({
        'success': not errors,
        'data': {'geri_alinan': ok, 'hatalar': errors},
        'error': (
            'Toplu onay geri alma tamamlanamadı; hiçbir bordro değiştirilmedi. ' + ' · '.join(errors)
            if errors else None
        ),
    }, status=400 if errors else 200)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
@transaction.atomic
def api_hakedis_toplu_odendi(request):
    """Birden çok hakediş'i toplu ödendi olarak işaretle (Model A'da kişi bazlı items[] ve atomik)."""
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    if not isinstance(body, dict):
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    from apps.finans.application.finans_v2.audit import get_client_ip
    from apps.personel.application.payroll_finance_service import (
        is_model_a_enabled,
        pay_hakedisler_bulk_with_finance,
    )

    items = body.get('items')
    model_a_enabled = is_model_a_enabled()
    if not model_a_enabled and items is not None:
        return JsonResponse({
            'success': False,
            'error': 'Model A finans entegrasyonu bu ortamda kapalıdır.',
        }, status=400)

    if model_a_enabled:
        if not items:
            return JsonResponse(
                {'success': False, 'error': 'Model A aktifken toplu ödeme için kişi bazlı "items" listesi zorunludur.'},
                status=400,
            )
        try:
            paid = pay_hakedisler_bulk_with_finance(
                ctx,
                items,
                default_odeme_tarihi=body.get('odeme_tarihi'),
                default_gider_kategorisi_id=body.get('gider_kategorisi_id'),
                user=request.user,
                ip_adresi=get_client_ip(request),
            )
        except PermissionError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=403)
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        return JsonResponse({
            'success': True,
            'data': {
                'odenen': len(paid),
                'hatalar': [],
                'hakedisler': _serialize_hakedis_list(paid),
            },
        })

    ids = _bulk_payroll_ids(body.get('ids'))
    odeme_tarihi = body.get('odeme_tarihi')
    if not ids:
        return JsonResponse({'success': False, 'error': 'Geçerli bir bordro ID listesi gönderin.'}, status=400)
    if not odeme_tarihi:
        return JsonResponse({'success': False, 'error': '"odeme_tarihi" zorunlu.'}, status=400)

    people = _bulk_payroll_people(ctx, ids)

    svc = HakedisService()
    ok = 0
    errors = []
    for hid in ids:
        if hid not in people:
            errors.append(f'#{hid}: Bu bordro seçili şubeye ait değil.')
            continue
        hakedis, err = svc.odendi_isaretle(hid, odeme_tarihi, user=request.user)
        if err:
            errors.append(f'{people[hid] or f"Bordro #{hid}"}: {err}')
        else:
            ok += 1

    if errors:
        transaction.set_rollback(True)
        ok = 0

    return JsonResponse({
        'success': not errors,
        'data': {'odenen': ok, 'hatalar': errors},
        'error': (
            'Toplu ödeme tamamlanamadı; hiçbir bordro değiştirilmedi. ' + ' · '.join(errors)
            if errors else None
        ),
    }, status=400 if errors else 200)



@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_hakedis_kontroller(request):
    """Dönem için işlem öncesi bordro kontrolleri (hata / uyarı / bilgi)."""
    from apps.personel.application.payroll_checks import build_payroll_checks

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    try:
        yil = _parse_int(request.GET.get('yil'), 'Yıl')
        ay = _parse_int(request.GET.get('ay'), 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if not (1 <= ay <= 12) or not (2000 <= yil <= 9999):
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)
    data = build_payroll_checks(ctx['kurum_id'], ctx['sube_id'], ctx.get('egitim_yili_id'), yil, ay)
    return JsonResponse({'success': True, 'data': data})


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_hakedis_gecmis(request, pk):
    """Bordronun hesap, düzeltme, onay ve ödeme geçmişi (yeniden eskiye)."""
    from apps.personel.application.payroll_audit import serialize_islem
    from apps.personel.domain.sozlesme_models import BordroIslemKaydi

    existing = HakedisService().get(pk)
    if not existing:
        return JsonResponse({'success': False, 'error': 'Bordro bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, existing)
    if blocked:
        return blocked
    rows = (
        BordroIslemKaydi.objects.filter(
            Q(hakedis_id=pk)
            | Q(hakedis__isnull=True, sozlesme_id=existing.sozlesme_id, yil=existing.yil, ay=existing.ay)
        )
        .select_related('kullanici')
        .order_by('-created_at', '-id')[:200]
    )
    return JsonResponse({'success': True, 'data': [serialize_islem(r) for r in rows]})
