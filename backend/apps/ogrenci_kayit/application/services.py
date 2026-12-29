import logging

from django.db import transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

from apps.egitim_paketleri.models import (
    DavranisPaketi,
    Deneme,
    EkHizmet,
    GrupDersi,
    OzelDers,
    PremiumPaket,
    YayinPaketi,
)
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.ogrenci.domain.models import (
    Ogrenci,
    OgrenciAdres,
    OgrenciEgitimPaketi,
    OgrenciEkHizmet,
    OgrenciKayit,
    OgrenciVeli,
)
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.okul.application.enrollment import resolve_school_for_enrollment

from ..domain.models import (
    DraftAddress,
    DraftEnrollment,
    DraftGuardian,
    DraftPackageSelection,
    DraftStudent,
    StudentNumberSequence,
    WizardDraft,
)


def get_active_context(request):
    """Kurum/şube bağlamını yetki doğrulamalı header, session veya varsayılan kayıttan çöz."""
    def _safe_int(raw):
        if raw in (None, ""):
            return None
        try:
            return int(raw)
        except (TypeError, ValueError):
            return None

    user = getattr(request, "user", None)
    is_auth = bool(user and getattr(user, "is_authenticated", False))
    is_super = bool(is_auth and getattr(user, "is_superuser", False))

    header_kurum = request.headers.get("X-Kurum-ID")
    kurum_id = (
        _safe_int(header_kurum)
        or _safe_int(getattr(user, "kurum_id", None))
        or _safe_int(request.session.get("kurum_id") if hasattr(request, "session") else None)
        or _safe_int(request.session.get("active_kurum_id") if hasattr(request, "session") else None)
        or _safe_int(getattr(request, "active_kurum_id", None))
    )
    header_sube = request.headers.get("X-Sube-ID")
    sube_id = (
        _safe_int(header_sube)
        or _safe_int(getattr(user, "sube_id", None))
        or _safe_int(request.session.get("sube_id") if hasattr(request, "session") else None)
        or _safe_int(request.session.get("active_sube_id") if hasattr(request, "session") else None)
        or _safe_int(getattr(request, "active_sube_id", None))
    )
    egitim_yili_id = (
        _safe_int(request.headers.get("X-EgitimYili-ID"))
        or _safe_int(request.session.get("active_egitim_yili_id") if hasattr(request, "session") else None)
        or _safe_int(getattr(request, "active_egitim_yili_id", None))
    )

    if is_auth and not is_super:
        from shared.kurum_access import user_can_access_kurum
        from shared.sube_access import get_allowed_subeler_for_user

        if kurum_id and not user_can_access_kurum(user, kurum_id):
            return None, None, None
        if sube_id and not get_allowed_subeler_for_user(user, kurum_id=kurum_id).filter(id=sube_id).exists():
            return kurum_id, None, egitim_yili_id

    if not kurum_id and (not is_auth or is_super):
        from apps.kurum.domain.models import Kurum
        kurum = Kurum.objects.filter(aktif_mi=True).first()
        kurum_id = kurum.id if kurum else None

    if not sube_id and kurum_id and (not is_auth or is_super):
        sube = Sube.objects.filter(kurum_id=kurum_id, aktif_mi=True).first()
        sube_id = sube.id if sube else None

    return kurum_id, sube_id, egitim_yili_id


def get_mandatory_context(request):
    """
    Zorunlu kurum/şube bağlamı — kayıt oluşturma ve paket listeleri.

    Returns:
        (kurum_id, sube_id, egitim_yili_id, None) veya (None, None, None, error_dict)
    """
    from shared.context import get_secili_kurum_id, get_secili_egitim_yili_id
    from shared.sube_context import resolve_mandatory_sube

    kurum_id = get_secili_kurum_id(request)
    if not kurum_id:
        return None, None, None, {'detail': 'Kurum bilgisi bulunamadı', 'status': 400}

    sube_id, err = resolve_mandatory_sube(request, kurum_id)
    if err:
        return None, None, None, {'detail': err['error'], 'status': err['status']}

    egitim_yili_id = get_secili_egitim_yili_id(request)
    return kurum_id, sube_id, egitim_yili_id, None


def _price_payload(item) -> dict:
    """API yanıtı için tutarlı fiyat alanları (brüt=KDV dahil, net=KDV hariç)."""
    brut = int(item.brut_fiyat or 0)
    net = int(item.net_fiyat or 0)
    kdv_orani = int(item.kdv_orani or 0)
    return {
        "fiyat": float(net),
        "net_fiyat": float(net),
        "kdv_orani": float(kdv_orani),
        "kdv_dahil_fiyat": float(brut),
    }


def _apply_grup_alan_filter(qs, alan_id):
    """Grup derslerinde öğrenci alanına tam eşleşme; alansız paketler de gösterilir."""
    from django.db.models import Q

    if alan_id:
        return qs.filter(Q(alan_id=alan_id) | Q(alan__isnull=True))
    return qs


