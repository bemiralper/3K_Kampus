"""Sözleşme CRUD, durum, taslak, yardımcı veri ve yazdırma/PDF uçları."""
from apps.personel.interfaces.sozlesme_api.common import *  # noqa: F401,F403

from apps.personel.interfaces.sozlesme_api.common import (
    _AY_ADLARI, _aktif_sube_ctx, _ay_adi, _ctx, _dec, _guard_contract,
    _guard_contract_update, _parse_int, _parse_json_dict, _personel_iban_fields,
    _reject_if_other_sube, _serialize_avans, _serialize_hakedis,
    _serialize_hakedis_list, _serialize_sozlesme, logger,
)

@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'POST'])
def api_sozlesme_list_create(request):
    svc = SozlesmeService()

    from apps.personel.interfaces.sube_context import (
        mandatory_personel_context,
        personel_has_gorev_in_sube,
        resolve_gorevlendirme_for_sube,
    )
    from apps.personel.domain.sozlesme_models import PersonelSozlesme, SozlesmeDurumu

    if request.method == 'GET':
        ctx, err = mandatory_personel_context(request)
        if err:
            return err
        filters = {
            'durum': request.GET.get('durum', ''),
            'sozlesme_turu': request.GET.get('sozlesme_turu', ''),
            'search': request.GET.get('search', ''),
            'sube_id': ctx['sube_id'],
        }
        list_ey_id = ctx['egitim_yili_id']
        if request.GET.get('tum_yillar') in ('1', 'true', 'yes'):
            list_ey_id = None
        summary = request.GET.get('gorunum') == 'liste'
        qs = svc.list(ctx['kurum_id'], list_ey_id, filters, summary=summary)
        serialize = serialize_sozlesme_list_item if summary else _serialize_sozlesme
        return JsonResponse({
            'success': True,
            'data': [serialize(s) for s in qs],
        })

    # POST — oluştur
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    ctx, err = mandatory_personel_context(request)
    if err:
        return err

    kurum_id = ctx['kurum_id']
    ey_id = ctx['egitim_yili_id']
    sube_id = ctx['sube_id']
    requested_status = body.get('durum')
    if requested_status not in (None, '', SozlesmeDurumu.TASLAK):
        return JsonResponse({
            'success': False,
            'error': 'Yeni sözleşme yalnız Taslak olarak oluşturulabilir.',
        }, status=400)
    try:
        data = parse_sozlesme_body(body, kurum_id, ey_id)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    data['sube_id'] = sube_id

    personel_id = data.get('personel_id')
    if not personel_id:
        return JsonResponse({'success': False, 'error': 'Personel seçimi zorunludur.'}, status=400)

    if not personel_has_gorev_in_sube(personel_id, kurum_id, sube_id, ey_id):
        return JsonResponse({
            'success': False,
            'error': 'Seçilen personelin bu şubede aktif görevlendirmesi yok.',
        }, status=400)

    # Aynı şubede mevcut sözleşme?
    aktif_durumlar = (
        SozlesmeDurumu.TASLAK, SozlesmeDurumu.AKTIF,
        SozlesmeDurumu.PASIF, SozlesmeDurumu.ASKIDA,
    )
    if ey_id and PersonelSozlesme.objects.filter(
        personel_id=personel_id,
        egitim_yili_id=ey_id,
        sube_id=sube_id,
        durum__in=aktif_durumlar,
    ).exists():
        return JsonResponse({
            'success': False,
            'error': 'Bu personelin bu şubede bu eğitim yılı için zaten bir sözleşmesi var.',
        }, status=400)

    gorev = resolve_gorevlendirme_for_sube(personel_id, kurum_id, sube_id, ey_id)
    if gorev and not data.get('gorevlendirme_id'):
        data['gorevlendirme_id'] = gorev.id

    try:
        sozlesme = svc.create(data)
        return JsonResponse({'success': True, 'data': _serialize_sozlesme(sozlesme)}, status=201)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    except Exception:
        logger.exception('Sözleşme oluşturma hatası.')
        return JsonResponse({'success': False, 'error': 'Sözleşme oluşturulamadı.'}, status=400)


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'PUT', 'DELETE'])
def api_sozlesme_detail(request, pk):
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    svc = SozlesmeService()

    if request.method == 'GET':
        s = svc.get(pk)
        if not s:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        return JsonResponse({'success': True, 'data': _serialize_sozlesme(s)})

    if request.method == 'PUT':
        body, json_err = _parse_json_dict(request)
        if json_err:
            return json_err

        try:
            data = parse_sozlesme_body(body, kurum_id=None, ey_id=None, partial=True)
        except ValueError as e:
            return JsonResponse({'success': False, 'error': str(e)}, status=400)
        # Yaşam döngüsü yalnız /durum/ ucu üzerinden yönetilir.
        data.pop('durum', None)

        blocked = _guard_contract_update(pk, data)
        if blocked:
            return blocked
        try:
            sozlesme = svc.update(pk, data)
            if not sozlesme:
                return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
            return JsonResponse({'success': True, 'data': _serialize_sozlesme(sozlesme)})
        except ContractRevisionConflict as e:
            return JsonResponse({'success': False, 'error': str(e)}, status=409)
        except ValueError as e:
            return JsonResponse({'success': False, 'error': str(e)}, status=400)
        except Exception:
            logger.exception('Sözleşme güncelleme hatası (id=%s).', pk)
            return JsonResponse({'success': False, 'error': 'Sözleşme güncellenemedi.'}, status=400)

    # DELETE
    try:
        ok = svc.delete(pk)
    except ValueError as exc:
        return JsonResponse({'success':False,'error':str(exc)}, status=400)
    if ok:
        return JsonResponse({'success': True}, status=204)
    return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_sozlesme_fesih_etkisi(request, pk):
    """Fesih öncesi ilgili görevlendirme ve ders planı etkisini salt-okunur döndürür."""
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    impact = SozlesmeService().fesih_etkisi(pk)
    if not impact:
        return JsonResponse({'success': False, 'error': 'Sözleşme bulunamadı.'}, status=404)
    return JsonResponse({'success': True, 'data': impact})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_sozlesme_durum(request, pk):
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    """Sözleşme durumunu değiştir. Fesih durumunda fesih_sebebi, fesih_tarihi ve kapanış bayrakları alınır."""
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    yeni_durum = body.get('durum')
    if not yeni_durum:
        return JsonResponse({'success': False, 'error': '"durum" alanı zorunlu.'}, status=400)

    fesih_sebebi = body.get('fesih_sebebi', '')
    fesih_tarihi = body.get('fesih_tarihi')
    svc = SozlesmeService()

    if yeni_durum == SozlesmeDurumu.FESHEDILDI:
        try:
            sozlesme, meta, err = svc.feshet_kontrollu(
                pk,
                fesih_sebebi=fesih_sebebi,
                fesih_tarihi=fesih_tarihi,
                gorevlendirmeyi_kapat=bool(body.get('gorevlendirmeyi_kapat')),
                personeli_pasife_al=bool(body.get('personeli_pasife_al')),
            )
        except ValueError as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        if err:
            return JsonResponse({'success': False, 'error': err}, status=400)
        return JsonResponse({
            'success': True,
            'data': _serialize_sozlesme(sozlesme),
            'meta': meta,
        })

    try:
        sozlesme, err = svc.durum_degistir(pk, yeni_durum, fesih_sebebi=fesih_sebebi, fesih_tarihi=fesih_tarihi)
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_sozlesme(sozlesme)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['PUT'])
def api_sozlesme_taslak(request, pk):
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    """Taslak kaydet — durum TASLAK kalır."""
    current = SozlesmeService().get(pk)
    if not current:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    if current.durum != SozlesmeDurumu.TASLAK:
        return JsonResponse({
            'success': False,
            'error': 'Otomatik kayıt yalnız taslak sözleşmelerde kullanılabilir.',
        }, status=409)
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    # Otomatik kayıt mevcut sözleşmenin yaşam döngüsünü değiştirmez.
    body.pop('durum', None)
    svc = SozlesmeService()
    try:
        data = parse_sozlesme_body(body, kurum_id=None, ey_id=None, partial=True, taslak=True)
        data.pop('durum', None)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    blocked = _guard_contract_update(pk, data)
    if blocked:
        return blocked
    try:
        sozlesme = svc.update(pk, data)
        if not sozlesme:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        return JsonResponse({'success': True, 'data': _serialize_sozlesme(sozlesme)})
    except ContractRevisionConflict as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=409)
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)
    except Exception:
        logger.exception('Taslak kayıt hatası (id=%s).', pk)
        return JsonResponse({'success': False, 'error': 'Taslak kaydedilemedi.'}, status=400)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_sozlesme_preview_hesap(request):
    """Canlı özet hesaplama — kaydetmeden."""
    body, json_err = _parse_json_dict(request)
    if json_err:
        return json_err

    try:
        haftalik_gun = parse_haftalik_calisma_gun(body.get('haftalik_calisma_gun_sayisi', 5))
        sgk_gun = _parse_int(body.get('sgk_gun', 30), 'SGK gün sayısı') if body.get('sgk_gun') not in (None, '') else 30
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)

    ozet = calc_ozet_metrikleri(
        maas_plani=body.get('maas_plani', []),
        mesai_saatleri=body.get('mesai_saatleri', []),
        ders_birim_ucret=body.get('ders_birim_ucret', 0),
        ders_ucret_tipi=body.get('ders_ucret_tipi', ''),
        sgk_gun=sgk_gun,
        haftalik_calisma_gun=haftalik_gun,
        baslangic_tarihi=body.get('baslangic_tarihi'),
        bitis_tarihi=body.get('bitis_tarihi'),
    )
    return JsonResponse({'success': True, 'data': ozet})


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_sozlesme_print_token(request, pk):
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    from apps.personel.application.print_token import create_print_token, DOC_PERSONEL_SOZLESME
    s = SozlesmeService().get(pk)
    if not s:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    token = create_print_token(pk, s.kurum_id, doc_type=DOC_PERSONEL_SOZLESME)
    return JsonResponse({'success': True, 'token': token})


