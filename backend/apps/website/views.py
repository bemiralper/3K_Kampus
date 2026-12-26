"""Website views — public + admin CRUD."""
import json
import os
import uuid
from datetime import time

from django.core.files.base import ContentFile
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Count
from django.db.utils import OperationalError, ProgrammingError
from django.http import JsonResponse
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_http_methods

from apps.kurum.domain.models import Kurum
from apps.kurum.branding import normalize_map_embed_url, build_map_embed_from_address
from apps.website.seed_defaults import (
    LANDING_KURUM_KOD,
    seed_website_defaults,
    ensure_website_defaults,
    resolve_landing_kurum,
)
from apps.website.footer_defaults import ensure_site_footer_links
from apps.website.yasal_defaults import ensure_yasal_metinler, upgrade_yasal_metin_if_needed
from apps.website.models import (
    SiteSettings, SiteSocialLink, SiteFooterLink, HeroSlide, Duyuru,
    SinavTakvim, SinavGorselArsiv, NedenKart, BasariIstatistik, OgrenciYorumu, SSS,
    YasalMetin, IletisimMesaji,
)
from apps.website.serializers import (
    build_landing_payload, serialize_duyuru, serialize_yasal,
    serialize_iletisim_mesaji, serialize_site_settings,
    serialize_social_link, serialize_footer_link, serialize_hero_slide,
    serialize_sinav, serialize_sinav_gorsel, serialize_neden_kart, serialize_basari,
    serialize_yorum, serialize_sss,
)


def _get_kurum_by_kod(kod):
    return Kurum.objects.filter(kod__iexact=kod.strip(), aktif_mi=True).first()


def _resolve_public_kurum(kod):
    """Public site — kod eşleşmezse landing kurumuna düş (anasayfa ile aynı mantık)."""
    return _get_kurum_by_kod(kod) or resolve_landing_kurum(kod)


def _parse_json(request):
    try:
        return json.loads(request.body.decode('utf-8') or '{}')
    except json.JSONDecodeError:
        return None


def _schema_migration_error_response(exc: Exception):
    """Eksik migration durumunda HTML 500 yerine anlaşılır JSON döndür."""
    if not isinstance(exc, (ProgrammingError, OperationalError)):
        return None
    msg = str(exc).lower()
    if 'column' not in msg and 'relation' not in msg and 'does not exist' not in msg:
        return None
    return JsonResponse({
        'success': False,
        'error': (
            'Veritabanı şeması güncel değil. '
            'Sunucuda migration çalıştırın: python manage.py migrate '
            '(Docker: docker compose -f docker-compose.dev.yml exec backend python manage.py migrate)'
        ),
    }, status=503)


def _require_auth(request, *, write: bool = False, extra_write_modules=()):
    from shared.permissions import user_has_module_permission, user_has_permission

    if not request.user.is_authenticated:
        return JsonResponse({'success': False, 'error': 'Yetkilendirme gerekli'}, status=401)
    if user_has_module_permission(request.user, 'website', write=write):
        return None
    if request.user.is_superuser or user_has_permission(request.user, 'sistem.admin'):
        return None
    if user_has_permission(request.user, 'kurum.manage'):
        return None
    if write:
        for module in extra_write_modules:
            if user_has_module_permission(request.user, module, write=True):
                return None
    if not write:
        return None
    return JsonResponse({'success': False, 'error': 'Bu işlem için yetkiniz yok.'}, status=403)


def _upload_image(request, instance, field_name, file_key, max_mb=5):
    if file_key not in request.FILES:
        return JsonResponse({'success': False, 'error': 'Dosya bulunamadı'}, status=400)
    uploaded = request.FILES[file_key]
    if uploaded.size > max_mb * 1024 * 1024:
        return JsonResponse({'success': False, 'error': f'Dosya boyutu {max_mb}MB\'dan küçük olmalıdır'}, status=400)
    content_type = (uploaded.content_type or '').lower()
    if content_type not in {'image/jpeg', 'image/png', 'image/gif', 'image/webp'}:
        return JsonResponse({'success': False, 'error': 'Geçersiz dosya tipi'}, status=400)
    old = getattr(instance, field_name)
    if old:
        old.delete(save=False)
    setattr(instance, field_name, uploaded)
    instance.save()
    return None


def _copy_sinav_gorsel(source, target):
    """Sınav görselini yeni kayda kopyalar. Dosyalar birbirinden bağımsız kalır."""
    if not source.gorsel or source.pk == target.pk:
        return
    with source.gorsel.open('rb') as handle:
        payload = handle.read()
    filename = os.path.basename(source.gorsel.name) or 'gorsel.jpg'
    if target.gorsel:
        target.gorsel.delete(save=False)
    target.gorsel.save(filename, ContentFile(payload), save=True)


# ── Public API ──

@csrf_exempt
def api_public_landing(request, kod):
    if request.method != 'GET':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    kurum = _resolve_public_kurum(kod)
    if not kurum:
        return JsonResponse({'success': False, 'error': 'Kurum bulunamadı'}, status=404)
    ensure_website_defaults(kurum)
    ensure_site_footer_links(kurum)
    ensure_yasal_metinler(kurum, upgrade_placeholders=True)
    return JsonResponse({'success': True, 'data': build_landing_payload(kurum, request)})


