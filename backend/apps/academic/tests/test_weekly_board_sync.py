"""Atomic sync tests for POST /api/academic/weekly-cycles/sync-board/."""

import json
from datetime import time

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import ProgramTipi, WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
from apps.kurum.domain.models import Kurum
from apps.sube.domain.models import Sube

User = get_user_model()


class WeeklyBoardSyncApiTest(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Board Kurum', kod='BRDK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='BRD-A')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='BRD-B')
        self.user = User.objects.create_user(username='boardadmin', password='pw')
        self.user.is_superuser = True
        self.user.save(update_fields=['is_superuser'])
        self.client.force_login(self.user)
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
        }

        # Shared template used by both cycle_11 and cycle_12 on Tuesday
        self.shared_sal = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube_a, name='Salı Akşam', is_active=True,
        )
        TimeSlot.objects.create(
            schedule_template=self.shared_sal, slot_type=SlotType.LESSON,
            name='1. Ders', start_time=time(17, 0), end_time=time(17, 40), order=1,
        )
        TimeSlot.objects.create(
            schedule_template=self.shared_sal, slot_type=SlotType.SHORT_BREAK,
            name='Teneffüs', start_time=time(17, 40), end_time=time(17, 50), order=2,
        )
        TimeSlot.objects.create(
            schedule_template=self.shared_sal, slot_type=SlotType.LESSON,
            name='2. Ders', start_time=time(17, 50), end_time=time(18, 30), order=3,
        )

        # Exclusive HS_12-style template with interleaved SHORT_BREAK + LUNCH_BREAK
        self.hs12 = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube_a, name='HS_12', is_active=True,
        )
        self.hs12_lesson_1 = TimeSlot.objects.create(
            schedule_template=self.hs12, slot_type=SlotType.LESSON,
            name='1. Ders', start_time=time(9, 0), end_time=time(9, 40), order=1,
        )
        TimeSlot.objects.create(
            schedule_template=self.hs12, slot_type=SlotType.SHORT_BREAK,
            name='Teneffüs', start_time=time(9, 40), end_time=time(9, 50), order=2,
        )
        self.hs12_lesson_2 = TimeSlot.objects.create(
            schedule_template=self.hs12, slot_type=SlotType.LESSON,
            name='2. Ders', start_time=time(9, 50), end_time=time(10, 30), order=3,
        )
        TimeSlot.objects.create(
            schedule_template=self.hs12, slot_type=SlotType.LUNCH_BREAK,
            name='Öğle Arası', start_time=time(10, 30), end_time=time(11, 30), order=4,
        )
        self.hs12_lesson_3 = TimeSlot.objects.create(
            schedule_template=self.hs12, slot_type=SlotType.LESSON,
            name='3. Ders', start_time=time(11, 30), end_time=time(12, 10), order=5,
        )

        self.cycle_12 = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube_a, name='12. SINIF',
            program_tipi=ProgramTipi.GENEL, is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle_12, day_of_week=DayOfWeek.TUESDAY,
            name='Salı', order=2, is_active=True, schedule_template=self.shared_sal,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle_12, day_of_week=DayOfWeek.SATURDAY,
            name='Cumartesi', order=6, is_active=True, schedule_template=self.hs12,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle_12, day_of_week=DayOfWeek.SUNDAY,
            name='Pazar', order=7, is_active=True, schedule_template=self.hs12,
        )

        self.cycle_11 = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube_a, name='11. Sınıf',
            program_tipi=ProgramTipi.GRUP, is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle_11, day_of_week=DayOfWeek.TUESDAY,
            name='Salı', order=2, is_active=True, schedule_template=self.shared_sal,
        )

    def _post(self, payload, headers=None):
        return self.client.post(
            '/api/academic/weekly-cycles/sync-board/',
            data=json.dumps(payload),
            content_type='application/json',
            **(headers if headers is not None else self.headers),
        )

    def _base_days_for_12(self, *, sal_slots=None, weekend_slots=None):
        sal = sal_slots if sal_slots is not None else [
            {'start': '17:00', 'end': '17:40'},
            {'start': '17:50', 'end': '18:30'},
        ]
        wk = weekend_slots if weekend_slots is not None else [
            {'id': self.hs12_lesson_1.id, 'start': '09:00', 'end': '09:40'},
            {'id': self.hs12_lesson_2.id, 'start': '09:50', 'end': '10:30'},
            {'id': self.hs12_lesson_3.id, 'start': '11:30', 'end': '12:10'},
        ]
        days = []
        for dow in range(7):
            if dow == 1:
                days.append({'day_of_week': dow, 'is_active': True, 'slots': sal})
            elif dow in (5, 6):
                days.append({'day_of_week': dow, 'is_active': True, 'slots': wk})
            else:
                days.append({'day_of_week': dow, 'is_active': False, 'slots': []})
        return days

    def test_interleaved_breaks_and_unchanged_shared_template_succeed(self):
        before_tpl_count = ScheduleTemplate.objects.count()
        res = self._post({
            'id': self.cycle_12.id,
            'name': '12. SINIF',
            'program_tipi': 'GENEL',
            'is_default': False,
            'days': self._base_days_for_12(),
        })
        self.assertEqual(res.status_code, 200, res.content)
        # Unchanged shared Tuesday template was NOT cloned
        self.assertEqual(ScheduleTemplate.objects.count(), before_tpl_count)

        # Exclusive HS_12 lesson PKs preserved and breaks rebuilt cleanly
        active_slots = list(
            TimeSlot.objects.filter(schedule_template=self.hs12, is_active=True).order_by('order'),
        )
        self.assertEqual([s.order for s in active_slots], [1, 2, 3, 4, 5])
        self.assertEqual(
            [s.slot_type for s in active_slots],
            [SlotType.LESSON, SlotType.SHORT_BREAK, SlotType.LESSON, SlotType.LUNCH_BREAK, SlotType.LESSON],
        )
        self.assertEqual(
            [active_slots[0].id, active_slots[2].id, active_slots[4].id],
            [self.hs12_lesson_1.id, self.hs12_lesson_2.id, self.hs12_lesson_3.id],
        )

    def test_shift_forward_by_15_minutes_has_no_transient_collision(self):
        shifted = [
            {'id': self.hs12_lesson_1.id, 'start': '09:15', 'end': '09:55'},
            {'id': self.hs12_lesson_2.id, 'start': '10:05', 'end': '10:45'},
            {'id': self.hs12_lesson_3.id, 'start': '11:45', 'end': '12:25'},
        ]
        res = self._post({
            'id': self.cycle_12.id,
            'name': '12. SINIF',
            'program_tipi': 'GENEL',
            'is_default': False,
            'days': self._base_days_for_12(weekend_slots=shifted),
        })
        self.assertEqual(res.status_code, 200, res.content)
        self.hs12_lesson_1.refresh_from_db()
        self.assertEqual(self.hs12_lesson_1.start_time, time(9, 15))
        lunch = TimeSlot.objects.get(
            schedule_template=self.hs12, is_active=True, slot_type=SlotType.LUNCH_BREAK,
        )
        self.assertEqual((lunch.start_time, lunch.end_time), (time(10, 45), time(11, 45)))

    def test_modified_shared_template_clones_without_touching_other_cycle(self):
        before_tpl_count = ScheduleTemplate.objects.count()
        new_sal = [
            {'start': '18:00', 'end': '18:40'},
            {'start': '18:50', 'end': '19:30'},
        ]
        res = self._post({
            'id': self.cycle_12.id,
            'name': '12. SINIF',
            'program_tipi': 'GENEL',
            'is_default': False,
            'days': self._base_days_for_12(sal_slots=new_sal),
        })
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(ScheduleTemplate.objects.count(), before_tpl_count + 1)

        day_11 = self.cycle_11.weekly_days.get(day_of_week=DayOfWeek.TUESDAY)
        day_12 = self.cycle_12.weekly_days.get(day_of_week=DayOfWeek.TUESDAY)
        self.assertEqual(day_11.schedule_template_id, self.shared_sal.id)
        self.assertNotEqual(day_12.schedule_template_id, self.shared_sal.id)
        self.assertEqual(
            TimeSlot.objects.get(schedule_template=self.shared_sal, order=1, is_active=True).start_time,
            time(17, 0),
        )

    def test_validation_error_leaves_no_orphans_and_avoids_template_jargon(self):
        before_tpl_count = ScheduleTemplate.objects.count()
        before_cycle_count = WeeklyCycle.objects.count()
        bad_overlap = [
            {'start': '09:00', 'end': '09:40'},
            {'start': '09:30', 'end': '10:10'},
        ]
        res = self._post({
            'name': 'Yeni Çakışan',
            'program_tipi': 'GRUP',
            'is_default': False,
            'days': [{'day_of_week': 0, 'is_active': True, 'slots': bad_overlap}],
        })
        self.assertEqual(res.status_code, 400)
        data = res.json()
        self.assertEqual(data['field'], 'days')
        self.assertEqual(data['day_of_week'], 0)
        self.assertNotIn('şablon', data['error'].lower())
        self.assertEqual(ScheduleTemplate.objects.count(), before_tpl_count)
        self.assertEqual(WeeklyCycle.objects.count(), before_cycle_count)

    def test_duplicate_name_returns_clear_field_error(self):
        res = self._post({
            'name': '11. Sınıf',
            'program_tipi': 'GRUP',
            'is_default': False,
            'days': [{'day_of_week': 0, 'is_active': True, 'slots': [{'start': '09:00', 'end': '09:40'}]}],
        })
        self.assertEqual(res.status_code, 400)
        data = res.json()
        self.assertEqual(data['field'], 'name')
        self.assertNotIn('şablon', data['error'].lower())

    def test_cross_sube_edit_is_rejected(self):
        other_headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_b.id),
        }
        res = self._post({
            'id': self.cycle_12.id,
            'name': 'Hack',
            'program_tipi': 'GENEL',
            'is_default': False,
            'days': self._base_days_for_12(),
        }, headers=other_headers)
        self.assertIn(res.status_code, (403, 404))

    def test_sync_relinks_grid_cells_and_sessions_when_day_template_changes(self):
        from datetime import date
        from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
        from apps.academic.domain.schedule_version import ScheduleVersion
        from apps.academic.domain.lesson_session import LessonSession
        from apps.academic.services.weekly_board_sync import relink_mismatched_active_days
        from apps.egitim_tanimlari.models import Ders
        from apps.egitim_yili.domain.models import EgitimYili
        from apps.personel.domain.models import Personel
        from apps.sinif.domain.models import Sinif
        from apps.term.domain.models import Term

        year = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        term = Term.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=year,
            name='2026-2027', code='2627',
            start_date=date(2026, 9, 1), end_date=date(2027, 6, 30), is_active=True,
        )
        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Matematik', kod='mat')
        ogretmen = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Deniz', soyad='Kaya', aktif_mi=True,
        )
        sinif = Sinif.objects.create(kurum=self.kurum, sube=self.sube_a, egitim_yili=year, ad='12/A')
        version = ScheduleVersion.objects.create(
            weekly_cycle=self.cycle_12, term=term, egitim_yili=year, name='v1',
            schedule_template=self.hs12, is_active=True,
        )
        day_12_tue = self.cycle_12.weekly_days.get(day_of_week=DayOfWeek.TUESDAY)
        old_ts = TimeSlot.objects.get(schedule_template=self.shared_sal, order=1, is_active=True)
        cell = ProgramGridCell.objects.create(
            schedule_template=self.shared_sal,
            weekly_cycle=self.cycle_12,
            schedule_version=version,
            weekly_day=day_12_tue,
            timeslot=old_ts,
            sinif=sinif,
            ders=ders,
            ogretmen=ogretmen,
            status=CellStatus.FILLED,
            is_active=True,
        )
        session = LessonSession.objects.create(
            term=term,
            egitim_yili=year,
            sinif=sinif,
            ders=ders,
            ogretmen=ogretmen,
            schedule_version=version,
            weekly_day=day_12_tue,
            timeslot=old_ts,
            source_grid_cell=cell,
            session_date=date(2026, 9, 8),
            start_time=time(17, 0),
            end_time=time(17, 40),
        )

        # Simulate stale mismatch where day points to a cloned template with same hours
        cloned_tpl = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube_a, name='Salı Cloned', is_active=True,
        )
        new_ts = TimeSlot.objects.create(
            schedule_template=cloned_tpl, slot_type=SlotType.LESSON,
            name='1. Ders', start_time=time(17, 0), end_time=time(17, 40), order=1,
        )
        day_12_tue.schedule_template = cloned_tpl
        day_12_tue.save(update_fields=['schedule_template'])

        report = relink_mismatched_active_days(weekly_cycle_ids=[self.cycle_12.id], dry_run=False)
        self.assertEqual(len(report), 1)
        self.assertEqual(report[0]['cells_relinked'], 1)
        self.assertEqual(report[0]['sessions_relinked'], 1)

        cell.refresh_from_db()
        session.refresh_from_db()
        self.assertEqual(cell.timeslot_id, new_ts.id)
        self.assertEqual(cell.schedule_template_id, cloned_tpl.id)
        self.assertEqual(cell.status, CellStatus.FILLED)
        self.assertEqual(session.timeslot_id, new_ts.id)

    def test_sync_board_remaps_shifted_shared_day_deactivates_removed_and_ensures_new_slots(self):
        from datetime import date
        from apps.academic.domain.class_lesson_plan import ClassLessonPlan
        from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
        from apps.academic.domain.schedule_version import ScheduleVersion
        from apps.academic.services.manual_placement_service import fill_cell
        from apps.egitim_tanimlari.models import Ders
        from apps.egitim_yili.domain.models import EgitimYili
        from apps.personel.domain.models import Personel
        from apps.sinif.domain.models import Sinif
        from apps.term.domain.models import Term

        year = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        term = Term.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=year,
            name='2026-2027', code='2627',
            start_date=date(2026, 9, 1), end_date=date(2027, 6, 30), is_active=True,
        )
        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Matematik', kod='MAT')
        ogretmen = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Deniz', soyad='Kaya', aktif_mi=True,
        )
        sinif_12 = Sinif.objects.create(kurum=self.kurum, sube=self.sube_a, egitim_yili=year, ad='12/A')
        sinif_11 = Sinif.objects.create(kurum=self.kurum, sube=self.sube_a, egitim_yili=year, ad='11/A')
        plan_12 = ClassLessonPlan.objects.create(
            egitim_yili=year, term=term, sinif=sinif_12, ders=ders, ogretmen=ogretmen, weekly_hours=5,
        )
        plan_11 = ClassLessonPlan.objects.create(
            egitim_yili=year, term=term, sinif=sinif_11, ders=ders, ogretmen=ogretmen, weekly_hours=5,
        )

        ver_12 = ScheduleVersion.objects.create(
            weekly_cycle=self.cycle_12, term=term, egitim_yili=year, name='v12',
            schedule_template=self.hs12, is_active=True,
        )
        ver_11 = ScheduleVersion.objects.create(
            weekly_cycle=self.cycle_11, term=term, egitim_yili=year, name='v11',
            schedule_template=self.shared_sal, is_active=True,
        )

        sal_1 = TimeSlot.objects.get(schedule_template=self.shared_sal, order=1, is_active=True)
        sal_2 = TimeSlot.objects.get(schedule_template=self.shared_sal, order=3, is_active=True)
        day_12_tue = self.cycle_12.weekly_days.get(day_of_week=DayOfWeek.TUESDAY)
        day_12_sat = self.cycle_12.weekly_days.get(day_of_week=DayOfWeek.SATURDAY)
        day_11_tue = self.cycle_11.weekly_days.get(day_of_week=DayOfWeek.TUESDAY)

        c_tue_1 = ProgramGridCell.objects.create(
            schedule_template=self.shared_sal, weekly_cycle=self.cycle_12,
            schedule_version=ver_12, weekly_day=day_12_tue, timeslot=sal_1,
            sinif=sinif_12, status=CellStatus.FILLED, ders=ders, ogretmen=ogretmen,
            class_lesson_plan=plan_12, is_active=True,
        )
        c_tue_2 = ProgramGridCell.objects.create(
            schedule_template=self.shared_sal, weekly_cycle=self.cycle_12,
            schedule_version=ver_12, weekly_day=day_12_tue, timeslot=sal_2,
            sinif=sinif_12, status=CellStatus.FILLED, ders=ders, ogretmen=ogretmen,
            class_lesson_plan=plan_12, is_active=True,
        )
        c_sat_1 = ProgramGridCell.objects.create(
            schedule_template=self.hs12, weekly_cycle=self.cycle_12,
            schedule_version=ver_12, weekly_day=day_12_sat, timeslot=self.hs12_lesson_1,
            sinif=sinif_12, status=CellStatus.FILLED, ders=ders, ogretmen=ogretmen,
            class_lesson_plan=plan_12, is_active=True,
        )
        c_11_tue_2 = ProgramGridCell.objects.create(
            schedule_template=self.shared_sal, weekly_cycle=self.cycle_11,
            schedule_version=ver_11, weekly_day=day_11_tue, timeslot=sal_2,
            sinif=sinif_11, status=CellStatus.EMPTY, is_active=True,
        )

        # Edit cycle_12: shift sal_1 (keeping id) to 19:00-19:40, remove sal_2, add new 19:50-20:30 slot, close Saturday
        days_payload = []
        for dow in range(7):
            if dow == DayOfWeek.TUESDAY:
                days_payload.append({
                    'day_of_week': dow,
                    'is_active': True,
                    'slots': [
                        {'id': sal_1.id, 'start': '19:00', 'end': '19:40'},
                        {'start': '19:50', 'end': '20:30'},
                    ],
                })
            elif dow == DayOfWeek.SUNDAY:
                days_payload.append({
                    'day_of_week': dow,
                    'is_active': True,
                    'slots': [
                        {'id': self.hs12_lesson_1.id, 'start': '09:00', 'end': '09:40'},
                        {'id': self.hs12_lesson_2.id, 'start': '09:50', 'end': '10:30'},
                        {'id': self.hs12_lesson_3.id, 'start': '11:30', 'end': '12:10'},
                    ],
                })
            else:
                days_payload.append({'day_of_week': dow, 'is_active': False, 'slots': []})

        res = self._post({
            'id': self.cycle_12.id,
            'name': '12. SINIF',
            'program_tipi': 'GENEL',
            'is_default': False,
            'days': days_payload,
        })
        self.assertEqual(res.status_code, 200, res.content)

        # 1) Shifted sal_1 stayed FILLED and relinked to new Tuesday template's 19:00-19:40 slot
        day_12_tue.refresh_from_db()
        c_tue_1.refresh_from_db()
        self.assertTrue(c_tue_1.is_active)
        self.assertEqual(c_tue_1.status, CellStatus.FILLED)
        self.assertEqual(c_tue_1.schedule_template_id, day_12_tue.schedule_template_id)
        self.assertEqual(c_tue_1.timeslot.start_time, time(19, 0))

        # 2) Removed sal_2 and closed Saturday cells were deactivated & cleared (no ghost conflict)
        c_tue_2.refresh_from_db()
        c_sat_1.refresh_from_db()
        self.assertFalse(c_tue_2.is_active)
        self.assertEqual(c_tue_2.status, CellStatus.EMPTY)
        self.assertFalse(c_sat_1.is_active)
        self.assertEqual(c_sat_1.status, CellStatus.EMPTY)

        # Another classroom can now place the same teacher at 17:50-18:30 without ghost conflict!
        filled_11 = fill_cell(cell_id=c_11_tue_2.id, class_lesson_plan_id=plan_11.id)
        self.assertEqual(filled_11.status, CellStatus.FILLED)

        # 3) Bound classroom 12/A automatically received an EMPTY cell for newly added 19:50-20:30 slot
        new_slot = TimeSlot.objects.get(
            schedule_template_id=day_12_tue.schedule_template_id,
            slot_type=SlotType.LESSON,
            start_time=time(19, 50),
            is_active=True,
        )
        self.assertTrue(
            ProgramGridCell.objects.filter(
                schedule_version=ver_12,
                sinif=sinif_12,
                weekly_day=day_12_tue,
                timeslot=new_slot,
                status=CellStatus.EMPTY,
                is_active=True,
            ).exists()
        )
