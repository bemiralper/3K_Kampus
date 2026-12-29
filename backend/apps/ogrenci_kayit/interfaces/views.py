from django.db import transaction
from django.shortcuts import get_object_or_404
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from rest_framework import status, viewsets
from rest_framework.decorators import action
from apps.ogrenci_kayit.permissions import OgrenciKayitModulePermission
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from apps.ogrenci_kayit.permissions import OgrenciKayitAPIView as APIView

from apps.egitim_tanimlari.models import Alan, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kimlik.application.kisi_service import KisiService
from apps.kimlik.application.resolver import KimlikResolver
from apps.kimlik.application.enforcement import assert_identity_for_new_record
from apps.kimlik.exceptions import KimlikConflictError
from apps.kimlik.domain.models import Kisi
from apps.ogrenci.domain.models import Ogrenci, OgrenciAdres, OgrenciEgitimPaketi, OgrenciKayit, OgrenciVeli
from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.okul.application.enrollment import resolve_school_for_enrollment

import logging
import re
from datetime import date, datetime

from django.core.exceptions import ValidationError
from django.core.validators import validate_email

logger = logging.getLogger(__name__)


def normalize_phone(value: str) -> str:
    """Telefon numarasını normalize eder: +90 / 0090 / (532)... -> 05321234567"""
    if not value:
        return ""
    from apps.ogrenci.application.veli_telefon import normalize_tr_phone_digits

    digits = normalize_tr_phone_digits(str(value))
    if not digits:
        return ""
    return f"0{digits}" if len(digits) == 10 else re.sub(r'\D', '', str(value))


def _calc_age(dogum_tarihi_raw) -> int | None:
    if not dogum_tarihi_raw:
        return None
    try:
        dob = (
            dogum_tarihi_raw
            if isinstance(dogum_tarihi_raw, date)
            else datetime.strptime(str(dogum_tarihi_raw).strip()[:10], "%Y-%m-%d").date()
        )
    except (ValueError, TypeError):
        return None
    today = date.today()
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _parse_guardian_sms_bildirimleri(guardian_data: dict) -> tuple[list[str], bool]:
    """Veli bildirim tercihlerini normalize eder (duyuru/devamsizlik/odeme + legacy is_sms_enabled)."""
    valid_codes = {"duyuru", "devamsizlik", "odeme"}
    if "sms_bildirimleri" in guardian_data and isinstance(guardian_data.get("sms_bildirimleri"), list):
        cleaned = [
            str(c).strip()
            for c in guardian_data["sms_bildirimleri"]
            if str(c).strip() in valid_codes
        ]
        # Tekrarları temizle
        return list(dict.fromkeys(cleaned)), True
    if "is_sms_enabled" in guardian_data:
        if guardian_data.get("is_sms_enabled") is False:
            return [], True
        return ["duyuru", "devamsizlik", "odeme"], True
    return ["duyuru", "devamsizlik", "odeme"], False

from ..domain.sinif_seviyesi_rules import sinif_seviyesi_requires_alan
from ..application.package_selection import (
    legacy_package_payload_to_selection,
    validate_student_selection,
)
from ..application.services import (
    generate_student_number,
    get_active_context,
    get_mandatory_context,
    attach_grup_dersi_ek_hizmetler,
    attach_grup_dersi_denemeler,
    attach_grup_dersi_yayin_paketleri,
    attach_premium_paket_inclusions,
    list_ek_hizmetler,
    list_deneme_paketleri,
    list_packages,
    list_yayin_paketleri,
    resolve_wizard_egitim_yili_id,
    submit_draft,
)
from ..domain.models import (
    DraftAddress,
    DraftEnrollment,
    DraftGuardian,
    DraftPackageSelection,
    DraftStudent,
    LocationCity,
    LocationDistrict,
    LookupCategory,
    LookupOption,
    WizardDraft,
    WizardRule,
)
from .serializers import (
    DraftAddressSerializer,
    DraftEnrollmentSerializer,
    DraftGuardianSerializer,
    DraftPackageSerializer,
    DraftStudentSerializer,
    WizardDraftSerializer,
)


