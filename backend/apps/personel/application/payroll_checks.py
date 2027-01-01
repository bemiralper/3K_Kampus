"""Bordro ön kontrolleri — işlem öncesi hata/uyarı/bilgi tespiti.

Tek giriş noktası: `build_payroll_checks(kurum_id, sube_id, egitim_yili_id, yil, ay)`.

Her kontrol şu sözleşmeyle döner:
    {
      'kod': 'MAAS_TANIMSIZ',
      'seviye': 'hata' | 'uyari' | 'bilgi',
      'baslik': 'Maaşı tanımlı olmayan personel',
      'aciklama': 'Neden sorun olduğu',
      'cozum': 'Nasıl düzeltileceği',
      'aksiyon': {'tip': 'hesapla' | 'aktar' | 'filtre' | 'link' | 'donem', ...},
      'adet': 2,
      'tutar': 1250.0 | None,
      'kayitlar': [{'hakedis_id', 'sozlesme_id', 'personel_ad', 'detay'}],
    }

Kontroller salt okunurdur; hiçbir bordroyu değiştirmez. Tüm sorgular dönem için
toplu çalışır (satır başına sorgu yok).
"""
from __future__ import annotations

import calendar
from collections import defaultdict
from datetime import date
from decimal import Decimal

from django.db.models import Count, Q, Sum
from django.utils import timezone

from apps.finans.constants.gider_types import GiderDurum

from apps.personel.domain.sozlesme_models import (
    AvansKaydi,
    AylikHakedis,
    HakedisDurumu,
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)

SEVIYE_SIRASI = {'hata': 0, 'uyari': 1, 'bilgi': 2}

# Olağan dışı değişim eşiği: önceki aya göre net en az %30 ve en az 1.000 ₺ fark.
ANOMALI_ORAN = Decimal('0.30')
ANOMALI_MIN_TUTAR = Decimal('1000')

_ZERO = Decimal('0')
_SALARIED = (SozlesmeTuru.TAM_ZAMANLI, SozlesmeTuru.KARMA)
_LESSON_PAID = (SozlesmeTuru.DERS_UCRETLI, SozlesmeTuru.KARMA)


def _fmt(value) -> str:
    q = Decimal(value or 0).quantize(Decimal('0.01'))
    whole, frac = f'{q:.2f}'.split('.')
    sign = '-' if whole.startswith('-') else ''
    whole = whole.lstrip('-')
    groups = []
    while whole:
        groups.insert(0, whole[-3:])
        whole = whole[:-3]
    text = '.'.join(groups) or '0'
    return f'{sign}{text},{frac} ₺' if frac != '00' else f'{sign}{text} ₺'


def _kayit(h: AylikHakedis | None, detay: str = '', *, sozlesme=None, personel_ad=None) -> dict:
    if h is not None:
        return {
            'hakedis_id': h.pk,
            'sozlesme_id': h.sozlesme_id,
            'personel_id': h.sozlesme.personel_id,
            'personel_ad': h.sozlesme.personel.tam_ad,
            'detay': detay,
        }
    return {
        'hakedis_id': None,
        'sozlesme_id': sozlesme.pk if sozlesme else None,
        'personel_id': sozlesme.personel_id if sozlesme else None,
        'personel_ad': personel_ad or (sozlesme.personel.tam_ad if sozlesme else ''),
        'detay': detay,
    }


# Backend onayında gerçekten reddedilen durumlar (HakedisService.onayla ile birebir).
ONAY_ENGELI = frozenset({
    'NEGATIF_NET', 'YOKLAMA_FARKI', 'AVANS_TUTARSIZ',
    'OZEL_DERS_AKTARILMADI', 'OZEL_DERS_INCELEME', 'PASIF_PERSONEL',
})