@never_cache
@require_http_methods(['GET'])
def api_sozlesme_print_data(request, pk):
    """Print sayfası — yalnızca geçerli print token ile."""
    from apps.personel.application.print_token import validate_print_token, DOC_PERSONEL_SOZLESME

    token = request.headers.get('X-Print-Token') or request.GET.get('token')
    payload = validate_print_token(token) if token else None
    if not payload or payload['entity_id'] != pk or payload['doc_type'] != DOC_PERSONEL_SOZLESME:
        return JsonResponse({'success': False, 'error': 'Geçersiz print token.'}, status=403)

    s = SozlesmeService().get(pk)
    if not s:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    if payload.get('kurum_id') != s.kurum_id:
        return JsonResponse({'success': False, 'error': 'Geçersiz print token.'}, status=403)
    data = _serialize_sozlesme(s)
    fields = (
        'sozlesme_no', 'dogrulama_kodu', 'is_ogretmen', 'belge_basligi',
        'personel_ad', 'personel_tc', 'personel_no_snapshot', 'brans_snapshot',
        'gorev_snapshot', 'departman_snapshot', 'egitim_yili_display', 'sube_ad',
        'sozlesme_turu', 'sozlesme_turu_display', 'durum', 'durum_display',
        'duzenlenme_tarihi', 'baslangic_tarihi', 'bitis_tarihi', 'net_maas',
        'sgk_gun', 'haftalik_calisma_gun_sayisi', 'ders_ucret_tipi',
        'ders_birim_ucret', 'ders_ucretleri', 'toplam_calisma_suresi_ay', 'toplam_sozlesme_bedeli',
        'notlar', 'maas_plani', 'mesai_saatleri', 'maddeler', 'ozet', 'kurum',
        'login_logo_url',
    )
    return JsonResponse({'success': True, 'data': {field: data[field] for field in fields}})


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_sozlesme_pdf(request, pk):
    """Sözleşme belgesi PDF (sunucu HTML ve Playwright)."""
    blocked = _guard_contract(request, pk)
    if blocked:
        return blocked
    s = SozlesmeService().get(pk)
    if not s:
        return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
    try:
        from apps.personel.application.contract_pdf_service import render_personel_sozlesme_pdf
        generated_by = ''
        if getattr(request, 'user', None) and request.user.is_authenticated:
            generated_by = request.user.get_full_name() or request.user.username or ''
        pdf_bytes = render_personel_sozlesme_pdf(pk, s.kurum_id, generated_by=generated_by)
    except Exception:
        import logging
        logging.getLogger(__name__).exception('Sözleşme PDF üretimi başarısız (id=%s).', pk)
        return JsonResponse({'success': False, 'error': 'Sözleşme PDF dosyası oluşturulamadı.'}, status=500)

    filename = f'personel_sozlesme_{s.sozlesme_no or pk}.pdf'
    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
    return response


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_sozlesme_stats(request):
    from apps.personel.interfaces.sube_context import mandatory_personel_context
    ctx, err = mandatory_personel_context(request)
    if err:
        return err
    svc = SozlesmeService()
    ey_id = ctx['egitim_yili_id']
    if request.GET.get('tum_yillar') in ('1', 'true', 'yes'):
        ey_id = None
    stats = svc.stats(ctx['kurum_id'], ey_id, sube_id=ctx['sube_id'])
    return JsonResponse({'success': True, 'data': stats})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_sozlesme_helper_data(request):
    """Dropdown: bu şubede görevli personeller + diğer şube sözleşme uyarıları."""
    exclude_sozlesme_id = request.GET.get('exclude_sozlesme_id')

    from apps.personel.domain.models import PersonelGorevlendirme
    from apps.personel.domain.sozlesme_models import DersUcretTipi, PersonelSozlesme, SozlesmeDurumu
    from apps.egitim_tanimlari.models import Brans
    from apps.personel.application.contract_calc_service import personel_no_from_id
    from apps.personel.interfaces.sube_context import (
        mandatory_personel_context,
        personel_queryset_for_gorev_sube,
    )

    ctx, err = mandatory_personel_context(request)
    if err:
        return err

    kurum_id = ctx['kurum_id']
    sube_id = ctx['sube_id']
    ey_id = ctx.get('egitim_yili_id')

    aktif_durumlar = (
        SozlesmeDurumu.TASLAK,
        SozlesmeDurumu.AKTIF,
        SozlesmeDurumu.PASIF,
        SozlesmeDurumu.ASKIDA,
    )

    existing_qs = PersonelSozlesme.objects.none()
    if ey_id:
        existing_qs = PersonelSozlesme.objects.filter(
            kurum_id=kurum_id,
            egitim_yili_id=ey_id,
            durum__in=aktif_durumlar,
        ).select_related('sube')
        if exclude_sozlesme_id:
            try:
                existing_qs = existing_qs.exclude(pk=int(exclude_sozlesme_id))
            except (TypeError, ValueError):
                pass

    same_sube_blocked: set[int] = set()
    other_sube_by_personel: dict[int, dict] = {}
    for s in existing_qs:
        if s.sube_id == sube_id or s.sube_id is None:
            # Aynı şube veya şubesiz eski kayıt → bu şubede yeniden oluşturma engeli
            same_sube_blocked.add(s.personel_id)
        elif s.personel_id not in other_sube_by_personel:
            other_sube_by_personel[s.personel_id] = {
                'sozlesme_id': s.id,
                'sube_id': s.sube_id,
                'sube_ad': s.sube.ad if s.sube_id else 'Diğer şube',
                'durum': s.durum,
                'durum_label': s.get_durum_display() if hasattr(s, 'get_durum_display') else s.durum,
            }

    personel_qs = personel_queryset_for_gorev_sube(
        kurum_id, sube_id, ey_id, aktif_only=True,
    ).exclude(id__in=same_sube_blocked)

    personeller = []
    for p in personel_qs:
        other = other_sube_by_personel.get(p.id)
        row = {
            'id': p.id,
            'ad': p.ad,
            'soyad': p.soyad,
            'tam_ad': f'{p.ad} {p.soyad}',
            'tc_kimlik_no': p.tc_kimlik_no or '',
            'iban': p.iban or '',
            'iban_ad': p.iban_ad or '',
            'iban_soyad': p.iban_soyad or '',
            'sube_id': p.sube_id,
            'fotograf': p.fotograf.url if p.fotograf else None,
            'personel_no': personel_no_from_id(p.id),
            'diger_sube_sozlesme': other,
            'uyari': (
                f"Bu personelin {other['sube_ad']} şubesinde aktif sözleşmesi var."
                if other else None
            ),
        }
        personeller.append(row)

    # Düzenleme ekranında pasife alınmış mevcut personel seçimden kaybolmamalı.
    if exclude_sozlesme_id:
        try:
            current_contract = PersonelSozlesme.objects.select_related('personel').get(
                pk=int(exclude_sozlesme_id),
                kurum_id=kurum_id,
                sube_id=sube_id,
            )
        except (PersonelSozlesme.DoesNotExist, TypeError, ValueError):
            current_contract = None
        if current_contract and all(row['id'] != current_contract.personel_id for row in personeller):
            p = current_contract.personel
            personeller.append({
                'id': p.id,
                'ad': p.ad,
                'soyad': p.soyad,
                'tam_ad': f'{p.ad} {p.soyad}',
                'tc_kimlik_no': p.tc_kimlik_no or '',
                'iban': p.iban or '',
                'iban_ad': p.iban_ad or '',
                'iban_soyad': p.iban_soyad or '',
                'sube_id': p.sube_id,
                'fotograf': p.fotograf.url if p.fotograf else None,
                'personel_no': personel_no_from_id(p.id),
                'diger_sube_sozlesme': None,
                'uyari': None if p.aktif_mi else 'Bu personel pasif; mevcut sözleşme salt okunur bağlantıyla gösteriliyor.',
            })

    gorevlendirmeler = []
    gorev_filt = {
        'kurum_id': kurum_id,
        'gorev_sube_id': sube_id,
        'aktif_mi': True,
    }
    if ey_id:
        gorev_filt['egitim_yili_id'] = ey_id
    for g in PersonelGorevlendirme.objects.filter(**gorev_filt).select_related(
        'personel', 'brans', 'rol', 'gorev_sube',
    ):
        gorevlendirmeler.append({
            'id': g.id,
            'personel_id': g.personel_id,
            'brans_id': g.brans_id,
            'brans_ad': g.brans.ad if g.brans_id else '',
            'gorev_ad': g.rol.name if g.rol_id else '',
            'sube_id': g.gorev_sube_id,
            'sube_ad': g.gorev_sube.ad if g.gorev_sube_id else '',
        })

    branslar = list(
        Brans.objects.filter(aktif_mi=True, sube_id=sube_id)
        .order_by('ad')
        .values('id', 'ad', 'kod')
    )

    tur_labels = {
        'TAM_ZAMANLI': 'Tam Zamanlı',
        'DERS_UCRETLI': 'Ders Ücretli',
        'KARMA': 'Her İkisi',
    }

    return JsonResponse({
        'success': True,
        'data': {
            'sube_id': sube_id,
            'personeller': personeller,
            'gorevlendirmeler': gorevlendirmeler,
            'branslar': branslar,
            'sozlesme_turleri': [
                {'value': v, 'label': tur_labels.get(v, l)}
                for v, l in SozlesmeTuru.choices
            ],
            'sozlesme_durumlari': [
                {'value': v, 'label': l}
                for v, l in SozlesmeDurumu.choices
                if v not in ('ASKIDA', 'SONA_ERDI')
            ],
            'ucret_tipleri': [
                {'value': v, 'label': l}
                for v, l in UcretTipi.choices
                if v != 'SAAT_BASI'
            ],
            'ders_ucret_tipleri': [
                {'value': v, 'label': l}
                for v, l in DersUcretTipi.choices
                if v != 'SAAT_BASI'
            ],
        },
    })


