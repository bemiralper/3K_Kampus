"""Yönetici ana dashboard — kurum/şube/eğitim yılı kapsamlı komuta merkezi özeti."""
from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from decimal import Decimal
import re

from dateutil.relativedelta import relativedelta
from django.db.models import Count, Q, Sum
from django.db.models.functions import TruncMonth
from django.utils import timezone

from apps.academic.domain.class_period_attendance import (
    ClassPeriodAttendanceRecord,
    ClassPeriodAttendanceSession,
)
from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
from apps.academic.domain.lesson_session import LessonSession, SessionStatus
from apps.coaching.assignment_manual.models import ManualAssignment
from apps.coaching.models import CoachingEvent, GorusmeKaydi
from apps.coaching.olcme_degerlendirme.models.exam import Exam
from apps.communication.application.coach_scope import filter_conversations_for_user
from apps.communication.domain.enums import ConversationStatus
from apps.communication.infrastructure.repository import ConversationRepository
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.finans.application.cari_balance import (
    cari_bagimsiz_tahsilat_q,
    gelir_gercek_tahsilat_q,
)
from apps.finans.application.dashboard_overview_service import (
    _context_scope_q,
    _mali_hesap_bloklari,
    _pos_hesap_bloklari,
)
from apps.finans.application.money import as_money
from apps.finans.constants.account_types import MaliHesapTipi
from apps.finans.constants.cari_types import CariHareketTuru
from apps.finans.constants.gider_types import OdemeDurum
from apps.finans.constants.hareket_types import HareketKaynagi, HareketYonu
from apps.finans.domain.bakiye_hareketi import BakiyeHareketi
from apps.finans.domain.cari_hareket import CariHareket
from apps.finans.domain.gelir_tahsilat import GelirTahsilat
from apps.finans.domain.gider_odeme import GiderOdeme
from apps.gorev.domain.enums import GorevDurum
from apps.gorev.domain.models import GorevAtama
from apps.odeme_takip.application.services.sozlesme_service import SozlesmeService
from apps.odeme_takip.domain.enums import SozlesmeDurum, TahsilatDurum, TahsilatTuru
from apps.odeme_takip.domain.models import Sozlesme, Tahsilat
from apps.odeme_takip.domain.overdue import (
    get_overdue_taksit_queryset,
    get_upcoming_taksit_queryset,
)
from apps.ogrenci.domain.models import OgrenciKayit
from apps.personel.application.services import PersonelService
from apps.personel.domain.models import PersonelGorevlendirme
from apps.personel.domain.sozlesme_models import AylikHakedis, PersonelSozlesme
from apps.sinif.domain.models import Sinif
from apps.takvim.domain.enums import EventCategory, EventStatus
from apps.takvim.domain.models import Event
from apps.website.models import SinavTakvim

_LEADING_SYMBOL_RE = re.compile(r'^[^\wÇĞİÖŞÜçğıöşü]+')


def _clean_event_title(text: str) -> str:
    """Kaynak verideki başlangıç emojilerini/sembollerini temizler."""
    cleaned = _LEADING_SYMBOL_RE.sub('', (text or '').strip()).strip()
    return cleaned or (text or '').strip()

PERSONEL_TUR_LABELS = {
    'ogretmen': 'Öğretmen',
    'koc': 'Koç',
    'rehber': 'Rehber',
    'muhasebe': 'Muhasebe',
    'sekreterya': 'Sekreterya',
    'yonetim': 'Yönetim',
    'diger': 'Diğer',
}

YONETIM_ROLE_CODES = {
    'super_admin', 'sube_muduru', 'egitim_yoneticisi', 'bilgi_islem', 'kurum_yoneticisi',
}
IDARI_ROLE_CODES = {'ik', 'destek_personeli', 'temizlik_personeli', 'sekreter', 'sekreterya'}
REHBER_ROLE_CODES = {'rehber', 'rehber_ogretmen', 'psikolojik_danisman'}

TR_MONTHS_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
TR_MONTHS_FULL = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
]


def _personel_tur_key(role_code: str | None) -> str:
    code = (role_code or '').strip().lower()
    if code in {'ogretmen'}:
        return 'ogretmen'
    if code in {'koc'}:
        return 'koc'
    if code in REHBER_ROLE_CODES or 'rehber' in code:
        return 'rehber'
    if code in {'muhasebe'}:
        return 'muhasebe'
    if code in IDARI_ROLE_CODES or 'sekreter' in code:
        return 'sekreterya'
    if code in YONETIM_ROLE_CODES or 'yonetici' in code or 'mudur' in code:
        return 'yonetim'
    return 'diger'


def _month_keys_last_12(ref: date) -> list[str]:
    keys: list[str] = []
    cur = ref.replace(day=1)
    for offset in range(11, -1, -1):
        d = cur - relativedelta(months=offset)
        keys.append(d.strftime('%Y-%m'))
    return keys


def _month_label(ym: str) -> str:
    y, m = ym.split('-')
    return f'{TR_MONTHS_SHORT[int(m) - 1]} {y[2:]}'


def _dogum_gunu_etiket(kalan: int) -> str:
    if kalan == 0:
        return 'Bugün'
    if kalan == 1:
        return 'Yarın'
    return f'{kalan} gün sonra'


def _next_birthday(dogum: date, ref: date) -> date:
    try:
        candidate = dogum.replace(year=ref.year)
    except ValueError:
        candidate = date(ref.year, 2, 28)
    if candidate < ref:
        try:
            return dogum.replace(year=ref.year + 1)
        except ValueError:
            return date(ref.year + 1, 2, 28)
    return candidate


def _format_dogum_gunu(d: date) -> str:
    return f'{d.day} {TR_MONTHS_FULL[d.month - 1]}'


def _day_bounds(d: date) -> tuple[datetime, datetime]:
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(d, time.min), tz)
    end = start + timedelta(days=1)
    return start, end


def _int_val(v) -> int:
    if v is None:
        return 0
    if isinstance(v, Decimal):
        return int(round(v))
    return int(round(float(v))) if isinstance(v, float) else int(v)


def _money_int(v) -> int:
    """Komuta merkezi parasal değerleri için tek standart: en yakın tam TL int."""
    if v is None:
        return 0
    return int(round(as_money(v)))


def _float_val(v) -> float:
    if v is None:
        return 0.0
    return float(v)