def _apply_sinif_seviyesi_filter(qs, sinif_seviyesi_id):
    """
    Sınıf seviyesi seçiliyse eşleşen veya sınıf atanmamış (tüm seviyeler) paketleri göster.
    Eğitim paketleri modülünde sınıf seçilmeden kaydedilen paketler kayıt ekranında kaybolmasın.
    """
    if not sinif_seviyesi_id:
        return qs
    from django.db.models import Count, Q

    return (
        qs.annotate(_seviye_sayisi=Count("sinif_seviyeleri", distinct=True))
        .filter(Q(sinif_seviyeleri__id=sinif_seviyesi_id) | Q(_seviye_sayisi=0))
        .distinct()
    )


def _apply_ozel_alan_filter(qs, alan_id):
    """Özel derslerde alansız (genel) paketler herkese; alanlı paketler yalnızca eşleşen öğrenciye."""
    if alan_id:
        from django.db.models import Q

        return qs.filter(Q(alan__isnull=True) | Q(alan_id=alan_id))
    return qs


def _ek_hizmet_payload(item) -> dict:
    """Kayıt sihirbazında seçilebilir ek hizmetler gerçek fiyatla döner."""
    return {
        "id": item.id,
        "ad": item.ad,
        "kod": item.kod,
        "hizmet_turu": item.hizmet_turu,
        "hizmet_turu_display": item.get_hizmet_turu_display(),
        **_price_payload(item),
        "ucretsiz": False,
        "aktif_mi": item.aktif_mi,
        "aciklama": item.aciklama or "",
    }


def resolve_wizard_egitim_yili_id(egitim_yili_id=None, kurum_id=None):
    """Kayıt sihirbazı için geçerli eğitim yılı ID'sini çöz."""
    if egitim_yili_id:
        return int(egitim_yili_id)

    from apps.egitim_yili.domain.models import EgitimYili

    active = EgitimYili.objects.filter(aktif_mi=True).order_by("-baslangic_yil").first()
    return active.id if active else None


def _resolve_paket_inclusions(
    paket,
    *,
    is_grup: bool,
    sinif_seviyesi_id: int | None = None,
    kurum_id=None,
    sube_id=None,
    egitim_yili_id=None,
    alan_id: int | None = None,
    wizard_display_only: bool = False,
):
    """
    Grup dersi / premium pakete dahil ek hizmet, deneme ve yayın paketi ID'lerini döndür.

    SADECE paket tanımında açıkça işaretlenmiş (M2M) kalemler ücretsiz dahildir.
    Alanlı grup dersinde "tüm denemeler/ek hizmetler" otomatik genişletmesi UYGULANMAZ:
    bir öğrenci birden fazla deneme paketi almaz; yalnızca seçilmiş olan(lar) ücretsizdir.
    `wizard_display_only`, `is_grup`, `alan_id`, `sinif_seviyesi_id`, `kurum_id`, `sube_id`
    parametreleri geriye dönük imza uyumluluğu için korunur.
    Deneme tipi ek hizmetler ek hizmet listesine dahil edilmez — denemeler ayrı yönetilir.
    """
    effective_yil = egitim_yili_id or getattr(paket, "egitim_yili_id", None)

    m2m_qs = paket.dahil_ek_hizmetler.filter(aktif_mi=True).exclude(hizmet_turu="deneme")
    if effective_yil:
        m2m_qs = m2m_qs.filter(egitim_yili_id=effective_yil)
    dahil_ek_hizmet_ids = set(m2m_qs.values_list("id", flat=True))

    m2m_deneme_qs = paket.dahil_denemeler.filter(aktif_mi=True)
    if effective_yil:
        m2m_deneme_qs = m2m_deneme_qs.filter(egitim_yili_id=effective_yil)
    dahil_deneme_ids = set(m2m_deneme_qs.values_list("id", flat=True))

    m2m_yayin_qs = paket.dahil_yayin_paketleri.filter(aktif_mi=True)
    if effective_yil:
        m2m_yayin_qs = m2m_yayin_qs.filter(egitim_yili_id=effective_yil)
    dahil_yayin_ids = set(m2m_yayin_qs.values_list("id", flat=True))

    return sorted(dahil_ek_hizmet_ids), sorted(dahil_deneme_ids), sorted(dahil_yayin_ids)


def resolve_grup_dersi_inclusions(grup_dersi: GrupDersi, **kwargs):
    """Grup dersi dahil ek hizmet, deneme ve yayın paketi ID'lerini döndür."""
    return _resolve_paket_inclusions(grup_dersi, is_grup=True, **kwargs)


