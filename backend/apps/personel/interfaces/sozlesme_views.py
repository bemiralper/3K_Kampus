"""
Personel Sözleşmeleri — API Views
"""
import json
import io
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
from django.db.models import Sum, Count, F, Q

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


# ═══════════════════════════════════════════════════════════════
#  Yardımcılar
# ═══════════════════════════════════════════════════════════════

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


def _guard_contract(request, contract_id):
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    contract = PersonelSozlesme.objects.filter(pk=contract_id).first()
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


def _serialize_hakedis(h, odeme_hesaplari=None):
    """Hakediş → dict. Liste çağrıları hesap satırlarını önceden yükler."""
    if odeme_hesaplari is None:
        from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
        odeme_hesaplari = load_odeme_hesaplari([h]).get(h.pk, []) if h.finans_gider_id else []
    personel = h.sozlesme.personel
    personel_iban, personel_iban_sahibi = _personel_iban_fields(personel)
    return {
        'id': h.id,
        'sozlesme_id': h.sozlesme_id,
        'personel_ad': personel.tam_ad,
        'personel_aktif': personel.aktif_mi,
        'personel_id': h.sozlesme.personel_id,
        'personel_iban': personel_iban,
        'personel_iban_sahibi': personel_iban_sahibi,
        'sozlesme_turu': h.sozlesme.sozlesme_turu,
        'sozlesme_turu_display': h.sozlesme.get_sozlesme_turu_display(),
        'yil': h.yil,
        'ay': h.ay,
        'ay_display': _ay_adi(h.ay),
        'sabit_maas': float(h.sabit_maas),
        'toplam_ders_saati': float(h.toplam_ders_saati),
        'ders_basi_ucret': float(h.ders_basi_ucret),
        'ders_ucreti_toplam': float(h.ders_ucreti_toplam),
        'ozel_ders_hakedis_toplam': float(getattr(h, 'ozel_ders_hakedis_toplam', 0) or 0),
        'prim': float(h.prim),
        'fazla_mesai': float(h.fazla_mesai),
        'ek_odeme': float(h.ek_odeme),
        'avans': float(h.avans),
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

    rows = list(rows)
    hesaplar = load_odeme_hesaplari(rows)
    return [_serialize_hakedis(h, hesaplar.get(h.pk, [])) for h in rows]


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


# ═══════════════════════════════════════════════════════════════
#  SÖZLEŞME API
# ═══════════════════════════════════════════════════════════════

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
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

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
    except Exception as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)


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
        try:
            body = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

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
        except Exception as e:
            return JsonResponse({'success': False, 'error': str(e)}, status=400)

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
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    yeni_durum = body.get('durum')
    if not yeni_durum:
        return JsonResponse({'success': False, 'error': '"durum" alanı zorunlu.'}, status=400)

    fesih_sebebi = body.get('fesih_sebebi', '')
    fesih_tarihi = body.get('fesih_tarihi')
    svc = SozlesmeService()

    if yeni_durum == SozlesmeDurumu.FESHEDILDI:
        sozlesme, meta, err = svc.feshet_kontrollu(
            pk,
            fesih_sebebi=fesih_sebebi,
            fesih_tarihi=fesih_tarihi,
            gorevlendirmeyi_kapat=bool(body.get('gorevlendirmeyi_kapat')),
            personeli_pasife_al=bool(body.get('personeli_pasife_al')),
        )
        if err:
            return JsonResponse({'success': False, 'error': err}, status=400)
        return JsonResponse({
            'success': True,
            'data': _serialize_sozlesme(sozlesme),
            'meta': meta,
        })

    sozlesme, err = svc.durum_degistir(pk, yeni_durum, fesih_sebebi=fesih_sebebi, fesih_tarihi=fesih_tarihi)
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
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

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
    except Exception as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_sozlesme_preview_hesap(request):
    """Canlı özet hesaplama — kaydetmeden."""
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    try:
        haftalik_gun = parse_haftalik_calisma_gun(body.get('haftalik_calisma_gun_sayisi', 5))
    except ValueError as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)

    ozet = calc_ozet_metrikleri(
        maas_plani=body.get('maas_plani', []),
        mesai_saatleri=body.get('mesai_saatleri', []),
        ders_birim_ucret=body.get('ders_birim_ucret', 0),
        ders_ucret_tipi=body.get('ders_ucret_tipi', ''),
        sgk_gun=int(body.get('sgk_gun', 30)),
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
        pdf_bytes = render_personel_sozlesme_pdf(pk, s.kurum_id)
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
            'ucret_tipleri': [{'value': v, 'label': l} for v, l in UcretTipi.choices],
            'ders_ucret_tipleri': [{'value': v, 'label': l} for v, l in DersUcretTipi.choices],
        },
    })


# ═══════════════════════════════════════════════════════════════
#  HAKEDİŞ API
# ═══════════════════════════════════════════════════════════════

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
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    blocked = _guard_contract(request, body.get('sozlesme_id'))
    if blocked:
        return blocked

    data = {
        'sozlesme_id': body.get('sozlesme_id'),
        'yil': int(body.get('yil', 0)),
        'ay': int(body.get('ay', 0)),
        'sabit_maas': _dec(body.get('sabit_maas')),
        'toplam_ders_saati': _dec(body.get('toplam_ders_saati')),
        'ders_basi_ucret': _dec(body.get('ders_basi_ucret')),
        'ders_ucreti_toplam': _dec(body.get('ders_ucreti_toplam')),
        'prim': _dec(body.get('prim')),
        'fazla_mesai': _dec(body.get('fazla_mesai')),
        'ek_odeme': _dec(body.get('ek_odeme')),
        'avans': _dec(body.get('avans')),
        'kesintiler': _dec(body.get('kesintiler')),
        'notlar': body.get('notlar', ''),
    }

    try:
        hakedis = svc.create(data)
        return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)}, status=201)
    except Exception as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)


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
        try:
            body = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

        data = {}
        for field in ['toplam_ders_saati', 'prim', 'fazla_mesai', 'ek_odeme', 'kesintiler']:
            if field in body:
                data[field] = _dec(body[field])
        if 'notlar' in body:
            data['notlar'] = body['notlar']

        existing = svc.get(pk)
        if not existing:
            return JsonResponse({'success': False, 'error': 'Bulunamadı.'}, status=404)
        blocked = _reject_if_other_sube(request, existing)
        if blocked:
            return blocked

        hakedis, err = svc.update(pk, data)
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
    ok, err = svc.delete(pk)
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
    hakedis, err = svc.onayla(pk)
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
    hakedis, err = svc.onay_geri_al(pk)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True, 'data': _serialize_hakedis(hakedis)})


