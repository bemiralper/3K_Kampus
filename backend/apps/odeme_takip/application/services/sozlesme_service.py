"""
Sözleşme Service
İş kuralları: Sözleşme oluşturma, güncelleme, statü değişimi, sözleşme no üretimi

Integer-Only: Tüm parasal hesaplamalar tam sayı aritmetiğiyle yapılır.
Decimal KULLANILMAZ.
"""
import logging

from django.db import IntegrityError, transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

from apps.egitim_paketleri.models import hesapla_kdv
from apps.odeme_takip.domain.models import Sozlesme, SozlesmeKalemi, SozlesmeGecmisi
from apps.odeme_takip.domain.enums import (
    SozlesmeDurum, GecmisIslemTuru, KalemTuru, OnayDurum, PaketTuru, TaksitDurum,
)
from apps.odeme_takip.domain.notlar_utils import normalize_notlar_json, notlar_to_legacy_text
from apps.odeme_takip.infrastructure.repositories.sozlesme_repository import (
    SozlesmeRepository, SozlesmeKalemiRepository,
    SozlesmeIndirimiRepository, SozlesmeGecmisiRepository,
)
from apps.odeme_takip.application.services.taksit_service import TaksitService
from apps.odeme_takip.application.services.fiyat_utils import hesapla_kalem_fiyat


