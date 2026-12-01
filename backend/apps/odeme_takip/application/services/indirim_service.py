"""
İndirim Service
İş kuralları: indirim ekleme, onay mekanizması, otomatik onay eşiği, net tutar yeniden hesaplama
"""
from django.db import transaction

from apps.odeme_takip.domain.enums import (
    OnayDurum, GecmisIslemTuru, SozlesmeDurum,
)
from apps.odeme_takip.infrastructure.repositories.sozlesme_repository import (
    SozlesmeIndirimiRepository, SozlesmeGecmisiRepository,
)


class IndirimService:

    def __init__(self):
        self.repo = SozlesmeIndirimiRepository()
        self.gecmis_repo = SozlesmeGecmisiRepository()

    def get_by_sozlesme(self, sozlesme_id):
        return self.repo.get_by_sozlesme(sozlesme_id)

    @transaction.atomic
    def add_discount(self, sozlesme_id, data, user=None):
        """
        Sözleşmeye indirim ekle.
        max_oran kontrolü → otomatik onay / onay beklemede

        data: {
            indirim_turu_id, oran, tutar, aciklama
        }
        """
        from apps.odeme_takip.domain.models import Sozlesme, IndirimTuru

        sozlesme = Sozlesme.objects.select_for_update().filter(id=sozlesme_id).first()
        if not sozlesme:
            return None, {'error': 'Sözleşme bulunamadı'}

        if sozlesme.durum not in [SozlesmeDurum.TASLAK, SozlesmeDurum.AKTIF]:
            return None, {'error': 'Bu statüdeki sözleşmeye indirim eklenemez'}

        indirim_turu_id = data.get('indirim_turu_id')
        if not indirim_turu_id:
            return None, {'error': 'İndirim türü seçilmedi'}

        try:
            indirim_turu = IndirimTuru.objects.get(id=indirim_turu_id)
        except IndirimTuru.DoesNotExist:
            return None, {'error': 'İndirim türü bulunamadı'}

        if indirim_turu.kurum_id and sozlesme.kurum_id and int(indirim_turu.kurum_id) != int(sozlesme.kurum_id):
            return None, {'error': 'İndirim türü bu kuruma ait değil'}
        if indirim_turu.sube_id and sozlesme.sube_id and int(indirim_turu.sube_id) != int(sozlesme.sube_id):
            return None, {'error': 'İndirim türü bu şubeye ait değil'}

        oran = int(data.get('oran', 0) or 0)
        tutar = int(data.get('tutar', 0) or 0)

        # Oran veya tutar kontrolü
        if oran <= 0 and tutar <= 0:
            return None, {'error': 'Oran veya tutar belirtilmeli'}

        # Orandan tutar hesapla (oran girilmişse); tutar girilmişse efektif oran hesapla
        if oran > 0:
            if indirim_turu.max_oran and oran > indirim_turu.max_oran:
                return None, {
                    'error': f'Bu indirim türünde maksimum oran %{indirim_turu.max_oran}\'dir'
                }
            tutar = round(sozlesme.brut_tutar * oran / 100)
            efektif_oran = float(oran)
        else:
            efektif_oran = (
                (tutar * 100.0 / sozlesme.brut_tutar)
                if (sozlesme.brut_tutar or 0) > 0
                else 100.0
            )
            if indirim_turu.max_oran and efektif_oran > indirim_turu.max_oran:
                return None, {
                    'error': f'Girilen tutar bu indirim türünün maksimum oranını (%{indirim_turu.max_oran}) aşıyor'
                }

        # Otomatik onay mı yoksa onay beklemede mi?
        onay_durumu = OnayDurum.ONAYLANDI  # varsayılan: otomatik onay

        if indirim_turu.onay_gerektiren_oran and efektif_oran >= indirim_turu.onay_gerektiren_oran:
            onay_durumu = OnayDurum.BEKLEMEDE

        indirim = self.repo.create({
            'sozlesme': sozlesme,
            'indirim_turu': indirim_turu,
            'indirim_orani': oran,
            'indirim_tutari': tutar,
            'onay_durumu': onay_durumu,
            'olusturan': user,
            'aciklama': data.get('aciklama', ''),
            'onaylayan': user if onay_durumu == OnayDurum.ONAYLANDI else None,
        })

        # Onaylandıysa net tutarı ve taksitleri güncelle
        if onay_durumu == OnayDurum.ONAYLANDI:
            self._recalculate_net(sozlesme)

        # Audit
        self.gecmis_repo.create({
            'sozlesme': sozlesme,
            'islem_turu': GecmisIslemTuru.INDIRIM,
            'yeni_deger': {
                'turu': indirim_turu.ad,
                'oran': str(oran),
                'tutar': str(tutar),
                'onay_durumu': onay_durumu,
            },
            'aciklama': f'İndirim eklendi: {indirim_turu.ad} — {tutar} TL'
                        + (f' (Onay bekliyor)' if onay_durumu == OnayDurum.BEKLEMEDE else ''),
            'islem_yapan': user,
        })

        return indirim, None

    @transaction.atomic
    def approve(self, indirim_id, user=None):
        """İndirimi onayla"""
        from apps.odeme_takip.domain.models import Sozlesme, SozlesmeIndirimi

        indirim = (
            SozlesmeIndirimi.objects.select_for_update()
            .select_related('indirim_turu')
            .filter(pk=indirim_id)
            .first()
        )
        if not indirim:
            return None, {'error': 'İndirim bulunamadı'}

        sozlesme = Sozlesme.objects.select_for_update().get(pk=indirim.sozlesme_id)

        if indirim.onay_durumu != OnayDurum.BEKLEMEDE:
            return None, {'error': 'Bu indirim onay beklemede değil'}

        indirim.onay_durumu = OnayDurum.ONAYLANDI
        indirim.onaylayan = user
        indirim.save(update_fields=['onay_durumu', 'onaylayan'])

        # Net tutarı ve kalan taksitleri güncelle
        self._recalculate_net(sozlesme)

        # Audit
        self.gecmis_repo.create({
            'sozlesme': sozlesme,
            'islem_turu': GecmisIslemTuru.INDIRIM,
            'yeni_deger': {'indirim_id': indirim.id, 'onay_durumu': 'onaylandi'},
            'aciklama': f'İndirim onaylandı: {indirim.indirim_turu.ad} — {indirim.indirim_tutari} TL',
            'islem_yapan': user,
        })

        return indirim, None

    @transaction.atomic
    def reject(self, indirim_id, neden='', user=None):
        """İndirimi reddet"""
        from apps.odeme_takip.domain.models import SozlesmeIndirimi

        indirim = (
            SozlesmeIndirimi.objects.select_for_update()
            .select_related('sozlesme', 'indirim_turu')
            .filter(pk=indirim_id)
            .first()
        )
        if not indirim:
            return None, {'error': 'İndirim bulunamadı'}

        if indirim.onay_durumu != OnayDurum.BEKLEMEDE:
            return None, {'error': 'Bu indirim onay beklemede değil'}

        indirim.onay_durumu = OnayDurum.REDDEDILDI
        indirim.save(update_fields=['onay_durumu'])

        # Audit
        self.gecmis_repo.create({
            'sozlesme': indirim.sozlesme,
            'islem_turu': GecmisIslemTuru.INDIRIM,
            'yeni_deger': {
                'indirim_id': indirim.id,
                'onay_durumu': 'reddedildi',
                'neden': neden,
            },
            'aciklama': f'İndirim reddedildi: {indirim.indirim_turu.ad} — Neden: {neden}',
            'islem_yapan': user,
        })

        return indirim, None

    def _recalculate_net(self, sozlesme):
        """Onaylanan sözleşme indirimleri + kalem indirimleri → net tutar ve taksitleri güncelle"""
        from apps.odeme_takip.domain.models import SozlesmeKalemi

        eski_net = int(sozlesme.net_tutar or 0)
        sozlesme_indirim = int(self.repo.get_onaylanan_toplam(sozlesme.id) or 0)
        kalem_indirim = sum(
            int(k.indirim_tutari or 0)
            for k in SozlesmeKalemi.objects.filter(sozlesme=sozlesme)
        )
        toplam = sozlesme_indirim + kalem_indirim
        yeni_net = max(0, int(sozlesme.kdv_dahil_tutar or 0) - toplam)
        sozlesme.toplam_indirim_tutari = toplam
        sozlesme.net_tutar = yeni_net
        sozlesme.save(update_fields=['toplam_indirim_tutari', 'net_tutar', 'updated_at'])

        fark = yeni_net - eski_net
        if not fark:
            return
        if sozlesme.durum == SozlesmeDurum.TASLAK:
            from apps.odeme_takip.application.services.taksit_service import TaksitService
            TaksitService().recreate_plan(
                sozlesme=sozlesme,
                taksit_sayisi=sozlesme.taksit_sayisi or 1,
                ilk_odeme_tarihi=sozlesme.ilk_odeme_tarihi or sozlesme.baslangic_tarihi,
                periyot=sozlesme.taksit_periyodu,
            )
        elif sozlesme.durum in (SozlesmeDurum.AKTIF, SozlesmeDurum.DONDURULMUS):
            from apps.odeme_takip.application.services.sozlesme_service import SozlesmeService
            SozlesmeService()._fark_dagit(sozlesme, fark)
