"""
Öğrenci listesi API — paylaşılan filtre, arama, serileştirme ve sayfalama.
"""
import os
import re
from datetime import datetime

from django.db import models
from django.db.models import Func, Value, CharField
from django.http import JsonResponse

from apps.ogrenci.application.veli_telefon import normalize_telefonlar
from apps.ogrenci.domain.models import OgrenciKayit, OgrenciVeli, OgrenciEgitimPaketi
from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE


MAX_EXPORT_ROWS = 5000
DEFAULT_PAGE_SIZE = 25
MAX_PAGE_SIZE = 100

SORT_MAP = {
    'name_asc': ('ogrenci__ad', 'ogrenci__soyad'),
    'name_desc': ('-ogrenci__ad', '-ogrenci__soyad'),
    'okul_no_asc': ('okul_no', 'ogrenci__ad', 'ogrenci__soyad'),
    'okul_no_desc': ('-okul_no', 'ogrenci__ad', 'ogrenci__soyad'),
    # "Şube" = eğitim tanımlarındaki sınıf (sinif.ad), kurum şubesi değil
    'sinif_asc': ('sinif__ad', 'ogrenci__ad', 'ogrenci__soyad'),
    'sinif_desc': ('-sinif__ad', 'ogrenci__ad', 'ogrenci__soyad'),
    'sube_asc': ('sinif__ad', 'ogrenci__ad', 'ogrenci__soyad'),
    'sube_desc': ('-sinif__ad', 'ogrenci__ad', 'ogrenci__soyad'),
    'kayit_tarihi_desc': ('-kayit_tarihi', '-id'),
    'kayit_tarihi_asc': ('kayit_tarihi', 'id'),
    'created_at_desc': ('-created_at', '-id'),
    'created_at_asc': ('created_at', 'id'),
}

# sinif = ders görülen sınıf (şube sınıfı); sinif_seviyesi = 12. Sınıf vb.
EXPORT_GROUP_BY_VALUES = frozenset({'none', 'sinif', 'sinif_seviyesi'})

FILTER_KALEM_TURLERI = [
    ('grup_dersi', 'Grup Dersi'),
    ('ozel_ders', 'Özel Ders'),
    ('premium', 'Premium Paket'),
    ('yayin', 'Yayın Paketi'),
    ('deneme', 'Deneme'),
    ('ek_hizmet', 'Ek Hizmet'),
]
FILTER_KALEM_TURU_VALUES = {v for v, _ in FILTER_KALEM_TURLERI}

FILTER_KALEM_GRUP_LABELS = {
    'grup_dersi': 'Grup Dersleri',
    'ozel_ders': 'Özel Dersler',
    'premium': 'Premium Paketler',
    'yayin': 'Yayın Paketleri',
    'deneme': 'Denemeler',
    'ek_hizmet': 'Ek Hizmetler',
}
KALEM_TURU_LABELS = dict(FILTER_KALEM_TURLERI)


def parse_int_list_param(raw):
    """``1,2,3`` veya tekrarlayan query param → [int, ...]"""
    if not raw:
        return []
    if isinstance(raw, (list, tuple)):
        parts = raw
    else:
        parts = str(raw).split(',')
    seen = set()
    result = []
    for part in parts:
        part = str(part).strip()
        if not part:
            continue
        try:
            val = int(part)
        except ValueError:
            continue
        if val in seen:
            continue
        seen.add(val)
        result.append(val)
    return result


def parse_kalem_filter_param(raw):
    """``kalemler=grup_dersi:5,ozel_ders:3`` → [(turu, id), ...]"""
    if not raw:
        return []
    specs = []
    seen = set()
    for part in str(raw).split(','):
        part = part.strip()
        if not part or ':' not in part:
            continue
        tur, id_str = part.split(':', 1)
        tur = tur.strip()
        try:
            kid = int(id_str.strip())
        except ValueError:
            continue
        if tur not in FILTER_KALEM_TURU_VALUES:
            continue
        key = (tur, kid)
        if key in seen:
            continue
        seen.add(key)
        specs.append((tur, kid))
    return specs


def _catalog_models():
    from apps.egitim_paketleri.models import (
        Deneme, EkHizmet, GrupDersi, OzelDers, PremiumPaket, YayinPaketi,
    )
    return {
        'grup_dersi': GrupDersi,
        'ozel_ders': OzelDers,
        'premium': PremiumPaket,
        'yayin': YayinPaketi,
        'deneme': Deneme,
        'ek_hizmet': EkHizmet,
    }


# Sözleşme kalem_turu=paket satırlarının bakılacağı kataloglar (ek hizmet hariç)
PAKET_CATALOG_TURLERI = ('grup_dersi', 'ozel_ders', 'premium', 'yayin', 'deneme')


_CATALOG_INDEX_CACHE_KEY = 'ogrenci:kalem_catalog_id_index'
_CATALOG_INDEX_CACHE_TTL = 60


def _catalog_index_cache_enabled():
    import sys

    from django.conf import settings

    if 'test' in sys.argv:
        return False
    env = (
        getattr(settings, 'LMS_ENVIRONMENT', '')
        or os.environ.get('DJANGO_ENV', '')
    ).lower()
    return env not in ('test', 'testing')


def build_catalog_id_index():
    """Tür → {id: ad} — tek seferlik katalog taraması (60 sn cache)."""
    from django.core.cache import cache

    if _catalog_index_cache_enabled():
        cached = cache.get(_CATALOG_INDEX_CACHE_KEY)
        if cached is not None:
            return cached
    index = {
        tur: dict(model.objects.values_list('id', 'ad'))
        for tur, model in _catalog_models().items()
    }
    if _catalog_index_cache_enabled():
        cache.set(_CATALOG_INDEX_CACHE_KEY, index, _CATALOG_INDEX_CACHE_TTL)
    return index


def resolve_paket_turu_from_catalog(kalem_id, kalem_adi='', catalog_index=None):
    """
    kalem_turu=paket olan ek satırın gerçek türünü katalogdan çöz.

    Aynı sayısal ID birden fazla tabloda olabilir; tek eşleşme veya ad
    eşleşmesi yoksa None döner (yanlış türe atama yapılmaz).
    """
    catalog_index = catalog_index if catalog_index is not None else build_catalog_id_index()
    hits = []
    for tur in PAKET_CATALOG_TURLERI:
        names = catalog_index.get(tur) or {}
        if kalem_id in names:
            hits.append((tur, names[kalem_id]))
    if not hits:
        return None
    if len(hits) == 1:
        return hits[0][0]
    if kalem_adi:
        named = [tur for tur, ad in hits if ad == kalem_adi]
        if len(named) == 1:
            return named[0]
    return None


