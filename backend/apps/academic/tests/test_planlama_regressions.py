"""Regression tests for the Akademik/Planlama MOD 2 audit fixes (PLN-B01..B11)."""
from datetime import date, time

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.academic.domain.class_lesson_plan import ClassLessonPlan
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.teacher_availability import (
    AvailabilityKind,
    TeacherAvailabilityCalendar,
    TeacherAvailabilitySet,
)
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
from apps.academic.services.manual_placement_service import (
    clear_cell,
    get_teacher_slot_preview,
)
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.roller.models import Role
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class PlanlamaAuditRegressionTests(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='PLN Kurum', kod='PLNK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='PLNA')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='PLNB')
        self.year = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.user = User.objects.create_user(username='plnaudit', password='x')
        self.user.is_superuser = True
        self.user.save(update_fields=['is_superuser'])
        self.client.force_login(self.user)

        self.template = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube_a, name='Şablon A')
        self.cycle = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube_a, schedule_template=self.template,
            name='Takvim A', is_active=True,
        )
        self.day = WeeklyDay.objects.create(
            weekly_cycle=self.cycle, day_of_week=DayOfWeek.MONDAY,
            name='Pazartesi', order=1, is_active=True, schedule_template=self.template,
        )
        self.slot = TimeSlot.objects.create(
            schedule_template=self.template, name='1. Ders',
            start_time=time(8, 0), end_time=time(8, 40),
            order=1, slot_type=SlotType.LESSON, is_active=True,
        )
        self.seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube_a, ad='10', kod='10A', aktif_mi=True)
        self.ders = Ders.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Matematik', kod='PMAT', aktif_mi=True)
        self.sinif_a = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year,
            ad='10-A', sinif_seviyesi=self.seviye, aktif_mi=True,
        )
        self.sinif_b = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_b, egitim_yili=self.year,
            ad='10-B', sinif_seviyesi=self.seviye, aktif_mi=True,
        )
        self.term_a = Term.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year,
            name='Güz A', code='PLNGUZ', start_date=date(2025, 9, 1),
            end_date=date(2026, 1, 31), is_active=True,
        )
        self.version = ScheduleVersion.objects.create(
            egitim_yili=self.year, term=self.term_a,
            schedule_template=self.template, weekly_cycle=self.cycle,
            name='V1', is_active=True,
        )
        self.cell = ProgramGridCell.objects.create(
            schedule_template=self.template, weekly_cycle=self.cycle,
            schedule_version=self.version, weekly_day=self.day,
            timeslot=self.slot, sinif=self.sinif_a, status=CellStatus.EMPTY,
            is_active=True,
        )
        role, _ = Role.objects.get_or_create(
            code='ogretmen', defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        self.teacher_a = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Selin', soyad='Kaya', aktif_mi=True,
        )
        self.teacher_b = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_b, ad='Burak', soyad='Yılmaz', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.teacher_a, egitim_yili=self.year, rol=role,
            gorev_sube=self.sube_a, kurum=self.kurum, aktif_mi=True,
        )
        self.plan = ClassLessonPlan.objects.create(
            egitim_yili=self.year, term=self.term_a, sinif=self.sinif_a,
            ders=self.ders, ogretmen=self.teacher_a, weekly_hours=2,
        )
        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
            'HTTP_X_EGITIMYILI_ID': str(self.year.id),
        }

    def test_bulk_update_rejects_filled_locked_and_bad_ids(self):
        # Invalid cell_ids type -> 400
        res = self.client.post(
            '/api/academic/program-grid/cells/bulk-update/',
            data={'cell_ids': 'abc', 'status': CellStatus.LOCKED},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        # Direct FILLED assignment rejected -> 400
        res = self.client.post(
            '/api/academic/program-grid/cells/bulk-update/',
            data={'cell_ids': [self.cell.id], 'status': CellStatus.FILLED},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        # Locked version cell rejected -> 400
        self.version.is_locked = True
        self.version.save(update_fields=['is_locked'])
        res = self.client.post(
            '/api/academic/program-grid/cells/bulk-update/',
            data={'cell_ids': [self.cell.id], 'status': CellStatus.LOCKED},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_cross_branch_gates_on_copy_and_preview(self):
        res = self.client.post(
            '/api/academic/program-grid/copy-placements/',
            data={
                'source_classroom_id': self.sinif_a.id,
                'target_classroom_id': self.sinif_b.id,
                'term_id': self.term_a.id,
                'weekly_cycle_id': self.cycle.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 403)

        res = self.client.get(
            '/api/academic/program-grid/teacher-slot-preview/',
            {
                'term_id': self.term_a.id,
                'weekly_cycle_id': self.cycle.id,
                'classroom_id': self.sinif_a.id,
                'teacher_id': self.teacher_b.id,
            },
            **self.headers,
        )
        self.assertEqual(res.status_code, 403)

    def test_teacher_slot_preview_reports_unavailable_warning(self):
        av_set = TeacherAvailabilitySet.objects.create(
            personel=self.teacher_a, kurum=self.kurum, sube=self.sube_a,
            kind=AvailabilityKind.DEFAULT, title='Varsayılan', is_active=True,
        )
        # Linking calendar with zero cells means all slots in that calendar are closed.
        TeacherAvailabilityCalendar.objects.create(
            availability_set=av_set, weekly_cycle=self.cycle,
        )
        hints = get_teacher_slot_preview(
            term_id=self.term_a.id,
            weekly_cycle_id=self.cycle.id,
            classroom_id=self.sinif_a.id,
            teacher_id=self.teacher_a.id,
        )
        self.assertIn(str(self.cell.id), hints)
        self.assertEqual(hints[str(self.cell.id)]['level'], 'warning')
        self.assertTrue(any('kapalı' in r for r in hints[str(self.cell.id)]['reasons']))

    def test_invalid_ids_and_dates_return_400_not_500(self):
        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'classroom_id': 'bad', 'term_id': self.term_a.id, 'weekly_cycle_id': self.cycle.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        res = self.client.get(
            '/api/academic/class-lesson-plan/',
            {'classroom_id': 'bad'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        res = self.client.get(
            '/api/academic/schedule/versions/',
            {'term_id': 'bad'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        res = self.client.get(
            '/api/academic/scheduler/runs/',
            {'limit': 'bad'},
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        res = self.client.post(
            f'/api/academic/teacher-availability/{self.teacher_a.id}/save/',
            data={'kind': 'TEMPORARY', 'valid_from': '2026-10-10', 'valid_until': '2026-10-01'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

        res = self.client.post(
            f'/api/academic/teacher-availability/{self.teacher_a.id}/save/',
            data={'kind': 'TEMPORARY', 'valid_from': 'not-a-date'},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)

    def test_copy_whitespace_name_uses_default_suffix(self):
        res = self.client.post(
            f'/api/academic/schedule-templates/{self.template.id}/copy/',
            data={'name': '   '},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content)
        self.assertTrue(res.json()['data']['name'].startswith('Şablon A (Kopya)'))

        res = self.client.post(
            f'/api/academic/weekly-cycles/{self.cycle.id}/copy/',
            data={'name': '   '},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 201, res.content)
        self.assertTrue(res.json()['data']['name'].startswith('Takvim A (Kopya)'))

    def test_clear_cell_is_atomic_and_clears(self):
        self.cell.fill(ders=self.ders, ogretmen=self.teacher_a, class_lesson_plan=self.plan)
        cleared = clear_cell(cell_id=self.cell.id)
        self.assertEqual(cleared.status, CellStatus.EMPTY)
        self.assertIsNone(cleared.ders_id)

    def test_list_teachers_batches_active_contracts(self):
        from decimal import Decimal
        from unittest.mock import patch
        from apps.academic.services import teacher_availability_service as tas
        from apps.personel.domain.sozlesme_models import PersonelSozlesme

        role, _ = Role.objects.get_or_create(
            code='ogretmen', defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        for idx in range(4):
            p = Personel.objects.create(
                kurum=self.kurum, sube=self.sube_a, ad=f'Ogretmen{idx}', soyad='Batch', aktif_mi=True,
            )
            PersonelGorevlendirme.objects.create(
                personel=p, egitim_yili=self.year, rol=role,
                gorev_sube=self.sube_a, kurum=self.kurum, aktif_mi=True,
            )
            PersonelSozlesme.objects.create(
                kurum=self.kurum, sube=self.sube_a, personel=p, egitim_yili=self.year,
                durum='AKTIF', baslangic_tarihi=date(2025, 9, 1), bitis_tarihi=date(2026, 8, 31),
                brut_maas=Decimal('1000'), ders_birim_ucret=Decimal('200'),
            )

        with patch.object(tas, 'get_active_contract', side_effect=AssertionError('N+1 çağrısı olmamalı')):
            rows = tas.list_teachers(
                kurum_id=self.kurum.id,
                sube_id=self.sube_a.id,
                egitim_yili_id=self.year.id,
            )
        self.assertEqual(len(rows), 5)
        self.assertEqual(sum(1 for r in rows if r['sozlesme_id']), 4)

    def test_private_lesson_partial_overlap_keeps_real_time_slot(self):
        from datetime import time as dtime
        from apps.ogrenci.domain.models import Ogrenci
        from apps.ozel_ders.domain.models import (
            BirebirHaftalikSlot,
            BirebirOgrenciProgrami,
            ProgramDurumu,
        )

        # Sınıf dersi: 08:00-08:40; Özel ders: 08:20-09:10 (kısmi çakışma)
        self.cell.fill(ders=self.ders, ogretmen=self.teacher_a, class_lesson_plan=self.plan)
        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Deniz', soyad='Test', aktif_mi=True,
        )
        program = BirebirOgrenciProgrami.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year,
            ogrenci=ogrenci, baslangic_tarihi=date(2025, 9, 1), durum=ProgramDurumu.AKTIF,
        )
        bb = BirebirHaftalikSlot.objects.create(
            program=program, gun=1, baslangic=dtime(8, 20), bitis=dtime(9, 10),
            sure_dk=50, ders=self.ders, ogretmen=self.teacher_a, aktif=True,
        )
        res = self.client.get(
            f'/api/academic/schedule/teacher/?teacher_id={self.teacher_a.id}'
            f'&term_id={self.term_a.id}&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        priv = [c for c in body['cells'] if c.get('kind') == 'private']
        self.assertEqual(len(priv), 1)
        self.assertEqual(priv[0]['start'], '08:20')
        self.assertEqual(priv[0]['end'], '09:10')
        # Kısmi çakışmada sınıf slotuna (self.slot.id) sıkıştırılmamalı!
        self.assertEqual(priv[0]['timeslot_id'], -bb.id)
        extra_slot = next(s for s in body['slots'] if s['id'] == -bb.id)
        self.assertEqual(extra_slot['start'], '08:20')
        self.assertEqual(extra_slot['end'], '09:10')
