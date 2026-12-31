"""Bordro PDF üretimi ve finans entegrasyon uçları."""
from apps.personel.interfaces.sozlesme_api.common import *  # noqa: F401,F403

from apps.personel.interfaces.sozlesme_api.common import (
    _AY_ADLARI, _aktif_sube_ctx, _ay_adi, _ctx, _dec, _guard_contract,
    _guard_contract_update, _parse_int, _parse_json_dict, _personel_iban_fields,
    _reject_if_other_sube, _serialize_avans, _serialize_hakedis,
    _serialize_hakedis_list, _serialize_sozlesme, logger,
)

from apps.personel.interfaces.sozlesme_api.advances_reports import _load_personel_odeme_gecmisi

def _request_generated_by(request) -> str:
    user = getattr(request, 'user', None)
    if user and getattr(user, 'is_authenticated', False):
        return user.get_full_name() or user.username or ''
    return ''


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


def _build_bordro_pdf_single(hakedis, *, generated_by: str = ''):
    from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
    from apps.personel.application.payroll_pdf_service import render_bordro_tekil_pdf

    hesaplar = load_odeme_hesaplari([hakedis]).get(hakedis.pk, [])
    return render_bordro_tekil_pdf(hakedis, hesaplar, generated_by=generated_by)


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

    from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
    from apps.personel.application.payroll_pdf_service import render_odeme_gecmisi_pdf

    payments = load_odeme_hesaplari(hakedisler) if (detailed and hakedisler) else {}
    try:
        pdf_bytes = render_odeme_gecmisi_pdf(
            personel,
            ctx['egitim_yili'],
            hakedisler,
            avanslar,
            payments,
            detailed=detailed,
            generated_by=_request_generated_by(request),
        )
    except Exception:
        logger.exception('Ödeme geçmişi PDF üretimi başarısız (personel_id=%s).', personel_id)
        return JsonResponse({'success': False, 'error': 'Ödeme geçmişi PDF dosyası oluşturulamadı.'}, status=500)

    prefix = 'odeme_gecmisi_detay' if detailed else 'odeme_gecmisi'
    filename = f'{prefix}_{personel.tam_ad.replace(" ", "_")}.pdf'
    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
    return response


@never_cache
@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_bordro_pdf_tekil(request, pk):
    """Tek bir hakediş için merkezi PdfExportService (Playwright) PDF indir."""
    hakedis = AylikHakedis.objects.select_related(
        'sozlesme', 'sozlesme__personel', 'sozlesme__kurum', 'sozlesme__sube',
    ).prefetch_related('birebir_hakedisler__ders').filter(pk=pk).first()
    if not hakedis:
        return JsonResponse({'success': False, 'error': 'Hakediş bulunamadı.'}, status=404)
    blocked = _reject_if_other_sube(request, hakedis)
    if blocked:
        return blocked

    try:
        pdf_bytes = _build_bordro_pdf_single(hakedis, generated_by=_request_generated_by(request))
    except Exception:
        logger.exception('Tekil bordro PDF üretimi başarısız (pk=%s).', pk)
        return JsonResponse({'success': False, 'error': 'Bordro PDF dosyası oluşturulamadı.'}, status=500)

    personel_ad = hakedis.sozlesme.personel.tam_ad.replace(' ', '_')
    filename = f'bordro_{personel_ad}_{hakedis.ay}_{hakedis.yil}.pdf'

    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
    return response


@require_module_permission("personel", manage_only=True)
@require_http_methods(['GET'])
def api_bordro_pdf_toplu(request):
    """Belirli ay/yıl için tüm bordroları merkezi PdfExportService ile tek PDF'de birleştir."""
    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    kurum_id = ctx['kurum_id']
    ey_id = ctx['egitim_yili_id']
    try:
        yil = _parse_int(request.GET.get('yil', date.today().year), 'Yıl')
        ay = _parse_int(request.GET.get('ay', date.today().month), 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if not (1 <= ay <= 12) or yil < 2000:
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)

    hakedisler = AylikHakedis.objects.filter(
        sozlesme__kurum_id=kurum_id,
        sozlesme__sube_id=ctx['sube_id'],
        sozlesme__egitim_yili_id=ey_id,
        yil=yil,
        ay=ay,
    ).select_related(
        'sozlesme', 'sozlesme__personel', 'sozlesme__kurum', 'sozlesme__sube',
    ).order_by('sozlesme__personel__soyad')

    kayitlar = list(hakedisler)
    if not kayitlar:
        return JsonResponse({'success': False, 'error': 'Bu ay için hakediş bulunamadı.'}, status=404)

    from apps.kurum.domain.models import Kurum
    from apps.personel.application.payroll_finance_service import load_odeme_hesaplari
    from apps.personel.application.payroll_pdf_service import render_bordro_toplu_pdf

    kurum = Kurum.objects.filter(pk=kurum_id).first()
    sube_ad = kayitlar[0].sozlesme.sube.ad if kayitlar[0].sozlesme.sube else ''
    odeme_hesaplari = load_odeme_hesaplari(kayitlar)

    try:
        pdf_bytes = render_bordro_toplu_pdf(
            kurum,
            ay,
            yil,
            kayitlar,
            odeme_hesaplari,
            sube_ad=sube_ad,
            generated_by=_request_generated_by(request),
        )
    except Exception:
        logger.exception('Toplu bordro PDF üretimi başarısız (yil=%s, ay=%s).', yil, ay)
        return JsonResponse({'success': False, 'error': 'Toplu bordro PDF dosyası oluşturulamadı.'}, status=500)

    filename = f'bordro_listesi_{ay}_{yil}.pdf'
    response = HttpResponse(pdf_bytes, content_type='application/pdf')
    response['Content-Disposition'] = content_disposition_header(True, filename)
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


