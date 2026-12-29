"""Controlled contract termination impact and optional closure tests."""

import json
from datetime import date, time
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.urls import reverse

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
from apps.personel.domain.sozlesme_models import (
    PersonelSozlesme,
    SozlesmeDurumu,
    SozlesmeTuru,
)
from apps.roller.models import Role
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class ControlledTerminationFlowTest(TestCase):
    def setUp(self):
        self.client = Client()
        self.kurum = Kurum.objects.create(ad='Fesih Kurum', kod='FSK')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Şube A', kod='FSK-A')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Şube B', kod='FSK-B')
        self.year = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.admin = User.objects.create_user(username='fesihadmin', password='pw')
        self.admin.is_superuser = True
        self.admin.save(update_fields=['is_superuser'])
        self.client.force_login(self.admin)

        self.headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.id),
            'HTTP_X_SUBE_ID': str(self.sube_a.id),
            'HTTP_X_EGITIMYILI_ID': str(self.year.id),
        }

        self.role, _ = Role.objects.get_or_create(
            code='ogretmen',
            defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        self.teacher_user = User.objects.create_user(username='t_user@example.com', password='pw')
        self.teacher = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Deniz',
            soyad='Kaya',
            aktif_mi=True,
            user=self.teacher_user,
        )
        self.gorev_a = PersonelGorevlendirme.objects.create(
            personel=self.teacher,
            egitim_yili=self.year,
            rol=self.role,
            gorev_sube=self.sube_a,
            kurum=self.kurum,
            aktif_mi=True,
        )
        self.contract = PersonelSozlesme.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.year,
            personel=self.teacher,
            gorevlendirme=self.gorev_a,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI,
            durum=SozlesmeDurumu.AKTIF,
            baslangic_tarihi=date(2026, 9, 1),
            bitis_tarihi=date(2027, 6, 30),
            net_maas=Decimal('42000'),
        )

        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube_a, ad='11', sira=1)
        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Biyoloji', kod='byj')
        sinif = Sinif.objects.create(kurum=self.kurum, sube=self.sube_a, egitim_yili=self.year, ad='11/A', sinif_seviyesi=seviye, aktif_mi=True)
        term = Term.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.year,
            name='Güz',
            code='GUZ',
            start_date=date(2026, 9, 1),
            end_date=date(2027, 1, 31),
            is_active=True,
        )
        tpl = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube_a, name='TPL')
        cycle = WeeklyCycle.objects.create(kurum=self.kurum, sube=self.sube_a, schedule_template=tpl, name='CYC', is_active=True)
        wd = WeeklyDay.objects.create(weekly_cycle=cycle, schedule_template=tpl, day_of_week=DayOfWeek.MONDAY, name='Pazartesi', order=1)
        slot = TimeSlot.objects.create(schedule_template=tpl, slot_type=SlotType.LESSON, name='1. Ders', start_time=time(9, 0), end_time=time(9, 40), order=1)
        ver = ScheduleVersion.objects.create(egitim_yili=self.year, term=term, schedule_template=tpl, weekly_cycle=cycle, name='V1', is_active=True)
        self.plan = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=term,
            sinif=sinif,
            ders=ders,
            ogretmen=self.teacher,
            weekly_hours=2,
        )
        self.cell = ProgramGridCell.objects.create(
            schedule_template=tpl,
            weekly_cycle=cycle,
            schedule_version=ver,
            weekly_day=wd,
            timeslot=slot,
            sinif=sinif,
            ders=ders,
            ogretmen=self.teacher,
            status=CellStatus.FILLED,
            is_active=True,
        )

    def test_fesih_etkisi_reports_assignments_and_academic_records(self):
        url = reverse('personel_sozlesme:sozlesme_fesih_etkisi', args=[self.contract.id])
        resp = self.client.get(url, **self.headers)
        self.assertEqual(resp.status_code, 200)
        data = resp.json()['data']
        self.assertTrue(data['can_deactivate_personel'])
        self.assertTrue(data['has_user_account'])
        self.assertEqual(len(data['matching_assignments']), 1)
        self.assertEqual(data['active_lesson_plans_count'], 1)
        self.assertEqual(data['active_grid_cells_count'], 1)

    def test_terminate_with_close_and_deactivate_preserves_schedule_and_disables_login(self):
        url = reverse('personel_sozlesme:sozlesme_durum', args=[self.contract.id])
        resp = self.client.post(
            url,
            data=json.dumps({
                'durum': SozlesmeDurumu.FESHEDILDI,
                'fesih_tarihi': '2026-12-01',
                'fesih_sebebi': 'İstifa',
                'gorevlendirmeyi_kapat': True,
                'personeli_pasife_al': True,
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body['success'])
        self.assertEqual(body['data']['durum'], SozlesmeDurumu.FESHEDILDI)
        self.assertEqual(body['meta']['kapatilan_gorevlendirme_sayisi'], 1)
        self.assertTrue(body['meta']['personel_pasife_alindi'])
        self.assertEqual(body['meta']['aktif_ders_plani_sayisi'], 1)
        self.assertEqual(body['meta']['aktif_program_hucresi_sayisi'], 1)
        self.assertIsNone(body['meta']['uyari'])

        self.gorev_a.refresh_from_db()
        self.teacher.refresh_from_db()
        self.teacher_user.refresh_from_db()
        self.plan.refresh_from_db()
        self.cell.refresh_from_db()

        self.assertFalse(self.gorev_a.aktif_mi)
        self.assertFalse(self.teacher.aktif_mi)
        self.assertFalse(self.teacher_user.is_active)
        # Academic schedule records are preserved for controlled reassignment.
        self.assertTrue(self.plan.is_active)
        self.assertEqual(self.plan.ogretmen_id, self.teacher.id)
        self.assertTrue(self.cell.is_active)
        self.assertEqual(self.cell.ogretmen_id, self.teacher.id)

    def test_terminate_keeps_personel_active_when_other_branch_assignment_exists(self):
        PersonelGorevlendirme.objects.create(
            personel=self.teacher,
            egitim_yili=self.year,
            rol=self.role,
            gorev_sube=self.sube_b,
            kurum=self.kurum,
            aktif_mi=True,
        )
        impact_resp = self.client.get(
            reverse('personel_sozlesme:sozlesme_fesih_etkisi', args=[self.contract.id]),
            **self.headers,
        )
        self.assertFalse(impact_resp.json()['data']['can_deactivate_personel'])
        self.assertEqual(impact_resp.json()['data']['other_active_assignments_count'], 1)

        resp = self.client.post(
            reverse('personel_sozlesme:sozlesme_durum', args=[self.contract.id]),
            data=json.dumps({
                'durum': SozlesmeDurumu.FESHEDILDI,
                'fesih_tarihi': '2026-12-01',
                'fesih_sebebi': 'Şube ayrılığı',
                'gorevlendirmeyi_kapat': True,
                'personeli_pasife_al': True,
            }),
            content_type='application/json',
            **self.headers,
        )
        self.assertEqual(resp.status_code, 200)
        meta = resp.json()['meta']
        self.assertEqual(meta['kapatilan_gorevlendirme_sayisi'], 1)
        self.assertFalse(meta['personel_pasife_alindi'])
        self.assertIsNotNone(meta['uyari'])

        self.gorev_a.refresh_from_db()
        self.teacher.refresh_from_db()
        self.assertFalse(self.gorev_a.aktif_mi)
        self.assertTrue(self.teacher.aktif_mi)

    def test_deactivate_error_names_only_actual_blocker(self):
        from apps.personel.application.services import PersonelService

        # Contractless teacher with only an active assignment should NOT mention "sözleşme".
        only_assign = Personel.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Sadece', soyad='Gorevli', aktif_mi=True,
        )
        PersonelGorevlendirme.objects.create(
            personel=only_assign, egitim_yili=self.year, rol=self.role,
            gorev_sube=self.sube_a, kurum=self.kurum, aktif_mi=True,
        )
        with self.assertRaises(ValueError) as ctx:
            PersonelService().toggle_active_status(only_assign.id)
        msg = str(ctx.exception)
        self.assertIn('1 aktif görevlendirme', msg)
        self.assertIn('Görevlendirmeler', msg)
        self.assertNotIn('sözleşme', msg.lower())
