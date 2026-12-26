"""
Salt okunur, idempotent veri aktarım komutu:
  python manage.py import_etut_from_kutuphane --dry-run
Eski kutuphane_* tablolarına asla yazmaz; salon, masa, dolap, atamalar,
haftalık çalışma saatleri, şablonlar ve 400+ öğrenci iznini normalize ederek aktarır.
"""
from django.core.management.base import BaseCommand
from django.db import transaction

from apps.etut_merkezi.enums import (
    AssignmentStatus,
    AssignmentType,
    ExemptionRepeatMode,
    HallStatus,
    KeyStatus,
    LockerLockType,
    LockerSize,
    LockerStatus,
    SeatStatus,
    SeatType,
    normalize_enum,
)
from apps.etut_merkezi.models import (
    EtutExemption,
    EtutHall,
    EtutLocker,
    EtutLockerAssignment,
    EtutSchedule,
    EtutScheduleTemplate,
    EtutSeat,
    EtutSeatAssignment,
)
from apps.ogrenci.domain.models import Ogrenci

PERIOD_LABELS = {
    'MORNING': 'Sabah',
    'AFTERNOON': 'Öğle',
    'EVENING': 'Akşam',
}


def convert_legacy_ders_saatleri(ders_saatleri: dict | None, gun_aktiflik: dict | None) -> dict:
    """Eski SubeDersProgrami (v2) şemasını EtutSchedule.haftalik_plan formatına çevirir."""
    ds = ders_saatleri or {}
    ga = gun_aktiflik or {}
    out: dict = {}
    for day_key in ('0', '1', '2', '3', '4', '5', '6'):
        day_cfg = ga.get(day_key) or {}
        if day_cfg and not day_cfg.get('aktif', True):
            out[day_key] = []
            continue
        allowed_periods = day_cfg.get('periyotlar') or ['MORNING', 'AFTERNOON', 'EVENING']
        raw_day = ds.get(day_key) or {}
        slots = []
        for pk in ('MORNING', 'AFTERNOON', 'EVENING'):
            if pk not in allowed_periods:
                continue
            p_data = raw_day.get(pk)
            if not isinstance(p_data, dict):
                continue
            dersler = p_data.get('dersler') or []
            if not dersler:
                continue
            bas = dersler[0].get('baslangic') or ''
            bit = dersler[-1].get('bitis') or ''
            slots.append({
                'kod': pk,
                'ad': PERIOD_LABELS.get(pk, pk),
                'baslangic': bas,
                'bitis': bit,
                'dersler': dersler,
            })
        out[day_key] = slots
    return out