class SozlesmeService:

    def __init__(self):
        self.repo = SozlesmeRepository()
        self.kalem_repo = SozlesmeKalemiRepository()
        self.indirim_repo = SozlesmeIndirimiRepository()
        self.gecmis_repo = SozlesmeGecmisiRepository()
        self.taksit_service = TaksitService()

    @staticmethod
    def _resolve_notlar(data):
        if 'notlar_json' in data:
            notes = normalize_notlar_json(data.get('notlar_json'))
        elif data.get('notlar'):
            notes = normalize_notlar_json(data.get('notlar'))
        else:
            notes = []
        return notes, notlar_to_legacy_text(notes)

    def _kalem_fiyat_from_payload(self, payload):
        """API payload'dan kalem fiyat alanlarını hesapla."""
        return hesapla_kalem_fiyat(
            payload.get('brut_tutar', 0),
            payload.get('kdv_orani', 10),
            indirim_orani=payload.get('indirim_orani'),
            indirim_tutari=payload.get('indirim_tutari'),
            net_tutar=payload.get('net_tutar'),
        )

    def _classify_kalem(self, kalem, sozlesme=None):
        from apps.egitim_paketleri.models import Deneme, GrupDersi, OzelDers, PremiumPaket

        tur = kalem.kalem_turu
        if tur in (KalemTuru.GRUP_DERSI, PaketTuru.GRUP_DERSI):
            return PaketTuru.GRUP_DERSI
        if tur in (KalemTuru.OZEL_DERS, PaketTuru.OZEL_DERS):
            return PaketTuru.OZEL_DERS
        if tur in (KalemTuru.PREMIUM, PaketTuru.PREMIUM):
            return PaketTuru.PREMIUM
        if tur in (KalemTuru.DENEME, PaketTuru.DENEME):
            return PaketTuru.DENEME
        if tur == KalemTuru.PAKET and sozlesme:
            if sozlesme.paket_id == kalem.kalem_id and sozlesme.paket_turu in (
                PaketTuru.GRUP_DERSI,
                PaketTuru.OZEL_DERS,
                PaketTuru.PREMIUM,
                PaketTuru.DENEME,
            ):
                return sozlesme.paket_turu
        kid = kalem.kalem_id
        ad = (getattr(kalem, 'kalem_adi', None) or '').strip()
        catalogs = (
            (GrupDersi, PaketTuru.GRUP_DERSI),
            (OzelDers, PaketTuru.OZEL_DERS),
            (PremiumPaket, PaketTuru.PREMIUM),
            (Deneme, PaketTuru.DENEME),
        )
        if kid and ad:
            for model, kind in catalogs:
                if model.objects.filter(id=kid, ad__iexact=ad).exists():
                    return kind
        hits = [kind for model, kind in catalogs if kid and model.objects.filter(id=kid).exists()]
        if len(hits) == 1:
            return hits[0]
        if ad:
            for model, kind in catalogs:
                if model.objects.filter(ad__iexact=ad).exists():
                    return kind
        return None

    def _kalem_totals_extra(self, sozlesme, exclude_kalem=None):
        """Sözleşme tutarı ile kalem toplamı arasındaki mevcut farkı koru."""
        qs = SozlesmeKalemi.objects.filter(sozlesme=sozlesme)
        if exclude_kalem is not None:
            qs = qs.exclude(pk=exclude_kalem.pk)
        kalemler = list(qs)
        return {
            'extra_net': (sozlesme.net_tutar or 0) - sum(k.net_tutar or 0 for k in kalemler),
            'extra_brut': (sozlesme.brut_tutar or 0) - sum(k.brut_tutar or 0 for k in kalemler),
            'extra_indirim': (sozlesme.toplam_indirim_tutari or 0) - sum(k.indirim_tutari or 0 for k in kalemler),
            'extra_kdv': (sozlesme.kdv_tutari or 0) - sum(k.kdv_tutari or 0 for k in kalemler),
        }

    def _apply_totals_from_kalemler(self, sozlesme, extra):
        kalemler = list(SozlesmeKalemi.objects.filter(sozlesme=sozlesme))
        sozlesme.brut_tutar = max(0, sum(k.brut_tutar or 0 for k in kalemler) + extra.get('extra_brut', 0))
        sozlesme.kdv_tutari = max(0, sum(k.kdv_tutari or 0 for k in kalemler) + extra.get('extra_kdv', 0))
        sozlesme.kdv_dahil_tutar = sozlesme.brut_tutar
        sozlesme.toplam_indirim_tutari = max(
            0, sum(k.indirim_tutari or 0 for k in kalemler) + extra.get('extra_indirim', 0)
        )
        sozlesme.net_tutar = max(0, sum(k.net_tutar or 0 for k in kalemler) + extra.get('extra_net', 0))
        sozlesme.save(update_fields=[
            'brut_tutar', 'kdv_tutari', 'kdv_dahil_tutar',
            'toplam_indirim_tutari', 'net_tutar', 'updated_at',
        ])

    def _kapsam_anahtari(self, sozlesme):
        from apps.ogrenci.interfaces.list_helpers import resolve_kalem_filter_turu

        kalemler = tuple(sorted(
            (resolve_kalem_filter_turu(k, sozlesme) or k.kalem_turu, k.kalem_id)
            for k in SozlesmeKalemi.objects.filter(sozlesme_id=sozlesme.id)
        ))
        return (sozlesme.paket_turu or '', sozlesme.paket_id, kalemler)

    def _contract_has_coaching(self, sozlesme) -> bool:
        """Sözleşmenin mevcut kalemlerinde veya dondurulmuş kapsamında koçluk var mı?"""
        from apps.coaching.services.eligibility import _kocluk_ek_hizmet_ids
        from apps.odeme_takip.application.services.sozlesme_erisim_sync import (
            _desired_from_contract,
            _snapshot_for,
        )

        coaching_ids = set(_kocluk_ek_hizmet_ids())
        if not coaching_ids:
            return False
        _packages, services = _desired_from_contract(sozlesme, _snapshot_for(sozlesme, False))
        return bool(coaching_ids.intersection(services))

    def _validate_tenant_payload(
        self, data, *, ogrenci_id, kurum_id, sube_id=None,
        egitim_yili_id=None, existing_sozlesme=None,
    ):
        """Payload içindeki yabancı/çapraz kurum-şube kimliklerini engeller."""
        from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit, OgrenciVeli
        from apps.odeme_takip.domain.enums import EgitimTuru

        if ogrenci_id:
            ogr = Ogrenci.objects.filter(pk=ogrenci_id).first()
            if ogr is None:
                return 'Öğrenci bulunamadı'
            if kurum_id and ogr.kurum_id and int(ogr.kurum_id) != int(kurum_id):
                return 'Öğrenci bu kuruma ait değil'
            if sube_id and ogr.sube_id and int(ogr.sube_id) != int(sube_id):
                return 'Öğrenci bu şubeye ait değil'

        veli_id = data.get('veli_id')
        if veli_id:
            if not OgrenciVeli.objects.filter(pk=veli_id, ogrenci_id=ogrenci_id).exists():
                return 'Seçilen veli bu öğrenciye ait değil'

        kayit_id = data.get('ogrenci_kayit_id')
        if kayit_id:
            kayit_qs = OgrenciKayit.objects.filter(pk=kayit_id, ogrenci_id=ogrenci_id)
            if kurum_id:
                kayit_qs = kayit_qs.filter(kurum_id=kurum_id)
            if sube_id:
                kayit_qs = kayit_qs.filter(sube_id=sube_id)
            if egitim_yili_id:
                kayit_qs = kayit_qs.filter(egitim_yili_id=egitim_yili_id)
            if not kayit_qs.exists():
                return 'Öğrenci kaydı bu öğrenci/kurum/şube/eğitim yılı ile uyuşmuyor'

        if 'egitim_turu' in data and data.get('egitim_turu') not in dict(EgitimTuru.CHOICES):
            return 'Geçersiz eğitim türü'
        if 'muacceliyet_durumu' in data and not isinstance(data.get('muacceliyet_durumu'), bool):
            return 'Muacceliyet durumu doğru/yanlış olmalıdır'
        if 'cayma_suresi' in data:
            try:
                cayma_suresi = int(data.get('cayma_suresi'))
            except (TypeError, ValueError):
                return 'Cayma süresi geçersiz'
            if cayma_suresi < 0 or cayma_suresi > 365:
                return 'Cayma süresi 0-365 gün arasında olmalıdır'

        from apps.egitim_paketleri.models import (
            Deneme, EkHizmet, GrupDersi, OzelDers, PremiumPaket, YayinPaketi,
        )
        model_map = {
            KalemTuru.EK_HIZMET: EkHizmet,
            KalemTuru.EK_HIZMET_SATISI: EkHizmet,
            KalemTuru.GRUP_DERSI: GrupDersi,
            KalemTuru.OZEL_DERS: OzelDers,
            KalemTuru.PREMIUM: PremiumPaket,
            KalemTuru.DENEME: Deneme,
            KalemTuru.YAYIN: YayinPaketi,
        }
        existing_catalog_keys = set()
        if existing_sozlesme is not None:
            if existing_sozlesme.paket_id and existing_sozlesme.paket_turu:
                existing_catalog_keys.add((
                    self._normalize_storage_kalem_turu(existing_sozlesme.paket_turu),
                    int(existing_sozlesme.paket_id),
                ))
            for existing_kalem in existing_sozlesme.kalemler.all():
                existing_tur = self._classify_kalem(
                    existing_kalem, existing_sozlesme,
                ) or existing_kalem.kalem_turu
                if existing_kalem.kalem_id:
                    existing_catalog_keys.add((
                        self._normalize_storage_kalem_turu(existing_tur),
                        int(existing_kalem.kalem_id),
                    ))

        def validate_catalog_item(raw_tur, item_id, label):
            storage_tur = self._normalize_storage_kalem_turu(raw_tur)
            model = model_map.get(storage_tur)
            if model is None:
                return f'Geçersiz kalem türü: {raw_tur}'
            obj = model.objects.filter(pk=item_id).first()
            if obj is None:
                return f'Kalem ({label or item_id}) bulunamadı'
            if kurum_id and getattr(obj, 'kurum_id', None) and int(obj.kurum_id) != int(kurum_id):
                return f'Kalem ({label or item_id}) bu kuruma ait değil'
            if sube_id and getattr(obj, 'sube_id', None) and int(obj.sube_id) != int(sube_id):
                return f'Kalem ({label or item_id}) bu şubeye ait değil'
            if (
                egitim_yili_id
                and getattr(obj, 'egitim_yili_id', None)
                and int(obj.egitim_yili_id) != int(egitim_yili_id)
            ):
                return f'Kalem ({label or item_id}) bu eğitim yılına ait değil'
            if (
                hasattr(obj, 'aktif_mi')
                and not obj.aktif_mi
                and (storage_tur, int(item_id)) not in existing_catalog_keys
            ):
                return f'Kalem ({label or item_id}) aktif değil'
            return None

        root_paket_id = data.get('paket_id')
        if root_paket_id:
            root_error = validate_catalog_item(
                data.get('paket_turu'),
                root_paket_id,
                data.get('paket_adi'),
            )
            if root_error:
                return root_error

        kalemler_raw = data.get('kalemler')
        if kalemler_raw:
            for k in kalemler_raw:
                kid = k.get('kalem_id')
                if not kid:
                    return f'Kalem kimliği zorunludur ({k.get("kalem_adi") or "adsız kalem"})'
                raw_tur = k.get('paket_turu') or k.get('kalem_turu')
                if (
                    raw_tur == KalemTuru.PAKET
                    and root_paket_id
                    and int(kid) == int(root_paket_id)
                ):
                    raw_tur = data.get('paket_turu')
                item_error = validate_catalog_item(raw_tur, kid, k.get('kalem_adi'))
                if item_error:
                    return item_error

        mali_hesap_id = data.get('mali_hesap_id')
        if mali_hesap_id:
            from apps.finans.domain.financial_account import MaliHesap
            mali = MaliHesap.objects.filter(
                pk=mali_hesap_id,
                sube_id=sube_id,
                aktif_mi=True,
                silindi_mi=False,
            ).select_related('sube').first()
            if mali is None or (kurum_id and mali.sube.kurum_id != int(kurum_id)):
                return 'Seçilen mali hesap bu kurum/şubeye ait değil'

        odeme_yontemi_id = data.get('odeme_yontemi_id')
        if odeme_yontemi_id:
            from apps.finans.domain.payment_method import OdemeYontemi
            odeme_yontemi = OdemeYontemi.objects.filter(
                pk=odeme_yontemi_id,
                kurum_id=kurum_id,
                aktif_mi=True,
            ).select_related('mali_hesap').first()
            if odeme_yontemi is None:
                return 'Seçilen ödeme yöntemi bu kuruma ait veya aktif değil'
            if odeme_yontemi.mali_hesap_id:
                if sube_id and odeme_yontemi.mali_hesap.sube_id != int(sube_id):
                    return 'Seçilen ödeme yöntemi bu şubeye ait değil'
                if mali_hesap_id and odeme_yontemi.mali_hesap_id != int(mali_hesap_id):
                    return 'Ödeme yöntemi ile mali hesap uyuşmuyor'
        return None

    def _sync_erisim(self, sozlesme, user=None, *, refresh_inclusions=False, preserve_coach_assignment=False):
        """Erişim kaydını sözleşme ile aynı işlemde günceller.

        Hata yutulmaz; çağıran atomic blok yarım sözleşmeyi geri alır.
        refresh_inclusions yalnızca paket veya kalem kapsamı değişince True olur.
        """
        from apps.odeme_takip.application.services.sozlesme_erisim_sync import (
            _explicit_sets, _package_key, sync_sozlesme_erisim,
        )
        refresh_keys = None
        if refresh_inclusions is True:
            paketler, _ = _explicit_sets(sozlesme)
            current_keys = {_package_key(tur, pid) for tur, pid in paketler}
            stored = sozlesme.erisim_kapsam_anlik or {}
            refresh_keys = current_keys - set(stored)
            refresh_inclusions = bool(refresh_keys)
        sync_sozlesme_erisim(
            sozlesme, user=user, refresh_inclusions=refresh_inclusions,
            refresh_inclusion_keys=refresh_keys,
            preserve_coach_assignment=preserve_coach_assignment,
        )

    def _sync_ozel_ders_kalem(self, sozlesme, kalem, *, removed=False, user=None):
        from apps.ozel_ders.services.sync_service import (
            deactivate_program_for_sozlesme_kalem,
            ensure_program_from_sozlesme_kalem,
        )
        if removed:
            deactivate_program_for_sozlesme_kalem(sozlesme, kalem, user=user)
        else:
            ensure_program_from_sozlesme_kalem(sozlesme, kalem, user=user)

    def _normalize_storage_kalem_turu(self, raw):
        mapping = {
            "grup_dersi": KalemTuru.GRUP_DERSI,
            "grup_dersleri": KalemTuru.GRUP_DERSI,
            "ozel_ders": KalemTuru.OZEL_DERS,
            "ozel_dersler": KalemTuru.OZEL_DERS,
            "premium": KalemTuru.PREMIUM,
            "premium_paketler": KalemTuru.PREMIUM,
            "yayin": KalemTuru.YAYIN,
            "yayin_paketleri": KalemTuru.YAYIN,
            "deneme": KalemTuru.DENEME,
            "denemeler": KalemTuru.DENEME,
            "ek_hizmet": KalemTuru.EK_HIZMET,
            "ek_hizmet_satisi": KalemTuru.EK_HIZMET_SATISI,
        }
        return mapping.get(raw, raw)

    def _find_singleton_kalem(self, sozlesme, paket_kind):
        for k in SozlesmeKalemi.objects.filter(sozlesme=sozlesme):
            if self._classify_kalem(k, sozlesme) == paket_kind:
                return k
        return None

    def _deneme_net_tutar(self, sozlesme, kalem=None):
        if kalem is not None:
            return kalem.net_tutar or 0
        existing = self._find_singleton_kalem(sozlesme, PaketTuru.DENEME)
        if existing:
            return existing.net_tutar or 0
        if sozlesme.paket_id and sozlesme.paket_turu == PaketTuru.DENEME:
            paket_kalem = SozlesmeKalemi.objects.filter(
                sozlesme=sozlesme,
                kalem_id=sozlesme.paket_id,
            ).first()
            if paket_kalem:
                return paket_kalem.net_tutar or 0
        return 0

    def _subtract_kalem_totals(self, sozlesme, kalem):
        sozlesme.brut_tutar = max(0, (sozlesme.brut_tutar or 0) - (kalem.brut_tutar or 0))
        sozlesme.kdv_tutari = max(0, (sozlesme.kdv_tutari or 0) - (kalem.kdv_tutari or 0))
        sozlesme.kdv_dahil_tutar = max(0, (sozlesme.kdv_dahil_tutar or 0) - (kalem.brut_tutar or 0))
        sozlesme.toplam_indirim_tutari = max(0, (sozlesme.toplam_indirim_tutari or 0) - (kalem.indirim_tutari or 0))
        sozlesme.net_tutar = max(0, (sozlesme.net_tutar or 0) - (kalem.net_tutar or 0))

    def _remove_kalem_internal(self, sozlesme, kalem, user, aciklama):
        eski_net = sozlesme.net_tutar
        kalem_net = kalem.net_tutar
        kalem_adi = kalem.kalem_adi
        self._subtract_kalem_totals(sozlesme, kalem)
        sozlesme.save(
            update_fields=[
                "brut_tutar",
                "kdv_tutari",
                "kdv_dahil_tutar",
                "toplam_indirim_tutari",
                "net_tutar",
                "updated_at",
            ]
        )
        kalem.delete()
        self.gecmis_repo.create(
            {
                "sozlesme": sozlesme,
                "islem_turu": GecmisIslemTuru.KALEM_CIKARMA,
                "eski_deger": {"net_tutar": eski_net},
                "yeni_deger": {
                    "net_tutar": sozlesme.net_tutar,
                    "cikarilan_kalem": kalem_adi,
                    "kalem_tutar": kalem_net,
                },
                "aciklama": aciklama,
                "islem_yapan": user,
            }
        )
        return kalem_net

    def _apply_taksit_plan(self, sozlesme, data):
        """Sözleşme oluşturma/güncelleme sonrası taksit planını uygula."""
        from apps.odeme_takip.domain.enums import OdemeTuru

        if sozlesme.odeme_turu == OdemeTuru.PESIN or sozlesme.net_tutar <= 0:
            self.taksit_service.recreate_plan(
                sozlesme=sozlesme,
                taksit_sayisi=1,
                ilk_odeme_tarihi=sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi,
                periyot=sozlesme.taksit_periyodu,
            )
        else:
            yontem = data.get('taksit_yontemi', 'esit')
            pesinat = int(data.get('pesinat', 0) or 0)
            ilk_tarih = sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi
            periyot = sozlesme.taksit_periyodu

            if yontem == 'manuel':
                manuel = data.get('manuel_taksitler') or []
                if manuel:
                    self.taksit_service.create_manual_plan(sozlesme, manuel)
            elif yontem == 'yuzde':
                yuzdeler = data.get('yuzde_dagilim') or []
                if yuzdeler:
                    tarih_listesi = []
                    for i in range(len(yuzdeler)):
                        tarih_listesi.append(
                            self.taksit_service._hesapla_vade(ilk_tarih, i, periyot)
                        )
                    self.taksit_service.create_percentage_plan(sozlesme, yuzdeler, tarih_listesi)
            else:
                self.taksit_service.recreate_plan(
                    sozlesme=sozlesme,
                    taksit_sayisi=sozlesme.taksit_sayisi,
                    ilk_odeme_tarihi=ilk_tarih,
                    periyot=periyot,
                    pesinat=pesinat,
                )

        self._finalize_taksit_odeme_yontemleri(sozlesme, data)

    def _finalize_taksit_odeme_yontemleri(self, sozlesme, data):
        """Boş taksitlere sözleşme yöntemini yazar, satır yöntemini onun üstüne koyar, çek/senet portföyünü senkronlar."""
        from apps.odeme_takip.domain.enums import OdemeTuru

        if sozlesme.odeme_turu != OdemeTuru.CEK_SENET:
            self.taksit_service._apply_contract_odeme_yontemi_to_taksits(sozlesme)

        payload = data or {}
        yontem = payload.get('taksit_yontemi') or 'esit'
        manuel = payload.get('manuel_taksitler') or []
        taksit_odeme = payload.get('taksit_odeme_yontemleri') or []
        if manuel or taksit_odeme:
            self.taksit_service._apply_taksit_odeme_yontemleri(
                sozlesme,
                yontem,
                manuel if yontem in ('manuel', 'kalani_bol') else None,
                taksit_odeme,
            )
        self.taksit_service._sync_cek_senet_plan(sozlesme)

    # ─── LIST ────────────────────────────
    def get_all(self, kurum_id=None, sube_id=None, egitim_yili_id=None, durum=None, ogrenci_id=None):
        return self.repo.get_all(kurum_id, sube_id, egitim_yili_id, durum, ogrenci_id)

    def get_by_id(self, id):
        return self.repo.get_by_id(id)

    def get_by_ogrenci(self, ogrenci_id, egitim_yili_id=None):
        return self.repo.get_by_ogrenci(ogrenci_id, egitim_yili_id)

    def get_ozet(self, kurum_id, sube_id, egitim_yili_id):
        return self.repo.get_ozet_istatistikler(kurum_id, sube_id, egitim_yili_id)

    # ─── CREATE ──────────────────────────
    def create(self, data, user=None):
        """
        Sözleşme oluştur — Integer-Only.
        Tüm brut_tutar değerleri KDV DAHİL tam sayıdır.
        """
        errors = self._validate_create(data)
        if errors:
            existing_id = errors.pop('existing_id', None)
            payload = {'errors': errors}
            if existing_id is not None:
                payload['existing_id'] = existing_id
            return None, payload

        tenant_err = self._validate_tenant_payload(
            data,
            ogrenci_id=data.get('ogrenci_id'),
            kurum_id=data.get('kurum_id'),
            sube_id=data.get('sube_id'),
            egitim_yili_id=data.get('egitim_yili_id'),
        )
        if tenant_err:
            return None, {'error': tenant_err}

        try:
            with transaction.atomic():
                return self._create_atomic(data, user)
        except ValueError as exc:
            return None, {'error': str(exc)}

    def _create_atomic(self, data, user=None):
        # Aynı öğrenci+yıl için eşzamanlı sözleşme oluşturma yarışını kilitle
        from apps.ogrenci.domain.models import Ogrenci
        Ogrenci.objects.select_for_update().filter(pk=data['ogrenci_id']).exists()
        aktif_durumlar = [
            SozlesmeDurum.TASLAK,
            SozlesmeDurum.AKTIF,
            SozlesmeDurum.DONDURULMUS,
        ]
        mevcut = Sozlesme.objects.filter(
            ogrenci_id=data['ogrenci_id'],
            egitim_yili_id=data['egitim_yili_id'],
            durum__in=aktif_durumlar,
        ).first()
        if mevcut:
            raise ValueError(
                f'Bu öğrencinin bu eğitim yılında zaten açık bir sözleşmesi var ({mevcut.sozlesme_no})'
            )

        # Sözleşme no üret
        from apps.egitim_yili.domain.models import EgitimYili
        egitim_yili = EgitimYili.objects.get(id=data['egitim_yili_id'])
        sozlesme_no = self._generate_sozlesme_no(egitim_yili)

        # ─── Kalemleri hesapla (Integer-Only) ──────
        kalemler_raw = data.get('kalemler', [])
        has_ana_paket = bool(data.get('paket_id'))

        # Ana paket kalemi (varsa)
        ana_brut = int(data.get('brut_tutar', 0) or 0)
        ana_kdv_orani = int(data.get('kdv_orani', 10))
        ana_fiyat = {'kdv_tutari': 0, 'indirim_orani': 0, 'indirim_tutari': 0, 'net_tutar': 0}
        if has_ana_paket:
            ana_fiyat = self._kalem_fiyat_from_payload(data)

        toplam_brut = ana_brut if has_ana_paket else 0
        toplam_kdv = ana_fiyat['kdv_tutari'] if has_ana_paket else 0
        toplam_indirim = ana_fiyat['indirim_tutari'] if has_ana_paket else 0

        # Ek kalemler hesapla
        kalem_objeleri = []
        ana_paket_id = data.get('paket_id') if has_ana_paket else None
        for k in kalemler_raw:
            if (
                has_ana_paket
                and k.get('kalem_id') == ana_paket_id
                and (
                    k.get('kalem_turu') == KalemTuru.PAKET
                    or self._normalize_storage_kalem_turu(
                        k.get('paket_turu') or k.get('kalem_turu')
                    ) == self._normalize_storage_kalem_turu(data.get('paket_turu'))
                )
            ):
                continue
            k_fiyat = self._kalem_fiyat_from_payload(k)
            k_brut = k_fiyat['brut_tutar']

            toplam_brut += k_brut
            toplam_kdv += k_fiyat['kdv_tutari']
            toplam_indirim += k_fiyat['indirim_tutari']

            raw_tur = k.get('paket_turu') or k.get('kalem_turu', KalemTuru.EK_HIZMET)
            storage_tur = self._normalize_storage_kalem_turu(raw_tur)
            kalem_objeleri.append({
                'kalem_turu': storage_tur,
                'kalem_id': k['kalem_id'],
                'kalem_adi': k['kalem_adi'],
                'brut_tutar': k_brut,
                'kdv_orani': k_fiyat['kdv_orani'],
                'kdv_tutari': k_fiyat['kdv_tutari'],
                'kdv_dahil_tutar': k_brut,
                'indirim_orani': k_fiyat['indirim_orani'],
                'indirim_tutari': k_fiyat['indirim_tutari'],
                'net_tutar': k_fiyat['net_tutar'],
            })

        net_tutar = toplam_brut - toplam_indirim

        notlar_json, notlar_text = self._resolve_notlar(data)

        sozlesme_payload = {
            'ogrenci_id': data['ogrenci_id'],
            'ogrenci_kayit_id': self._resolve_ogrenci_kayit_id(data),
            'egitim_yili_id': data['egitim_yili_id'],
            'kurum_id': data['kurum_id'],
            'sube_id': data['sube_id'],
            'veli_id': data.get('veli_id'),
            'odeme_yontemi_id': data.get('odeme_yontemi_id'),
            'mali_hesap_id': data.get('mali_hesap_id'),
            'baslangic_tarihi': data['baslangic_tarihi'],
            'bitis_tarihi': data['bitis_tarihi'],
            'paket_turu': data.get('paket_turu', 'ek_hizmet'),
            'paket_id': data.get('paket_id'),
            'paket_adi': data.get('paket_adi', 'Ek Hizmetler'),
            'brut_tutar': toplam_brut,
            'kdv_orani': ana_kdv_orani,
            'kdv_tutari': toplam_kdv,
            'kdv_dahil_tutar': toplam_brut,  # brut zaten KDV dahil
            'toplam_indirim_tutari': toplam_indirim,
            'net_tutar': net_tutar,
            'odeme_turu': data.get('odeme_turu', 'taksitli'),
            'taksit_sayisi': data.get('taksit_sayisi', 1),
            'ilk_odeme_tarihi': data.get('ilk_odeme_tarihi'),
            'taksit_periyodu': data.get('taksit_periyodu', 'aylik'),
            'durum': SozlesmeDurum.TASLAK,
            'notlar': notlar_text,
            'notlar_json': notlar_json,
            'olusturan': user,
            'muacceliyet_durumu': data.get('muacceliyet_durumu', False),
            'cayma_suresi': data.get('cayma_suresi', 14),
            'egitim_turu': data.get('egitim_turu', 'diger'),
            'yetkili_personel': user,
        }
        sozlesme = None
        for _attempt in range(3):
            try:
                with transaction.atomic():
                    sozlesme = self.repo.create({'sozlesme_no': sozlesme_no, **sozlesme_payload})
                break
            except IntegrityError:
                sozlesme_no = self._generate_sozlesme_no(egitim_yili)
        if sozlesme is None:
            raise ValueError('Sözleşme numarası üretilemedi; lütfen tekrar deneyin.')

        # Ana paket kalem olarak ekle (varsa)
        if has_ana_paket:
            SozlesmeKalemi.objects.create(
                sozlesme=sozlesme,
                kalem_turu=KalemTuru.PAKET,
                kalem_id=data['paket_id'],
                kalem_adi=data['paket_adi'],
                brut_tutar=ana_brut,
                kdv_orani=ana_fiyat['kdv_orani'],
                kdv_tutari=ana_fiyat['kdv_tutari'],
                kdv_dahil_tutar=ana_brut,
                indirim_orani=ana_fiyat['indirim_orani'],
                indirim_tutari=ana_fiyat['indirim_tutari'],
                net_tutar=ana_fiyat['net_tutar'],
            )

        # Ek hizmet kalemleri
        for ko in kalem_objeleri:
            SozlesmeKalemi.objects.create(sozlesme=sozlesme, **ko)

        # Taksit planı oluştur (hata → atomic rollback)
        self._apply_taksit_plan(sozlesme, data)

        # Audit log
        self.gecmis_repo.create({
            'sozlesme': sozlesme,
            'islem_turu': GecmisIslemTuru.OLUSTURMA,
            'yeni_deger': {
                'sozlesme_no': sozlesme_no,
                'net_tutar': sozlesme.net_tutar,
                'taksit_sayisi': sozlesme.taksit_sayisi,
            },
            'aciklama': f'Sözleşme oluşturuldu: {sozlesme_no}',
            'islem_yapan': user,
        })

        # Özel ders / premium → birebir program (kök paket + kalemler)
        from apps.ozel_ders.services.sync_service import ensure_program_from_sozlesme
        ensure_program_from_sozlesme(sozlesme, user=user)

        return sozlesme, None

    # ─── DELETE ──────────────────────────
    def delete(self, id, user=None):
        """Sözleşmeyi tamamen siler. Sadece taslak sözleşmeler silinebilir."""
        sozlesme = self.repo.get_by_id(id)
        if not sozlesme:
            return None, {'error': 'Sözleşme bulunamadı'}

        if sozlesme.durum != SozlesmeDurum.TASLAK:
            return None, {'error': 'Sadece taslak durumundaki sözleşmeler silinebilir. '
                                    'Aktif veya işlem görmüş sözleşmeler feshedilmeli veya iptal edilmelidir.'}

        from apps.odeme_takip.domain.models import Tahsilat
        tahsilat_var = Tahsilat.objects.filter(sozlesme_id=id).exists()
        if tahsilat_var:
            return None, {'error': 'Bu sözleşmeye ait tahsilat kayıtları var. Önce tahsilatları iptal edin.'}

        sozlesme_no = sozlesme.sozlesme_no
        self.repo.delete(sozlesme)
        return {'deleted': True, 'sozlesme_no': sozlesme_no}, None

    # ─── UPDATE ──────────────────────────
    def update(self, id, data, user=None):
        try:
            with transaction.atomic():
                sozlesme = Sozlesme.objects.select_for_update().filter(pk=id).first()
                if not sozlesme:
                    return None, {'error': 'Sözleşme bulunamadı'}

                if sozlesme.durum not in [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF]:
                    return None, {'error': 'Sadece taslak veya aktif sözleşmeler düzenlenebilir'}

                expected_version = data.get('expected_versiyon', data.get('versiyon'))
                if expected_version is not None and str(expected_version).strip() != '':
                    try:
                        expected_int = int(expected_version)
                    except (TypeError, ValueError):
                        return None, {'error': 'Geçersiz sözleşme versiyonu'}
                    if expected_int != int(sozlesme.versiyon or 1):
                        return None, {
                            'error': 'Sözleşme başka bir kullanıcı tarafından güncellenmiş. Lütfen sayfayı yenileyip tekrar deneyin.',
                            'code': 'VERSION_CONFLICT',
                            'current_versiyon': sozlesme.versiyon,
                        }

                tenant_err = self._validate_tenant_payload(
                    data,
                    ogrenci_id=sozlesme.ogrenci_id,
                    kurum_id=sozlesme.kurum_id,
                    sube_id=sozlesme.sube_id,
                    egitim_yili_id=sozlesme.egitim_yili_id,
                    existing_sozlesme=sozlesme,
                )
                if tenant_err:
                    return None, {'error': tenant_err}

                return self._update_atomic(sozlesme, data, user)
        except ValueError as exc:
            return None, {'error': str(exc)}

    def _update_atomic(self, sozlesme, data, user=None):
        is_aktif = sozlesme.durum == SozlesmeDurum.AKTIF

        eski_deger = {
            'brut_tutar': sozlesme.brut_tutar,
            'kdv_orani': sozlesme.kdv_orani,
            'net_tutar': sozlesme.net_tutar,
            'versiyon': sozlesme.versiyon,
        }
        eski_plan = {
            'net_tutar': int(sozlesme.net_tutar or 0),
            'odeme_turu': sozlesme.odeme_turu,
            'taksit_sayisi': int(sozlesme.taksit_sayisi or 1),
            'ilk_odeme_tarihi': sozlesme.ilk_odeme_tarihi,
            'taksit_periyodu': sozlesme.taksit_periyodu,
        }

        update_fields = {}
        for field in ['baslangic_tarihi', 'bitis_tarihi', 'paket_turu', 'paket_id',
                       'paket_adi', 'odeme_turu', 'taksit_sayisi', 'ilk_odeme_tarihi',
                       'taksit_periyodu', 'muacceliyet_durumu', 'cayma_suresi',
                       'egitim_turu', 'veli_id', 'odeme_yontemi_id', 'mali_hesap_id']:
            if field in data:
                update_fields[field] = data[field]

        if 'notlar_json' in data or 'notlar' in data:
            notlar_json, notlar_text = self._resolve_notlar(data)
            update_fields['notlar_json'] = notlar_json
            update_fields['notlar'] = notlar_text

        # ─── Kalemler güncelleme ─────────────
        kalemler_raw = data.get('kalemler')
        kapsam_izlenir = kalemler_raw is not None or any(
            k in data for k in ('paket_id', 'paket_turu')
        )
        eski_kapsam = self._kapsam_anahtari(sozlesme) if kapsam_izlenir else None
        had_contract_coaching_before = (
            self._contract_has_coaching(sozlesme) if kapsam_izlenir else False
        )
        if kalemler_raw is not None:
            # Mevcut kalemleri temizle ve yeniden oluştur
            SozlesmeKalemi.objects.filter(sozlesme=sozlesme).delete()

            toplam_brut = 0
            toplam_kdv = 0
            toplam_indirim = 0

            # Ana paket: istemci açıkça paket_id gönderdiyse (null dahil) onu kullan;
            # yoksa eski sözleşme kökündeki değere düşme — çift sayımı önler.
            if 'paket_id' in data:
                ana_paket_id = data.get('paket_id')
                has_ana_paket = bool(ana_paket_id)
            else:
                ana_paket_id = sozlesme.paket_id
                has_ana_paket = bool(ana_paket_id)

            ana_paket_adi = data.get('paket_adi', sozlesme.paket_adi)
            ana_brut = int(data.get('brut_tutar', sozlesme.brut_tutar) or 0)
            ana_kdv_orani = int(data.get('kdv_orani', sozlesme.kdv_orani) or 0)

            if has_ana_paket:
                ana_payload = {
                    'brut_tutar': ana_brut,
                    'kdv_orani': ana_kdv_orani,
                    'indirim_orani': data.get('indirim_orani'),
                    'indirim_tutari': data.get('indirim_tutari'),
                    'net_tutar': data.get('net_tutar'),
                }
                ana_fiyat = self._kalem_fiyat_from_payload(ana_payload)
                SozlesmeKalemi.objects.create(
                    sozlesme=sozlesme,
                    kalem_turu=KalemTuru.PAKET,
                    kalem_id=ana_paket_id,
                    kalem_adi=ana_paket_adi,
                    brut_tutar=ana_brut,
                    kdv_orani=ana_fiyat['kdv_orani'],
                    kdv_tutari=ana_fiyat['kdv_tutari'],
                    kdv_dahil_tutar=ana_brut,
                    indirim_orani=ana_fiyat['indirim_orani'],
                    indirim_tutari=ana_fiyat['indirim_tutari'],
                    net_tutar=ana_fiyat['net_tutar'],
                )
                toplam_brut += ana_brut
                toplam_kdv += ana_fiyat['kdv_tutari']
                toplam_indirim += ana_fiyat['indirim_tutari']

            # Ek kalemler — ana paket ile aynı id tekrar eklenmesin
            for k in kalemler_raw:
                if (
                    has_ana_paket
                    and k.get('kalem_id') == ana_paket_id
                    and (
                        k.get('kalem_turu') == KalemTuru.PAKET
                        or self._normalize_storage_kalem_turu(
                            k.get('paket_turu') or k.get('kalem_turu')
                        ) == self._normalize_storage_kalem_turu(
                            data.get('paket_turu', sozlesme.paket_turu)
                        )
                    )
                ):
                    continue
                k_fiyat = self._kalem_fiyat_from_payload(k)
                k_brut = k_fiyat['brut_tutar']

                raw_tur = k.get('paket_turu') or k.get('kalem_turu', KalemTuru.EK_HIZMET)
                storage_tur = self._normalize_storage_kalem_turu(raw_tur)
                SozlesmeKalemi.objects.create(
                    sozlesme=sozlesme,
                    kalem_turu=storage_tur,
                    kalem_id=k['kalem_id'],
                    kalem_adi=k['kalem_adi'],
                    brut_tutar=k_brut,
                    kdv_orani=k_fiyat['kdv_orani'],
                    kdv_tutari=k_fiyat['kdv_tutari'],
                    kdv_dahil_tutar=k_brut,
                    indirim_orani=k_fiyat['indirim_orani'],
                    indirim_tutari=k_fiyat['indirim_tutari'],
                    net_tutar=k_fiyat['net_tutar'],
                )
                toplam_brut += k_brut
                toplam_kdv += k_fiyat['kdv_tutari']
                toplam_indirim += k_fiyat['indirim_tutari']

            # Onaylı sözleşme seviyesi indirimlerini (SozlesmeIndirimi) koru
            onayli_sozlesme_indirim = int(self.indirim_repo.get_onaylanan_toplam(sozlesme.id) or 0)
            toplam_indirim += onayli_sozlesme_indirim
            net_tutar = max(0, toplam_brut - toplam_indirim)
            update_fields['brut_tutar'] = toplam_brut
            update_fields['kdv_tutari'] = toplam_kdv
            update_fields['kdv_dahil_tutar'] = toplam_brut
            update_fields['toplam_indirim_tutari'] = toplam_indirim
            update_fields['net_tutar'] = net_tutar
            if 'paket_id' in data:
                update_fields['paket_id'] = data.get('paket_id')
            if 'paket_turu' in data:
                update_fields['paket_turu'] = data.get('paket_turu')
            if 'paket_adi' in data:
                update_fields['paket_adi'] = data.get('paket_adi')

        # Fiyat güncelleme (kalemler yoksa, sadece brut_tutar değişmişse — Integer-Only)
        elif 'brut_tutar' in data:
            brut = int(data['brut_tutar'])
            kdv_orani = int(data.get('kdv_orani', sozlesme.kdv_orani))
            net, kdv = hesapla_kdv(brut, kdv_orani)
            update_fields['brut_tutar'] = brut
            update_fields['kdv_orani'] = kdv_orani
            update_fields['kdv_tutari'] = kdv
            update_fields['kdv_dahil_tutar'] = brut  # brut zaten KDV dahil
            update_fields['net_tutar'] = brut - sozlesme.toplam_indirim_tutari

        update_fields['versiyon'] = int(sozlesme.versiyon or 1) + 1
        if is_aktif:
            update_fields['revizyon_tarihi'] = timezone.now()

        sozlesme = self.repo.update(sozlesme, update_fields)

        # Taksit planını yalnız finansal sonuç/plan parametresi gerçekten değiştiğinde
        # veya istemci açıkça yeni bir plan istediğinde güncelle. Tam editörün aynı
        # kalem listesini tekrar göndermesi not/veli/yasal alan kaydında planı bozmaz.
        plan_changed = (
            eski_plan['net_tutar'] != int(sozlesme.net_tutar or 0)
            or eski_plan['odeme_turu'] != sozlesme.odeme_turu
            or eski_plan['taksit_sayisi'] != int(sozlesme.taksit_sayisi or 1)
            or eski_plan['ilk_odeme_tarihi'] != sozlesme.ilk_odeme_tarihi
            or eski_plan['taksit_periyodu'] != sozlesme.taksit_periyodu
        )
        explicit_plan = any(
            field in data
            for field in (
                'taksit_yontemi', 'pesinat', 'manuel_taksitler',
                'yuzde_dagilim', 'taksit_odeme_yontemleri',
            )
        )
        if plan_changed or explicit_plan:
            from apps.odeme_takip.domain.enums import TaksitDurum
            from apps.odeme_takip.domain.models import Taksit
            has_paid_taksit = Taksit.objects.filter(
                sozlesme=sozlesme,
                durum__in=[TaksitDurum.ODENDI, TaksitDurum.KISMI_ODENDI],
            ).exists()
            if is_aktif and has_paid_taksit:
                # Ödenmiş taksit varken kullanıcının tablosu yok sayılıp kalan
                # borç taksit_sayisi kadar YENİ eşit taksite bölünüyordu.
                yontem = data.get('taksit_yontemi') or 'esit'
                manuel = data.get('manuel_taksitler') or []
                if yontem == 'manuel' and manuel:
                    self.taksit_service.apply_plan_preserving_paid(sozlesme, manuel)
                elif yontem == 'yuzde' and data.get('yuzde_dagilim'):
                    raise ValueError(
                        'Ödemesi olan sözleşmede yüzde planı uygulanamaz. '
                        'Taksit tutarlarını satır satır girin.'
                    )
                else:
                    paid_count = Taksit.objects.filter(
                        sozlesme=sozlesme,
                        durum__in=[TaksitDurum.ODENDI, TaksitDurum.KISMI_ODENDI],
                    ).count()
                    remaining_count = max(1, int(sozlesme.taksit_sayisi or 1) - paid_count)
                    self.taksit_service.create_remaining_plan(
                        sozlesme=sozlesme,
                        taksit_sayisi=remaining_count,
                        ilk_odeme_tarihi=sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi,
                        periyot=sozlesme.taksit_periyodu,
                    )
                final_count = Taksit.objects.filter(sozlesme=sozlesme).exclude(
                    durum=TaksitDurum.IPTAL,
                ).count()
                if sozlesme.taksit_sayisi != final_count:
                    sozlesme.taksit_sayisi = final_count
                    sozlesme.save(update_fields=['taksit_sayisi', 'updated_at'])
                self._finalize_taksit_odeme_yontemleri(sozlesme, data)
            else:
                self._apply_taksit_plan(sozlesme, data)

        islem_turu = GecmisIslemTuru.REVIZYON if is_aktif else GecmisIslemTuru.GUNCELLEME
        self.gecmis_repo.create({
            'sozlesme': sozlesme,
            'islem_turu': islem_turu,
            'eski_deger': eski_deger,
            'yeni_deger': {
                'brut_tutar': sozlesme.brut_tutar,
                'kdv_orani': sozlesme.kdv_orani,
                'net_tutar': sozlesme.net_tutar,
                'versiyon': sozlesme.versiyon,
            },
            'aciklama': f'Sözleşme revize edildi (v{sozlesme.versiyon})' if is_aktif else 'Sözleşme güncellendi',
            'islem_yapan': user,
        })

        if kalemler_raw is not None:
            # Prefetch önbelleğini temizle ki özel ders ve kapsam analizi taze kalemleri okusun
            sozlesme.refresh_from_db()
            from apps.ozel_ders.services.sync_service import ensure_program_from_sozlesme
            ensure_program_from_sozlesme(sozlesme, user=user)
        if kapsam_izlenir:
            sozlesme.refresh_from_db()
            # Aynı kalem kümesiyle yeniden kaydetmek katalogdan yeni hak üretmez.
            # Sözleşmede düzenleme öncesinde koçluk yoksa (manuel/dış kaynaklı koç),
            # ilgisiz vade/kalem düzenlemesi mevcut koç atamasını düşürmez.
            self._sync_erisim(
                sozlesme,
                user=user,
                refresh_inclusions=eski_kapsam != self._kapsam_anahtari(sozlesme),
                preserve_coach_assignment=not had_contract_coaching_before,
            )

        return sozlesme, None

    # ─── DURUM DEĞİŞTİR (State Machine) ─
    def change_status(self, id, new_status, user=None, aciklama=''):
        if new_status == SozlesmeDurum.FESHEDILMIS:
            return None, {
                'error': 'Sözleşme feshi yalnızca fesih işlemi (Fesih ekranı / API) üzerinden yapılabilir.',
                'code': 'FESIH_SERVISI_GEREKLI',
            }

        with transaction.atomic():
            sozlesme = Sozlesme.objects.select_for_update().filter(pk=id).first()
            if not sozlesme:
                return None, {'error': 'Sözleşme bulunamadı'}

            eski_durum = sozlesme.durum

            if not SozlesmeDurum.gecis_izinli_mi(eski_durum, new_status):
                izinli = SozlesmeDurum.GECIS_KURALLARI.get(eski_durum, [])
                return None, {
                    'error': f'"{sozlesme.get_durum_display()}" durumundan '
                             f'"{dict(SozlesmeDurum.CHOICES).get(new_status, new_status)}" durumuna geçiş yapılamaz. '
                             f'İzin verilen geçişler: {", ".join(izinli) if izinli else "Yok"}'
                }

            if new_status == SozlesmeDurum.TAMAMLANDI:
                from apps.odeme_takip.domain.models import Taksit
                unpaid = Taksit.objects.filter(sozlesme=sozlesme).exclude(
                    durum__in=[TaksitDurum.ODENDI, TaksitDurum.IPTAL]
                ).exists()
                if unpaid:
                    return None, {
                        'error': 'Ödeme planı tamamlanmadan sözleşme "Tamamlandı" durumuna alınamaz. '
                                 'Lütfen önce tüm taksitlerin ödendiğinden emin olun.',
                        'code': 'ODEME_PLANI_TAMAMLANMADI',
                    }

            sozlesme.durum = new_status
            sozlesme.save(update_fields=['durum', 'updated_at'])

            if new_status == SozlesmeDurum.IPTAL:
                from apps.odeme_takip.domain.models import Taksit
                Taksit.objects.filter(
                    sozlesme=sozlesme,
                    durum__in=[TaksitDurum.BEKLEMEDE, TaksitDurum.GECIKTI],
                ).update(durum=TaksitDurum.IPTAL, kalan_tutar=0)
                for kismi in Taksit.objects.select_for_update().filter(
                    sozlesme=sozlesme,
                    durum=TaksitDurum.KISMI_ODENDI,
                ):
                    odenen = int(kismi.odenen_tutar or 0)
                    if odenen > 0:
                        kismi.tutar = odenen
                        kismi.kalan_tutar = 0
                        kismi.durum = TaksitDurum.ODENDI
                        kismi.save(update_fields=['tutar', 'kalan_tutar', 'durum', 'updated_at'])
                    else:
                        kismi.kalan_tutar = 0
                        kismi.durum = TaksitDurum.IPTAL
                        kismi.save(update_fields=['kalan_tutar', 'durum', 'updated_at'])

            self.gecmis_repo.create({
                'sozlesme': sozlesme,
                'islem_turu': GecmisIslemTuru.DURUM_DEGISIKLIGI,
                'eski_deger': {'durum': eski_durum},
                'yeni_deger': {'durum': new_status},
                'aciklama': aciklama or f'Durum değişikliği: {eski_durum} → {new_status}',
                'islem_yapan': user,
            })

            if new_status in (SozlesmeDurum.AKTIF, SozlesmeDurum.TAMAMLANDI, SozlesmeDurum.DONDURULMUS):
                # Taslaktan çıkış kapsamı ilk kez sabitler. Dondurma ve tamamlama
                # mevcut görüntüyü korur; dondurulmuş sözleşme hak vermeye devam eder.
                self._sync_erisim(
                    sozlesme,
                    user=user,
                    refresh_inclusions=eski_durum == SozlesmeDurum.TASLAK,
                    preserve_coach_assignment=eski_durum == SozlesmeDurum.TASLAK,
                )
            elif new_status == SozlesmeDurum.IPTAL:
                from apps.coaching.services.coach_student_visibility import (
                    release_student_after_contract_revoked,
                )
                release_student_after_contract_revoked(sozlesme.ogrenci_id, sozlesme)

        if eski_durum != SozlesmeDurum.AKTIF and new_status == SozlesmeDurum.AKTIF:
            sozlesme_id = sozlesme.pk

            def _notify_aktif():
                from apps.communication.application.integration_hooks import (
                    notify_kayit_sozlesme,
                    notify_ogrenci_hosgeldin,
                )
                notify_kayit_sozlesme(sozlesme_id)
                notify_ogrenci_hosgeldin(sozlesme_id)

            transaction.on_commit(_notify_aktif)

        return sozlesme, None

    def revert_last_status(self, id, user=None, aciklama=''):
        """Son durum değişikliğini geri al (yönetici)."""
        if not user or not (getattr(user, 'is_superuser', False) or getattr(user, 'is_staff', False)):
            return None, {'error': 'Durum geri alma için yönetici yetkisi gerekir'}

        from apps.odeme_takip.domain.models import SozlesmeFesih

        with transaction.atomic():
            sozlesme = Sozlesme.objects.select_for_update().filter(pk=id).first()
            if not sozlesme:
                return None, {'error': 'Sözleşme bulunamadı'}

            if (
                sozlesme.durum == SozlesmeDurum.FESHEDILMIS
                or SozlesmeFesih.objects.filter(sozlesme=sozlesme).exists()
            ):
                return None, {
                    'error': 'Feshedilmiş sözleşmenin durumu otomatik geri alınamaz.',
                }
            if sozlesme.durum == SozlesmeDurum.IPTAL:
                return None, {
                    'error': (
                        'İptal edilmiş sözleşmenin taksit ve erişim etkileri otomatik '
                        'geri kurulamadığı için durum geri alınamaz.'
                    ),
                    'code': 'IPTAL_GERI_ALINAMAZ',
                }

            last_change = self.gecmis_repo.get_by_sozlesme(id).filter(
                islem_turu=GecmisIslemTuru.DURUM_DEGISIKLIGI,
            ).first()

            if not last_change:
                return None, {'error': 'Geri alınacak durum değişikliği bulunamadı'}

            eski_durum = (last_change.eski_deger or {}).get('durum')
            yeni_durum = (last_change.yeni_deger or {}).get('durum')

            if not eski_durum:
                return None, {'error': 'Önceki durum kaydı bulunamadı'}

            if sozlesme.durum != yeni_durum:
                return None, {
                    'error': 'Sözleşme durumu son değişiklikten sonra güncellenmiş. Geri alma uygulanamaz.',
                }

            onceki = sozlesme.durum
            sozlesme.durum = eski_durum
            sozlesme.save(update_fields=['durum', 'updated_at'])

            self.gecmis_repo.create({
                'sozlesme': sozlesme,
                'islem_turu': GecmisIslemTuru.DURUM_DEGISIKLIGI,
                'eski_deger': {'durum': onceki},
                'yeni_deger': {'durum': eski_durum},
                'aciklama': aciklama or f'Durum geri alındı: {onceki} → {eski_durum}',
                'islem_yapan': user,
            })

            if eski_durum in (
                SozlesmeDurum.AKTIF,
                SozlesmeDurum.TAMAMLANDI,
                SozlesmeDurum.DONDURULMUS,
            ):
                self._sync_erisim(
                    sozlesme,
                    user=user,
                    refresh_inclusions=None,
                )
            elif eski_durum in (SozlesmeDurum.IPTAL, SozlesmeDurum.FESHEDILMIS):
                from apps.coaching.services.coach_student_visibility import (
                    release_student_after_contract_revoked,
                )
                release_student_after_contract_revoked(sozlesme.ogrenci_id, sozlesme)

        return sozlesme, None

    # ─── KALEM EKLE (Aktif sözleşmeye) ──
    def kalem_ekle(self, sozlesme_id, kalem_data, user=None):
        """Aktif sözleşmeye yeni kalem ekler — Integer-Only"""
        try:
            with transaction.atomic():
                sozlesme = Sozlesme.objects.select_for_update().filter(pk=sozlesme_id).first()
                if not sozlesme:
                    return None, {"error": "Sözleşme bulunamadı"}

                if sozlesme.durum not in [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF]:
                    return None, {"error": "Sadece taslak veya aktif sözleşmelere kalem eklenebilir"}

                tenant_err = self._validate_tenant_payload(
                    {'kalemler': [kalem_data]},
                    ogrenci_id=sozlesme.ogrenci_id,
                    kurum_id=sozlesme.kurum_id,
                    sube_id=sozlesme.sube_id,
                    egitim_yili_id=sozlesme.egitim_yili_id,
                )
                if tenant_err:
                    return None, {"error": tenant_err}

                return self._kalem_ekle_atomic(sozlesme, kalem_data, user)
        except ValueError as exc:
            return None, {"error": str(exc)}

    def _kalem_ekle_atomic(self, sozlesme, kalem_data, user=None):
        if sozlesme.durum not in [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF]:
            return None, {"error": "Sadece taslak veya aktif sözleşmelere kalem eklenebilir"}

        raw_turu = kalem_data.get("kalem_turu", KalemTuru.EK_HIZMET)
        storage_turu = self._normalize_storage_kalem_turu(raw_turu)
        kalem_id = kalem_data["kalem_id"]
        paket_kind = self._classify_kalem(
            type("Tmp", (), {"kalem_turu": storage_turu, "kalem_id": kalem_id})(),
            sozlesme,
        )

        force_ucretsiz = False

        # Grup dersi: aynı anda tek paket — değiştirme
        if paket_kind == PaketTuru.GRUP_DERSI:
            existing = self._find_singleton_kalem(sozlesme, PaketTuru.GRUP_DERSI)
            if (
                sozlesme.paket_id
                and sozlesme.paket_turu == PaketTuru.GRUP_DERSI
                and not existing
            ):
                if sozlesme.paket_id == kalem_id:
                    return None, {"error": "Bu grup dersi paketi zaten sözleşmede mevcut"}
                if not kalem_data.get("replace_confirmed"):
                    return None, {
                        "error": (
                            f'Mevcut grup dersi "{sozlesme.paket_adi}" kaldırılıp yeni paket eklenecek. '
                            "Onay için replace_confirmed gönderin."
                        ),
                        "code": "grup_degistirme_onayi_gerekli",
                        "mevcut_kalem_adi": sozlesme.paket_adi,
                    }
                sozlesme.paket_id = kalem_id
                sozlesme.paket_adi = kalem_data["kalem_adi"]
                sozlesme.paket_turu = PaketTuru.GRUP_DERSI
                sozlesme.save(update_fields=["paket_id", "paket_adi", "paket_turu", "updated_at"])
            elif existing:
                if existing.kalem_id == kalem_id:
                    return None, {"error": "Bu grup dersi paketi zaten sözleşmede mevcut"}
                if not kalem_data.get("replace_confirmed"):
                    return None, {
                        "error": (
                            f'Mevcut grup dersi "{existing.kalem_adi}" kaldırılıp yeni paket eklenecek. '
                            "Onay için replace_confirmed gönderin."
                        ),
                        "code": "grup_degistirme_onayi_gerekli",
                        "mevcut_kalem_adi": existing.kalem_adi,
                    }
                self._remove_kalem_internal(
                    sozlesme,
                    existing,
                    user,
                    f"Grup dersi değiştirildi: {existing.kalem_adi} → {kalem_data['kalem_adi']}",
                )
                if sozlesme.paket_turu == PaketTuru.GRUP_DERSI:
                    sozlesme.paket_id = kalem_id
                    sozlesme.paket_adi = kalem_data["kalem_adi"]
                    sozlesme.save(update_fields=["paket_id", "paket_adi", "updated_at"])

        # Deneme: aynı anda tek paket — ücretsiz durumu koru
        elif paket_kind == PaketTuru.DENEME:
            existing = self._find_singleton_kalem(sozlesme, PaketTuru.DENEME)
            if (
                sozlesme.paket_id
                and sozlesme.paket_turu == PaketTuru.DENEME
                and not existing
            ):
                if sozlesme.paket_id == kalem_id:
                    return None, {"error": "Bu deneme paketi zaten sözleşmede mevcut"}
                force_ucretsiz = self._deneme_net_tutar(sozlesme) == 0
                if not kalem_data.get("replace_confirmed"):
                    mesaj = (
                        f'Mevcut deneme paketi "{sozlesme.paket_adi}" kaldırılıp yeni paket eklenecek.'
                    )
                    if force_ucretsiz:
                        mesaj += " Yeni paket de ücretsiz uygulanacak."
                    mesaj += " Onay için replace_confirmed gönderin."
                    return None, {
                        "error": mesaj,
                        "code": "deneme_degistirme_onayi_gerekli",
                        "mevcut_kalem_adi": sozlesme.paket_adi,
                        "ucretsiz_korunacak": force_ucretsiz,
                    }
                sozlesme.paket_id = kalem_id
                sozlesme.paket_adi = kalem_data["kalem_adi"]
                sozlesme.paket_turu = PaketTuru.DENEME
                sozlesme.save(update_fields=["paket_id", "paket_adi", "paket_turu", "updated_at"])
            elif existing:
                if existing.kalem_id == kalem_id:
                    return None, {"error": "Bu deneme paketi zaten sözleşmede mevcut"}
                force_ucretsiz = (existing.net_tutar or 0) == 0
                if not kalem_data.get("replace_confirmed"):
                    mesaj = (
                        f'Mevcut deneme paketi "{existing.kalem_adi}" kaldırılıp yeni paket eklenecek.'
                    )
                    if force_ucretsiz:
                        mesaj += " Yeni paket de ücretsiz uygulanacak."
                    mesaj += " Onay için replace_confirmed gönderin."
                    return None, {
                        "error": mesaj,
                        "code": "deneme_degistirme_onayi_gerekli",
                        "mevcut_kalem_adi": existing.kalem_adi,
                        "ucretsiz_korunacak": force_ucretsiz,
                    }
                self._remove_kalem_internal(
                    sozlesme,
                    existing,
                    user,
                    f"Deneme paketi değiştirildi: {existing.kalem_adi} → {kalem_data['kalem_adi']}",
                )

        # Özel ders / premium / ek hizmet: aynı paket tekrar eklenemez
        elif paket_kind == PaketTuru.OZEL_DERS:
            for k in SozlesmeKalemi.objects.filter(sozlesme=sozlesme):
                if (
                    self._classify_kalem(k, sozlesme) == PaketTuru.OZEL_DERS
                    and k.kalem_id == kalem_id
                ):
                    return None, {"error": "Bu özel ders paketi zaten sözleşmede mevcut"}
        elif paket_kind == PaketTuru.PREMIUM:
            for k in SozlesmeKalemi.objects.filter(sozlesme=sozlesme):
                if (
                    self._classify_kalem(k, sozlesme) == PaketTuru.PREMIUM
                    and k.kalem_id == kalem_id
                ):
                    return None, {"error": "Bu premium paket zaten sözleşmede mevcut"}
        elif storage_turu in (KalemTuru.EK_HIZMET, KalemTuru.EK_HIZMET_SATISI):
            mevcut = SozlesmeKalemi.objects.filter(
                sozlesme=sozlesme,
                kalem_turu=storage_turu,
                kalem_id=kalem_id,
            ).exists()
            if mevcut:
                return None, {"error": "Bu ek hizmet zaten sözleşmede mevcut"}

        k_fiyat = self._kalem_fiyat_from_payload(kalem_data)
        if force_ucretsiz:
            k_fiyat = hesapla_kalem_fiyat(0, kalem_data.get("kdv_orani", 0) or 0, net_tutar=0)
        k_brut = k_fiyat["brut_tutar"]
        k_kalem_net = k_fiyat["net_tutar"]
        k_indirim = k_fiyat["indirim_tutari"]

        extra = self._kalem_totals_extra(sozlesme)
        eski_net = sozlesme.net_tutar

        kalem = SozlesmeKalemi.objects.create(
            sozlesme=sozlesme,
            kalem_turu=storage_turu,
            kalem_id=kalem_data["kalem_id"],
            kalem_adi=kalem_data["kalem_adi"],
            brut_tutar=k_brut,
            kdv_orani=k_fiyat["kdv_orani"],
            kdv_tutari=k_fiyat["kdv_tutari"],
            kdv_dahil_tutar=k_brut,
            indirim_orani=k_fiyat["indirim_orani"],
            indirim_tutari=k_indirim,
            net_tutar=k_kalem_net,
        )

        self._apply_totals_from_kalemler(sozlesme, extra)
        sozlesme.refresh_from_db()

        if sozlesme.durum == SozlesmeDurum.AKTIF:
            self._fark_dagit(sozlesme, sozlesme.net_tutar - eski_net)
        else:
            self.taksit_service.recreate_plan(
                sozlesme=sozlesme,
                taksit_sayisi=sozlesme.taksit_sayisi,
                ilk_odeme_tarihi=sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi,
                periyot=sozlesme.taksit_periyodu,
            )

        self._sync_ozel_ders_kalem(sozlesme, kalem, user=user)
        paket_kalemleri = {
            KalemTuru.PAKET, KalemTuru.GRUP_DERSI, KalemTuru.OZEL_DERS,
            KalemTuru.PREMIUM, KalemTuru.YAYIN, KalemTuru.DENEME,
        }
        # Kalem ekleme mevcut devam eden koç atamasını düşürmez
        self._sync_erisim(
            sozlesme,
            user=user,
            refresh_inclusions=storage_turu in paket_kalemleri,
            preserve_coach_assignment=True,
        )

        self.gecmis_repo.create(
            {
                "sozlesme": sozlesme,
                "islem_turu": GecmisIslemTuru.KALEM_EKLEME,
                "eski_deger": {"net_tutar": eski_net},
                "yeni_deger": {
                    "net_tutar": sozlesme.net_tutar,
                    "eklenen_kalem": kalem_data["kalem_adi"],
                    "kalem_tutar": k_kalem_net,
                },
                "aciklama": f'Kalem eklendi: {kalem_data["kalem_adi"]} (+{k_kalem_net} TL)',
                "islem_yapan": user,
            }
        )

        return kalem, None

    # ─── KALEM ÇIKAR ─────────────────────
    def kalem_cikar(self, kalem_id, user=None):
        """Sözleşmeden kalem çıkarır. Ana paket kalemi çıkarılamaz."""
        try:
            with transaction.atomic():
                try:
                    kalem = SozlesmeKalemi.objects.select_related('sozlesme').get(id=kalem_id)
                except SozlesmeKalemi.DoesNotExist:
                    return None, {'error': 'Kalem bulunamadı'}

                sozlesme = Sozlesme.objects.select_for_update().get(pk=kalem.sozlesme_id)

                if sozlesme.durum not in [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF]:
                    return None, {'error': 'Sadece taslak veya aktif sözleşmelerden kalem çıkarılabilir'}

                if kalem.kalem_turu == KalemTuru.PAKET:
                    return None, {'error': 'Ana paket kalemi çıkarılamaz'}

                return self._kalem_cikar_atomic(sozlesme, kalem, user)
        except ValueError as exc:
            return None, {'error': str(exc)}

    def _kalem_cikar_atomic(self, sozlesme, kalem, user=None):
        kalem_net = kalem.net_tutar
        kalem_adi = kalem.kalem_adi
        paket_kalemleri = {
            KalemTuru.PAKET, KalemTuru.GRUP_DERSI, KalemTuru.OZEL_DERS,
            KalemTuru.PREMIUM, KalemTuru.YAYIN, KalemTuru.DENEME,
        }
        kapsam_yenile = kalem.kalem_turu in paket_kalemleri
        eski_net = sozlesme.net_tutar
        extra = self._kalem_totals_extra(sozlesme)

        self._sync_ozel_ders_kalem(sozlesme, kalem, removed=True, user=user)
        kalem.delete()
        self._apply_totals_from_kalemler(sozlesme, extra)
        sozlesme.refresh_from_db(fields=['brut_tutar', 'kdv_tutari', 'kdv_dahil_tutar', 'toplam_indirim_tutari', 'net_tutar'])

        if sozlesme.durum == SozlesmeDurum.AKTIF:
            self._fark_dagit(sozlesme, sozlesme.net_tutar - eski_net)
        else:
            self.taksit_service.recreate_plan(
                sozlesme=sozlesme,
                taksit_sayisi=sozlesme.taksit_sayisi,
                ilk_odeme_tarihi=sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi,
                periyot=sozlesme.taksit_periyodu,
            )

        self.gecmis_repo.create({
            'sozlesme': sozlesme,
            'islem_turu': GecmisIslemTuru.KALEM_CIKARMA,
            'eski_deger': {'net_tutar': eski_net},
            'yeni_deger': {
                'net_tutar': sozlesme.net_tutar,
                'cikarilan_kalem': kalem_adi,
                'kalem_tutar': kalem_net,
            },
            'aciklama': f'Kalem çıkarıldı: {kalem_adi} (-{kalem_net} TL)',
            'islem_yapan': user,
        })

        # Çıkarılan kalemin öğrenci erişimi (OgrenciEgitimPaketi / OgrenciEkHizmet)
        # kapansın; aksi halde öğrenci listesi filtresi eski hizmeti bulmaya devam ediyordu.
        self._sync_erisim(sozlesme, user=user, refresh_inclusions=kapsam_yenile)

        return {'removed': True}, None

    # ─── FARK DAĞITIM (Kalan taksitlere) ─
    def _fark_dagit(self, sozlesme, fark_tutar):
        """Kalan ödenmemiş taksitlere farkı eşit dağıtır — Integer-Only"""
        from apps.odeme_takip.domain.models import Taksit
        from apps.odeme_takip.domain.enums import TaksitDurum

        if not fark_tutar:
            return

        kalan_taksitler = list(
            Taksit.objects.select_for_update().filter(
                sozlesme_id=sozlesme.id,
                durum__in=[TaksitDurum.BEKLEMEDE, TaksitDurum.GECIKTI, TaksitDurum.KISMI_ODENDI],
            ).order_by('taksit_no')
        )

        if not kalan_taksitler:
            return

        if fark_tutar < 0:
            kapasite = sum(max(0, (t.tutar or 0) - (t.odenen_tutar or 0)) for t in kalan_taksitler)
            if kapasite <= 0:
                return
            fark_tutar = max(fark_tutar, -kapasite)

        adet = len(kalan_taksitler)
        ek_per_taksit = fark_tutar // adet
        fark_kalan = fark_tutar - (ek_per_taksit * adet)

        for i, taksit in enumerate(kalan_taksitler):
            ek = ek_per_taksit
            if i == adet - 1:
                ek += fark_kalan

            odenen = taksit.odenen_tutar or 0
            yeni_tutar = max(odenen, (taksit.tutar or 0) + ek)
            taksit.tutar = yeni_tutar
            taksit.kalan_tutar = max(0, yeni_tutar - odenen)
            update_fields = ['tutar', 'kalan_tutar', 'updated_at']
            if taksit.kalan_tutar == 0 and odenen > 0 and taksit.durum != TaksitDurum.ODENDI:
                taksit.durum = TaksitDurum.ODENDI
                update_fields.append('durum')
            taksit.save(update_fields=update_fields)

        try:
            from apps.finans.application.cek_senet.cek_senet_service import CekSenetService
            CekSenetService().sync_sozlesme_plan(sozlesme)
        except Exception:
            logger.exception('Fark dağıtımı sonrası çek/senet plan senkronu başarısız (sozlesme=%s)', sozlesme.id)

    def _resolve_ogrenci_kayit_id(self, data):
        """Sözleşmeyi aynı yıl/şube kaydına bağlar — cari/ödeme yokluğu öğrenciyi gizlemesin."""
        kayit_id = data.get('ogrenci_kayit_id')
        if kayit_id:
            return kayit_id
        ogrenci_id = data.get('ogrenci_id')
        if not ogrenci_id:
            return None
        from apps.ogrenci.domain.models import OgrenciKayit
        qs = OgrenciKayit.objects.filter(
            ogrenci_id=ogrenci_id,
            aktif_mi=True,
        )
        if data.get('kurum_id'):
            qs = qs.filter(kurum_id=data['kurum_id'])
        if data.get('sube_id'):
            qs = qs.filter(sube_id=data['sube_id'])
        if data.get('egitim_yili_id'):
            qs = qs.filter(egitim_yili_id=data['egitim_yili_id'])
        kayit = qs.order_by('-id').first()
        return kayit.id if kayit else None

    # ─── SÖZLEŞME NO ÜRETİCİ ────────────
    def _generate_sozlesme_no(self, egitim_yili):
        """SZL-2526-0001 formatında otomatik no üret"""
        prefix = f"SZL-{str(egitim_yili.baslangic_yil)[-2:]}{str(egitim_yili.bitis_yil)[-2:]}"
        son_sira = self.repo.get_son_sira_no(egitim_yili)
        yeni_sira = son_sira + 1
        return f"{prefix}-{yeni_sira:04d}"

    # ─── VALIDASYON ──────────────────────
    def _validate_create(self, data):
        errors = {}
        if not data.get('ogrenci_id'):
            errors['ogrenci_id'] = 'Öğrenci seçilmedi'
        if not data.get('egitim_yili_id'):
            errors['egitim_yili_id'] = 'Eğitim yılı zorunlu'

        # Aynı öğrenci+eğitim yılında aktif sözleşme kontrolü
        if data.get('ogrenci_id') and data.get('egitim_yili_id'):
            from apps.odeme_takip.domain.enums import SozlesmeDurum
            aktif_durumlar = [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF, SozlesmeDurum.DONDURULMUS]
            mevcut = Sozlesme.objects.filter(
                ogrenci_id=data['ogrenci_id'],
                egitim_yili_id=data['egitim_yili_id'],
                durum__in=aktif_durumlar,
            ).first()
            if mevcut:
                errors['ogrenci_id'] = (
                    f'Bu öğrencinin bu eğitim yılında zaten bir sözleşmesi var '
                    f'({mevcut.sozlesme_no}). Mevcut sözleşme üzerinden devam edin.'
                )
                # İstemci mevcut sözleşmeye yönlenebilsin (çift tıklama / yarım UI yanıtı)
                errors['existing_id'] = mevcut.id
        if not data.get('kurum_id'):
            errors['kurum_id'] = 'Kurum zorunlu'
        if not data.get('sube_id'):
            errors['sube_id'] = 'Şube zorunlu'
        if not data.get('baslangic_tarihi'):
            errors['baslangic_tarihi'] = 'Başlangıç tarihi zorunlu'
        if not data.get('bitis_tarihi'):
            errors['bitis_tarihi'] = 'Bitiş tarihi zorunlu'
        elif data.get('baslangic_tarihi') and data.get('bitis_tarihi'):
            if str(data['bitis_tarihi']) < str(data['baslangic_tarihi']):
                errors['bitis_tarihi'] = 'Bitiş tarihi başlangıçtan önce olamaz'
        # paket_turu/paket_id/paket_adi: sadece ek hizmetlerle de sözleşme yapılabilir
        has_paket = bool(data.get('paket_id'))
        has_kalemler = bool(data.get('kalemler'))
        if not has_paket and not has_kalemler:
            errors['paket_id'] = 'En az bir paket veya ek hizmet seçilmeli'
        brut = data.get('brut_tutar')
        if brut is None:
            errors['brut_tutar'] = 'Brüt tutar zorunlu'
        elif int(brut) < 0:
            errors['brut_tutar'] = 'Brüt tutar 0 veya üstü olmalı'
        mali_hesap_id = data.get('mali_hesap_id')
        sube_id = data.get('sube_id')
        if mali_hesap_id and sube_id:
            from apps.finans.domain.financial_account import MaliHesap
            if not MaliHesap.objects.filter(
                id=mali_hesap_id, sube_id=sube_id, aktif_mi=True, silindi_mi=False,
            ).exists():
                errors['mali_hesap_id'] = 'Seçilen mali hesap bu şubeye ait değil'

        from apps.odeme_takip.domain.enums import OdemeTuru

        if data.get('odeme_turu') == OdemeTuru.CEK_SENET:
            if data.get('mali_hesap_id') or data.get('odeme_yontemi_id'):
                errors['odeme_turu'] = 'Çek/senet sözleşmesinde üst düzey mali hesap ve ödeme yöntemi kullanılmaz'
        elif (
            data.get('odeme_turu') in (OdemeTuru.PESIN, OdemeTuru.TAKSITLI)
            and not data.get('odeme_yontemi_id')
        ):
            errors['odeme_yontemi_id'] = 'Ödeme yöntemi zorunludur'
        return errors if errors else None