def resolve_premium_paket_inclusions(premium_paket, **kwargs):
    """Premium paket dahil ek hizmet, deneme ve yayın paketi ID'lerini döndür."""
    return _resolve_paket_inclusions(premium_paket, is_grup=False, **kwargs)


def _attach_dahil_ek_hizmetler(ogrenci, dahil_ids, kaynak_turu, kaynak_id, egitim_yili, baslangic_tarihi):
    for ek_hizmet in EkHizmet.objects.filter(id__in=dahil_ids, aktif_mi=True).exclude(hizmet_turu="deneme"):
        OgrenciEkHizmet.objects.get_or_create(
            ogrenci=ogrenci,
            ek_hizmet=ek_hizmet,
            aktif_mi=True,
            egitim_yili=egitim_yili,
            defaults={
                "fiyat": 0,
                "dahil_mi": True,
                "kaynak_paket_turu": kaynak_turu,
                "kaynak_paket_id": kaynak_id,
                "baslangic_tarihi": baslangic_tarihi,
            },
        )


def _attach_dahil_denemeler(ogrenci, dahil_deneme_ids, kaynak_turu, kaynak_id, kurum_id, sube_id, egitim_yili, baslangic_tarihi):
    """Pakete dahil denemeyi aç.

    Sözleşmenin dondurulmuş listesi varsa katalogdaki yeni deneme açılmaz.
    Liste, gruba sonradan eklenen denemeyi eski öğrenciye yazmaz.
    """
    from apps.odeme_takip.application.services.sozlesme_erisim_sync import (
        frozen_inclusions_for_package,
    )

    yil_id = getattr(egitim_yili, "id", None)
    frozen = frozen_inclusions_for_package(
        getattr(ogrenci, "id", None), yil_id, kaynak_turu, kaynak_id,
    )
    if frozen is not None:
        allowed = set(frozen["deneme"])
        dahil_deneme_ids = [i for i in dahil_deneme_ids if i in allowed]
    for deneme_paketi in Deneme.objects.filter(id__in=dahil_deneme_ids, aktif_mi=True):
        ek_hizmet = EkHizmet.objects.filter(
            deneme_paketi=deneme_paketi,
            sube_id=sube_id,
            egitim_yili=egitim_yili,
            aktif_mi=True,
        ).first()
        if not ek_hizmet:
            base_kod = f"DNM_{deneme_paketi.kod}"[:40]
            kod = base_kod
            if EkHizmet.objects.filter(kurum_id=kurum_id, sube_id=sube_id, kod=kod).exists():
                kod = f"{base_kod[:32]}_{deneme_paketi.id}"
            ek_hizmet = EkHizmet.objects.create(
                ad=f"Deneme — {deneme_paketi.ad}",
                kod=kod,
                hizmet_turu="deneme",
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili=egitim_yili,
                deneme_paketi=deneme_paketi,
                brut_fiyat=deneme_paketi.brut_fiyat,
                kdv_orani=deneme_paketi.kdv_orani,
                aktif_mi=True,
            )
            ek_hizmet.sinif_seviyeleri.set(deneme_paketi.sinif_seviyeleri.all())

        OgrenciEkHizmet.objects.get_or_create(
            ogrenci=ogrenci,
            ek_hizmet=ek_hizmet,
            aktif_mi=True,
            egitim_yili=egitim_yili,
            defaults={
                "fiyat": 0,
                "dahil_mi": True,
                "kaynak_paket_turu": kaynak_turu,
                "kaynak_paket_id": kaynak_id,
                "baslangic_tarihi": baslangic_tarihi,
            },
        )


def _attach_dahil_yayin_paketleri(ogrenci, dahil_yayin_ids, kaynak_turu, kaynak_id, baslangic_tarihi):
    """Grup dersi/premium pakete ücretsiz dahil yayın paketlerini öğrenciye kaydet."""
    from apps.egitim_paketleri.models import YayinPaketi
    for yp in YayinPaketi.objects.filter(id__in=dahil_yayin_ids, aktif_mi=True):
        OgrenciEgitimPaketi.objects.get_or_create(
            ogrenci=ogrenci,
            paket_turu="yayin",
            paket_id=yp.id,
            aktif_mi=True,
            defaults={
                "paket_adi": yp.ad,
                "dahil_mi": True,
                "kaynak_paket_turu": kaynak_turu,
                "kaynak_paket_id": kaynak_id,
                "baslangic_tarihi": baslangic_tarihi,
            },
        )


def attach_grup_dersi_ek_hizmetler(ogrenci, grup_dersi, egitim_yili, baslangic_tarihi, **inclusion_kwargs):
    """Grup dersi dahil ek hizmetlerini öğrenciye kaydet."""
    dahil_ids, _, _ = resolve_grup_dersi_inclusions(grup_dersi, **inclusion_kwargs)
    _attach_dahil_ek_hizmetler(
        ogrenci, dahil_ids, "grup_dersleri", grup_dersi.id, egitim_yili, baslangic_tarihi
    )