class Command(BaseCommand):
    help = 'Eski Kütüphane modülündeki tüm operasyonel verileri Etüt Merkezi v2 tablolarına aktarır.'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='Değişiklikleri DB\'ye yazmadan raporlar.')
        parser.add_argument('--kurum-id', type=int, default=None)
        parser.add_argument('--sube-id', type=int, default=None)

    def handle(self, *args, **options):
        from apps.kutuphane.domain.models import (
            DersProgramiSablonu,
            Library,
            Locker,
            LockerAssignment,
            OgrenciIzin,
            Seat,
            SeatAssignment,
            SubeDersProgrami,
        )

        dry_run = options['dry_run']
        kurum_id = options['kurum_id']
        sube_id = options['sube_id']

        lib_qs = Library.objects.filter(is_deleted=False)
        locker_qs = Locker.objects.filter(is_deleted=False)
        prog_qs = SubeDersProgrami.objects.all()
        tpl_qs = DersProgramiSablonu.objects.all()
        izin_qs = OgrenciIzin.objects.filter(aktif_mi=True)

        if kurum_id is not None:
            lib_qs = lib_qs.filter(kurum_id=kurum_id)
            locker_qs = locker_qs.filter(kurum_id=kurum_id)
            prog_qs = prog_qs.filter(kurum_id=kurum_id)
            tpl_qs = tpl_qs.filter(kurum_id=kurum_id)
            izin_qs = izin_qs.filter(kurum_id=kurum_id)
        if sube_id is not None:
            lib_qs = lib_qs.filter(sube_id=sube_id)
            locker_qs = locker_qs.filter(sube_id=sube_id)
            prog_qs = prog_qs.filter(sube_id=sube_id)

        libs = list(lib_qs)
        lockers = list(locker_qs)
        seats = list(Seat.objects.filter(library__in=libs, is_deleted=False))
        seat_assigns = list(SeatAssignment.objects.filter(library__in=libs, durum='ACTIVE'))
        locker_assigns = list(LockerAssignment.objects.filter(locker__in=lockers, durum='ACTIVE'))
        progs = list(prog_qs)
        tpls = list(tpl_qs)
        izins = list(izin_qs)

        student_sube_map = {
            r['id']: r['sube_id']
            for r in Ogrenci.objects.filter(id__in={i.ogrenci_id for i in izins}).values('id', 'sube_id')
        }

        self.stdout.write(
            f'Plan: {len(libs)} salon, {len(seats)} masa, {len(lockers)} dolap, '
            f'{len(seat_assigns)} masa ataması, {len(locker_assigns)} dolap ataması, '
            f'{len(progs)} çalışma programı, {len(tpls)} şablon, {len(izins)} aktif izin.'
        )
        if dry_run:
            self.stdout.write(self.style.WARNING('--dry-run: hiçbir kayıt yazılmadı.'))
            return

        with transaction.atomic():
            hall_map = {}
            for lib in libs:
                h, _ = EtutHall.objects.update_or_create(
                    id=lib.id,
                    defaults={
                        'kurum_id': lib.kurum_id,
                        'sube_id': lib.sube_id,
                        'ad': lib.ad,
                        'kod': lib.kod,
                        'aciklama': lib.aciklama or '',
                        'kapasite': lib.kapasite or 0,
                        'durum': normalize_enum('hall_status', lib.durum, HallStatus, HallStatus.ACTIVE),
                        'kurallar': lib.kurallar or '',
                        'calisma_saatleri': lib.calisma_saatleri or {},
                        'max_gecici_sure_saat': lib.max_gecici_sure_saat or 4,
                    },
                )
                hall_map[lib.id] = h

            seat_map = {}
            for s in seats:
                h = hall_map[s.library_id]
                ns, _ = EtutSeat.objects.update_or_create(
                    id=s.id,
                    defaults={
                        'hall': h,
                        'kurum_id': h.kurum_id,
                        'sube_id': h.sube_id,
                        'masa_no': s.masa_no,
                        'etiket': getattr(s, 'etiket', '') or '',
                        'bolge': getattr(s, 'bolge', '') or '',
                        'masa_tipi': normalize_enum('seat_type', getattr(s, 'masa_tipi', None), SeatType, SeatType.STANDARD),
                        'priz_var_mi': bool(getattr(s, 'priz_var_mi', False)),
                        'lamba_var_mi': bool(getattr(s, 'lamba_var_mi', False)),
                        'pozisyon_x': float(getattr(s, 'pozisyon_x', 0) or 0),
                        'pozisyon_y': float(getattr(s, 'pozisyon_y', 0) or 0),
                        'pozisyon_w': int(getattr(s, 'pozisyon_w', 1) or 1),
                        'pozisyon_h': int(getattr(s, 'pozisyon_h', 1) or 1),
                        'sira': getattr(s, 'sira', 0) or 0,
                        'durum': normalize_enum('seat_status', s.durum, SeatStatus, SeatStatus.AVAILABLE),
                    },
                )
                seat_map[s.id] = ns

            locker_map = {}
            for lk in lockers:
                nl, _ = EtutLocker.objects.update_or_create(
                    id=lk.id,
                    defaults={
                        'kurum_id': lk.kurum_id,
                        'sube_id': lk.sube_id,
                        'blok': 'A Blok',
                        'dolap_no': lk.dolap_no,
                        'boyut': normalize_enum('locker_size', lk.boyut, LockerSize, LockerSize.STANDARD),
                        'kilit_tipi': normalize_enum('lock_type', lk.kilit_tipi, LockerLockType, LockerLockType.KEY),
                        'anahtar_no': getattr(lk, 'anahtar_no', '') or '',
                        'durum': normalize_enum('locker_status', lk.durum, LockerStatus, LockerStatus.AVAILABLE),
                        'notlar': '',
                    },
                )
                locker_map[lk.id] = nl

            for sa in seat_assigns:
                if sa.seat_id not in seat_map or sa.library_id not in hall_map:
                    continue
                EtutSeatAssignment.objects.update_or_create(
                    id=sa.id,
                    defaults={
                        'kurum_id': hall_map[sa.library_id].kurum_id,
                        'sube_id': hall_map[sa.library_id].sube_id,
                        'hall': hall_map[sa.library_id],
                        'seat': seat_map[sa.seat_id],
                        'ogrenci_id': sa.ogrenci_id,
                        'atama_tipi': normalize_enum('assignment_type', sa.atama_tipi, AssignmentType, AssignmentType.PERMANENT),
                        'durum': normalize_enum('assignment_status', sa.durum, AssignmentStatus, AssignmentStatus.ACTIVE),
                        'baslangic_tarihi': sa.baslangic_tarihi,
                        'bitis_tarihi': sa.bitis_tarihi,
                        'notlar': sa.notlar or '',
                    },
                )

            for la in locker_assigns:
                if la.locker_id not in locker_map:
                    continue
                nl = locker_map[la.locker_id]
                EtutLockerAssignment.objects.update_or_create(
                    id=la.id,
                    defaults={
                        'kurum_id': nl.kurum_id,
                        'sube_id': nl.sube_id,
                        'locker': nl,
                        'ogrenci_id': la.ogrenci_id,
                        'atama_tipi': normalize_enum('assignment_type', la.atama_tipi, AssignmentType, AssignmentType.PERMANENT),
                        'durum': normalize_enum('assignment_status', la.durum, AssignmentStatus, AssignmentStatus.ACTIVE),
                        'anahtar_durumu': KeyStatus.GIVEN if getattr(la, 'anahtar_verildi', False) else KeyStatus.PENDING,
                        'anahtar_no': getattr(la, 'anahtar_no', '') or '',
                        'depozit_odendi': getattr(la, 'depozit_odendi', 0) or 0,
                        'depozit_iade_edildi': bool(getattr(la, 'depozit_iade_edildi', False)),
                        'depozit_iade_tarihi': getattr(la, 'depozit_iade_tarihi', None),
                        'baslangic_tarihi': la.baslangic_tarihi,
                        'bitis_tarihi': la.bitis_tarihi,
                        'notlar': la.notlar or '',
                    },
                )

            # Çalışma Programları (SubeDersProgrami → EtutSchedule)
            for p in progs:
                plan = convert_legacy_ders_saatleri(p.ders_saatleri, p.gun_bazli_aktiflik)
                if p.aktif_mi:
                    EtutSchedule.objects.filter(
                        kurum_id=p.kurum_id, sube_id=p.sube_id, aktif_mi=True,
                    ).exclude(id=p.id).update(aktif_mi=False)
                EtutSchedule.objects.update_or_create(
                    id=p.id,
                    defaults={
                        'kurum_id': p.kurum_id,
                        'sube_id': p.sube_id,
                        'ad': p.ad or 'Haftalık Etüt Programı',
                        'haftalik_plan': plan,
                        'aktif_mi': bool(p.aktif_mi),
                    },
                )

            # Şablonlar
            for tpl in tpls:
                EtutScheduleTemplate.objects.update_or_create(
                    id=tpl.id,
                    defaults={
                        'kurum_id': tpl.kurum_id,
                        'ad': tpl.ad or 'Şablon',
                        'aciklama': tpl.aciklama or '',
                        'haftalik_plan': convert_legacy_ders_saatleri(tpl.ders_saatleri, tpl.gun_bazli_aktiflik),
                    },
                )

            # 400+ Öğrenci İzinleri (OgrenciIzin → EtutExemption)
            for iz in izins:
                st_sube = student_sube_map.get(iz.ogrenci_id)
                if sube_id is not None and st_sube != sube_id:
                    continue
                if st_sube is None:
                    continue
                tekrar = str(iz.tekrar_modu or 'WEEKLY').upper()
                if tekrar not in (ExemptionRepeatMode.RANGE, ExemptionRepeatMode.WEEKLY):
                    tekrar = ExemptionRepeatMode.WEEKLY
                gunler = [int(iz.gun)] if iz.gun is not None else []
                periyotlar = [str(iz.periyot_kodu)] if iz.periyot_kodu else []
                EtutExemption.objects.update_or_create(
                    id=iz.id,
                    defaults={
                        'kurum_id': iz.kurum_id,
                        'sube_id': st_sube,
                        'ogrenci_id': iz.ogrenci_id,
                        'tekrar_modu': tekrar,
                        'gunler': gunler,
                        'periyotlar': periyotlar,
                        'baslangic_tarihi': iz.baslangic_tarihi,
                        'bitis_tarihi': iz.bitis_tarihi,
                        'suresiz': iz.bitis_tarihi is None,
                        'sebep': (iz.sebep or iz.sebep_kodu or 'Haftalık İzin')[:80],
                        'notlar': '',
                        'aktif_mi': bool(iz.aktif_mi),
                    },
                )

        self.stdout.write(self.style.SUCCESS(
            f'Aktarım tamamlandı: {len(progs)} program, {len(tpls)} şablon, '
            f'{EtutExemption.objects.count()} toplam izin.'
        ))
