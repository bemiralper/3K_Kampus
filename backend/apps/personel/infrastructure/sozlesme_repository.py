"""
Personel Sözleşmeleri — Repository
DDD Pattern — Infrastructure Layer
"""
from datetime import date, time as dt_time
import calendar

from django.db import transaction

from django.db.models import Q, Sum, Count, Exists, Max, Min, OuterRef, Prefetch, Value
from django.db.models.functions import Concat
from decimal import Decimal, ROUND_HALF_UP

from apps.personel.domain.sozlesme_models import (
    PersonelSozlesme, DersUcretTanim, DersUcretTipi, AylikHakedis, AvansKaydi,
    UcretDonemi, MaasPlaniSatiri, SozlesmeMesaiSaati, SozlesmeMadde,
    SozlesmeDurumu, SozlesmeTuru, HakedisDurumu,
)
from apps.personel.application.contract_calc_service import (
    apply_computed_totals,
    generate_sozlesme_no,
    personel_no_from_id,
    derive_month_dates,
    clamp_maas_plani,
    calc_calisilan_gun,
    default_mesai_saatleri,
)


def _plan_signature(rows):
    """Maaş planı satırlarını sıra, tarih ve tutar olarak karşılaştırır."""
    signature = []
    for row in rows:
        if isinstance(row, dict):
            sira = int(row.get('sira_no') or 0)
            start = row.get('baslangic_tarihi')
            end = row.get('bitis_tarihi')
            amount = row.get('maas', 0)
        else:
            sira = int(row.sira_no)
            start = row.baslangic_tarihi
            end = row.bitis_tarihi
            amount = row.maas
        if isinstance(start, str):
            start = date.fromisoformat(start[:10])
        if isinstance(end, str):
            end = date.fromisoformat(end[:10])
        signature.append((sira, start, end, Decimal(str(amount or 0))))
    return signature


def _parse_time(val):
    if val is None or val == '':
        return None
    if isinstance(val, dt_time):
        return val
    parts = str(val).split(':')
    return dt_time(int(parts[0]), int(parts[1]))


def _resolve_contract_lesson_rate(sozlesme) -> Decimal:
    """Sözleşmeden sınıf/ders birim ücretini güvenli biçimde çözer.

    - ders_ucreti_aktif=False ve TAM_ZAMANLI ise 0 döner (bayat tarife satırı yanlış uygulanmaz).
    - Ana ders_birim_ucret > 0 ise önceliklidir.
    - Değilse branşsız genel satır veya tekil benzersiz ücret kullanılır.
    """
    if not sozlesme.ders_ucreti_aktif and sozlesme.sozlesme_turu == SozlesmeTuru.TAM_ZAMANLI:
        return Decimal('0.00')
    if sozlesme.ders_birim_ucret and sozlesme.ders_birim_ucret > 0:
        return Decimal(str(sozlesme.ders_birim_ucret))
    if not sozlesme.ders_ucreti_aktif:
        return Decimal('0.00')
    # Prefetch önbelleğini kullanır (order_by ayrı sorgu açardı).
    rows = sorted(
        (r for r in sozlesme.ders_ucretleri.all() if r.birim_ucret and r.birim_ucret > 0),
        key=lambda r: r.pk,
    )
    if not rows:
        return Decimal('0.00')
    generic = [r for r in rows if r.brans_id is None]
    if generic:
        return Decimal(str(generic[0].birim_ucret))
    unique_rates = {Decimal(str(r.birim_ucret)) for r in rows}
    if len(unique_rates) == 1:
        return next(iter(unique_rates))
    return Decimal('0.00')