def attach_grup_dersi_denemeler(ogrenci, grup_dersi, egitim_yili, baslangic_tarihi, **inclusion_kwargs):
    """Grup dersi dahil deneme paketlerini öğrenciye kaydet."""
    kurum_id = inclusion_kwargs.get("kurum_id")
    sube_id = inclusion_kwargs.get("sube_id")
    _, dahil_deneme_ids, _ = resolve_grup_dersi_inclusions(grup_dersi, **inclusion_kwargs)
    _attach_dahil_denemeler(
        ogrenci, dahil_deneme_ids, "grup_dersleri", grup_dersi.id,
        kurum_id, sube_id, egitim_yili, baslangic_tarihi,
    )


def attach_grup_dersi_yayin_paketleri(ogrenci, grup_dersi, egitim_yili, baslangic_tarihi, **inclusion_kwargs):
    """Grup dersi dahil yayın paketlerini öğrenciye ücretsiz kaydet."""
    _, _, dahil_yayin_ids = resolve_grup_dersi_inclusions(grup_dersi, **inclusion_kwargs)
    _attach_dahil_yayin_paketleri(
        ogrenci, dahil_yayin_ids, "grup_dersi", grup_dersi.id, baslangic_tarihi
    )


def attach_premium_paket_inclusions(ogrenci, premium_paket, egitim_yili, baslangic_tarihi, **inclusion_kwargs):
    """Premium pakete dahil ek hizmet, deneme ve yayın paketlerini öğrenciye ücretsiz kaydet."""
    kurum_id = inclusion_kwargs.get("kurum_id")
    sube_id = inclusion_kwargs.get("sube_id")
    dahil_ids, dahil_deneme_ids, dahil_yayin_ids = resolve_premium_paket_inclusions(
        premium_paket, **inclusion_kwargs
    )
    _attach_dahil_ek_hizmetler(
        ogrenci, dahil_ids, "premium_paketler", premium_paket.id, egitim_yili, baslangic_tarihi
    )
    _attach_dahil_denemeler(
        ogrenci, dahil_deneme_ids, "premium_paketler", premium_paket.id,
        kurum_id, sube_id, egitim_yili, baslangic_tarihi,
    )
    _attach_dahil_yayin_paketleri(
        ogrenci, dahil_yayin_ids, "premium", premium_paket.id, baslangic_tarihi
    )


def _compute_existing_max_student_no(kurum_id: int, prefix: str) -> int:
    draft_qs = DraftEnrollment.objects.filter(draft__kurum_id=kurum_id).exclude(ogrenci_no__isnull=True).exclude(ogrenci_no="")
    kayit_qs = OgrenciKayit.objects.filter(kurum_id=kurum_id).exclude(okul_no__isnull=True).exclude(okul_no="")
    max_number = 0
    for val in list(draft_qs.values_list("ogrenci_no", flat=True)) + list(kayit_qs.values_list("okul_no", flat=True)):
        raw = str(val or "").strip()
        if prefix and raw.startswith(prefix):
            tail = raw[len(prefix):]
        else:
            tail = raw
        if tail.isdigit():
            num = int(tail)
            if num > max_number:
                max_number = num
    return max_number


def generate_student_number(sinif_seviyesi: SinifSeviyesi = None, *, kurum_id: int | None = None) -> str:
    """
    Eşzamanlı güvenli öğrenci numarası üretir.
    - StudentNumberSequence üzerinde select_for_update() kilidiyle atomik artırır
    - İlk kullanımda mevcut max OgrenciKayit/DraftEnrollment değerinden başlar
    - Toplam uzunluk en fazla 5 hanedir
    """
    from django.db import IntegrityError

    prefix = ""
    if sinif_seviyesi:
        prefix = (getattr(sinif_seviyesi, "ogrenci_no_prefix", "") or "").strip()[:5]
    resolved_kurum = kurum_id or getattr(sinif_seviyesi, "kurum_id", None)

    if resolved_kurum:
        with transaction.atomic():
            seq = (
                StudentNumberSequence.objects.select_for_update()
                .filter(kurum_id=resolved_kurum, prefix=prefix)
                .first()
            )
            if seq is None:
                seed_max = _compute_existing_max_student_no(resolved_kurum, prefix)
                try:
                    with transaction.atomic():
                        seq = StudentNumberSequence.objects.create(
                            kurum_id=resolved_kurum, prefix=prefix, last_number=seed_max,
                        )
                except IntegrityError:
                    pass
                seq = StudentNumberSequence.objects.select_for_update().get(
                    kurum_id=resolved_kurum, prefix=prefix,
                )
            else:
                seed_max = _compute_existing_max_student_no(resolved_kurum, prefix)
                if seed_max > seq.last_number:
                    seq.last_number = seed_max
            next_number = seq.last_number + 1
            seq.last_number = next_number
            seq.save(update_fields=["last_number", "updated_at"])
    else:
        next_number = 1

    pad = max(0, 5 - len(prefix))
    if prefix:
        return f"{prefix}{next_number:0{pad}d}" if pad else f"{prefix}{next_number}"
    return f"{next_number:05d}"
    return f"{prefix}{next_number:05d}"