class TcCheckView(APIView):
    """TC Kimlik No ile öğrenci sorgulama — Kayıt Yenileme desteği"""
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        tc = request.query_params.get("tc", "").strip()
        if not tc or len(tc) != 11 or not tc.isdigit():
            return Response({"detail": "Geçerli bir TC Kimlik No giriniz (11 hane)"}, status=status.HTTP_400_BAD_REQUEST)

        kurum_id, sube_id = get_active_context(request)[:2]
        if not kurum_id or not sube_id:
            return Response({"detail": "Kurum ve şube bilgisi bulunamadı"}, status=status.HTTP_403_FORBIDDEN)

        ogrenci = Ogrenci.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, tc_kimlik_no=tc
        ).first()
        if not ogrenci:
            return Response({"found": False})

        kayit_related = (
            'sinif', 'sinif__sinif_seviyesi', 'sinif__alan',
            'sinif_seviyesi', 'alan', 'egitim_yili', 'school',
        )

        # Son kayıt bilgisi (aktif eğitim yılı öncelikli)
        from shared.context import get_secili_egitim_yili_id

        yil_id = get_secili_egitim_yili_id(request)
        son_kayit = None
        if yil_id:
            son_kayit = (
                OgrenciKayit.objects.filter(ogrenci=ogrenci, egitim_yili_id=yil_id)
                .select_related(*kayit_related)
                .order_by('-aktif_mi', '-id')
                .first()
            )
        if son_kayit is None:
            son_kayit = (
                OgrenciKayit.objects.filter(ogrenci=ogrenci)
                .select_related(*kayit_related)
                .order_by('-egitim_yili__baslangic_yil', '-id')
                .first()
            )

        # Tüm kayıtlar (geçmiş yıllar)
        kayitlar = OgrenciKayit.objects.filter(
            ogrenci=ogrenci
        ).select_related(*kayit_related).order_by('-egitim_yili__baslangic_yil')

        def _seviye(k):
            if k.sinif_id and k.sinif and k.sinif.sinif_seviyesi_id:
                return k.sinif.sinif_seviyesi
            return k.sinif_seviyesi

        def _alan_adi(k):
            if k.alan_id and k.alan:
                return k.alan.ad
            if k.sinif_id and k.sinif and k.sinif.alan_id and k.sinif.alan:
                return k.sinif.alan.ad
            return ""

        kayit_gecmisi = []
        for k in kayitlar:
            seviye = _seviye(k)
            kayit_gecmisi.append({
                "egitim_yili": f"{k.egitim_yili.baslangic_yil}-{k.egitim_yili.bitis_yil}",
                "sinif_seviyesi": seviye.ad if seviye else "",
                "sinif_seviyesi_kod": seviye.kod if seviye else "",
                "alan": _alan_adi(k),
                "aktif_mi": k.aktif_mi,
                "giris_turu": k.giris_turu,
            })

        # Son sözleşme durumu (teknik günü birlik deneme izleri hariç)
        from apps.odeme_takip.domain.contract_scope import egitim_sozlesmeleri
        from apps.odeme_takip.domain.models import Sozlesme

        son_sozlesme = (
            egitim_sozlesmeleri(Sozlesme.objects.filter(ogrenci=ogrenci))
            .order_by('-created_at')
            .first()
        )
        sozlesme_info = None
        if son_sozlesme:
            sozlesme_info = {
                "sozlesme_no": son_sozlesme.sozlesme_no,
                "durum": son_sozlesme.durum,
                "paket_adi": son_sozlesme.paket_adi,
            }

        # Veli bilgileri
        veliler = []
        for v in ogrenci.veliler.all():
            veliler.append({
                "id": v.id,
                "veli_turu": v.veli_turu,
                "veli_turu_display": v.get_veli_turu_display(),
                "tc_kimlik_no": v.tc_kimlik_no,
                "ad": v.ad,
                "soyad": v.soyad,
                "telefon": v.telefon,
                "telefonlar": v.telefonlar or [],
                "email": v.email,
                "meslek": v.meslek,
                "sms_bildirimleri": v.sms_bildirimleri if v.sms_tercih_kayitli else None,
                "sms_tercih_kayitli": bool(v.sms_tercih_kayitli),
                "ogrenci_kendi_velisi": v.ogrenci_kendi_velisi,
                "varsayilan": v.varsayilan,
            })

        # Adres bilgileri (varsayılan yoksa son kaydedilen adres)
        adres = (
            ogrenci.adresler.filter(varsayilan=True).first()
            or ogrenci.adresler.order_by('-id').first()
        )
        adres_info = None
        if adres:
            adres_info = {
                "adres_turu": adres.adres_turu,
                "acik_adres": adres.adres,
                "il": adres.il,
                "ilce": adres.ilce,
                "posta_kodu": adres.posta_kodu,
            }

        # Sınıf seviyesi artırımı
        sonraki_seviye = None
        son_seviye = _seviye(son_kayit) if son_kayit else None
        if son_seviye:
            current_kod = son_seviye.kod
            # Artırım haritası
            SINIF_ARTIRIM = {
                "9": "10", "10": "11", "11": "12", "12": "Mezun",
                "7": "8", "8": "9", "6": "7", "5": "6",
            }
            next_kod = SINIF_ARTIRIM.get(current_kod)
            if next_kod:
                next_qs = SinifSeviyesi.objects.filter(
                    kurum_id=kurum_id, kod=next_kod, aktif_mi=True
                )
                if sube_id:
                    next_qs = next_qs.filter(sube_id=sube_id)
                next_seviye = next_qs.first()
                if next_seviye:
                    sonraki_seviye = {
                        "id": next_seviye.id,
                        "ad": next_seviye.ad,
                        "kod": next_seviye.kod,
                        "has_alan": sinif_seviyesi_requires_alan(next_seviye),
                    }

        # Liste ile aynı yıl: üst çubuktaki eğitim yılı. Eski «ilk aktif yıl»
        # kaydı başka yılda olan öğrenciyi de kilitliyordu.
        aktif_yilda_kayitli = False
        if yil_id:
            aktif_yilda_kayitli = OgrenciKayit.objects.filter(
                ogrenci=ogrenci, egitim_yili_id=yil_id,
            ).exists()

        deneme_seviye = None
        if son_seviye is None and (ogrenci.kayit_turu or "") == GUNU_BIRLIK_CODE:
            from apps.coaching.olcme_degerlendirme.models import ExamParticipant

            last_part = (
                ExamParticipant.objects.filter(student=ogrenci, sinif_seviyesi__isnull=False)
                .select_related("sinif_seviyesi")
                .order_by("-exam__exam_date", "-id")
                .first()
            )
            if last_part and last_part.sinif_seviyesi_id:
                deneme_seviye = last_part.sinif_seviyesi

        resolver = KimlikResolver(kurum_id=kurum_id, sube_id=sube_id)
        kimlik = resolver.resolve(tc=tc, context=KimlikResolver.CONTEXT_OGRENCI)

        son_kayit_payload = None
        if son_kayit:
            son_alan_id = son_kayit.alan_id or (
                son_kayit.sinif.alan_id if son_kayit.sinif_id and son_kayit.sinif else None
            )
            son_kayit_payload = {
                "egitim_yili": f"{son_kayit.egitim_yili.baslangic_yil}-{son_kayit.egitim_yili.bitis_yil}",
                "egitim_yili_id": son_kayit.egitim_yili_id,
                "sinif_seviyesi": son_seviye.ad if son_seviye else "",
                "sinif_seviyesi_id": son_seviye.id if son_seviye else None,
                "sinif_seviyesi_kod": son_seviye.kod if son_seviye else "",
                "has_alan": sinif_seviyesi_requires_alan(son_seviye) if son_seviye else False,
                "alan_id": son_alan_id,
                "okul_no": son_kayit.okul_no or "",
                "school_id": son_kayit.school_id,
                "school_ad": son_kayit.school.ad if son_kayit.school_id and getattr(son_kayit, "school", None) else "",
                "aktif_mi": son_kayit.aktif_mi,
            }
        elif deneme_seviye:
            son_kayit_payload = {
                "egitim_yili": "",
                "egitim_yili_id": None,
                "sinif_seviyesi": deneme_seviye.ad,
                "sinif_seviyesi_id": deneme_seviye.id,
                "sinif_seviyesi_kod": deneme_seviye.kod,
                "has_alan": sinif_seviyesi_requires_alan(deneme_seviye),
                "alan_id": None,
                "okul_no": "",
                "school_id": None,
                "aktif_mi": bool(ogrenci.aktif_mi),
            }

        result = {
            "found": True,
            "ogrenci": {
                "id": ogrenci.id,
                "kisi_id": ogrenci.kisi_id,
                "tc_kimlik_no": ogrenci.tc_kimlik_no,
                "ad": ogrenci.ad,
                "soyad": ogrenci.soyad,
                "dogum_tarihi": str(ogrenci.dogum_tarihi) if ogrenci.dogum_tarihi else "",
                "cinsiyet": ogrenci.cinsiyet,
                "telefon": ogrenci.telefon,
                "whatsapp_uygun": bool(getattr(ogrenci, "whatsapp_uygun", True)),
                "email": ogrenci.email,
                "kayit_turu": ogrenci.kayit_turu,
                "aktif_mi": ogrenci.aktif_mi,
            },
            "son_kayit": son_kayit_payload,
            "kayit_gecmisi": kayit_gecmisi,
            "son_sozlesme": sozlesme_info,
            "veliler": veliler,
            "adres": adres_info,
            "sonraki_seviye": sonraki_seviye,
            "aktif_yilda_kayitli": aktif_yilda_kayitli,
            "kimlik_roller": kimlik.get("roller", []) if kimlik.get("found") else [],
            "kimlik_uyarilari": kimlik.get("uyarilar", []) if kimlik.get("found") else [],
        }

        return Response(result)


class VeliTcCheckView(APIView):
    """Veli TC Kimlik No ile sorgulama — Mevcut veli bilgisi getirme"""
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        tc = request.query_params.get("tc", "").strip()
        if not tc or len(tc) != 11 or not tc.isdigit():
            return Response({"detail": "Geçerli bir TC Kimlik No giriniz (11 hane)"}, status=status.HTTP_400_BAD_REQUEST)

        kurum_id, sube_id = get_active_context(request)[:2]
        if not kurum_id or not sube_id:
            return Response({"detail": "Kurum ve şube bilgisi bulunamadı"}, status=status.HTTP_403_FORBIDDEN)

        # Aynı TC ile kayıtlı velileri bul (kurum ve şube bazlı — şube izolasyonu)
        veli_kayitlari = OgrenciVeli.objects.filter(
            tc_kimlik_no=tc,
            ogrenci__kurum_id=kurum_id,
            ogrenci__sube_id=sube_id,
        ).select_related('ogrenci').order_by('-created_at')

        if not veli_kayitlari.exists():
            return Response({"found": False})

        # İlk veli kaydını referans al (en güncel)
        ilk_veli = veli_kayitlari.first()

        # Bu TC ile bağlantılı öğrenciler
        bagli_ogrenciler = []
        seen_ogrenci_ids = set()
        for vk in veli_kayitlari:
            if vk.ogrenci_id not in seen_ogrenci_ids:
                seen_ogrenci_ids.add(vk.ogrenci_id)
                bagli_ogrenciler.append({
                    "id": vk.ogrenci_id,
                    "ad": vk.ogrenci.ad,
                    "soyad": vk.ogrenci.soyad,
                    "tc_kimlik_no": vk.ogrenci.tc_kimlik_no,
                    "yakinlik": vk.get_veli_turu_display(),
                })

        result = {
            "found": True,
            "veli": {
                "kisi_id": ilk_veli.kisi_id,
                "tc_kimlik_no": ilk_veli.tc_kimlik_no,
                "ad": ilk_veli.ad,
                "soyad": ilk_veli.soyad,
                "telefon": ilk_veli.telefon,
                "email": ilk_veli.email,
                "meslek": ilk_veli.meslek,
                "veli_turu": ilk_veli.veli_turu,
                "veli_turu_display": ilk_veli.get_veli_turu_display(),
            },
            "bagli_ogrenciler": bagli_ogrenciler,
        }

        resolver = KimlikResolver(kurum_id=kurum_id, sube_id=sube_id)
        kimlik = resolver.resolve(tc=tc, context=KimlikResolver.CONTEXT_VELI)
        result["kimlik_roller"] = kimlik.get("roller", []) if kimlik.get("found") else []
        result["kimlik_uyarilari"] = kimlik.get("uyarilar", []) if kimlik.get("found") else []

        return Response(result)