@csrf_exempt
def api_public_duyuru_detail(request, kod, slug):
    if request.method != 'GET':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    kurum = _resolve_public_kurum(kod)
    if not kurum:
        return JsonResponse({'success': False, 'error': 'Kurum bulunamadı'}, status=404)
    from apps.website.application.content_service import published_content_qs, serialize_public_content
    from apps.website.cms_models import ContentEntry

    entry = published_content_qs(kurum.id).filter(
        slug=slug,
        kind__in=(ContentEntry.KIND_DUYURU, ContentEntry.KIND_HABER, ContentEntry.KIND_BLOG),
    ).first()
    if entry:
        ContentEntry.objects.filter(pk=entry.pk).update(view_count=entry.view_count + 1)
        return JsonResponse({
            'success': True,
            'data': serialize_public_content(entry, request, full=True),
        })
    duyuru = Duyuru.objects.filter(kurum=kurum, slug=slug, aktif=True).first()
    if not duyuru:
        return JsonResponse({'success': False, 'error': 'Duyuru bulunamadı'}, status=404)
    return JsonResponse({'success': True, 'data': serialize_duyuru(duyuru, request, include_content=True)})


@csrf_exempt
def api_public_yasal_detail(request, kod, tur):
    if request.method != 'GET':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    kurum = _resolve_public_kurum(kod)
    if not kurum:
        return JsonResponse({'success': False, 'error': 'Kurum bulunamadı'}, status=404)
    metin = YasalMetin.objects.filter(kurum=kurum, tur=tur).first()
    if metin:
        if not metin.aktif:
            return JsonResponse({'success': False, 'error': 'Yasal metin bulunamadı'}, status=404)
        if upgrade_yasal_metin_if_needed(metin):
            metin.refresh_from_db()
    else:
        ensure_yasal_metinler(kurum, upgrade_placeholders=True)
        metin = YasalMetin.objects.filter(kurum=kurum, tur=tur, aktif=True).first()
    if not metin:
        return JsonResponse({'success': False, 'error': 'Yasal metin bulunamadı'}, status=404)
    return JsonResponse({'success': True, 'data': serialize_yasal(metin)})


@csrf_exempt
def api_public_iletisim(request, kod):
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    kurum = _resolve_public_kurum(kod)
    if not kurum:
        return JsonResponse({'success': False, 'error': 'Kurum bulunamadı'}, status=404)
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
    ad_soyad = (data.get('ad_soyad') or '').strip()
    telefon = (data.get('telefon') or '').strip()
    mesaj = (data.get('mesaj') or '').strip()
    if not ad_soyad or not telefon:
        return JsonResponse({'success': False, 'error': 'Ad soyad ve telefon zorunludur'}, status=400)
    if not mesaj:
        mesaj = '—'
    msg = IletisimMesaji.objects.create(
        kurum=kurum, ad_soyad=ad_soyad, telefon=telefon, mesaj=mesaj,
    )
    return JsonResponse({'success': True, 'message': 'Mesajınız alındı', 'data': serialize_iletisim_mesaji(msg)})


# ── Admin helpers ──

def _admin_kurum(request, *, extra_write_modules=()):
    """Kurumsal site yönetimi — oturumdaki veya mevcut kurum; otomatik oluşturma yok."""
    write = request.method not in ('GET', 'HEAD', 'OPTIONS')
    err = _require_auth(request, write=write, extra_write_modules=extra_write_modules)
    if err:
        return None, err

    from shared.context import get_secili_kurum_id

    kurum_id = get_secili_kurum_id(request)
    if kurum_id:
        kurum = Kurum.objects.filter(id=kurum_id, aktif_mi=True).first()
        if kurum:
            return kurum, None

    kurum_kod = (request.GET.get('kurum_kod') or '').strip()
    if kurum_kod:
        kurum = _get_kurum_by_kod(kurum_kod)
        if kurum:
            return kurum, None

    kurum = resolve_landing_kurum(LANDING_KURUM_KOD)
    if kurum:
        return kurum, None

    return None, JsonResponse({
        'success': False,
        'error': 'Kurum bulunamadı. Önce Kurum Yönetimi üzerinden kurum tanımlayın.',
    }, status=404)


def _apply_model_update(obj, data, updatable_fields):
    """JSON string değerlerini model alan tiplerine dönüştürür (tarih/saat vb.)."""
    for f in updatable_fields:
        if f not in data:
            continue
        raw = data[f]
        field = obj._meta.get_field(f)
        if raw is None or raw == '':
            if getattr(field, 'null', False) or getattr(field, 'blank', False):
                setattr(obj, f, None)
            continue
        setattr(obj, f, field.to_python(raw))


def _generic_list_create(request, model, serializer_fn, kurum, extra_fields=None):
    if request.method == 'GET':
        qs = model.objects.filter(kurum=kurum)
        return JsonResponse({'success': True, 'data': [serializer_fn(obj, request) if 'request' in serializer_fn.__code__.co_varnames else serializer_fn(obj) for obj in qs]})
    if request.method == 'POST':
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        fields = {k: data[k] for k in (extra_fields or data.keys()) if k in data and k not in ('id', 'kurum')}
        obj = model.objects.create(kurum=kurum, **fields)
        ser = serializer_fn(obj, request) if 'request' in serializer_fn.__code__.co_varnames else serializer_fn(obj)
        return JsonResponse({'success': True, 'data': ser}, status=201)
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