def resolve_kalem_filter_turu(kalem, sozlesme, catalog_index=None):
    """
    Sözleşme kaleminin filtre türünü belirle.

    GrupDersi / OzelDers / Deneme / EkHizmet ayrı tablolardır; aynı sayısal ID
    farklı türlerde tekrarlanabilir. Kayıtlı kalem_turu ve sözleşme.paket_turu
    önceliklidir. Ek paket satırları (kalem_turu=paket, ana paket değil)
    katalogda tek/ad eşleşmesiyle çözülür.
    """
    from apps.odeme_takip.domain.enums import KalemTuru

    tur = kalem.kalem_turu

    if tur == KalemTuru.GRUP_DERSI:
        return 'grup_dersi'
    if tur == KalemTuru.OZEL_DERS:
        return 'ozel_ders'
    if tur == KalemTuru.PREMIUM:
        return 'premium'
    if tur == KalemTuru.YAYIN:
        return 'yayin'
    if tur == KalemTuru.DENEME:
        return 'deneme'
    if tur in (KalemTuru.EK_HIZMET, KalemTuru.EK_HIZMET_SATISI):
        return 'ek_hizmet'

    if tur == KalemTuru.PAKET:
        catalog_tur = resolve_paket_turu_from_catalog(
            kalem.kalem_id,
            getattr(kalem, 'kalem_adi', '') or '',
            catalog_index=catalog_index,
        )
        if (
            sozlesme
            and kalem.kalem_id == sozlesme.paket_id
            and sozlesme.paket_turu in FILTER_KALEM_TURU_VALUES
        ):
            # Aynı sayısal ID başka tabloda da olabilir; ad/katalog çelişirse katalog kazanır
            if catalog_tur in (None, sozlesme.paket_turu):
                return sozlesme.paket_turu
            paket_adi = getattr(sozlesme, 'paket_adi', '') or ''
            kalem_adi = getattr(kalem, 'kalem_adi', '') or ''
            if kalem_adi and paket_adi and kalem_adi == paket_adi:
                return sozlesme.paket_turu
            return catalog_tur
        return catalog_tur

    return None


def kalem_matches_filter(kalem, sozlesme, filter_turu, filter_id, catalog_index=None):
    resolved = resolve_kalem_filter_turu(kalem, sozlesme, catalog_index=catalog_index)
    if resolved == filter_turu and kalem.kalem_id == filter_id:
        return True

    # Deneme paketi bazen ek hizmet satırı olarak kayıtlı (deneme_paketi FK)
    if filter_turu == 'deneme':
        from apps.egitim_paketleri.models import EkHizmet
        from apps.odeme_takip.domain.enums import KalemTuru

        if kalem.kalem_turu in (KalemTuru.EK_HIZMET, KalemTuru.EK_HIZMET_SATISI):
            eh = EkHizmet.objects.filter(id=kalem.kalem_id).first()
            if eh and eh.deneme_paketi_id == filter_id:
                return True

    return False


def get_ogrenci_ids_by_kalem_filter(sozlesme_qs, filter_turu, filter_id):
    return get_ogrenci_ids_by_kalem_filters(sozlesme_qs, [(filter_turu, filter_id)])


def get_ogrenci_ids_by_kalem_filters(sozlesme_qs, filter_specs):
    """Öğrenci ID'leri — seçili kalemlerden en az birine sahip olanlar (OR)."""
    if not filter_specs:
        return set()
    catalog_index = build_catalog_id_index()
    ogrenci_ids = set()
    for sozlesme in sozlesme_qs.prefetch_related('kalemler'):
        for kalem in sozlesme.kalemler.all():
            for filter_turu, filter_id in filter_specs:
                if kalem_matches_filter(
                    kalem, sozlesme, filter_turu, filter_id,
                    catalog_index=catalog_index,
                ):
                    ogrenci_ids.add(sozlesme.ogrenci_id)
                    break
            else:
                continue
            break
    return ogrenci_ids


def _filter_catalog_qs(model, ctx):
    """Kurum/şube/eğitim yılı kapsamındaki aktif katalog kayıtları."""
    qs = model.objects.filter(aktif_mi=True)
    kurum_id = ctx.get('kurum_id')
    sube_id = ctx.get('sube_id')
    egitim_yili_id = ctx.get('egitim_yili_id')
    if kurum_id:
        qs = qs.filter(kurum_id=kurum_id)
    if sube_id:
        qs = qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    return qs.order_by('ad')


def build_kalem_gruplari(ctx):
    """
    Filtre drawer grupları — eğitim paketleri kataloğundan (GrupDersi, OzelDers,
    Deneme, EkHizmet). Sözleşmede henüz kullanılmamış paketler de listelenir.
    """
    models = _catalog_models()
    gruplar = []
    for tur, label in FILTER_KALEM_GRUP_LABELS.items():
        qs = _filter_catalog_qs(models[tur], ctx)
        kalemler = [{'kalem_id': p.id, 'kalem_adi': p.ad} for p in qs]
        gruplar.append({
            'tur': tur,
            'label': label,
            'count': len(kalemler),
            'kalemler': kalemler,
        })
    return gruplar


def build_egitim_kalemleri_options(ctx):
    """Katalog gruplarının düz listesi."""
    options = []
    for grup in build_kalem_gruplari(ctx):
        for kalem in grup['kalemler']:
            options.append({
                'kalem_turu': grup['tur'],
                'kalem_id': kalem['kalem_id'],
                'kalem_adi': kalem['kalem_adi'],
            })
    return options


EXPORT_COLUMNS = {
    'sira': 'Sıra',
    'tam_ad': 'Ad Soyad',
    'ad': 'Ad',
    'soyad': 'Soyad',
    'tc_kimlik_no': 'TC Kimlik No',
    'okul_no': 'Okul No',
    'telefon': 'Telefon',
    'email': 'E-posta',
    'cinsiyet': 'Cinsiyet',
    'dogum_tarihi': 'Doğum Tarihi',
    'veli_ad_soyad': 'Veli Ad Soyad',
    'veli_tc_kimlik_no': 'Veli TC Kimlik No',
    'veli_telefon': 'Veli Telefon',
    'veli_yakinlik_display': 'Veli Yakınlık',
    'sinif_ad': 'Sınıf',
    'sinif_seviyesi': 'Sınıf Seviyesi',
    'alan_ad': 'Alan',
    'sube_ad': 'Şube',
    'kayit_tarihi': 'Kayıt Tarihi',
    'giris_turu_display': 'Giriş Türü',
    'aktif_mi': 'Durum',
    'egitim_yili': 'Eğitim Yılı',
    'kalem_ozet': 'Eğitim Kalemleri',
    'geldigi_okul': 'Geldiği / Mezun Olduğu Okul',
    'koc_adi': 'Koç',
}

EXPORT_COLUMN_TYPES = {
    'sira': 'integer',
    'tc_kimlik_no': 'tc',
    'veli_tc_kimlik_no': 'tc',
    'telefon': 'phone',
    'veli_telefon': 'phone',
    'dogum_tarihi': 'date',
    'kayit_tarihi': 'date',
}