class AdminDashboardService:
    """Tek endpoint ile yönetici komuta merkezi ve özet dashboard verisi."""

    @classmethod
    def build(
        cls,
        *,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        user=None,
        can_view_finans: bool = True,
        can_view_risk: bool = True,
        can_view_iletisim: bool = True,
        include_legacy: bool = True,
    ) -> dict:
        bugun = timezone.localdate()
        ay_basi = bugun.replace(day=1)

        from apps.odeme_takip.domain.contract_scope import egitim_sozlesmeleri
        from apps.ogrenci.services.kayit_turu import GUNU_BIRLIK_CODE

        kayit_qs = OgrenciKayit.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
        ).exclude(ogrenci__kayit_turu=GUNU_BIRLIK_CODE)
        if egitim_yili_id:
            kayit_qs = kayit_qs.filter(egitim_yili_id=egitim_yili_id)

        aktif_kayit = kayit_qs.filter(aktif_mi=True)
        aktif_ogrenci = aktif_kayit.count()
        pasif_ogrenci = kayit_qs.filter(aktif_mi=False).count()
        yeni_kayit_bu_ay = kayit_qs.filter(kayit_tarihi__gte=ay_basi, kayit_tarihi__lte=bugun).count()

        dogum_gunleri = cls._yaklasan_dogum_gunleri(aktif_kayit, bugun)
        kayit_akisi_12_ay, ayrilan_bu_ay = cls._kayit_akisi_12_ay(kayit_qs, bugun)

        personel_svc = PersonelService()
        sube_kw = {
            'kurum_id': kurum_id,
            'sube_id': sube_id,
            'egitim_yili_id': egitim_yili_id,
        }
        aktif_personel = personel_svc.get_count(**sube_kw, aktif_only=True)

        aktif_sozlesme = egitim_sozlesmeleri(Sozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            durum=SozlesmeDurum.AKTIF,
        )).count() if egitim_yili_id else 0

        # ── Finans bloğu (yetkisiz kullanıcıya ASLA gönderilmez) ──
        if can_view_finans:
            kasa_toplam, banka_toplam, pos_toplam = cls._canli_mali_hesap_toplamlari(
                kurum_id, sube_id,
            )
            kasa_banka_toplam = kasa_toplam + banka_toplam + pos_toplam
            gelir_gider_12_ay, bu_ay_finans = cls._gelir_gider_12_ay(
                kurum_id, sube_id, egitim_yili_id, bugun,
            )
            gecikmis_ozet, bugun_vade_ozet = cls._gecikmis_ve_bugun_vade(
                kurum_id, sube_id, egitim_yili_id, bugun,
            )
        else:
            kasa_toplam = 0
            banka_toplam = 0
            pos_toplam = 0
            kasa_banka_toplam = 0
            gelir_gider_12_ay = []
            bu_ay_finans = {'gelir': 0, 'gider': 0, 'net': 0}
            gecikmis_ozet = {'tutar': 0, 'taksit_sayisi': 0, 'ogrenci_sayisi': 0}
            bugun_vade_ozet = {'tutar': 0, 'taksit_sayisi': 0, 'ogrenci_sayisi': 0}

        # ── Komuta merkezi operasyonel metrikler ──
        yoklama_ozet = cls._bugunku_yoklama_ozet(kurum_id, sube_id, egitim_yili_id, bugun)
        ders_ozet = cls._bugunku_ders_ozet(kurum_id, sube_id, egitim_yili_id, bugun)
        kocluk_ozet = cls._kocluk_aktivitesi_ozet(kurum_id, sube_id, bugun)
        gorev_ozet = cls._gecikmis_gorev_ozet(kurum_id, sube_id, bugun)
        if can_view_iletisim:
            mesaj_ozet = cls._cevaplanmamis_mesaj_ozet(kurum_id, sube_id, user=user)
        else:
            mesaj_ozet = {'sohbet_sayisi': 0, 'destek_gereken': 0}
        if can_view_risk:
            risk_ozet = cls._bekleyen_risk_ozet(kurum_id, sube_id)
        else:
            risk_ozet = {'kayit_sayisi': 0, 'ogrenci_sayisi': 0}

        yaklasan_sinavlar = cls._yaklasan_sinavlar(kurum_id, sube_id, egitim_yili_id, bugun)
        yaklasan_tatil = cls._yaklasan_tatil(kurum_id, sube_id, egitim_yili_id, bugun)
        yaklasan_etkinlikler = cls._yaklasan_etkinlikler(
            kurum_id,
            sube_id,
            egitim_yili_id,
            bugun,
            exclude_id=yaklasan_tatil['id'] if yaklasan_tatil else None,
        )

        dikkat_satirlari = cls._build_dikkat_satirlari(
            yoklama_ozet=yoklama_ozet,
            gecikmis_ozet=gecikmis_ozet,
            bugun_vade_ozet=bugun_vade_ozet,
            mesaj_ozet=mesaj_ozet,
            gorev_ozet=gorev_ozet,
            risk_ozet=risk_ozet,
            can_view_finans=can_view_finans,
            can_view_iletisim=can_view_iletisim,
            can_view_risk=can_view_risk,
        )

        payload = {
            'context': {
                'kurum_id': kurum_id,
                'sube_id': sube_id,
                'egitim_yili_id': egitim_yili_id,
                'referans_tarih': bugun.isoformat(),
                'olusturulma_zamani': timezone.localtime().isoformat(),
            },
            'permissions': {
                'can_view_finans': can_view_finans,
                'can_view_risk': can_view_risk,
                'can_view_iletisim': can_view_iletisim,
            },
            'komuta': {
                'kpi': {
                    'aktif_ogrenci': {
                        'toplam': aktif_ogrenci,
                        'pasif': pasif_ogrenci,
                        'bu_ay_yeni': yeni_kayit_bu_ay,
                        'bu_ay_ayrilan': ayrilan_bu_ay,
                        'aktif_sozlesme': aktif_sozlesme,
                    },
                    'bugunku_yoklama': yoklama_ozet,
                    'bugunku_dersler': ders_ozet,
                    'kocluk_aktivitesi': kocluk_ozet,
                    'gecikmis_tahsilat': (
                        {
                            **gecikmis_ozet,
                            'bugun_vade_tutar': bugun_vade_ozet['tutar'],
                            'bugun_vade_taksit': bugun_vade_ozet['taksit_sayisi'],
                        }
                        if can_view_finans else None
                    ),
                    'kasa_banka': (
                        {
                            'toplam': kasa_banka_toplam,
                            'kasa_toplam': kasa_toplam,
                            'banka_toplam': banka_toplam,
                            'pos_toplam': pos_toplam,
                            'bu_ay_gelir': bu_ay_finans['gelir'],
                            'bu_ay_gider': bu_ay_finans['gider'],
                            'bu_ay_net': bu_ay_finans['net'],
                        }
                        if can_view_finans else None
                    ),
                    'aktif_personel': aktif_personel,
                },
                'dikkat': {
                    'toplam_kalem': len(dikkat_satirlari),
                    'satirlar': dikkat_satirlari,
                },
                'ajanda': {
                    'pencere_gun': 14,
                    'bugunku_dersler': ders_ozet,
                    'yaklasan_sinavlar': yaklasan_sinavlar,
                    'yaklasan_etkinlikler': yaklasan_etkinlikler,
                    'yaklasan_tatil': yaklasan_tatil,
                    'dogum_gunleri': {
                        'bugun': dogum_gunleri['bugun'],
                        'yarin': dogum_gunleri['yarin'],
                        'yaklasan_7_gun': [
                            b for b in dogum_gunleri['yaklasan'] if b['kalan_gun'] <= 7
                        ][:6],
                        'ozet': dogum_gunleri['ozet'],
                    },
                },
                'trendler': {
                    'gelir_gider_12_ay': gelir_gider_12_ay if can_view_finans else [],
                    'kayit_akisi_12_ay': kayit_akisi_12_ay,
                    'ayrilan_kaynak': 'updated_at_tahmini',
                },
            },
        }

        if not include_legacy:
            return payload

        # Geriye uyumlu özet anahtarları (mevcut entegrasyon testleri için yalnızca include_legacy=True'da üretilir)
        cinsiyet_rows = aktif_kayit.values('ogrenci__cinsiyet').annotate(sayi=Count('id'))
        cinsiyet = {'K': 0, 'E': 0, 'diger': 0}
        for row in cinsiyet_rows:
            key = row['ogrenci__cinsiyet']
            if key == 'K':
                cinsiyet['K'] = row['sayi']
            elif key == 'E':
                cinsiyet['E'] = row['sayi']
            else:
                cinsiyet['diger'] += row['sayi']

        sinif_seviyesi_detay = cls._sinif_seviyesi_cinsiyet_detay(aktif_kayit, kurum_id, sube_id)
        sinif_dagilimi = [{'label': row['label'], 'value': row['toplam']} for row in sinif_seviyesi_detay]
        kayit_12_ay = [{'label': row['label'], 'value': row['yeni']} for row in kayit_akisi_12_ay]
        paket_dagilimi = cls._egitim_paketi_dagilimi(kurum_id, sube_id, egitim_yili_id)

        toplam_personel = personel_svc.get_count(**sube_kw, aktif_only=False)
        gorev_qs = PersonelGorevlendirme.objects.filter(
            kurum_id=kurum_id,
            gorev_sube_id=sube_id,
            aktif_mi=True,
        ).select_related('rol', 'brans')
        if egitim_yili_id:
            gorev_qs = gorev_qs.filter(egitim_yili_id=egitim_yili_id)
        ogretmen_sayisi = gorev_qs.filter(rol__code='ogretmen').values('personel_id').distinct().count()
        idari_sayisi = (
            gorev_qs.exclude(rol__code__in=['ogretmen', 'koc'])
            .values('personel_id')
            .distinct()
            .count()
        )
        personel_turleri = cls._personel_tur_dagilimi(gorev_qs)
        brans_dagilimi = cls._brans_dagilimi(gorev_qs)
        personel_12_ay = cls._personel_ise_giris_12_ay(kurum_id, sube_id, egitim_yili_id, bugun)
        verilen_ders = cls._toplam_ders_saati(kurum_id, sube_id, egitim_yili_id)

        if can_view_finans:
            sozlesme_svc = SozlesmeService()
            ozet = sozlesme_svc.get_ozet(kurum_id, sube_id, egitim_yili_id) if egitim_yili_id else {}
            toplam_kayit = _int_val(ozet.get('toplam_hacim'))
            toplam_tahsil = _int_val(ozet.get('toplam_tahsilat'))
            kalan_tahsil = _int_val(ozet.get('acik_alacak'))
            kasa_hesaplari, banka_hesaplari, _, _ = _mali_hesap_bloklari(kurum_id, sube_id, egitim_yili_id)
            pos_hesaplari, _ = _pos_hesap_bloklari(kurum_id, sube_id)
            kasa_dagilimi = cls._kasa_dagilimi(
                kasa_hesaplari,
                banka_hesaplari,
                kurum_id,
                sube_id,
                egitim_yili_id,
                pos_hesaplari=pos_hesaplari,
            )
            tahsilat_12_ay = cls._aylik_tahsilat_12_ay(kurum_id, sube_id, egitim_yili_id, bugun)
        else:
            toplam_kayit = 0
            toplam_tahsil = 0
            kalan_tahsil = 0
            kasa_dagilimi = []
            tahsilat_12_ay = []

        payload.update({
            'genel': {
                'aktif_ogrenci': aktif_ogrenci,
                'aktif_personel': aktif_personel,
                'aktif_sozlesme': aktif_sozlesme,
                'kasa_banka_toplam': kasa_banka_toplam,
                'kasa_toplam': kasa_toplam,
                'banka_toplam': banka_toplam,
                'pos_toplam': pos_toplam,
            },
            'ogrenci': {
                'kpis': {
                    'aktif': aktif_ogrenci,
                    'pasif': pasif_ogrenci,
                    'aktif_sozlesme': aktif_sozlesme,
                    'yeni_kayit_bu_ay': yeni_kayit_bu_ay,
                },
                'sinif_seviyesi': sinif_dagilimi,
                'sinif_seviyesi_detay': sinif_seviyesi_detay,
                'cinsiyet': [
                    {'label': 'Kız', 'value': cinsiyet['K']},
                    {'label': 'Erkek', 'value': cinsiyet['E']},
                ],
                'cinsiyet_ozet': {
                    'kiz': cinsiyet['K'],
                    'erkek': cinsiyet['E'],
                    'toplam': cinsiyet['K'] + cinsiyet['E'] + cinsiyet['diger'],
                },
                'kayit_12_ay': kayit_12_ay,
                'paket_dagilimi': paket_dagilimi,
                'dogum_gunleri': dogum_gunleri,
            },
            'personel': {
                'kpis': {
                    'toplam': toplam_personel,
                    'ogretmen': ogretmen_sayisi,
                    'idari': idari_sayisi,
                    'verilen_ders_saati': verilen_ders,
                },
                'tur_dagilimi': personel_turleri,
                'brans_dagilimi': brans_dagilimi,
                'ise_giris_12_ay': personel_12_ay,
            },
            'finans': {
                'kpis': {
                    'toplam_kayit': toplam_kayit,
                    'tahsil_edilen': toplam_tahsil,
                    'kalan': kalan_tahsil,
                    'kasa_banka': kasa_banka_toplam,
                },
                'tahsilat_durumu': [
                    {'label': 'Tahsil Edilen', 'value': toplam_tahsil},
                    {'label': 'Kalan Tahsilat', 'value': kalan_tahsil},
                ] if can_view_finans else [],
                'tahsilat_12_ay': tahsilat_12_ay,
                'kasa_dagilimi': kasa_dagilimi,
            },
        })
        return payload

    @classmethod
    def _canli_mali_hesap_toplamlari(cls, kurum_id: int, sube_id: int | None) -> tuple[int, int, int]:
        """Tek SQL agregasyonu ile aktif Kasa/Banka/POS canlı bakiyeleri (devir hariç)."""
        qs = BakiyeHareketi.objects.filter(
            mali_hesap__sube__kurum_id=kurum_id,
            mali_hesap__aktif_mi=True,
            mali_hesap__silindi_mi=False,
        ).exclude(kaynak=HareketKaynagi.DEVIR)
        if sube_id:
            qs = qs.filter(mali_hesap__sube_id=sube_id)

        rows = (
            qs.values('mali_hesap__tip')
            .annotate(
                giris=Sum('tutar', filter=Q(yon=HareketYonu.GIRIS)),
                cikis=Sum('tutar', filter=Q(yon=HareketYonu.CIKIS)),
            )
        )
        kasa_dec = Decimal('0')
        banka_dec = Decimal('0')
        pos_dec = Decimal('0')
        pos_tipler = {
            MaliHesapTipi.POS,
            MaliHesapTipi.SANAL_POS,
            MaliHesapTipi.E_CUZDAN,
            MaliHesapTipi.DIGER,
        }
        for r in rows:
            net = (r['giris'] or Decimal('0')) - (r['cikis'] or Decimal('0'))
            tip = r['mali_hesap__tip']
            if tip == MaliHesapTipi.KASA:
                kasa_dec += net
            elif tip == MaliHesapTipi.BANKA:
                banka_dec += net
            elif tip in pos_tipler:
                pos_dec += net
        return _money_int(kasa_dec), _money_int(banka_dec), _money_int(pos_dec)

    @classmethod
    def _build_dikkat_satirlari(
        cls,
        *,
        yoklama_ozet: dict,
        gecikmis_ozet: dict,
        bugun_vade_ozet: dict,
        mesaj_ozet: dict,
        gorev_ozet: dict,
        risk_ozet: dict,
        can_view_finans: bool,
        can_view_iletisim: bool,
        can_view_risk: bool,
    ) -> list[dict]:
        rows: list[dict] = []

        if yoklama_ozet['bekleyen_sinif'] > 0:
            sinif_preview = ', '.join(yoklama_ozet['bekleyen_sinif_adlari'][:3])
            rows.append({
                'id': 'yoklama_eksik',
                'baslik': 'Yoklaması girilmemiş sınıflar',
                'detay': sinif_preview or 'Bugün için yoklama bekliyor',
                'badge': f"{yoklama_ozet['bekleyen_sinif']} sınıf",
                'sayi': yoklama_ozet['bekleyen_sinif'],
                'oncelik': 'yuksek',
                'href': '/admin/yoklama',
            })

        if can_view_finans and (gecikmis_ozet['taksit_sayisi'] > 0 or bugun_vade_ozet['taksit_sayisi'] > 0):
            parts: list[str] = []
            if gecikmis_ozet['ogrenci_sayisi'] > 0:
                parts.append(f"{gecikmis_ozet['ogrenci_sayisi']} öğrenci · {gecikmis_ozet['taksit_sayisi']} taksit")
            if bugun_vade_ozet['taksit_sayisi'] > 0:
                parts.append(f"bugün {bugun_vade_ozet['taksit_sayisi']} vade")
            rows.append({
                'id': 'gecikmis_tahsilat',
                'baslik': 'Gecikmiş taksitler',
                'detay': ' · '.join(parts),
                'badge': f"₺{gecikmis_ozet['tutar']:,}".replace(',', '.'),
                'sayi': gecikmis_ozet['taksit_sayisi'] + bugun_vade_ozet['taksit_sayisi'],
                'oncelik': 'kritik' if gecikmis_ozet['taksit_sayisi'] > 0 else 'orta',
                'href': '/finans/gecikmis-odemeler',
            })

        if can_view_iletisim and (mesaj_ozet['sohbet_sayisi'] > 0 or mesaj_ozet['destek_gereken'] > 0):
            unread_cnt = mesaj_ozet['sohbet_sayisi']
            sla_cnt = mesaj_ozet['destek_gereken']
            if unread_cnt > 0:
                detay_parts = [f'{unread_cnt} okunmamış sohbet']
                if sla_cnt > 0:
                    detay_parts.append(f'{sla_cnt} SLA destek')
                rows.append({
                    'id': 'whatsapp_bekleyen',
                    'baslik': 'Cevap bekleyen veli mesajları',
                    'detay': ' · '.join(detay_parts),
                    'badge': f'{unread_cnt} sohbet',
                    'sayi': unread_cnt,
                    'oncelik': 'yuksek',
                    'href': '/admin/iletisim/sohbetler',
                })
            else:
                rows.append({
                    'id': 'whatsapp_bekleyen',
                    'baslik': 'SLA destek bekleyen sohbetler',
                    'detay': f'{sla_cnt} okunmuş · takip bekliyor',
                    'badge': f'{sla_cnt} sohbet',
                    'sayi': sla_cnt,
                    'oncelik': 'orta',
                    'href': '/admin/iletisim/sohbetler',
                })

        if gorev_ozet['gorev_sayisi'] > 0:
            rows.append({
                'id': 'gecikmis_gorev',
                'baslik': 'Gecikmiş görevler',
                'detay': f"{gorev_ozet['gorev_sayisi']} görev · {gorev_ozet['atama_sayisi']} açık atama",
                'badge': f"{gorev_ozet['gorev_sayisi']} görev",
                'sayi': gorev_ozet['gorev_sayisi'],
                'oncelik': 'yuksek',
                'href': '/admin/gorevler',
            })

        if can_view_risk and risk_ozet['kayit_sayisi'] > 0:
            rows.append({
                'id': 'riskli_ogrenci',
                'baslik': 'Risk bildirimleri',
                'detay': f"{risk_ozet['ogrenci_sayisi']} öğrenci için bekleyen takip",
                'badge': f"{risk_ozet['kayit_sayisi']} kayıt",
                'sayi': risk_ozet['kayit_sayisi'],
                'oncelik': 'kritik',
                'href': '/admin/coaching/risk',
            })

        return rows

    @classmethod
    def _bugunku_yoklama_ozet(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> dict:
        if not egitim_yili_id:
            return {
                'oran': None,
                'var': 0,
                'gec': 0,
                'yok': 0,
                'izinli': 0,
                'toplam_kayit': 0,
                'yoklama_alinan_sinif': 0,
                'beklenen_sinif': 0,
                'bekleyen_sinif': 0,
                'bekleyen_sinif_adlari': [],
            }

        aktif_sinif_rows = list(
            Sinif.objects.filter(
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
                aktif_mi=True,
                kayitlar__aktif_mi=True,
            )
            .distinct()
            .values('id', 'ad')
        )
        sinif_ad_by_id = {r['id']: r['ad'] for r in aktif_sinif_rows}
        aktif_sinif_ids = set(sinif_ad_by_id.keys())

        sessions_today = ClassPeriodAttendanceSession.objects.filter(
            egitim_yili_id=egitim_yili_id,
            session_date=bugun,
            is_active=True,
            sinif__kurum_id=kurum_id,
            sinif__sube_id=sube_id,
        )
        attended_sinif_ids = set(sessions_today.values_list('sinif_id', flat=True).distinct())

        status_counts = {
            r['status']: r['c']
            for r in (
                ClassPeriodAttendanceRecord.objects.filter(session__in=sessions_today)
                .values('status')
                .annotate(c=Count('id'))
            )
        }
        var_cnt = int(status_counts.get(StudentAttendanceStatus.PRESENT, 0))
        gec_cnt = int(status_counts.get(StudentAttendanceStatus.LATE, 0))
        yok_cnt = int(status_counts.get(StudentAttendanceStatus.ABSENT, 0))
        izinli_cnt = int(status_counts.get(StudentAttendanceStatus.EXCUSED, 0))
        total_kayit = var_cnt + gec_cnt + yok_cnt + izinli_cnt
        katilim_payda = var_cnt + gec_cnt + yok_cnt
        oran = round(((var_cnt + gec_cnt) / katilim_payda) * 100) if katilim_payda > 0 else None

        scheduled_sinif_ids = set(
            LessonSession.objects.filter(
                egitim_yili_id=egitim_yili_id,
                session_date=bugun,
                is_active=True,
                sinif_id__isnull=False,
                sinif__kurum_id=kurum_id,
                sinif__sube_id=sube_id,
            )
            .exclude(status__in=[SessionStatus.CANCELLED, SessionStatus.POSTPONED])
            .values_list('sinif_id', flat=True)
            .distinct()
        ) & aktif_sinif_ids

        if scheduled_sinif_ids:
            expected_sinif_ids = scheduled_sinif_ids
        elif bugun.weekday() < 5 and attended_sinif_ids:
            expected_sinif_ids = aktif_sinif_ids
        else:
            expected_sinif_ids = set()

        bekleyen_ids = sorted(expected_sinif_ids - attended_sinif_ids, key=lambda sid: sinif_ad_by_id.get(sid, ''))
        return {
            'oran': oran,
            'var': var_cnt,
            'gec': gec_cnt,
            'yok': yok_cnt,
            'izinli': izinli_cnt,
            'toplam_kayit': total_kayit,
            'yoklama_alinan_sinif': len(attended_sinif_ids),
            'beklenen_sinif': len(expected_sinif_ids),
            'bekleyen_sinif': len(bekleyen_ids),
            'bekleyen_sinif_adlari': [sinif_ad_by_id[sid] for sid in bekleyen_ids[:5]],
        }

    @classmethod
    def _bugunku_ders_ozet(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> dict:
        if not egitim_yili_id:
            return {'toplam': 0, 'tamamlanan': 0, 'devam_eden': 0, 'planlanan': 0, 'iptal': 0}

        qs = LessonSession.objects.filter(
            egitim_yili_id=egitim_yili_id,
            session_date=bugun,
            is_active=True,
        ).filter(
            Q(sinif__kurum_id=kurum_id, sinif__sube_id=sube_id)
            | Q(private_student__kurum_id=kurum_id, private_student__sube_id=sube_id)
        )
        rows = qs.values('status').annotate(c=Count('id'))
        by_status = {r['status']: int(r['c']) for r in rows}
        iptal = by_status.get(SessionStatus.CANCELLED, 0)
        tamamlanan = by_status.get(SessionStatus.COMPLETED, 0)
        devam_eden = by_status.get(SessionStatus.IN_PROGRESS, 0)
        planlanan = (
            by_status.get(SessionStatus.SCHEDULED, 0)
            + by_status.get(SessionStatus.POSTPONED, 0)
            + by_status.get(SessionStatus.NO_SHOW, 0)
        )
        toplam = tamamlanan + devam_eden + planlanan
        return {
            'toplam': toplam,
            'tamamlanan': tamamlanan,
            'devam_eden': devam_eden,
            'planlanan': planlanan,
            'iptal': iptal,
        }

    @classmethod
    def _kocluk_aktivitesi_ozet(
        cls,
        kurum_id: int,
        sube_id: int,
        bugun: date,
    ) -> dict:
        """Aktif/gecikmiş ödevler ve bugünkü koçluk görüşmeleri (2 hafif sorgu)."""
        odev_agg = ManualAssignment.objects.filter(
            student__kurum_id=kurum_id,
            student__sube_id=sube_id,
            status__in=[
                ManualAssignment.Status.ASSIGNED,
                ManualAssignment.Status.IN_PROGRESS,
                ManualAssignment.Status.OVERDUE,
            ],
        ).aggregate(
            aktif_odev=Count('id'),
            gecikmis_odev=Count('id', filter=Q(status=ManualAssignment.Status.OVERDUE)),
        )
        gorusme_bugun = (
            GorusmeKaydi.objects.filter(
                kurum_id=kurum_id,
                ogrenci__sube_id=sube_id,
                gorusme_tarihi=bugun,
            )
            .exclude(durum='iptal')
            .count()
        )
        return {
            'aktif_odev': int(odev_agg['aktif_odev'] or 0),
            'gecikmis_odev': int(odev_agg['gecikmis_odev'] or 0),
            'gorusme_bugun': int(gorusme_bugun or 0),
        }

    @classmethod
    def _gecikmis_ve_bugun_vade(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> tuple[dict, dict]:
        if not egitim_yili_id:
            empty = {'tutar': 0, 'taksit_sayisi': 0, 'ogrenci_sayisi': 0}
            return empty, dict(empty)

        overdue_agg = get_overdue_taksit_queryset(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            reference_date=bugun,
        ).aggregate(
            tutar=Sum('kalan_tutar'),
            taksit_sayisi=Count('id'),
            ogrenci_sayisi=Count('sozlesme__ogrenci_id', distinct=True),
        )
        overdue = {
            'tutar': _int_val(overdue_agg['tutar']),
            'taksit_sayisi': int(overdue_agg['taksit_sayisi'] or 0),
            'ogrenci_sayisi': int(overdue_agg['ogrenci_sayisi'] or 0),
        }

        today_agg = get_upcoming_taksit_queryset(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            baslangic=bugun,
            bitis=bugun,
        ).aggregate(
            tutar=Sum('kalan_tutar'),
            taksit_sayisi=Count('id'),
            ogrenci_sayisi=Count('sozlesme__ogrenci_id', distinct=True),
        )
        due_today = {
            'tutar': _int_val(today_agg['tutar']),
            'taksit_sayisi': int(today_agg['taksit_sayisi'] or 0),
            'ogrenci_sayisi': int(today_agg['ogrenci_sayisi'] or 0),
        }
        return overdue, due_today

    @classmethod
    def _cevaplanmamis_mesaj_ozet(cls, kurum_id: int, sube_id: int, *, user=None) -> dict:
        qs = ConversationRepository.list_by_kurum_and_sube(
            kurum_id, sube_id, exclude_archived=True,
        )
        if user is not None:
            qs = filter_conversations_for_user(
                qs, user, kurum_id=kurum_id, sube_id=sube_id,
            )
        unread_qs = qs.filter(unread_count_coach__gt=0)
        if user is not None:
            unread_qs = ConversationRepository.exclude_cleared_notifications(unread_qs, user)
        return {
            'sohbet_sayisi': unread_qs.count(),
            'destek_gereken': qs.filter(status=ConversationStatus.NEEDS_SUPPORT).count(),
        }

    @classmethod
    def _gecikmis_gorev_ozet(cls, kurum_id: int, sube_id: int, bugun: date) -> dict:
        start_of_today, _ = _day_bounds(bugun)
        qs = (
            GorevAtama.objects.filter(
                gorev__kurum_id=kurum_id,
                gorev__is_deleted=False,
                gorev__son_tarih__lt=start_of_today,
                durum__in=[
                    GorevDurum.BEKLIYOR,
                    GorevDurum.BASLADI,
                    GorevDurum.DEVAM_EDIYOR,
                ],
            )
            .filter(Q(gorev__sube_id=sube_id) | Q(gorev__sube_id__isnull=True))
            .exclude(gorev__gorev_tipi__kod__iexact='BILGILENDIRME')
        )
        agg = qs.aggregate(
            gorev_sayisi=Count('gorev_id', distinct=True),
            atama_sayisi=Count('id'),
        )
        return {
            'gorev_sayisi': int(agg['gorev_sayisi'] or 0),
            'atama_sayisi': int(agg['atama_sayisi'] or 0),
        }

    @classmethod
    def _bekleyen_risk_ozet(cls, kurum_id: int, sube_id: int) -> dict:
        agg = CoachingEvent.objects.filter(
            event_type='RISK',
            status='pending',
            student__kurum_id=kurum_id,
            student__sube_id=sube_id,
        ).aggregate(
            kayit_sayisi=Count('id'),
            ogrenci_sayisi=Count('student_id', distinct=True),
        )
        return {
            'kayit_sayisi': int(agg['kayit_sayisi'] or 0),
            'ogrenci_sayisi': int(agg['ogrenci_sayisi'] or 0),
        }

    @classmethod
    def _yaklasan_sinavlar(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> list[dict]:
        """Birincil kaynak: Deneme Takvimi (SinavTakvim). Boşsa ölçme Exam kayıtları."""
        end_date = bugun + timedelta(days=30)
        takvim_rows = list(
            SinavTakvim.objects.filter(
                aktif=True,
                kurum_id=kurum_id,
                tarih__gte=bugun,
                tarih__lte=end_date,
            ).order_by('tarih', 'saat', 'id')[:6]
        )
        if takvim_rows:
            return [
                {
                    'id': st.id,
                    'ad': st.baslik,
                    'tur': st.get_tur_display(),
                    'tarih': st.tarih.isoformat(),
                    'kalan_gun': (st.tarih - bugun).days,
                }
                for st in takvim_rows
            ]

        qs = Exam.objects.filter(
            is_active=True,
            kurum_id=kurum_id,
            sube_id=sube_id,
            exam_date__gte=bugun,
            exam_date__lte=end_date,
        )
        if egitim_yili_id:
            qs = qs.filter(egitim_yili_id=egitim_yili_id)
        rows = qs.order_by('exam_date', 'id')[:6]
        return [
            {
                'id': ex.id,
                'ad': ex.name,
                'tur': ex.get_exam_type_display(),
                'tarih': ex.exam_date.isoformat() if ex.exam_date else None,
                'kalan_gun': (ex.exam_date - bugun).days if ex.exam_date else 0,
            }
            for ex in rows
        ]

    @classmethod
    def _kurum_takvim_qs(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        start_dt: datetime,
        end_dt: datetime,
    ):
        """Yalnızca kurumsal takvim kayıtları (bireysel koçluk ödev/görüşme hariç)."""
        qs = (
            Event.objects.filter(
                is_deleted=False,
                kurum_id=kurum_id,
                baslangic__gte=start_dt,
                baslangic__lt=end_dt,
            )
            .filter(Q(sube_id=sube_id) | Q(sube_id__isnull=True))
            .exclude(durum=EventStatus.CANCELLED)
            .exclude(
                event_type__kategori__in=[
                    EventCategory.ODEV,
                    EventCategory.CALISMA,
                    EventCategory.GORUSME,
                ],
            )
            .exclude(kaynak_modul='coaching')
            .select_related('event_type')
        )
        if egitim_yili_id:
            qs = qs.filter(Q(egitim_yili_id=egitim_yili_id) | Q(egitim_yili_id__isnull=True))
        return qs

    @classmethod
    def _yaklasan_etkinlikler(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
        *,
        exclude_id: str | None = None,
    ) -> list[dict]:
        start_today, _ = _day_bounds(bugun)
        end_window = start_today + timedelta(days=14)
        qs = cls._kurum_takvim_qs(kurum_id, sube_id, egitim_yili_id, start_today, end_window)
        if exclude_id:
            qs = qs.exclude(id=exclude_id)
        result: list[dict] = []
        for ev in qs.order_by('baslangic')[:6]:
            local_start = timezone.localtime(ev.baslangic)
            result.append({
                'id': str(ev.id),
                'baslik': _clean_event_title(ev.baslik),
                'tur': ev.event_type.ad if ev.event_type_id else 'Etkinlik',
                'kategori': ev.event_type.kategori if ev.event_type_id else 'DIGER',
                'renk': ev.renk or (ev.event_type.renk if ev.event_type_id else '#0262a7'),
                'tarih': local_start.date().isoformat(),
                'saat': None if ev.tum_gun else local_start.strftime('%H:%M'),
                'tum_gun': ev.tum_gun,
                'kalan_gun': (local_start.date() - bugun).days,
            })
        return result

    @classmethod
    def _yaklasan_tatil(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> dict | None:
        start_today, _ = _day_bounds(bugun)
        end_window = start_today + timedelta(days=30)
        ev = (
            cls._kurum_takvim_qs(kurum_id, sube_id, egitim_yili_id, start_today, end_window)
            .filter(event_type__kategori=EventCategory.TATIL)
            .order_by('baslangic')
            .first()
        )
        if not ev:
            return None
        local_start = timezone.localtime(ev.baslangic)
        return {
            'id': str(ev.id),
            'baslik': _clean_event_title(ev.baslik),
            'tarih': local_start.date().isoformat(),
            'kalan_gun': (local_start.date() - bugun).days,
        }

    @classmethod
    def _gelir_gider_12_ay(
        cls,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id: int | None,
        bugun: date,
    ) -> tuple[list[dict], dict]:
        keys = _month_keys_last_12(bugun)
        start = bugun.replace(day=1) - relativedelta(months=11)
        gelir_map: dict[str, int] = defaultdict(int)
        gider_map: dict[str, int] = defaultdict(int)

        if egitim_yili_id:
            # 1) Sözleşme tahsilatları
            base_soz = Sozlesme.objects.filter(
                kurum_id=kurum_id,
                sube_id=sube_id,
                egitim_yili_id=egitim_yili_id,
            ).exclude(durum__in=[SozlesmeDurum.TASLAK, SozlesmeDurum.IPTAL])
            tahsil_rows = (
                Tahsilat.objects.filter(
                    sozlesme__in=base_soz,
                    durum=TahsilatDurum.AKTIF,
                    tahsilat_tarihi__gte=start,
                    tahsilat_tarihi__lte=bugun,
                )
                .exclude(tahsilat_turu=TahsilatTuru.IADE)
                .annotate(ay=TruncMonth('tahsilat_tarihi'))
                .values('ay')
                .annotate(tutar=Sum('tutar'))
            )
            for r in tahsil_rows:
                if r['ay']:
                    gelir_map[r['ay'].strftime('%Y-%m')] += _money_int(r['tutar'] or 0)

            # 2) Ek gelir tahsilatları (nakit/banka girişi olanlar)
            gt_q = (
                Q(
                    gelir_kaydi__kurum_id=kurum_id,
                    durum=OdemeDurum.TAMAMLANDI,
                    tahsilat_tarihi__gte=start,
                    tahsilat_tarihi__lte=bugun,
                )
                & gelir_gercek_tahsilat_q()
                & _context_scope_q(
                    sube_id=sube_id,
                    egitim_yili_id=egitim_yili_id,
                    sube_field='gelir_kaydi__sube_id',
                    yil_field='gelir_kaydi__egitim_yili_id',
                )
            )
            for r in (
                GelirTahsilat.objects.filter(gt_q)
                .annotate(ay=TruncMonth('tahsilat_tarihi'))
                .values('ay')
                .annotate(tutar=Sum('tutar'))
            ):
                if r['ay']:
                    gelir_map[r['ay'].strftime('%Y-%m')] += _money_int(r['tutar'] or 0)

            # 3) Bağımsız cari tahsilatlar (çift sayım önlenmiş)
            ch_q = (
                Q(
                    kurum_id=kurum_id,
                    islem_turu=CariHareketTuru.TAHSILAT,
                    islem_tarihi__gte=start,
                    islem_tarihi__lte=bugun,
                )
                & cari_bagimsiz_tahsilat_q()
                & _context_scope_q(
                    sube_id=sube_id,
                    egitim_yili_id=egitim_yili_id,
                    sube_field='sube_id',
                    yil_field='egitim_yili_id',
                )
            )
            for r in (
                CariHareket.objects.filter(ch_q)
                .annotate(ay=TruncMonth('islem_tarihi'))
                .values('ay')
                .annotate(tutar=Sum('tutar'))
            ):
                if r['ay']:
                    gelir_map[r['ay'].strftime('%Y-%m')] += _money_int(r['tutar'] or 0)

            # 4) Ödenmiş giderler (nakit bazlı)
            go_q = (
                Q(
                    gider_kaydi__kurum_id=kurum_id,
                    durum=OdemeDurum.TAMAMLANDI,
                    odeme_tarihi__gte=start,
                    odeme_tarihi__lte=bugun,
                )
                & _context_scope_q(
                    sube_id=sube_id,
                    egitim_yili_id=egitim_yili_id,
                    sube_field='gider_kaydi__sube_id',
                    yil_field='gider_kaydi__egitim_yili_id',
                )
            )
            for r in (
                GiderOdeme.objects.filter(go_q)
                .annotate(ay=TruncMonth('odeme_tarihi'))
                .values('ay')
                .annotate(tutar=Sum('tutar'))
            ):
                if r['ay']:
                    gider_map[r['ay'].strftime('%Y-%m')] += _money_int(r['tutar'] or 0)

        series: list[dict] = []
        for ym in keys:
            g = gelir_map.get(ym, 0)
            c = gider_map.get(ym, 0)
            series.append({
                'ay': ym,
                'label': _month_label(ym),
                'gelir': g,
                'gider': c,
                'net': g - c,
            })
        cur_ym = bugun.strftime('%Y-%m')
        bu_ay_gelir = gelir_map.get(cur_ym, 0)
        bu_ay_gider = gider_map.get(cur_ym, 0)
        return series, {
            'gelir': bu_ay_gelir,
            'gider': bu_ay_gider,
            'net': bu_ay_gelir - bu_ay_gider,
        }

    @classmethod
    def _kayit_akisi_12_ay(cls, kayit_qs, bugun: date) -> tuple[list[dict], int]:
        start = bugun.replace(day=1) - relativedelta(months=11)
        start_dt, _ = _day_bounds(start)
        _, end_dt = _day_bounds(bugun)

        yeni_rows = (
            kayit_qs.filter(kayit_tarihi__gte=start, kayit_tarihi__lte=bugun)
            .annotate(ay=TruncMonth('kayit_tarihi'))
            .values('ay')
            .annotate(sayi=Count('id'))
        )
        yeni_map = {r['ay'].strftime('%Y-%m'): int(r['sayi']) for r in yeni_rows if r['ay']}

        # Not: OgrenciKayit modelinde ayrı ayrilma_tarihi alanı olmadığı için
        # pasif kayıtların updated_at ayı tahmini ayrılan metriği olarak kullanılır.
        ayrilan_rows = (
            kayit_qs.filter(aktif_mi=False, updated_at__gte=start_dt, updated_at__lt=end_dt)
            .annotate(ay=TruncMonth('updated_at'))
            .values('ay')
            .annotate(sayi=Count('id'))
        )
        ayrilan_map = {r['ay'].strftime('%Y-%m'): int(r['sayi']) for r in ayrilan_rows if r['ay']}

        series = [
            {
                'ay': ym,
                'label': _month_label(ym),
                'yeni': yeni_map.get(ym, 0),
                'ayrilan': ayrilan_map.get(ym, 0),
            }
            for ym in _month_keys_last_12(bugun)
        ]
        cur_ym = bugun.strftime('%Y-%m')
        return series, ayrilan_map.get(cur_ym, 0)

    @staticmethod
    def _resolve_sinif_seviyesi_kayit(kayit) -> tuple[int | None, str, int]:
        if kayit.sinif_seviyesi_id and kayit.sinif_seviyesi:
            sv = kayit.sinif_seviyesi
            return sv.id, sv.ad or 'Belirsiz', sv.sira or 0
        sinif = kayit.sinif
        if sinif and sinif.sinif_seviyesi_id and sinif.sinif_seviyesi:
            sv = sinif.sinif_seviyesi
            return sv.id, sv.ad or 'Belirsiz', sv.sira or 0
        return None, 'Belirsiz', 999

    @classmethod
    def _sinif_seviyesi_cinsiyet_detay(cls, kayit_qs, kurum_id: int, sube_id: int) -> list[dict]:
        merged: dict[int, dict] = {}
        kayitlar = kayit_qs.select_related(
            'ogrenci',
            'sinif_seviyesi',
            'sinif__sinif_seviyesi',
        )
        for kayit in kayitlar.iterator():
            sid, label, sira = cls._resolve_sinif_seviyesi_kayit(kayit)
            key = sid if sid is not None else 0
            if key not in merged:
                merged[key] = {
                    'label': label,
                    'sira': sira,
                    'kiz': 0,
                    'erkek': 0,
                    'toplam': 0,
                }
            cins = kayit.ogrenci.cinsiyet
            if cins == 'K':
                merged[key]['kiz'] += 1
            elif cins == 'E':
                merged[key]['erkek'] += 1
            merged[key]['toplam'] += 1

        seviyeler = SinifSeviyesi.objects.filter(
            kurum_id=kurum_id, sube_id=sube_id, aktif_mi=True,
        ).order_by('sira', 'ad')
        result: list[dict] = []
        seen: set[int] = set()
        for sv in seviyeler:
            seen.add(sv.id)
            entry = merged.get(sv.id, {'label': sv.ad, 'sira': sv.sira or 0, 'kiz': 0, 'erkek': 0, 'toplam': 0})
            result.append({
                'label': entry['label'],
                'kiz': entry['kiz'],
                'erkek': entry['erkek'],
                'toplam': entry['toplam'],
                'value': entry['toplam'],
            })
        extras = [
            merged[k] for k in merged if k not in seen and k != 0
        ]
        extras.sort(key=lambda x: x['sira'])
        for entry in extras:
            result.append({
                'label': entry['label'],
                'kiz': entry['kiz'],
                'erkek': entry['erkek'],
                'toplam': entry['toplam'],
                'value': entry['toplam'],
            })
        if 0 in merged and merged[0]['toplam'] > 0:
            entry = merged[0]
            result.append({
                'label': entry['label'],
                'kiz': entry['kiz'],
                'erkek': entry['erkek'],
                'toplam': entry['toplam'],
                'value': entry['toplam'],
            })
        return result

    @classmethod
    def _yaklasan_dogum_gunleri(cls, aktif_kayit, bugun: date, *, limit: int = 24, pencere: int = 30) -> dict:
        kayitlar = aktif_kayit.filter(
            ogrenci__dogum_tarihi__isnull=False,
        ).select_related(
            'ogrenci',
            'sinif',
            'sinif_seviyesi',
            'sinif__sinif_seviyesi',
        )
        items: list[dict] = []
        from apps.ogrenci.services.kayit_turu import (
            deneme_kulubu_codes,
            is_gunu_birlik_kayit,
            looks_like_deneme_kulubu,
        )

        # N+1 önlemi: wizard_lookup_option tablosu döngü öncesi tek kez okunur.
        deneme_codes = deneme_kulubu_codes()

        for kayit in kayitlar.iterator():
            ogrenci = kayit.ogrenci
            dogum = ogrenci.dogum_tarihi
            if not dogum:
                continue
            code = (getattr(ogrenci, 'kayit_turu', None) or '').strip()
            if is_gunu_birlik_kayit(ogrenci) or (
                code and (looks_like_deneme_kulubu(code) or code in deneme_codes)
            ):
                continue
            sonraki = _next_birthday(dogum, bugun)
            kalan = (sonraki - bugun).days
            if kalan > pencere:
                continue
            _, sinif_label, _ = cls._resolve_sinif_seviyesi_kayit(kayit)
            if kayit.sinif and kayit.sinif.ad:
                sinif_goster = kayit.sinif.ad
            else:
                sinif_goster = sinif_label
            yas = sonraki.year - dogum.year
            items.append({
                'ogrenci_id': ogrenci.id,
                'ad_soyad': f'{ogrenci.ad} {ogrenci.soyad}'.strip(),
                'sinif': sinif_goster,
                'dogum_gunu': _format_dogum_gunu(sonraki),
                'yas': yas,
                'kalan_gun': kalan,
                'etiket': _dogum_gunu_etiket(kalan),
            })
        items.sort(key=lambda x: (x['kalan_gun'], x['ad_soyad']))
        bugun_list = [i for i in items if i['kalan_gun'] == 0]
        yarin_list = [i for i in items if i['kalan_gun'] == 1]
        return {
            'bugun': bugun_list,
            'yarin': yarin_list,
            'yaklasan': items[:limit],
            'ozet': {
                'bugun': len(bugun_list),
                'yarin': len(yarin_list),
                'otuz_gun_icinde': len(items),
            },
        }

    @classmethod
    def _egitim_paketi_dagilimi(cls, kurum_id, sube_id, egitim_yili_id) -> list[dict]:
        if not egitim_yili_id:
            return []
        qs = Sozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
            durum=SozlesmeDurum.AKTIF,
        )
        rows = (
            qs.values('paket_adi')
            .annotate(sayi=Count('id'))
            .order_by('-sayi')[:12]
        )
        return [
            {'label': (r['paket_adi'] or 'Belirtilmemiş')[:40], 'value': r['sayi']}
            for r in rows
        ]

    @classmethod
    def _personel_tur_dagilimi(cls, gorev_qs) -> list[dict]:
        counts: dict[str, int] = defaultdict(int)
        seen: set[tuple[int, str]] = set()
        for g in gorev_qs.iterator():
            key = (g.personel_id, _personel_tur_key(g.rol.code if g.rol else None))
            if key in seen:
                continue
            seen.add(key)
            counts[key[1]] += 1
        order = ['ogretmen', 'koc', 'rehber', 'muhasebe', 'sekreterya', 'yonetim', 'diger']
        return [
            {'label': PERSONEL_TUR_LABELS[k], 'value': counts.get(k, 0)}
            for k in order
            if counts.get(k, 0) > 0
        ] or [{'label': PERSONEL_TUR_LABELS['diger'], 'value': 0}]

    @classmethod
    def _brans_dagilimi(cls, gorev_qs) -> list[dict]:
        rows = (
            gorev_qs.filter(rol__code='ogretmen', brans_id__isnull=False)
            .values('brans__ad')
            .annotate(sayi=Count('personel_id', distinct=True))
            .order_by('-sayi')[:15]
        )
        return [{'label': r['brans__ad'] or '—', 'value': r['sayi']} for r in rows]

    @classmethod
    def _personel_ise_giris_12_ay(cls, kurum_id, sube_id, egitim_yili_id, bugun: date) -> list[dict]:
        start = bugun.replace(day=1) - relativedelta(months=11)
        qs = PersonelSozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            baslangic_tarihi__gte=start,
            baslangic_tarihi__lte=bugun,
        )
        if egitim_yili_id:
            qs = qs.filter(egitim_yili_id=egitim_yili_id)
        rows = (
            qs.annotate(ay=TruncMonth('baslangic_tarihi'))
            .values('ay')
            .annotate(sayi=Count('id'))
        )
        by_month = {r['ay'].strftime('%Y-%m'): r['sayi'] for r in rows if r['ay']}
        return [
            {'label': _month_label(ym), 'value': by_month.get(ym, 0)}
            for ym in _month_keys_last_12(bugun)
        ]

    @classmethod
    def _toplam_ders_saati(cls, kurum_id, sube_id, egitim_yili_id) -> float:
        soz_qs = PersonelSozlesme.objects.filter(kurum_id=kurum_id, sube_id=sube_id)
        if egitim_yili_id:
            soz_qs = soz_qs.filter(egitim_yili_id=egitim_yili_id)
        agg = AylikHakedis.objects.filter(sozlesme__in=soz_qs).aggregate(t=Sum('toplam_ders_saati'))
        return round(_float_val(agg['t']), 1)

    @classmethod
    def _aylik_tahsilat_12_ay(cls, kurum_id, sube_id, egitim_yili_id, bugun: date) -> list[dict]:
        if not egitim_yili_id:
            return [{'label': _month_label(ym), 'value': 0} for ym in _month_keys_last_12(bugun)]
        start = bugun.replace(day=1) - relativedelta(months=11)
        base = Sozlesme.objects.filter(
            kurum_id=kurum_id,
            sube_id=sube_id,
            egitim_yili_id=egitim_yili_id,
        ).exclude(durum__in=[SozlesmeDurum.TASLAK, SozlesmeDurum.IPTAL])
        rows = (
            Tahsilat.objects.filter(
                sozlesme__in=base,
                durum=TahsilatDurum.AKTIF,
                tahsilat_tarihi__gte=start,
                tahsilat_tarihi__lte=bugun,
            )
            .exclude(tahsilat_turu=TahsilatTuru.IADE)
            .annotate(ay=TruncMonth('tahsilat_tarihi'))
            .values('ay')
            .annotate(tutar=Sum('tutar'))
        )
        by_month = {r['ay'].strftime('%Y-%m'): _int_val(r['tutar']) for r in rows if r['ay']}
        return [
            {'label': _month_label(ym), 'value': by_month.get(ym, 0)}
            for ym in _month_keys_last_12(bugun)
        ]

    @classmethod
    def _kasa_dagilimi(
        cls,
        kasa_hesaplari: list,
        banka_hesaplari: list,
        kurum_id: int,
        sube_id: int,
        egitim_yili_id,
        *,
        pos_hesaplari: list | None = None,
    ) -> list[dict]:
        """
        Kasa/banka/POS/Diğer bakiye dağılımı — hepsi CANLI BakiyeHareketi bakiyesinden.

        Üstteki kasa_banka_toplam KPI'sı Nakit + Banka + POS + Diğer canlı
        bakiyelerinin tamamını içerir; bu liste aynı canlı hesap kümesini grup
        bazında sunar (build() çağrısından pos_hesaplari geçilirse ekstra sorgu yapılmaz).
        """
        from apps.finans.application.dashboard_overview_service import _mali_hesap_canli_bakiyeler

        groups = {
            'Nakit': sum(int(h.get('donem_sonu_bakiye') or 0) for h in kasa_hesaplari),
            'Banka Hesapları': sum(int(h.get('donem_sonu_bakiye') or 0) for h in banka_hesaplari),
            'POS Hesapları': 0,
            'Diğer Hesaplar': 0,
        }

        if pos_hesaplari is None:
            diger_tipler = [
                MaliHesapTipi.POS,
                MaliHesapTipi.SANAL_POS,
                MaliHesapTipi.E_CUZDAN,
                MaliHesapTipi.DIGER,
            ]
            pos_hesaplari = _mali_hesap_canli_bakiyeler(kurum_id, sube_id, tipler=diger_tipler)

        for h in pos_hesaplari:
            tip = h.get('mali_hesap_tip') or ''
            bakiye = _int_val(h.get('donem_sonu_bakiye'))
            if tip in (MaliHesapTipi.POS, MaliHesapTipi.SANAL_POS):
                groups['POS Hesapları'] += bakiye
            else:
                groups['Diğer Hesaplar'] += bakiye

        return [{'label': k, 'value': v} for k, v in groups.items() if v]