def _generic_detail(request, model, serializer_fn, pk, kurum, updatable_fields):
    obj = get_object_or_404(model, pk=pk, kurum=kurum)
    if request.method == 'GET':
        ser = serializer_fn(obj, request) if 'request' in serializer_fn.__code__.co_varnames else serializer_fn(obj)
        return JsonResponse({'success': True, 'data': ser})
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        _apply_model_update(obj, data, updatable_fields)
        obj.save()
        obj.refresh_from_db()
        ser = serializer_fn(obj, request) if 'request' in serializer_fn.__code__.co_varnames else serializer_fn(obj)
        return JsonResponse({'success': True, 'data': ser})
    if request.method == 'DELETE':
        obj.delete()
        return JsonResponse({'success': True, 'message': 'Silindi'})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_landing_data(request):
    try:
        kurum, err = _admin_kurum(request)
        if err:
            return err
        if request.method != 'GET':
            return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
        ensure_website_defaults(kurum)
        ensure_site_footer_links(kurum)
        ensure_yasal_metinler(kurum, upgrade_placeholders=True)
        return JsonResponse({
            'success': True,
            'data': build_landing_payload(kurum, request),
            'kurum_id': kurum.id,
            'kurum_kod': kurum.kod,
            'kurum_ad': kurum.ad,
        })
    except Exception as exc:
        schema_err = _schema_migration_error_response(exc)
        if schema_err:
            return schema_err
        raise