@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_hakedis_odendi(request, pk):
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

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

    hakedis, err = svc.odendi_isaretle(pk, odeme_tarihi)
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
    kurum_id, ey_id = _ctx(request)
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    yil = int(body.get('yil', 0))
    ay = int(body.get('ay', 0))
    if not (1 <= ay <= 12) or yil < 2020:
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    svc = HakedisService()
    try:
        created = svc.toplu_olustur(kurum_id, ey_id, yil, ay, sube_id=ctx['sube_id'])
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
    kurum_id, ey_id = _ctx(request)
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    yil = request.GET.get('yil')
    ay = request.GET.get('ay')
    if not yil or not ay:
        return JsonResponse({'success': False, 'error': 'yil ve ay zorunlu.'}, status=400)
    svc = HakedisService()
    stats = svc.stats(
        kurum_id, int(yil), int(ay),
        sube_id=ctx['sube_id'], egitim_yili_id=ey_id,
    )
    return JsonResponse({'success': True, 'data': stats})


# ═══════════════════════════════════════════════════════════════
#  RAPOR API
# ═══════════════════════════════════════════════════════════════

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

    kurum_id, header_ey = _ctx(request)
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    ey = None
    ey_param = request.GET.get('egitim_yili_id')
    kapsam = (request.GET.get('kapsam') or '').strip().lower()
    if ey_param or kapsam:
        try:
            ey_id = int(ey_param) if ey_param else header_ey
        except (TypeError, ValueError):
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
        yil = int(request.GET.get('yil', date.today().year))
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


# ═══════════════════════════════════════════════════════════════
#  AVANS API
# ═══════════════════════════════════════════════════════════════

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


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET', 'POST'])
def api_avans_list_create(request):
    """Avans kayıtlarını listele veya yeni oluştur."""
    kurum_id, _ = _ctx(request)
    svc = AvansService()
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    if request.method == 'GET':
        sozlesme_id = request.GET.get('sozlesme_id')
        personel_id = request.GET.get('personel_id')
        yil = request.GET.get('yil')
        ay = request.GET.get('ay')

        if sozlesme_id and yil and ay:
            qs = svc.list_for_hakedis(int(sozlesme_id), int(yil), int(ay))
        elif sozlesme_id:
            qs = svc.list_for_sozlesme(int(sozlesme_id))
        elif personel_id:
            qs = svc.list_for_personel(int(personel_id), kurum_id)
        else:
            from apps.personel.domain.sozlesme_models import AvansKaydi as AK
            qs = AK.objects.select_related(
                'sozlesme', 'sozlesme__personel', 'olusturan',
            ).filter(sozlesme__kurum_id=kurum_id).order_by('-tarih')

        qs = qs.filter(sozlesme__kurum_id=ctx['kurum_id'], sozlesme__sube_id=ctx['sube_id'])
        return JsonResponse({
            'success': True,
            'data': [_serialize_avans(a) for a in qs],
        })

    # POST — oluştur
    try:
        body = json.loads(request.body)
    except json.JSONDecodeError:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    sozlesme = PersonelSozlesme.objects.filter(pk=body.get('sozlesme_id')).first()
    if not sozlesme or sozlesme.sube_id != ctx['sube_id']:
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
    except Exception as e:
        return JsonResponse({'success': False, 'error': str(e)}, status=400)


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
        try:
            body = json.loads(request.body)
        except json.JSONDecodeError:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON.'}, status=400)

        data = {}
        if 'tarih' in body:
            data['tarih'] = body['tarih']
        if 'tutar' in body:
            data['tutar'] = _dec(body['tutar'])
        if 'aciklama' in body:
            data['aciklama'] = body['aciklama']
        if 'mahsup_yil' in body:
            data['mahsup_yil'] = int(body['mahsup_yil'])
        if 'mahsup_ay' in body:
            data['mahsup_ay'] = int(body['mahsup_ay'])

        updated, err = svc.update(pk, data)
        if err:
            return JsonResponse({'success': False, 'error': err}, status=400)
        return JsonResponse({'success': True, 'data': _serialize_avans(updated)})

    # DELETE
    ok, err = svc.delete(pk)
    if err:
        return JsonResponse({'success': False, 'error': err}, status=400)
    return JsonResponse({'success': True}, status=204)


# ═══════════════════════════════════════════════════════════════
#  TOPLU ÖDENDİ (Maaş Bordrosu sayfası için)
# ═══════════════════════════════════════════════════════════════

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
        hakedis, err = svc.onayla(hid)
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
        hakedis, err = svc.onay_geri_al(hid)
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
        hakedis, err = svc.odendi_isaretle(hid, odeme_tarihi)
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