class WizardMetadataView(APIView):
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        from apps.kurum.services.kayit_tanimlari_service import ensure_all_system_lookups
        from apps.ogrenci_kayit.services.location_service import ensure_locations

        # Boş lookup / il tablolarını sabit varsayılanlarla doldur
        ensure_all_system_lookups()
        ensure_locations()

        kapsam = (request.query_params.get("kapsam") or "").strip()
        lookups = {}
        categories = LookupCategory.objects.filter(is_active=True).prefetch_related("options")
        for category in categories:
            options = category.options.filter(is_active=True).order_by("order")
            if category.code == "registration_type":
                if kapsam == GUNU_BIRLIK_CODE:
                    options = options.filter(code=GUNU_BIRLIK_CODE)
                else:
                    options = options.exclude(code=GUNU_BIRLIK_CODE)
            lookups[category.code] = [
                {
                    "id": option.id,
                    "code": option.code,
                    "label": option.label,
                    "metadata": option.metadata,
                }
                for option in options
            ]

        cities = [
            {
                "id": city.id,
                "name": city.name,
                "code": city.code,
                "is_default": city.is_default,
            }
            for city in LocationCity.objects.filter(is_active=True)
        ]

        rules = [
            {
                "code": rule.code,
                "trigger_field": rule.trigger_field,
                "operator": rule.operator,
                "trigger_value": rule.trigger_value,
                "target_field": rule.target_field,
                "action": rule.action,
                "payload": rule.payload,
            }
            for rule in WizardRule.objects.filter(is_active=True)
        ]

        from shared.context import get_secili_kurum_id, get_secili_sube_id

        sube_id = get_secili_sube_id(request)
        kurum_id = get_secili_kurum_id(request)
        if kurum_id and getattr(request.user, 'is_authenticated', False) and not getattr(request.user, 'is_superuser', False):
            from shared.kurum_access import user_can_access_kurum
            if not user_can_access_kurum(request.user, kurum_id):
                return Response({"detail": "Bu kuruma erişim yetkiniz yok."}, status=status.HTTP_403_FORBIDDEN)
        seviye_qs = SinifSeviyesi.objects.filter(aktif_mi=True)
        alan_qs = Alan.objects.filter(aktif_mi=True)
        if kurum_id:
            seviye_qs = seviye_qs.filter(kurum_id=kurum_id)
            alan_qs = alan_qs.filter(kurum_id=kurum_id)
        if sube_id:
            seviye_qs = seviye_qs.filter(sube_id=sube_id)
            alan_qs = alan_qs.filter(sube_id=sube_id)

        sinif_seviyeleri = [
            {
                "id": seviye.id,
                "ad": seviye.ad,
                "kod": seviye.kod,
                "has_alan": sinif_seviyesi_requires_alan(seviye),
                "ogrenci_no_prefix": getattr(seviye, "ogrenci_no_prefix", "") or "",
            }
            for seviye in seviye_qs.order_by("sira")
        ]

        alanlar = [
            {"id": alan.id, "ad": alan.ad, "kod": alan.kod}
            for alan in alan_qs.order_by("ad")
        ]

        from apps.sinif.domain.models import Sinif
        sinif_qs = Sinif.objects.filter(aktif_mi=True).select_related("sinif_seviyesi", "alan", "egitim_yili")
        if kurum_id:
            sinif_qs = sinif_qs.filter(kurum_id=kurum_id)
        if sube_id:
            sinif_qs = sinif_qs.filter(sube_id=sube_id)
        siniflar = [
            {
                "id": s.id,
                "ad": s.ad,
                "sinif_seviyesi_id": s.sinif_seviyesi_id,
                "alan_id": s.alan_id,
                "egitim_yili_id": s.egitim_yili_id,
            }
            for s in sinif_qs.order_by("ad")
        ]

        from shared.sube_access import get_allowed_subeler_for_user

        if kurum_id and getattr(request.user, 'is_authenticated', False):
            sube_qs = get_allowed_subeler_for_user(request.user, kurum_id=kurum_id)
        elif kurum_id:
            sube_qs = Sube.objects.filter(kurum_id=kurum_id, aktif_mi=True).order_by('ad')
        else:
            sube_qs = Sube.objects.none()

        subeler = [
            {"id": sube.id, "ad": sube.ad, "kod": sube.kod}
            for sube in sube_qs
        ]

        egitim_yillari = [
            {"id": yil.id, "yil": f"{yil.baslangic_yil}-{yil.bitis_yil}", "aktif_mi": yil.aktif_mi}
            for yil in EgitimYili.objects.filter(aktif_mi=True).order_by("-baslangic_yil")
        ]

        payload = {
            "lookups": lookups,
            "cities": cities,
            "rules": rules,
            "sinif_seviyeleri": sinif_seviyeleri,
            "alanlar": alanlar,
            "siniflar": siniflar,
            "subeler": subeler,
            "egitim_yillari": egitim_yillari,
        }
        if kapsam == GUNU_BIRLIK_CODE and kurum_id and sube_id:
            from apps.ogrenci_kayit.application.gunu_birlik import exam_options
            from shared.context import get_secili_egitim_yili_id

            seviye_raw = request.query_params.get("sinif_seviyesi")
            try:
                seviye_id = int(seviye_raw) if seviye_raw else None
            except (TypeError, ValueError):
                seviye_id = None
            payload["sinavlar"] = exam_options(
                kurum_id, sube_id, get_secili_egitim_yili_id(request), seviye_id,
            )
        return Response(payload)


class WizardDistrictView(APIView):
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        city_id = request.query_params.get("city_id")
        if not city_id:
            return Response({"detail": "city_id zorunludur"}, status=status.HTTP_400_BAD_REQUEST)

        districts = [
            {"id": district.id, "ad": district.name}
            for district in LocationDistrict.objects.filter(city_id=city_id, is_active=True)
        ]
        return Response(districts)


def _whatsapp_uygun_flag(student_data, default=True) -> bool:
    """Kayıt formunda kutu yoksa akıllı telefon kabul edilir."""
    if not isinstance(student_data, dict) or 'whatsapp_uygun' not in student_data:
        return default
    raw = student_data.get('whatsapp_uygun')
    if isinstance(raw, str):
        return raw.strip().lower() not in {'0', 'false', 'hayir', 'no', 'off', ''}
    return bool(raw)