def format_date(value):
    return value.strftime('%d.%m.%Y') if value else ''


def parse_date_param(value):
    if not value:
        return None
    for fmt in ('%Y-%m-%d', '%d.%m.%Y'):
        try:
            return datetime.strptime(value.strip(), fmt).date()
        except ValueError:
            continue
    return None


def _safe_int(raw, default=None):
    if raw in (None, ''):
        return default
    try:
        return int(raw)
    except (TypeError, ValueError):
        return default


def parse_list_params(request):
    """URL query parametrelerini standart dict'e çevir."""
    p = request.GET
    page = max(1, _safe_int(p.get('page'), 1))
    page_size = min(MAX_PAGE_SIZE, max(1, _safe_int(p.get('page_size'), DEFAULT_PAGE_SIZE)))

    kalemler = parse_kalem_filter_param(p.get('kalemler') or '')
    if not kalemler and p.get('kalem_turu') and p.get('kalem_id'):
        kalemler = parse_kalem_filter_param(f"{p.get('kalem_turu')}:{p.get('kalem_id')}")

    sinif_seviyesi_ids = parse_int_list_param(p.get('sinif_seviyesi_ids') or '')
    if not sinif_seviyesi_ids and p.get('sinif_seviyesi_id'):
        sinif_seviyesi_ids = parse_int_list_param(p.get('sinif_seviyesi_id'))

    sinif_ids = parse_int_list_param(p.get('sinif_ids') or '')
    if not sinif_ids and p.get('sinif_id'):
        sinif_ids = parse_int_list_param(p.get('sinif_id'))

    return {
        'q': (p.get('q') or '').strip(),
        'all_years': p.get('all_years', '') == '1',
        'durum': p.get('durum', 'aktif') if p.get('durum', 'aktif') in ('aktif', 'pasif', 'all') else 'aktif',
        'sinif_seviyesi_ids': sinif_seviyesi_ids,
        'giris_turu': (p.get('giris_turu') or '').strip() or None,
        'kayit_turu': (p.get('kayit_turu') or '').strip() or None,
        'cinsiyet': (p.get('cinsiyet') or '').strip() or None,
        'paket_id': _safe_int(p.get('paket_id'), None),
        'paket_turu': (p.get('paket_turu') or '').strip() or None,
        'kalemler': kalemler,
        'sinif_ids': sinif_ids,
        'school_ids': parse_int_list_param(p.get('school_ids') or ''),
        'alan_ids': parse_int_list_param(p.get('alan_ids') or ''),
        'coach_ids': parse_int_list_param(p.get('coach_ids') or ''),
        'kayit_tarihi_bas': parse_date_param(p.get('kayit_tarihi_bas')),
        'kayit_tarihi_bit': parse_date_param(p.get('kayit_tarihi_bit')),
        'sort': p.get('sort', 'created_at_desc') if p.get('sort') in SORT_MAP else 'created_at_desc',
        'page': page,
        'page_size': page_size,
    }


def apply_smart_search(queryset, search_query, prefix=''):
    """
    Akıllı arama filtresi uygula.
    prefix: OgrenciKayit üzerinden ise 'ogrenci__' olacak
    """
    words = search_query.strip().split()
    if not words:
        return queryset

    p = prefix
    tel_field = f'{p}telefon' if p else 'telefon'
    tel_clean_name = f'{p.replace("__", "_")}telefon_clean' if p else 'telefon_clean'

    class RegexpReplace(Func):
        function = 'REGEXP_REPLACE'

    queryset = queryset.annotate(**{
        tel_clean_name: RegexpReplace(
            models.F(tel_field), Value(r'[^0-9]'), Value(''), Value('g'),
            output_field=CharField()
        ),
    })

    for word in words:
        digits_only = re.sub(r'[^0-9]', '', word)

        word_q = (
            models.Q(**{f'{p}ad__icontains': word}) |
            models.Q(**{f'{p}soyad__icontains': word}) |
            models.Q(**{f'{p}veliler__ad__icontains': word}) |
            models.Q(**{f'{p}veliler__soyad__icontains': word})
        )

        if digits_only:
            word_q = word_q | (
                models.Q(**{f'{p}tc_kimlik_no__icontains': digits_only}) |
                models.Q(**{tel_clean_name + '__icontains': digits_only}) |
                models.Q(**{f'{p}veliler__telefon__icontains': digits_only}) |
                models.Q(**{f'{p}veliler__telefon__icontains': word}) |
                models.Q(**{f'{p}veliler__tc_kimlik_no__icontains': digits_only})
            )
            if not p:
                word_q = word_q | models.Q(okul_no__icontains=digits_only)
            else:
                word_q = word_q | models.Q(okul_no__icontains=digits_only)

        queryset = queryset.filter(word_q)

    return queryset.distinct()


def get_varsayilan_veli(ogrenci):
    veli = OgrenciVeli.objects.filter(ogrenci=ogrenci, varsayilan=True).first()
    if not veli:
        veli = OgrenciVeli.objects.filter(ogrenci=ogrenci).first()
    return veli


def _ogrenci_veliler(ogrenci):
    """Prefetch varsa ekstra sorgu atmadan velileri varsayılan-önce sıralar."""
    cache = getattr(ogrenci, '_prefetched_objects_cache', None)
    if cache and 'veliler' in cache:
        veliler = list(ogrenci.veliler.all())
    else:
        veliler = list(OgrenciVeli.objects.filter(ogrenci=ogrenci))
    veliler.sort(key=lambda v: (not bool(getattr(v, 'varsayilan', False)), getattr(v, 'id', 0) or 0))
    return veliler


def serialize_veli_fields(ogrenci):
    """Liste ve dışa aktarmada tüm velileri birleştirir (yalnızca varsayılan değil)."""
    veliler = _ogrenci_veliler(ogrenci)
    if not veliler:
        yakinlik = getattr(ogrenci, 'veli_yakinlik', '') or ''
        return {
            'veli_ad_soyad': ogrenci.veli_ad_soyad or '',
            'veli_id': None,
            'veli_tc_kimlik_no': '',
            'veli_telefon': ogrenci.veli_telefon or '',
            'veli_yakinlik': yakinlik,
            'veli_yakinlik_display': (
                ogrenci.get_veli_yakinlik_display() if yakinlik else ''
            ),
            'veliler': [],
        }

    names: list[str] = []
    phones: list[str] = []
    tcs: list[str] = []
    relations: list[str] = []
    items: list[dict] = []
    many = len(veliler) > 1
    for veli in veliler:
        name = f'{veli.ad or ""} {veli.soyad or ""}'.strip()
        yakinlik = veli.get_veli_turu_display() if veli.veli_turu else ''
        phone = (veli.telefon or '').strip()
        telefonlar = normalize_telefonlar(
            getattr(veli, 'telefonlar', None),
            fallback_telefon=phone,
        )
        tc = (veli.tc_kimlik_no or '').strip()
        names.append(f'{name} ({yakinlik})' if many and name and yakinlik else name)
        if phone:
            phones.append(phone)
        if tc:
            tcs.append(tc)
        if yakinlik:
            relations.append(yakinlik)
        items.append({
            'id': veli.id,
            'ad_soyad': name,
            'telefon': phone,
            'telefonlar': telefonlar,
            'tc_kimlik_no': tc,
            'yakinlik': veli.veli_turu,
            'yakinlik_display': yakinlik,
            'varsayilan': bool(veli.varsayilan),
        })

    primary = next((v for v in veliler if v.varsayilan), veliler[0])
    return {
        'veli_ad_soyad': ' · '.join(n for n in names if n),
        'veli_id': primary.id,
        'veli_tc_kimlik_no': ' · '.join(tcs),
        'veli_telefon': ' · '.join(phones),
        'veli_yakinlik': primary.veli_turu,
        'veli_yakinlik_display': ' · '.join(relations),
        'veliler': items,
    }