# ═══════════════════════════════════════════════════════════════
#  PERSONEL DETAY (Ödeme Geçmişi)
# ═══════════════════════════════════════════════════════════════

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

    personel = Personel.objects.filter(pk=personel_id, kurum_id=kurum_id).first()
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
        .select_related('sozlesme', 'sozlesme__personel')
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
    records, err = _load_personel_odeme_gecmisi(request, personel_id)
    if err:
        return err
    _, personel, hakedisler, avanslar = records
    odenen = [h for h in hakedisler if h.durum == HakedisDurumu.ODENDI]
    odenecek = sum(
        h.net_hakedis for h in hakedisler
        if h.durum in (HakedisDurumu.HESAPLANDI, HakedisDurumu.ONAYLANDI) and h.net_hakedis > 0
    )

    return JsonResponse({
        'success': True,
        'data': {
            'personel': {
                'id': personel.id,
                'ad': personel.ad,
                'soyad': personel.soyad,
                'tam_ad': personel.tam_ad,
                'fotograf': personel.fotograf.url if personel.fotograf else None,
            },
            'hakedisler': _serialize_hakedis_list(hakedisler),
            'avanslar': [_serialize_avans(a) for a in avanslar],
            'ozet': {
                'toplam_ay': len(hakedisler),
                'toplam_brut': float(sum(h.brut_toplam for h in hakedisler)),
                'toplam_net': float(sum(h.net_hakedis for h in hakedisler)),
                'toplam_ders_saat': float(sum(h.toplam_ders_saati for h in hakedisler)),
                'toplam_avans': float(sum(h.avans for h in hakedisler)),
                'toplam_verilen_avans': float(sum(a.tutar for a in avanslar)),
                'toplam_odenen': float(sum(h.net_hakedis for h in odenen)),
                'toplam_odenecek': float(odenecek),
                'odenen_ay': len(odenen),
            },
        },
    })


# ═══════════════════════════════════════════════════════════════
#  PDF EXPORT
# ═══════════════════════════════════════════════════════════════

