"""Ders programı — versiyonlu grid iskeleti ve elle yerleştirme."""
from datetime import date, time

from django.contrib.auth import get_user_model
from django.test import Client, TestCase

from apps.academic.domain.class_lesson_plan import ClassLessonPlan
from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
from apps.academic.domain.schedule_template import ScheduleTemplate
from apps.academic.domain.schedule_version import ScheduleVersion
from apps.academic.domain.timeslot import SlotType, TimeSlot
from apps.academic.domain.weekly_cycle import WeeklyCycle
from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.personel.domain.models import Personel, PersonelGorevlendirme
from apps.roller.models import Role
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class DersProgramiGridApiTest(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='DP Kurum', kod='DPK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='DPK-A')
        self.year = EgitimYili.objects.create(baslangic_yil=2025, bitis_yil=2026, aktif_mi=True)
        self.user = User.objects.create_user(username='dpuser', password='test')
        self.user.is_superuser = True
        self.user.save(update_fields=['is_superuser'])
        self.client.force_login(self.user)

        self.template = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Şablon',
        )
        self.cycle = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=self.template,
            name='Takvim',
            is_active=True,
        )
        self.day = WeeklyDay.objects.create(
            weekly_cycle=self.cycle,
            day_of_week=DayOfWeek.MONDAY,
            name='Pazartesi',
            order=1,
            is_active=True,
        )
        self.slot = TimeSlot.objects.create(
            schedule_template=self.template,
            name='1. Ders',
            start_time=time(8, 0),
            end_time=time(8, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )

        self.seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube, ad='9', kod='9', aktif_mi=True,
        )
        self.ders = Ders.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Matematik', kod='MAT', aktif_mi=True,
        )
        self.sinif = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ad='9-A',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        self.term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            name='Güz',
            code='GUZ',
            start_date=date(2025, 9, 1),
            end_date=date(2026, 1, 31),
            is_active=True,
        )
        self.version = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=self.template,
            weekly_cycle=self.cycle,
            name='Taslak',
            is_active=True,
        )
        self.plan = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            ders=self.ders,
            weekly_hours=2,
        )

        role, _ = Role.objects.get_or_create(
            code='ogretmen',
            defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        self.teacher = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ali', soyad='Veli', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=self.teacher,
            egitim_yili=self.year,
            rol=role,
            gorev_sube=self.sube,
            kurum=self.kurum,
            aktif_mi=True,
        )
        self.plan.ogretmen = self.teacher
        self.plan.save(update_fields=['ogretmen'])

        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube.id),
            'HTTP_X_EGITIMYILI_ID': str(self.year.id),
        }

    def test_template_usage_reports_calendar_not_version_name(self):
        """Şablon kullanımı, versiyon adı değil dönem + çalışma takvimi döner."""
        res = self.client.get(
            f'/api/academic/schedule-templates/{self.template.id}/usage/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        rows = res.json()['data']
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row['term_name'], self.term.name)
        self.assertEqual(row['calendar_name'], self.cycle.name)
        self.assertFalse(row['is_locked'])
        self.assertNotIn('name', row)
        self.assertNotIn('is_active_version', row)

    def test_weekly_cycle_usage_reports_template_not_version_name(self):
        """Takvim kullanımı, versiyon adı değil dönem + ders saati şablonu döner."""
        res = self.client.get(
            f'/api/academic/weekly-cycles/{self.cycle.id}/usage/',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        rows = res.json()['data']
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row['term_name'], self.term.name)
        self.assertEqual(row['template_name'], self.template.name)
        self.assertNotIn('name', row)
        self.assertNotIn('is_active_version', row)

    def test_classroom_keeps_a_single_calendar(self):
        first = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(first.status_code, (200, 201), first.content)

        cycle2 = self._second_calendar('İkinci Takvim')
        version2 = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=self.template,
            weekly_cycle=cycle2,
            name='İkinci',
            is_active=True,
        )
        second = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version2.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(second.status_code, (200, 201), second.content)
        self.assertFalse(
            ProgramGridCell.objects.filter(
                schedule_version=self.version, sinif=self.sinif, is_active=True,
            ).exists()
        )

        cell = ProgramGridCell.objects.get(
            schedule_version=version2, sinif=self.sinif, is_active=True,
        )
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)

        ProgramGridCell.objects.create(
            schedule_template=self.template,
            weekly_cycle=self.cycle,
            schedule_version=self.version,
            weekly_day=self.day,
            timeslot=self.slot,
            sinif=self.sinif,
            status=CellStatus.EMPTY,
        )
        from apps.academic.services.grid_engine import dedupe_classroom_calendars

        result = dedupe_classroom_calendars(term_id=self.term.id)
        self.assertGreaterEqual(result['released_cells'], 1)
        self.assertFalse(
            ProgramGridCell.objects.filter(
                schedule_version=self.version, sinif=self.sinif, is_active=True,
            ).exists()
        )
        self.assertTrue(
            ProgramGridCell.objects.filter(
                schedule_version=version2,
                sinif=self.sinif,
                is_active=True,
                status=CellStatus.FILLED,
            ).exists()
        )

    def test_ensure_version_creates_cells(self):
        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(res.status_code, (200, 201), res.content)
        body = res.json()
        self.assertEqual(body['created_count'], 1)
        self.assertTrue(
            ProgramGridCell.objects.filter(
                schedule_version=self.version,
                sinif=self.sinif,
                status=CellStatus.EMPTY,
            ).exists()
        )

    def test_swap_filled_cells(self):
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)

        # İkinci slot + plan
        from apps.academic.domain.timeslot import SlotType, TimeSlot
        slot2 = TimeSlot.objects.create(
            schedule_template=self.template,
            name='2. Ders',
            start_time=time(8, 50),
            end_time=time(9, 30),
            order=2,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        ensure2 = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure2.status_code, (200, 201), ensure2.content)

        ders2 = Ders.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Fizik', kod='FIZ', aktif_mi=True,
        )
        teacher2 = Personel.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Demir', aktif_mi=True,
        )
        plan2 = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            ders=ders2,
            weekly_hours=2,
            ogretmen=teacher2,
        )

        cell1 = ProgramGridCell.objects.get(
            schedule_version=self.version, sinif=self.sinif, timeslot=self.slot,
        )
        cell2 = ProgramGridCell.objects.get(
            schedule_version=self.version, sinif=self.sinif, timeslot=slot2,
        )
        self.assertEqual(
            self.client.post(
                f'/api/academic/program-grid/cells/{cell1.id}/fill/',
                data={'class_lesson_plan_id': self.plan.id},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                f'/api/academic/program-grid/cells/{cell2.id}/fill/',
                data={'class_lesson_plan_id': plan2.id},
                content_type='application/json',
                **self.headers,
            ).status_code,
            200,
        )

        swap = self.client.post(
            '/api/academic/program-grid/cells/swap/',
            data={'source_cell_id': cell1.id, 'target_cell_id': cell2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(swap.status_code, 200, swap.content)
        cell1.refresh_from_db()
        cell2.refresh_from_db()
        self.assertEqual(cell1.class_lesson_plan_id, plan2.id)
        self.assertEqual(cell2.class_lesson_plan_id, self.plan.id)
        self.assertEqual(cell1.ders_id, ders2.id)
        self.assertEqual(cell2.ders_id, self.ders.id)

    def test_fill_and_clear_cell(self):
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        cell = ProgramGridCell.objects.get(schedule_version=self.version, sinif=self.sinif)

        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)
        cell.refresh_from_db()
        self.assertEqual(cell.status, CellStatus.FILLED)
        self.assertEqual(cell.ders_id, self.ders.id)
        self.assertEqual(cell.ogretmen_id, self.teacher.id)

        class_view = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(class_view.status_code, 200)
        cells = class_view.json().get('cells', [])
        self.assertEqual(len(cells), 1)
        self.assertEqual(cells[0]['status'], 'FILLED')

        clear = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/clear/',
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(clear.status_code, 200, clear.content)
        cell.refresh_from_db()
        self.assertEqual(cell.status, CellStatus.EMPTY)
        self.assertIsNone(cell.ders_id)

    def test_clear_placements_for_classroom(self):
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        cell = ProgramGridCell.objects.get(schedule_version=self.version, sinif=self.sinif)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)

        cleared = self.client.post(
            '/api/academic/program-grid/clear-placements/',
            data={
                'term_id': self.term.id,
                'weekly_cycle_id': self.version.weekly_cycle_id,
                'classroom_id': self.sinif.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(cleared.status_code, 200, cleared.content)
        self.assertEqual(cleared.json()['cleared'], 1)
        cell.refresh_from_db()
        self.assertEqual(cell.status, CellStatus.EMPTY)
        self.assertIsNone(cell.class_lesson_plan_id)
        self.assertTrue(cell.is_active)

    def test_fill_rejects_over_weekly_hours(self):
        self.plan.weekly_hours = 1
        self.plan.save(update_fields=['weekly_hours'])
        # İkinci slot — limit 1 saat
        from datetime import time as dtime
        slot2 = TimeSlot.objects.create(
            schedule_template=self.template,
            name='2. Ders',
            start_time=dtime(8, 50),
            end_time=dtime(9, 30),
            order=2,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        cells = list(
            ProgramGridCell.objects.filter(
                schedule_version=self.version, sinif=self.sinif,
            ).order_by('timeslot__order')
        )
        self.assertGreaterEqual(len(cells), 2)
        first = self.client.post(
            f'/api/academic/program-grid/cells/{cells[0].id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content)
        second = self.client.post(
            f'/api/academic/program-grid/cells/{cells[1].id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(second.status_code, 400)
        self.assertIn('haftalık', second.json().get('error', '').lower())

    def test_fill_rejects_locked_version(self):
        self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        cell = ProgramGridCell.objects.get(schedule_version=self.version, sinif=self.sinif)
        self.version.is_locked = True
        self.version.save(update_fields=['is_locked'])

        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 400)

    def test_ensure_version_uses_day_level_template(self):
        """Yeni takvimler cycle.schedule_template=null; şablon gün satırında."""
        yaz = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=None,
            name='Yaz Kursu',
            is_active=True,
        )
        yaz_day = WeeklyDay.objects.create(
            weekly_cycle=yaz,
            day_of_week=DayOfWeek.MONDAY,
            name='Pazartesi',
            order=1,
            is_active=True,
            schedule_template=self.template,
        )
        self.assertIsNone(yaz.schedule_template_id)
        self.assertEqual(yaz.primary_schedule_template(), self.template)

        version = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=self.template,
            weekly_cycle=yaz,
            name='Yaz Taslak',
            is_active=False,
        )
        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(res.status_code, (200, 201), res.content)
        self.assertEqual(res.json()['created_count'], 1)
        cell = ProgramGridCell.objects.get(schedule_version=version, sinif=self.sinif)
        self.assertEqual(cell.weekly_day_id, yaz_day.id)
        self.assertEqual(cell.timeslot_id, self.slot.id)
        self.assertEqual(cell.schedule_template_id, self.template.id)

    def test_ensure_version_falls_back_to_version_template(self):
        """Gün şablonu boş olsa bile version.schedule_template ile grid üretilir."""
        cal = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=None,
            name='Eksik Gün Şablonu',
            is_active=True,
        )
        day = WeeklyDay.objects.create(
            weekly_cycle=cal,
            day_of_week=DayOfWeek.TUESDAY,
            name='Salı',
            order=1,
            is_active=True,
            schedule_template=None,
        )
        version = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=self.template,
            weekly_cycle=cal,
            name='Fallback Taslak',
            is_active=False,
        )
        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(res.status_code, (200, 201), res.content)
        self.assertEqual(res.json()['created_count'], 1)
        cell = ProgramGridCell.objects.get(schedule_version=version, sinif=self.sinif)
        self.assertEqual(cell.weekly_day_id, day.id)
        self.assertEqual(cell.timeslot_id, self.slot.id)

    def test_ensure_version_errors_when_template_has_no_slots(self):
        empty_tpl = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Boş Şablon',
        )
        cal = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=None,
            name='Boş Slot Takvim',
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=cal,
            day_of_week=DayOfWeek.WEDNESDAY,
            name='Çarşamba',
            order=1,
            is_active=True,
            schedule_template=empty_tpl,
        )
        version = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=empty_tpl,
            weekly_cycle=cal,
            name='Boş Slot Taslak',
            is_active=False,
        )
        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn('ders saati', res.json().get('error', '').lower())

    def test_schedule_export_json_and_xlsx(self):
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        cell = ProgramGridCell.objects.get(schedule_version=self.version, sinif=self.sinif)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)

        js = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}&export_format=json',
            **self.headers,
        )
        self.assertEqual(js.status_code, 200, js.content)
        body = js.json()
        self.assertEqual(len(body['groups']), 1)
        self.assertEqual(body['groups'][0]['classroom_id'], self.sinif.id)
        self.assertGreaterEqual(body['groups'][0]['filled_count'], 1)
        self.assertEqual(body.get('report_title'), 'SINIF PROGRAMI')
        self.assertTrue(body['groups'][0].get('day_cards'))
        self.assertGreaterEqual(sum(len(col) for col in body['groups'][0]['day_cards']), 1)

        from apps.academic.application.schedule_notify_service import build_schedule_pdf_html
        html_doc = build_schedule_pdf_html(body)
        self.assertIn('class="class-page"', html_doc)
        self.assertIn('class="week-board"', html_doc)
        self.assertIn('class="badge"', html_doc)
        self.assertIn('1. Ders', html_doc)
        self.assertIn('Matematik', html_doc)
        self.assertNotIn('<table>', html_doc)

        xlsx = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}'
            f'&export_format=xlsx&layout=per_class_sheet',
            **self.headers,
        )
        self.assertEqual(xlsx.status_code, 200, xlsx.content)
        self.assertIn(
            'spreadsheetml',
            xlsx.get('Content-Type', ''),
        )
        self.assertIn(
            'Sinif_Programi_9-A_',
            xlsx.get('Content-Disposition', ''),
        )
        from io import BytesIO
        from openpyxl import load_workbook
        class_wb = load_workbook(BytesIO(xlsx.content), data_only=True)
        class_values = [
            str(cell.value)
            for sheet in class_wb.worksheets
            for row in sheet.iter_rows()
            for cell in row
            if cell.value is not None
        ]
        self.assertTrue(any('Matematik' in value for value in class_values))
        self.assertTrue(any('Ali' in value for value in class_values))

        csv_res = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}'
            f'&export_format=csv',
            **self.headers,
        )
        self.assertEqual(csv_res.status_code, 200, csv_res.content)
        csv_text = csv_res.content.decode('utf-8-sig')
        self.assertIn('Sıra', csv_text)
        self.assertIn('Başlangıç', csv_text)
        self.assertIn('Öğretmen', csv_text)
        self.assertIn('Matematik', csv_text)
        self.assertNotIn('Takvim', csv_text)

        full = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}'
            f'&export_format=json&teacher_display=full',
            **self.headers,
        )
        self.assertEqual(full.status_code, 200, full.content)
        full_cell = next(
            c for g in full.json()['groups'] for r in g['rows'] for c in r['cells'] if c
        )
        self.assertIn('Ali', full_cell['teacher'])
        self.assertEqual(full.json()['teacher_display'], 'full')

        initials = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}'
            f'&export_format=json&teacher_display=initials',
            **self.headers,
        )
        self.assertEqual(initials.status_code, 200, initials.content)
        init_cell = next(
            c for g in initials.json()['groups'] for r in g['rows'] for c in r['cells'] if c
        )
        self.assertEqual(init_cell['teacher'], 'A. V.')

        hidden = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&version_id={self.version.id}&classroom_ids={self.sinif.id}'
            f'&export_format=json&teacher_display=hidden',
            **self.headers,
        )
        self.assertEqual(hidden.status_code, 200, hidden.content)
        hid_cell = next(
            c for g in hidden.json()['groups'] for r in g['rows'] for c in r['cells'] if c
        )
        self.assertEqual(hid_cell['teacher'], '')
        self.assertEqual(hid_cell['label'], 'Matematik')

    def _fill_single_cell(self):
        self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        cell = ProgramGridCell.objects.get(schedule_version=self.version, sinif=self.sinif)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': self.plan.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)
        return cell

    def test_room_schedule_uses_sinif_oda(self):
        from apps.oda.domain.models import Oda

        oda = Oda.objects.create(
            kurum=self.kurum, sube=self.sube, ad='A-101', kapasite=30,
        )
        self.sinif.oda = oda
        self.sinif.save(update_fields=['oda'])
        self._fill_single_cell()

        catalog = self.client.get(
            f'/api/academic/schedule/room/?term_id={self.term.id}'
            f'&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(catalog.status_code, 200, catalog.content)
        rooms = catalog.json().get('rooms') or []
        match = next((r for r in rooms if r['id'] == oda.id), None)
        self.assertIsNotNone(match)
        self.assertEqual(match['filled_count'], 1)
        self.assertEqual(match['classrooms'][0]['id'], self.sinif.id)

        grid = self.client.get(
            f'/api/academic/schedule/room/?term_id={self.term.id}'
            f'&version_id={self.version.id}&room_id={oda.id}',
            **self.headers,
        )
        self.assertEqual(grid.status_code, 200, grid.content)
        filled = [c for c in grid.json().get('cells', []) if c.get('status') == 'FILLED']
        self.assertEqual(len(filled), 1)
        self.assertEqual(filled[0]['room']['id'], oda.id)
        self.assertEqual(filled[0]['classroom']['id'], self.sinif.id)

    def test_branch_schedule_lists_and_filters_ders(self):
        self._fill_single_cell()

        catalog = self.client.get(
            f'/api/academic/schedule/branch/?term_id={self.term.id}'
            f'&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(catalog.status_code, 200, catalog.content)
        dersler = catalog.json().get('dersler') or []
        match = next((d for d in dersler if d['id'] == self.ders.id), None)
        self.assertIsNotNone(match)
        self.assertEqual(match['filled_count'], 1)
        self.assertEqual(match['classroom_count'], 1)

        grid = self.client.get(
            f'/api/academic/schedule/branch/?term_id={self.term.id}'
            f'&version_id={self.version.id}&ders_id={self.ders.id}',
            **self.headers,
        )
        self.assertEqual(grid.status_code, 200, grid.content)
        filled = [c for c in grid.json().get('cells', []) if c.get('status') == 'FILLED']
        self.assertEqual(len(filled), 1)
        self.assertEqual(filled[0]['lesson']['id'], self.ders.id)
        self.assertEqual(filled[0]['classroom']['id'], self.sinif.id)

    def test_teacher_schedule_includes_ozel_ders_slots(self):
        from datetime import time as dtime

        from apps.ogrenci.domain.models import Ogrenci
        from apps.ozel_ders.domain.models import (
            BirebirHaftalikSlot,
            BirebirOgrenciProgrami,
            ProgramDurumu,
        )

        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Eylül', soyad='Ravza', aktif_mi=True,
        )
        program = BirebirOgrenciProgrami.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=ogrenci,
            baslangic_tarihi=date(2025, 9, 1),
            durum=ProgramDurumu.AKTIF,
        )
        BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(8, 0),
            bitis=dtime(8, 40),
            sure_dk=40,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
        )
        evening = BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(18, 0),
            bitis=dtime(18, 50),
            sure_dk=50,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
        )

        res = self.client.get(
            f'/api/academic/schedule/teacher/?teacher_id={self.teacher.id}'
            f'&term_id={self.term.id}&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        private = [c for c in body.get('cells', []) if c.get('kind') == 'private']
        self.assertEqual(len(private), 2)
        self.assertEqual(body.get('private_count'), 2)
        names = {c['student']['name'] for c in private}
        self.assertIn('Eylül Ravza', names)
        slot_ids = {c['timeslot_id'] for c in private}
        self.assertIn(self.slot.id, slot_ids)
        self.assertIn(-evening.id, slot_ids)
        extra = next(s for s in body['slots'] if s['id'] == -evening.id)
        self.assertEqual(extra['start'], '18:00')
        self.assertEqual(extra['name'], 'Özel Ders')

    def test_teacher_schedule_excludes_expired_future_and_duplicate_ozel_ders_slots(self):
        from datetime import time as dtime, timedelta
        from django.utils import timezone

        from apps.academic.application.schedule_notify_service import _teacher_filled_count
        from apps.academic.services.schedule_export_service import build_teacher_schedule_payload
        from apps.ogrenci.domain.models import Ogrenci
        from apps.ozel_ders.domain.models import (
            BirebirHaftalikSlot,
            BirebirOgrenciProgrami,
            ProgramDurumu,
        )

        today = timezone.localdate()
        ogrenci = Ogrenci.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Hiranur', soyad='Tozoğlu', aktif_mi=True,
        )
        program = BirebirOgrenciProgrami.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ogrenci=ogrenci,
            baslangic_tarihi=today - timedelta(days=90),
            durum=ProgramDurumu.AKTIF,
        )
        # 1) Erken bitirilmiş (bitis_tarihi geçmişte ama aktif=True) slot -> gizlenmeli
        BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(18, 0),
            bitis=dtime(18, 50),
            sure_dk=50,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
            bitis_tarihi=today - timedelta(days=10),
        )
        # 2) İleri tarihli henüz başlamamış slot -> gizlenmeli
        BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(18, 0),
            bitis=dtime(18, 50),
            sure_dk=50,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
            baslangic_tarihi=today + timedelta(days=10),
        )
        # 3) Şu an aktif olan 2 özdeş kopya slot -> tek slot olarak gösterilmeli
        BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(18, 0),
            bitis=dtime(18, 50),
            sure_dk=50,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
            baslangic_tarihi=today - timedelta(days=5),
        )
        latest = BirebirHaftalikSlot.objects.create(
            program=program,
            gun=1,
            baslangic=dtime(18, 0),
            bitis=dtime(18, 50),
            sure_dk=50,
            ders=self.ders,
            ogretmen=self.teacher,
            aktif=True,
            baslangic_tarihi=today - timedelta(days=2),
        )

        res = self.client.get(
            f'/api/academic/schedule/teacher/?teacher_id={self.teacher.id}'
            f'&term_id={self.term.id}&version_id={self.version.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        private = [c for c in body.get('cells', []) if c.get('kind') == 'private']
        self.assertEqual(len(private), 1)
        self.assertEqual(body.get('private_count'), 1)
        self.assertEqual(private[0]['id'], -latest.id)

        export_payload = build_teacher_schedule_payload(
            term_id=self.term.id,
            teacher_id=self.teacher.id,
            sube_id=self.sube.id,
        )
        self.assertEqual(export_payload['groups'][0]['filled_count'], 1)
        self.assertEqual(_teacher_filled_count(self.term.id, self.teacher.id), 1)

    def test_teacher_schedule_merges_all_versions_without_version_id(self):
        self._fill_single_cell()

        template2 = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Akşam Şablon',
        )
        cycle2 = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=template2,
            name='Akşam Takvimi',
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=cycle2,
            day_of_week=DayOfWeek.MONDAY,
            name='Pazartesi',
            order=1,
            is_active=True,
            schedule_template=template2,
        )
        TimeSlot.objects.create(
            schedule_template=template2,
            name='1. Ders',
            start_time=time(14, 0),
            end_time=time(14, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        version2 = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=template2,
            weekly_cycle=cycle2,
            name='Akşam',
            is_active=True,
        )
        sinif2 = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ad='9-C',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        plan2 = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=sinif2,
            ders=self.ders,
            weekly_hours=2,
            ogretmen=self.teacher,
        )
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version2.id, 'classroom_id': sinif2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        cell2 = ProgramGridCell.objects.get(schedule_version=version2, sinif=sinif2)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell2.id}/fill/',
            data={'class_lesson_plan_id': plan2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)

        res = self.client.get(
            f'/api/academic/schedule/teacher/?teacher_id={self.teacher.id}'
            f'&term_id={self.term.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        filled = [c for c in body.get('cells', []) if c.get('status') == 'FILLED' and c.get('kind') != 'private']
        self.assertEqual(len(filled), 2)
        starts = [s['start'] for s in body.get('slots', []) if s.get('start')]
        self.assertIn('08:00', starts)
        self.assertIn('14:00', starts)
        self.assertEqual(starts, sorted(starts))
        self.assertEqual(len(body.get('days') or []), 1)
        self.assertEqual(body['days'][0]['id'], DayOfWeek.MONDAY)
        calendars = {c.get('calendar_name') for c in filled}
        self.assertIn('Takvim', calendars)
        self.assertIn('Akşam Takvimi', calendars)
        self.assertEqual(len(body.get('versions') or []), 2)

    def test_class_schedule_uses_single_calendar(self):
        self._fill_single_cell()
        template2 = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Akşam Şablon 2',
        )
        cycle2 = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=template2,
            name='Akşam Takvimi',
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=cycle2,
            day_of_week=DayOfWeek.MONDAY,
            name='Pazartesi',
            order=1,
            is_active=True,
            schedule_template=template2,
        )
        TimeSlot.objects.create(
            schedule_template=template2,
            name='1. Ders',
            start_time=time(14, 0),
            end_time=time(14, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        version2 = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=template2,
            weekly_cycle=cycle2,
            name='Akşam',
            is_active=True,
        )
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version2.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(ensure.status_code, 400, ensure.content)
        self.assertIn('yalnızca bir takvime', ensure.json().get('error') or '')
        self.assertFalse(
            ProgramGridCell.objects.filter(
                schedule_version=version2, sinif=self.sinif, is_active=True,
            ).exists()
        )

        res = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        filled = [c for c in body.get('cells', []) if c.get('status') == 'FILLED']
        self.assertEqual(len(filled), 1)
        self.assertEqual(len(body.get('versions') or []), 1)
        self.assertEqual(body['versions'][0]['id'], self.version.id)

        from apps.academic.application.schedule_notify_service import preview_classes

        preview = preview_classes(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            term_id=self.term.id,
            version_id=version2.id,
            sinif_ids=[self.sinif.id],
        )
        row = preview['classes'][0]
        self.assertFalse(row['empty_grid'])
        self.assertEqual(row['filled_count'], 1)
        self.assertEqual(row['version_id'], self.version.id)

        sinif2 = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            ad='9-B',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        plan2 = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=sinif2,
            ders=self.ders,
            weekly_hours=2,
            ogretmen=self.teacher,
        )
        ensure2 = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': version2.id, 'classroom_id': sinif2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure2.status_code, (200, 201), ensure2.content)
        cell2 = ProgramGridCell.objects.get(schedule_version=version2, sinif=sinif2)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell2.id}/fill/',
            data={'class_lesson_plan_id': plan2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)

        class_export = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&classroom_ids={self.sinif.id}&export_format=json',
            **self.headers,
        )
        self.assertEqual(class_export.status_code, 200, class_export.content)
        class_payload = class_export.json()
        class_cards = class_payload['groups'][0].get('day_cards') or []
        self.assertEqual(sum(len(col) for col in class_cards), 1)
        from apps.academic.application.schedule_notify_service import build_schedule_pdf_html
        class_html = build_schedule_pdf_html(class_payload)
        self.assertIn('class="week-board"', class_html)
        self.assertIn('class="badge"', class_html)
        self.assertIn('1. Ders', class_html)
        self.assertNotIn('class="ord"', class_html)
        self.assertNotIn('<table>', class_html)

        export = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&teacher_id={self.teacher.id}&export_format=json',
            **self.headers,
        )
        self.assertEqual(export.status_code, 200, export.content)
        payload = export.json()
        self.assertEqual(payload.get('subject_kind'), 'teacher')
        self.assertEqual(payload.get('layout_kind'), 'day_cards')
        self.assertEqual(payload.get('report_title'), 'ÖĞRETMEN PROGRAMI')
        self.assertEqual(payload['groups'][0]['filled_count'], 2)
        cards = payload['groups'][0].get('day_cards') or []
        self.assertEqual(sum(len(col) for col in cards), 2)
        first = next(card for col in cards for card in col)
        self.assertIn('\n', first.get('label') or '')
        self.assertTrue(first.get('start'))

        csv_res = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&teacher_id={self.teacher.id}&export_format=csv',
            **self.headers,
        )
        self.assertEqual(csv_res.status_code, 200, csv_res.content)
        csv_text = csv_res.content.decode('utf-8-sig')
        self.assertIn('Başlangıç', csv_text)
        self.assertIn('Bitiş', csv_text)
        self.assertIn('Sınıf', csv_text)
        self.assertIn('Matematik', csv_text)

        xlsx = self.client.get(
            f'/api/academic/schedule/export/?term_id={self.term.id}'
            f'&teacher_id={self.teacher.id}&export_format=xlsx',
            **self.headers,
        )
        self.assertEqual(xlsx.status_code, 200, xlsx.content)
        self.assertIn('Ogretmen_Programi_Ali_Veli_', xlsx.get('Content-Disposition', ''))
        from io import BytesIO
        from openpyxl import load_workbook
        workbook = load_workbook(BytesIO(xlsx.content), data_only=True)
        values = [
            str(cell.value)
            for sheet in workbook.worksheets
            for row in sheet.iter_rows()
            for cell in row
            if cell.value is not None
        ]
        self.assertTrue(any('Matematik' in value for value in values))

        from apps.academic.application.schedule_notify_service import build_schedule_pdf_html
        html_doc = build_schedule_pdf_html(payload)
        self.assertIn('class="teacher-page"', html_doc)
        self.assertIn('class="week-board"', html_doc)
        self.assertIn('class="rail"', html_doc)
        self.assertIn('class="badge"', html_doc)
        self.assertIn('1. Ders', html_doc)
        self.assertNotIn('class="ord"', html_doc)

    def test_occupied_day_columns_skips_empty_days(self):
        from apps.academic.services.schedule_export_service import occupied_day_columns

        days = [
            {'id': 1, 'name': 'Pazartesi', 'short_name': 'Pzt'},
            {'id': 2, 'name': 'Salı', 'short_name': 'Sal'},
            {'id': 3, 'name': 'Çarşamba', 'short_name': 'Çar'},
        ]
        group = {
            'day_cards': [
                [{'lesson': 'Matematik', 'start': '08:00', 'end': '08:40'}],
                [],
                [{'lesson': 'Fizik', 'start': '10:00', 'end': '10:40'}],
            ],
        }
        visible = occupied_day_columns(days, group)
        self.assertEqual([day['short_name'] for day, _cards in visible], ['Pzt', 'Çar'])

    def _second_calendar(self, name='İkinci Takvim'):
        cycle = WeeklyCycle.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            schedule_template=self.template,
            name=name,
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=cycle,
            day_of_week=DayOfWeek.TUESDAY,
            name='Salı',
            order=2,
            is_active=True,
            schedule_template=self.template,
        )
        return cycle

    def test_ensure_grid_auto_creates_program_for_calendar(self):
        """Versiyon seçmeden: dönem + çalışma takvimi ile program kendiliğinden oluşur."""
        cycle2 = self._second_calendar()
        self.assertFalse(
            ScheduleVersion.objects.filter(term=self.term, weekly_cycle=cycle2).exists()
        )

        res = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={
                'term_id': self.term.id,
                'weekly_cycle_id': cycle2.id,
                'classroom_id': self.sinif.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(res.status_code, (200, 201), res.content)
        self.assertEqual(res.json()['created_count'], 1)

        version = ScheduleVersion.objects.get(term=self.term, weekly_cycle=cycle2)
        self.assertTrue(version.is_active)
        self.assertEqual(version.name, cycle2.name)

        # İkinci çağrı yeni program açmaz
        again = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={
                'term_id': self.term.id,
                'weekly_cycle_id': cycle2.id,
                'classroom_id': self.sinif.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(again.status_code, (200, 201), again.content)
        self.assertEqual(again.json()['created_count'], 0)
        self.assertEqual(
            ScheduleVersion.objects.filter(term=self.term, weekly_cycle=cycle2).count(), 1
        )

    def test_class_schedule_resolves_program_by_calendar(self):
        """weekly_cycle_id verilince o takvimin programı gelir (versiyon seçimi gerekmez)."""
        cycle2 = self._second_calendar()
        version2 = ScheduleVersion.objects.create(
            egitim_yili=self.year,
            term=self.term,
            schedule_template=self.template,
            weekly_cycle=cycle2,
            name='İkinci',
            is_active=True,
        )

        first = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&weekly_cycle_id={self.cycle.id}',
            **self.headers,
        )
        self.assertEqual(first.status_code, 200, first.content)
        self.assertEqual(first.json()['version']['id'], self.version.id)

        second = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&weekly_cycle_id={cycle2.id}',
            **self.headers,
        )
        self.assertEqual(second.status_code, 200, second.content)
        self.assertEqual(second.json()['version']['id'], version2.id)

    def test_planning_context_lists_classroom_calendars(self):
        self._fill_single_cell()
        res = self.client.get('/api/academic/class-lesson-plan/context/', **self.headers)
        self.assertEqual(res.status_code, 200, res.content)
        row = next(c for c in res.json()['classrooms'] if c['id'] == self.sinif.id)
        self.assertIn(self.cycle.id, row.get('weekly_cycle_ids') or [])
        self.assertIn('term_id', row)

    def test_old_term_cells_do_not_bind_or_block_new_term(self):
        """Dönem değişince eski program bağ/çakışma olarak görünmez."""
        self.sinif.term = self.term
        self.sinif.save(update_fields=['term'])
        self._fill_single_cell()

        term2 = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            name='Bahar',
            code='BHR',
            start_date=date(2026, 2, 1),
            end_date=date(2026, 6, 15),
            is_active=False,
        )
        self.sinif.term = term2
        self.sinif.save(update_fields=['term'])

        ctx = self.client.get('/api/academic/class-lesson-plan/context/', **self.headers)
        self.assertEqual(ctx.status_code, 200, ctx.content)
        row = next(c for c in ctx.json()['classrooms'] if c['id'] == self.sinif.id)
        self.assertEqual(row.get('term_id'), term2.id)
        self.assertNotIn(self.cycle.id, row.get('weekly_cycle_ids') or [])

        sinif2 = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            term=term2,
            ad='9-B',
            sinif_seviyesi=self.seviye,
            aktif_mi=True,
        )
        plan2 = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=term2,
            sinif=sinif2,
            ders=self.ders,
            weekly_hours=2,
            ogretmen=self.teacher,
        )
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={
                'term_id': term2.id,
                'weekly_cycle_id': self.cycle.id,
                'classroom_id': sinif2.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        version2 = ScheduleVersion.objects.get(term=term2, weekly_cycle=self.cycle)
        cell = ProgramGridCell.objects.get(schedule_version=version2, sinif=sinif2)
        fill = self.client.post(
            f'/api/academic/program-grid/cells/{cell.id}/fill/',
            data={'class_lesson_plan_id': plan2.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(fill.status_code, 200, fill.content)
        cell.refresh_from_db()
        self.assertEqual(cell.status, CellStatus.FILLED)
        self.assertEqual(cell.ogretmen_id, self.teacher.id)

    def test_unbind_classroom_requires_confirm_when_filled(self):
        self._fill_single_cell()
        res = self.client.post(
            '/api/academic/program-grid/unbind-classroom/',
            data={
                'classroom_id': self.sinif.id,
                'term_id': self.term.id,
                'weekly_cycle_id': self.cycle.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 409, res.content)
        body = res.json()
        self.assertTrue(body.get('requires_confirm'))
        self.assertEqual(body.get('filled_count'), 1)
        self.assertTrue(
            ProgramGridCell.objects.filter(
                schedule_version=self.version, sinif=self.sinif, is_active=True,
            ).exists()
        )

    def test_unbind_classroom_force_detaches_and_clears_context(self):
        self._fill_single_cell()
        res = self.client.post(
            '/api/academic/program-grid/unbind-classroom/',
            data={
                'classroom_id': self.sinif.id,
                'term_id': self.term.id,
                'weekly_cycle_id': self.cycle.id,
                'force': True,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.json()['deactivated_count'], 1)
        self.assertFalse(
            ProgramGridCell.objects.filter(
                schedule_version=self.version, sinif=self.sinif, is_active=True,
            ).exists()
        )
        ctx = self.client.get('/api/academic/class-lesson-plan/context/', **self.headers)
        row = next(c for c in ctx.json()['classrooms'] if c['id'] == self.sinif.id)
        self.assertNotIn(self.cycle.id, row.get('weekly_cycle_ids') or [])

    def test_unbind_empty_grid_without_force(self):
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)
        res = self.client.post(
            '/api/academic/program-grid/unbind-classroom/',
            data={
                'classroom_id': self.sinif.id,
                'term_id': self.term.id,
                'weekly_cycle_id': self.cycle.id,
            },
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        self.assertGreaterEqual(res.json()['deactivated_count'], 1)

    def test_class_schedule_collapses_same_time_slots_from_two_templates(self):
        """Hafta içi ve hafta sonu şablonunda aynı saatli 1. Ders tek satır olsun."""
        template2 = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Hafta Sonu Şablon',
        )
        TimeSlot.objects.create(
            schedule_template=template2,
            name='1. Ders',
            start_time=time(8, 0),
            end_time=time(8, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle,
            day_of_week=DayOfWeek.SATURDAY,
            name='Cumartesi',
            order=6,
            is_active=True,
            schedule_template=template2,
        )
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)

        res = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&weekly_cycle_id={self.cycle.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        slots = res.json()['slots']
        names = [s['name'] for s in slots]
        self.assertEqual(names.count('1. Ders'), 1)
        time_keys = {(s.get('start'), s.get('end')) for s in slots}
        self.assertEqual(len(time_keys), len(slots))

    def test_class_schedule_uses_day_template_not_version_morning_slots(self):
        """Takvim günü öğleden sonra şablonundaysa versiyonun sabah saatleri satır olmasın."""
        noon = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='12',
        )
        TimeSlot.objects.create(
            schedule_template=noon,
            name='1. Ders',
            start_time=time(12, 0),
            end_time=time(12, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        TimeSlot.objects.create(
            schedule_template=noon,
            name='2. Ders',
            start_time=time(12, 50),
            end_time=time(13, 30),
            order=2,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        self.day.schedule_template = noon
        self.day.save(update_fields=['schedule_template'])
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)

        res = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&weekly_cycle_id={self.cycle.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        starts = [s.get('start') for s in res.json()['slots']]
        self.assertEqual(starts, ['12:00', '12:50'])
        self.assertNotIn('08:00', starts)

    def test_class_schedule_keeps_evening_slot_after_morning(self):
        """Salı akşam 1. Ders, sabah 1. Ders ile aynı satıra çekilmez."""
        evening = ScheduleTemplate.objects.create(
            kurum=self.kurum, sube=self.sube, name='Akşam Şablon',
        )
        TimeSlot.objects.create(
            schedule_template=evening,
            name='1. Ders',
            start_time=time(18, 0),
            end_time=time(18, 40),
            order=1,
            slot_type=SlotType.LESSON,
            is_active=True,
        )
        WeeklyDay.objects.create(
            weekly_cycle=self.cycle,
            day_of_week=DayOfWeek.TUESDAY,
            name='Salı',
            order=2,
            is_active=True,
            schedule_template=evening,
        )
        ensure = self.client.post(
            '/api/academic/program-grid/ensure-version/',
            data={'version_id': self.version.id, 'classroom_id': self.sinif.id},
            content_type='application/json',
            **self.headers,
        )
        self.assertIn(ensure.status_code, (200, 201), ensure.content)

        res = self.client.get(
            f'/api/academic/schedule/class/?classroom_id={self.sinif.id}'
            f'&term_id={self.term.id}&weekly_cycle_id={self.cycle.id}',
            **self.headers,
        )
        self.assertEqual(res.status_code, 200, res.content)
        starts = [s.get('start') for s in res.json()['slots']]
        self.assertIn('08:00', starts)
        self.assertIn('18:00', starts)
        self.assertLess(starts.index('08:00'), starts.index('18:00'))