class DirectRegistrationView(APIView):
    """Doğrudan öğrenci kaydı (CSRF korumalı)"""
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def post(self, request):
        from apps.ogrenci.application.veli_telefon import normalize_tr_phone_digits

        data = request.data
        kurum_id, sube_id, _, ctx_err = get_mandatory_context(request)
        if ctx_err:
            return Response({"detail": ctx_err['detail']}, status=ctx_err['status'])

        student_data = data.get("student", {})
        enrollment_data = data.get("enrollment", {})
        address_data = data.get("address", {})
        guardians_data = data.get("guardians", [])
        package_data = data.get("package", {})
        veli_secimi = data.get("veliSecimi")  # 'self' | 'add' | null

        # Zorunlu alan kontrolleri
        required_student_fields = ["tc_kimlik_no", "ad", "soyad", "dogum_tarihi"]
        for field in required_student_fields:
            if not student_data.get(field):
                return Response({"detail": f"{field} zorunludur"}, status=status.HTTP_400_BAD_REQUEST)

        student_tc = str(student_data.get("tc_kimlik_no") or "").strip()
        if len(student_tc) != 11 or not student_tc.isdigit():
            return Response(
                {"detail": "Öğrenci T.C. Kimlik No 11 haneli rakam olmalıdır."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        student_email = str(student_data.get("email") or "").strip()
        if student_email:
            try:
                validate_email(student_email)
            except ValidationError:
                return Response(
                    {"detail": "Geçerli bir öğrenci e-posta adresi giriniz."},
                    status=status.HTTP_400_BAD_REQUEST,
                )

        student_tel_raw = str(student_data.get("telefon") or "").strip()
        if student_tel_raw and len(normalize_tr_phone_digits(student_tel_raw)) != 10:
            return Response(
                {"detail": "Öğrenci telefon numarası 10 haneli olmalıdır."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        age = _calc_age(student_data.get("dogum_tarihi"))
        if age is None or age < 0:
            return Response(
                {"detail": "Geçerli bir doğum tarihi giriniz."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if veli_secimi == 'self' and age < 18:
            return Response(
                {"detail": "18 yaşından küçük öğrenci kendi velisi olarak kaydedilemez."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        required_enrollment_fields = ["egitim_yili", "sinif_seviyesi"]
        for field in required_enrollment_fields:
            if not enrollment_data.get(field):
                return Response({"detail": f"{field} zorunludur"}, status=status.HTTP_400_BAD_REQUEST)

        sinif_seviyesi = SinifSeviyesi.objects.filter(
            id=enrollment_data.get("sinif_seviyesi"),
            kurum_id=kurum_id,
            sube_id=sube_id,
            aktif_mi=True,
        ).first()
        if not sinif_seviyesi:
            return Response(
                {"detail": "Geçerli bir sınıf seviyesi seçiniz."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if sinif_seviyesi_requires_alan(sinif_seviyesi) and not enrollment_data.get("alan"):
            return Response({"detail": "alan zorunludur"}, status=status.HTTP_400_BAD_REQUEST)

        # Veli alan doğrulamaları
        if veli_secimi == 'add' and isinstance(guardians_data, list):
            for g in guardians_data:
                if not isinstance(g, dict):
                    continue
                g_tc = str(g.get("tc_kimlik_no") or "").strip()
                if g_tc and (len(g_tc) != 11 or not g_tc.isdigit()):
                    return Response(
                        {"detail": "Veli T.C. Kimlik No 11 haneli rakam olmalıdır."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                g_email = str(g.get("email") or "").strip()
                if g_email:
                    try:
                        validate_email(g_email)
                    except ValidationError:
                        return Response(
                            {"detail": "Geçerli bir veli e-posta adresi giriniz."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                g_tel = str(g.get("telefon") or "").strip()
                if g_tel and len(normalize_tr_phone_digits(g_tel)) != 10:
                    return Response(
                        {"detail": "Veli telefon numarası 10 haneli olmalıdır."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )

        # Günü birlik kayıtta paket yok. Deneme, listeden ayrıca seçilir.
        walk = data.get("gunu_birlik") if isinstance(data.get("gunu_birlik"), dict) else {}
        is_walk_in = bool(walk.get("kayit")) or bool(walk.get("exam_id"))
        selection = legacy_package_payload_to_selection(package_data)
        validation_errors = validate_student_selection(selection, strict=not is_walk_in)
        if validation_errors:
            return Response(
                {"detail": validation_errors[0]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        walk_exam = None
        walk_session_id = None
        deneme_ucreti = None
        if is_walk_in and walk.get("exam_id"):
            from apps.coaching.olcme_degerlendirme.models import Exam

            try:
                walk_session_id = int(walk["exam_session_id"]) if walk.get("exam_session_id") else None
            except (TypeError, ValueError):
                return Response({"detail": "Oturum bulunamadı"}, status=status.HTTP_400_BAD_REQUEST)
            walk_exam = Exam.objects.filter(
                id=walk.get("exam_id"),
                kurum_id=kurum_id,
                sube_id=sube_id,
                is_active=True,
            ).first()
            if walk_exam is None:
                return Response({"detail": "Sınav bulunamadı"}, status=status.HTTP_400_BAD_REQUEST)
            from ..application.sinav_uygunluk import exam_registration_error

            registration_error = exam_registration_error(walk_exam, sinif_seviyesi)
            if registration_error:
                return Response({"detail": registration_error}, status=status.HTTP_400_BAD_REQUEST)
            from ..application.deneme_ucret import parse_deneme_ucreti

            try:
                deneme_ucreti = parse_deneme_ucreti(walk.get("deneme_ucreti"))
            except ValueError as exc:
                return Response({"detail": str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        try:
            with transaction.atomic():
                skip_profile_writes = False
                # Lookup değerlerini çöz
                kayit_turu_code = None
                if student_data.get("kayit_turu"):
                    kayit_turu_opt = LookupOption.objects.filter(id=student_data["kayit_turu"]).first()
                    kayit_turu_code = kayit_turu_opt.code if kayit_turu_opt else "asil"
                
                cinsiyet_code = None
                if student_data.get("cinsiyet"):
                    cinsiyet_opt = LookupOption.objects.filter(id=student_data["cinsiyet"]).first()
                    cinsiyet_code = cinsiyet_opt.code if cinsiyet_opt else None

                giris_turu_code = "yeni_kayit"
                if enrollment_data.get("giris_turu"):
                    giris_turu_opt = LookupOption.objects.filter(id=enrollment_data["giris_turu"]).first()
                    giris_turu_code = giris_turu_opt.code if giris_turu_opt else "yeni_kayit"

                # Öğrenci var mı kontrol et
                was_walk_in = False
                ogrenci = Ogrenci.objects.select_for_update().filter(
                    kurum_id=kurum_id,
                    tc_kimlik_no=student_data["tc_kimlik_no"],
                ).first()

                if not ogrenci:
                    assert_identity_for_new_record(
                        kurum_id,
                        tc_kimlik_no=student_data["tc_kimlik_no"],
                        telefon=normalize_phone(student_data.get("telefon") or ""),
                        context='ogrenci',
                    )
                    ogrenci = Ogrenci.objects.create(
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                        tc_kimlik_no=student_data["tc_kimlik_no"],
                        ad=student_data["ad"],
                        soyad=student_data["soyad"],
                        dogum_tarihi=student_data["dogum_tarihi"],
                        cinsiyet=cinsiyet_code,
                        telefon=normalize_phone(student_data.get("telefon") or ""),
                        whatsapp_uygun=_whatsapp_uygun_flag(student_data),
                        email=student_data.get("email") or "",
                        kayit_turu=GUNU_BIRLIK_CODE if is_walk_in else (kayit_turu_code or "asil"),
                        aktif_mi=True,
                    )
                    KisiService.link_ogrenci(ogrenci)
                else:
                    updates = []
                    already_walk_in = (ogrenci.kayit_turu or '') == GUNU_BIRLIK_CODE
                    # Pasif kayıt tek deneme formundan gelince liste dışarıda kalıyordu:
                    # tür güncellenmeden 201 dönülüyor, liste ise yalnız aktif tek denemeyi gösteriyor.
                    reopen_walk_in = is_walk_in and not ogrenci.aktif_mi
                    # Aktif asil / deneme_kulubu öğrenci başka şubedeki tek denemeye eklendiğinde
                    # şube bilgisi ve Kisi profili ezilmemelidir (cross-branch hijack koruması).
                    preserve_existing_profile = is_walk_in and ogrenci.aktif_mi and not already_walk_in
                    if not preserve_existing_profile and ogrenci.sube_id != sube_id:
                        ogrenci.sube_id = sube_id
                        updates.append('sube_id')
                    if already_walk_in or reopen_walk_in:
                        was_walk_in = already_walk_in and not is_walk_in
                        if is_walk_in:
                            ogrenci.kayit_turu = GUNU_BIRLIK_CODE
                        else:
                            ogrenci.kayit_turu = kayit_turu_code or 'asil'
                        ogrenci.aktif_mi = True
                        ogrenci.ad = student_data['ad']
                        ogrenci.soyad = student_data['soyad']
                        ogrenci.dogum_tarihi = student_data['dogum_tarihi']
                        ogrenci.cinsiyet = cinsiyet_code
                        ogrenci.telefon = normalize_phone(student_data.get('telefon') or '')
                        ogrenci.email = student_data.get('email') or ''
                        updates.extend([
                            'kayit_turu', 'aktif_mi', 'ad', 'soyad', 'dogum_tarihi',
                            'cinsiyet', 'telefon', 'email',
                        ])
                    elif not ogrenci.aktif_mi and not is_walk_in:
                        ogrenci.aktif_mi = True
                        updates.append('aktif_mi')
                    if not preserve_existing_profile and 'whatsapp_uygun' in student_data:
                        ogrenci.whatsapp_uygun = _whatsapp_uygun_flag(student_data)
                        updates.append('whatsapp_uygun')
                    if updates:
                        ogrenci.save(update_fields=updates)
                    if not preserve_existing_profile:
                        if ogrenci.kisi_id:
                            KisiService.sync_from_profile(ogrenci.kisi, {
                                'ad': student_data['ad'],
                                'soyad': student_data['soyad'],
                                'dogum_tarihi': student_data.get('dogum_tarihi'),
                                'cinsiyet': cinsiyet_code,
                                'telefon': normalize_phone(student_data.get('telefon') or ""),
                                'email': student_data.get('email') or '',
                            })
                        else:
                            KisiService.link_ogrenci(ogrenci)

                # Sınıf oluştur/bul
                egitim_yili = EgitimYili.objects.get(id=enrollment_data["egitim_yili"])
                sinif_seviyesi = SinifSeviyesi.objects.get(id=enrollment_data["sinif_seviyesi"])
                alan = None
                if enrollment_data.get("alan"):
                    alan = Alan.objects.filter(
                        id=enrollment_data.get("alan"),
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                        aktif_mi=True,
                    ).first()
                    if not alan:
                        raise ValueError("Seçilen alan bulunamadı veya bu şubeye ait değil")
                
                sinif = None
                sinif_id = enrollment_data.get("sinif")
                if sinif_id:
                    from apps.sinif.domain.models import Sinif
                    sinif = Sinif.objects.filter(
                        id=sinif_id,
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                        egitim_yili=egitim_yili,
                        aktif_mi=True,
                    ).first()
                    if not sinif:
                        raise ValueError("Seçilen sınıf bulunamadı veya bu şubeye ait değil")
                    if sinif.sinif_seviyesi_id and sinif.sinif_seviyesi_id != sinif_seviyesi.id:
                        raise ValueError("Seçilen sınıf, sınıf seviyesi ile uyuşmuyor")
                    if alan and sinif.alan_id and sinif.alan_id != alan.id:
                        raise ValueError("Seçilen sınıf, alan ile uyuşmuyor")

                # Mevcut kayıt kontrolü
                existing_kayit = OgrenciKayit.objects.filter(
                    ogrenci=ogrenci,
                    egitim_yili=egitim_yili,
                ).first()

                if existing_kayit and not is_walk_in and not was_walk_in:
                    raise ValueError("Bu öğrenci bu eğitim yılında zaten kayıtlı")

                # Kayıt oluştur — şube her zaman aktif bağlamdan (üst bar seçimi)
                if enrollment_data.get("sube") and int(enrollment_data["sube"]) != int(sube_id):
                    raise ValueError("Kayıt yalnızca seçili şube için yapılabilir. Lütfen üst bardan doğru şubeyi seçin.")

                school_id = enrollment_data.get("school_id")
                okul, school_err = resolve_school_for_enrollment(school_id, kurum_id, sube_id)
                if school_err:
                    raise ValueError(school_err)

                if existing_kayit:
                    kayit = existing_kayit
                    if was_walk_in or (ogrenci.kayit_turu or '') == GUNU_BIRLIK_CODE:
                        kayit.sinif = sinif
                        kayit.sinif_seviyesi = sinif_seviyesi
                        kayit.alan = alan
                        kayit.school = okul
                        kayit.okul_no = enrollment_data.get("ogrenci_no") or kayit.okul_no
                        kayit.giris_turu = giris_turu_code
                        kayit.giris_tarihi = enrollment_data.get("giris_tarihi") or kayit.giris_tarihi
                        kayit.referans = enrollment_data.get("referans") or kayit.referans
                        kayit.aktif_mi = True
                        kayit.save()
                    else:
                        skip_profile_writes = True
                else:
                    kayit = OgrenciKayit.objects.create(
                        ogrenci=ogrenci,
                        sinif=sinif,
                        sinif_seviyesi=sinif_seviyesi,
                        alan=alan,
                        egitim_yili=egitim_yili,
                        kurum_id=kurum_id,
                        sube_id=sube_id,
                        okul_no=enrollment_data.get("ogrenci_no") or "",
                        giris_turu=giris_turu_code,
                        giris_tarihi=enrollment_data.get("giris_tarihi"),
                        school=okul,
                        geldigi_okul="",
                        referans=enrollment_data.get("referans") or "",
                        kaydi_alan=request.user if request.user.is_authenticated else None,
                    )

                if was_walk_in:
                    from ..application.deneme_ucret import ensure_deneme_izi
                    ensure_deneme_izi(ogrenci=ogrenci, kayit=kayit)

                # Adres
                if address_data.get("acik_adres") and not OgrenciAdres.objects.filter(
                    ogrenci=ogrenci, varsayilan=True,
                ).exists():
                    adres_turu_code = "ev"
                    if address_data.get("adres_turu"):
                        adres_turu_opt = LookupOption.objects.filter(id=address_data["adres_turu"]).first()
                        adres_turu_code = adres_turu_opt.code if adres_turu_opt else "ev"
                    
                    il_name = ""
                    if address_data.get("il"):
                        il = LocationCity.objects.filter(id=address_data["il"]).first()
                        il_name = il.name if il else ""
                    
                    ilce_name = address_data.get("ilce_adi") or ""
                    if address_data.get("ilce"):
                        ilce = LocationDistrict.objects.filter(id=address_data["ilce"]).first()
                        ilce_name = ilce.name if ilce else ilce_name

                    OgrenciAdres.objects.create(
                        ogrenci=ogrenci,
                        adres_turu=adres_turu_code,
                        adres=address_data.get("acik_adres") or "",
                        il=il_name,
                        ilce=ilce_name,
                        posta_kodu=address_data.get("posta_kodu") or "",
                        varsayilan=True,
                    )

                # Veliler — kayıtlı velisi olan öğrenciye ikinci veli açma
                if OgrenciVeli.objects.filter(ogrenci=ogrenci).exists():
                    veli_secimi = None
                    guardians_data = []
                if veli_secimi == 'self':
                    veli_self = OgrenciVeli.objects.create(
                        ogrenci=ogrenci,
                        veli_turu='diger',
                        tc_kimlik_no=ogrenci.tc_kimlik_no or "",
                        ad=ogrenci.ad,
                        soyad=ogrenci.soyad,
                        telefon=ogrenci.telefon or "",
                        email=ogrenci.email or "",
                        ogrenci_kendi_velisi=True,
                        varsayilan=True,
                    )
                    if ogrenci.kisi_id:
                        KisiService.link_veli(veli_self, ogrenci.kisi)
                    else:
                        KisiService.link_veli(veli_self)
                else:
                    for idx, guardian_data in enumerate(guardians_data):
                        if guardian_data.get("tc_kimlik_no") and guardian_data.get("ad"):
                            veli_turu_code = "anne"
                            if guardian_data.get("yakinlik_turu"):
                                veli_turu_opt = LookupOption.objects.filter(id=guardian_data["yakinlik_turu"]).first()
                                veli_turu_code = veli_turu_opt.code if veli_turu_opt else "anne"
                            
                            from apps.ogrenci.application.veli_telefon import apply_telefonlar
                            sms_list, sms_kayitli = _parse_guardian_sms_bildirimleri(guardian_data)
                            veli = OgrenciVeli(
                                ogrenci=ogrenci,
                                veli_turu=veli_turu_code,
                                tc_kimlik_no=guardian_data.get("tc_kimlik_no") or "",
                                ad=guardian_data.get("ad") or "",
                                soyad=guardian_data.get("soyad") or "",
                                email=guardian_data.get("email") or "",
                                meslek=guardian_data.get("meslek") or "",
                                sms_bildirimleri=sms_list,
                                sms_tercih_kayitli=sms_kayitli,
                                varsayilan=idx == 0,
                            )
                            apply_telefonlar(
                                veli,
                                telefonlar=guardian_data.get("telefonlar"),
                                telefon=normalize_phone(guardian_data.get("telefon") or ""),
                            )
                            veli.save()
                            kisi_id = guardian_data.get("kisi_id")
                            if kisi_id:
                                kisi = Kisi.objects.filter(id=kisi_id, kurum_id=kurum_id).first()
                                if kisi:
                                    KisiService.link_veli(veli, kisi)
                                else:
                                    KisiService.link_veli(veli)
                            elif veli.tc_kimlik_no:
                                existing_kisi = Kisi.objects.filter(
                                    kurum_id=kurum_id,
                                    tc_kimlik_no=veli.tc_kimlik_no,
                                ).first()
                                KisiService.link_veli(veli, existing_kisi)
                            else:
                                KisiService.link_veli(veli)
                            
                            # Veli adresi - eğer farklı adres girildiyse kaydet
                            adres_ayni_mi = guardian_data.get("adres_ayni_mi", True)
                            veli_adres_data = guardian_data.get("adres")
                            if not adres_ayni_mi and veli_adres_data and veli_adres_data.get("acik_adres"):
                                veli_il_name = ""
                                if veli_adres_data.get("il"):
                                    veli_il = LocationCity.objects.filter(id=veli_adres_data["il"]).first()
                                    veli_il_name = veli_il.name if veli_il else ""
                                
                                veli_ilce_name = veli_adres_data.get("ilce_adi") or ""
                                if veli_adres_data.get("ilce"):
                                    veli_ilce = LocationDistrict.objects.filter(id=veli_adres_data["ilce"]).first()
                                    veli_ilce_name = veli_ilce.name if veli_ilce else veli_ilce_name
                                
                                # Veli adresi OgrenciAdres tablosuna kaydet (adres_turu='diger')
                                OgrenciAdres.objects.create(
                                    ogrenci=ogrenci,
                                    adres_turu="diger",
                                    adres=veli_adres_data.get("acik_adres") or "",
                                    il=veli_il_name,
                                    ilce=veli_ilce_name,
                                    posta_kodu=veli_adres_data.get("posta_kodu") or "",
                                    varsayilan=False,
                                )

                # Eğitim Paketleri — asıl öğrencinin mevcut hizmetlerine dokunma
                if skip_profile_writes:
                    package_data = {}
                from apps.egitim_paketleri.models import (
                    GrupDersi, OzelDers, Deneme, EkHizmet, PremiumPaket, YayinPaketi,
                )
                from apps.ogrenci.domain.models import OgrenciEkHizmet

                inclusion_kwargs = {
                    "sinif_seviyesi_id": enrollment_data.get("sinif_seviyesi"),
                    "kurum_id": kurum_id,
                    "sube_id": sube_id,
                    "egitim_yili_id": egitim_yili.id if egitim_yili else None,
                    "alan_id": enrollment_data.get("alan"),
                }
                giris_tarihi = enrollment_data.get("giris_tarihi")

                paket_listesi = package_data.get("paketler", [])
                for paket_id_str in paket_listesi:
                    # paket_id_str formatı: "kategori_dbId" (örn: "grup_dersleri_1")
                    if not paket_id_str or "_" not in paket_id_str:
                        continue
                    
                    parts = paket_id_str.rsplit("_", 1)
                    if len(parts) != 2:
                        continue
                    
                    kategori = parts[0]
                    try:
                        db_id = int(parts[1])
                    except ValueError:
                        continue
                    
                    # Kategori'den paket türü ve model belirle
                    paket_turu = None
                    paket_adi = ""
                    paket_obj = None
                    
                    if kategori == "grup_dersleri":
                        paket_turu = "grup_dersi"
                        paket_obj = GrupDersi.objects.filter(id=db_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True).first()
                        if paket_obj:
                            paket_adi = paket_obj.ad
                    elif kategori == "premium_paketler":
                        paket_turu = "premium"
                        paket_obj = PremiumPaket.objects.filter(id=db_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True).first()
                        if paket_obj:
                            paket_adi = paket_obj.ad
                    elif kategori == "ozel_dersler":
                        paket_turu = "ozel_ders"
                        paket_obj = OzelDers.objects.filter(id=db_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True).first()
                        if paket_obj:
                            paket_adi = paket_obj.ad
                    elif kategori == "denemeler":
                        paket_turu = "deneme"
                        paket_obj = Deneme.objects.filter(id=db_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True).first()
                        if paket_obj:
                            paket_adi = paket_obj.ad
                    
                    if paket_turu and paket_adi:
                        # Ayrıca (ücretli) seçilen paketler dahil değildir. Grup/premiuma
                        # ücretsiz dahil yayın paketi, aşağıdaki attach ile ayrıca oluşturulur.
                        ep, _ep_created = OgrenciEgitimPaketi.objects.get_or_create(
                            ogrenci=ogrenci,
                            paket_turu=paket_turu,
                            paket_id=db_id,
                            aktif_mi=True,
                            defaults={
                                "paket_adi": paket_adi,
                                "dahil_mi": False,
                                "baslangic_tarihi": giris_tarihi,
                            },
                        )
                        if paket_turu in ("ozel_ders", "premium"):
                            try:
                                with transaction.atomic():
                                    from apps.ozel_ders.services.sync_service import (
                                        ensure_program_from_enrollment,
                                    )
                                    ensure_program_from_enrollment(
                                        ogrenci=ogrenci,
                                        egitim_yili_id=egitim_yili.id,
                                        paket_turu=paket_turu,
                                        paket_id=db_id,
                                        ogrenci_egitim_paketi_id=ep.id,
                                        baslangic=giris_tarihi,
                                        kurum_id=kurum_id,
                                        sube_id=sube_id,
                                        user=request.user,
                                    )
                            except Exception:
                                import logging
                                logging.getLogger(__name__).exception(
                                    'Özel ders program senkronu başarısız (ogrenci=%s paket=%s)',
                                    ogrenci.id, db_id,
                                )
                        
                        # GrupDersi ise dahil ek hizmet/deneme/yayın paketlerini otomatik ekle
                        if kategori == "grup_dersleri" and paket_obj:
                            try:
                                grup = GrupDersi.objects.prefetch_related(
                                    'dahil_ek_hizmetler', 'dahil_denemeler', 'dahil_yayin_paketleri'
                                ).get(id=db_id)
                                attach_grup_dersi_ek_hizmetler(
                                    ogrenci, grup, egitim_yili, giris_tarihi, **inclusion_kwargs,
                                )
                                attach_grup_dersi_denemeler(
                                    ogrenci, grup, egitim_yili, giris_tarihi, **inclusion_kwargs,
                                )
                                attach_grup_dersi_yayin_paketleri(
                                    ogrenci, grup, egitim_yili, giris_tarihi, **inclusion_kwargs,
                                )
                            except GrupDersi.DoesNotExist:
                                pass

                        # PremiumPaket ise dahil ek hizmet/deneme/yayın paketlerini otomatik ekle
                        if kategori == "premium_paketler" and paket_obj:
                            try:
                                premium = PremiumPaket.objects.prefetch_related(
                                    'dahil_ek_hizmetler', 'dahil_denemeler', 'dahil_yayin_paketleri'
                                ).get(id=db_id)
                                attach_premium_paket_inclusions(
                                    ogrenci, premium, egitim_yili, giris_tarihi, **inclusion_kwargs,
                                )
                            except PremiumPaket.DoesNotExist:
                                pass

                # Ek Hizmetler (ayrıca seçilenler, pakete dahil olmayanlar)
                ek_hizmet_ids = package_data.get("ek_hizmet_ids", [])
                for ek_hizmet_id in ek_hizmet_ids:
                    try:
                        ek_hizmet = EkHizmet.objects.get(
                            id=ek_hizmet_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True
                        )
                        OgrenciEkHizmet.objects.get_or_create(
                            ogrenci=ogrenci,
                            ek_hizmet=ek_hizmet,
                            aktif_mi=True,
                            egitim_yili=egitim_yili,
                            defaults={
                                'fiyat': ek_hizmet.brut_fiyat,
                                'dahil_mi': False,
                                'kaynak_paket_turu': 'bireysel',
                                'kaynak_paket_id': None,
                                'baslangic_tarihi': enrollment_data.get("giris_tarihi"),
                            }
                        )
                    except EkHizmet.DoesNotExist:
                        pass

                # Deneme Paketi (ayrıca seçilen — en fazla 1)
                deneme_paketi_id = package_data.get("deneme_paketi_id")
                if deneme_paketi_id is None:
                    legacy_ids = package_data.get("deneme_paketi_ids") or []
                    deneme_paketi_id = legacy_ids[0] if legacy_ids else None
                if deneme_paketi_id is not None:
                    try:
                        deneme_paketi = Deneme.objects.get(
                            id=deneme_paketi_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True
                        )
                        
                        # Bu deneme paketiyle ilişkili ek hizmet var mı? Yoksa oluştur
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
                                hizmet_turu='deneme',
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
                                'fiyat': deneme_paketi.fiyat,
                                'dahil_mi': False,
                                'kaynak_paket_turu': 'bireysel',
                                'baslangic_tarihi': enrollment_data.get("giris_tarihi"),
                            }
                        )
                        OgrenciEgitimPaketi.objects.get_or_create(
                            ogrenci=ogrenci,
                            paket_turu="deneme",
                            paket_id=deneme_paketi.id,
                            aktif_mi=True,
                            defaults={
                                "paket_adi": deneme_paketi.ad,
                                "dahil_mi": False,
                                "baslangic_tarihi": enrollment_data.get("giris_tarihi"),
                            },
                        )
                    except Deneme.DoesNotExist:
                        pass

                # Yayın Paketleri (ayrıca ücretli seçilenler; grup/premiuma dahil olanlar
                # yukarıda attach ile ücretsiz eklendi)
                yayin_paketi_ids = package_data.get("yayin_paketi_ids", [])
                for yayin_paketi_id in yayin_paketi_ids:
                    try:
                        yp = YayinPaketi.objects.get(
                            id=yayin_paketi_id, kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True
                        )
                        OgrenciEgitimPaketi.objects.get_or_create(
                            ogrenci=ogrenci,
                            paket_turu="yayin",
                            paket_id=yp.id,
                            aktif_mi=True,
                            defaults={
                                "paket_adi": yp.ad,
                                "dahil_mi": False,
                                "baslangic_tarihi": enrollment_data.get("giris_tarihi"),
                            },
                        )
                    except YayinPaketi.DoesNotExist:
                        pass

                message = "Kayıt başarıyla tamamlandı"
                participant = None
                seat = {'status': '', 'detail': ''}
                if is_walk_in and walk_exam is None:
                    if (ogrenci.kayit_turu or '') != GUNU_BIRLIK_CODE:
                        raise ValueError(
                            "Bu öğrenci kurum kaydında. Tek deneme listesine alınmadı."
                        )
                    message = "Tek deneme kaydı açıldı."
                elif is_walk_in:
                    from apps.ogrenci_kayit.application.gunu_birlik import _attach, assign_open_seat

                    participant, attach_err = _attach(
                        walk_exam, ogrenci, sinif_seviyesi.id, walk_session_id,
                    )
                    seat = assign_open_seat(participant) if participant is not None else {'status': '', 'detail': ''}
                    if attach_err and attach_err != 'zaten':
                        raise ValueError(attach_err)
                    if attach_err == 'zaten':
                        message = "Bu öğrenci zaten bu sınavda."
                    elif skip_profile_writes:
                        message = "Kayıtlı öğrenci, sınava eklendi."
                    else:
                        message = "Tek deneme kaydı açıldı ve sınava eklendi."
                    if deneme_ucreti is not None and attach_err != 'zaten':
                        from ..application.deneme_ucret import record_deneme_ucreti

                        record_deneme_ucreti(
                            ogrenci=ogrenci,
                            kayit=kayit,
                            exam=walk_exam,
                            tutar=deneme_ucreti,
                            user=request.user,
                            odeme_yontemi_id=walk.get('odeme_yontemi_id'),
                            mali_hesap_id=walk.get('mali_hesap_id'),
                        )

                payload = {
                    "id": ogrenci.id,
                    "kayit_id": kayit.id,
                    "ad": ogrenci.ad,
                    "soyad": ogrenci.soyad,
                    "tam_ad": f"{ogrenci.ad} {ogrenci.soyad}".strip(),
                    "ogrenci_no": kayit.okul_no,
                    "message": message,
                }
                if is_walk_in and walk_exam is not None:
                    payload["exam_id"] = walk_exam.id
                    payload["participant_id"] = participant.id if participant is not None else None
                    payload["sinav_adi"] = walk_exam.name
                    payload["sinif"] = getattr(sinif_seviyesi, "ad", "") or ""
                    payload["seat_status"] = seat.get("status") or ""
                    payload["seat_detail"] = seat.get("detail") or ""
                    payload["deneme_ucreti"] = deneme_ucreti
                return Response(payload, status=status.HTTP_201_CREATED)

        except KimlikConflictError as e:
            return Response(e.as_dict(), status=status.HTTP_409_CONFLICT)
        except ValueError as e:
            return Response({"detail": str(e)}, status=status.HTTP_400_BAD_REQUEST)
        except Exception:
            logger.exception("Öğrenci kaydı sırasında beklenmeyen hata")
            return Response(
                {"detail": "Kayıt sırasında beklenmeyen bir hata oluştu. Lütfen tekrar deneyin."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )


class WizardNextStudentNumberView(APIView):
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        sinif_seviyesi_raw = request.query_params.get("sinif_seviyesi")
        if not sinif_seviyesi_raw:
            return Response({"detail": "sinif_seviyesi zorunludur"}, status=status.HTTP_400_BAD_REQUEST)
        try:
            sinif_seviyesi_id = int(sinif_seviyesi_raw)
        except (TypeError, ValueError):
            return Response({"detail": "sinif_seviyesi geçerli bir sayı olmalıdır"}, status=status.HTTP_400_BAD_REQUEST)

        kurum_id, sube_id = get_active_context(request)[:2]
        qs = SinifSeviyesi.objects.filter(id=sinif_seviyesi_id)
        if kurum_id:
            qs = qs.filter(kurum_id=kurum_id)
        if sube_id:
            qs = qs.filter(sube_id=sube_id)
        sinif_seviyesi = get_object_or_404(qs)
        return Response({"next_number": generate_student_number(sinif_seviyesi, kurum_id=kurum_id)})


def _safe_wizard_list(fn, label: str = "liste"):
    """Tablo/migration eksikliğinde tüm paket yanıtının çökmesini önler."""
    import logging

    logger = logging.getLogger(__name__)
    try:
        return fn(), None
    except Exception as exc:
        logger.exception("Wizard %s yüklenemedi", label)
        return [], str(exc)


class WizardPackageView(APIView):
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def get(self, request):
        sinif_seviyesi_id = request.query_params.get("sinif_seviyesi")
        alan_id = request.query_params.get("alan")

        kurum_id, sube_id, egitim_yili_id, ctx_err = get_mandatory_context(request)
        if ctx_err:
            return Response({"detail": ctx_err['detail']}, status=ctx_err['status'])
        # Eğitim Paketleri modülü üst bardaki X-EgitimYili-ID ile aynı kapsamda çalışır.
        # Query param yalnızca bağlam başlığı yoksa yedek olarak kullanılır.
        if not egitim_yili_id:
            egitim_yili_param = request.query_params.get("egitim_yili")
            if egitim_yili_param:
                try:
                    egitim_yili_id = int(egitim_yili_param)
                except (TypeError, ValueError):
                    return Response({"detail": "egitim_yili geçerli bir sayı olmalıdır"}, status=status.HTTP_400_BAD_REQUEST)
        egitim_yili_id = resolve_wizard_egitim_yili_id(egitim_yili_id, kurum_id)

        try:
            seviye_int = int(sinif_seviyesi_id) if sinif_seviyesi_id else None
            alan_int = int(alan_id) if alan_id else None
        except (TypeError, ValueError):
            return Response({"detail": "Sınıf seviyesi ve alan sayısal olmalıdır"}, status=status.HTTP_400_BAD_REQUEST)

        inclusion_kwargs = {
            "sinif_seviyesi_id": seviye_int,
            "alan_id": alan_int,
            "kurum_id": kurum_id,
            "sube_id": sube_id,
            "egitim_yili_id": egitim_yili_id,
        }

        packages, packages_err = _safe_wizard_list(lambda: list_packages(**inclusion_kwargs), "packages")
        ek_hizmetler, ek_err = _safe_wizard_list(
            lambda: list_ek_hizmetler(
                sinif_seviyesi_id=inclusion_kwargs["sinif_seviyesi_id"],
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
            ),
            "ek_hizmetler",
        )
        deneme_paketleri, deneme_err = _safe_wizard_list(
            lambda: list_deneme_paketleri(
                sinif_seviyesi_id=inclusion_kwargs["sinif_seviyesi_id"],
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
            ),
            "deneme_paketleri",
        )
        yayin_paketleri, yayin_err = _safe_wizard_list(
            lambda: list_yayin_paketleri(
                sinif_seviyesi_id=inclusion_kwargs["sinif_seviyesi_id"],
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
            ),
            "yayin_paketleri",
        )

        warnings = [msg for msg in (packages_err, ek_err, deneme_err, yayin_err) if msg]

        return Response({
            "packages": packages,
            "ek_hizmetler": ek_hizmetler,
            "deneme_paketleri": deneme_paketleri,
            "yayin_paketleri": yayin_paketleri,
            "warnings": warnings,
        })


class WizardDraftViewSet(viewsets.ViewSet):
    permission_classes = [IsAuthenticated, OgrenciKayitModulePermission]

    def _get_scoped_draft(self, request, pk):
        kurum_id, sube_id, _, ctx_err = get_mandatory_context(request)
        if ctx_err:
            return None, Response({"detail": ctx_err['detail']}, status=ctx_err['status'])
        draft = get_object_or_404(WizardDraft, pk=pk, kurum_id=kurum_id, sube_id=sube_id)
        return draft, None

    def create(self, request):
        kurum_id, sube_id, _, ctx_err = get_mandatory_context(request)
        if ctx_err:
            return Response({"detail": ctx_err['detail']}, status=ctx_err['status'])

        draft = WizardDraft.objects.create(
            kurum_id=kurum_id,
            sube_id=sube_id,
            created_by=request.user if request.user.is_authenticated else None,
            current_step=1,
        )
        return Response(WizardDraftSerializer(draft).data, status=status.HTTP_201_CREATED)

    def retrieve(self, request, pk=None):
        draft, err = self._get_scoped_draft(request, pk)
        if err:
            return err
        return Response(WizardDraftSerializer(draft).data)

    def partial_update(self, request, pk=None):
        draft, err = self._get_scoped_draft(request, pk)
        if err:
            return err
        try:
            step = int(request.data.get("step", 0))
        except (TypeError, ValueError):
            return Response({"detail": "Geçersiz adım"}, status=status.HTTP_400_BAD_REQUEST)

        if step == 1:
            serializer = DraftStudentSerializer(data=request.data.get("student", {}))
            serializer.is_valid(raise_exception=True)
            DraftStudent.objects.update_or_create(draft=draft, defaults=serializer.validated_data)
        elif step == 2:
            serializer = DraftEnrollmentSerializer(data=request.data.get("enrollment", {}))
            serializer.is_valid(raise_exception=True)
            DraftEnrollment.objects.update_or_create(
                draft=draft,
                defaults={
                    **serializer.validated_data,
                    "kaydi_alan": request.user if request.user.is_authenticated else None,
                },
            )
        elif step == 3:
            addresses = request.data.get("addresses", [])
            serializer = DraftAddressSerializer(data=addresses, many=True)
            serializer.is_valid(raise_exception=True)
            with transaction.atomic():
                DraftAddress.objects.filter(draft=draft).delete()
                DraftAddress.objects.bulk_create(
                    [DraftAddress(draft=draft, **item) for item in serializer.validated_data]
                )
        elif step == 4:
            guardians = request.data.get("guardians", [])
            serializer = DraftGuardianSerializer(data=guardians, many=True)
            serializer.is_valid(raise_exception=True)
            with transaction.atomic():
                DraftGuardian.objects.filter(draft=draft).delete()
                for item in serializer.validated_data:
                    sms_options = item.pop("sms_bildirimleri", [])
                    guardian = DraftGuardian.objects.create(draft=draft, **item)
                    guardian.sms_bildirimleri.set(sms_options)
        elif step == 5:
            packages = request.data.get("packages", [])
            serializer = DraftPackageSerializer(data=packages, many=True)
            serializer.is_valid(raise_exception=True)
            with transaction.atomic():
                DraftPackageSelection.objects.filter(draft=draft).delete()
                DraftPackageSelection.objects.bulk_create(
                    [DraftPackageSelection(draft=draft, **item) for item in serializer.validated_data]
                )
        else:
            return Response({"detail": "Geçersiz adım"}, status=status.HTTP_400_BAD_REQUEST)

        draft.current_step = max(draft.current_step, step)
        draft.save(update_fields=["current_step", "last_saved_at"])
        return Response(WizardDraftSerializer(draft).data)

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        draft, err = self._get_scoped_draft(request, pk)
        if err:
            return err
        kayit, error = submit_draft(draft, request.user if request.user.is_authenticated else None)
        if error:
            return Response({"detail": error}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"ogrenci_kayit_id": kayit.id})