def _session_duration_minutes(start_time, end_time, duration_minutes) -> int:
    if duration_minutes:
        return int(duration_minutes)
    if start_time and end_time:
        from datetime import datetime
        s = datetime.combine(date.today(), start_time)
        e = datetime.combine(date.today(), end_time)
        return max(int((e - s).total_seconds() // 60), 0)
    return 0


def load_payable_attended_lesson_stats(rows):
    """İşlenen ve hakedişe dahil (payable=True) ders saati ve yoklama takip bilgisini döner.

    - PRIVATE oturumlar hariçtir (birebir özel dersler ozel_ders modülünden gelir).
    - PRESENT durumunda ogretmen_id, SUBSTITUTE durumunda substitute_ogretmen_id sayılır.
    - Tüm sözleşmeler ders başı (1 oturum = 1 ders) esasıyla sayılır; KARMA/TAM_ZAMANLI için
      dersin en az yarısı mesai saati dışındaysa sayılır.
    - has_marked: o ay bu öğretmen için en az bir yoklama kararı (PRESENT/SUBSTITUTE/ABSENT/payable=False)
      bulunup bulunmadığını gösterir; 2→0 düzeltmesinde bayat adedi güvenle sıfırlamak için kullanılır.
    """
    from apps.academic.domain.lesson_session import (
        LessonSession, SessionKind, SessionStatus, TeacherAttendanceStatus,
    )

    items = list(rows)
    if not items:
        return {}

    periods = {(h.yil, h.ay) for h in items}
    ey_ids = {h.sozlesme.egitim_yili_id for h in items if h.sozlesme.egitim_yili_id}
    sube_ids = {h.sozlesme.sube_id for h in items if h.sozlesme.sube_id}
    teacher_ids = {h.sozlesme.personel_id for h in items if h.sozlesme.personel_id}
    if not (periods and ey_ids and teacher_ids):
        return {h.pk: {'units': Decimal('0.0'), 'has_marked': False} for h in items}

    date_q = Q()
    for yil, ay in periods:
        m_start = date(yil, ay, 1)
        m_end = date(yil, ay, calendar.monthrange(yil, ay)[1])
        date_q |= Q(session_date__range=(m_start, m_end))

    qs = LessonSession.objects.filter(
        is_active=True,
        egitim_yili_id__in=ey_ids,
        session_kind__in=(SessionKind.REGULAR, SessionKind.MAKEUP, SessionKind.EXTRA),
    ).filter(date_q).filter(
        Q(ogretmen_id__in=teacher_ids) | Q(substitute_ogretmen_id__in=teacher_ids)
    )
    if sube_ids:
        qs = qs.filter(Q(sinif__sube_id__in=sube_ids) | Q(sinif__isnull=True, term__sube_id__in=sube_ids))

    payable_by_key = {}
    marked_by_key = {}
    payable_statuses = {SessionStatus.SCHEDULED, SessionStatus.IN_PROGRESS, SessionStatus.COMPLETED}
    for (
        sinif_sube_id, term_sube_id, ey_id, s_date,
        status, payable, t_att, ogretmen_id, sub_id,
        start_time, end_time, dur_min,
    ) in qs.values_list(
        'sinif__sube_id', 'term__sube_id', 'egitim_yili_id', 'session_date',
        'status', 'payable', 'teacher_attendance', 'ogretmen_id', 'substitute_ogretmen_id',
        'start_time', 'end_time', 'duration_minutes',
    ):
        eff_sube = sinif_sube_id if sinif_sube_id is not None else term_sube_id
        # Yoklama kararı işlenmiş mi? (2→0 geri çekilmelerini yakalamak için)
        if t_att in (
            TeacherAttendanceStatus.PRESENT,
            TeacherAttendanceStatus.SUBSTITUTE,
            TeacherAttendanceStatus.ABSENT,
        ) or not payable:
            if ogretmen_id:
                mkey = (eff_sube, ey_id, ogretmen_id, s_date.year, s_date.month)
                marked_by_key.setdefault(mkey, []).append(s_date)
            if t_att == TeacherAttendanceStatus.SUBSTITUTE and sub_id:
                skey = (eff_sube, ey_id, sub_id, s_date.year, s_date.month)
                marked_by_key.setdefault(skey, []).append(s_date)

        if not payable or status not in payable_statuses:
            continue
        if t_att == TeacherAttendanceStatus.PRESENT and ogretmen_id:
            credit_teacher = ogretmen_id
        elif t_att == TeacherAttendanceStatus.SUBSTITUTE and sub_id:
            credit_teacher = sub_id
        else:
            continue
        key = (eff_sube, ey_id, credit_teacher, s_date.year, s_date.month)
        mins = _session_duration_minutes(start_time, end_time, dur_min)
        payable_by_key.setdefault(key, []).append((s_date, start_time, end_time, mins))

    from apps.ozel_ders.services.ucret_engine import _outside_mesai_minutes

    contract_ids = {h.sozlesme_id for h in items if h.sozlesme_id}
    contracts_by_id = {
        obj.pk: obj
        for obj in PersonelSozlesme.objects.filter(pk__in=contract_ids).prefetch_related('mesai_saatleri')
    } if contract_ids else {}

    result = {}
    for h in items:
        c = contracts_by_id.get(h.sozlesme_id, h.sozlesme)
        key = (c.sube_id, c.egitim_yili_id, c.personel_id, h.yil, h.ay)
        m_start = date(h.yil, h.ay, 1)
        m_end = date(h.yil, h.ay, calendar.monthrange(h.yil, h.ay)[1])
        eff_start = max(m_start, c.baslangic_tarihi) if c.baslangic_tarihi else m_start
        eff_end = c.fesih_tarihi or c.bitis_tarihi
        eff_end = min(m_end, eff_end) if eff_end else m_end

        has_marked = any(eff_start <= d <= eff_end for d in marked_by_key.get(key, ()))
        entries = [e for e in payable_by_key.get(key, ()) if eff_start <= e[0] <= eff_end]
        if not entries:
            result[h.pk] = {'units': Decimal('0.0'), 'has_marked': has_marked}
            continue

        check_mesai = c.sozlesme_turu != SozlesmeTuru.DERS_UCRETLI
        payable_sessions = 0
        for s_date, s_start, s_end, mins in entries:
            if check_mesai and s_start and s_end and mins > 0:
                outside = _outside_mesai_minutes(c, s_date, s_start, s_end, mins)
                if outside > 0 and outside * 2 >= mins:
                    payable_sessions += 1
            else:
                payable_sessions += 1

        units = Decimal(str(payable_sessions)).quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)
        result[h.pk] = {'units': units, 'has_marked': has_marked}
    return result


def load_payable_attended_lesson_counts(rows):
    """Geriye uyumlu yardımcı: bordro satırı -> ücretli işlenen ders/saat (float)."""
    return {pk: float(stat['units']) for pk, stat in load_payable_attended_lesson_stats(rows).items()}


class SozlesmeRepository:
    """Sözleşme veri erişim katmanı"""

    _prefetch = [
        'ders_ucretleri',
        'ders_ucretleri__brans',
        'ucret_donemleri',
        'maas_plani',
        'mesai_saatleri',
        'maddeler',
    ]

    _base_qs = PersonelSozlesme.objects.select_related(
        'personel', 'egitim_yili', 'kurum', 'sube', 'gorevlendirme',
        'gorevlendirme__brans', 'gorevlendirme__rol', 'gorevlendirme__gorev_sube',
    ).prefetch_related(*_prefetch)

    def get_all(self, kurum_id, egitim_yili_id=None, filters=None, *, summary=False):
        if summary:
            qs = PersonelSozlesme.objects.select_related('personel', 'egitim_yili').only(
                'personel__ad', 'personel__soyad', 'personel__fotograf',
                'egitim_yili__baslangic_yil', 'egitim_yili__bitis_yil',
                'sozlesme_no', 'sozlesme_turu', 'durum', 'baslangic_tarihi',
                'bitis_tarihi', 'net_maas', 'ders_ucreti_aktif', 'ders_ucret_tipi',
                'ders_birim_ucret', 'brans_snapshot', 'gorev_snapshot',
            ).annotate(
                plan_donem_sayisi=Count('maas_plani'),
                plan_en_dusuk_net=Min('maas_plani__maas'),
                plan_en_yuksek_net=Max('maas_plani__maas'),
                brans_tarifesi_var=Exists(DersUcretTanim.objects.filter(sozlesme_id=OuterRef('pk'))),
            )
        else:
            qs = self._base_qs
        qs = qs.filter(kurum_id=kurum_id)
        if egitim_yili_id:
            qs = qs.filter(egitim_yili_id=egitim_yili_id)
        if filters:
            if filters.get('durum'):
                qs = qs.filter(durum=filters['durum'])
            if filters.get('sozlesme_turu'):
                qs = qs.filter(sozlesme_turu=filters['sozlesme_turu'])
            if filters.get('search'):
                search = ' '.join(filters['search'].split())
                qs = qs.alias(personel_tam_ad=Concat('personel__ad', Value(' '), 'personel__soyad')).filter(
                    Q(personel_tam_ad__icontains=search)
                    | Q(personel__tc_kimlik_no__icontains=search)
                    | Q(sozlesme_no__icontains=search)
                )
            if filters.get('sube_id'):
                qs = qs.filter(sube_id=filters['sube_id'])
        return qs.order_by('-id')

    def get_by_id(self, pk):
        try:
            return self._base_qs.get(pk=pk)
        except PersonelSozlesme.DoesNotExist:
            return None

    def _apply_snapshots(self, data, personel_id=None):
        pid = personel_id or data.get('personel_id')
        if pid and not data.get('personel_no_snapshot'):
            data['personel_no_snapshot'] = personel_no_from_id(int(pid))
        return data

    def _sync_nested(self, sozlesme, data):
        if 'ders_ucretleri' in data:
            sozlesme.ders_ucretleri.all().delete()
            for du in data['ders_ucretleri'] or []:
                DersUcretTanim.objects.create(sozlesme=sozlesme, **du)

        if 'ucret_donemleri' in data:
            sozlesme.ucret_donemleri.all().delete()
            for ud in data['ucret_donemleri'] or []:
                UcretDonemi.objects.create(sozlesme=sozlesme, **ud)

        if 'maas_plani' in data:
            sozlesme.maas_plani.all().delete()
            rows = data['maas_plani'] or []
            contract_start = sozlesme.baslangic_tarihi
            rows = derive_month_dates(rows, contract_start)
            rows = clamp_maas_plani(rows, sozlesme.bitis_tarihi)
            for row in rows:
                b = row.get('baslangic_tarihi')
                e = row.get('bitis_tarihi')
                if isinstance(b, str):
                    b = date.fromisoformat(b[:10])
                if isinstance(e, str):
                    e = date.fromisoformat(e[:10])
                MaasPlaniSatiri.objects.create(
                    sozlesme=sozlesme,
                    sira_no=int(row['sira_no']),
                    baslangic_tarihi=b,
                    bitis_tarihi=e,
                    calisilan_gun=row.get('calisilan_gun') or calc_calisilan_gun(b, e),
                    maas=Decimal(str(row.get('maas', 0))),
                    aciklama=row.get('aciklama', ''),
                )

        if 'mesai_saatleri' in data:
            sozlesme.mesai_saatleri.all().delete()
            rows = data['mesai_saatleri']
            if rows is None:
                rows = default_mesai_saatleri()
            for row in rows:
                SozlesmeMesaiSaati.objects.create(
                    sozlesme=sozlesme,
                    gun=int(row['gun']),
                    baslangic=_parse_time(row.get('baslangic')),
                    bitis=_parse_time(row.get('bitis')),
                    mola_dakika=int(row.get('mola_dakika', 0)),
                    aktif=bool(row.get('aktif', True)),
                )

        if 'maddeler' in data:
            sozlesme.maddeler.all().delete()
            for i, row in enumerate(data['maddeler'] or [], start=1):
                SozlesmeMadde.objects.create(
                    sozlesme=sozlesme,
                    sira=int(row.get('sira', i)),
                    metin=row.get('metin', ''),
                )

    def _recompute_totals(self, sozlesme):
        # _sync_nested deletes/creates via queryset so prefetch cache may be stale.
        plan = list(MaasPlaniSatiri.objects.filter(sozlesme=sozlesme).order_by('sira_no'))
        apply_computed_totals(sozlesme, plan)
        sozlesme.save(update_fields=[
            'toplam_sozlesme_bedeli', 'toplam_calisma_suresi_ay', 'net_maas',
            'baslangic_tarihi', 'bitis_tarihi',
        ])

    @transaction.atomic
    def create(self, data):
        from apps.kurum.domain.models import Kurum

        nested_keys = ['ders_ucretleri', 'ucret_donemleri', 'maas_plani', 'mesai_saatleri', 'maddeler']
        nested = {k: data.pop(k, None) for k in nested_keys}
        nested = {k: v for k, v in nested.items() if v is not None}

        self._apply_snapshots(data)
        if not data.get('sozlesme_no'):
            Kurum.objects.select_for_update().only('id').filter(pk=data['kurum_id']).first()
            data['sozlesme_no'] = generate_sozlesme_no(
                data['kurum_id'], data['egitim_yili_id'],
            )
        if not data.get('duzenlenme_tarihi'):
            data['duzenlenme_tarihi'] = date.today()

        sozlesme = PersonelSozlesme.objects.create(**data)
        self._sync_nested(sozlesme, nested)
        self._recompute_totals(sozlesme)
        return self.get_by_id(sozlesme.pk)

    def update(self, pk, data):
        nested_keys = ['ders_ucretleri', 'ucret_donemleri', 'maas_plani', 'mesai_saatleri', 'maddeler']
        nested = {}
        for k in nested_keys:
            if k in data:
                nested[k] = data.pop(k)

        sozlesme = self.get_by_id(pk)
        if not sozlesme:
            return None

        has_izin = 'haftalik_izin_gunleri' in data
        has_mesai = 'mesai_saatleri' in nested

        self._apply_snapshots(data, sozlesme.personel_id)
        for k, v in data.items():
            setattr(sozlesme, k, v)
        sozlesme.auto_save_rev += 1
        sozlesme.save()

        plan_same = 'maas_plani' not in nested or _plan_signature(
            sozlesme.maas_plani.all()
        ) == _plan_signature(nested['maas_plani'])
        previous_net = sozlesme.net_maas
        if nested:
            self._sync_nested(sozlesme, nested)

        # Tek taraflı güncellemelerde izin günleri ile mesai aktifliğini senkron tut.
        if sozlesme.sozlesme_turu != 'DERS_UCRETLI':
            if has_izin and not has_mesai:
                izin_set = {int(g) for g in (sozlesme.haftalik_izin_gunleri or [])}
                for row in sozlesme.mesai_saatleri.all():
                    desired = row.gun not in izin_set
                    if row.aktif != desired:
                        row.aktif = desired
                        row.save(update_fields=['aktif'])
            elif has_mesai and not has_izin and nested['mesai_saatleri']:
                derived_izin = sorted({
                    int(r['gun'])
                    for r in nested['mesai_saatleri']
                    if not bool(r.get('aktif', True))
                })
                if (sozlesme.haftalik_izin_gunleri or []) != derived_izin:
                    sozlesme.haftalik_izin_gunleri = derived_izin
                    sozlesme.save(update_fields=['haftalik_izin_gunleri'])

        self._recompute_totals(sozlesme)
        # Kilitli bordroda, değişmeyen plan net maaşı yeniden hesaplayıp ezmesin.
        if plan_same and sozlesme.net_maas != previous_net and AylikHakedis.objects.filter(
            sozlesme=sozlesme,
            durum__in=[HakedisDurumu.ONAYLANDI, HakedisDurumu.ODENDI],
        ).exists():
            sozlesme.net_maas = previous_net
            sozlesme.save(update_fields=['net_maas'])
        return self.get_by_id(pk)

    def delete(self, pk):
        sozlesme = self.get_by_id(pk)
        if sozlesme:
            sozlesme.delete()
            return True
        return False

    def get_stats(self, kurum_id, egitim_yili_id, sube_id=None):
        qs = PersonelSozlesme.objects.filter(kurum_id=kurum_id)
        if egitim_yili_id is not None:
            qs = qs.filter(egitim_yili_id=egitim_yili_id)
        if sube_id:
            qs = qs.filter(sube_id=sube_id)
        counts = qs.aggregate(
            toplam=Count('id'),
            aktif=Count('id', filter=Q(durum=SozlesmeDurumu.AKTIF)),
            taslak=Count('id', filter=Q(durum=SozlesmeDurumu.TASLAK)),
        )
        tur_dagilimi = dict(qs.values('sozlesme_turu').annotate(c=Count('id')).values_list('sozlesme_turu', 'c'))
        toplam_maas = MaasPlaniSatiri.objects.filter(
            sozlesme__in=qs.filter(durum=SozlesmeDurumu.AKTIF),
        ).aggregate(t=Sum('maas'))['t'] or Decimal('0')

        return {
            **counts,
            'tur_dagilimi': tur_dagilimi,
            'aktif_net_plan_toplami': float(toplam_maas),
            'toplam_brut_maas': float(toplam_maas),
        }


class HakedisRepository:
    """Aylık hakediş veri erişim katmanı"""

    _base_qs = AylikHakedis.objects.select_related(
        'sozlesme', 'sozlesme__personel', 'sozlesme__egitim_yili',
        'sozlesme__gorevlendirme', 'sozlesme__gorevlendirme__brans',
        'sozlesme__gorevlendirme__rol',
    )

    def get_all(self, kurum_id, yil=None, ay=None, filters=None):
        qs = self._base_qs.filter(sozlesme__kurum_id=kurum_id)
        if yil:
            qs = qs.filter(yil=yil)
        if ay:
            qs = qs.filter(ay=ay)
        if filters:
            if filters.get('durum'):
                qs = qs.filter(durum=filters['durum'])
            if filters.get('egitim_yili_id'):
                qs = qs.filter(sozlesme__egitim_yili_id=filters['egitim_yili_id'])
            if filters.get('sube_id'):
                qs = qs.filter(sozlesme__sube_id=filters['sube_id'])
        return qs.order_by('sozlesme__personel__ad', 'sozlesme__personel__soyad', 'yil', 'ay', 'pk')

    def get_by_id(self, pk, *, lock=False):
        try:
            return (self._base_qs.select_for_update(of=('self',)) if lock else self._base_qs).get(pk=pk)
        except AylikHakedis.DoesNotExist:
            return None

    def create(self, data):
        hakedis = AylikHakedis(**data)
        self.month_bounds(hakedis.yil,hakedis.ay)
        hakedis.toplam_ders_saati=hakedis.toplam_ders_saati.normalize()
        hakedis.hesapla()
        hakedis.full_clean()
        hakedis.save()
        return self.get_by_id(hakedis.pk)

    @classmethod
    def validate_contract_month(
        cls, sozlesme, yil, ay, *, require_active_personel=True, allow_terminated_within_period=False,
    ):
        """Bordro/avans için sözleşme ve takvim ayı bütünlüğünü tek noktada doğrula."""
        start, end = cls.month_bounds(int(yil), int(ay))
        # Fesih edilmiş / süresi dolmuş sözleşmenin son (kısmi) ayı bordrolanabilmeli:
        # ayrılan personelin hakkı olan son maaşı onay/ödeme adımında kilitlenmesin.
        ended = (SozlesmeDurumu.FESHEDILDI, SozlesmeDurumu.SURESI_DOLMU)
        allowed = (SozlesmeDurumu.AKTIF, *ended) if allow_terminated_within_period else (SozlesmeDurumu.AKTIF,)
        if sozlesme.durum not in allowed:
            raise ValueError('Sözleşme aktif olmadığı için bu ayda işlem yapılamaz.')
        ended_final_month = allow_terminated_within_period and sozlesme.durum in ended
        if require_active_personel and not sozlesme.personel.aktif_mi and not ended_final_month:
            raise ValueError('Personel pasif olduğu için bordro veya avans işlemi yapılamaz.')
        eff_end = (sozlesme.fesih_tarihi or sozlesme.bitis_tarihi) if sozlesme.durum == SozlesmeDurumu.FESHEDILDI else sozlesme.bitis_tarihi
        if sozlesme.baslangic_tarihi > end or eff_end < start:
            raise ValueError('Sözleşme bu ay için aktif değil.')
        return start, end

    @staticmethod
    def is_safe_empty_draft(hakedis):
        """Bağlantı veya kullanıcı kalemi taşımayan taslak bordro otomatik temizlenebilir."""
        return (
            hakedis.durum == HakedisDurumu.HESAPLANDI
            and not hakedis.finans_gider_id
            and hakedis.toplam_ders_saati == 0
            and hakedis.prim == 0
            and hakedis.fazla_mesai == 0
            and hakedis.ek_odeme == 0
            and hakedis.avans == 0
            and hakedis.kesintiler == 0
            and hakedis.ozel_ders_hakedis_toplam == 0
            and not hakedis.birebir_hakedisler.exists()
        )

    def reconcile_open_payrolls(self, sozlesme):
        """Sözleşme değişikliğini yalnız açık bordrolara yansıtır; kilitli geçmişi korur."""
        rows = list(
            AylikHakedis.objects.select_for_update()
            .filter(sozlesme=sozlesme, durum=HakedisDurumu.HESAPLANDI)
            .order_by('yil', 'ay', 'pk')
        )
        updated = []
        deleted = []
        for row in rows:
            try:
                self.validate_contract_month(sozlesme, row.yil, row.ay, allow_terminated_within_period=True)
            except ValueError:
                if not self.is_safe_empty_draft(row):
                    raise ValueError(
                        f'{row.ay:02d}/{row.yil} bordrosu sözleşme dışında kalıyor ve '
                        'manuel/bağlı kalem taşıdığı için otomatik temizlenemez.'
                    )
                deleted.append(row.pk)
                row.delete()
                continue
            refreshed, changed = self.prepare_month(
                sozlesme, row.yil, row.ay, allow_terminated_within_period=True,
            )
            if changed:
                updated.append(refreshed.pk)
        return {'guncellenen': updated, 'silinen': deleted}

    def update(self, pk, data):
        hakedis = self.get_by_id(pk)
        if not hakedis:
            return None
        for k, v in data.items():
            setattr(hakedis, k, v)
        hakedis.hesapla()
        hakedis.save()
        return self.get_by_id(pk)

    def delete(self, pk):
        h = self.get_by_id(pk)
        if h:
            h.delete()
            return True
        return False

    def bulk_create_for_month(self, kurum_id, egitim_yili_id, yil, ay, sube_id=None, user=None):
        month_start, month_end = self.month_bounds(yil, ay)
        contract_scope = PersonelSozlesme.objects.filter(
            kurum_id=kurum_id,
            egitim_yili_id=egitim_yili_id,
        )
        if sube_id:
            contract_scope = contract_scope.filter(sube_id=sube_id)
        # Tüm yazma yollarında kilit sırası: sözleşme -> bordro.
        list(
            contract_scope.select_for_update()
            .order_by('pk')
            .values_list('pk', flat=True)
        )
        stale = AylikHakedis.objects.select_for_update().filter(
            sozlesme__kurum_id=kurum_id,
            sozlesme__egitim_yili_id=egitim_yili_id,
            yil=yil,
            ay=ay,
            durum=HakedisDurumu.HESAPLANDI,
        ).select_related('sozlesme', 'sozlesme__personel')
        if sube_id:
            stale = stale.filter(sozlesme__sube_id=sube_id)
        for hakedis in list(stale):
            try:
                self.validate_contract_month(hakedis.sozlesme, yil, ay, allow_terminated_within_period=True)
            except ValueError:
                if self.is_safe_empty_draft(hakedis):
                    hakedis.delete()
                else:
                    raise ValueError(
                        f'#{hakedis.pk}: Dönem dışı bordro bağlı/manuel kalem taşıyor; '
                        'toplu güncelleme durduruldu.'
                    )
        aktif_sozlesmeler = PersonelSozlesme.objects.filter(
            kurum_id=kurum_id,
            egitim_yili_id=egitim_yili_id,
            durum=SozlesmeDurumu.AKTIF,
            personel__aktif_mi=True,
            baslangic_tarihi__lte=month_end,
            bitis_tarihi__gte=month_start,
        )
        if sube_id:
            aktif_sozlesmeler = aktif_sozlesmeler.filter(sube_id=sube_id)
        aktif_sozlesmeler = aktif_sozlesmeler.prefetch_related(
            'ders_ucretleri', 'ucret_donemleri', 'maas_plani',
        )
        created = []
        for s in aktif_sozlesmeler:
            h, updated = self.prepare_month(s, yil, ay, user=user)
            if updated:
                created.append(h)
        # Ay içinde feshedilen veya süresi dolan sözleşmelerin son (kısmi) ay bordrosu.
        ended = PersonelSozlesme.objects.filter(
            kurum_id=kurum_id,
            egitim_yili_id=egitim_yili_id,
            baslangic_tarihi__lte=month_end,
        ).filter(
            Q(durum=SozlesmeDurumu.FESHEDILDI, fesih_tarihi__gte=month_start)
            | Q(durum=SozlesmeDurumu.FESHEDILDI, fesih_tarihi__isnull=True, bitis_tarihi__gte=month_start)
            | Q(durum=SozlesmeDurumu.SURESI_DOLMU, bitis_tarihi__gte=month_start)
        )
        if sube_id:
            ended = ended.filter(sube_id=sube_id)
        for s in ended.prefetch_related('ders_ucretleri', 'ucret_donemleri', 'maas_plani'):
            h, updated = self.prepare_month(s, yil, ay, allow_terminated_within_period=True, user=user)
            if updated:
                created.append(h)
        return created

    @staticmethod
    def month_bounds(yil, ay):
        if not 2000 <= yil <= 9999 or not 1 <= ay <= 12:
            raise ValueError('Geçersiz yıl / ay.')
        return date(yil, ay, 1), date(yil, ay, calendar.monthrange(yil, ay)[1])

    @transaction.atomic
    def prepare_month(self, sozlesme, yil, ay, *, allow_terminated_within_period=False, user=None, user_id=None):
        """Tek hesap yolu. Sözleşme kilidi, ilk bordro oluşumunu da serileştirir.

        Yalnız HESAPLANDI (açık) bordro yeniden hesaplanır; onaylı/ödenmiş satır
        olduğu gibi döner. Her gerçek değişiklik denetim izine yazılır.
        """
        from apps.personel.application.payroll_audit import (
            BordroIslemTuru, log_bordro_islemi, snapshot,
        )

        self.month_bounds(yil, ay)
        s = PersonelSozlesme.objects.select_for_update().select_related('personel').get(pk=sozlesme.pk)
        self.validate_contract_month(
            s, yil, ay, allow_terminated_within_period=allow_terminated_within_period,
        )
        h = AylikHakedis.objects.select_for_update().filter(sozlesme=s, yil=yil, ay=ay).first()
        if h and h.durum != HakedisDurumu.HESAPLANDI:
            return h, False
        once = snapshot(h) if h is not None else None
        rate = _resolve_contract_lesson_rate(s)
        salary = self._get_donemsel_maas(s, yil, ay)
        changed = h is None
        if h is None:
            h = AylikHakedis(sozlesme=s, yil=yil, ay=ay)
        for key, value in [('sabit_maas', salary), ('ders_basi_ucret', rate)]:
            if getattr(h, key) != value:
                setattr(h, key, value)
                changed = True
        if rate > 0:
            stat = load_payable_attended_lesson_stats([h]).get(h.pk, {'units': Decimal('0.0'), 'has_marked': False})
            units = stat['units']
            if units > 0 or stat['has_marked']:
                if h.toplam_ders_saati != units:
                    h.toplam_ders_saati = units
                    changed = True
        if changed:
            h.hesapla()
            h.save()
        changed = self._apply_recorded_avans(h) or changed
        if once is None:
            log_bordro_islemi(
                h, BordroIslemTuru.OLUSTURMA, user=user, user_id=user_id,
                aciklama='Sözleşme, yoklama ve avans kayıtlarından oluşturuldu.',
            )
        elif changed:
            log_bordro_islemi(
                h, BordroIslemTuru.HESAPLAMA, once=once, user=user, user_id=user_id,
                aciklama='Sözleşme, yoklama ve avans kayıtlarından yeniden hesaplandı.',
            )
        return h, changed

    def _apply_recorded_avans(self, hakedis) -> bool:
        """Açık bordronun avans alanını ilgili ayın avans kayıtlarıyla eşitler.

        Kural (AvansKaydi): bordrodaki avans = o aya mahsup edilen kayıtların toplamı.
        Kayıt silinmiş/taşınmışsa bayat tutar 0'a çekilir; kilitli bordroya dokunulmaz.
        """
        if hakedis.durum != HakedisDurumu.HESAPLANDI:
            return False
        toplam = (
            AvansKaydi.objects.filter(
                sozlesme_id=hakedis.sozlesme_id,
                mahsup_yil=hakedis.yil,
                mahsup_ay=hakedis.ay,
            ).aggregate(toplam=Sum('tutar'))['toplam']
            or Decimal('0')
        )
        if Decimal(hakedis.avans or 0) == Decimal(toplam):
            return False
        hakedis.avans = toplam
        hakedis.hesapla()
        hakedis.save()
        return True

    def _get_donemsel_maas(self, sozlesme, yil, ay):
        baslangic = sozlesme.baslangic_tarihi
        month_start, month_end = self.month_bounds(yil, ay)
        dated_rows = list(
            sozlesme.maas_plani.filter(
                baslangic_tarihi__lte=month_end,
                bitis_tarihi__gte=month_start,
            ).order_by('baslangic_tarihi', 'sira_no')[:2]
        )
        if len(dated_rows) > 1:
            raise ValueError(
                f'{ay:02d}/{yil} için birden fazla maaş planı satırı kesişiyor.'
            )
        if dated_rows:
            return dated_rows[0].maas
        if baslangic:
            ay_sirasi = (yil - baslangic.year) * 12 + (ay - baslangic.month) + 1
            if ay_sirasi >= 1:
                plan_row = sozlesme.maas_plani.filter(sira_no=ay_sirasi).first()
                if plan_row:
                    return plan_row.maas

        ucret_donemleri = list(sozlesme.ucret_donemleri.all())
        if ucret_donemleri:
            if not baslangic:
                return sozlesme.brut_maas or Decimal('0.00')
            ay_sirasi = (yil - baslangic.year) * 12 + (ay - baslangic.month) + 1
            if ay_sirasi < 1:
                ay_sirasi = 1
            for d in ucret_donemleri:
                if d.bitis_ay == 0:
                    if ay_sirasi >= d.baslangic_ay:
                        return d.brut_maas
                elif d.baslangic_ay <= ay_sirasi <= d.bitis_ay:
                    return d.brut_maas
            return ucret_donemleri[-1].brut_maas

        if sozlesme.brut_maas and sozlesme.brut_maas > 0:
            return sozlesme.brut_maas
        return sozlesme.net_maas or Decimal('0.00')

    def get_stats(self, kurum_id, yil, ay, sube_id=None, egitim_yili_id=None):
        qs = AylikHakedis.objects.filter(
            sozlesme__kurum_id=kurum_id, yil=yil, ay=ay,
        )
        if sube_id:
            qs = qs.filter(sozlesme__sube_id=sube_id)
        if egitim_yili_id is not None:
            qs = qs.filter(sozlesme__egitim_yili_id=egitim_yili_id)
        qs = qs.exclude(durum=HakedisDurumu.IPTAL)
        agg = qs.aggregate(
            toplam_brut=Sum('brut_toplam'),
            toplam_net=Sum('net_hakedis'),
            toplam_ders_saat=Sum('toplam_ders_saati'),
        )
        return {
            'kayit_sayisi': qs.count(),
            'toplam_brut': float(agg['toplam_brut'] or 0),
            'toplam_net': float(agg['toplam_net'] or 0),
            'toplam_ders_saat': float(agg['toplam_ders_saat'] or 0),
            'durum_dagilimi': dict(
                qs.values_list('durum').annotate(c=Count('id')).values_list('durum', 'c')
            ),
        }


class AvansRepository:
    """Avans kayıtları veri erişim katmanı"""

    _base_qs = AvansKaydi.objects.select_related(
        'sozlesme', 'sozlesme__personel', 'olusturan',
    )

    def get_all_for_hakedis(self, sozlesme_id, yil, ay):
        return self._base_qs.filter(
            sozlesme_id=sozlesme_id,
            mahsup_yil=yil,
            mahsup_ay=ay,
        )

    def get_all_for_sozlesme(self, sozlesme_id):
        return self._base_qs.filter(sozlesme_id=sozlesme_id)

    def get_all_for_personel(self, personel_id, kurum_id=None):
        qs = self._base_qs.filter(sozlesme__personel_id=personel_id)
        if kurum_id:
            qs = qs.filter(sozlesme__kurum_id=kurum_id)
        return qs

    def get_by_id(self, pk):
        try:
            return self._base_qs.get(pk=pk)
        except AvansKaydi.DoesNotExist:
            return None

    def create(self, data):
        avans = AvansKaydi.objects.create(**data)
        return self.get_by_id(avans.pk)

    def update(self, pk, data):
        avans = self.get_by_id(pk)
        if not avans:
            return None
        for k, v in data.items():
            setattr(avans, k, v)
        avans.save()
        return self.get_by_id(pk)

    def delete(self, pk):
        avans = self.get_by_id(pk)
        if avans:
            avans.delete()
            return True
        return False

    def toplam_avans(self, sozlesme_id, yil, ay):
        agg = AvansKaydi.objects.filter(
            sozlesme_id=sozlesme_id,
            mahsup_yil=yil,
            mahsup_ay=ay,
        ).aggregate(toplam=Sum('tutar'))
        return agg['toplam'] or Decimal('0.00')
