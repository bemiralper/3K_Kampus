"""
Geciken Taksitler — tahsilat takip merkezi veri katmanı.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from collections import defaultdict

from django.db.models import Count, Max, Min, Q, QuerySet, Sum
from django.utils import timezone

from apps.communication.application.integration_hooks import (
    SOURCE_ODEME,
    already_sent,
    recently_sent_within_hours,
)
from apps.odeme_takip.domain.enums import TahsilatDurum, TahsilatTuru, TaksitDurum
from apps.odeme_takip.domain.models import Tahsilat, Taksit
from apps.odeme_takip.domain.overdue import (
    active_sozlesme_q,
    gecikme_gunu,
    get_overdue_taksit_queryset,
    get_upcoming_taksit_queryset,
    overdue_base_q,
)


@dataclass
class OverdueTrackingParams:
    kurum_id: int
    sube_id: int | None = None
    egitim_yili_id: int | None = None
    durum: str = 'gecikmis'  # gecikmis | bugun_vadeli | yaklasan
    baslangic: date | None = None
    bitis: date | None = None
    sinif_id: int | None = None
    ogrenci_id: int | None = None
    rehber_id: int | None = None
    gecikme_araligi: str | None = None  # 1-7 | 8-15 | 16-30 | 30+
    min_tutar: int | None = None
    max_tutar: int | None = None
    min_gecikme_gun: int | None = None
    arama: str = ''
    ordering: str = '-gecikme_gun'
    page: int = 1
    page_size: int = 25


OVERDUE_EXPORT_COLUMNS = [
    {'key': 'ogrenci_adi', 'label': 'Öğrenci'},
    {'key': 'ogrenci_no', 'label': 'Numara'},
    {'key': 'veli_adi', 'label': 'Veli'},
    {'key': 'veli_telefon', 'label': 'Telefon'},
    {'key': 'sube_ad', 'label': 'Şube'},
    {'key': 'sinif_ad', 'label': 'Sınıf'},
    {'key': 'rehber_ogretmen', 'label': 'Rehber Öğretmen'},
    {'key': 'sozlesme_no', 'label': 'Sözleşme No'},
    {'key': 'taksit_no', 'label': 'Taksit No'},
    {'key': 'vade_tarihi', 'label': 'Son Ödeme Tarihi'},
    {'key': 'gecikme_gun', 'label': 'Gecikme Günü'},
    {'key': 'taksit_tutari', 'label': 'Taksit Tutarı'},
    {'key': 'sozlesme_tutari', 'label': 'Toplam Sözleşme Tutarı'},
    {'key': 'toplam_odenen', 'label': 'Toplam Ödenen'},
    {'key': 'toplam_kalan_borc', 'label': 'Toplam Kalan Borç'},
    {'key': 'son_tahsilat_tutari', 'label': 'Son Ödeme Tutarı'},
    {'key': 'toplam_gecikmis_tutar', 'label': 'Geciken Toplam Tutar'},
    {'key': 'kalan_tutar', 'label': 'Kalan Borç'},
    {'key': 'son_tahsilat_tarihi', 'label': 'Son Tahsilat'},
    {'key': 'durum_label', 'label': 'Durum'},
]


def resolve_export_columns(
    all_columns: list[dict[str, str]],
    requested: str | None,
) -> list[dict[str, str]]:
    """İstemciden gelen columns=ogrenci_adi,veli_adi ile export sütunlarını filtreler."""
    if not requested or not str(requested).strip():
        return all_columns
    keys = [k.strip() for k in str(requested).split(',') if k.strip()]
    col_map = {c['key']: c for c in all_columns}
    filtered = [col_map[k] for k in keys if k in col_map]
    return filtered if filtered else all_columns


# Filtre, özet kartı, dağılım ve durum etiketi aynı sınırları kullanır.
# None üst sınır = sınırsız. "30+" 31. günden başlar.
GECIKME_ARALIKLARI: dict[str, tuple[int, int | None]] = {
    '1-7': (1, 7),
    '8-15': (8, 15),
    '16-30': (16, 30),
    '30+': (31, None),
}


def _gecikme_araligi(gecikme: int) -> str | None:
    for key, (alt, ust) in GECIKME_ARALIKLARI.items():
        if gecikme >= alt and (ust is None or gecikme <= ust):
            return key
    return None


def _durum_label(gecikme: int, *, liste_durumu: str) -> str:
    if liste_durumu == 'bugun_vadeli':
        return 'Bugün Vadeli'
    if liste_durumu == 'yaklasan':
        return 'Yaklaşan Vade'
    aralik = _gecikme_araligi(gecikme)
    return f'{aralik} Gün Gecikmiş' if aralik else 'Gecikmiş'


def _durum_renk(gecikme: int, *, liste_durumu: str) -> str:
    if liste_durumu in ('bugun_vadeli', 'yaklasan'):
        return 'blue'
    if gecikme >= GECIKME_ARALIKLARI['30+'][0]:
        return 'red'
    if gecikme >= 8:
        return 'orange'
    return 'yellow'


class OverdueTrackingService:
    """Geciken taksit listesi, özet ve detay."""

    def build_queryset(self, params: OverdueTrackingParams) -> QuerySet:
        today = timezone.localdate()
        durum = (params.durum or 'gecikmis').lower()

        if durum == 'bugun_vadeli':
            qs = (
                Taksit.objects.filter(
                    vade_tarihi=today,
                    kalan_tutar__gt=0,
                    durum__in=[
                        TaksitDurum.BEKLEMEDE,
                        TaksitDurum.KISMI_ODENDI,
                        TaksitDurum.GECIKTI,
                    ],
                )
                .filter(active_sozlesme_q(
                    kurum_id=params.kurum_id,
                    sube_id=params.sube_id,
                    egitim_yili_id=params.egitim_yili_id,
                ))
            )
        elif durum == 'yaklasan':
            bitis = today + timedelta(days=30)
            qs = get_upcoming_taksit_queryset(
                kurum_id=params.kurum_id,
                sube_id=params.sube_id,
                egitim_yili_id=params.egitim_yili_id,
                baslangic=today + timedelta(days=1),
                bitis=bitis,
                arama='',
            )
        else:
            qs = get_overdue_taksit_queryset(
                kurum_id=params.kurum_id,
                sube_id=params.sube_id,
                egitim_yili_id=params.egitim_yili_id,
                min_gecikme_gun=params.min_gecikme_gun,
                arama='',
            )

        qs = qs.select_related(
            'sozlesme__ogrenci',
            'sozlesme__veli',
            'sozlesme__sube',
            'sozlesme__egitim_yili',
            'sozlesme__kurum',
            'sozlesme__ogrenci_kayit__sinif',
        )

        if params.baslangic:
            qs = qs.filter(vade_tarihi__gte=params.baslangic)
        if params.bitis:
            qs = qs.filter(vade_tarihi__lte=params.bitis)

        if params.sinif_id:
            qs = qs.filter(sozlesme__ogrenci_kayit__sinif_id=params.sinif_id)

        if params.ogrenci_id:
            qs = qs.filter(sozlesme__ogrenci_id=params.ogrenci_id)

        if params.rehber_id:
            from apps.coaching.models import CoachStudentAssignment

            ogrenci_ids = CoachStudentAssignment.objects.filter(
                coach_id=params.rehber_id,
                is_primary=True,
            ).filter(
                Q(end_date__isnull=True) | Q(end_date__gte=today),
            ).values_list('student_id', flat=True)
            qs = qs.filter(sozlesme__ogrenci_id__in=ogrenci_ids)

        if params.gecikme_araligi and durum == 'gecikmis':
            qs = self._apply_gecikme_araligi(qs, params.gecikme_araligi, today)

        arama = (params.arama or '').strip()
        if arama:
            qs = qs.filter(
                Q(sozlesme__sozlesme_no__icontains=arama)
                | Q(sozlesme__ogrenci__ad__icontains=arama)
                | Q(sozlesme__ogrenci__soyad__icontains=arama)
                | Q(sozlesme__ogrenci_kayit__okul_no__icontains=arama)
                | Q(sozlesme__veli__ad__icontains=arama)
                | Q(sozlesme__veli__soyad__icontains=arama)
                | Q(sozlesme__veli__telefon__icontains=arama)
            )

        order_map = {
            'vade_tarihi': 'vade_tarihi',
            '-vade_tarihi': '-vade_tarihi',
            'kalan_tutar': 'kalan_tutar',
            '-kalan_tutar': '-kalan_tutar',
            'gecikme_gun': 'vade_tarihi',
            '-gecikme_gun': '-vade_tarihi',
            'ogrenci_adi': 'sozlesme__ogrenci__ad',
            '-ogrenci_adi': '-sozlesme__ogrenci__ad',
            'taksit_no': 'taksit_no',
            '-taksit_no': '-taksit_no',
        }
        return qs.order_by(order_map.get(params.ordering, '-vade_tarihi'))

    @staticmethod
    def _apply_gecikme_araligi(qs: QuerySet, aralik: str, today: date) -> QuerySet:
        bounds = GECIKME_ARALIKLARI.get(aralik)
        if not bounds:
            return qs
        min_g, max_g = bounds
        qs = qs.filter(vade_tarihi__lte=today - timedelta(days=min_g))
        if max_g is not None:
            qs = qs.filter(vade_tarihi__gte=today - timedelta(days=max_g))
        return qs

    @staticmethod
    def _filter_groups_by_tutar(groups: list[dict], params: OverdueTrackingParams) -> list[dict]:
        """Min/Max tutar, satırda görünen öğrenci toplamına uygulanır."""
        if params.min_tutar:
            groups = [g for g in groups if (g.get('grup_kalan') or 0) >= params.min_tutar]
        if params.max_tutar:
            groups = [g for g in groups if (g.get('grup_kalan') or 0) <= params.max_tutar]
        return groups

    @staticmethod
    def _attach_group_kalan_borc(qs: QuerySet, groups: list[dict]) -> None:
        """Satırdaki "Toplam Kalan Borç" ile aynı değeri sıralama için gruplara yazar."""
        from apps.odeme_takip.domain.contract_scope import DENEME_SATIS_MARKER
        from apps.odeme_takip.domain.models import Sozlesme

        pairs = list(
            qs.order_by().values_list('sozlesme__ogrenci_id', 'sozlesme_id').distinct()
        )
        sozlesme_ids = {sid for _, sid in pairs}
        if not sozlesme_ids:
            return
        odenen = {
            row['sozlesme_id']: int(row['toplam'] or 0)
            for row in Tahsilat.objects.filter(
                sozlesme_id__in=sozlesme_ids,
                durum=TahsilatDurum.AKTIF,
            ).exclude(tahsilat_turu=TahsilatTuru.IADE)
            .values('sozlesme_id').annotate(toplam=Sum('tutar'))
        }
        kalan: dict[int, int] = {}
        for soz in Sozlesme.objects.filter(id__in=sozlesme_ids).only('id', 'net_tutar', 'notlar'):
            if DENEME_SATIS_MARKER in (soz.notlar or ''):
                kalan[soz.id] = int(soz.kalan_borc or 0)
            else:
                kalan[soz.id] = int(soz.net_tutar or 0) - odenen.get(soz.id, 0)
        by_ogrenci: dict[int | None, int] = defaultdict(int)
        for oid, sid in pairs:
            by_ogrenci[oid] += kalan.get(sid, 0)
        for g in groups:
            g['grup_kalan_borc'] = by_ogrenci.get(g.get('sozlesme__ogrenci_id'), 0)

    def _ordered_groups(self, qs: QuerySet, params: OverdueTrackingParams) -> list[dict]:
        groups = self._filter_groups_by_tutar(self._student_groups(qs), params)
        if (params.ordering or '').lstrip('-') == 'toplam_kalan_borc':
            self._attach_group_kalan_borc(qs, groups)
        return self._sort_student_groups(groups, params.ordering)

    @staticmethod
    def _qs_for_groups(qs: QuerySet, groups: list[dict]) -> QuerySet:
        ogrenci_ids = [g.get('sozlesme__ogrenci_id') for g in groups]
        known_ids = [oid for oid in ogrenci_ids if oid is not None]
        filt = Q()
        if known_ids:
            filt |= Q(sozlesme__ogrenci_id__in=known_ids)
        if any(oid is None for oid in ogrenci_ids):
            filt |= Q(sozlesme__ogrenci_id__isnull=True)
        return qs.filter(filt) if ogrenci_ids else qs.none()

    def _yaslandirma(self, overdue_qs: QuerySet, today: date) -> list[dict[str, Any]]:
        sonuc = []
        for key in GECIKME_ARALIKLARI:
            agg = self._apply_gecikme_araligi(overdue_qs, key, today).aggregate(
                tutar=Sum('kalan_tutar'),
                taksit=Count('id'),
                ogrenci=Count('sozlesme__ogrenci_id', distinct=True),
            )
            sonuc.append({
                'aralik': key,
                'tutar': int(agg['tutar'] or 0),
                'taksit_sayisi': agg['taksit'] or 0,
                'ogrenci_sayisi': agg['ogrenci'] or 0,
            })
        return sonuc

    def compute_ozet(self, params: OverdueTrackingParams) -> dict[str, Any]:
        today = timezone.localdate()
        overdue_qs = get_overdue_taksit_queryset(
            kurum_id=params.kurum_id,
            sube_id=params.sube_id,
            egitim_yili_id=params.egitim_yili_id,
        )

        agg = overdue_qs.aggregate(
            toplam=Sum('kalan_tutar'),
            adet=Count('id'),
        )
        ogrenci_sayisi = overdue_qs.values('sozlesme__ogrenci_id').distinct().count()

        bugun_vadeli = Taksit.objects.filter(
            vade_tarihi=today,
            kalan_tutar__gt=0,
            durum__in=[TaksitDurum.BEKLEMEDE, TaksitDurum.KISMI_ODENDI, TaksitDurum.GECIKTI],
        ).filter(active_sozlesme_q(
            kurum_id=params.kurum_id,
            sube_id=params.sube_id,
            egitim_yili_id=params.egitim_yili_id,
        )).aggregate(toplam=Sum('kalan_tutar'))

        otuz_artı = self._apply_gecikme_araligi(overdue_qs, '30+', today).aggregate(
            toplam=Sum('kalan_tutar'),
        )

        gecikme_sum = 0
        for vade in overdue_qs.values_list('vade_tarihi', flat=True)[:5000]:
            if vade:
                gecikme_sum += max(0, (today - vade).days)
        adet = agg['adet'] or 0
        ortalama = round(gecikme_sum / adet, 1) if adet else 0

        bu_ay_bas = today.replace(day=1)
        tahsil_bu_ay = Tahsilat.objects.filter(
            sozlesme__kurum_id=params.kurum_id,
            tahsilat_tarihi__gte=bu_ay_bas,
            durum=TahsilatDurum.AKTIF,
            taksit__in=overdue_qs.values('id'),
        ).values('taksit_id').distinct().count()
        basari_orani = round(tahsil_bu_ay / adet * 100, 1) if adet else 0

        return {
            'toplam_geciken_tutar': int(agg['toplam'] or 0),
            'geciken_ogrenci_sayisi': ogrenci_sayisi,
            'bugun_vadesi_gelen': int(bugun_vadeli['toplam'] or 0),
            'otuz_artı_geciken': int(otuz_artı['toplam'] or 0),
            'ortalama_gecikme_gun': ortalama,
            'tahsilat_basarisi_orani': basari_orani,
            'yaslandirma': self._yaslandirma(overdue_qs, today),
            # geriye dönük uyumluluk
            'toplam_kalan_tutar': int(agg['toplam'] or 0),
            'toplam_taksit_sayisi': adet,
            'kisi_sayisi': ogrenci_sayisi,
            'ortalama_gecikme_gun_legacy': ortalama,
        }

    def list_page(self, params: OverdueTrackingParams) -> dict[str, Any]:
        qs = self.build_queryset(params)
        groups = self._ordered_groups(qs, params)
        liste_toplam = sum(int(g.get('grup_kalan') or 0) for g in groups)

        total = len(groups)
        page = max(1, params.page)
        page_size = min(max(1, params.page_size), 500)
        start = (page - 1) * page_size
        page_groups = groups[start:start + page_size]
        taksitler = list(self._qs_for_groups(qs, page_groups))

        rows = self._serialize_grouped_rows(
            taksitler, page_groups, params.kurum_id, params.durum,
        )
        total_pages = max(1, (total + page_size - 1) // page_size) if total else 1

        return {
            'ozet': self.compute_ozet(params),
            'count': total,
            'page': page,
            'page_size': page_size,
            'total_pages': total_pages,
            'liste_toplam_geciken_tutar': liste_toplam,
            'results': rows,
        }

    @staticmethod
    def _student_groups(qs: QuerySet) -> list[dict]:
        return list(
            qs.order_by().values('sozlesme__ogrenci_id').annotate(
                taksit_sayisi=Count('id'),
                grup_kalan=Sum('kalan_tutar'),
                min_vade=Min('vade_tarihi'),
                max_vade=Max('vade_tarihi'),
                min_taksit_id=Min('id'),
                ogrenci_ad=Max('sozlesme__ogrenci__ad'),
                ogrenci_soyad=Max('sozlesme__ogrenci__soyad'),
            )
        )

    @staticmethod
    def _sort_student_groups(groups: list[dict], ordering: str) -> list[dict]:
        ordering = ordering or '-gecikme_gun'
        reverse = ordering.startswith('-')
        key = ordering[1:] if reverse else ordering

        if key == 'gecikme_gun':
            # En çok geciken = en eski vade. -gecikme_gun → min_vade artan.
            return sorted(
                groups,
                key=lambda g: g.get('min_vade') or date.max,
                reverse=not reverse,
            )

        def sort_key(g: dict):
            if key == 'vade_tarihi':
                return g.get('min_vade') or date.max
            if key == 'kalan_tutar':
                return g.get('grup_kalan') or 0
            if key == 'toplam_kalan_borc':
                return g.get('grup_kalan_borc') or 0
            if key == 'ogrenci_adi':
                return (
                    (g.get('ogrenci_ad') or '').casefold(),
                    (g.get('ogrenci_soyad') or '').casefold(),
                )
            if key == 'taksit_no':
                return g.get('min_taksit_id') or 0
            return g.get('min_vade') or date.max

        return sorted(groups, key=sort_key, reverse=reverse)

    def export_rows(self, params: OverdueTrackingParams) -> list[dict]:
        """PDF/CSV/Excel: öğrenci adı bir kez, taksitler ayrı satır, sonra toplam."""
        qs = self.build_queryset(params)
        groups = self._ordered_groups(qs, params)
        if len(groups) > 5000:
            groups = groups[:5000]
        taksitler = list(self._qs_for_groups(qs, groups))
        return self._serialize_export_grouped_rows(
            taksitler, groups, params.kurum_id, params.durum,
        )

    def _serialize_export_grouped_rows(
        self,
        taksitler: list[Taksit],
        page_groups: list[dict],
        kurum_id: int,
        liste_durumu: str,
    ) -> list[dict]:
        if not taksitler or not page_groups:
            return []

        by_ogrenci: dict[int, list[Taksit]] = defaultdict(list)
        for t in taksitler:
            by_ogrenci[t.sozlesme.ogrenci_id or 0].append(t)

        rows: list[dict] = []
        for alt, g in enumerate(page_groups):
            oid = g.get('sozlesme__ogrenci_id') or 0
            group = sorted(
                by_ogrenci.get(oid) or [],
                key=lambda t: (t.vade_tarihi or date.max, t.taksit_no or 0, t.id),
            )
            if not group:
                continue
            serialized = self._serialize_rows(group, kurum_id, liste_durumu)
            multi = len(serialized) > 1
            span = len(serialized) + (1 if multi else 0)
            grup_kalan = sum(int(t.kalan_tutar or 0) for t in group)
            grup_tutar = sum(int(t.tutar or 0) for t in group)

            for i, raw in enumerate(serialized):
                row = dict(raw)
                row['_group_key'] = oid
                row['_group_first'] = i == 0
                row['_group_span'] = span if i == 0 else 0
                row['_omit_ogrenci'] = i > 0
                row['_group_alt'] = bool(alt % 2)
                if i > 0:
                    # Ad rowspan ile bir kez yazılır; vade, tutar, veli vb. her taksitte kalır.
                    row['ogrenci_adi'] = ''
                rows.append(row)

            if multi:
                blank = {key: '' for key in serialized[0]}
                blank.update({
                    'ogrenci_adi': '',
                    'taksit_no': 'Toplam',
                    'kalan_tutar': grup_kalan,
                    'taksit_tutari': grup_tutar,
                    'toplam_gecikmis_tutar': grup_kalan,
                    'durum_label': 'Toplam geciken',
                    '_row_type': 'subtotal',
                    '_group_key': oid,
                    '_group_first': False,
                    '_group_span': 0,
                    '_omit_ogrenci': True,
                    '_group_alt': bool(alt % 2),
                })
                rows.append(blank)
        return rows

    def get_detail(self, taksit_id: int, kurum_id: int, *, sube_id: int | None = None) -> dict | None:
        filters = {'id': taksit_id, 'sozlesme__kurum_id': kurum_id}
        if sube_id is not None:
            filters['sozlesme__sube_id'] = sube_id
        taksit = (
            Taksit.objects.filter(**filters)
            .select_related(
                'sozlesme__ogrenci',
                'sozlesme__veli',
                'sozlesme__sube',
                'sozlesme__ogrenci_kayit__sinif',
            )
            .first()
        )
        if not taksit:
            return None

        row = self._serialize_rows([taksit], kurum_id, 'gecikmis')[0]
        soz = taksit.sozlesme
        ogr = soz.ogrenci

        geciken_qs = Taksit.objects.filter(
            overdue_base_q(),
            sozlesme_id=soz.id,
        ).order_by('vade_tarihi', 'taksit_no')
        geciken_list = list(geciken_qs)
        geciken_tutar = sum(int(t.kalan_tutar or 0) for t in geciken_list)
        geciken_adet = len(geciken_list)

        gecmis = self._communication_history(taksit.id, kurum_id, soz.veli_id)

        return {
            **row,
            'ogrenci': {
                'id': ogr.id if ogr else None,
                'ad_soyad': row['ogrenci_adi'],
                'numara': row['ogrenci_no'],
                'sube': row['sube_ad'],
                'sinif': row['sinif_ad'],
            },
            'finans': {
                'sozlesme_no': soz.sozlesme_no,
                'sozlesme_tutari': soz.net_tutar,
                'toplam_odenen': soz.toplam_odenen,
                'kalan_borc': soz.kalan_borc,
                'geciken_tutar': geciken_tutar,
                'geciken_taksit_sayisi': geciken_adet,
                'son_tahsilat_tarihi': row['son_tahsilat_tarihi'],
                'son_tahsilat_tutari': row['son_tahsilat_tutari'],
            },
            'geciken_taksitler': [
                {
                    'taksit_id': t.id,
                    'taksit_no': t.taksit_no,
                    'vade_tarihi': t.vade_tarihi.isoformat(),
                    'tutar': int(t.tutar or 0),
                    'odenen_tutar': int(t.odenen_tutar or 0),
                    'kalan_tutar': int(t.kalan_tutar or 0),
                    'gecikme_gun': gecikme_gunu(t),
                }
                for t in geciken_list
            ],
            'iletisim': {
                'veli': row['veli_adi'],
                'telefon': row['veli_telefon'],
                'email': getattr(soz.veli, 'email', None) if soz.veli else None,
            },
            'gecmis': gecmis,
        }

    def _serialize_rows(
        self,
        taksitler: list[Taksit],
        kurum_id: int,
        liste_durumu: str,
    ) -> list[dict]:
        if not taksitler:
            return []

        today = timezone.localdate()
        sozlesme_ids = {t.sozlesme_id for t in taksitler}
        ogrenci_ids = {t.sozlesme.ogrenci_id for t in taksitler if t.sozlesme.ogrenci_id}

        son_tahsilat_map = {
            row['sozlesme_id']: row['son']
            for row in Tahsilat.objects.filter(
                sozlesme_id__in=sozlesme_ids,
                durum=TahsilatDurum.AKTIF,
            ).exclude(tahsilat_turu=TahsilatTuru.IADE).values('sozlesme_id').annotate(son=Max('tahsilat_tarihi'))
        }

        son_tahsilat_tutar_map: dict[int, int] = {}
        for tah in Tahsilat.objects.filter(
            sozlesme_id__in=sozlesme_ids,
            durum=TahsilatDurum.AKTIF,
        ).exclude(tahsilat_turu=TahsilatTuru.IADE).order_by('sozlesme_id', '-tahsilat_tarihi', '-id'):
            if tah.sozlesme_id not in son_tahsilat_tutar_map:
                son_tahsilat_tutar_map[tah.sozlesme_id] = int(tah.tutar or 0)

        coach_map = self._coach_map(ogrenci_ids)
        sozlesme_overdue_totals = self._sozlesme_overdue_totals(sozlesme_ids, kurum_id)

        rows = []
        for t in taksitler:
            ogr = t.sozlesme.ogrenci
            veli = t.sozlesme.veli
            veli_id = veli.id if veli else None
            gecikme = gecikme_gunu(t)
            if liste_durumu == 'bugun_vadeli':
                gecikme = 0
            elif liste_durumu == 'yaklasan':
                gecikme = max(0, (t.vade_tarihi - today).days) if t.vade_tarihi else 0

            sinif = None
            if t.sozlesme.ogrenci_kayit_id and t.sozlesme.ogrenci_kayit:
                sinif = t.sozlesme.ogrenci_kayit.sinif

            source_id = f'taksit-{t.id}'
            already_24h = False
            if veli_id:
                already_24h = (
                    already_sent(kurum_id, SOURCE_ODEME, source_id, veli_id=veli_id)
                    or recently_sent_within_hours(
                        kurum_id, SOURCE_ODEME, source_id, veli_id=veli_id, hours=24,
                    )
                )

            son_tah = son_tahsilat_map.get(t.sozlesme_id)
            kayit = t.sozlesme.ogrenci_kayit
            ogrenci_no = (kayit.okul_no or '') if kayit else ''

            rows.append({
                'taksit_id': t.id,
                'sozlesme_id': t.sozlesme_id,
                'sozlesme_no': t.sozlesme.sozlesme_no,
                'ogrenci_id': ogr.id if ogr else None,
                'ogrenci_adi': f'{ogr.ad} {ogr.soyad}'.strip() if ogr else '—',
                'ogrenci_no': ogrenci_no,
                'veli_adi': veli.tam_ad if veli else None,
                'veli_telefon': (veli.telefon or None) if veli else None,
                'veli_email': getattr(veli, 'email', None) if veli else None,
                'sube_id': t.sozlesme.sube_id,
                'sube_ad': getattr(t.sozlesme.sube, 'ad', '') if t.sozlesme.sube_id else '',
                'sinif_id': sinif.id if sinif else None,
                'sinif_ad': sinif.ad if sinif else '',
                'rehber_ogretmen': coach_map.get(ogr.id, '') if ogr else '',
                'taksit_no': t.taksit_no,
                'vade_tarihi': t.vade_tarihi.isoformat() if t.vade_tarihi else '',
                'taksit_tutari': int(t.tutar or 0),
                'sozlesme_tutari': int(t.sozlesme.net_tutar or 0),
                'toplam_odenen': int(t.sozlesme.toplam_odenen or 0),
                'toplam_kalan_borc': int(t.sozlesme.kalan_borc or 0),
                'kalan_tutar': int(t.kalan_tutar or 0),
                'gecikme_gun': gecikme,
                'son_tahsilat_tarihi': son_tah.isoformat() if son_tah else None,
                'son_tahsilat_tutari': son_tahsilat_tutar_map.get(t.sozlesme_id),
                'toplam_gecikmis_tutar': sozlesme_overdue_totals.get(
                    t.sozlesme_id, int(t.kalan_tutar or 0),
                ),
                'durum_label': _durum_label(gecikme, liste_durumu=liste_durumu),
                'durum_renk': _durum_renk(gecikme, liste_durumu=liste_durumu),
                'liste_durumu': liste_durumu,
                'egitim_yili_id': t.sozlesme.egitim_yili_id,
                'already_sent_24h': already_24h,
                'cari_hesap_id': None,
            })
        return rows

    def _serialize_grouped_rows(
        self,
        taksitler: list[Taksit],
        page_groups: list[dict],
        kurum_id: int,
        liste_durumu: str,
    ) -> list[dict]:
        """Aynı öğrencinin geciken taksitlerini tek satırda birleştirir."""
        if not taksitler or not page_groups:
            return []

        today = timezone.localdate()
        by_ogrenci: dict[int, list[Taksit]] = defaultdict(list)
        for t in taksitler:
            by_ogrenci[t.sozlesme.ogrenci_id or 0].append(t)

        ordered_groups: list[tuple[int, list[Taksit]]] = []
        for g in page_groups:
            oid = g.get('sozlesme__ogrenci_id') or 0
            group = by_ogrenci.get(oid) or []
            if not group:
                continue
            group_sorted = sorted(
                group,
                key=lambda t: (t.vade_tarihi or date.max, t.id),
            )
            ordered_groups.append((oid, group_sorted))

        representatives = [group[0] for _, group in ordered_groups]
        serialized = {
            row['taksit_id']: row
            for row in self._serialize_rows(representatives, kurum_id, liste_durumu)
        }

        from apps.finans.application.overdue_reminder_service import OverdueReminderService

        rows = []
        for oid, group in ordered_groups:
            rep = group[0]
            row = dict(serialized.get(rep.id) or {})
            if not row:
                continue
            tids = [t.id for t in group]
            grup_kalan = sum(int(t.kalan_tutar or 0) for t in group)
            grup_tutar = sum(int(t.tutar or 0) for t in group)
            seen_soz: set[int] = set()
            sozlesme_kalan = 0
            sozlesme_net = 0
            sozlesme_odenen = 0
            for t in group:
                if t.sozlesme_id in seen_soz:
                    continue
                seen_soz.add(t.sozlesme_id)
                sozlesme_kalan += int(t.sozlesme.kalan_borc or 0)
                sozlesme_net += int(t.sozlesme.net_tutar or 0)
                sozlesme_odenen += int(t.sozlesme.toplam_odenen or 0)

            if liste_durumu == 'bugun_vadeli':
                gecikme = 0
            elif liste_durumu == 'yaklasan':
                gecikme = max(
                    (max(0, (t.vade_tarihi - today).days) if t.vade_tarihi else 0)
                    for t in group
                )
            else:
                gecikme = max(gecikme_gunu(t) for t in group)

            already_24h = False
            if oid:
                source_id = OverdueReminderService._source_id(oid, tids)
                veli = group[0].sozlesme.veli
                veli_id = veli.id if veli else None
                if veli_id:
                    already_24h = (
                        already_sent(kurum_id, SOURCE_ODEME, source_id, veli_id=veli_id)
                        or recently_sent_within_hours(
                            kurum_id, SOURCE_ODEME, source_id, veli_id=veli_id, hours=24,
                        )
                    )

            nolar = [t.taksit_no for t in group]
            row.update({
                'taksit_ids': tids,
                'taksit_nolar': nolar,
                'taksit_sayisi': len(group),
                'kalan_tutar': grup_kalan,
                'taksit_tutari': grup_tutar,
                'toplam_gecikmis_tutar': grup_kalan,
                'toplam_kalan_borc': sozlesme_kalan,
                'sozlesme_tutari': sozlesme_net,
                'toplam_odenen': sozlesme_odenen,
                'vade_tarihi': rep.vade_tarihi.isoformat() if rep.vade_tarihi else '',
                'gecikme_gun': gecikme,
                'durum_label': _durum_label(gecikme, liste_durumu=liste_durumu),
                'durum_renk': _durum_renk(gecikme, liste_durumu=liste_durumu),
                'already_sent_24h': already_24h,
            })
            rows.append(row)
        return rows

    @staticmethod
    def _coach_map(ogrenci_ids: set[int]) -> dict[int, str]:
        if not ogrenci_ids:
            return {}
        from apps.coaching.models import CoachStudentAssignment

        today = timezone.localdate()
        result: dict[int, str] = {}
        qs = CoachStudentAssignment.objects.filter(
            student_id__in=ogrenci_ids,
            is_primary=True,
        ).filter(
            Q(end_date__isnull=True) | Q(end_date__gte=today),
        ).select_related('coach__teacher')
        for a in qs:
            teacher = a.coach.teacher
            result[a.student_id] = f'{teacher.ad} {teacher.soyad}'.strip()
        return result

    @staticmethod
    def _sozlesme_overdue_totals(sozlesme_ids: set[int], kurum_id: int) -> dict[int, int]:
        """Sözleşmenin tüm geciken taksit kalanları (sayfa dışı kayıtlar dahil)."""
        if not sozlesme_ids:
            return {}
        rows = (
            get_overdue_taksit_queryset(kurum_id=kurum_id)
            .filter(sozlesme_id__in=sozlesme_ids)
            .values('sozlesme_id')
            .annotate(toplam=Sum('kalan_tutar'))
        )
        return {row['sozlesme_id']: int(row['toplam'] or 0) for row in rows}

    @staticmethod
    def _communication_history(taksit_id: int, kurum_id: int, veli_id: int | None) -> dict:
        from apps.communication.domain.models import Message

        source_id = f'taksit-{taksit_id}'
        son_wa = Message.objects.filter(
            source_module=SOURCE_ODEME,
            source_ref_id=source_id,
            conversation__kurum_id=kurum_id,
        ).order_by('-created_at').values_list('created_at', flat=True).first()

        son_wa_veli = None
        if veli_id:
            son_wa_veli = Message.objects.filter(
                conversation__kurum_id=kurum_id,
                conversation__veli_id=veli_id,
                direction='OUTBOUND',
            ).order_by('-created_at').values_list('created_at', flat=True).first()

        return {
            'son_arama': None,
            'son_whatsapp': son_wa.isoformat() if son_wa else (
                son_wa_veli.isoformat() if son_wa_veli else None
            ),
            'son_not': None,
        }


def params_from_request(request) -> OverdueTrackingParams:
    from apps.finans.application.period.period_service import parse_date
    from shared.context import get_secili_kurum_id

    def _int(value):
        if value in (None, ''):
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    kurum_id = _int(request.query_params.get('kurum_id')) or get_secili_kurum_id(request)

    return OverdueTrackingParams(
        kurum_id=int(kurum_id),
        sube_id=_int(request.query_params.get('sube_id')),
        egitim_yili_id=_int(request.query_params.get('egitim_yili_id')),
        durum=request.query_params.get('durum') or 'gecikmis',
        baslangic=parse_date(request.query_params.get('baslangic')),
        bitis=parse_date(request.query_params.get('bitis')),
        sinif_id=_int(request.query_params.get('sinif_id')),
        ogrenci_id=_int(request.query_params.get('ogrenci_id')),
        rehber_id=_int(request.query_params.get('rehber_id')),
        gecikme_araligi=request.query_params.get('gecikme_araligi') or None,
        min_tutar=_int(request.query_params.get('min_tutar')),
        max_tutar=_int(request.query_params.get('max_tutar')),
        min_gecikme_gun=_int(request.query_params.get('min_gecikme_gun')),
        arama=request.query_params.get('arama', ''),
        ordering=request.query_params.get('ordering', '-gecikme_gun'),
        page=_int(request.query_params.get('page')) or 1,
        page_size=_int(request.query_params.get('page_size')) or 25,
    )
