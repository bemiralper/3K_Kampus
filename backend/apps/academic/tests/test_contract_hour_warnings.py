"""Soft-warning tests for contract hours/days/off-days & teacher availability."""

from datetime import date, time
from decimal import Decimal

from django.test import TestCase

from apps.academic.domain.class_lesson_plan import ClassLessonPlan
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.teacher_availability import (
    AvailabilityKind,
    SlotAvailabilityStatus,
    TeacherAvailabilityCalendar,
    TeacherAvailabilityCell,
    TeacherAvailabilitySet,
)
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import ProgramTipi, WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
from apps.academic.services.teacher_availability_service import (
    contract_conflicts,
    evaluate_cells_teacher_warnings,
    get_active_contract,
)
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ozel_ders.services.conflict_service import check_teacher_off_day
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.personel.domain.sozlesme_models import (
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeMesaiSaati,
    SozlesmeTuru,
)
from apps.roller.models import Role
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term


class ContractHourWarningsTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Uyarı Kurum', kod='UYRK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='UYR-M')
        self.year = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.role, _ = Role.objects.get_or_create(
            code='ogretmen',
            defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        self.teacher = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Mert', soyad='Aydın', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.teacher, egitim_yili=self.year, rol=self.role,
            gorev_sube=self.sube, kurum=self.kurum, aktif_mi=True,
        )
        # Active contract: Mon 09:00–17:00, Sun off-day (7)
        self.contract = PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.year, personel=self.teacher,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30),
            haftalik_izin_gunleri=[7], net_maas=Decimal('40000'),
        )
        SozlesmeMesaiSaati.objects.create(
            sozlesme=self.contract, gun=1, baslangic=time(9, 0), bitis=time(17, 0), aktif=True,
        )
        SozlesmeMesaiSaati.objects.create(
            sozlesme=self.contract, gun=2, baslangic=time(9, 0), bitis=time(17, 0), aktif=False,
        )
        # Pazar marked active in mesai AND in haftalik_izin_gunleri -> izin wins!
        SozlesmeMesaiSaati.objects.create(
            sozlesme=self.contract, gun=7, baslangic=time(9, 0), bitis=time(17, 0), aktif=True,
        )

        self.tpl = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube, name='TPL')
        self.cycle = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube, schedule_template=self.tpl,
            name='Birebir', program_tipi=ProgramTipi.BIREBIR, is_active=True,
        )
        self.wd_mon = WeeklyDay.objects.create(
            weekly_cycle=self.cycle, schedule_template=self.tpl, day_of_week=DayOfWeek.MONDAY, name='Pazartesi', order=1,
        )
        self.wd_tue = WeeklyDay.objects.create(
            weekly_cycle=self.cycle, schedule_template=self.tpl, day_of_week=DayOfWeek.TUESDAY, name='Salı', order=2,
        )
        self.wd_sun = WeeklyDay.objects.create(
            weekly_cycle=self.cycle, schedule_template=self.tpl, day_of_week=DayOfWeek.SUNDAY, name='Pazar', order=7,
        )
        self.slot_ok = TimeSlot.objects.create(
            schedule_template=self.tpl, slot_type=SlotType.LESSON, name='1. Ders',
            start_time=time(10, 0), end_time=time(10, 40), order=1,
        )
        self.slot_late = TimeSlot.objects.create(
            schedule_template=self.tpl, slot_type=SlotType.LESSON, name='Akşam',
            start_time=time(18, 0), end_time=time(18, 40), order=2,
        )
        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='11', sira=1)
        self.sinif = Sinif.objects.create(kurum=self.kurum, sube=self.sube, egitim_yili=self.year, ad='11/A', sinif_seviyesi=seviye, aktif_mi=True)
        self.ders = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Matematik', kod='mat')
        self.term = Term.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.year,
            name='Güz', code='GUZ', start_date=date(2026, 9, 1), end_date=date(2027, 1, 31), is_active=True,
        )
        self.version = ScheduleVersion.objects.create(
            egitim_yili=self.year, term=self.term, schedule_template=self.tpl, weekly_cycle=self.cycle, name='V1', is_active=True,
        )
        self.plan = ClassLessonPlan.objects.create(
            egitim_yili=self.year, term=self.term, sinif=self.sinif, ders=self.ders, ogretmen=self.teacher, weekly_hours=4,
        )

    def test_contract_conflicts_checks_off_day_non_working_day_and_hours(self):
        summary = get_active_contract(
            self.teacher.id, self.kurum.id, sube_id=self.sube.id, egitim_yili_id=self.year.id,
        )
        warnings = contract_conflicts(
            contract=summary,
            calendar_ids=[self.cycle.id],
            cells={
                f'{self.cycle.id}:0:{self.slot_ok.id}': SlotAvailabilityStatus.AVAILABLE,
                f'{self.cycle.id}:0:{self.slot_late.id}': SlotAvailabilityStatus.AVAILABLE,
                f'{self.cycle.id}:1:{self.slot_ok.id}': SlotAvailabilityStatus.AVAILABLE,
                f'{self.cycle.id}:6:{self.slot_ok.id}': SlotAvailabilityStatus.AVAILABLE,
            },
        )
        types = {w['type'] for w in warnings}
        self.assertEqual(types, {'contract_off_day', 'contract_day', 'contract_hours'})

    def test_evaluate_cells_teacher_warnings_detects_hours_and_missing_availability_cell(self):
        # Link cycle to DEFAULT availability, leave slot_ok OPEN, slot_late MISSING (= closed!)
        av = TeacherAvailabilitySet.objects.create(
            personel=self.teacher, kurum=self.kurum, sube=self.sube,
            kind=AvailabilityKind.DEFAULT, title='Varsayılan', is_active=True,
        )
        TeacherAvailabilityCalendar.objects.create(availability_set=av, weekly_cycle=self.cycle)
        TeacherAvailabilityCell.objects.create(
            availability_set=av, weekly_cycle=self.cycle,
            day_of_week=DayOfWeek.MONDAY, timeslot=self.slot_ok,
            status=SlotAvailabilityStatus.AVAILABLE,
        )

        c_ok = ProgramGridCell.objects.create(
            schedule_template=self.tpl, weekly_cycle=self.cycle, schedule_version=self.version,
            weekly_day=self.wd_mon, timeslot=self.slot_ok, sinif=self.sinif, ders=self.ders,
            ogretmen=self.teacher, class_lesson_plan=self.plan, status=CellStatus.FILLED, is_active=True,
        )
        c_late = ProgramGridCell.objects.create(
            schedule_template=self.tpl, weekly_cycle=self.cycle, schedule_version=self.version,
            weekly_day=self.wd_mon, timeslot=self.slot_late, sinif=self.sinif, ders=self.ders,
            ogretmen=self.teacher, class_lesson_plan=self.plan, status=CellStatus.FILLED, is_active=True,
        )
        c_sun = ProgramGridCell.objects.create(
            schedule_template=self.tpl, weekly_cycle=self.cycle, schedule_version=self.version,
            weekly_day=self.wd_sun, timeslot=self.slot_ok, sinif=self.sinif, ders=self.ders,
            ogretmen=self.teacher, class_lesson_plan=self.plan, status=CellStatus.FILLED, is_active=True,
        )

        res = evaluate_cells_teacher_warnings([c_ok, c_late, c_sun])
        self.assertNotIn(c_ok.id, res)
        self.assertEqual({w['type'] for w in res[c_late.id]}, {'contract_hours', 'unavailable'})
        self.assertEqual({w['type'] for w in res[c_sun.id]}, {'contract_off_day', 'unavailable'})

    def test_ozel_ders_check_teacher_off_day_detects_missing_availability_and_hours(self):
        av = TeacherAvailabilitySet.objects.create(
            personel=self.teacher, kurum=self.kurum, sube=self.sube,
            kind=AvailabilityKind.DEFAULT, title='Varsayılan', is_active=True,
        )
        TeacherAvailabilityCalendar.objects.create(availability_set=av, weekly_cycle=self.cycle)
        TeacherAvailabilityCell.objects.create(
            availability_set=av, weekly_cycle=self.cycle,
            day_of_week=DayOfWeek.MONDAY, timeslot=self.slot_ok,
            status=SlotAvailabilityStatus.AVAILABLE,
        )

        # 2026-11-02 is Monday
        mon = date(2026, 11, 2)
        ws_ok = check_teacher_off_day(self.teacher.id, mon, start=time(10, 0), end=time(10, 40), sube_id=self.sube.id)
        self.assertEqual(ws_ok, [])

        ws_late = check_teacher_off_day(self.teacher.id, mon, start=time(18, 0), end=time(18, 40), sube_id=self.sube.id)
        self.assertEqual({w['type'] for w in ws_late}, {'contract_hours', 'unavailable'})

        # 2026-11-08 is Sunday (izin günü)
        sun = date(2026, 11, 8)
        ws_sun = check_teacher_off_day(self.teacher.id, sun, start=time(10, 0), end=time(10, 40), sube_id=self.sube.id)
        self.assertIn('weekly_off', {w['type'] for w in ws_sun})