def resolve_or_create_sinif(kurum_id, sube_id, egitim_yili, sinif_seviyesi, alan):
    sinif = Sinif.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili=egitim_yili,
        sinif_seviyesi=sinif_seviyesi,
        alan=alan,
        aktif_mi=True,
    ).first()
    if sinif:
        return sinif

    ad = sinif_seviyesi.ad
    if alan:
        ad = f"{ad}-{alan.kod}"

    return Sinif.objects.create(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili=egitim_yili,
        ad=ad,
        sinif_seviyesi=sinif_seviyesi,
        alan=alan,
        aktif_mi=True,
    )


def _package_inclusions_for_wizard(paket, *, is_grup: bool, **inclusion_kwargs):
    """Kayıt sihirbazı: yalnızca paket tanımında işaretli (M2M) dahil kalemler."""
    try:
        return _resolve_paket_inclusions(
            paket,
            is_grup=is_grup,
            wizard_display_only=True,
            **inclusion_kwargs,
        )
    except Exception:
        return [], [], []


def list_packages(
    sinif_seviyesi_id: int | None = None,
    alan_id: int | None = None,
    kurum_id=None,
    sube_id=None,
    egitim_yili_id=None,
):
    """Sınıf seviyesi ve alana göre eğitim paketlerini listele"""
    packages = []
    egitim_yili_id = resolve_wizard_egitim_yili_id(egitim_yili_id, kurum_id)
    inclusion_kwargs = {
        "sinif_seviyesi_id": sinif_seviyesi_id,
        "kurum_id": kurum_id,
        "sube_id": sube_id,
        "egitim_yili_id": egitim_yili_id,
        "alan_id": alan_id,
    }

    grup_qs = GrupDersi.objects.filter(aktif_mi=True).prefetch_related(
        "dahil_ek_hizmetler", "dahil_denemeler", "dahil_yayin_paketleri"
    )
    if kurum_id:
        grup_qs = grup_qs.filter(kurum_id=kurum_id)
    if sube_id:
        grup_qs = grup_qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        grup_qs = grup_qs.filter(egitim_yili_id=egitim_yili_id)
    grup_qs = _apply_sinif_seviyesi_filter(grup_qs, sinif_seviyesi_id)
    grup_qs = _apply_grup_alan_filter(grup_qs, alan_id)

    for item in grup_qs.distinct():
        try:
            dahil_ids, dahil_deneme_ids, dahil_yayin_ids = _package_inclusions_for_wizard(
                item, is_grup=True, **inclusion_kwargs,
            )
            packages.append(
                {
                    "id": f"grup_dersleri_{item.id}",
                    "db_id": item.id,
                    "ad": item.ad,
                    "kod": item.kod,
                    "kategori": "grup_dersleri",
                    "aciklama": item.aciklama or "",
                    **_price_payload(item),
                    "taksit_sayisi": 1,
                    "is_active": item.aktif_mi,
                    "dahil_ek_hizmet_ids": dahil_ids,
                    "dahil_deneme_paketi_ids": dahil_deneme_ids,
                    "dahil_yayin_paketi_ids": dahil_yayin_ids,
                    "alan_id": item.alan_id,
                }
            )
        except Exception:
            continue

    premium_qs = PremiumPaket.objects.filter(aktif_mi=True).prefetch_related(
        "dahil_ek_hizmetler", "dahil_denemeler", "dahil_yayin_paketleri"
    )
    if kurum_id:
        premium_qs = premium_qs.filter(kurum_id=kurum_id)
    if sube_id:
        premium_qs = premium_qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        premium_qs = premium_qs.filter(egitim_yili_id=egitim_yili_id)
    premium_qs = _apply_sinif_seviyesi_filter(premium_qs, sinif_seviyesi_id)

    for item in premium_qs.distinct():
        try:
            dahil_ids, dahil_deneme_ids, dahil_yayin_ids = _package_inclusions_for_wizard(
                item, is_grup=False, **inclusion_kwargs,
            )
            packages.append(
                {
                    "id": f"premium_paketler_{item.id}",
                    "db_id": item.id,
                    "ad": item.ad,
                    "kod": item.kod,
                    "kategori": "premium_paketler",
                    "aciklama": item.aciklama or "",
                    **_price_payload(item),
                    "taksit_sayisi": 1,
                    "is_active": item.aktif_mi,
                    "dahil_ek_hizmet_ids": dahil_ids,
                    "dahil_deneme_paketi_ids": dahil_deneme_ids,
                    "dahil_yayin_paketi_ids": dahil_yayin_ids,
                    "alan_id": None,
                }
            )
        except Exception:
            continue

    ozel_qs = OzelDers.objects.filter(aktif_mi=True)
    if kurum_id:
        ozel_qs = ozel_qs.filter(kurum_id=kurum_id)
    if sube_id:
        ozel_qs = ozel_qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        ozel_qs = ozel_qs.filter(egitim_yili_id=egitim_yili_id)
    ozel_qs = _apply_sinif_seviyesi_filter(ozel_qs, sinif_seviyesi_id)
    ozel_qs = _apply_ozel_alan_filter(ozel_qs, alan_id)

    for item in ozel_qs.distinct():
        packages.append(
            {
                "id": f"ozel_dersler_{item.id}",
                "db_id": item.id,
                "ad": item.ad,
                "kod": item.kod,
                "kategori": "ozel_dersler",
                "aciklama": item.aciklama or "",
                **_price_payload(item),
                "taksit_sayisi": 1,
                "is_active": item.aktif_mi,
                "dahil_ek_hizmet_ids": [],
                "dahil_deneme_paketi_ids": [],
                "dahil_yayin_paketi_ids": [],
                "alan_id": item.alan_id,
            }
        )

    return packages