def resolve_sinif_seviyesi_ad(kayit):
    """Sınıf seviyesi: atanmış sınıf veya doğrudan kayıt FK'si."""
    if kayit.sinif and kayit.sinif.sinif_seviyesi:
        return kayit.sinif.sinif_seviyesi.ad
    if getattr(kayit, 'sinif_seviyesi', None):
        return kayit.sinif_seviyesi.ad
    return ''


def get_ogrenci_ids_by_enrollment_kalem_filters(ctx, filter_specs, use_all_years):
    """Kayıt/sözleşme öncesi öğrenci paket kayıtlarından kalem filtresi (OR)."""
    if not filter_specs:
        return set()

    from apps.ogrenci.domain.models import OgrenciEkHizmet

    ogrenci_ids = set()
    enrollment_turleri = {'grup_dersi', 'ozel_ders', 'premium', 'yayin', 'deneme'}

    for filter_turu, filter_id in filter_specs:
        if filter_turu == 'ek_hizmet':
            qs = OgrenciEkHizmet.objects.filter(
                ek_hizmet_id=filter_id,
                aktif_mi=True,
            )
            if not use_all_years and ctx.get('egitim_yili_id'):
                qs = qs.filter(
                    models.Q(egitim_yili_id=ctx['egitim_yili_id'])
                    | models.Q(egitim_yili_id__isnull=True)
                )
            ogrenci_ids |= set(qs.values_list('ogrenci_id', flat=True))
            continue

        if filter_turu not in enrollment_turleri:
            continue

        ep_ogrenci_ids = OgrenciEgitimPaketi.objects.filter(
            paket_turu=filter_turu,
            paket_id=filter_id,
            aktif_mi=True,
        ).values_list('ogrenci_id', flat=True)

        kayit_qs = OgrenciKayit.objects.filter(
            ogrenci_id__in=ep_ogrenci_ids,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            aktif_mi=True,
        )
        if not use_all_years and ctx.get('egitim_yili_id'):
            kayit_qs = kayit_qs.filter(egitim_yili_id=ctx['egitim_yili_id'])
        ogrenci_ids |= set(kayit_qs.values_list('ogrenci_id', flat=True))

    return ogrenci_ids


class _KayitRef:
    """`build_ogrenci_kalemler_map` için hafif kayıt temsili (id, ogrenci, yıl)."""

    __slots__ = ('id', 'ogrenci_id', 'egitim_yili_id')

    def __init__(self, id, ogrenci_id, egitim_yili_id):
        self.id = id
        self.ogrenci_id = ogrenci_id
        self.egitim_yili_id = egitim_yili_id


def reconcile_kayit_ids_with_kalemler(kayit_qs, filter_kalemler):
    """Kalem filtresine gerçekten uyan kayıt id'leri.

    Ön filtre (sözleşme + kayıt paketi) geniş bir aday kümesi verir; sözleşme
    değiştikten sonra kapanmamış eski `OgrenciEgitimPaketi`/`OgrenciEkHizmet`
    satırları da adaya girer. Görüntülenecek kalemler ise sözleşmeyi esas
    alır (`_merge_enrollment_kalemler`, only_if_open). İki mantık ayrı
    olduğu için "öğrenci listede, Hizmet sütunu boş" ve "eski hizmet filtrede
    geliyor" hataları oluşuyordu. Burada nihai karar görüntüleme mantığına
    bırakılır: filtreye uyan en az bir gösterilebilir kalemi olan kayıt kalır.
    """
    if not filter_kalemler:
        return kayit_qs.values_list('id', flat=True)
    refs = [
        _KayitRef(kid, oid, yid)
        for kid, oid, yid in kayit_qs.values_list('id', 'ogrenci_id', 'egitim_yili_id')
    ]
    if not refs:
        return []
    kalemler_map = build_ogrenci_kalemler_map(refs, filter_kalemler=list(filter_kalemler))
    return [ref.id for ref in refs if kalemler_map.get(ref.id)]