def _check(kod, seviye, baslik, aciklama, cozum, kayitlar, *, aksiyon=None, tutar=None):
    return {
        'kod': kod,
        'seviye': seviye,
        'onay_engeli': kod in ONAY_ENGELI,
        'baslik': baslik,
        'aciklama': aciklama,
        'cozum': cozum,
        'aksiyon': aksiyon or {'tip': 'filtre'},
        'adet': len(kayitlar),
        'tutar': float(Decimal(tutar).quantize(Decimal('0.01'))) if tutar is not None else None,
        'kayitlar': kayitlar,
    }


def _month_bounds(yil: int, ay: int):
    return date(yil, ay, 1), date(yil, ay, calendar.monthrange(yil, ay)[1])


def _prev(yil: int, ay: int):
    return (yil - 1, 12) if ay == 1 else (yil, ay - 1)


def build_payroll_checks(kurum_id: int, sube_id: int, egitim_yili_id: int | None, yil: int, ay: int) -> dict:
    from apps.personel.application.iban import normalize_tr_iban, validate_tr_iban
    from apps.personel.application.payroll_finance_service import is_model_a_enabled
    from apps.personel.infrastructure.sozlesme_repository import (
        _resolve_contract_lesson_rate,
        load_payable_attended_lesson_stats,
    )

    m_start, m_end = _month_bounds(yil, ay)
    scope = Q(sozlesme__kurum_id=kurum_id, sozlesme__sube_id=sube_id)
    if egitim_yili_id:
        scope &= Q(sozlesme__egitim_yili_id=egitim_yili_id)

    rows = list(
        AylikHakedis.objects.filter(scope, yil=yil, ay=ay)
        .exclude(durum=HakedisDurumu.IPTAL)
        .select_related('sozlesme', 'sozlesme__personel', 'finans_gider')
        .prefetch_related('sozlesme__ders_ucretleri')
        .order_by('sozlesme__personel__ad', 'sozlesme__personel__soyad', 'pk')
    )
    open_rows = [h for h in rows if h.durum == HakedisDurumu.HESAPLANDI]
    checks: list[dict] = []

    # 1) Aktif (veya bu ay içinde sona eren) sözleşmesi olup bordrosu oluşmamış personel
    contract_qs = PersonelSozlesme.objects.filter(
        kurum_id=kurum_id,
        sube_id=sube_id,
        baslangic_tarihi__lte=m_end,
    ).filter(
        Q(durum=SozlesmeDurumu.AKTIF, personel__aktif_mi=True, bitis_tarihi__gte=m_start)
        | Q(durum=SozlesmeDurumu.FESHEDILDI, fesih_tarihi__gte=m_start)
        | Q(durum=SozlesmeDurumu.FESHEDILDI, fesih_tarihi__isnull=True, bitis_tarihi__gte=m_start)
        | Q(durum=SozlesmeDurumu.SURESI_DOLMU, bitis_tarihi__gte=m_start)
    ).select_related('personel')
    if egitim_yili_id:
        contract_qs = contract_qs.filter(egitim_yili_id=egitim_yili_id)
    have = {h.sozlesme_id for h in AylikHakedis.objects.filter(scope, yil=yil, ay=ay).only('sozlesme_id')}
    missing = [c for c in contract_qs if c.pk not in have]
    if missing:
        checks.append(_check(
            'BORDRO_EKSIK', 'uyari',
            'Bordrosu hazırlanmamış personel',
            'Bu dönemde aktif sözleşmesi olan personelin bordro satırı yok; ödeme listesinde görünmezler.',
            '“Yeniden Hesapla” ile dönemi güncelleyin. Sözleşme tarihleri dönemi kapsamıyorsa sözleşmeyi kontrol edin.',
            [_kayit(None, c.get_sozlesme_turu_display(), sozlesme=c) for c in missing],
            aksiyon={'tip': 'hesapla'},
        ))

    # 2) Maaşı tanımsız (sabit maaşlı / karma)
    no_salary = [
        h for h in rows
        if h.durum != HakedisDurumu.ODENDI
        and h.sozlesme.sozlesme_turu in _SALARIED and Decimal(h.sabit_maas or 0) <= 0
    ]
    if no_salary:
        checks.append(_check(
            'MAAS_TANIMSIZ', 'hata',
            'Maaşı tanımlı olmayan personel',
            'Sabit maaşlı veya karma sözleşmede bu ay için maaş planı tutarı bulunamadı; bordroda maaş 0 ₺.',
            'Sözleşmenin maaş planında bu aya denk gelen satırı tamamlayın, ardından dönemi yeniden hesaplayın.',
            [_kayit(h, h.sozlesme.get_sozlesme_turu_display()) for h in no_salary],
            aksiyon={'tip': 'sozlesme'},
        ))

    # 3) Ders ücreti tanımsız
    no_rate = [
        h for h in rows
        if h.durum != HakedisDurumu.ODENDI
        and h.sozlesme.sozlesme_turu in _LESSON_PAID and Decimal(h.ders_basi_ucret or 0) <= 0
    ]
    if no_rate:
        checks.append(_check(
            'DERS_UCRETI_TANIMSIZ', 'hata',
            'Ders ücreti tanımlı olmayan öğretmen',
            'Ders ücretli/karma sözleşmede birim ders ücreti yok; işlenen dersler bordroya 0 ₺ yansır.',
            'Sözleşmede ders birim ücretini (veya tek bir genel ders ücreti satırını) tanımlayın ve yeniden hesaplayın.',
            [_kayit(h, h.sozlesme.get_sozlesme_turu_display()) for h in no_rate],
            aksiyon={'tip': 'sozlesme'},
        ))

    # 4) Yoklama ↔ bordro ders adedi farkı (yalnız açık bordrolar)
    rated_open = [h for h in open_rows if _resolve_contract_lesson_rate(h.sozlesme) > 0]
    if rated_open:
        stats = load_payable_attended_lesson_stats(rated_open)
        drift = []
        for h in rated_open:
            st = stats.get(h.pk) or {'units': _ZERO, 'has_marked': False}
            units = Decimal(st['units'])
            if (units > 0 or st['has_marked']) and units != Decimal(h.toplam_ders_saati or 0):
                drift.append(_kayit(
                    h,
                    f'Yoklama {units.normalize():f} ders · bordro {Decimal(h.toplam_ders_saati or 0).normalize():f} ders',
                ))
        if drift:
            checks.append(_check(
                'YOKLAMA_FARKI', 'hata',
                'Yoklama ile bordro ders adedi farklı',
                'Son hesaplamadan sonra yoklama değişmiş. Bu bordrolar güncellenmeden onaylanamaz.',
                '“Yeniden Hesapla” ile bordroları yoklamaya eşitleyin.',
                drift,
                aksiyon={'tip': 'hesapla'},
            ))

    # 5) Eksik yoklama (geçmiş tarihli, öğretmen katılımı işaretlenmemiş dersler)
    rated_rows = [h for h in rows if _resolve_contract_lesson_rate(h.sozlesme) > 0]
    teacher_ids = {h.sozlesme.personel_id for h in rated_rows}
    if teacher_ids:
        from apps.academic.domain.lesson_session import (
            LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
        )
        today = timezone.localdate()
        from datetime import timedelta
        last_day = min(m_end, today - timedelta(days=1))
        if last_day >= m_start:
            pending = (
                LessonSession.objects.filter(
                    is_active=True,
                    ogretmen_id__in=list(teacher_ids),
                    session_date__range=(m_start, last_day),
                    session_kind__in=(SessionKind.REGULAR, SessionKind.MAKEUP, SessionKind.EXTRA),
                    teacher_attendance=TeacherAttendanceStatus.PENDING,
                    payable=True,
                )
                .exclude(status__in=(SessionStatus.CANCELLED, SessionStatus.POSTPONED))
                .filter(Q(sinif__sube_id=sube_id) | Q(sinif__isnull=True, term__sube_id=sube_id))
            )
            if egitim_yili_id:
                pending = pending.filter(egitim_yili_id=egitim_yili_id)
            rated_by_teacher = defaultdict(list)
            for h in rated_rows:
                rated_by_teacher[h.sozlesme.personel_id].append(h)
            counts_by_row = defaultdict(int)
            for tid, s_date in pending.values_list('ogretmen_id', 'session_date'):
                for h in rated_by_teacher.get(tid, ()):
                    c = h.sozlesme
                    c_end = (c.fesih_tarihi or c.bitis_tarihi) if c.durum == SozlesmeDurumu.FESHEDILDI else c.bitis_tarihi
                    if c.baslangic_tarihi <= s_date <= c_end:
                        counts_by_row[h.pk] += 1
                        break
            row_map = {h.pk: h for h in rated_rows}
            kayitlar = [
                _kayit(row_map[hid], f'{cnt} dersin öğretmen yoklaması işaretlenmemiş')
                for hid, cnt in counts_by_row.items() if cnt
            ]
            if kayitlar:
                checks.append(_check(
                    'YOKLAMA_EKSIK', 'uyari',
                    'Yoklaması alınmamış ders',
                    'Geçmiş tarihli derslerde öğretmen katılımı işaretlenmemiş; bu dersler ücrete dahil edilmez.',
                    'Ders yoklamasını tamamlayın, ardından dönemi yeniden hesaplayın.',
                    kayitlar,
                    aksiyon={'tip': 'link', 'href': '/akademik-planlama/ders-operasyonlari/ogretmen-yoklamalari'},
                ))

    # 6) Bekleyen özel ders hakedişleri
    from apps.ozel_ders.domain.models import BirebirDersOturumu, HakedisDurumu as BirebirDurum
    from apps.ozel_ders.services.hakedis_service import get_hakedis_cutoff_date

    sess = BirebirDersOturumu.objects.filter(
        kurum_id=kurum_id, sube_id=sube_id,
        session_date__range=(m_start, m_end),
        is_active=True, durum__in=('ISLENDI', 'ONLINE'),
    ).exclude(
        hakedis__durum__in=(BirebirDurum.BORDOYA_ISLENDI, BirebirDurum.IPTAL, BirebirDurum.UCRETSIZ),
    )
    if egitim_yili_id:
        sess = sess.filter(egitim_yili_id=egitim_yili_id)
    cutoff = get_hakedis_cutoff_date(kurum_id, sube_id)
    if cutoff:
        sess = sess.filter(session_date__gte=cutoff)
    rows_by_teacher = defaultdict(list)
    row_by_id = {}
    for h in rows:
        rows_by_teacher[h.sozlesme.personel_id].append(h)
        row_by_id[h.pk] = h

    def _match_contract_row(tid, s_date, detay):
        saved_cid = detay.get('sozlesme_id') if isinstance(detay, dict) else None
        for h in rows_by_teacher.get(tid, ()):
            c = h.sozlesme
            if saved_cid and c.pk != saved_cid:
                continue
            c_end = c.fesih_tarihi or c.bitis_tarihi
            if c.baslangic_tarihi <= s_date <= c_end:
                return h
        return None

    approved = defaultdict(lambda: [0, _ZERO])
    review = defaultdict(int)
    names = {}
    for tid, ad, soyad, s_date, h_durum, tutar, detay in sess.values_list(
        'ogretmen_id', 'ogretmen__ad', 'ogretmen__soyad', 'session_date',
        'hakedis__durum', 'hakedis__tutar', 'hakedis__hesap_detayi',
    ):
        names[tid] = f'{ad} {soyad}'.strip()
        matched = _match_contract_row(tid, s_date, detay)
        key = (tid, matched.pk if matched else None)
        if h_durum == BirebirDurum.ONAYLANDI:
            approved[key][0] += 1
            approved[key][1] += Decimal(tutar or 0)
        else:
            review[key] += 1
    if approved:
        total = sum((v[1] for v in approved.values()), _ZERO)
        checks.append(_check(
            'OZEL_DERS_AKTARILMADI', 'hata',
            'Bordroya aktarılmamış onaylı özel ders',
            'Onaylanmış özel ders hakedişleri henüz bordroya eklenmedi; bu öğretmenlerin bordroları onaylanamaz.',
            '“Özel dersleri aktar” ile tek adımda bordroya ekleyin.',
            [
                _kayit(row_by_id[hid], f'{v[0]} ders · {_fmt(v[1])}')
                if hid else _kayit(None, f'{v[0]} ders · {_fmt(v[1])}', personel_ad=names.get(tid))
                for (tid, hid), v in approved.items()
            ],
            aksiyon={'tip': 'aktar'},
            tutar=total,
        ))
    if review:
        checks.append(_check(
            'OZEL_DERS_INCELEME', 'hata',
            'Onay bekleyen özel ders',
            'İşlenmiş özel derslerin hakedişi taslak veya incelemede; onaylanmadan bordroya aktarılamaz.',
            'Hakediş Takibi ekranında inceleyip onaylayın.',
            [
                _kayit(row_by_id[hid], f'{cnt} ders incelemede')
                if hid else _kayit(None, f'{cnt} ders incelemede', personel_ad=names.get(tid))
                for (tid, hid), cnt in review.items()
            ],
            aksiyon={'tip': 'link', 'href': f'/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil={yil}&ay={ay}'},
        ))

    # 7) Negatif / sıfır net
    negative = [h for h in rows if Decimal(h.net_hakedis or 0) < 0]
    if negative:
        checks.append(_check(
            'NEGATIF_NET', 'hata',
            'Negatif net tutar',
            'Avans ve kesintiler hakedişi aşıyor. Negatif netli bordro onaylanamaz ve ödenemez.',
            'Avansı sonraki aya taşıyın veya kesintiyi düzeltin, ardından yeniden hesaplayın.',
            [_kayit(h, f'Net {_fmt(h.net_hakedis)}') for h in negative],
            tutar=sum((Decimal(h.net_hakedis) for h in negative), _ZERO),
        ))
    zero = [h for h in rows if Decimal(h.net_hakedis or 0) == 0 and h.durum != HakedisDurumu.ODENDI]
    if zero:
        checks.append(_check(
            'SIFIR_NET', 'bilgi',
            'Net tutarı 0 ₺ olan bordro',
            'Bu bordrolarda ödenecek tutar yok; ödeme adımında finans çıkışı olmadan kapatılır.',
            'Beklenmiyorsa maaş planı, yoklama ve avansları kontrol edin.',
            [_kayit(h, h.sozlesme.get_sozlesme_turu_display()) for h in zero],
        ))

    # 8) Avans kayıtlarıyla uyuşmayan bordro avansı (mükerrer / eksik mahsup)
    if rows:
        avans_map = {
            (sid, y, a): Decimal(t or 0)
            for sid, y, a, t in AvansKaydi.objects.filter(
                sozlesme_id__in={h.sozlesme_id for h in rows}, mahsup_yil=yil, mahsup_ay=ay,
            ).values('sozlesme_id', 'mahsup_yil', 'mahsup_ay').annotate(t=Sum('tutar')).values_list(
                'sozlesme_id', 'mahsup_yil', 'mahsup_ay', 't',
            )
        }
        avans_drift = []
        for h in rows:
            if h.durum == HakedisDurumu.ODENDI:
                continue  # ödenmiş bordro değiştirilemez; geçmiş fark finans mutabakatında izlenir
            expected = avans_map.get((h.sozlesme_id, yil, ay), _ZERO)
            if Decimal(h.avans or 0) != expected:
                avans_drift.append(_kayit(h, f'Bordroda {_fmt(h.avans)} · kayıtlarda {_fmt(expected)}'))
        if avans_drift:
            checks.append(_check(
                'AVANS_TUTARSIZ', 'hata',
                'Avans kesintisi kayıtlarla uyuşmuyor',
                'Bordrodan düşülen avans, bu aya mahsup edilen avans kayıtlarının toplamından farklı (mükerrer veya eksik kesinti).',
                'Hazırlıktaki bordroları yeniden hesaplayın. Onaylı bordroda önce onayı geri alın, sonra yeniden hesaplayın.',
                avans_drift,
                aksiyon={'tip': 'hesapla'},
            ))

    # 9) Olağan dışı değişim (önceki aya göre)
    py, pa = _prev(yil, ay)
    prev_map = {
        sid: (Decimal(net or 0), Decimal(maas or 0))
        for sid, net, maas in AylikHakedis.objects.filter(
            sozlesme_id__in={h.sozlesme_id for h in rows}, yil=py, ay=pa,
        ).exclude(durum=HakedisDurumu.IPTAL).values_list('sozlesme_id', 'net_hakedis', 'sabit_maas')
    } if rows else {}
    anomalies, salary_changes = [], []
    for h in rows:
        prev = prev_map.get(h.sozlesme_id)
        if not prev:
            continue
        prev_net, prev_maas = prev
        net = Decimal(h.net_hakedis or 0)
        if prev_net > 0:
            fark = net - prev_net
            if abs(fark) >= ANOMALI_MIN_TUTAR and abs(fark) / prev_net >= ANOMALI_ORAN:
                oran = (fark / prev_net * 100).quantize(Decimal('1'))
                anomalies.append(_kayit(h, f'{_fmt(prev_net)} → {_fmt(net)} ({"+" if oran > 0 else ""}{oran}%)'))
        if prev_maas != Decimal(h.sabit_maas or 0):
            salary_changes.append(_kayit(h, f'{_fmt(prev_maas)} → {_fmt(h.sabit_maas)}'))
    if anomalies:
        checks.append(_check(
            'OLAGANDISI_DEGISIM', 'uyari',
            'Önceki aya göre olağan dışı değişim',
            f'Net tutar geçen aya göre en az %{int(ANOMALI_ORAN * 100)} ve {_fmt(ANOMALI_MIN_TUTAR)} değişti.',
            'Ders adedi, özel ders, prim ve avansları satır ayrıntısından doğrulayın.',
            anomalies,
        ))
    if salary_changes:
        checks.append(_check(
            'MAAS_DEGISTI', 'bilgi',
            'Sabit maaşı değişen personel',
            'Maaş planına göre bu ayın sabit maaşı önceki aydan farklı.',
            'Zam veya kısmi ay beklenmiyorsa sözleşmenin maaş planını kontrol edin.',
            salary_changes,
        ))

    # 10) IBAN eksik/geçersiz (ödenmemiş, pozitif net)
    iban_rows = []
    for h in rows:
        if h.durum == HakedisDurumu.ODENDI or Decimal(h.net_hakedis or 0) <= 0:
            continue
        iban = normalize_tr_iban(getattr(h.sozlesme.personel, 'iban', '') or '')
        if not iban:
            iban_rows.append(_kayit(h, 'IBAN yok'))
        elif validate_tr_iban(iban):
            iban_rows.append(_kayit(h, 'IBAN geçersiz'))
    if iban_rows:
        checks.append(_check(
            'IBAN_EKSIK', 'uyari',
            'IBAN eksik veya geçersiz',
            'Banka EFT listesinde bu personel için havale yapılamaz.',
            'Personel kartında IBAN bilgisini tamamlayın veya ödemeyi kasadan yapın.',
            iban_rows,
            aksiyon={'tip': 'personel'},
        ))

    # 11) Finans bağlantısı ve tutarlılık (ödenmiş bordrolar)
    model_a = is_model_a_enabled()
    unlinked, mismatched = [], []
    for h in rows:
        net = Decimal(h.net_hakedis or 0)
        if h.durum == HakedisDurumu.ODENDI:
            if h.finans_gider_id:
                gider = h.finans_gider
                if gider.durum == GiderDurum.IPTAL:
                    mismatched.append(_kayit(h, f'Bağlı Gider #{gider.pk} iptal edilmiş'))
                elif Decimal(gider.net_tutar or 0) != net:
                    mismatched.append(_kayit(h, f'Bordro {_fmt(net)} · Gider #{gider.pk} {_fmt(gider.net_tutar)}'))
            elif model_a and net > 0:
                unlinked.append(_kayit(h, f'{_fmt(net)} ödendi, kasa/banka hareketi yok'))
        elif h.finans_gider_id:
            mismatched.append(_kayit(h, f'{h.get_durum_display()} bordroya Gider #{h.finans_gider_id} bağlı'))
    if mismatched:
        checks.append(_check(
            'ODEME_TUTARSIZ', 'hata',
            'Bordro ile finans kaydı tutarsız',
            'Ödenmiş bordronun tutarı bağlı gider kaydıyla eşleşmiyor veya gider iptal edilmiş.',
            'Finans > Giderler ekranında kaydı inceleyin; gerekirse ödemeyi iptal edip yeniden kaydedin.',
            mismatched,
        ))
    if unlinked:
        checks.append(_check(
            'FINANS_BAGLANTISI_YOK', 'uyari',
            'Finans kaydı olmayan ödeme',
            'Bu bordrolar “Ödendi” görünüyor ancak kasa/banka çıkışı yok; kasa ve rapor toplamları bordroyla tutmaz.',
            'Geçmiş maaş mutabakatı ile ödemeyi ilgili kasa/banka hesabına bağlayın (reconcile_historical_payroll).',
            unlinked,
            tutar=sum(
                (Decimal(h.net_hakedis) for h in rows if h.durum == HakedisDurumu.ODENDI and not h.finans_gider_id and Decimal(h.net_hakedis or 0) > 0),
                _ZERO,
            ),
        ))

    # 12) Pasif personel için açık bordro
    passive = [
        h for h in rows
        if h.durum != HakedisDurumu.ODENDI and not h.sozlesme.personel.aktif_mi
        and h.sozlesme.durum == SozlesmeDurumu.AKTIF
    ]
    if passive:
        checks.append(_check(
            'PASIF_PERSONEL', 'hata',
            'Pasif personel için açık bordro',
            'Sözleşmesi aktif görünen personel pasife alınmış; bu bordro onaylanamaz. Ayrılan personelde önce sözleşmeyi feshedin.',
            'Personel ayrıldıysa sözleşmeyi fesih tarihiyle kapatın (son ay bordrosu ödenebilir kalır); hatalıysa personeli yeniden aktifleştirin.',
            [_kayit(h, h.get_durum_display()) for h in passive],
        ))

    # 13) Önceki dönemlerden ödenmemiş (devreden) bordrolar
    prior = (
        AylikHakedis.objects.filter(
            sozlesme__kurum_id=kurum_id, sozlesme__sube_id=sube_id,
            durum__in=(HakedisDurumu.HESAPLANDI, HakedisDurumu.ONAYLANDI),
            net_hakedis__gt=0,
        )
        .filter(Q(yil__lt=yil) | Q(yil=yil, ay__lt=ay))
        .select_related('sozlesme', 'sozlesme__personel')
        .order_by('yil', 'ay', 'sozlesme__personel__ad')
    )
    prior_rows = list(prior[:200])
    if prior_rows:
        first = prior_rows[0]
        checks.append(_check(
            'ONCEKI_DONEM_ACIK', 'uyari',
            'Önceki dönemlerden ödenmemiş bordro',
            'Geçmiş aylara ait onaylanmamış veya ödenmemiş bordrolar var (devreden borç).',
            'İlgili döneme geçip bordroyu onaylayın ve ödeyin. Ödeme güncel tarihle yapılabilir; bordro kendi dönemine yazılır.',
            [
                {**_kayit(h, f'{h.ay:02d}/{h.yil} · {h.get_durum_display()} · {_fmt(h.net_hakedis)}'), 'hakedis_id': None}
                for h in prior_rows
            ],
            aksiyon={'tip': 'donem', 'yil': first.yil, 'ay': first.ay},
            tutar=prior.aggregate(t=Sum('net_hakedis'))['t'] or _ZERO,
        ))

    # 14) Ay içi giriş (bilgi) ve çıkış (uyarı: son ay maaşı kıst hesaplanmaz)
    girisler, cikislar = [], []
    for h in rows:
        c = h.sozlesme
        c_end = c.fesih_tarihi or c.bitis_tarihi
        if c.baslangic_tarihi and m_start < c.baslangic_tarihi <= m_end:
            girisler.append(_kayit(h, f'Giriş {c.baslangic_tarihi:%d.%m.%Y} · maaş {_fmt(h.sabit_maas)}'))
        if c_end and m_start <= c_end < m_end and h.durum != HakedisDurumu.ODENDI:
            cikislar.append(_kayit(h, f'Çıkış {c_end:%d.%m.%Y} · maaş {_fmt(h.sabit_maas)}'))
    if cikislar:
        checks.append(_check(
            'AY_ICI_CIKIS', 'uyari',
            'Ay içinde işten çıkış — son ay maaşını doğrulayın',
            'Sistem kıst (gün oranlı) hesap yapmaz: son ay sabit maaşı sözleşmenin maaş planındaki bu ay satırıdır. '
            'Plan düzeltilmediyse tam ay maaşı ödenir. Dersler yalnız çıkış tarihine kadar sayılır.',
            'Kurumunuzun kıst kuralına göre sözleşmenin maaş planında bu ayın tutarını güncelleyin; açık bordro otomatik yenilenir. '
            'Bu satırlar toplu “hazırı onayla” işlemine dahil edilmez, tek tek onaylanmalıdır.',
            cikislar,
            aksiyon={'tip': 'sozlesme'},
        ))
    if girisler:
        checks.append(_check(
            'AY_ICI_HAREKET', 'bilgi',
            'Ay içinde işe giriş',
            'Kısmi ay: sabit maaş, sözleşmenin maaş planındaki bu ay satırından alınır; dersler yalnız sözleşme tarihleri içinde sayılır.',
            'Maaş planındaki kısmi ay tutarının doğru olduğunu kontrol edin.',
            girisler,
            aksiyon={'tip': 'sozlesme'},
        ))
    per_person = defaultdict(list)
    for h in rows:
        per_person[h.sozlesme.personel_id].append(h)
    multi = [h for group in per_person.values() if len(group) > 1 for h in group]
    if multi:
        checks.append(_check(
            'COKLU_BORDRO', 'bilgi',
            'Aynı personele birden fazla bordro',
            'Personelin bu ay birden fazla sözleşmesi var (ör. fesih sonrası yeni sözleşme). Her sözleşme ayrı bordrolanır.',
            'Mükerrer ödeme olmadığından emin olmak için satırları karşılaştırın.',
            [_kayit(h, h.sozlesme.get_sozlesme_turu_display()) for h in multi],
        ))

    checks.sort(key=lambda c: (SEVIYE_SIRASI.get(c['seviye'], 9), -c['adet']))
    satir = defaultdict(list)
    for c in checks:
        for k in c['kayitlar']:
            if k.get('hakedis_id'):
                satir[k['hakedis_id']].append({
                    'kod': c['kod'], 'seviye': c['seviye'], 'baslik': c['baslik'],
                    'detay': k['detay'], 'onay_engeli': c['onay_engeli'],
                })
    ozet = {'hata': 0, 'uyari': 0, 'bilgi': 0}
    for c in checks:
        ozet[c['seviye']] = ozet.get(c['seviye'], 0) + c['adet']
    return {
        'yil': yil,
        'ay': ay,
        'ozet': ozet,
        'kontroller': checks,
        'satir_bulgulari': {str(k): v for k, v in satir.items()},
        'olusturma': timezone.now().isoformat(),
    }
