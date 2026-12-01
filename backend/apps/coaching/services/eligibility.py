"""
Koçluk hizmeti almaya uygun öğrencileri belirler.

Kaynaklar:
- OgrenciEkHizmet (aktif koçluk ek hizmeti ve aktif katalog kaydı)

Dondurulmuş sözleşme kapsamı hedef durumdur; tek başına canlı erişim sayılmaz.
Eksik OgrenciEkHizmet satırı sözleşme senkronu/denetimi ile onarılır.
"""
from django.db.models import Q

from apps.odeme_takip.domain.enums import SozlesmeDurum


AKTIF_SOZLESME_DURUMLARI = (
    SozlesmeDurum.AKTIF,
    SozlesmeDurum.TAMAMLANDI,
    SozlesmeDurum.DONDURULMUS,
)


def _kocluk_ek_hizmet_ids():
    from apps.egitim_paketleri.models import EkHizmet

    return list(
        EkHizmet.objects.filter(
            aktif_mi=True,
        ).filter(
            Q(hizmet_turu='kocluk')
            | Q(
                hizmet_turu='kutuphane',
                ad__icontains='koç',
            )
            | Q(
                hizmet_turu='kutuphane',
                ad__icontains='kocluk',
            )
            | Q(
                hizmet_turu='kutuphane',
                kod__icontains='KOCLUK',
            )
            | Q(
                hizmet_turu='kutuphane',
                kod__icontains='KOC_',
            )
        ).values_list('id', flat=True)
    )


def get_kocluk_ogrenci_ids(*, kurum_id=None, sube_id=None, egitim_yili_id=None):
    """Koçluk hizmeti alan aktif öğrenci ID'lerini döndürür."""
    from apps.ogrenci.domain.models import Ogrenci, OgrenciEkHizmet

    kocluk_hizmet_ids = _kocluk_ek_hizmet_ids()
    if not kocluk_hizmet_ids:
        return set()

    student_ids = set()

    ek_qs = OgrenciEkHizmet.objects.filter(
        ek_hizmet_id__in=kocluk_hizmet_ids,
        aktif_mi=True,
    )
    if egitim_yili_id:
        ek_qs = ek_qs.filter(egitim_yili_id=egitim_yili_id)
    student_ids.update(ek_qs.values_list('ogrenci_id', flat=True))

    ogrenci_qs = Ogrenci.objects.filter(id__in=student_ids, aktif_mi=True)
    if kurum_id:
        ogrenci_qs = ogrenci_qs.filter(kurum_id=kurum_id)
    if sube_id:
        ogrenci_qs = ogrenci_qs.filter(sube_id=sube_id)

    return set(ogrenci_qs.values_list('id', flat=True))


def get_assignable_kocluk_ogrenci_queryset(*, kurum_id=None, sube_id=None, egitim_yili_id=None):
    """Koça atanabilecek (henüz birincil koçu olmayan) koçluk öğrencileri."""
    from apps.coaching.models import CoachStudentAssignment
    from apps.ogrenci.domain.models import Ogrenci

    kocluk_ids = get_kocluk_ogrenci_ids(
        kurum_id=kurum_id,
        sube_id=sube_id,
        egitim_yili_id=egitim_yili_id,
    )
    if not kocluk_ids:
        return Ogrenci.objects.none()

    assigned_ids = CoachStudentAssignment.objects.filter(
        end_date__isnull=True,
        is_primary=True,
    ).values_list('student_id', flat=True)

    return Ogrenci.objects.filter(
        id__in=kocluk_ids,
        aktif_mi=True,
    ).exclude(id__in=assigned_ids)