def list_yayin_paketleri(sinif_seviyesi_id: int | None = None, kurum_id=None, sube_id=None, egitim_yili_id=None):
    """Aktif yayın paketlerini listele (grup/premium dışında ayrıca seçilebilir kalem)."""
    yayin_paketleri = []
    egitim_yili_id = resolve_wizard_egitim_yili_id(egitim_yili_id, kurum_id)

    qs = YayinPaketi.objects.filter(aktif_mi=True).prefetch_related("sinif_seviyeleri")
    if kurum_id:
        qs = qs.filter(kurum_id=kurum_id)
    if sube_id:
        qs = qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    qs = _apply_sinif_seviyesi_filter(qs, sinif_seviyesi_id)

    for item in qs.distinct().order_by("ad", "-id"):
        yayin_paketleri.append(
            {
                "id": item.id,
                "ad": item.ad,
                "kod": item.kod,
                "aciklama": item.aciklama or "",
                **_price_payload(item),
                "sinif_seviyeleri": [
                    {"id": seviye.id, "ad": seviye.ad}
                    for seviye in item.sinif_seviyeleri.all()
                ],
            }
        )

    return yayin_paketleri


def list_ek_hizmetler(sinif_seviyesi_id: int | None = None, kurum_id=None, sube_id=None, egitim_yili_id=None):
    """Aktif ek hizmetleri listele (deneme hariç — denemeler ayrı listeden seçilir)."""
    ek_hizmetler = []
    egitim_yili_id = resolve_wizard_egitim_yili_id(egitim_yili_id, kurum_id)

    qs = EkHizmet.objects.filter(aktif_mi=True).exclude(hizmet_turu="deneme")
    if kurum_id:
        qs = qs.filter(kurum_id=kurum_id)
    if sube_id:
        qs = qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    qs = _apply_sinif_seviyesi_filter(qs, sinif_seviyesi_id)

    seen_keys: set[tuple] = set()
    for item in qs.distinct().order_by("hizmet_turu", "ad", "-id"):
        dedupe_key = (item.kod, item.hizmet_turu, item.egitim_yili_id)
        if dedupe_key in seen_keys:
            continue
        seen_keys.add(dedupe_key)
        ek_hizmetler.append(_ek_hizmet_payload(item))

    return ek_hizmetler


def list_deneme_paketleri(sinif_seviyesi_id: int | None = None, kurum_id=None, sube_id=None, egitim_yili_id=None):
    """Sınıf seviyesine göre deneme paketlerini listele (ek hizmetlerden bağımsız)."""
    deneme_paketleri = []
    egitim_yili_id = resolve_wizard_egitim_yili_id(egitim_yili_id, kurum_id)

    qs = Deneme.objects.filter(aktif_mi=True).prefetch_related("sinif_seviyeleri")
    if kurum_id:
        qs = qs.filter(kurum_id=kurum_id)
    if sube_id:
        qs = qs.filter(sube_id=sube_id)
    if egitim_yili_id:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    qs = _apply_sinif_seviyesi_filter(qs, sinif_seviyesi_id)

    for item in qs.distinct().order_by("ad", "-id"):
        deneme_paketleri.append(
            {
                "id": item.id,
                "ad": item.ad,
                "kod": item.kod,
                "deneme_sayisi": item.deneme_sayisi,
                "aciklama": item.aciklama or "",
                **_price_payload(item),
                "sinif_seviyeleri": [
                    {"id": seviye.id, "ad": seviye.ad}
                    for seviye in item.sinif_seviyeleri.all()
                ],
                "dahil_ek_hizmet_ids": [],
            }
        )

    return deneme_paketleri