@never_cache
@require_module_permission('personel', manage_only=True)
@require_http_methods(['GET'])
def api_bordro_eft_excel(request):
    """Aktif ayın ödenecek bordroları için Banka EFT/Havale Excel listesi."""
    from apps.personel.application.export import build_export_meta
    from apps.personel.application.iban import account_holder_label, normalize_tr_iban, validate_tr_iban
    from shared.export import ExcelExportService
    from shared.export.style_manager import ExportColumn, ExportStat

    ctx, err = _aktif_sube_ctx(request)
    if err:
        return err
    try:
        yil = _parse_int(request.GET.get('yil', date.today().year), 'Yıl')
        ay = _parse_int(request.GET.get('ay', date.today().month), 'Ay')
    except ValueError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    if not (1 <= ay <= 12) or yil < 2000:
        return JsonResponse({'success': False, 'error': 'Geçersiz yıl/ay.'}, status=400)

    ids_raw = (request.GET.get('ids') or '').strip()
    id_filter = None
    if ids_raw:
        try:
            id_filter = [int(x) for x in ids_raw.split(',') if x.strip()]
        except ValueError:
            return JsonResponse({'success': False, 'error': 'Seçili bordro kimlikleri geçersiz.'}, status=400)
        if not id_filter:
            return JsonResponse({'success': False, 'error': 'Seçili bordro kimlikleri geçersiz.'}, status=400)

    qs = AylikHakedis.objects.filter(
        sozlesme__kurum_id=ctx['kurum_id'],
        sozlesme__sube_id=ctx['sube_id'],
        sozlesme__egitim_yili_id=ctx['egitim_yili_id'],
        yil=yil, ay=ay,
        net_hakedis__gt=0,
    ).exclude(durum=HakedisDurumu.IPTAL).select_related(
        'sozlesme', 'sozlesme__personel',
    ).order_by('sozlesme__personel__ad', 'sozlesme__personel__soyad')
    if id_filter:
        qs = qs.filter(pk__in=id_filter)

    ay_ad = _ay_adi(ay)
    rows = []
    toplam_tutar = Decimal('0.00')
    eksik_iban = 0
    for h in qs:
        p = h.sozlesme.personel
        iban = normalize_tr_iban(getattr(p, 'iban', '') or '')
        iban_err = validate_tr_iban(iban) if iban else 'Eksik'
        iban_durum = 'Eksik' if not iban else ('Geçersiz' if iban_err else 'Geçerli')
        if iban_durum != 'Geçerli':
            eksik_iban += 1
        toplam_tutar += Decimal(str(h.net_hakedis or 0))
        rows.append({
            'personel': p.tam_ad,
            'hesap_sahibi': account_holder_label(p) or p.tam_ad,
            'iban': iban,
            'tutar': float(Decimal(str(h.net_hakedis or 0)).quantize(Decimal('0.01'))),
            'durum': h.get_durum_display(),
            'aciklama': f'{ay_ad} {yil} Maaş Ödemesi',
            'iban_durumu': iban_durum,
        })

    if not rows:
        return JsonResponse({'success': False, 'error': 'EFT listesi için ödenecek pozitif netli bordro bulunamadı.'}, status=404)

    columns = [
        ExportColumn(key='personel', label='Personel', type='text', width=26, wrap=True),
        ExportColumn(key='hesap_sahibi', label='Alıcı / Hesap Sahibi', type='text', width=26, wrap=True),
        ExportColumn(key='iban', label='IBAN', type='text', width=30),
        ExportColumn(key='tutar', label='Ödenecek Tutar (TL)', type='currency', width=20),
        ExportColumn(key='durum', label='Bordro Durumu', type='text', width=16),
        ExportColumn(key='aciklama', label='Ödeme Açıklaması', type='text', width=28),
        ExportColumn(key='iban_durumu', label='IBAN Durumu', type='text', width=15),
    ]
    stats = [
        ExportStat(label='Ödeme Satırı', value=len(rows), type='integer'),
        ExportStat(label='Toplam Tutar', value=float(toplam_tutar), type='currency'),
        ExportStat(label='Geçerli IBAN', value=len(rows) - eksik_iban, type='integer'),
        ExportStat(label='Eksik/Geçersiz IBAN', value=eksik_iban, type='integer'),
    ]
    meta = build_export_meta(request, ctx, report_title=f'BANKA EFT LİSTESİ — {ay_ad.upper()} {yil}')
    return ExcelExportService.export(rows, columns, meta=meta, stats=stats, filename=f'bordro_eft_{ay}_{yil}')