def build_kayit_queryset(ctx, params, apply_durum=True):
    """OgrenciKayit queryset — aktif kurum/şube/yıl ve gelişmiş filtreler.

    Şubeler karıştırılmaz: her zaman ctx['sube_id'] ile sınırlıdır.
    """
    use_all_years = params['all_years'] or not ctx.get('egitim_yili_id')

    qs = OgrenciKayit.objects.filter(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    ).select_related(
        'ogrenci', 'sinif', 'sinif__sinif_seviyesi', 'sinif__alan', 'sinif_seviyesi',
        'alan', 'school', 'egitim_yili', 'sube',
    ).prefetch_related('ogrenci__veliler')

    if not use_all_years:
        qs = qs.filter(egitim_yili_id=ctx['egitim_yili_id'])

    if params['sinif_seviyesi_ids']:
        qs = qs.filter(
            models.Q(sinif__sinif_seviyesi_id__in=params['sinif_seviyesi_ids'])
            | models.Q(sinif_seviyesi_id__in=params['sinif_seviyesi_ids'])
        )

    if params['sinif_ids']:
        qs = qs.filter(sinif_id__in=params['sinif_ids'])

    if params['school_ids']:
        from apps.okul.models import Okul

        school_names = list(
            Okul.objects.filter(id__in=params['school_ids']).values_list('ad', flat=True)
        )
        school_q = models.Q(school_id__in=params['school_ids'])
        if school_names:
            school_q |= models.Q(geldigi_okul__in=school_names)
        qs = qs.filter(school_q)

    if params.get('alan_ids'):
        qs = qs.filter(alan_id__in=params['alan_ids'])

    if params.get('coach_ids'):
        from apps.coaching.models import CoachStudentAssignment

        assigned_ogrenci_ids = CoachStudentAssignment.objects.filter(
            coach_id__in=params['coach_ids'],
            end_date__isnull=True,
            is_primary=True,
        ).values_list('student_id', flat=True)
        qs = qs.filter(ogrenci_id__in=assigned_ogrenci_ids)

    if params['giris_turu']:
        qs = qs.filter(giris_turu=params['giris_turu'])

    if params['kayit_turu']:
        qs = qs.filter(ogrenci__kayit_turu=params['kayit_turu'])
    else:
        qs = qs.exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)

    if params['cinsiyet']:
        qs = qs.filter(ogrenci__cinsiyet=params['cinsiyet'])

    if params['kayit_tarihi_bas']:
        qs = qs.filter(kayit_tarihi__gte=params['kayit_tarihi_bas'])

    if params['kayit_tarihi_bit']:
        qs = qs.filter(kayit_tarihi__lte=params['kayit_tarihi_bit'])

    if params['paket_id'] and params['paket_turu']:
        ogrenci_ids = OgrenciEgitimPaketi.objects.filter(
            paket_id=params['paket_id'],
            paket_turu=params['paket_turu'],
            aktif_mi=True,
        ).values_list('ogrenci_id', flat=True)
        qs = qs.filter(ogrenci_id__in=ogrenci_ids)

    filter_kalemler = list(params.get('kalemler') or [])

    if filter_kalemler:
        from apps.odeme_takip.domain.models import Sozlesme
        from apps.odeme_takip.domain.enums import SozlesmeDurum

        sozlesme_qs = Sozlesme.objects.filter(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            durum__in=[
                SozlesmeDurum.AKTIF,
                SozlesmeDurum.TASLAK,
                SozlesmeDurum.TAMAMLANDI,
                SozlesmeDurum.DONDURULMUS,
            ],
        )
        if not use_all_years and ctx.get('egitim_yili_id'):
            sozlesme_qs = sozlesme_qs.filter(egitim_yili_id=ctx['egitim_yili_id'])

        # Sözleşme + kayıt paketi. Aktif sözleşme yoksa kayıt satırı yeter.
        ogrenci_ids = get_ogrenci_ids_by_kalem_filters(sozlesme_qs, filter_kalemler)
        ogrenci_ids |= get_ogrenci_ids_by_enrollment_kalem_filters(
            ctx, filter_kalemler, use_all_years,
        )
        qs = qs.filter(ogrenci_id__in=ogrenci_ids)
        # Filtre ile Hizmet sütunu aynı kaynağı kullansın: aday kayıtların
        # gösterilecek kalem listesi hesaplanır, filtreye uyan kalemi olmayan
        # kayıt listeden düşer. Böylece sözleşmesi sonradan değiştirilen
        # öğrenci eski paket filtresinde çıkmaz, çıkan öğrencinin sütunu boş kalmaz.
        qs = qs.filter(id__in=reconcile_kayit_ids_with_kalemler(qs, filter_kalemler))

    if params['q']:
        qs = apply_smart_search(qs, params['q'], prefix='ogrenci__')

    if apply_durum:
        if params['durum'] == 'aktif':
            qs = qs.filter(aktif_mi=True, ogrenci__aktif_mi=True)
        elif params['durum'] == 'pasif':
            qs = qs.filter(
                models.Q(aktif_mi=False) | models.Q(ogrenci__aktif_mi=False)
            )

    order = SORT_MAP.get(params['sort'], SORT_MAP['created_at_desc'])
    qs = qs.order_by(*order)

    return qs, use_all_years


def compute_filter_counts(qs):
    return {
        'aktif': qs.filter(aktif_mi=True, ogrenci__aktif_mi=True).count(),
        'pasif': qs.filter(
            models.Q(aktif_mi=False) | models.Q(ogrenci__aktif_mi=False)
        ).count(),
    }


