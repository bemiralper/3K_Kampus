"""Guards for passive / terminated teachers in Academic planning & lists."""

from datetime import date
from decimal import Decimal

from django.test import TestCase

from apps.academic.domain.class_lesson_plan import ClassLessonPlan
from apps.academic.interfaces.serializers.class_lesson_plan import ClassLessonPlanListSerializer
from apps.academic.services.class_lesson_plan_service import (
    ClassLessonPlanService,
    ClassLessonPlanValidationError,
)
from apps.academic.services.teacher_availability_service import (
    get_contract_status_map,
    list_teachers,
)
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


class PassiveTeacherGuardsTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Guard Kurum', kod='GRDK')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='GRD-M')
        self.year = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.role, _ = Role.objects.get_or_create(
            code='ogretmen',
            defaults={'name': 'Öğretmen', 'is_system_role': True},
        )
        self.seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='12', sira=1)
        self.sinif = Sinif.objects.create(kurum=self.kurum, sube=self.sube, egitim_yili=self.year, ad='12/A', sinif_seviyesi=self.seviye, aktif_mi=True)
        self.term = Term.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.year,
            name='Güz', code='GUZ', start_date=date(2026, 9, 1), end_date=date(2027, 1, 31), is_active=True,
        )
        self.ders_1 = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Matematik', kod='mat')
        self.ders_2 = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Fizik', kod='fzk')
        self.ders_3 = Ders.objects.create(kurum=self.kurum, sube=self.sube, ad='Kimya', kod='kmy')

        # 1) Contractless active teacher (allowed until policy decision)
        self.active_no_contract = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Ayşe', soyad='Yılmaz', aktif_mi=True)
        PersonelGorevlendirme.objects.create(
            personel=self.active_no_contract, egitim_yili=self.year, rol=self.role,
            gorev_sube=self.sube, kurum=self.kurum, aktif_mi=True,
        )

        # 2) Terminated contract + still-active assignment & personel
        self.terminated_active = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Bora', soyad='Demir', aktif_mi=True)
        PersonelGorevlendirme.objects.create(
            personel=self.terminated_active, egitim_yili=self.year, rol=self.role,
            gorev_sube=self.sube, kurum=self.kurum, aktif_mi=True,
        )
        PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.year, personel=self.terminated_active,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.FESHEDILDI,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30),
            fesih_tarihi=date(2026, 11, 1), fesih_sebebi='Ayrıldı', net_maas=Decimal('30000'),
        )

        # 3) Properly deactivated teacher (assignment closed + personel passive + contract terminated)
        self.fully_passive = Personel.objects.create(kurum=self.kurum, sube=self.sube, ad='Cem', soyad='Arslan', aktif_mi=False)
        PersonelGorevlendirme.objects.create(
            personel=self.fully_passive, egitim_yili=self.year, rol=self.role,
            gorev_sube=self.sube, kurum=self.kurum, aktif_mi=False,
        )
        PersonelSozlesme.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.year, personel=self.fully_passive,
            sozlesme_turu=SozlesmeTuru.TAM_ZAMANLI, durum=SozlesmeDurumu.FESHEDILDI,
            baslangic_tarihi=date(2026, 9, 1), bitis_tarihi=date(2027, 6, 30),
            fesih_tarihi=date(2026, 11, 10), fesih_sebebi='Fesih', net_maas=Decimal('30000'),
        )

        self.svc = ClassLessonPlanService()

    def test_blocks_passive_and_terminated_but_allows_contractless_active(self):
        # Active contractless teacher is still allowed
        plan = self.svc.create({
            'term_id': self.term.id,
            'sinif_id': self.sinif.id,
            'ders_id': self.ders_1.id,
            'ogretmen_id': self.active_no_contract.id,
            'weekly_hours': 4,
        })
        self.assertEqual(plan.ogretmen_id, self.active_no_contract.id)

        # Passive teacher blocked
        with self.assertRaises(ClassLessonPlanValidationError):
            self.svc.create({
                'term_id': self.term.id,
                'sinif_id': self.sinif.id,
                'ders_id': self.ders_2.id,
                'ogretmen_id': self.fully_passive.id,
                'weekly_hours': 2,
            })

        # Terminated teacher blocked even while gorevlendirme & personel remain active
        with self.assertRaises(ClassLessonPlanValidationError):
            self.svc.create({
                'term_id': self.term.id,
                'sinif_id': self.sinif.id,
                'ders_id': self.ders_3.id,
                'ogretmen_id': self.terminated_active.id,
                'weekly_hours': 2,
            })

    def test_existing_passive_teacher_plan_can_update_hours_or_unassign_and_exposes_warning(self):
        plan = ClassLessonPlan.objects.create(
            egitim_yili=self.year,
            term=self.term,
            sinif=self.sinif,
            ders=self.ders_2,
            ogretmen=self.fully_passive,
            weekly_hours=2,
        )
        status_map = get_contract_status_map(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
            personel_ids=[self.fully_passive.id],
        )
        data = ClassLessonPlanListSerializer(plan, context={'contract_status_map': status_map}).data
        self.assertFalse(data['ogretmen_aktif_mi'])
        self.assertEqual(data['ogretmen_sozlesme_durumu'], SozlesmeDurumu.FESHEDILDI)
        self.assertEqual(data['ogretmen_uyari'], 'PASIF_FESHEDILDI')

        # Updating weekly_hours without changing teacher succeeds
        updated = self.svc.update(plan.id, {'weekly_hours': 3, 'ogretmen_id': self.fully_passive.id})
        self.assertEqual(updated.weekly_hours, 3)

        # Clearing teacher succeeds
        cleared = self.svc.update(plan.id, {'ogretmen_id': None})
        self.assertIsNone(cleared.ogretmen_id)

    def test_list_teachers_exposes_termination_and_includes_closed_assignments_when_requested(self):
        active_rows = list_teachers(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
            aktif_only=True,
        )
        by_id = {r['id']: r for r in active_rows}
        self.assertIn(self.active_no_contract.id, by_id)
        self.assertEqual(by_id[self.active_no_contract.id]['sozlesme_durumu'], 'YOK')
        self.assertFalse(by_id[self.active_no_contract.id]['feshedildi'])

        self.assertIn(self.terminated_active.id, by_id)
        self.assertEqual(by_id[self.terminated_active.id]['sozlesme_durumu'], SozlesmeDurumu.FESHEDILDI)
        self.assertTrue(by_id[self.terminated_active.id]['feshedildi'])

        self.assertNotIn(self.fully_passive.id, by_id)

        # With include_inactive_gorev=True, properly deactivated teacher IS visible
        all_rows = list_teachers(
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            egitim_yili_id=self.year.id,
            aktif_only=False,
            include_inactive_gorev=True,
        )
        all_by_id = {r['id']: r for r in all_rows}
        self.assertIn(self.fully_passive.id, all_by_id)
        self.assertFalse(all_by_id[self.fully_passive.id]['aktif_mi'])
        self.assertFalse(all_by_id[self.fully_passive.id]['gorev_aktif_mi'])
        self.assertTrue(all_by_id[self.fully_passive.id]['feshedildi'])