@never_cache
@require_http_methods(['GET'])
def api_sozlesme_print_html(request, pk):
    """Tek kanonik HTML/PDF belge motoru — yalnızca geçerli print token ile."""
    from apps.personel.application.contract_pdf_html import build_personel_sozlesme_html
    from apps.personel.application.print_token import validate_print_token, DOC_PERSONEL_SOZLESME

    token = request.headers.get('X-Print-Token') or request.GET.get('token')
    payload = validate_print_token(token) if token else None
    if not payload or payload['entity_id'] != pk or payload['doc_type'] != DOC_PERSONEL_SOZLESME:
        return HttpResponse('Geçersiz print token.', status=403, content_type='text/plain; charset=utf-8')

    s = SozlesmeService().get(pk)
    if not s:
        return HttpResponse('Sözleşme bulunamadı.', status=404, content_type='text/plain; charset=utf-8')
    if payload.get('kurum_id') != s.kurum_id:
        return HttpResponse('Geçersiz print token.', status=403, content_type='text/plain; charset=utf-8')

    html_doc = build_personel_sozlesme_html(_serialize_sozlesme(s))
    response = HttpResponse(html_doc, content_type='text/html; charset=utf-8')
    response['X-Frame-Options'] = 'SAMEORIGIN'
    response['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data: https: http:;"
    response['Referrer-Policy'] = 'no-referrer'
    return response
