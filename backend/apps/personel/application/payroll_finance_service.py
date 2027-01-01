"""
Bordro ve Avans Ödemeleri — Finans Model A Entegrasyon Servisi.

Kurallar:
- Şube bazında tek "Personel Maaşları" gider carisi (hesap_kodu='PERSONEL_MAAS') kullanılır.
- Cari provision sırasında Sube satırı select_for_update() ile kilitlenir.
- Bordro ödemesinde yalnızca net_hakedis (brüt - avans - kesintiler) düşülür; KDV muaf (0).
- Avans verilirken toplam nakit çıkışı (taksitli avansta ana tutar) tek GiderKaydi olarak düşülür
  ve tüm mahsup taksitleri bu tek finans_gider kaydına bağlanır.
- Tek bordro veya avans birden fazla MaliHesap + OdemeYontemi satırıyla bölünerek ödenebilir.
- Tüm finans adımları GiderService.create + GiderOdemeService.odeme_yap üzerinden geçer;
  her adım FinansAuditService ile loglanır.
- Toplu bordro ödemesi hepsi-ya-da-hiçbiri (tek @transaction.atomic) olarak çalışır.
- İptal yalnız bu servis üzerinden yapılır: tüm ödemeler terslenir, gider iptal edilir,
  bordro ONAYLANDI durumuna (veya avans grubu silinip bordro avansı senkronuna) döner.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import uuid

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.finans.application.finans_v2.audit import FinansAuditService
from apps.finans.application.gider_odeme_service import GiderOdemeService
from apps.finans.application.gider_service import GiderService
from apps.finans.application.tenant_validation import validate_finans_links
from apps.finans.constants.account_types import MaliHesapTipi
from apps.finans.constants.cari_types import CariHesapTuru
from apps.finans.constants.gider_types import GiderDurum, OdemeDurum
from apps.finans.constants.payment_types import OdemeYontemiTipi
from apps.finans.domain.cari_hesap import CariHesap
from apps.finans.domain.financial_account import MaliHesap
from apps.finans.domain.payment_method import OdemeYontemi
from apps.finans.domain.finans_islem_log import FinansEylem, FinansModul
from apps.finans.domain.gider_kategorisi import GiderKategorisi
from apps.personel.domain.sozlesme_models import (
    AvansKaydi,
    AylikHakedis,
    HakedisDurumu,
    PersonelSozlesme,
)
from apps.sube.domain.models import Sube
from apps.personel.application.payroll_audit import (
    BordroIslemTuru,
    log_bordro_islemi,
    snapshot as _bordro_snapshot,
)
from shared.permissions import user_has_any_permission, user_has_module_permission

PERSONEL_MAAS_CARI_KODU = 'PERSONEL_MAAS'
PERSONEL_MAAS_CARI_UNVAN = 'Personel Maaşları'
PERSONEL_MAAS_KATEGORI_ADI = 'Personel Maaşları'
_ZERO = Decimal('0.00')
_Q2 = Decimal('0.01')


def is_model_a_enabled() -> bool:
    return bool(getattr(settings, 'PERSONEL_BORDRO_FINANS_MODELA_ENABLED', False))


def _hesap_turu_ad(tip: str) -> str:
    from apps.finans.constants.account_types import MaliHesapTipi

    return dict(MaliHesapTipi.CHOICES).get(tip or '', '')


def _odeme_hesap_satiri(hesap, yontem, tutar) -> dict:
    return {
        'hesap_ad': hesap.ad if hesap is not None else '',
        'hesap_turu': getattr(hesap, 'tip', '') or '',
        'hesap_turu_ad': _hesap_turu_ad(getattr(hesap, 'tip', '') or ''),
        'yontem_ad': yontem.ad if yontem is not None else '',
        'tutar': float(tutar or 0),
    }


def load_odeme_hesaplari(hakedisler) -> dict[int, list[dict]]:
    """Bordronun düştüğü banka, kasa veya POS satırları.

    Gerçekleşen gider ödemesi varsa o hesaplar döner. Ödeme satırı yoksa
    gider belgesindeki hesap kullanılır. Finans kaydı olmayan bordro boş kalır.
    """
    from apps.finans.constants.gider_types import OdemeDurum
    from apps.finans.domain.gider_kaydi import GiderKaydi
    from apps.finans.domain.gider_odeme import GiderOdeme
    from apps.finans.domain.islem_masrafi import (
        IslemMasrafi,
        IslemMasrafiDurum,
        IslemMasrafiKaynakTipi,
    )

    sonuc = {h.pk: [] for h in hakedisler}
    gider_sahipleri: dict[int, list[int]] = {}
    for hakedis in hakedisler:
        if hakedis.finans_gider_id:
            gider_sahipleri.setdefault(hakedis.finans_gider_id, []).append(hakedis.pk)
    if not gider_sahipleri:
        return sonuc

    odemesi_olan = set()
    odemeler = list(
        GiderOdeme.objects.filter(
            gider_kaydi_id__in=gider_sahipleri,
            durum=OdemeDurum.TAMAMLANDI,
        )
        .select_related('mali_hesap', 'odeme_yontemi')
        .order_by('pk')
    )
    odeme_ids = [o.pk for o in odemeler]
    masraf_by_odeme: dict[int, Decimal] = {}
    if odeme_ids:
        for m in IslemMasrafi.objects.filter(
            kaynak_tip=IslemMasrafiKaynakTipi.GIDER_ODEME,
            kaynak_id__in=odeme_ids,
            durum=IslemMasrafiDurum.AKTIF,
        ).only('kaynak_id', 'kesinti_tutar'):
            masraf_by_odeme[m.kaynak_id] = masraf_by_odeme.get(m.kaynak_id, _ZERO) + Decimal(m.kesinti_tutar or _ZERO)

    for odeme in odemeler:
        odemesi_olan.add(odeme.gider_kaydi_id)
        satir = _odeme_hesap_satiri(odeme.mali_hesap, odeme.odeme_yontemi, odeme.tutar)
        masraf_toplam = masraf_by_odeme.get(odeme.pk, _ZERO)
        if masraf_toplam > _ZERO:
            satir = {**satir, 'islem_masrafi_toplam': float(masraf_toplam.quantize(_Q2, rounding=ROUND_HALF_UP))}
        for hakedis_id in gider_sahipleri[odeme.gider_kaydi_id]:
            sonuc[hakedis_id].append(satir)

    eksik = [gid for gid in gider_sahipleri if gid not in odemesi_olan]
    if eksik:
        giderler = GiderKaydi.objects.filter(pk__in=eksik).select_related('mali_hesap', 'odeme_yontemi')
        for gider in giderler:
            if not gider.mali_hesap_id and not gider.odeme_yontemi_id:
                continue
            satir = _odeme_hesap_satiri(gider.mali_hesap, gider.odeme_yontemi, gider.net_tutar)
            for hakedis_id in gider_sahipleri[gider.pk]:
                sonuc[hakedis_id].append(satir)
    return sonuc


def _parse_date(val, field_label='Tarih') -> date:
    if isinstance(val, date):
        parsed = val
        if parsed > timezone.localdate():
            raise ValueError(f'{field_label} gelecekte olamaz.')
        return parsed
    if not val:
        raise ValueError(f'{field_label} zorunludur.')
    try:
        parsed = date.fromisoformat(str(val).strip())
    except ValueError as exc:
        raise ValueError(f'{field_label} geçersiz (YYYY-AA-GG bekleniyor).') from exc
    if parsed > timezone.localdate():
        raise ValueError(f'{field_label} gelecekte olamaz.')
    return parsed


def _parse_money(val, field_label='Tutar') -> Decimal:
    try:
        d = Decimal(str(val)).quantize(_Q2, rounding=ROUND_HALF_UP)
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError(f'{field_label} geçersiz.') from exc
    return d


def _flatten_errors(err) -> str:
    if isinstance(err, dict):
        parts = []
        for v in err.values():
            if isinstance(v, (list, tuple)):
                parts.extend(str(x) for x in v)
            else:
                parts.append(str(v))
        return ' '.join(p for p in parts if p) or 'Finans işlemi başarısız.'
    return str(err or 'Finans işlemi başarısız.')


def get_or_create_personel_maas_cari(kurum_id: int, sube_id: int) -> CariHesap:
    """
    Şube için deterministik "Personel Maaşları" gider carisini döner; yoksa oluşturur.
    Eşzamanlı çift oluşumu engellemek için Sube satırını transaction içinde kilitler.
    """
    Sube.objects.select_for_update().get(pk=sube_id, kurum_id=kurum_id)
    matches = list(
        CariHesap.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            hesap_kodu=PERSONEL_MAAS_CARI_KODU,
            aktif_mi=True,
        ).order_by('pk')[:2]
    )
    if len(matches) > 1:
        raise ValueError(
            'Seçili şubede birden fazla "PERSONEL_MAAS" cari hesabı bulundu. '
            'Lütfen finans cari kayıtlarını düzenleyiniz.'
        )
    if len(matches) == 1:
        return matches[0]
    return CariHesap.objects.create(
        kurum_id=kurum_id,
        sube_id=sube_id,
        unvan=PERSONEL_MAAS_CARI_UNVAN,
        kisa_ad=PERSONEL_MAAS_CARI_UNVAN,
        hesap_turu=CariHesapTuru.GIDER_HESABI,
        hesap_kodu=PERSONEL_MAAS_CARI_KODU,
        aktif_mi=True,
    )


def _validate_category_and_cari(
    gider_kategorisi_id, cari: CariHesap, *, kurum_id: int, sube_id: int,
) -> GiderKategorisi:
    if not gider_kategorisi_id:
        raise ValueError('Gider kategorisi seçimi zorunludur.')
    category = GiderKategorisi.objects.filter(
        pk=gider_kategorisi_id,
        kurum_id=kurum_id,
        sube_id=sube_id,
        aktif_mi=True,
    ).first()
    if not category:
        raise ValueError('Gider kategorisi seçili şubeye ait ve aktif olmalıdır.')

    link_err = validate_finans_links(
        kurum_id=kurum_id,
        sube_id=sube_id,
        cari_hesap_id=cari.pk,
    )
    if link_err:
        raise ValueError(_flatten_errors(link_err))

    if cari.gider_kategorileri.exists() and not cari.gider_kategorileri.filter(pk=category.pk).exists():
        raise ValueError(
            f'Seçilen gider kategorisi ({category.ad}) "{cari.unvan}" carisine tanımlı kategoriler arasında değil.'
        )
    return category


def _validate_and_normalize_odemeler(
    odemeler, expected_total: Decimal, *, kurum_id: int, sube_id: int,
) -> list[dict]:
    if not isinstance(odemeler, list) or len(odemeler) == 0:
        raise ValueError('En az bir ödeme satırı (mali hesap, ödeme yöntemi ve tutar) girilmelidir.')

    normalized = []
    running_total = _ZERO
    for idx, raw in enumerate(odemeler, start=1):
        if not isinstance(raw, dict):
            raise ValueError(f'{idx}. ödeme satırı geçersiz.')
        mali_hesap_id = raw.get('mali_hesap_id')
        odeme_yontemi_id = raw.get('odeme_yontemi_id')
        if not mali_hesap_id:
            raise ValueError(f'{idx}. ödeme satırında mali hesap zorunludur.')
        if not odeme_yontemi_id:
            raise ValueError(f'{idx}. ödeme satırında ödeme yöntemi zorunludur.')
        tutar = _parse_money(raw.get('tutar'), f'{idx}. ödeme tutarı')
        if tutar <= _ZERO:
            raise ValueError(f'{idx}. ödeme tutarı 0\'dan büyük olmalıdır.')

        link_err = validate_finans_links(
            kurum_id=kurum_id,
            sube_id=sube_id,
            mali_hesap_id=mali_hesap_id,
            odeme_yontemi_id=odeme_yontemi_id,
            match_payment_account=True,
        )
        if link_err:
            raise ValueError(f'{idx}. ödeme satırı: {_flatten_errors(link_err)}')
        hesap = MaliHesap.objects.filter(pk=mali_hesap_id).only('tip').first()
        yontem = OdemeYontemi.objects.filter(pk=odeme_yontemi_id).only('tip').first()
        allowed = {
            MaliHesapTipi.KASA: {OdemeYontemiTipi.NAKIT},
            MaliHesapTipi.BANKA: {OdemeYontemiTipi.HAVALE_EFT},
            MaliHesapTipi.POS: {OdemeYontemiTipi.POS},
        }
        method_labels = {
            MaliHesapTipi.KASA: 'Nakit',
            MaliHesapTipi.BANKA: 'Havale / EFT',
            MaliHesapTipi.POS: 'POS',
        }
        if not hesap or hesap.tip not in allowed:
            raise ValueError(
                f'{idx}. ödeme satırı: Maaş ve avans yalnız kasa, banka veya POS hesabından ödenebilir.'
            )
        if not yontem or yontem.tip not in allowed[hesap.tip]:
            raise ValueError(
                f'{idx}. ödeme satırı: Seçilen hesap için ödeme yöntemi {method_labels[hesap.tip]} olmalıdır.'
            )

        from apps.finans.application.islem_masrafi_service import IslemMasrafiService

        raw_masraflar = []
        if isinstance(raw.get('masraflar'), list):
            raw_masraflar.extend(raw['masraflar'])
        elif raw.get('islem_masrafi') or raw.get('kesinti_tutar') not in (None, '', 0, '0'):
            raw_masraflar.append(raw.get('islem_masrafi') or raw)

        normalized_masraflar = []
        for m_idx, raw_fee in enumerate(raw_masraflar, start=1):
            if not isinstance(raw_fee, dict):
                raise ValueError(f'{idx}. ödeme satırı {m_idx}. masraf bilgisi geçersiz.')
            masraf_turu_id = raw_fee.get('masraf_turu_id')
            if masraf_turu_id not in (None, '', 0, '0'):
                from apps.finans.domain.finansman_tanimlari import MasrafTuru

                try:
                    masraf_turu_id = int(masraf_turu_id)
                except (TypeError, ValueError) as exc:
                    raise ValueError(
                        f'{idx}. ödeme satırı {m_idx}. masraf türü geçersiz.'
                    ) from exc
                if not MasrafTuru.objects.filter(
                    pk=masraf_turu_id,
                    kurum_id=kurum_id,
                    aktif_mi=True,
                ).exists():
                    raise ValueError(
                        f'{idx}. ödeme satırı {m_idx}. masraf türü seçili kuruma ait veya aktif değil.'
                    )
            fee_raw_tutar = raw_fee.get('kesinti_tutar')
            if fee_raw_tutar in (None, '', 0, '0', '0.00'):
                continue
            try:
                fee_dec = Decimal(str(fee_raw_tutar).replace(',', '.').strip())
            except (InvalidOperation, TypeError, ValueError) as exc:
                raise ValueError(f'{idx}. ödeme satırı {m_idx}. masraf tutarı geçersiz.') from exc
            if fee_dec < _ZERO:
                raise ValueError(f'{idx}. ödeme satırı {m_idx}. masraf tutarı negatif olamaz.')
            if fee_dec == _ZERO:
                continue
            extracted = IslemMasrafiService.extract_from_data({
                'masraf_turu_id': masraf_turu_id,
                'kesinti_turu': raw_fee.get('kesinti_turu'),
                'kesinti_tutar': fee_dec.quantize(_Q2, rounding=ROUND_HALF_UP),
                'kesinti_aciklama': (raw_fee.get('kesinti_aciklama') or '').strip(),
            })
            if not extracted:
                continue
            if extracted.get('error'):
                raise ValueError(f'{idx}. ödeme satırı: {extracted["error"]}')
            fee_err = IslemMasrafiService.validate_for_payment(yontem.tip, hesap.tip, extracted)
            if fee_err:
                raise ValueError(f'{idx}. ödeme satırı: {fee_err}')
            normalized_masraflar.append(extracted)

        running_total += tutar
        normalized.append({
            'mali_hesap_id': int(mali_hesap_id),
            'odeme_yontemi_id': int(odeme_yontemi_id),
            'tutar': tutar,
            'aciklama': (raw.get('aciklama') or '').strip(),
            'masraflar': normalized_masraflar,
        })

    expected_q = expected_total.quantize(_Q2, rounding=ROUND_HALF_UP)
    if running_total != expected_q:
        raise ValueError(
            f'Ödeme satırları toplamı ({running_total} ₺) ödenecek tutara ({expected_q} ₺) eşit olmalıdır.'
        )
    return normalized


def _create_and_pay_gider(
    *,
    kurum_id: int,
    sube_id: int,
    egitim_yili_id: int | None,
    cari: CariHesap,
    category: GiderKategorisi,
    tutar: Decimal,
    odeme_tarihi: date,
    aciklama: str,
    odemeler: list[dict],
    user=None,
    ip_adresi=None,
    audit_extra: dict | None = None,
):
    gider_svc = GiderService()
    odeme_svc = GiderOdemeService()

    first = odemeler[0]
    gider_payload = {
        'kurum_id': kurum_id,
        'sube_id': sube_id,
        'egitim_yili_id': egitim_yili_id,
        'cari_hesap_id': cari.pk,
        'gider_kategorisi_id': category.pk,
        'mali_hesap_id': first['mali_hesap_id'],
        'odeme_yontemi_id': first['odeme_yontemi_id'],
        'fatura_tarihi': odeme_tarihi,
        'vade_tarihi': odeme_tarihi,
        'brut_tutar': tutar,
        'kdv_orani': 0,
        'kdv_mod': 'muaf',
        'taksit_sayisi': 1,
        'aciklama': aciklama,
        'olusturan': user if (user and getattr(user, 'is_authenticated', False)) else None,
    }
    gider, err = gider_svc.create(gider_payload)
    if err:
        raise ValueError(_flatten_errors(err))

    FinansAuditService.log(
        kurum_id=kurum_id,
        sube_id=sube_id,
        modul=FinansModul.GIDER,
        eylem=FinansEylem.OLUSTUR,
        kayit_tip='GiderKaydi',
        kayit_id=gider.pk,
        aciklama=aciklama,
        tutar=gider.net_tutar,
        detay=audit_extra,
        kullanici=user,
        ip_adresi=ip_adresi,
    )

    ilk_taksit = gider.taksitler.order_by('taksit_no').first()
    created_payments = []
    from apps.finans.application.islem_masrafi_service import IslemMasrafiService
    from apps.finans.domain.islem_masrafi import IslemMasrafiKaynakTipi

    masraf_svc = IslemMasrafiService()
    islem_yapan = user if (user and getattr(user, 'is_authenticated', False)) else None

    for line in odemeler:
        line_note = line['aciklama'] or aciklama
        line_masraflar = list(line.get('masraflar') or [])
        odeme_payload = {
            'gider_kaydi_id': gider.pk,
            'gider_taksit_id': ilk_taksit.pk if ilk_taksit else None,
            'mali_hesap_id': line['mali_hesap_id'],
            'odeme_yontemi_id': line['odeme_yontemi_id'],
            'tutar': line['tutar'],
            'odeme_tarihi': odeme_tarihi,
            'aciklama': line_note,
            'islem_yapan': islem_yapan,
            'bakiyeden_mahsup': False,
        }
        if line_masraflar:
            odeme_payload['islem_masrafi'] = line_masraflar[0]

        odeme, od_err = odeme_svc.odeme_yap(odeme_payload)
        if od_err:
            raise ValueError(_flatten_errors(od_err))

        for extra_fee in line_masraflar[1:]:
            _, fee_err = masraf_svc.olustur(
                kaynak_tip=IslemMasrafiKaynakTipi.GIDER_ODEME,
                kaynak_id=odeme.pk,
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
                mali_hesap_id=line['mali_hesap_id'],
                odeme_yontemi_id=line['odeme_yontemi_id'],
                islem_tarihi=odeme_tarihi,
                fee_data=extra_fee,
                ana_islem_aciklama=line_note,
                islem_yapan=islem_yapan,
            )
            if fee_err:
                raise ValueError(_flatten_errors(fee_err))

        created_payments.append(odeme)
        FinansAuditService.log(
            kurum_id=kurum_id,
            sube_id=sube_id,
            modul=FinansModul.ODEME,
            eylem=FinansEylem.ODEME,
            kayit_tip='GiderOdeme',
            kayit_id=odeme.pk,
            aciklama=f'{aciklama} ({line["tutar"]} ₺)',
            tutar=line['tutar'],
            detay={
                'gider_kaydi_id': gider.pk,
                'mali_hesap_id': line['mali_hesap_id'],
                'odeme_yontemi_id': line['odeme_yontemi_id'],
                **(audit_extra or {}),
            },
            kullanici=user,
            ip_adresi=ip_adresi,
        )

    gider.refresh_from_db()
    if gider.durum != GiderDurum.ODENDI:
        raise ValueError('Gider ödemesi tamamlanamadı; ödenen toplam gider tutarına eşit değil.')
    return gider, created_payments


def _pay_locked_hakedis(
    ctx: dict,
    hakedis: AylikHakedis,
    item_body: dict,
    *,
    user=None,
    ip_adresi=None,
):
    if hakedis.sozlesme.sube_id != ctx['sube_id'] or hakedis.sozlesme.kurum_id != ctx['kurum_id']:
        raise ValueError(f'#{hakedis.pk}: Bordro seçili şubeye ait değil.')
    if hakedis.durum != HakedisDurumu.ONAYLANDI:
        raise ValueError(
            f'#{hakedis.pk}: Sadece "Onaylandı" durumundaki bordrolar ödenebilir '
            f'(mevcut durum: {hakedis.get_durum_display()}).'
        )
    if hakedis.finans_gider_id:
        raise ValueError(f'#{hakedis.pk}: Bu bordro zaten bir finans giderine bağlı.')

    odeme_tarihi = _parse_date(item_body.get('odeme_tarihi'), 'Ödeme tarihi')
    net_tutar = Decimal(hakedis.net_hakedis or _ZERO).quantize(_Q2, rounding=ROUND_HALF_UP)
    skip_finans = bool(item_body.get('skip_finans', False))

    if net_tutar < _ZERO:
        raise ValueError(
            f'#{hakedis.pk}: Net hakediş negatif olamaz ({net_tutar} ₺). '
            'Avans ve kesintileri düzeltip bordroyu yeniden hesaplayın.'
        )
    once = _bordro_snapshot(hakedis)
    if net_tutar == _ZERO:
        hakedis.durum = HakedisDurumu.ODENDI
        hakedis.odeme_tarihi = odeme_tarihi
        hakedis.save(update_fields=['durum', 'odeme_tarihi', 'updated_at'])
        log_bordro_islemi(
            hakedis, BordroIslemTuru.ODEME, once=once, user=user, force=True,
            aciklama='Net 0 ₺; finans çıkışı olmadan kapatıldı.',
        )
        FinansAuditService.log(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            modul=FinansModul.ODEME,
            eylem=FinansEylem.ODEME,
            kayit_tip='AylikHakedis',
            kayit_id=hakedis.pk,
            aciklama=(
                f'{hakedis.sozlesme.personel.tam_ad} — {hakedis.ay:02d}/{hakedis.yil} '
                f'net hakediş 0 ({net_tutar} ₺); finans çıkışı olmadan kapatıldı.'
            ),
            tutar=_ZERO,
            detay={'hakedis_id': hakedis.pk, 'net_hakedis': str(net_tutar)},
            kullanici=user,
            ip_adresi=ip_adresi,
        )
        return hakedis

    if skip_finans:
        if not user_has_any_permission(user, 'finans.manage'):
            raise PermissionError('Finans kaydı olmadan bordro kapatma yetkiniz yok (finans.manage gerekir).')
        neden = (item_body.get('skip_finans_nedeni') or '').strip()
        if len(neden) < 3:
            raise ValueError('Finans kaydı olmadan kapatmak için gerekçe yazılmalıdır.')
        hakedis.durum = HakedisDurumu.ODENDI
        hakedis.odeme_tarihi = odeme_tarihi
        hakedis.save(update_fields=['durum', 'odeme_tarihi', 'updated_at'])
        log_bordro_islemi(
            hakedis, BordroIslemTuru.ODEME, once=once, user=user, force=True,
            aciklama=f'Finans kaydı olmadan kapatıldı — {neden}',
        )
        FinansAuditService.log(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            modul=FinansModul.ODEME,
            eylem=FinansEylem.ODEME,
            kayit_tip='AylikHakedis',
            kayit_id=hakedis.pk,
            aciklama=(
                f'Finans kaydı olmadan bordro kapatıldı: '
                f'{hakedis.sozlesme.personel.tam_ad} {hakedis.ay:02d}/{hakedis.yil} — {neden}'
            ),
            tutar=net_tutar,
            detay={'hakedis_id': hakedis.pk, 'skip_finans': True, 'neden': neden},
            kullanici=user,
            ip_adresi=ip_adresi,
        )
        return hakedis

    if not user_has_module_permission(user, 'finans', write=True):
        raise PermissionError('Finans bakiyesinden maaş ödemesi yapmak için finans.write yetkisi gerekir.')

    cari = get_or_create_personel_maas_cari(ctx['kurum_id'], ctx['sube_id'])
    category = _validate_category_and_cari(
        item_body.get('gider_kategorisi_id'),
        cari,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    )
    odemeler = _validate_and_normalize_odemeler(
        item_body.get('odemeler'),
        net_tutar,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    )
    aciklama = (
        f'{hakedis.sozlesme.personel.tam_ad} — {hakedis.ay:02d}/{hakedis.yil} Maaş Ödemesi'
    )
    egitim_yili_id = hakedis.sozlesme.egitim_yili_id or ctx.get('egitim_yili_id')
    gider, _ = _create_and_pay_gider(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=egitim_yili_id,
        cari=cari,
        category=category,
        tutar=net_tutar,
        odeme_tarihi=odeme_tarihi,
        aciklama=aciklama,
        odemeler=odemeler,
        user=user,
        ip_adresi=ip_adresi,
        audit_extra={'kaynak': 'personel_bordro', 'hakedis_id': hakedis.pk},
    )
    hakedis.finans_gider = gider
    hakedis.durum = HakedisDurumu.ODENDI
    hakedis.odeme_tarihi = odeme_tarihi
    hakedis.save(update_fields=['finans_gider', 'durum', 'odeme_tarihi', 'updated_at'])
    log_bordro_islemi(
        hakedis, BordroIslemTuru.ODEME, once=once, user=user, force=True,
        aciklama=f'{net_tutar} ₺ ödendi — Gider #{gider.pk} ({len(odemeler)} ödeme satırı).',
    )
    return hakedis


@transaction.atomic
def pay_hakedis_with_finance(
    ctx: dict,
    hakedis_id: int,
    body: dict,
    *,
    user=None,
    ip_adresi=None,
) -> AylikHakedis:
    hakedis = (
        AylikHakedis.objects.select_for_update(of=('self',))
        .select_related('sozlesme', 'sozlesme__personel')
        .filter(pk=hakedis_id)
        .first()
    )
    if not hakedis:
        raise ValueError('Hakediş bulunamadı.')
    return _pay_locked_hakedis(ctx, hakedis, body, user=user, ip_adresi=ip_adresi)


@transaction.atomic
def pay_hakedisler_bulk_with_finance(
    ctx: dict,
    items: list[dict],
    *,
    default_odeme_tarihi=None,
    default_gider_kategorisi_id=None,
    user=None,
    ip_adresi=None,
) -> list[AylikHakedis]:
    """
    Kişi bazlı items[] listesini tek transaction içinde hepsi-ya-da-hiçbiri olarak öder.
    Herhangi bir satırda hata oluşursa tüm bordro ve kasa hareketleri geri alınır.
    """
    if not isinstance(items, list) or len(items) == 0:
        raise ValueError('Ödenecek bordro satırı (items) boş olamaz.')

    seen_ids = set()
    ordered_items = []
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, dict) or not item.get('hakedis_id'):
            raise ValueError(f'{idx}. satırda hakedis_id zorunludur.')
        hid = int(item['hakedis_id'])
        if hid in seen_ids:
            raise ValueError(f'#{hid}: Aynı bordro birden fazla kez gönderilemez.')
        seen_ids.add(hid)
        merged = dict(item)
        if not merged.get('odeme_tarihi') and default_odeme_tarihi:
            merged['odeme_tarihi'] = default_odeme_tarihi
        if not merged.get('gider_kategorisi_id') and default_gider_kategorisi_id:
            merged['gider_kategorisi_id'] = default_gider_kategorisi_id
        ordered_items.append((hid, merged))

    # Deadlock önlemek için sabit artan ID sırasıyla kilitle
    locked_map = {
        h.pk: h
        for h in (
            AylikHakedis.objects.select_for_update(of=('self',))
            .select_related('sozlesme', 'sozlesme__personel')
            .filter(pk__in=sorted(seen_ids))
            .order_by('pk')
        )
    }

    paid = []
    for hid, merged in ordered_items:
        hakedis = locked_map.get(hid)
        if not hakedis:
            raise ValueError(f'#{hid}: Bordro bulunamadı.')
        paid.append(_pay_locked_hakedis(ctx, hakedis, merged, user=user, ip_adresi=ip_adresi))
    return paid


@transaction.atomic
def cancel_hakedis_payment(
    ctx: dict,
    hakedis_id: int,
    *,
    user=None,
    ip_adresi=None,
) -> AylikHakedis:
    """
    Ödenmiş bordronun ödemesini iptal eder:
    - Bağlı GiderKaydi varsa tüm aktif GiderOdeme çıkışlarını tersler ve gideri iptal eder.
    - Bordroyu ONAYLANDI, odeme_tarihi=None, finans_gider=None durumuna döndürür.
    """
    hakedis = (
        AylikHakedis.objects.select_for_update(of=('self',))
        .select_related('sozlesme', 'sozlesme__personel', 'finans_gider')
        .filter(pk=hakedis_id)
        .first()
    )
    if not hakedis:
        raise ValueError('Hakediş bulunamadı.')
    if hakedis.sozlesme.sube_id != ctx['sube_id'] or hakedis.sozlesme.kurum_id != ctx['kurum_id']:
        raise ValueError('Bu bordro seçili şubeye ait değil.')
    if hakedis.durum != HakedisDurumu.ODENDI:
        raise ValueError('Sadece "Ödendi" durumundaki bordro ödemesi iptal edilebilir.')

    gider_id = hakedis.finans_gider_id
    if gider_id:
        if not user_has_module_permission(user, 'finans', write=True):
            raise PermissionError('Finans bağlantılı bordro ödemesini iptal etmek için finans.write yetkisi gerekir.')
        _cancel_linked_gider(
            gider_id=gider_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            user=user,
            ip_adresi=ip_adresi,
            audit_extra={'kaynak': 'personel_bordro_iptal', 'hakedis_id': hakedis.pk},
        )

    once = _bordro_snapshot(hakedis)
    hakedis.durum = HakedisDurumu.ONAYLANDI
    hakedis.odeme_tarihi = None
    hakedis.finans_gider = None
    hakedis.save(update_fields=['durum', 'odeme_tarihi', 'finans_gider', 'updated_at'])
    log_bordro_islemi(
        hakedis, BordroIslemTuru.ODEME_IPTAL, once=once, user=user, force=True,
        aciklama=(
            f'Ödeme iptal edildi; Gider #{gider_id} ve bağlı kasa/banka hareketleri terslendi.'
            if gider_id else 'Ödeme iptal edildi (finans kaydı yoktu).'
        ),
    )
    return hakedis


def _cancel_linked_gider(
    *,
    gider_id: int,
    kurum_id: int,
    sube_id: int,
    user=None,
    ip_adresi=None,
    audit_extra: dict | None = None,
):
    from apps.finans.domain.gider_kaydi import GiderKaydi

    gider_svc = GiderService()
    odeme_svc = GiderOdemeService()
    gider = GiderKaydi.objects.filter(
        pk=gider_id,
        kurum_id=kurum_id,
        sube_id=sube_id,
    ).first()
    if not gider:
        raise ValueError('Bağlı finans gideri seçili kurum/şubeye ait değil veya bulunamadı.')

    from apps.finans.application.islem_masrafi_service import IslemMasrafiService
    from apps.finans.domain.islem_masrafi import IslemMasrafiKaynakTipi

    masraf_svc = IslemMasrafiService()
    islem_yapan = user if (user and getattr(user, 'is_authenticated', False)) else None

    aktif_odemeler = list(gider.odemeler.filter(durum=OdemeDurum.TAMAMLANDI).order_by('pk'))
    for odeme in aktif_odemeler:
        _, err = odeme_svc.odeme_iptal(odeme.pk, allow_personel_linked=True)
        if err:
            raise ValueError(_flatten_errors(err))
        # Aynı ödemeye bağlı birden fazla işlem masrafı varsa kalanları da tersle.
        while True:
            cancelled_fee, fee_err = masraf_svc.iptal(
                kaynak_tip=IslemMasrafiKaynakTipi.GIDER_ODEME,
                kaynak_id=odeme.pk,
                islem_yapan=islem_yapan,
            )
            if fee_err:
                raise ValueError(_flatten_errors(fee_err))
            if not cancelled_fee:
                break
        FinansAuditService.log(
            kurum_id=kurum_id,
            sube_id=sube_id,
            modul=FinansModul.ODEME,
            eylem=FinansEylem.IPTAL,
            kayit_tip='GiderOdeme',
            kayit_id=odeme.pk,
            aciklama=f'Personel ödeme iptali (Gider #{gider.pk})',
            tutar=odeme.tutar,
            detay={'gider_kaydi_id': gider.pk, 'mali_hesap_id': odeme.mali_hesap_id, **(audit_extra or {})},
            kullanici=user,
            ip_adresi=ip_adresi,
        )

    gider.refresh_from_db()
    if gider.durum != GiderDurum.IPTAL:
        _, g_err = gider_svc.iptal_et(gider.pk, allow_personel_linked=True)
        if g_err:
            raise ValueError(_flatten_errors(g_err))
        FinansAuditService.log(
            kurum_id=kurum_id,
            sube_id=sube_id,
            modul=FinansModul.GIDER,
            eylem=FinansEylem.IPTAL,
            kayit_tip='GiderKaydi',
            kayit_id=gider.pk,
            aciklama=f'Personel gider iptali (#{gider.pk})',
            tutar=gider.net_tutar,
            detay=audit_extra,
            kullanici=user,
            ip_adresi=ip_adresi,
        )


@transaction.atomic
def create_avans_plan_with_finance(
    ctx: dict,
    data: dict,
    *,
    taksit_sayisi=1,
    body: dict | None = None,
    user=None,
    ip_adresi=None,
) -> list[AvansKaydi]:
    """
    Avans taksit planını oluşturur; Model A aktifse toplam nakit çıkışını tek GiderKaydi
    ve çoklu mali hesap satırlarıyla kasadan/bankadan düşer ve tüm taksitleri o gidere bağlar.
    """
    from apps.personel.application.sozlesme_service import AvansService

    body = body or {}
    model_a_enabled = is_model_a_enabled()
    raw_grup_id = body.get('avans_grup_id') or data.get('grup_id')
    if model_a_enabled and not raw_grup_id:
        raise ValueError('Model A avans işleminde avans_grup_id zorunludur.')
    try:
        grup_id = uuid.UUID(str(raw_grup_id)) if raw_grup_id else uuid.uuid4()
    except (TypeError, ValueError, AttributeError) as exc:
        raise ValueError('Avans grup kimliği geçersiz.') from exc

    sozlesme = (
        PersonelSozlesme.objects.select_for_update()
        .select_related('personel')
        .filter(pk=data.get('sozlesme_id'))
        .first()
    )
    if not sozlesme:
        raise ValueError('Sözleşme bulunamadı.')
    if sozlesme.kurum_id != ctx['kurum_id'] or sozlesme.sube_id != ctx['sube_id']:
        raise ValueError('Sözleşme seçili kurum/şubeye ait değil.')

    existing = list(
        AvansKaydi.objects.select_related('sozlesme', 'sozlesme__personel')
        .filter(grup_id=grup_id)
        .order_by('mahsup_yil', 'mahsup_ay', 'pk')
    )
    if existing:
        requested_total = _parse_money(data.get('tutar'), 'Avans tutarı')
        existing_total = sum((row.tutar for row in existing), _ZERO).quantize(_Q2)
        requested_date = _parse_date(data.get('tarih'), 'Avans tarihi')
        if (
            any(row.sozlesme_id != sozlesme.pk for row in existing)
            or len(existing) != int(taksit_sayisi or 1)
            or existing_total != requested_total
            or any(row.tarih != requested_date for row in existing)
        ):
            raise ValueError('Bu avans_grup_id daha önce farklı bilgilerle kullanılmış.')
        if model_a_enabled:
            gider_ids = {row.finans_gider_id for row in existing}
            if None in gider_ids or len(gider_ids) != 1:
                raise ValueError(
                    'Avans kaydı bulundu ancak finans bağlantısı eksik veya tutarsız. '
                    'Yeni ödeme oluşturulmadı; finans mutabakatı gereklidir.'
                )
        return existing

    data = {**data, 'grup_id': grup_id}
    avans_svc = AvansService()
    created = avans_svc.create_plan(data, taksit_sayisi=taksit_sayisi)

    if not model_a_enabled:
        return created

    skip_finans = bool(body.get('skip_finans', False))
    toplam_tutar = sum((a.tutar for a in created), _ZERO).quantize(_Q2, rounding=ROUND_HALF_UP)

    if skip_finans:
        if not user_has_any_permission(user, 'finans.manage'):
            raise PermissionError('Finans kaydı olmadan avans girişi için finans.manage yetkisi gerekir.')
        neden = (body.get('skip_finans_nedeni') or '').strip()
        if len(neden) < 3:
            raise ValueError('Finans kaydı olmadan avans girmek için gerekçe yazılmalıdır.')
        FinansAuditService.log(
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            modul=FinansModul.ODEME,
            eylem=FinansEylem.OLUSTUR,
            kayit_tip='AvansKaydi',
            kayit_id=created[0].pk,
            aciklama=f'Finans kaydı olmadan avans girildi: {neden}',
            tutar=toplam_tutar,
            detay={'avans_ids': [a.pk for a in created], 'skip_finans': True, 'neden': neden},
            kullanici=user,
            ip_adresi=ip_adresi,
        )
        return created

    if not user_has_module_permission(user, 'finans', write=True):
        raise PermissionError('Kasadan/bankadan avans ödemesi için finans.write yetkisi gerekir.')

    cari = get_or_create_personel_maas_cari(ctx['kurum_id'], ctx['sube_id'])
    category = _validate_category_and_cari(
        body.get('gider_kategorisi_id'),
        cari,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    )
    odemeler = _validate_and_normalize_odemeler(
        body.get('odemeler'),
        toplam_tutar,
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
    )
    odeme_tarihi = _parse_date(data.get('tarih'), 'Avans tarihi')
    taksit_bilgi = f' ({len(created)} taksit)' if len(created) > 1 else ''
    aciklama = f'{sozlesme.personel.tam_ad} — Personel Avans Ödemesi{taksit_bilgi}'
    egitim_yili_id = sozlesme.egitim_yili_id or ctx.get('egitim_yili_id')

    gider, _ = _create_and_pay_gider(
        kurum_id=ctx['kurum_id'],
        sube_id=ctx['sube_id'],
        egitim_yili_id=egitim_yili_id,
        cari=cari,
        category=category,
        tutar=toplam_tutar,
        odeme_tarihi=odeme_tarihi,
        aciklama=aciklama,
        odemeler=odemeler,
        user=user,
        ip_adresi=ip_adresi,
        audit_extra={'kaynak': 'personel_avans', 'avans_ids': [a.pk for a in created]},
    )

    AvansKaydi.objects.filter(pk__in=[a.pk for a in created]).update(finans_gider=gider)
    for row in created:
        row.finans_gider = gider
    return created


@transaction.atomic
def cancel_avans_group(
    ctx: dict,
    avans_id: int,
    *,
    user=None,
    ip_adresi=None,
) -> dict:
    """
    Finans bağlantılı (veya bağımsız) bir avansı grup halinde iptal eder:
    - Aynı finans_gider_id'ye bağlı tüm mahsup taksitlerinin ayları açık (HESAPLANDI / yok) olmalıdır.
    - Bağlı finans ödemeleri terslenir, gider iptal edilir.
    - Gruptaki tüm AvansKaydi satırları silinir ve etkilenen bordroların avans alanları güncellenir.
    """
    from apps.personel.application.sozlesme_service import AvansService

    target = (
        AvansKaydi.objects.select_for_update(of=('self',))
        .select_related('sozlesme')
        .filter(pk=avans_id)
        .first()
    )
    if not target:
        raise ValueError('Avans kaydı bulunamadı.')
    if target.sozlesme.sube_id != ctx['sube_id'] or target.sozlesme.kurum_id != ctx['kurum_id']:
        raise ValueError('Bu avans kaydı seçili şubeye ait değil.')

    gider_id = target.finans_gider_id
    group = list(
        AvansKaydi.objects.select_for_update(of=('self',))
        .filter(grup_id=target.grup_id)
        .order_by('pk')
    )

    avans_svc = AvansService()
    affected_months = set()
    for row in group:
        avans_svc._ensure_avans_month_open(row.sozlesme_id, row.mahsup_yil, row.mahsup_ay, as_source=True)
        affected_months.add((row.sozlesme_id, row.mahsup_yil, row.mahsup_ay))

    if gider_id:
        if not user_has_module_permission(user, 'finans', write=True):
            raise PermissionError('Finans bağlantılı avansı iptal etmek için finans.write yetkisi gerekir.')
        _cancel_linked_gider(
            gider_id=gider_id,
            kurum_id=ctx['kurum_id'],
            sube_id=ctx['sube_id'],
            user=user,
            ip_adresi=ip_adresi,
            audit_extra={'kaynak': 'personel_avans_iptal', 'avans_ids': [r.pk for r in group]},
        )

    deleted_ids = [r.pk for r in group]
    AvansKaydi.objects.filter(pk__in=deleted_ids).update(finans_gider=None)
    AvansKaydi.objects.filter(pk__in=deleted_ids).delete()

    for sozlesme_id, yil, ay in affected_months:
        avans_svc._sync_hakedis_avans(sozlesme_id, yil, ay, user=user)

    return {'silinen_adet': len(deleted_ids), 'silinen_ids': deleted_ids, 'iptal_gider_id': gider_id}


def resolve_payroll_outflow_account(sube_id: int, mali_hesap_id: int | None = None) -> MaliHesap:
    """Mutabakat için açıkça seçilmiş aktif kasa veya banka hesabını döner."""
    if not mali_hesap_id:
        raise ValueError('Mutabakat için kullanılacak kasa veya banka hesabı açıkça seçilmelidir.')
    account = MaliHesap.objects.filter(
        pk=mali_hesap_id,
        sube_id=sube_id,
        tip__in=[MaliHesapTipi.KASA, MaliHesapTipi.BANKA],
        aktif_mi=True,
    ).first()
    if not account:
        raise ValueError('Seçilen hesap bu şubenin aktif kasa veya banka hesabı değil.')
    return account


def _outflow_payment_method(kurum_id: int, account: MaliHesap) -> OdemeYontemi:
    expected = (
        OdemeYontemiTipi.NAKIT
        if account.tip == MaliHesapTipi.KASA
        else OdemeYontemiTipi.HAVALE_EFT
    )
    methods = OdemeYontemi.objects.filter(
        kurum_id=kurum_id,
        mali_hesap_id=account.pk,
        aktif_mi=True,
    ).order_by('pk')
    method = methods.filter(tip=expected).first()
    if not method:
        label = 'Nakit' if expected == OdemeYontemiTipi.NAKIT else 'Havale / EFT'
        raise ValueError(f'{account.ad} hesabına bağlı aktif {label} ödeme yöntemi bulunamadı.')
    return method


def _personel_maas_category(kurum_id: int, sube_id: int) -> GiderKategorisi:
    category = GiderKategorisi.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        parent__isnull=True,
        ad=PERSONEL_MAAS_KATEGORI_ADI,
    ).first()
    if category:
        if not category.aktif_mi:
            raise ValueError('Personel Maaşları gider kategorisi pasif. Mutabakat durduruldu.')
        return category
    return GiderKategorisi.objects.create(
        kurum_id=kurum_id,
        sube_id=sube_id,
        ad=PERSONEL_MAAS_KATEGORI_ADI,
        aktif_mi=True,
    )


def _historical_payroll_qs(kurum_id: int, sube_id: int, yil: int | None = None, ay: int | None = None):
    qs = (
        AylikHakedis.objects.select_related('sozlesme', 'sozlesme__personel')
        .filter(
            sozlesme__kurum_id=kurum_id,
            sozlesme__sube_id=sube_id,
            durum=HakedisDurumu.ODENDI,
            finans_gider__isnull=True,
        )
    )
    if yil:
        qs = qs.filter(yil=yil)
    if ay:
        qs = qs.filter(ay=ay)
    return qs.order_by('odeme_tarihi', 'yil', 'ay', 'pk')


def _historical_advance_qs(kurum_id: int, sube_id: int):
    return (
        AvansKaydi.objects.select_related('sozlesme', 'sozlesme__personel')
        .filter(
            sozlesme__kurum_id=kurum_id,
            sozlesme__sube_id=sube_id,
            finans_gider__isnull=True,
        )
        .order_by('tarih', 'pk')
    )


def _payroll_row(hakedis: AylikHakedis) -> dict:
    net = Decimal(hakedis.net_hakedis or _ZERO).quantize(_Q2, rounding=ROUND_HALF_UP)
    return {
        'id': hakedis.pk,
        'personel': hakedis.sozlesme.personel.tam_ad,
        'donem': f'{hakedis.ay:02d}/{hakedis.yil}',
        'tarih': hakedis.odeme_tarihi.isoformat() if hakedis.odeme_tarihi else None,
        'tutar': net,
    }


def _advance_row(avans: AvansKaydi) -> dict:
    return {
        'id': avans.pk,
        'personel': avans.sozlesme.personel.tam_ad,
        'donem': f'{avans.mahsup_ay:02d}/{avans.mahsup_yil}',
        'tarih': avans.tarih.isoformat(),
        'tutar': Decimal(avans.tutar).quantize(_Q2, rounding=ROUND_HALF_UP),
        'aciklama': avans.aciklama,
    }


def preview_historical_payroll_reconciliation(
    kurum_id: int,
    sube_id: int,
    mali_hesap_id: int | None = None,
    *,
    yil: int | None = None,
    ay: int | None = None,
    include_advances: bool = True,
) -> dict:
    """Finans bağlantısı olmayan bordro/avansların kasa-banka çıkış önizlemesi."""
    account = resolve_payroll_outflow_account(sube_id, mali_hesap_id)
    method = _outflow_payment_method(kurum_id, account)
    payrolls = [_payroll_row(h) for h in _historical_payroll_qs(kurum_id, sube_id, yil, ay)]
    advances = (
        [_advance_row(a) for a in _historical_advance_qs(kurum_id, sube_id)]
        if include_advances else []
    )
    payroll_total = sum((row['tutar'] for row in payrolls), _ZERO)
    advance_total = sum((row['tutar'] for row in advances), _ZERO)
    from apps.finans.infrastructure.bakiye_hareketi_repository import BakiyeHareketiRepository

    balance = Decimal(BakiyeHareketiRepository.son_bakiye(account.pk)).quantize(_Q2, rounding=ROUND_HALF_UP)
    total = (payroll_total + advance_total).quantize(_Q2, rounding=ROUND_HALF_UP)
    return {
        'mali_hesap_id': account.pk,
        'mali_hesap_ad': account.ad,
        'odeme_yontemi_id': method.pk,
        'odeme_yontemi_ad': method.ad,
        'bordrolar': payrolls,
        'avanslar': advances,
        'bordro_adet': len(payrolls),
        'avans_adet': len(advances),
        'bordro_toplam': payroll_total.quantize(_Q2, rounding=ROUND_HALF_UP),
        'avans_toplam': advance_total.quantize(_Q2, rounding=ROUND_HALF_UP),
        'toplam': total,
        'bakiye': balance,
        'sonraki_bakiye': (balance - total).quantize(_Q2, rounding=ROUND_HALF_UP),
    }


@transaction.atomic
def apply_historical_payroll_reconciliation(
    kurum_id: int,
    sube_id: int,
    mali_hesap_id: int | None = None,
    *,
    yil: int | None = None,
    ay: int | None = None,
    include_advances: bool = True,
    user=None,
    ip_adresi=None,
) -> dict:
    """
    Eski Ödendi bordroları ve finanssız avansları seçilen kasa/bankaya bağlar.

    Bordro durumu ve ödeme tarihi değişmez. Bağlı kayıt ikinci kez düşülmez.
    """
    account = MaliHesap.objects.select_for_update().get(
        pk=resolve_payroll_outflow_account(sube_id, mali_hesap_id).pk
    )
    method = _outflow_payment_method(kurum_id, account)
    category = _personel_maas_category(kurum_id, sube_id)
    cari = get_or_create_personel_maas_cari(kurum_id, sube_id)

    payrolls = list(
        _historical_payroll_qs(kurum_id, sube_id, yil, ay).select_for_update(of=('self',))
    )
    advances = list(
        _historical_advance_qs(kurum_id, sube_id).select_for_update(of=('self',))
    ) if include_advances else []

    for hakedis in payrolls:
        if not hakedis.odeme_tarihi:
            raise ValueError(f'#{hakedis.pk}: Ödenmiş bordronun ödeme tarihi yok.')
        net = Decimal(hakedis.net_hakedis or _ZERO).quantize(_Q2, rounding=ROUND_HALF_UP)
        if net < _ZERO:
            raise ValueError(f'#{hakedis.pk}: Net hakediş negatif ({net} ₺).')
        if not (hakedis.sozlesme.egitim_yili_id):
            raise ValueError(f'#{hakedis.pk}: Bordro sözleşmesinin eğitim yılı yok.')

    for avans in advances:
        if not avans.sozlesme.egitim_yili_id:
            raise ValueError(f'#{avans.pk}: Avans sözleşmesinin eğitim yılı yok.')

    created_payrolls = 0
    created_advances = 0
    for hakedis in payrolls:
        net = Decimal(hakedis.net_hakedis or _ZERO).quantize(_Q2, rounding=ROUND_HALF_UP)
        if net == _ZERO:
            continue
        aciklama = (
            f'{hakedis.sozlesme.personel.tam_ad} — {hakedis.ay:02d}/{hakedis.yil} '
            f'Geçmiş Maaş Mutabakatı'
        )
        gider, _ = _create_and_pay_gider(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=hakedis.sozlesme.egitim_yili_id,
            cari=cari,
            category=category,
            tutar=net,
            odeme_tarihi=hakedis.odeme_tarihi,
            aciklama=aciklama,
            odemeler=[{
                'mali_hesap_id': account.pk,
                'odeme_yontemi_id': method.pk,
                'tutar': net,
                'aciklama': aciklama,
            }],
            user=user,
            ip_adresi=ip_adresi,
            audit_extra={'kaynak': 'personel_bordro_mutabakat', 'hakedis_id': hakedis.pk},
        )
        hakedis.finans_gider = gider
        hakedis.save(update_fields=['finans_gider', 'updated_at'])
        log_bordro_islemi(
            hakedis, BordroIslemTuru.ODEME, user=user,
            aciklama=f'Geçmiş ödeme finansa bağlandı — Gider #{gider.pk} ({account.ad}).',
        )
        created_payrolls += 1

    for avans in advances:
        tutar = Decimal(avans.tutar).quantize(_Q2, rounding=ROUND_HALF_UP)
        aciklama = f'{avans.sozlesme.personel.tam_ad} — Geçmiş Avans Mutabakatı'
        if avans.aciklama:
            aciklama = f'{aciklama}: {avans.aciklama}'
        gider, _ = _create_and_pay_gider(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=avans.sozlesme.egitim_yili_id,
            cari=cari,
            category=category,
            tutar=tutar,
            odeme_tarihi=avans.tarih,
            aciklama=aciklama[:500],
            odemeler=[{
                'mali_hesap_id': account.pk,
                'odeme_yontemi_id': method.pk,
                'tutar': tutar,
                'aciklama': aciklama[:500],
            }],
            user=user,
            ip_adresi=ip_adresi,
            audit_extra={'kaynak': 'personel_avans_mutabakat', 'avans_id': avans.pk},
        )
        avans.finans_gider = gider
        avans.save(update_fields=['finans_gider', 'updated_at'])
        created_advances += 1

    from apps.finans.application.donem_bakiye_service import DonemBakiyeService
    from apps.finans.infrastructure.bakiye_hareketi_repository import BakiyeHareketiRepository

    ey_ids = {
        row.sozlesme.egitim_yili_id
        for row in [*payrolls, *advances]
        if row.sozlesme.egitim_yili_id
    }
    for ey_id in ey_ids:
        DonemBakiyeService().senkronize_acik_donem(kurum_id, sube_id, ey_id)

    balance = Decimal(BakiyeHareketiRepository.son_bakiye(account.pk)).quantize(_Q2, rounding=ROUND_HALF_UP)
    return {
        'mali_hesap_id': account.pk,
        'mali_hesap_ad': account.ad,
        'bordro_adet': created_payrolls,
        'avans_adet': created_advances,
        'bakiye': balance,
    }