def _register_turkish_fonts():
    """Türkçe karakter destekli fontları kaydet (Vera — reportlab ile gelir)."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    import reportlab, os
    font_dir = os.path.join(os.path.dirname(reportlab.__file__), 'fonts')
    if 'Vera' not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont('Vera', os.path.join(font_dir, 'Vera.ttf')))
    if 'VeraBd' not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont('VeraBd', os.path.join(font_dir, 'VeraBd.ttf')))
    if 'VeraIt' not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont('VeraIt', os.path.join(font_dir, 'VeraIt.ttf')))
    if 'VeraBI' not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont('VeraBI', os.path.join(font_dir, 'VeraBI.ttf')))


def _default_logo_path(filename="3k-logo.png"):
    from pathlib import Path
    from django.conf import settings
    candidates = [
        Path(settings.BASE_DIR).parent / 'frontend' / 'public' / 'img' / filename,
        Path(settings.BASE_DIR) / 'static' / 'img' / filename,
    ]
    for path in candidates:
        if path.is_file():
            return str(path)
    return None


def _kurum_primary_hex(kurum):
    if kurum and getattr(kurum, 'tema_rengi', None):
        c = str(kurum.tema_rengi).strip()
        if c and not c.startswith('#'):
            c = f'#{c}'
        if len(c) >= 4:
            return c
    return '#0262a7'


def _resolve_kurum_logo_path(kurum):
    import os
    if kurum and getattr(kurum, 'app_logo', None):
        try:
            path = kurum.app_logo.path
            if path and os.path.isfile(path):
                return path
        except (ValueError, AttributeError, OSError):
            pass
    return _default_logo_path()


def _bordro_header_flowables(kurum, title, subtitle, content_width_cm=15, *, white_logo=False):
    """Markalı PDF üst bandı — kurum logosu ve tema rengi."""
    from reportlab.lib import colors
    from reportlab.lib.units import cm, mm
    from reportlab.platypus import Table, TableStyle, Paragraph, Spacer, Image
    from reportlab.lib.styles import ParagraphStyle

    primary = colors.HexColor(_kurum_primary_hex(kurum))
    logo_path = _default_logo_path('beyaz-logo.png') if white_logo else _resolve_kurum_logo_path(kurum)
    kurum_ad = (kurum.ad if kurum else 'Kurum').strip()

    left_cell = Paragraph('', ParagraphStyle('Empty', fontName='Vera', fontSize=1))
    if logo_path:
        try:
            logo = Image(logo_path, mask='auto')
            scale = 2.1 * cm / max(logo.imageWidth, logo.imageHeight)
            logo.drawWidth = logo.imageWidth * scale
            logo.drawHeight = logo.imageHeight * scale
            left_cell = logo
        except Exception:
            pass

    title_style = ParagraphStyle(
        'BordroTitle', fontName='VeraBd', fontSize=12,
        textColor=colors.white, leading=15,
    )
    right = Paragraph(
        f'<font color="white"><b>{escape(title)}</b></font><br/>'
        f'<font size="9" color="#E2E8F0">{escape(kurum_ad)}</font><br/>'
        f'<font size="8" color="#CBD5E1">{escape(subtitle)}</font>',
        title_style,
    )

    header_tbl = Table(
        [[left_cell, right]],
        colWidths=[2.8 * cm, content_width_cm * cm],
    )
    header_tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), primary),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('LEFTPADDING', (0, 0), (0, 0), 10),
        ('LEFTPADDING', (1, 0), (1, 0), 4),
        ('RIGHTPADDING', (0, 0), (-1, -1), 10),
        ('TOPPADDING', (0, 0), (-1, -1), 10),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 10),
    ]))
    return [header_tbl, Spacer(1, 7 * mm)], primary


def _styled_info_table(info_data):
    from reportlab.lib import colors
    from reportlab.lib.units import cm
    from reportlab.platypus import Table, TableStyle

    tbl = Table(info_data, colWidths=[4.5 * cm, 10.5 * cm])
    tbl.setStyle(TableStyle([
        ('FONTNAME', (0, 0), (-1, -1), 'Vera'),
        ('FONTSIZE', (0, 0), (-1, -1), 9.5),
        ('FONTNAME', (0, 0), (0, -1), 'VeraBd'),
        ('TEXTCOLOR', (0, 0), (0, -1), colors.HexColor('#475569')),
        ('TEXTCOLOR', (1, 0), (1, -1), colors.HexColor('#0F172A')),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('ROWBACKGROUNDS', (0, 0), (-1, -1), [colors.white, colors.HexColor('#F8FAFC')]),
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
        ('LINEBELOW', (0, 0), (-1, -2), 0.25, colors.HexColor('#E2E8F0')),
    ]))
    return tbl


def _bordro_header_paragraphs(labels):
    """Dar sütunlarda başlıkların üst üste binmemesi için satır kırılımlı Paragraph."""
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph

    style = ParagraphStyle(
        'BordroTh', fontName='VeraBd', fontSize=7, leading=8.5,
        textColor=colors.white, alignment=1,
    )
    short_map = {
        'Ders Saat': 'Ders<br/>Saat',
        'Ders Ücret': 'Ders<br/>Ücret',
        'F.Mesai': 'Fazla<br/>Mesai',
        'Ek Ödeme': 'Ek<br/>Ödeme',
    }
    cells = []
    for label in labels:
        text = short_map.get(label, label.replace(' ', '<br/>') if len(label) > 7 else label)
        cells.append(Paragraph(text, style))
    return cells


def _bordro_list_col_widths(content_cm=26.7):
    """Toplu bordro tablosu — sütun genişlikleri sayfa genişliğine orantılı."""
    from reportlab.lib.units import cm
    fractions = [0.14, 0.06, 0.065, 0.045, 0.06, 0.06, 0.05, 0.05, 0.05, 0.05, 0.05, 0.07, 0.075, 0.085]
    return [content_cm * f * cm for f in fractions]


def _bordro_odeme_grubu(hakedis):
    """Ödendi, ödenmedi veya iptal. Onaylı/hesaplanmış kayıt ödenmiş sayılmaz."""
    if hakedis.durum == HakedisDurumu.ODENDI:
        return 'odenen'
    if hakedis.durum == HakedisDurumu.IPTAL:
        return 'iptal'
    return 'odenmedi'


def _bordro_odeme_etiket(hakedis):
    if hakedis.durum == HakedisDurumu.ODENDI:
        if hakedis.odeme_tarihi:
            return f'Ödendi<br/>{hakedis.odeme_tarihi.strftime("%d.%m.%Y")}'
        return 'Ödendi'
    if hakedis.durum == HakedisDurumu.IPTAL:
        return 'İptal'
    return f'Ödenmedi<br/>({hakedis.get_durum_display()})'


_MONEY_SEPARATORS = str.maketrans(',.', '.,')


def _bordro_pdf_amount(value):
    return f'{Decimal(str(value)):,.2f}'.translate(_MONEY_SEPARATORS) + ' TL'


def _bordro_detail_flowables(hakedis, primary, hesaplar):
    from reportlab.lib import colors
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import cm, mm
    from reportlab.platypus import Paragraph, Spacer, Table, TableStyle

    normal = ParagraphStyle('TRNormal', fontName='Vera', fontSize=9, leading=13)
    elements = []
    fmtp = _bordro_pdf_amount

    if hakedis.durum == HakedisDurumu.ODENDI:
        odeme_yazi = 'Ödendi'
    elif hakedis.durum == HakedisDurumu.IPTAL:
        odeme_yazi = 'İptal'
    else:
        odeme_yazi = f'Ödenmedi ({hakedis.get_durum_display()})'

    info_data = [
        ['Personel', hakedis.sozlesme.personel.tam_ad],
        ['Sözleşme Türü', hakedis.sozlesme.get_sozlesme_turu_display()],
        ['Dönem', f'{_ay_adi(hakedis.ay)} {hakedis.yil}'],
        ['Ödeme', odeme_yazi],
    ]
    if hakedis.odeme_tarihi:
        info_data.append(['Ödeme Tarihi', hakedis.odeme_tarihi.strftime('%d.%m.%Y')])
    if hesaplar:
        info_data.append([
            'Ödeme Hesabı',
            Paragraph('<br/>'.join(
                escape(f"{row['hesap_ad']} · {row['hesap_turu_ad']} · {row['yontem_ad']} · {fmtp(row['tutar'])}")
                for row in hesaplar
            ), normal),
        ])

    elements.append(_styled_info_table(info_data))
    if hakedis.durum not in (HakedisDurumu.ODENDI, HakedisDurumu.IPTAL):
        uyari = ParagraphStyle(
            'BordroOdenmediUyari', fontName='VeraBd', fontSize=10, leading=13,
            textColor=colors.HexColor('#b45309'),
        )
        elements.append(Spacer(1, 3*mm))
        elements.append(Paragraph('Bu bordro ödenmedi.', uyari))
    elements.append(Spacer(1, 8*mm))

    kalem_data = [
        ['Kalem', 'Tutar'],
        ['Aylık Maaş', fmtp(hakedis.sabit_maas)],
    ]
    if hakedis.toplam_ders_saati or hakedis.ders_basi_ucret or hakedis.ders_ucreti_toplam:
        hours = f'{hakedis.toplam_ders_saati.normalize():f}'.replace('.', ',')
        kalem_data.append(['Ders Saati', f'{hours} saat × {fmtp(hakedis.ders_basi_ucret)}'])
        kalem_data.append(['Ders Ücreti Toplamı', fmtp(hakedis.ders_ucreti_toplam)])
    if hakedis.prim != 0:
        kalem_data.append(['Prim', fmtp(hakedis.prim)])
    if hakedis.fazla_mesai != 0:
        kalem_data.append(['Fazla Mesai', fmtp(hakedis.fazla_mesai)])
    if hakedis.ek_odeme != 0:
        kalem_data.append(['Ek Ödeme', fmtp(hakedis.ek_odeme)])
    if hakedis.ozel_ders_hakedis_toplam != 0:
        kalem_data.append(['Özel Ders', fmtp(hakedis.ozel_ders_hakedis_toplam)])

    for row in hakedis.birebir_hakedisler.filter(durum='BORDOYA_ISLENDI').select_related('ders'):
        unit = {'SAAT_BASI': ' / saat', 'DERS_BASI': ' / ders'}.get(
            row.hesap_detayi.get('ucret_tipi'), '',
        )
        paid_minutes = row.hesap_detayi.get('ucretli_dakika', row.sure_dk)
        duration = f'{row.sure_dk} dk' if paid_minutes == row.sure_dk else f'{row.sure_dk} dk ({paid_minutes} dk ücretli)'
        description = f'{row.tarih:%d.%m.%Y} · {row.ders.ad} · {duration} · {fmtp(row.birim_ucret)}{unit}'
        kalem_data.append([Paragraph(escape(description), normal), fmtp(row.tutar)])

    kalem_data.append(['', ''])
    kalem_data.append(['Brüt Toplam', fmtp(hakedis.brut_toplam)])

    if hakedis.avans != 0:
        kalem_data.append(['(−) Avans', fmtp(hakedis.avans)])
    if hakedis.kesintiler != 0:
        kalem_data.append(['(−) Kesintiler', fmtp(hakedis.kesintiler)])

    kalem_data.append(['', ''])
    kalem_data.append(['NET ÖDEME', fmtp(hakedis.net_hakedis)])

    tbl = Table(kalem_data, colWidths=[8*cm, 7*cm], repeatRows=1)
    tbl.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), primary),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, -1), 'Vera'),
        ('FONTSIZE', (0, 0), (-1, -1), 10),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('BOTTOMPADDING', (0, 0), (-1, 0), 8),
        ('TOPPADDING', (0, 0), (-1, 0), 8),
        ('BOTTOMPADDING', (0, 1), (-1, -1), 5),
        ('TOPPADDING', (0, 1), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
        ('FONTNAME', (0, -1), (-1, -1), 'VeraBd'),
        ('FONTNAME', (0, 0), (-1, 0), 'VeraBd'),
        ('BACKGROUND', (0, -1), (-1, -1), colors.HexColor('#ECFDF5')),
        ('TEXTCOLOR', (0, -1), (0, -1), colors.HexColor('#047857')),
        ('TEXTCOLOR', (1, -1), (1, -1), colors.HexColor('#047857')),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
        ('ROWBACKGROUNDS', (0, 1), (-1, -2), [colors.white, colors.HexColor('#F8FAFC')]),
    ]))
    elements.append(tbl)

    if hakedis.notlar:
        elements.append(Spacer(1, 6*mm))
        notes = '<br/>'.join(escape(line) for line in hakedis.notlar.splitlines())
        elements.append(Paragraph(f'<b>Notlar:</b> {notes}', normal))

    return elements


def _build_bordro_pdf_single(hakedis):
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.units import cm
    from reportlab.platypus import SimpleDocTemplate

    from apps.personel.application.payroll_finance_service import load_odeme_hesaplari

    _register_turkish_fonts()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=2*cm, rightMargin=2*cm,
                            topMargin=1.5*cm, bottomMargin=2*cm)
    elements, primary = _bordro_header_flowables(
        hakedis.sozlesme.kurum,
        'MAAŞ BORDROSU',
        f'{hakedis.sozlesme.personel.tam_ad} — {_ay_adi(hakedis.ay)} {hakedis.yil}',
    )
    hesaplar = load_odeme_hesaplari([hakedis]).get(hakedis.pk, [])
    elements.extend(_bordro_detail_flowables(hakedis, primary, hesaplar))
    doc.build(elements)
    buf.seek(0)
    return buf


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_personel_odeme_gecmisi_pdf(request, personel_id):
    report_type = request.GET.get('rapor', 'ozet')
    if report_type not in ('ozet', 'detay'):
        return JsonResponse({'success': False, 'error': 'Geçersiz rapor türü.'}, status=400)
    detailed = report_type == 'detay'

    records, err = _load_personel_odeme_gecmisi(request, personel_id)
    if err:
        return err
    ctx, personel, hakedisler, avanslar = records
    if not hakedisler and not avanslar:
        return JsonResponse({'success': False, 'error': 'İndirilecek ödeme kaydı yok.'}, status=404)

    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.lib.units import cm
        from reportlab.platypus import LongTable, PageBreak, Paragraph, SimpleDocTemplate, Spacer, TableStyle
    except ImportError:
        return JsonResponse({'success': False, 'error': 'PDF kütüphanesi (reportlab) yüklü değil.'}, status=500)

    _register_turkish_fonts()
    year = ctx['egitim_yili']
    subtitle = personel.tam_ad
    if year:
        subtitle += f' · {year.baslangic_yil}–{year.bitis_yil} eğitim yılı'
    title = 'AYLIK ÖDEME DÖKÜMÜ' if detailed else 'ÖDEME GEÇMİŞİ'
    elements, primary = _bordro_header_flowables(personel.kurum, title, subtitle, 13.2, white_logo=True)
    heading = ParagraphStyle('HistoryHeading', fontName='VeraBd', fontSize=11, spaceAfter=8, keepWithNext=True)
    detail = ParagraphStyle('HistoryDetail', fontName='Vera', fontSize=8, leading=11)
    money = _bordro_pdf_amount

    def table(rows, widths, amount_columns):
        result = LongTable(rows, colWidths=[width * cm for width in widths], repeatRows=1)
        result.setStyle(TableStyle([
            ('FONTNAME', (0, 0), (-1, -1), 'Vera'),
            ('FONTNAME', (0, 0), (-1, 0), 'VeraBd'),
            ('FONTSIZE', (0, 0), (-1, -1), 8),
            ('BACKGROUND', (0, 0), (-1, 0), primary),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F1F5F9')]),
            ('TOPPADDING', (0, 0), (-1, -1), 6),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
            *[('ALIGN', (column, 0), (column, -1), 'RIGHT') for column in amount_columns],
        ]))
        return result

    elements.append(Paragraph('Bordrolar', heading))
    if hakedisler:
        rows = [['Dönem', 'Brüt', 'Kesintiler', 'Net ödeme', 'Durum', 'Ödeme tarihi']]
        for h in hakedisler:
            rows.append([
                f'{_ay_adi(h.ay)} {h.yil}', money(h.brut_toplam), money(h.avans + h.kesintiler),
                money(h.net_hakedis), h.get_durum_display(),
                h.odeme_tarihi.strftime('%d.%m.%Y') if h.odeme_tarihi else '—',
            ])
        elements.append(table(rows, [2.85, 2.6, 2.6, 2.7, 2.65, 2.6], [1, 2, 3]))
    else:
        elements.append(Paragraph('Bu eğitim yılında bordro kaydı yok.', detail))

    elements.extend([Spacer(1, .65 * cm), Paragraph('Avans kayıtları', heading)])
    if avanslar:
        rows = [['Tarih', 'Mahsup dönemi', 'Açıklama', 'Tutar']]
        for a in avanslar:
            rows.append([
                a.tarih.strftime('%d.%m.%Y'), f'{_ay_adi(a.mahsup_ay)} {a.mahsup_yil}',
                Paragraph(escape(a.aciklama or '—'), detail), money(a.tutar),
            ])
        elements.append(table(rows, [2.5, 3, 7.5, 3], [3]))
    else:
        elements.append(Paragraph('Bu eğitim yılında avans kaydı yok.', detail))

    if detailed and hakedisler:
        from apps.personel.application.payroll_finance_service import load_odeme_hesaplari

        payments = load_odeme_hesaplari(hakedisler)
        for hakedis in hakedisler:
            elements.append(PageBreak())
            month = f'{_ay_adi(hakedis.ay)} {hakedis.yil}'
            banner, _ = _bordro_header_flowables(personel.kurum, month, subtitle, 13.2, white_logo=True)
            elements.extend(banner)
            elements.extend(_bordro_detail_flowables(hakedis, primary, payments.get(hakedis.pk, [])))

    buf = io.BytesIO()
    SimpleDocTemplate(buf, pagesize=A4, leftMargin=2*cm, rightMargin=2*cm).build(elements)
    prefix = 'odeme_gecmisi_detay' if detailed else 'odeme_gecmisi'
    filename = f'{prefix}_{personel.tam_ad.replace(" ", "_")}.pdf'
    response = HttpResponse(buf.getvalue(), content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
    return response


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_bordro_pdf_tekil(request, pk):
    """Tek bir hakediş için PDF indir."""
    hakedis = AylikHakedis.objects.select_related(
        'sozlesme', 'sozlesme__personel', 'sozlesme__kurum',
    ).filter(pk=pk).first()
    if not hakedis:
        return JsonResponse({'success': False, 'error': 'Hakediş bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, hakedis)
    if blocked:
        return blocked

    try:
        buf = _build_bordro_pdf_single(hakedis)
    except ImportError:
        return JsonResponse({'success': False, 'error': 'PDF kütüphanesi (reportlab) yüklü değil.'}, status=500)

    personel_ad = hakedis.sozlesme.personel.tam_ad.replace(' ', '_')
    filename = f'bordro_{personel_ad}_{hakedis.ay}_{hakedis.yil}.pdf'

    response = HttpResponse(buf.read(), content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
    return response


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_bordro_pdf_toplu(request):
    """Belirli ay/yıl için tüm bordroları tek PDF'de birleştir."""
    kurum_id, ey_id = _ctx(request)
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    yil = int(request.GET.get('yil', date.today().year))
    ay = int(request.GET.get('ay', date.today().month))

    hakedisler = AylikHakedis.objects.filter(
        sozlesme__kurum_id=kurum_id,
        sozlesme__sube_id=ctx['sube_id'],
        sozlesme__egitim_yili_id=ey_id,
        yil=yil,
        ay=ay,
    ).select_related('sozlesme', 'sozlesme__personel', 'sozlesme__kurum').order_by('sozlesme__personel__soyad')

    if not hakedisler.exists():
        return JsonResponse({'success': False, 'error': 'Bu ay için hakediş bulunamadı.'}, status=404)

    from apps.kurum.domain.models import Kurum
    kurum = Kurum.objects.filter(pk=kurum_id).first()

    try:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.lib.units import cm, mm
        from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Spacer, Paragraph

        _register_turkish_fonts()

        primary = colors.HexColor(_kurum_primary_hex(kurum))

        buf = io.BytesIO()
        doc = SimpleDocTemplate(buf, pagesize=landscape(A4),
                                leftMargin=1.5*cm, rightMargin=1.5*cm,
                                topMargin=1.2*cm, bottomMargin=1.5*cm)

        kayitlar = list(hakedisler)
        odenen = [h for h in kayitlar if _bordro_odeme_grubu(h) == 'odenen']
        odenmedi = [h for h in kayitlar if _bordro_odeme_grubu(h) == 'odenmedi']
        iptal = [h for h in kayitlar if _bordro_odeme_grubu(h) == 'iptal']
        fmtp = lambda v: f'{float(v):,.2f}'

        elements = []
        header, _ = _bordro_header_flowables(
            kurum,
            'MAAŞ BORDROSU LİSTESİ',
            f'{_ay_adi(ay)} {yil} · {len(kayitlar)} personel · {len(odenen)} ödendi · {len(odenmedi)} ödenmedi',
            content_width_cm=24,
        )
        elements.extend(header)
        elements.append(Spacer(1, 3*mm))

        ozet_style = ParagraphStyle(
            'BordroOzet', fontName='Vera', fontSize=9, leading=13,
            textColor=colors.HexColor('#1e3352'),
        )
        net_odenen = sum(float(h.net_hakedis) for h in odenen)
        net_odenmedi = sum(float(h.net_hakedis) for h in odenmedi)
        elements.append(Paragraph(
            f'<b>Ödendi:</b> {len(odenen)} kişi, {fmtp(net_odenen)} ₺'
            f'&nbsp;&nbsp;·&nbsp;&nbsp;'
            f'<font color="#b45309"><b>Ödenmedi:</b> {len(odenmedi)} kişi, {fmtp(net_odenmedi)} ₺</font>',
            ozet_style,
        ))
        elements.append(Spacer(1, 3*mm))

        from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
        odeme_hesaplari = load_odeme_hesaplari(kayitlar)
        table_header_labels = [
            'Personel', 'Tür', 'Maaş', 'Ders Saat', 'Ders Ücret',
            'Özel Ders', 'Prim', 'F.Mesai', 'Ek Ödeme', 'Avans', 'Kesinti',
            'Brüt', 'Net', 'Ödeme',
        ]
        col_widths = _bordro_list_col_widths(26.7)
        durum_style = {
            'odenen': ParagraphStyle(
                'BordroOdenen', fontName='VeraBd', fontSize=7, leading=8.5,
                alignment=1, textColor=colors.HexColor('#047857'),
            ),
            'odenmedi': ParagraphStyle(
                'BordroOdenmedi', fontName='VeraBd', fontSize=7, leading=8.5,
                alignment=1, textColor=colors.HexColor('#b45309'),
            ),
            'iptal': ParagraphStyle(
                'BordroIptal', fontName='VeraBd', fontSize=7, leading=8.5,
                alignment=1, textColor=colors.HexColor('#b91c1c'),
            ),
        }
        grup_baslik = ParagraphStyle(
            'BordroGrup', fontName='VeraBd', fontSize=10, leading=13,
            textColor=colors.HexColor('#12263f'), spaceBefore=2,
        )

        def ekle_grup(baslik, rows, grup):
            if not rows:
                return
            elements.append(Paragraph(baslik, grup_baslik))
            elements.append(Spacer(1, 1.5*mm))
            data = [_bordro_header_paragraphs(table_header_labels)]
            toplam_brut = toplam_net = 0
            for h in rows:
                data.append([
                    h.sozlesme.personel.tam_ad,
                    h.sozlesme.get_sozlesme_turu_display()[:10],
                    fmtp(h.sabit_maas),
                    str(float(h.toplam_ders_saati)),
                    fmtp(h.ders_ucreti_toplam),
                    fmtp(h.ozel_ders_hakedis_toplam) if h.ozel_ders_hakedis_toplam > 0 else '-',
                    fmtp(h.prim) if h.prim > 0 else '-',
                    fmtp(h.fazla_mesai) if h.fazla_mesai > 0 else '-',
                    fmtp(h.ek_odeme) if h.ek_odeme > 0 else '-',
                    fmtp(h.avans) if h.avans > 0 else '-',
                    fmtp(h.kesintiler) if h.kesintiler > 0 else '-',
                    fmtp(h.brut_toplam),
                    fmtp(h.net_hakedis),
                    Paragraph(
                        _bordro_odeme_etiket(h) + (
                            '<br/>' + '<br/>'.join(
                                f"{row['hesap_ad']} {fmtp(row['tutar'])} ₺"
                                for row in odeme_hesaplari.get(h.pk, [])
                            )
                            if odeme_hesaplari.get(h.pk) else ''
                        ),
                        durum_style[grup],
                    ),
                ])
                toplam_brut += float(h.brut_toplam)
                toplam_net += float(h.net_hakedis)
            data.append([
                f'TOPLAM ({len(rows)} kişi)', '', '', '', '', '', '', '', '', '',
                fmtp(toplam_brut), fmtp(toplam_net), '',
            ])
            toplam_zemin = colors.HexColor('#ECFDF5') if grup == 'odenen' else colors.HexColor('#FEF3C7')
            if grup == 'iptal':
                toplam_zemin = colors.HexColor('#FEE2E2')
            tbl = Table(data, colWidths=col_widths, repeatRows=1)
            tbl.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), primary),
                ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                ('FONTNAME', (0, 1), (-1, -1), 'Vera'),
                ('FONTSIZE', (0, 1), (-1, -1), 7.5),
                ('FONTNAME', (0, 0), (-1, 0), 'VeraBd'),
                ('FONTSIZE', (0, 0), (-1, 0), 7),
                ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('LEFTPADDING', (0, 0), (-1, -1), 3),
                ('RIGHTPADDING', (0, 0), (-1, -1), 3),
                ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#E2E8F0')),
                ('ALIGN', (2, 1), (11, -1), 'RIGHT'),
                ('ALIGN', (0, 1), (1, -1), 'LEFT'),
                ('ALIGN', (12, 1), (12, -2), 'CENTER'),
                ('FONTNAME', (0, -1), (-1, -1), 'VeraBd'),
                ('BACKGROUND', (0, -1), (-1, -1), toplam_zemin),
                ('ROWBACKGROUNDS', (0, 1), (-1, -2), [colors.white, colors.HexColor('#F8FAFC')]),
            ]))
            elements.append(tbl)
            elements.append(Spacer(1, 4*mm))

        ekle_grup(f'Ödenenler ({len(odenen)})', odenen, 'odenen')
        ekle_grup(f'Ödenmeyenler ({len(odenmedi)})', odenmedi, 'odenmedi')
        ekle_grup(f'İptal ({len(iptal)})', iptal, 'iptal')

        doc.build(elements)
        buf.seek(0)

    except ImportError:
        return JsonResponse({'success': False, 'error': 'PDF kütüphanesi (reportlab) yüklü değil.'}, status=500)
    except Exception as e:
        return JsonResponse({'success': False, 'error': f'PDF oluşturulamadı: {e}'}, status=500)

    filename = f'bordro_listesi_{ay}_{yil}.pdf'
    response = HttpResponse(buf.read(), content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{filename}"'
    return response


# ═══════════════════════════════════════════════════════════════
#  FİNANS ENTEGRASYONU — Maaş Giderleri
# ═══════════════════════════════════════════════════════════════

@require_module_permission("personel", manage_only=True)
@require_http_methods(['POST'])
def api_maas_gider_kaydet(request):
    from shared.permissions import user_has_module_permission
    if not user_has_module_permission(request.user,'finans',write=True):
        return JsonResponse({'success':False,'error':'Finansa aktarım yetkiniz yok.'},status=403)
    ctx,err=_aktif_sube_ctx(request)
    if err:return err
    from apps.personel.application.payroll_expense_service import export_payroll_expenses
    try:
        body=json.loads(request.body)
        result=export_payroll_expenses(ctx,body)
    except (ValueError,TypeError,AttributeError) as exc:
        return JsonResponse({'success':False,'error':str(exc)},status=400)
    return JsonResponse({'success':True,'data':result})


@require_module_permission('personel', manage_only=True)
@require_http_methods(['GET'])
def api_gider_kategorileri(request):
    from apps.finans.domain.gider_kategorisi import GiderKategorisi
    ctx,err=_aktif_sube_ctx(request)
    if err:return err
    rows=GiderKategorisi.objects.filter(kurum_id=ctx['kurum_id'],sube_id=ctx['sube_id'],aktif_mi=True).order_by('siralama','ad').values('id','ad','ikon','renk',ust_kategori_id=F('parent_id'))
    return JsonResponse({'success':True,'data':list(rows)})


@never_cache
@require_module_permission('personel', manage_only=True)
@require_http_methods(['GET'])
def api_finans_odeme_secenekleri(request):
    """Bordro ve avans ödeme modalı için şube kapsamlı finans seçenekleri ve yetkiler."""
    from apps.finans.application.cek_senet.cek_senet_helpers import (
        cek_senet_v2_enabled,
        is_cek_senet_yontemi,
    )
    from apps.finans.domain.financial_account import MaliHesap
    from apps.finans.domain.gider_kategorisi import GiderKategorisi
    from apps.finans.domain.payment_method import OdemeYontemi
    from apps.finans.constants.account_types import MaliHesapTipi
    from apps.finans.constants.payment_types import OdemeYontemiTipi
    from apps.personel.application.payroll_finance_service import is_model_a_enabled
    from shared.permissions import user_has_any_permission, user_has_module_permission

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err

    finans_write = user_has_module_permission(request.user, 'finans', write=True)
    finans_manage = user_has_any_permission(request.user, 'finans.manage')

    kategoriler = list(
        GiderKategorisi.objects.filter(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            aktif_mi=True,
        )
        .order_by('siralama', 'ad')
        .values('id', 'ad', 'ikon', 'renk', ust_kategori_id=F('parent_id'))
    )

    mali_hesaplar = list(
        MaliHesap.objects.filter(
            sube_id=ctx['sube_id'],
            sube__kurum_id=ctx['kurum_id'],
            aktif_mi=True,
            tip__in=[MaliHesapTipi.KASA, MaliHesapTipi.BANKA, MaliHesapTipi.POS],
        )
        .order_by('tip', 'ad')
    )
    from decimal import Decimal
    from apps.finans.infrastructure.bakiye_hareketi_repository import BakiyeHareketiRepository
    mali_hesaplar = [
        {
            'id': hesap.pk,
            'ad': hesap.ad,
            'hesap_turu': hesap.tip,
            'bakiye': float(Decimal(BakiyeHareketiRepository.son_bakiye(hesap.pk)).quantize(Decimal('0.01'))),
        }
        for hesap in mali_hesaplar
    ]

    yontem_qs = OdemeYontemi.objects.filter(
        kurum_id=ctx['kurum_id'],
        mali_hesap__sube_id=ctx['sube_id'],
        mali_hesap__aktif_mi=True,
        aktif_mi=True,
    ).filter(
        Q(mali_hesap__tip=MaliHesapTipi.KASA, tip=OdemeYontemiTipi.NAKIT)
        | Q(mali_hesap__tip=MaliHesapTipi.BANKA, tip=OdemeYontemiTipi.HAVALE_EFT)
        | Q(mali_hesap__tip=MaliHesapTipi.POS, tip=OdemeYontemiTipi.POS)
    ).select_related('mali_hesap').order_by('ad')

    mali_hesap_id_param = request.GET.get('mali_hesap_id')
    if mali_hesap_id_param:
        try:
            yontem_qs = yontem_qs.filter(mali_hesap_id=int(mali_hesap_id_param))
        except (TypeError, ValueError):
            return JsonResponse({'success': False, 'error': 'Geçersiz mali_hesap_id.'}, status=400)

    filter_cek = cek_senet_v2_enabled()
    odeme_yontemleri = [
        {
            'id': y.id,
            'ad': y.ad,
            'mali_hesap_id': y.mali_hesap_id,
            'tip': y.tip,
        }
        for y in yontem_qs
        if not (filter_cek and is_cek_senet_yontemi(y))
    ]

    from apps.finans.application.tanimlar.masraf_turu_seed import ensure_masraf_turleri
    from apps.finans.domain.finansman_tanimlari import MasrafTuru

    masraf_qs = MasrafTuru.objects.filter(kurum_id=ctx['kurum_id'], aktif_mi=True)
    if not masraf_qs.exists():
        ensure_masraf_turleri(ctx['kurum_id'])
        masraf_qs = MasrafTuru.objects.filter(kurum_id=ctx['kurum_id'], aktif_mi=True)
    masraf_turleri = [
        {
            'id': m.id,
            'ad': m.ad,
            'kesinti_turu': m.kesinti_turu,
            'varsayilan_tutar': float(Decimal(m.varsayilan_tutar or 0).quantize(Decimal('0.01'))),
        }
        for m in masraf_qs.order_by('siralama', 'ad')
    ]

    return JsonResponse({
        'success': True,
        'data': {
            'model_a_enabled': is_model_a_enabled(),
            'finans_write': finans_write,
            'finans_manage': finans_manage,
            'gider_kategorileri': kategoriler,
            'mali_hesaplar': mali_hesaplar,
            'odeme_yontemleri': odeme_yontemleri,
            'masraf_turleri': masraf_turleri,
        },
    })
