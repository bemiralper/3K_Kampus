"""Özel ders formları için ders / öğretmen seçenekleri."""
from __future__ import annotations

import re

from django.db.models import Q

from apps.egitim_tanimlari.models import Ders
from apps.personel.domain.models import Personel, PersonelGorevlendirme


def _norm(value) -> str:
    return ' '.join(str(value or '').replace('İ', 'i').replace('I', 'ı').lower().split())


def _branch_matches_ders(brans_ad: str, brans_kod: str, ders: dict) -> bool:
    b_kod = _norm(brans_kod)
    if b_kod and b_kod == _norm(ders.get('kod')):
        return True
    b_ad = _norm(brans_ad)
    if not b_ad:
        return False
    names = [n for n in (_norm(ders.get('ad')), _norm(ders.get('kisa_ad'))) if n]
    if b_ad in names:
        return True
    pattern = re.compile(rf'(?:^|[\s\-]){re.escape(b_ad)}(?:$|[\s\-\d])')
    return any(bool(pattern.search(name)) for name in names)


def _serialize_ders(d: dict) -> dict:
    return {
        'id': d['id'],
        'ad': d['ad'],
        'kod': d.get('kod') or '',
        'kisa_ad': (d.get('kisa_ad') or '').strip(),
    }


def list_dersler(*, kurum_id: int, sube_id: int | None = None) -> list[dict]:
    """Aktif dersler — önce şube, şubede yoksa kurum geneli."""
    qs = Ders.objects.filter(aktif_mi=True, kurum_id=kurum_id)
    scoped = qs.filter(sube_id=sube_id) if sube_id else qs
    rows = list(scoped.order_by('ad').values('id', 'ad', 'kod', 'kisa_ad')[:500])
    if not rows and sube_id:
        rows = list(qs.order_by('ad').values('id', 'ad', 'kod', 'kisa_ad')[:500])
    return [_serialize_ders(d) for d in rows]


def list_teachers(
    *,
    kurum_id: int,
    sube_id: int | None = None,
    dersler: list[dict] | None = None,
) -> list[dict]:
    """Aktif personel — branş ve ders havuzu eşleşmeleri ile."""
    qs = Personel.objects.filter(aktif_mi=True, kurum_id=kurum_id)
    if sube_id:
        assigned_ids = PersonelGorevlendirme.objects.filter(
            kurum_id=kurum_id,
            gorev_sube_id=sube_id,
            aktif_mi=True,
        ).values_list('personel_id', flat=True)
        qs = qs.filter(Q(sube_id=sube_id) | Q(id__in=assigned_ids))
    teachers = list(qs.order_by('ad', 'soyad').values('id', 'ad', 'soyad')[:300])
    if not teachers:
        return []

    teacher_ids = [t['id'] for t in teachers]
    catalog = dersler if dersler is not None else list_dersler(kurum_id=kurum_id, sube_id=sube_id)
    catalog_ids = {d['id'] for d in catalog}

    # 1. Ders havuzu (LessonTeacherPool) doğrudan ders eşleşmeleri
    pool_by_teacher: dict[int, set[int]] = {}
    if catalog_ids:
        try:
            from apps.academic.domain.lesson_teacher_pool import LessonTeacherPool

            for row in (
                LessonTeacherPool.objects.filter(
                    ogretmen_id__in=teacher_ids,
                    ders_id__in=catalog_ids,
                    is_active=True,
                )
                .values('ogretmen_id', 'ders_id')
            ):
                pool_by_teacher.setdefault(row['ogretmen_id'], set()).add(row['ders_id'])
        except ImportError:
            pass

    # 2. Görevlendirme branşı (PersonelGorevlendirme.brans → Brans ↔ Ders)
    branches_by_teacher: dict[int, list[tuple[str, str]]] = {}
    gorev_qs = (
        PersonelGorevlendirme.objects.filter(
            kurum_id=kurum_id,
            personel_id__in=teacher_ids,
            aktif_mi=True,
            brans__isnull=False,
        )
        .select_related('brans')
        .order_by('-egitim_yili__aktif_mi', '-id')
    )
    if sube_id:
        scoped_gorev = list(gorev_qs.filter(gorev_sube_id=sube_id))
        seen_with_sube = {g.personel_id for g in scoped_gorev}
        extra_gorev = [g for g in gorev_qs if g.personel_id not in seen_with_sube]
        gorev_rows = scoped_gorev + extra_gorev
    else:
        gorev_rows = list(gorev_qs)

    for g in gorev_rows:
        if not g.brans_id or not g.brans.aktif_mi:
            continue
        pair = (g.brans.ad, g.brans.kod)
        bucket = branches_by_teacher.setdefault(g.personel_id, [])
        if pair not in bucket:
            bucket.append(pair)

    out: list[dict] = []
    for t in teachers:
        tid = t['id']
        matched_ids: set[int] = set(pool_by_teacher.get(tid, set()))
        branch_pairs = branches_by_teacher.get(tid, [])
        for b_ad, b_kod in branch_pairs:
            for ders in catalog:
                if _branch_matches_ders(b_ad, b_kod, ders):
                    matched_ids.add(ders['id'])
        brans_labels = []
        seen_labels: set[str] = set()
        for b_ad, _ in branch_pairs:
            if b_ad and b_ad not in seen_labels:
                seen_labels.add(b_ad)
                brans_labels.append(b_ad)
        out.append({
            'id': tid,
            'name': f"{t['ad']} {t['soyad']}".strip(),
            'brans_ad': ', '.join(brans_labels),
            'ders_ids': sorted(matched_ids),
        })
    return out


def list_odalar(*, kurum_id: int, sube_id: int | None = None) -> list[dict]:
    """Aktif derslikler — önce şube, şubede yoksa kurum geneli."""
    try:
        from apps.oda.domain.models import Oda
    except ImportError:
        return []
    qs = Oda.objects.filter(aktif_mi=True, kurum_id=kurum_id)
    scoped = qs.filter(sube_id=sube_id) if sube_id else qs
    rows = list(scoped.order_by('ad').values('id', 'ad', 'kapasite', 'oda_turu')[:300])
    if not rows and sube_id:
        rows = list(qs.order_by('ad').values('id', 'ad', 'kapasite', 'oda_turu')[:300])
    return [
        {
            'id': r['id'],
            'ad': r['ad'],
            'kapasite': r.get('kapasite'),
            'oda_turu': r.get('oda_turu') or '',
        }
        for r in rows
    ]


def build_meta(*, kurum_id: int, sube_id: int | None = None) -> dict:
    dersler = list_dersler(kurum_id=kurum_id, sube_id=sube_id)
    return {
        'teachers': list_teachers(kurum_id=kurum_id, sube_id=sube_id, dersler=dersler),
        'dersler': dersler,
        'odalar': list_odalar(kurum_id=kurum_id, sube_id=sube_id),
    }