def paginate_queryset(queryset, page, page_size):
    total_count = queryset.count()
    total_pages = max(1, (total_count + page_size - 1) // page_size) if total_count else 1
    page = min(page, total_pages)
    start = (page - 1) * page_size
    items = list(queryset[start:start + page_size])
    return items, {
        'page': page,
        'page_size': page_size,
        'total_count': total_count,
        'total_pages': total_pages,
    }


def _catalog_kalem_adi(tur, kalem_id, catalog_index=None):
    if catalog_index is not None:
        return (catalog_index.get(tur) or {}).get(kalem_id)
    models = _catalog_models()
    model = models.get(tur)
    if not model:
        return None
    paket = model.objects.filter(id=kalem_id).values_list('ad', flat=True).first()
    return paket or None


def _kalem_entry(tur, kalem_id, kalem_adi):
    return {
        'kalem_turu': tur,
        'kalem_id': kalem_id,
        'kalem_turu_display': KALEM_TURU_LABELS.get(tur, tur),
        'kalem_adi': kalem_adi or '',
    }


def _serialize_kalem_entry(kalem, sozlesme, catalog_index=None, ek_deneme_map=None):
    resolved_tur = resolve_kalem_filter_turu(
        kalem, sozlesme, catalog_index=catalog_index,
    )

    # Deneme paketi ek hizmet satırı olarak tutuluyorsa deneme olarak yaz
    if resolved_tur == 'ek_hizmet' and ek_deneme_map:
        deneme_info = ek_deneme_map.get(kalem.kalem_id)
        if deneme_info:
            deneme_id, deneme_adi = deneme_info
            return _kalem_entry(
                'deneme',
                deneme_id,
                deneme_adi or kalem.kalem_adi or '',
            )

    if not resolved_tur or resolved_tur not in FILTER_KALEM_TURU_VALUES:
        return None
    kalem_adi = (
        _catalog_kalem_adi(resolved_tur, kalem.kalem_id, catalog_index)
        or kalem.kalem_adi
        or ''
    )
    return _kalem_entry(resolved_tur, kalem.kalem_id, kalem_adi)


def _kaynak_paket_key(tur, paket_id):
    """Dahil kayıtlarındaki kaynak türünü sözleşme kalem türüne çevirir."""
    norm = {
        'grup_dersi': 'grup_dersi',
        'grup_dersleri': 'grup_dersi',
        'ozel_ders': 'ozel_ders',
        'ozel_dersler': 'ozel_ders',
        'premium': 'premium',
        'premium_paketler': 'premium',
        'yayin': 'yayin',
        'yayin_paketleri': 'yayin',
        'deneme': 'deneme',
        'denemeler': 'deneme',
    }.get(tur or '')
    if not norm or not paket_id:
        return None
    return (norm, int(paket_id))


def _live_paket_adi(tur, paket_id, snapshot, catalog_index):
    return (
        (catalog_index.get(tur) or {}).get(paket_id)
        or snapshot
        or ''
    )


def _merge_enrollment_kalemler(pair_kalemler, kayit_list, catalog_index):
    """Sözleşmesi olmayan kaydın paketlerini ekle; adı katalogdan okunur.

    Sözleşmede satır varsa liste sözleşmeyi esas alır. Kayıt anında yazılmış
    eski paket/hizmet, sözleşme değiştikten sonra aramada görünmez. Güncel
    pakete dahil satırlar (kaynak paketi sözleşmedeyse) eklenmeye devam eder.
    """
    from apps.ogrenci.domain.models import OgrenciEkHizmet

    kayitlar_by_ogrenci = {}
    for kayit in kayit_list:
        kayitlar_by_ogrenci.setdefault(kayit.ogrenci_id, []).append(kayit)

    ogrenci_ids = set(kayitlar_by_ogrenci)
    yil_ids = {k.egitim_yili_id for k in kayit_list if k.egitim_yili_id}
    contract_keys = {
        key: set(entries)
        for key, entries in pair_kalemler.items()
        if entries
    }

    def _put_for_ogrenci(ogrenci_id, entry, yil_id=None, *, only_if_open=False, kaynak=None):
        for kayit in kayitlar_by_ogrenci.get(ogrenci_id, []):
            if yil_id is not None and kayit.egitim_yili_id != yil_id:
                continue
            key = (kayit.ogrenci_id, kayit.egitim_yili_id)
            entries = pair_kalemler.setdefault(key, {})
            locked = contract_keys.get(key)
            if locked is not None and only_if_open:
                if not kaynak or kaynak not in locked:
                    continue
            dedupe = (entry['kalem_turu'], entry['kalem_id'])
            if dedupe not in entries:
                entries[dedupe] = entry

    # Sözleşme satırı yoksa kayıt paketinden gelsin. Varsa yalnız güncel
    # pakete dahil olanlar eklenir; değiştirilmiş eski paket eklenmez.
    for ep in OgrenciEgitimPaketi.objects.filter(
        ogrenci_id__in=ogrenci_ids,
        aktif_mi=True,
        paket_turu__in=PAKET_CATALOG_TURLERI,
    ):
        adi = _live_paket_adi(ep.paket_turu, ep.paket_id, ep.paket_adi, catalog_index)
        kaynak = _kaynak_paket_key(ep.kaynak_paket_turu, ep.kaynak_paket_id) if ep.dahil_mi else None
        _put_for_ogrenci(
            ep.ogrenci_id,
            _kalem_entry(ep.paket_turu, ep.paket_id, adi),
            only_if_open=True,
            kaynak=kaynak,
        )

    eh_qs = OgrenciEkHizmet.objects.filter(
        ogrenci_id__in=ogrenci_ids,
        aktif_mi=True,
        ek_hizmet__deneme_paketi_id__isnull=False,
    ).select_related('ek_hizmet', 'ek_hizmet__deneme_paketi')
    if yil_ids:
        eh_qs = eh_qs.filter(egitim_yili_id__in=yil_ids)

    for oeh in eh_qs:
        eh = oeh.ek_hizmet
        if not eh or not eh.deneme_paketi_id or not oeh.egitim_yili_id:
            continue
        adi = eh.deneme_paketi.ad if eh.deneme_paketi else eh.ad
        _put_for_ogrenci(
            oeh.ogrenci_id,
            _kalem_entry('deneme', eh.deneme_paketi_id, adi),
            yil_id=oeh.egitim_yili_id,
            only_if_open=True,
            kaynak=_kaynak_paket_key(oeh.kaynak_paket_turu, oeh.kaynak_paket_id),
        )

    # Kütüphane / koçluk sözleşmede ayrı satır olmayabilir; aktif erişim
    # listede ve dışa aktarmada görünsün. Deneme sarmalayıcıları yukarıda
    # deneme adı olarak yazılır.
    plain_qs = OgrenciEkHizmet.objects.filter(
        ogrenci_id__in=ogrenci_ids,
        aktif_mi=True,
        ek_hizmet__deneme_paketi_id__isnull=True,
    ).select_related('ek_hizmet')
    if yil_ids:
        plain_qs = plain_qs.filter(egitim_yili_id__in=yil_ids)
    for oeh in plain_qs:
        eh = oeh.ek_hizmet
        if not eh or not oeh.egitim_yili_id:
            continue
        _put_for_ogrenci(
            oeh.ogrenci_id,
            _kalem_entry('ek_hizmet', eh.id, eh.ad or ''),
            yil_id=oeh.egitim_yili_id,
        )


def build_ogrenci_kalemler_map(kayit_list, filter_kalemler=None):
    """Kayıt listesi için yapılandırılmış eğitim kalemi listesi (toplu prefetch)."""
    if not kayit_list:
        return {}

    from apps.egitim_paketleri.models import EkHizmet
    from apps.odeme_takip.domain.enums import KalemTuru, SozlesmeDurum
    from apps.odeme_takip.domain.models import Sozlesme

    ogrenci_ids = {k.ogrenci_id for k in kayit_list}
    yil_ids = {k.egitim_yili_id for k in kayit_list if k.egitim_yili_id}
    if not ogrenci_ids or not yil_ids:
        return {k.id: [] for k in kayit_list}

    catalog_index = build_catalog_id_index()
    filter_set = set(filter_kalemler) if filter_kalemler else None
    cancelled = [SozlesmeDurum.IPTAL, SozlesmeDurum.FESHEDILMIS]
    pair_kalemler = {}
    sozlesmeler = list(
        Sozlesme.objects.filter(
            ogrenci_id__in=ogrenci_ids,
            egitim_yili_id__in=yil_ids,
        ).exclude(durum__in=cancelled).prefetch_related('kalemler')
    )

    ek_ids = {
        kalem.kalem_id
        for sozlesme in sozlesmeler
        for kalem in sozlesme.kalemler.all()
        if kalem.kalem_turu in (KalemTuru.EK_HIZMET, KalemTuru.EK_HIZMET_SATISI)
    }
    ek_deneme_map = {}
    if ek_ids:
        for eh in EkHizmet.objects.filter(
            id__in=ek_ids, deneme_paketi_id__isnull=False,
        ).select_related('deneme_paketi'):
            adi = eh.deneme_paketi.ad if eh.deneme_paketi else eh.ad
            ek_deneme_map[eh.id] = (eh.deneme_paketi_id, adi)

    for sozlesme in sozlesmeler:
        key = (sozlesme.ogrenci_id, sozlesme.egitim_yili_id)
        entries = pair_kalemler.setdefault(key, {})
        for kalem in sozlesme.kalemler.all():
            entry = _serialize_kalem_entry(
                kalem, sozlesme,
                catalog_index=catalog_index,
                ek_deneme_map=ek_deneme_map,
            )
            if not entry:
                continue
            entries[(entry['kalem_turu'], entry['kalem_id'])] = entry

    _merge_enrollment_kalemler(pair_kalemler, kayit_list, catalog_index)

    # Filtre «Deneme — …» ek hizmetiyse satır deneme paketi olarak durur.
    # Aynı öğrenciyi listede tutup hizmet adını boş bırakmamak için deneme
    # satırı o ek hizmet filtresine de uyar.
    deneme_by_ek_hizmet = {}
    if filter_set:
        filter_ek_ids = {kid for tur, kid in filter_set if tur == 'ek_hizmet'}
        if filter_ek_ids:
            for eh_id, deneme_id in EkHizmet.objects.filter(
                id__in=filter_ek_ids,
                deneme_paketi_id__isnull=False,
            ).values_list('id', 'deneme_paketi_id'):
                deneme_by_ek_hizmet[eh_id] = deneme_id

    def _matches_filter(entry):
        key = (entry['kalem_turu'], entry['kalem_id'])
        if key in filter_set:
            return True
        if entry['kalem_turu'] != 'deneme':
            return False
        return any(
            deneme_id == entry['kalem_id']
            for deneme_id in deneme_by_ek_hizmet.values()
        )

    result = {}
    for kayit in kayit_list:
        all_entries = list(
            pair_kalemler.get((kayit.ogrenci_id, kayit.egitim_yili_id), {}).values()
        )
        all_entries.sort(key=lambda x: (x['kalem_turu'], x['kalem_adi']))
        if filter_set:
            result[kayit.id] = [e for e in all_entries if _matches_filter(e)]
        else:
            result[kayit.id] = all_entries
    return result


def build_kalem_ozet_map(kayit_list, filter_kalemler=None):
    """Kayıt listesi için sözleşme kalemi özet metni (CSV export uyumu)."""
    kalemler_map = build_ogrenci_kalemler_map(kayit_list, filter_kalemler=filter_kalemler)
    return {
        kayit_id: ', '.join(e['kalem_adi'] for e in entries if e.get('kalem_adi'))
        for kayit_id, entries in kalemler_map.items()
    }


def build_primary_coach_name_map(student_ids: list[int]) -> dict[int, str]:
    """Aktif koç adları — birincil tercih; yoksa diğer aktif atama."""
    if not student_ids:
        return {}
    from apps.coaching.models import CoachStudentAssignment

    result: dict[int, str] = {}
    rows = (
        CoachStudentAssignment.objects.filter(
            student_id__in=student_ids,
            end_date__isnull=True,
        )
        .select_related('coach', 'coach__teacher', 'coach__teacher__user')
        .order_by('-is_primary', '-start_date', '-id')
    )
    for row in rows:
        if row.student_id in result:
            continue
        teacher = row.coach.teacher if row.coach_id and row.coach else None
        if not teacher:
            continue
        name = f'{teacher.ad or ""} {teacher.soyad or ""}'.strip()
        if not name and getattr(teacher, 'user_id', None) and teacher.user:
            name = (teacher.user.get_full_name() or teacher.user.username or '').strip()
        if name:
            result[row.student_id] = name
    return result


def serialize_kayit_row(
    kayit,
    include_egitim_yili=False,
    kalem_ozet='',
    egitim_kalemleri=None,
    koc_adi='',
):
    ogrenci = kayit.ogrenci
    veli_fields = serialize_veli_fields(ogrenci)

    row = {
        'id': ogrenci.id,
        'kayit_id': kayit.id,
        'ad': ogrenci.ad,
        'soyad': ogrenci.soyad,
        'tam_ad': ogrenci.tam_ad,
        'dogum_tarihi': format_date(ogrenci.dogum_tarihi),
        'tc_kimlik_no': ogrenci.tc_kimlik_no or '',
        'telefon': ogrenci.telefon or '',
        'email': ogrenci.email or '',
        **veli_fields,
        'aktif_mi': bool(kayit.aktif_mi and ogrenci.aktif_mi),
        'cinsiyet': ogrenci.cinsiyet or '',
        'sinif_id': kayit.sinif.id if kayit.sinif else None,
        'sinif_ad': kayit.sinif.ad if kayit.sinif else '',
        'sinif_seviyesi': resolve_sinif_seviyesi_ad(kayit),
        'alan_ad': (
            kayit.alan.ad if getattr(kayit, 'alan_id', None) and kayit.alan
            else (kayit.sinif.alan.ad if kayit.sinif and getattr(kayit.sinif, 'alan_id', None) and kayit.sinif.alan else '')
        ),
        'sube_ad': kayit.sube.ad if kayit.sube else '',
        'kayit_tarihi': format_date(kayit.kayit_tarihi),
        'okul_no': kayit.okul_no or '',
        'kayit_turu': ogrenci.kayit_turu or '',
        'giris_turu': kayit.giris_turu,
        'giris_turu_display': (
            dict(OgrenciKayit.GIRIS_TURU_CHOICES).get(kayit.giris_turu, kayit.giris_turu)
            if kayit.giris_turu else ''
        ),
        'geldigi_okul': (
            kayit.school.ad if kayit.school else (kayit.geldigi_okul or '')
        ),
        'koc_adi': koc_adi or '',
        'profil_foto': ogrenci.profil_foto.url if ogrenci.profil_foto else None,
    }

    if include_egitim_yili or kayit.egitim_yili:
        row['egitim_yili'] = kayit.egitim_yili.yil_str if kayit.egitim_yili else ''

    if egitim_kalemleri is not None:
        row['egitim_kalemleri'] = egitim_kalemleri
        row['kalem_ozet'] = kalem_ozet or ', '.join(
            e['kalem_adi'] for e in egitim_kalemleri if e.get('kalem_adi')
        )
    elif kalem_ozet:
        row['kalem_ozet'] = kalem_ozet

    return row


def _normalize_export_keys(column_keys, *, include_sira=True):
    keys = [k for k in column_keys if k in EXPORT_COLUMNS and k != 'sira']
    if not keys:
        keys = ['tam_ad', 'sinif_seviyesi', 'koc_adi']
    if include_sira:
        return ['sira'] + keys
    return keys


def _prepare_export_rows(rows, column_keys):
    keys = _normalize_export_keys(column_keys)
    prepared = []
    for index, row in enumerate(rows, start=1):
        formatted = format_export_row(row, keys)
        formatted['sira'] = index
        prepared.append(formatted)
    return prepared


def build_export_columns(column_keys):
    from shared.export.style_manager import ExportColumn

    keys = _normalize_export_keys(column_keys)
    return [
        ExportColumn(key=k, label=EXPORT_COLUMNS[k], type=EXPORT_COLUMN_TYPES.get(k, 'text'))
        for k in keys
    ]


def build_export_meta(request, ctx, *, report_title='ÖĞRENCİ LİSTESİ'):
    from shared.export.style_manager import ReportMeta

    kurum_ad = ''
    sube_ad = ''
    try:
        if ctx.get('kurum_id'):
            from apps.kurum.domain.models import Kurum
            kurum = Kurum.objects.filter(id=ctx['kurum_id']).first()
            kurum_ad = kurum.ad if kurum else ''
    except Exception:
        kurum_ad = ''
    try:
        if ctx.get('sube_id'):
            from apps.sube.domain.models import Sube
            sube = Sube.objects.filter(id=ctx['sube_id']).first()
            sube_ad = sube.ad if sube else ''
    except Exception:
        sube_ad = ''

    egitim_yili = ctx.get('egitim_yili')
    user = getattr(request, 'user', None)
    generated_by = ''
    if user and getattr(user, 'is_authenticated', False):
        generated_by = user.get_full_name() or user.get_username()

    return ReportMeta(
        report_title=report_title,
        kurum_ad=kurum_ad,
        sube_ad=sube_ad,
        egitim_yili=egitim_yili.yil_str if egitim_yili else '',
        generated_by=generated_by,
    )


def build_export_stats(rows):
    from shared.export.style_manager import ExportStat

    toplam = len(rows)
    aktif = sum(1 for r in rows if r.get('aktif_mi') == 'Aktif')
    pasif = toplam - aktif
    erkek = sum(1 for r in rows if r.get('cinsiyet') == 'Erkek')
    kadin = sum(1 for r in rows if r.get('cinsiyet') == 'Kadın')
    return [
        ExportStat(label='Toplam Öğrenci', value=toplam, type='integer'),
        ExportStat(label='Aktif', value=aktif, type='integer'),
        ExportStat(label='Pasif', value=pasif, type='integer'),
        ExportStat(label='Erkek', value=erkek, type='integer'),
        ExportStat(label='Kadın', value=kadin, type='integer'),
    ]


def build_csv_response(rows, column_keys, *, meta=None):
    from shared.export import CsvExportService

    export_rows = _prepare_export_rows(rows, column_keys)
    columns = build_export_columns(column_keys)
    return CsvExportService.export(export_rows, columns, meta=meta, filename='ogrenciler')


def build_excel_response(rows, column_keys, *, meta):
    from shared.export import ExcelExportService

    export_rows = _prepare_export_rows(rows, column_keys)
    columns = build_export_columns(column_keys)
    stats = build_export_stats(export_rows)
    return ExcelExportService.export(
        export_rows, columns, meta=meta, stats=stats, filename='ogrenciler',
    )


def format_export_row(row, keys):
    """Export satırını seçili sütunlarla düz metne çevir (CSV/JSON ortak)."""
    out = {}
    for key in keys:
        val = row.get(key, '')
        if key == 'aktif_mi':
            val = 'Aktif' if val else 'Pasif'
        elif key == 'cinsiyet':
            if val == 'E':
                val = 'Erkek'
            elif val == 'K':
                val = 'Kadın'
        out[key] = val if val is not None else ''
    return out


def build_json_export_response(rows, column_keys, *, group_by='none'):
    keys = [k for k in column_keys if k in EXPORT_COLUMNS]
    if not keys:
        keys = ['tam_ad', 'sinif_seviyesi', 'koc_adi']

    formatted = [format_export_row(row, keys) for row in rows]
    groups = [
        {
            'key': g['key'],
            'title': g['title'],
            'rows': [format_export_row(r, keys) for r in g['rows']],
        }
        for g in group_export_rows(rows, group_by)
    ]
    normalized = group_by if group_by in ('sinif', 'sinif_seviyesi') else 'none'
    return JsonResponse({
        'success': True,
        'rows': formatted,
        'groups': groups,
        'group_by': normalized,
        'columns': keys,
        'column_labels': [EXPORT_COLUMNS[k] for k in keys],
        'total': len(formatted),
    })


def group_export_rows(rows, group_by):
    """Satırları ders sınıfı / sınıf seviyesi anahtarına göre grupla (sıra korunur).

    Başlıklar ölçüt değerinin kendisidir (örn. ``12/Loca 4``, ``12. Sınıf``).
    """
    if group_by not in ('sinif', 'sinif_seviyesi'):
        return [{'key': 'all', 'title': 'Tüm Liste', 'rows': rows}]

    key_field = 'sinif_ad' if group_by == 'sinif' else 'sinif_seviyesi'
    empty_label = 'Sınıf yok' if group_by == 'sinif' else 'Seviye yok'
    groups = []
    index = {}
    for row in rows:
        raw = (row.get(key_field) or '').strip()
        title = raw or empty_label
        if title not in index:
            index[title] = len(groups)
            groups.append({'key': title, 'title': title, 'rows': []})
        groups[index[title]]['rows'].append(row)
    return groups


def build_excel_grouped_response(rows, column_keys, *, meta, group_by):
    """Her grup ayrı Excel sayfası."""
    import io

    from django.http import HttpResponse
    from openpyxl import Workbook

    from shared.export import style_manager as sm
    from shared.export.excel_export_service import ExcelExportService
    from shared.export.style_manager import ReportMeta

    groups = group_export_rows(rows, group_by)
    columns = build_export_columns(column_keys)
    cols = sm.normalize_columns(columns)

    wb = Workbook()
    default_ws = wb.active
    wb.remove(default_ws)

    for g in groups:
        base = sm.safe_sheet_title(g['title'] or 'Liste')
        title = base
        n = 1
        existing = {ws.title for ws in wb.worksheets}
        while title in existing:
            n += 1
            title = sm.safe_sheet_title(f'{base[:25]} ({n})')
        ws = wb.create_sheet(title=title)
        export_rows = _prepare_export_rows(g['rows'], column_keys)
        # Başlık = grup ölçütü (12. Sınıf / 12/Loca 4); kurum şubesi meta.sube_ad kalır
        group_meta = ReportMeta(
            report_title=g['title'] or meta.report_title,
            kurum_ad=meta.kurum_ad,
            sube_ad=meta.sube_ad,
            egitim_yili=meta.egitim_yili,
            generated_by=meta.generated_by,
        )
        header_row = ExcelExportService._write_letterhead(ws, group_meta, num_cols=len(cols))
        stats = build_export_stats(export_rows)
        stats_end = ExcelExportService._write_stats(
            ws, sm.normalize_stats(stats), start_row=header_row, num_cols=len(cols),
        )
        last_row, last_col, col_widths, col_needs_wrap = ExcelExportService._write_table(
            ws, export_rows, cols, header_row=stats_end,
        )
        ExcelExportService._apply_page_setup(
            ws, orientation='landscape', header_row=stats_end, last_row=last_row,
            last_col=last_col, report_title=group_meta.report_title,
        )
        ExcelExportService._apply_column_widths(ws, cols, col_widths, col_needs_wrap)
        ws.freeze_panes = ws.cell(row=stats_end + 1, column=1).coordinate

    if not wb.worksheets:
        wb.create_sheet('Liste')

    buf = io.BytesIO()
    wb.save(buf)
    response = HttpResponse(
        buf.getvalue(),
        content_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    response['Content-Disposition'] = f'attachment; filename="{sm.safe_filename(meta.report_title)}.xlsx"'
    return response