@csrf_exempt
def api_admin_seed_defaults(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    overwrite = request.GET.get('overwrite') == '1'
    result = seed_website_defaults(kurum, overwrite_settings=overwrite)
    return JsonResponse({
        'success': True,
        'message': 'Varsayılan site içerikleri yüklendi',
        'data': build_landing_payload(kurum, request),
        'seed': result,
    })


@csrf_exempt
def api_admin_settings(request):
    try:
        kurum, err = _admin_kurum(request)
        if err:
            return err
        settings, _ = SiteSettings.objects.get_or_create(kurum=kurum)
        ensure_website_defaults(kurum)
        settings.refresh_from_db()
        if request.method == 'GET':
            return JsonResponse({'success': True, 'data': serialize_site_settings(settings, request)})
        if request.method in ('PUT', 'PATCH'):
            data = _parse_json(request)
            if data is None:
                return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
            for f in [
                'telefon', 'whatsapp', 'eposta', 'adres', 'calisma_saatleri',
                'hero_baslik', 'hero_alt_baslik', 'hero_slogan', 'hero_maddeler',
                'hero_rotating_words', 'hero_gallery',
                'neden_baslik', 'neden_alt_baslik', 'ders_formatlari_config', 'landing_bolumleri',
                'landing_section_order',
                'landing_sections_hidden',
                'anasayfa_duyuru_limit',
                'yorumlar_goster', 'sss_goster',
                'tanitim_baslik', 'tanitim_icerik', 'youtube_video_id',
                'harita_goster', 'harita_embed_url', 'footer_copyright', 'footer_baslik', 'footer_aciklama',
                'footer_marka_metni',
                'ticari_unvan', 'mersis_no', 'vergi_no', 'ticaret_sicil_no',
                'seo_baslik', 'seo_aciklama',
                'seo_anahtar_kelimeler', 'seo_canonical_url', 'seo_og_image_url',
                'google_site_verification',
                'google_analytics_id', 'seo_robots_index',
            ]:
                if f in data:
                    setattr(settings, f, data[f])
            if 'anasayfa_duyuru_limit' in data:
                try:
                    settings.anasayfa_duyuru_limit = max(1, min(12, int(data['anasayfa_duyuru_limit'])))
                except (TypeError, ValueError):
                    settings.anasayfa_duyuru_limit = 6
            if 'harita_goster' in data:
                settings.harita_goster = bool(data['harita_goster'])
            if 'harita_embed_url' in data:
                settings.harita_embed_url = normalize_map_embed_url(settings.harita_embed_url)
            elif (
                settings.harita_goster
                and 'adres' in data
                and (settings.harita_embed_url or '').strip() == ''
                and (settings.adres or '').strip()
            ):
                settings.harita_embed_url = build_map_embed_from_address(settings.adres)
            if 'landing_sections_hidden' in data:
                hidden = settings.landing_sections_hidden or []
                settings.yorumlar_goster = 'yorumlar' not in hidden
                settings.sss_goster = 'sss' not in hidden
            elif 'yorumlar_goster' in data or 'sss_goster' in data:
                hidden = list(settings.landing_sections_hidden or [])
                if not settings.yorumlar_goster and 'yorumlar' not in hidden:
                    hidden.append('yorumlar')
                elif settings.yorumlar_goster and 'yorumlar' in hidden:
                    hidden.remove('yorumlar')
                if not settings.sss_goster and 'sss' not in hidden:
                    hidden.append('sss')
                elif settings.sss_goster and 'sss' in hidden:
                    hidden.remove('sss')
                settings.landing_sections_hidden = hidden
            settings.save()
            return JsonResponse({'success': True, 'data': serialize_site_settings(settings, request)})
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    except Exception as exc:
        schema_err = _schema_migration_error_response(exc)
        if schema_err:
            return schema_err
        raise


@csrf_exempt
def api_admin_social_links(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, SiteSocialLink, serialize_social_link, kurum,
        extra_fields=['platform', 'url', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_social_link_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, SiteSocialLink, serialize_social_link, pk, kurum, ['platform', 'url', 'sira', 'aktif'])


@csrf_exempt
def api_admin_footer_links(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, SiteFooterLink, serialize_footer_link, kurum,
        extra_fields=['kolon', 'etiket', 'url', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_footer_link_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, SiteFooterLink, serialize_footer_link, pk, kurum, ['kolon', 'etiket', 'url', 'sira', 'aktif'])


@csrf_exempt
def api_admin_hero_slides(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method == 'GET':
        data = [serialize_hero_slide(s, request) for s in HeroSlide.objects.filter(kurum=kurum)]
        return JsonResponse({'success': True, 'data': data})
    if request.method == 'POST':
        sira = HeroSlide.objects.filter(kurum=kurum).count()
        slide = HeroSlide.objects.create(kurum=kurum, sira=sira)
        return JsonResponse({'success': True, 'data': serialize_hero_slide(slide, request)}, status=201)
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_hero_slide_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    slide = get_object_or_404(HeroSlide, pk=pk, kurum=kurum)
    if request.method == 'GET':
        return JsonResponse({'success': True, 'data': serialize_hero_slide(slide, request)})
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        for f in ['sira', 'aktif']:
            if f in data:
                setattr(slide, f, data[f])
        slide.save()
        return JsonResponse({'success': True, 'data': serialize_hero_slide(slide, request)})
    if request.method == 'DELETE':
        slide.delete()
        return JsonResponse({'success': True, 'message': 'Silindi'})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_hero_slide_upload(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    slide = get_object_or_404(HeroSlide, pk=pk, kurum=kurum)
    upload_err = _upload_image(request, slide, 'gorsel', 'gorsel')
    if upload_err:
        return upload_err
    return JsonResponse({'success': True, 'data': serialize_hero_slide(slide, request)})


@csrf_exempt
def api_admin_duyurular(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method == 'GET':
        data = [serialize_duyuru(d, request, include_content=True) for d in Duyuru.objects.filter(kurum=kurum)]
        return JsonResponse({'success': True, 'data': data})
    if request.method == 'POST':
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        d = Duyuru.objects.create(
            kurum=kurum,
            baslik=data.get('baslik', 'Yeni Duyuru'),
            ozet=data.get('ozet', ''),
            icerik=data.get('icerik', ''),
            yayin_tarihi=data.get('yayin_tarihi') or None,
            aktif=data.get('aktif', True),
            sira=data.get('sira', 0),
        )
        return JsonResponse({'success': True, 'data': serialize_duyuru(d, request, include_content=True)}, status=201)
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_duyuru_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    d = get_object_or_404(Duyuru, pk=pk, kurum=kurum)
    if request.method == 'GET':
        return JsonResponse({'success': True, 'data': serialize_duyuru(d, request, include_content=True)})
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        for f in ['baslik', 'ozet', 'icerik', 'yayin_tarihi', 'aktif', 'sira', 'slug']:
            if f in data:
                val = data[f]
                if f == 'yayin_tarihi' and val in ('', None):
                    val = None
                elif f == 'yayin_tarihi' and val:
                    val = Duyuru._meta.get_field('yayin_tarihi').to_python(val)
                setattr(d, f, val)
        d.save()
        d.refresh_from_db()
        return JsonResponse({'success': True, 'data': serialize_duyuru(d, request, include_content=True)})
    if request.method == 'DELETE':
        d.delete()
        return JsonResponse({'success': True, 'message': 'Silindi'})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_duyuru_upload(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    d = get_object_or_404(Duyuru, pk=pk, kurum=kurum)
    upload_err = _upload_image(request, d, 'kapak_gorseli', 'kapak_gorseli')
    if upload_err:
        return upload_err
    return JsonResponse({'success': True, 'data': serialize_duyuru(d, request, include_content=True)})


def _sinav_group(sinav):
    """Aynı sınavın uygulama günleri. Grupsuz kayıt yalnızca kendisidir."""
    if not sinav.grup_id:
        return SinavTakvim.objects.filter(pk=sinav.pk, kurum_id=sinav.kurum_id)
    return SinavTakvim.objects.filter(kurum_id=sinav.kurum_id, grup_id=sinav.grup_id)


def _clear_sinav_gorsel(sinav):
    """Sınavın görsel bağını, aynı gruptaki her günden kaldırır. Arşiv dosyası durur."""
    for member in _sinav_group(sinav):
        if member.gorsel:
            member.gorsel.delete(save=False)
        member.gorsel_arsiv = None
        member.save(update_fields=['gorsel', 'gorsel_arsiv'])


def _normalize_etiketler(raw):
    parts = []
    seen = set()
    for piece in str(raw or '').replace(';', ',').split(','):
        tag = ' '.join(piece.split())
        if not tag:
            continue
        key = tag.casefold()
        if key in seen:
            continue
        seen.add(key)
        parts.append(tag)
    return ', '.join(parts)[:300]


def _archive_or_error(kurum, raw):
    if raw in (None, '', 0):
        return None, None
    try:
        arsiv_id = int(raw)
    except (TypeError, ValueError):
        return None, 'Geçersiz görsel'
    arsiv = SinavGorselArsiv.objects.filter(pk=arsiv_id, kurum=kurum).first()
    if arsiv is None:
        return None, 'Arşiv görseli bulunamadı'
    return arsiv, None


def _bind_sinav_arsiv(rows, arsiv):
    """Gruptaki günleri aynı arşiv kaydına bağlar. Sınava ayrı dosya yazmaz."""
    target_id = arsiv.id if arsiv is not None else None
    for row in rows:
        if row.gorsel_arsiv_id == target_id and not row.gorsel:
            continue
        row.gorsel_arsiv = arsiv
        if row.gorsel:
            row.gorsel.delete(save=False)
        row.save(update_fields=['gorsel_arsiv', 'gorsel'])


def _propagate_sinav_gorsel(source):
    """Gruptaki diğer günlere görseli kopyalar. Tek günlük kayıtta iş yoktur."""
    if not source.grup_id or not source.gorsel:
        return
    others = SinavTakvim.objects.filter(
        kurum_id=source.kurum_id, grup_id=source.grup_id,
    ).exclude(pk=source.pk)
    for other in others:
        _copy_sinav_gorsel(source, other)


def _parse_clock(raw, field_name):
    if raw is None or raw == '':
        return None
    return SinavTakvim._meta.get_field(field_name).to_python(raw)


def _parse_gunler(raw_gunler):
    if not isinstance(raw_gunler, list) or not raw_gunler:
        raise ValueError('En az bir gün ekleyin')
    parsed = []
    seen = set()
    for item in raw_gunler:
        if not isinstance(item, dict) or not item.get('tarih'):
            raise ValueError('Her günün tarihi seçilmelidir')
        tarih = SinavTakvim._meta.get_field('tarih').to_python(item['tarih'])
        saat = _parse_clock(item.get('saat'), 'saat')
        saat_bitis = _parse_clock(item.get('saat_bitis'), 'saat_bitis')
        if saat_bitis and not saat:
            raise ValueError('Bitiş saati için başlangıç saati de seçilmelidir')
        if saat and saat_bitis and saat_bitis <= saat:
            raise ValueError('Bitiş saati başlangıçtan sonra olmalıdır')
        key = (
            tarih.isoformat(),
            saat.strftime('%H:%M') if saat else '',
            saat_bitis.strftime('%H:%M') if saat_bitis else '',
        )
        if key in seen:
            raise ValueError('Aynı tarih ve saat iki kez yazılamaz')
        seen.add(key)
        gun_id = item.get('id')
        try:
            gun_id = int(gun_id) if gun_id else None
        except (TypeError, ValueError):
            raise ValueError('Geçersiz gün') from None
        parsed.append({
            'id': gun_id,
            'tarih': tarih,
            'saat': saat,
            'saat_bitis': saat_bitis,
        })
    ids = [gun['id'] for gun in parsed if gun['id']]
    if len(ids) != len(set(ids)):
        raise ValueError('Aynı gün iki kez gönderilemez')
    parsed.sort(key=lambda gun: (gun['tarih'], gun['saat'] or time.min))
    return parsed


def _shared_sinav_values(data):
    tur = data.get('tur') or 'LGS'
    yayin = data.get('yayin_adi') or ''
    baslik = (data.get('baslik') or '').strip() or f'{yayin or tur} Deneme Sınavı'
    values = {
        'tur': tur,
        'kapsam': data.get('kapsam') or 'turkiye_geneli',
        'baslik': baslik,
        'yayin_adi': yayin,
        'aciklama': data.get('aciklama') or '',
    }
    if 'aktif' in data:
        values['aktif'] = bool(data.get('aktif'))
    return values


def _sinav_group_payload(request, rows):
    rows = sorted(rows, key=lambda row: (row.tarih, row.saat or time.min))
    primary = rows[0]
    return {
        'id': primary.id,
        'grup_id': str(primary.grup_id) if primary.grup_id else None,
        'gunler': [serialize_sinav(row, request) for row in rows],
    }


def _create_sinav_with_gunler(request, kurum, data):
    try:
        gunler = _parse_gunler(data.get('gunler'))
        shared = _shared_sinav_values(data)
    except Exception as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    grup_id = uuid.uuid4() if len(gunler) > 1 else None
    rows = []
    try:
        with transaction.atomic():
            for gun in gunler:
                row = SinavTakvim(
                    kurum=kurum,
                    grup_id=grup_id,
                    tarih=gun['tarih'],
                    saat=gun['saat'],
                    saat_bitis=gun['saat_bitis'],
                    **shared,
                )
                row.full_clean()
                row.save()
                rows.append(row)
            if 'gorsel_arsiv_id' in data:
                arsiv, arsiv_err = _archive_or_error(kurum, data.get('gorsel_arsiv_id'))
                if arsiv_err:
                    raise ValueError(arsiv_err)
                _bind_sinav_arsiv(rows, arsiv)
    except Exception as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    return JsonResponse({'success': True, 'data': _sinav_group_payload(request, rows)}, status=201)


def _sync_sinav_gunler(request, anchor, data):
    try:
        gunler = _parse_gunler(data.get('gunler'))
        shared = _shared_sinav_values(data)
    except Exception as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)

    if anchor.grup_id:
        member_ids = set(_sinav_group(anchor).values_list('id', flat=True))
    else:
        member_ids = {anchor.id}
    for gun in gunler:
        if gun['id'] and gun['id'] not in member_ids:
            return JsonResponse({'success': False, 'error': 'Gün bu sınava ait değil'}, status=400)

    try:
        with transaction.atomic():
            if len(gunler) > 1 and not anchor.grup_id:
                anchor.grup_id = uuid.uuid4()
                anchor.save(update_fields=['grup_id'])
            members = list(_sinav_group(anchor))
            by_id = {member.id: member for member in members}
            keep = []
            for gun in gunler:
                if gun['id']:
                    row = by_id[gun['id']]
                else:
                    row = SinavTakvim(kurum_id=anchor.kurum_id, grup_id=anchor.grup_id)
                for key, value in shared.items():
                    setattr(row, key, value)
                row.tarih = gun['tarih']
                row.saat = gun['saat']
                row.saat_bitis = gun['saat_bitis']
                row.grup_id = anchor.grup_id
                row.full_clean()
                row.save()
                keep.append(row)
            keep_ids = {row.id for row in keep}
            if 'gorsel_arsiv_id' in data:
                arsiv, arsiv_err = _archive_or_error(anchor.kurum, data.get('gorsel_arsiv_id'))
                if arsiv_err:
                    raise ValueError(arsiv_err)
                _bind_sinav_arsiv(keep, arsiv)
            else:
                donor = next((member for member in members if member.gorsel_arsiv_id or member.gorsel), None)
                if donor is not None and donor.gorsel_arsiv_id:
                    missing = [row for row in keep if not row.gorsel_arsiv_id]
                    if missing:
                        donor.refresh_from_db()
                        _bind_sinav_arsiv(missing, donor.gorsel_arsiv)
                elif donor is not None:
                    donor.refresh_from_db()
                    _propagate_sinav_gorsel(donor)
            for member in members:
                if member.id not in keep_ids:
                    member.delete()
    except Exception as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)

    primary = keep[0]
    primary.refresh_from_db()
    rows = list(_sinav_group(primary))
    return JsonResponse({'success': True, 'data': _sinav_group_payload(request, rows)})


def _can_write_sinav(request) -> bool:
    return _require_auth(request, write=True, extra_write_modules=('olcme',)) is None


@csrf_exempt
def api_admin_sinav_takvim(request):
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method == 'GET':
        data = [
            serialize_sinav(s, request)
            for s in SinavTakvim.objects.filter(kurum=kurum).select_related('gorsel_arsiv')
        ]
        return JsonResponse({'success': True, 'data': data, 'can_write': _can_write_sinav(request)})
    if request.method == 'POST':
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        if isinstance(data.get('gunler'), list):
            return _create_sinav_with_gunler(request, kurum, data)
        if not data.get('tarih'):
            return JsonResponse({'success': False, 'error': 'Tarih zorunludur'}, status=400)
        try:
            s = SinavTakvim(
                kurum=kurum,
                tur=data.get('tur', 'LGS'),
                tarih=SinavTakvim._meta.get_field('tarih').to_python(data['tarih']),
                saat=SinavTakvim._meta.get_field('saat').to_python(data['saat']) if data.get('saat') else None,
                saat_bitis=SinavTakvim._meta.get_field('saat_bitis').to_python(data['saat_bitis']) if data.get('saat_bitis') else None,
                kapsam=data.get('kapsam', 'turkiye_geneli'),
                baslik=data.get('baslik') or f"{data.get('yayin_adi') or data.get('tur', 'LGS')} Deneme Sınavı",
                yayin_adi=data.get('yayin_adi', ''),
                aciklama=data.get('aciklama', ''),
                aktif=data.get('aktif', True),
            )
            s.full_clean()
            s.save()
        except Exception as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        return JsonResponse({'success': True, 'data': serialize_sinav(s, request)}, status=201)
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_sinav_detail(request, pk):
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method == 'DELETE':
        sinav = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
        if request.GET.get('tum_gunler') == '1':
            deleted, _ = _sinav_group(sinav).delete()
            return JsonResponse({'success': True, 'message': 'Silindi', 'silinen': deleted})
        grup_id = sinav.grup_id
        kurum_id = sinav.kurum_id
        sinav.delete()
        if grup_id:
            remaining = list(SinavTakvim.objects.filter(kurum_id=kurum_id, grup_id=grup_id))
            if len(remaining) == 1:
                remaining[0].grup_id = None
                remaining[0].save(update_fields=['grup_id'])
        return JsonResponse({'success': True, 'message': 'Silindi'})
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        if isinstance(data.get('gunler'), list):
            anchor = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
            return _sync_sinav_gunler(request, anchor, data)
        sinav = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
        try:
            for field_name in ('tur', 'tarih', 'saat', 'saat_bitis', 'kapsam', 'baslik', 'yayin_adi', 'aciklama', 'aktif'):
                if field_name in data:
                    raw = data[field_name]
                    if field_name in ('saat', 'saat_bitis') and not raw:
                        raw = None
                    setattr(sinav, field_name, SinavTakvim._meta.get_field(field_name).to_python(raw))
            sinav.full_clean()
            sinav.save()
        except (ValueError, TypeError, ValidationError) as exc:
            return JsonResponse({'success': False, 'error': str(exc)}, status=400)
        return JsonResponse({'success': True, 'data': serialize_sinav(sinav, request)})
    return _generic_detail(
        request, SinavTakvim, serialize_sinav, pk, kurum,
        ['tur', 'tarih', 'saat', 'saat_bitis', 'kapsam', 'baslik', 'yayin_adi', 'aciklama', 'aktif'],
    )


@csrf_exempt
def api_admin_sinav_upload(request, pk):
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    s = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
    uploaded = request.FILES.get('gorsel')
    if uploaded:
        from PIL import Image, UnidentifiedImageError
        try:
            with Image.open(uploaded) as image:
                image.verify()
        except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
            return JsonResponse({'success': False, 'error': 'Geçerli bir görsel dosyası seçin.'}, status=400)
        finally:
            uploaded.seek(0)
    upload_err = _upload_image(request, s, 'gorsel', 'gorsel')
    if upload_err:
        return upload_err
    s.refresh_from_db()
    _propagate_sinav_gorsel(s)
    return JsonResponse({'success': True, 'data': serialize_sinav(s, request)})


@csrf_exempt
def api_admin_sinav_gorsel_delete(request, pk):
    """Kayıtlı görseli siler. Çok günlük sınavda her günden kalkar."""
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method != 'DELETE':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    sinav = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
    _clear_sinav_gorsel(sinav)
    sinav.refresh_from_db()
    return JsonResponse({'success': True, 'data': serialize_sinav(sinav, request)})


def _time_from_copy(data, field_name, fallback):
    """Alan JSON'da yoksa kaynak saati korunur; boş gönderildiyse saat silinir."""
    if field_name not in data:
        return fallback
    raw = data[field_name]
    if raw is None or raw == '':
        return None
    return SinavTakvim._meta.get_field(field_name).to_python(raw)


@csrf_exempt
def api_admin_sinav_copy(request, pk):
    """Kayıtlı bir sınavı başka bir güne kopyalar. Görsel de yeni kayda taşınır."""
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    source = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
    if not data.get('tarih'):
        return JsonResponse({'success': False, 'error': 'Yeni tarih zorunludur'}, status=400)
    try:
        tarih = SinavTakvim._meta.get_field('tarih').to_python(data['tarih'])
        saat = _time_from_copy(data, 'saat', source.saat)
        saat_bitis = _time_from_copy(data, 'saat_bitis', source.saat_bitis)
    except Exception as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    clone = SinavTakvim(
        kurum=kurum,
        tur=source.tur,
        tarih=tarih,
        saat=saat,
        saat_bitis=saat_bitis,
        kapsam=source.kapsam,
        baslik=source.baslik,
        yayin_adi=source.yayin_adi,
        aciklama=source.aciklama,
        aktif=source.aktif,
    )
    try:
        clone.full_clean()
    except ValidationError as exc:
        return JsonResponse({'success': False, 'error': str(exc)}, status=400)
    clone.save()
    if source.gorsel_arsiv_id:
        clone.gorsel_arsiv_id = source.gorsel_arsiv_id
        clone.save(update_fields=['gorsel_arsiv'])
    else:
        _copy_sinav_gorsel(source, clone)
    clone.refresh_from_db()
    return JsonResponse({'success': True, 'data': serialize_sinav(clone, request)}, status=201)


@csrf_exempt
def api_admin_sinav_gorsel_copy(request, pk):
    """Başka bir sınavın görselini bu kayda kopyalar. Yeniden dosya yüklemeye gerek kalmaz."""
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    target = get_object_or_404(SinavTakvim, pk=pk, kurum=kurum)
    data = _parse_json(request)
    if data is None:
        return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
    kaynak_id = data.get('kaynak_id')
    if not kaynak_id:
        return JsonResponse({'success': False, 'error': 'Görsel kaynağı seçilmelidir'}, status=400)
    source = SinavTakvim.objects.filter(pk=kaynak_id, kurum=kurum).first()
    if source is None:
        return JsonResponse({'success': False, 'error': 'Kaynak sınav bulunamadı'}, status=404)
    if not source.gorsel:
        return JsonResponse({'success': False, 'error': 'Seçilen sınavda görsel yok'}, status=400)
    _copy_sinav_gorsel(source, target)
    target.refresh_from_db()
    _propagate_sinav_gorsel(target)
    return JsonResponse({'success': True, 'data': serialize_sinav(target, request)})


def _read_image_upload(uploaded):
    if uploaded is None:
        return 'Dosya bulunamadı'
    if uploaded.size > 5 * 1024 * 1024:
        return 'Dosya boyutu 5MB\'dan küçük olmalıdır'
    content_type = (uploaded.content_type or '').lower()
    if content_type not in {'image/jpeg', 'image/png', 'image/webp'}:
        return 'JPEG, PNG veya WebP görsel seçin'
    from PIL import Image, UnidentifiedImageError
    try:
        with Image.open(uploaded) as image:
            image.verify()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError):
        return 'Geçerli bir görsel dosyası seçin.'
    finally:
        uploaded.seek(0)
    return None


@csrf_exempt
def api_admin_sinav_gorsel_arsiv(request):
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    if request.method == 'GET':
        qs = SinavGorselArsiv.objects.filter(kurum=kurum).annotate(kullanim=Count('sinavlar'))
        query = (request.GET.get('q') or '').strip()
        if query:
            from django.db.models import Q
            qs = qs.filter(Q(ad__icontains=query) | Q(etiketler__icontains=query))
        data = [serialize_sinav_gorsel(row, request) for row in qs]
        return JsonResponse({'success': True, 'data': data})
    if request.method != 'POST':
        return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
    ad = ' '.join((request.POST.get('ad') or '').split())
    if not ad:
        return JsonResponse({'success': False, 'error': 'Görsel adı yazın'}, status=400)
    image_err = _read_image_upload(request.FILES.get('gorsel'))
    if image_err:
        return JsonResponse({'success': False, 'error': image_err}, status=400)
    arsiv = SinavGorselArsiv(
        kurum=kurum,
        ad=ad[:120],
        etiketler=_normalize_etiketler(request.POST.get('etiketler')),
    )
    arsiv.save()
    arsiv.gorsel.save(request.FILES['gorsel'].name, request.FILES['gorsel'], save=True)
    arsiv.kullanim = 0
    return JsonResponse({'success': True, 'data': serialize_sinav_gorsel(arsiv, request)}, status=201)


@csrf_exempt
def api_admin_sinav_gorsel_arsiv_detail(request, pk):
    kurum, err = _admin_kurum(request, extra_write_modules=('olcme',))
    if err:
        return err
    arsiv = get_object_or_404(
        SinavGorselArsiv.objects.annotate(kullanim=Count('sinavlar')),
        pk=pk,
        kurum=kurum,
    )
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        if 'ad' in data:
            ad = ' '.join(str(data.get('ad') or '').split())
            if not ad:
                return JsonResponse({'success': False, 'error': 'Görsel adı yazın'}, status=400)
            arsiv.ad = ad[:120]
        if 'etiketler' in data:
            arsiv.etiketler = _normalize_etiketler(data.get('etiketler'))
        arsiv.save()
        return JsonResponse({'success': True, 'data': serialize_sinav_gorsel(arsiv, request)})
    if request.method == 'DELETE':
        if arsiv.gorsel:
            arsiv.gorsel.delete(save=False)
        arsiv.delete()
        return JsonResponse({'success': True, 'message': 'Arşivden silindi'})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_neden_kartlari(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, NedenKart, serialize_neden_kart, kurum,
        extra_fields=['ikon', 'baslik', 'aciklama', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_neden_kart_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, NedenKart, serialize_neden_kart, pk, kurum, ['ikon', 'baslik', 'aciklama', 'sira', 'aktif'])


@csrf_exempt
def api_admin_basari_istatistikleri(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, BasariIstatistik, serialize_basari, kurum,
        extra_fields=['etiket', 'deger', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_basari_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, BasariIstatistik, serialize_basari, pk, kurum, ['etiket', 'deger', 'sira', 'aktif'])


@csrf_exempt
def api_admin_yorumlar(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, OgrenciYorumu, serialize_yorum, kurum,
        extra_fields=['ad', 'rol', 'puan', 'yorum', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_yorum_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, OgrenciYorumu, serialize_yorum, pk, kurum, ['ad', 'rol', 'puan', 'yorum', 'sira', 'aktif'])


@csrf_exempt
def api_admin_sss(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_list_create(
        request, SSS, serialize_sss, kurum,
        extra_fields=['soru', 'cevap', 'sira', 'aktif'],
    )


@csrf_exempt
def api_admin_sss_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, SSS, serialize_sss, pk, kurum, ['soru', 'cevap', 'sira', 'aktif'])


@csrf_exempt
def api_admin_yasal_metinler(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method == 'GET':
        ensure_yasal_metinler(kurum, upgrade_placeholders=True)
        data = [serialize_yasal(y) for y in YasalMetin.objects.filter(kurum=kurum)]
        return JsonResponse({'success': True, 'data': data})
    if request.method == 'POST':
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        y, created = YasalMetin.objects.update_or_create(
            kurum=kurum, tur=data.get('tur'),
            defaults={
                'baslik': data.get('baslik', ''),
                'icerik': data.get('icerik', ''),
                'aktif': data.get('aktif', True),
            },
        )
        return JsonResponse({'success': True, 'data': serialize_yasal(y)}, status=201 if created else 200)
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_yasal_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    return _generic_detail(request, YasalMetin, serialize_yasal, pk, kurum, ['tur', 'baslik', 'icerik', 'aktif'])


@csrf_exempt
def api_admin_iletisim_mesajlari(request):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    if request.method == 'GET':
        data = [serialize_iletisim_mesaji(m) for m in IletisimMesaji.objects.filter(kurum=kurum)]
        return JsonResponse({'success': True, 'data': data})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)


@csrf_exempt
def api_admin_iletisim_mesaj_detail(request, pk):
    kurum, err = _admin_kurum(request)
    if err:
        return err
    msg = get_object_or_404(IletisimMesaji, pk=pk, kurum=kurum)
    if request.method in ('PUT', 'PATCH'):
        data = _parse_json(request)
        if data is None:
            return JsonResponse({'success': False, 'error': 'Geçersiz JSON'}, status=400)
        if 'okundu' in data:
            msg.okundu = data['okundu']
            msg.save()
        return JsonResponse({'success': True, 'data': serialize_iletisim_mesaji(msg)})
    if request.method == 'DELETE':
        msg.delete()
        return JsonResponse({'success': True, 'message': 'Silindi'})
    return JsonResponse({'success': False, 'error': 'Method not allowed'}, status=405)