def submit_draft(draft: WizardDraft, user):
    if draft.status != "draft":
        return None, "Taslak zaten tamamlanmış"

    student = getattr(draft, "student", None)
    enrollment = getattr(draft, "enrollment", None)

    if not student or not enrollment:
        return None, "Zorunlu adımlar tamamlanmadı"

    with transaction.atomic():
        first_address = draft.addresses.first()
        first_guardian = draft.guardians.first()
        ogrenci = Ogrenci.objects.filter(
            kurum_id=draft.kurum_id,
            tc_kimlik_no=student.tc_kimlik_no,
        ).first()
        if not ogrenci:
            ogrenci = Ogrenci.objects.create(
                kurum_id=draft.kurum_id,
                sube_id=draft.sube_id,
                tc_kimlik_no=student.tc_kimlik_no,
                ad=student.ad,
                soyad=student.soyad,
                dogum_tarihi=student.dogum_tarihi,
                cinsiyet=student.cinsiyet.code if student.cinsiyet_id else None,
                telefon=student.telefon,
                email=student.email,
                adres=first_address.adres if first_address else "",
                veli_ad_soyad=(
                    f"{first_guardian.ad} {first_guardian.soyad}" if first_guardian else ""
                ),
                veli_telefon=first_guardian.telefon if first_guardian else "",
                kayit_turu=student.kayit_turu.code,
                aktif_mi=True,
            )

        sinif = None

        existing_kayit = OgrenciKayit.objects.filter(
            ogrenci=ogrenci,
            egitim_yili=enrollment.egitim_yili,
        ).first()
        if existing_kayit:
            return None, "Bu öğrenci bu eğitim yılında zaten kayıtlı"

        okul = None
        if enrollment.school_id:
            okul, school_err = resolve_school_for_enrollment(
                enrollment.school_id, draft.kurum_id, draft.sube_id,
            )
            if school_err:
                return None, school_err

        kayit = OgrenciKayit.objects.create(
            ogrenci=ogrenci,
            sinif=sinif,
            sinif_seviyesi=enrollment.sinif_seviyesi,
            alan=enrollment.alan,
            egitim_yili=enrollment.egitim_yili,
            kurum_id=draft.kurum_id,
            sube_id=draft.sube_id,
            okul_no=enrollment.ogrenci_no,
            giris_turu=enrollment.giris_turu.code,
            giris_tarihi=enrollment.giris_tarihi,
            school=okul,
            geldigi_okul="",
            referans=enrollment.referans,
            kaydi_alan=enrollment.kaydi_alan,
        )
        from apps.kimlik.application.kisi_service import KisiService
        if not ogrenci.kisi_id:
            KisiService.link_ogrenci(ogrenci)

        for address in draft.addresses.all():
            OgrenciAdres.objects.create(
                ogrenci=ogrenci,
                adres_turu=address.adres_turu.code,
                adres=address.adres,
                il=address.il.name,
                ilce=address.ilce.name,
                posta_kodu=address.posta_kodu,
                varsayilan=address.varsayilan,
            )

        for index, guardian in enumerate(draft.guardians.all()):
            sms_codes = [option.code for option in guardian.sms_bildirimleri.all()]
            from apps.ogrenci.application.veli_telefon import apply_telefonlar
            veli = OgrenciVeli(
                ogrenci=ogrenci,
                veli_turu=guardian.veli_turu.code,
                tc_kimlik_no=guardian.tc_kimlik_no,
                ad=guardian.ad,
                soyad=guardian.soyad,
                email=guardian.email,
                sms_bildirimleri=sms_codes,
                egitim_seviyesi=guardian.egitim_seviyesi,
                meslek=guardian.meslek,
                calistigi_kurum=guardian.calistigi_kurum,
                ogrenci_kendi_velisi=student.ogrenci_kendi_velisi,
                varsayilan=index == 0,
            )
            apply_telefonlar(
                veli,
                telefonlar=getattr(guardian, 'telefonlar', None),
                telefon=guardian.telefon,
            )
            veli.save()
            KisiService.link_veli(veli)

        for paket in draft.packages.all():
            ep = OgrenciEgitimPaketi.objects.create(
                ogrenci=ogrenci,
                paket_turu=paket.paket_turu.code,
                paket_id=paket.paket_id,
                paket_adi=paket.paket_adi,
            )
            
            inclusion_kwargs = {
                "sinif_seviyesi_id": enrollment.sinif_seviyesi_id if enrollment.sinif_seviyesi_id else None,
                "kurum_id": draft.kurum_id,
                "sube_id": draft.sube_id,
                "egitim_yili_id": enrollment.egitim_yili_id,
                "alan_id": enrollment.alan_id if enrollment.alan_id else None,
            }
            paket_kod = paket.paket_turu.code

            if paket_kod in ('ozel_ders', 'ozel_dersler', 'premium', 'premium_paketler'):
                try:
                    with transaction.atomic():
                        from apps.ozel_ders.services.sync_service import ensure_program_from_enrollment
                        ensure_program_from_enrollment(
                            ogrenci=ogrenci,
                            egitim_yili_id=enrollment.egitim_yili_id,
                            paket_turu=paket_kod,
                            paket_id=paket.paket_id,
                            ogrenci_egitim_paketi_id=ep.id,
                            baslangic=getattr(enrollment, 'giris_tarihi', None),
                            kurum_id=draft.kurum_id,
                            sube_id=draft.sube_id,
                        )
                except Exception:
                    logger.exception(
                        'Özel ders program senkronu başarısız (ogrenci=%s paket=%s)',
                        getattr(ogrenci, 'id', None), paket.paket_id,
                    )

            # Seçilen paket GrupDersi ise, dahil ek hizmet/deneme/yayın paketlerini otomatik ekle
            if paket_kod in ('grup_dersleri', 'grup_dersi'):
                try:
                    grup_dersi = GrupDersi.objects.prefetch_related(
                        'dahil_ek_hizmetler', 'dahil_denemeler', 'dahil_yayin_paketleri'
                    ).get(id=paket.paket_id)
                    attach_grup_dersi_ek_hizmetler(
                        ogrenci, grup_dersi, enrollment.egitim_yili, enrollment.giris_tarihi, **inclusion_kwargs,
                    )
                    attach_grup_dersi_denemeler(
                        ogrenci, grup_dersi, enrollment.egitim_yili, enrollment.giris_tarihi, **inclusion_kwargs,
                    )
                    attach_grup_dersi_yayin_paketleri(
                        ogrenci, grup_dersi, enrollment.egitim_yili, enrollment.giris_tarihi, **inclusion_kwargs,
                    )
                except GrupDersi.DoesNotExist:
                    pass

            # Seçilen paket Premium ise, dahil ek hizmet/deneme/yayın paketlerini otomatik ekle
            elif paket_kod in ('premium_paketler', 'premium'):
                try:
                    premium = PremiumPaket.objects.prefetch_related(
                        'dahil_ek_hizmetler', 'dahil_denemeler', 'dahil_yayin_paketleri'
                    ).get(id=paket.paket_id)
                    attach_premium_paket_inclusions(
                        ogrenci, premium, enrollment.egitim_yili, enrollment.giris_tarihi, **inclusion_kwargs,
                    )
                except PremiumPaket.DoesNotExist:
                    pass

        # Deneme paketlerinin dahil ek hizmetlerini otomatik ekle
        for deneme_secim in draft.deneme_paketleri.all() if hasattr(draft, 'deneme_paketleri') else []:
            try:
                deneme_obj = Deneme.objects.prefetch_related('dahil_ek_hizmetler').get(id=deneme_secim.deneme_id)
                for ek_hizmet in deneme_obj.dahil_ek_hizmetler.filter(aktif_mi=True):
                    OgrenciEkHizmet.objects.get_or_create(
                        ogrenci=ogrenci,
                        ek_hizmet=ek_hizmet,
                        aktif_mi=True,
                        egitim_yili=enrollment.egitim_yili,
                        defaults={
                            'fiyat': 0,
                            'dahil_mi': True,
                            'kaynak_paket_turu': 'deneme',
                            'kaynak_paket_id': deneme_obj.id,
                            'baslangic_tarihi': enrollment.giris_tarihi,
                        }
                    )
            except Deneme.DoesNotExist:
                pass

        # Ayrıca seçilen ekstra ek hizmetleri kaydet (dahil olmayanlar, ayrı satın alınanlar)
        for ek_hizmet_secim in draft.ek_hizmetler.all() if hasattr(draft, 'ek_hizmetler') else []:
            try:
                ek_hizmet = EkHizmet.objects.get(id=ek_hizmet_secim.ek_hizmet_id)
                OgrenciEkHizmet.objects.get_or_create(
                    ogrenci=ogrenci,
                    ek_hizmet=ek_hizmet,
                    aktif_mi=True,
                    egitim_yili=enrollment.egitim_yili,
                    defaults={
                        'fiyat': ek_hizmet.fiyat,
                        'dahil_mi': False,
                        'kaynak_paket_turu': 'bireysel',
                        'kaynak_paket_id': None,
                        'baslangic_tarihi': enrollment.giris_tarihi,
                    }
                )
            except EkHizmet.DoesNotExist:
                pass

        draft.status = "submitted"
        draft.submitted_at = timezone.now()
        draft.current_step = 5
        draft.save(update_fields=["status", "submitted_at", "current_step", "last_saved_at"])

    return kayit, None
