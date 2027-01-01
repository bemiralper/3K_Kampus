"""Ders tarihine göre ortak sözleşme seçimi; aktif ve şube sözleşmesi önceliklidir."""
from django.db.models import Case, IntegerField, Q, Value, When

from apps.personel.domain.sozlesme_models import PersonelSozlesme, SozlesmeDurumu


def active_lesson_contract(personel_id, day, kurum_id, sube_id, egitim_yili_id=None):
    qs = PersonelSozlesme.objects.filter(
        personel_id=personel_id,
        kurum_id=kurum_id,
        durum__in=(SozlesmeDurumu.AKTIF, SozlesmeDurumu.FESHEDILDI, SozlesmeDurumu.SURESI_DOLMU),
        baslangic_tarihi__lte=day,
    ).filter(
        Q(fesih_tarihi__isnull=True, bitis_tarihi__gte=day)
        | Q(fesih_tarihi__isnull=False, fesih_tarihi__gte=day)
    )
    if egitim_yili_id is not None:
        qs = qs.filter(egitim_yili_id=egitim_yili_id)
    qs = qs.filter(Q(sube_id=sube_id) | Q(sube__isnull=True))
    return qs.annotate(
        branch_priority=Case(When(sube_id=sube_id, then=Value(0)), default=Value(1), output_field=IntegerField()),
        status_priority=Case(When(durum=SozlesmeDurumu.AKTIF, then=Value(0)), default=Value(1), output_field=IntegerField()),
    ).prefetch_related('mesai_saatleri', 'ders_ucretleri__brans').order_by('branch_priority', 'status_priority', '-id').first()
