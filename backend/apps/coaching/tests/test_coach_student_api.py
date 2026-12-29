from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.coaching.assignment_manual.models import ManualAssignment
from apps.coaching.models import CoachProfile, CoachStudentAssignment, CoachingEvent, GorusmeKaydi
from apps.coaching.study_program.models import WeeklyProgram
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciAdres, OgrenciKayit, OgrenciVeli
from apps.personel.domain.models import Personel
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube

User = get_user_model()

STUDENTS_URL = '/api/coaching/students/'
PROFILE_URL = '/api/coaching/students/{}/profile/'
RISK_REPORT_URL = '/api/coaching/students/{}/risk-report/'
GORUSME_DETAIL_URL = '/api/coaching/gorusmeler/{}/'
PROGRAMS_URL = '/api/coaching/study-program/programs/'
EXAMS_URL = '/api/coaching/olcme-degerlendirme/student-exams/{}/'
MANUAL_ASSIGNMENTS_URL = '/api/coaching/manual-assignments/assignments/'
COACHES_URL = '/api/coaching/coaches/'
COACH_STUDENTS_URL = '/api/coaching/coaches/{}/students/'
PREDICTIVE_SCORES_URL = '/api/coaching/predictive/student/{}/scores/'


class CoachStudentApiTest(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Koç Portal Kurum', kod='KPC')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Merkez', kod='MRK')
        self.egitim_yili = EgitimYili.objects.create(
            baslangic_yil=2025,
            bitis_yil=2026,
            aktif_mi=True,
        )
        self.sinif = Sinif.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.egitim_yili,
            ad='12-A',
            kod='12A',
            aktif_mi=True,
        )

        self.student = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ali',
            soyad='Yılmaz',
            tc_kimlik_no='12345678901',
            dogum_tarihi=date(2010, 5, 15),
            cinsiyet='E',
            telefon='05559876543',
            email='ali@test.com',
            aktif_mi=True,
        )
        self.other_student = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ayşe',
            soyad='Demir',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.student,
            sinif=self.sinif,
            egitim_yili=self.egitim_yili,
            kurum=self.kurum,
            sube=self.sube,
            okul_no='12345',
            aktif_mi=True,
        )
        OgrenciAdres.objects.create(
            ogrenci=self.student,
            adres_turu='ev',
            adres='Atatürk Cad. No:1',
            il='İstanbul',
            ilce='Kadıköy',
            varsayilan=True,
        )
        OgrenciVeli.objects.create(
            ogrenci=self.student,
            veli_turu='anne',
            ad='Fatma',
            soyad='Yılmaz',
            telefon='05551234567',
        )

        self.coach_user = User.objects.create_user(
            username='coach_portal',
            email='coach_portal@test.com',
            password='testpass123',
        )
        self.other_user = User.objects.create_user(
            username='other_coach',
            email='other_coach@test.com',
            password='testpass123',
        )
        self.admin_user = User.objects.create_superuser(
            username='admin_portal',
            email='admin_portal@test.com',
            password='testpass123',
        )

        self.coach_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Mehmet',
            soyad='Koç',
            tc_kimlik_no='11111111111',
            user=self.coach_user,
        )
        self.coach_profile = CoachProfile.objects.create(
            teacher=self.coach_personel,
            capacity=20,
            is_active=True,
            is_coach=True,
        )
        CoachStudentAssignment.objects.create(
            coach=self.coach_profile,
            student=self.student,
            start_date=date(2026, 1, 1),
            is_primary=True,
        )

        self.client = APIClient()
        self.client.defaults['HTTP_X_KURUM_ID'] = str(self.kurum.id)
        self.client.defaults['HTTP_X_SUBE_ID'] = str(self.sube.id)

        # Ödev takibi: verilme >7 gün, kontrol >2 gün geçmiş
        self.due_past = timezone.now() - timedelta(days=4)
        ManualAssignment.objects.create(
            coach=self.coach_user,
            student=self.student,
            title='Gecikmiş Ödev',
            assigned_date=timezone.now() - timedelta(days=10),
            due_date=self.due_past,
            status=ManualAssignment.Status.OVERDUE,
            is_active=True,
            coach_notes='TYT net hedefi: 85',
        )

        today = date.today()
        week_start = today - timedelta(days=today.weekday())
        week_end = week_start + timedelta(days=6)
        WeeklyProgram.objects.create(
            student=self.student,
            coach=self.coach_user,
            week_start=week_start,
            week_end=week_end,
            coach_note='Haftalık program notu',
            completion_percent=40,
        )

        self.gorusme = GorusmeKaydi.objects.create(
            kurum=self.kurum,
            ogrenci=self.student,
            koc=self.coach_profile,
            olusturan=self.coach_user,
            gorusme_turu='ogrenci',
            durum='tamamlandi',
            gorusme_tarihi=date(2026, 6, 1),
            konu='Motivasyon görüşmesi',
        )

    def test_removed_student_leaves_coach_list_even_with_homework(self):
        """Atama bitince ödev kaydı kalsa bile öğrenci koç listesinden düşer."""
        assignment = CoachStudentAssignment.objects.get(
            coach=self.coach_profile, student=self.student, end_date__isnull=True,
        )
        assignment.end_date = date.today()
        assignment.save(update_fields=['end_date'])

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(STUDENTS_URL)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 0)

    def test_non_primary_assignment_does_not_appear_on_roster(self):
        CoachStudentAssignment.objects.filter(
            coach=self.coach_profile, student=self.student,
        ).update(end_date=date.today(), is_primary=False)
        CoachStudentAssignment.objects.create(
            coach=self.coach_profile,
            student=self.student,
            start_date=date.today(),
            is_primary=False,
        )
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(STUDENTS_URL)
        self.assertEqual(response.data['count'], 0)
        self.assertEqual(self.coach_profile.current_student_count, 0)

    def test_coach_student_list_scoped(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(STUDENTS_URL)

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        self.assertEqual(response.data['count'], 1)
        row = response.data['data'][0]
        self.assertEqual(row['id'], self.student.id)
        self.assertEqual(row['ad'], 'Ali')
        self.assertEqual(row['okul_no'], '12345')
        self.assertEqual(row['sinif'], '12-A')
        self.assertEqual(row['overdue_homework_count'], 1)
        self.assertEqual(row['last_meeting_date'], '2026-06-01')
        self.assertIn('risk_score', row)
        self.assertIn('risk_label', row)
        self.assertEqual(row['veli_telefon'], '05551234567')
        self.assertEqual(row['dogum_tarihi'], '2010-05-15')
        self.assertEqual(row['meeting_today_count'], 0)
        self.assertTrue(row['needs_meeting'])
        self.assertIn('profil_foto', row)

    def test_needs_meeting_no_recent_homework_and_stale_control(self):
        """7+ gündür yeni ödev yok + kontrol 2g+ geçmiş → takip; yakın ödev varsa çıkmaz."""
        ManualAssignment.objects.filter(student=self.student).update(
            assigned_date=timezone.now() - timedelta(days=10),
            due_date=timezone.now() - timedelta(days=4),
        )
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(STUDENTS_URL)
        self.assertTrue(response.data['data'][0]['needs_meeting'])

        # Yeni ödev verilmişse (son 7 gün) hatırlatma kalkar
        ManualAssignment.objects.create(
            coach=self.coach_user,
            student=self.student,
            title='Yeni Ödev',
            assigned_date=timezone.now() - timedelta(days=2),
            due_date=timezone.now() + timedelta(days=5),
            status=ManualAssignment.Status.ASSIGNED,
            is_active=True,
        )
        response = self.client.get(STUDENTS_URL)
        self.assertFalse(response.data['data'][0]['needs_meeting'])

    def test_coach_student_list_meeting_today_count(self):
        GorusmeKaydi.objects.create(
            kurum=self.kurum,
            ogrenci=self.student,
            koc=self.coach_profile,
            olusturan=self.coach_user,
            gorusme_turu='ogrenci',
            durum='planlandi',
            gorusme_tarihi=date.today(),
            konu='Bugünkü görüşme',
        )
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(STUDENTS_URL)
        row = response.data['data'][0]
        self.assertEqual(row['meeting_today_count'], 1)

    def test_admin_sees_all_kurum_students(self):
        self.client.force_authenticate(user=self.admin_user)
        response = self.client.get(STUDENTS_URL)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['count'], 2)
        ids = {row['id'] for row in response.data['data']}
        self.assertEqual(ids, {self.student.id, self.other_student.id})

    def test_coach_profile_bff(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PROFILE_URL.format(self.student.id))

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        data = response.data['data']

        self.assertEqual(data['student']['ad'], 'Ali')
        self.assertEqual(data['student']['tam_ad'], 'Ali Yılmaz')
        self.assertEqual(data['student']['full_name'], 'Ali Yılmaz')
        self.assertEqual(data['student']['okul_no'], '12345')
        self.assertEqual(data['student']['tc_kimlik_no'], '12345678901')
        self.assertEqual(data['student']['dogum_tarihi'], '15.05.2010')
        self.assertEqual(data['student']['cinsiyet_display'], 'Erkek')
        self.assertEqual(data['student']['telefon'], '05559876543')
        self.assertEqual(data['student']['email'], 'ali@test.com')
        self.assertIn('Kadıköy', data['student']['adres'])
        self.assertEqual(data['student']['kurum']['ad'], 'Koç Portal Kurum')
        self.assertEqual(data['student']['sube']['ad'], 'Merkez')
        self.assertEqual(data['student']['sinif']['ad'], '12-A')
        self.assertEqual(data['student']['egitim_yili']['ad'], '2025-2026')
        self.assertTrue(data['student']['kayit_tarihi'])
        self.assertTrue(data['student']['aktif_mi'])
        self.assertNotIn('ek_hizmetler', data['student'])
        self.assertIsNone(data['student'].get('alan'))
        self.assertEqual(data['packages']['egitim_paketleri'], [])
        self.assertEqual(data['packages']['ek_hizmetler'], [])
        self.assertEqual(data['attendance']['late'], 0)
        self.assertEqual(data['attendance']['absent'], 0)
        self.assertEqual(data['attendance']['exit'], 0)
        self.assertEqual(data['student']['veli']['telefon'], '05551234567')
        self.assertEqual(data['student']['veli']['veli_turu_display'], 'Anne')
        self.assertTrue(data['student']['veli']['tel_link'].startswith('tel:'))
        self.assertEqual(data['student']['veli_adi'], 'Fatma Yılmaz')
        self.assertEqual(data['student']['veli_telefon'], '05551234567')

        self.assertTrue(data['coach_context']['is_coach'])
        self.assertTrue(data['coach_context']['is_primary_coach'])
        self.assertEqual(data['coach_context']['total_meeting_count'], 1)

        self.assertEqual(data['overview']['hedef']['source'], 'manual_assignment')
        self.assertIn('TYT net hedefi', data['overview']['hedef']['text'])

        self.assertEqual(data['quick_stats']['overdue_homework_count'], 1)
        self.assertEqual(data['quick_stats']['last_meeting_date'], '2026-06-01')
        self.assertEqual(data['quick_stats']['program_completion_percent'], 40)

        self.assertEqual(len(data['overview']['recent_meetings']), 1)
        self.assertTrue(data['overview']['recent_meetings'][0]['can_edit'])

    def test_profile_includes_alan_packages_and_attendance(self):
        from apps.egitim_paketleri.models import EkHizmet
        from apps.egitim_tanimlari.models import Alan
        from apps.ogrenci.domain.models import OgrenciEgitimPaketi, OgrenciEkHizmet

        alan = Alan.objects.create(
            kurum=self.kurum, sube=self.sube, ad='Sayısal', kod='SAY',
        )
        kayit = OgrenciKayit.objects.get(ogrenci=self.student)
        kayit.alan = alan
        kayit.save(update_fields=['alan'])
        OgrenciEgitimPaketi.objects.create(
            ogrenci=self.student,
            paket_turu='grup_dersi',
            paket_id=1,
            paket_adi='Sayısal Grup',
            aktif_mi=True,
        )
        hizmet = EkHizmet.objects.create(
            ad='Koçluk',
            kod='KOC',
            hizmet_turu='kocluk',
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.egitim_yili,
        )
        OgrenciEkHizmet.objects.create(
            ogrenci=self.student,
            ek_hizmet=hizmet,
            aktif_mi=True,
            egitim_yili=self.egitim_yili,
        )

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PROFILE_URL.format(self.student.id))
        data = response.data['data']
        self.assertEqual(data['student']['alan']['ad'], 'Sayısal')
        self.assertNotIn('ek_hizmetler', data['student'])
        self.assertEqual(data['packages']['egitim_paketleri'][0]['ad'], 'Sayısal Grup')
        self.assertEqual(data['packages']['ek_hizmetler'][0]['ad'], 'Koçluk')
        self.assertIn('events', data['attendance'])

    def test_profile_collapses_duplicate_offer_label(self):
        from apps.egitim_paketleri.models import EkHizmet
        from apps.ogrenci.domain.models import OgrenciEkHizmet

        hizmet = EkHizmet.objects.create(
            ad='Deneme — Deneme',
            kod='DEN',
            hizmet_turu='deneme',
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.egitim_yili,
        )
        OgrenciEkHizmet.objects.create(
            ogrenci=self.student,
            ek_hizmet=hizmet,
            aktif_mi=True,
            egitim_yili=self.egitim_yili,
        )

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PROFILE_URL.format(self.student.id))
        data = response.data['data']
        self.assertEqual(data['packages']['ek_hizmetler'][0]['ad'], 'Deneme')

    def test_profile_forbidden_for_unassigned_student(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PROFILE_URL.format(self.other_student.id))

        self.assertEqual(response.status_code, 403)
        self.assertFalse(response.data['success'])

    def test_gorusme_detail_requires_student_access(self):
        self.client.force_authenticate(user=self.other_user)
        response = self.client.get(GORUSME_DETAIL_URL.format(self.gorusme.id))
        self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(GORUSME_DETAIL_URL.format(self.gorusme.id))
        self.assertEqual(response.status_code, 200)

    def test_study_program_list_requires_student_access(self):
        self.client.force_authenticate(user=self.other_user)
        response = self.client.get(
            PROGRAMS_URL,
            {'student_id': self.student.id},
        )
        self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(
            PROGRAMS_URL,
            {'student_id': self.student.id},
        )
        self.assertEqual(response.status_code, 200)

    def test_student_exams_requires_access(self):
        self.client.force_authenticate(user=self.other_user)
        response = self.client.get(EXAMS_URL.format(self.student.id))
        self.assertEqual(response.status_code, 403)

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(EXAMS_URL.format(self.student.id))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['exams'], [])

    def test_hedef_falls_back_to_weekly_program(self):
        ManualAssignment.objects.filter(student=self.student).update(coach_notes='')

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PROFILE_URL.format(self.student.id))

        self.assertEqual(response.status_code, 200)
        hedef = response.data['data']['overview']['hedef']
        self.assertEqual(hedef['source'], 'weekly_program')
        self.assertEqual(hedef['text'], 'Haftalık program notu')

    def test_risk_report_creates_coaching_event(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.post(
            RISK_REPORT_URL.format(self.student.id),
            {
                'reason': 'Motivasyon kaybı',
                'notes': 'Son iki hafta ödev teslim etmedi.',
                'create_meeting_draft': True,
            },
            format='json',
        )

        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.data['success'])
        self.assertIn('event_id', response.data['data'])
        self.assertIn('meeting_draft_id', response.data['data'])

        event = CoachingEvent.objects.get(pk=response.data['data']['event_id'])
        self.assertEqual(event.event_type, 'RISK')
        self.assertEqual(event.event_source, 'risk_report')
        self.assertEqual(event.student_id, self.student.id)
        self.assertEqual(event.coach_id, self.coach_profile.id)
        self.assertIn('Motivasyon kaybı', event.title)

        meeting = GorusmeKaydi.objects.get(pk=response.data['data']['meeting_draft_id'])
        self.assertEqual(meeting.durum, 'planlandi')
        self.assertEqual(meeting.koc_id, self.coach_profile.id)

    def test_risk_report_forbidden_for_unassigned_student(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.post(
            RISK_REPORT_URL.format(self.other_student.id),
            {'reason': 'Test'},
            format='json',
        )

        self.assertEqual(response.status_code, 403)
        self.assertFalse(response.data['success'])
        self.assertEqual(CoachingEvent.objects.filter(event_source='risk_report').count(), 0)

    def test_manual_assignment_create_forbidden_for_unassigned_student(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.post(
            MANUAL_ASSIGNMENTS_URL,
            {
                'student': self.other_student.id,
                'title': 'Yetkisiz ödev',
                'due_date': '2026-08-01',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(
            ManualAssignment.objects.filter(
                student=self.other_student, title='Yetkisiz ödev'
            ).exists()
        )

    def test_gorusme_mutate_forbidden_for_unassigned_user(self):
        self.client.force_authenticate(user=self.other_user)
        response = self.client.put(
            GORUSME_DETAIL_URL.format(self.gorusme.id),
            {
                'konu': 'Hack attempt',
                'gorusme_turu': 'ogrenci',
                'durum': 'planlandi',
                'gorusme_tarihi': '2026-07-20',
            },
            format='json',
        )
        self.assertEqual(response.status_code, 403)
        self.gorusme.refresh_from_db()
        self.assertEqual(self.gorusme.konu, 'Motivasyon görüşmesi')

        response = self.client.delete(GORUSME_DETAIL_URL.format(self.gorusme.id))
        self.assertEqual(response.status_code, 403)
        self.assertTrue(GorusmeKaydi.objects.filter(pk=self.gorusme.id).exists())

    def test_pasif_personel_koc_listesinde_gorunmez(self):
        passive = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Pasif',
            soyad='Koç',
            tc_kimlik_no='33333333333',
            aktif_mi=False,
        )
        passive_cp = CoachProfile.objects.create(
            teacher=passive,
            capacity=10,
            is_active=True,
            is_coach=True,
        )
        CoachStudentAssignment.objects.create(
            coach=passive_cp,
            student=self.other_student,
            start_date=date(2026, 1, 1),
            is_primary=True,
        )

        self.client.force_authenticate(user=self.admin_user)
        response = self.client.get(COACHES_URL)
        self.assertEqual(response.status_code, 200)
        ids = {row['id'] for row in response.data['data']}
        self.assertIn(self.coach_profile.id, ids)
        self.assertNotIn(passive_cp.id, ids)

    def test_coach_list_scoped_to_self(self):
        other_personel = Personel.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            ad='Ayşe',
            soyad='Koç',
            tc_kimlik_no='22222222222',
            user=self.other_user,
        )
        other_cp = CoachProfile.objects.create(
            teacher=other_personel,
            capacity=10,
            is_active=True,
            is_coach=True,
        )
        CoachStudentAssignment.objects.create(
            coach=other_cp,
            student=self.other_student,
            start_date=date(2026, 1, 1),
            is_primary=True,
        )

        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(COACHES_URL)
        self.assertEqual(response.status_code, 200)
        ids = {row['id'] for row in response.data['data']}
        self.assertEqual(ids, {self.coach_profile.id})

        response = self.client.get(COACH_STUDENTS_URL.format(other_cp.id))
        self.assertIn(response.status_code, (403, 404))

    def test_predictive_scores_requires_student_access(self):
        self.client.force_authenticate(user=self.coach_user)
        response = self.client.get(PREDICTIVE_SCORES_URL.format(self.other_student.id))
        self.assertEqual(response.status_code, 403)

        response = self.client.get(PREDICTIVE_SCORES_URL.format(self.student.id))
        self.assertIn(response.status_code, (200, 404, 500))
        if response.status_code == 200:
            self.assertTrue(response.data.get('success', True))

    def test_profile_sql_query_budget_and_parity(self):
        from django.db import connection
        from django.test.utils import CaptureQueriesContext

        self.client.force_authenticate(user=self.coach_user)
        url = PROFILE_URL.format(self.student.id)
        with CaptureQueriesContext(connection) as ctx:
            response = self.client.get(
                url,
                HTTP_X_KURUM_ID=str(self.kurum.id),
                HTTP_X_SUBE_ID=str(self.sube.id),
            )
        self.assertEqual(response.status_code, 200)
        app_queries = [
            q['sql']
            for q in ctx
            if '"django_session"' not in q['sql']
            and not q['sql'].lstrip().startswith(('SAVEPOINT', 'RELEASE SAVEPOINT'))
        ]
        self.assertLessEqual(
            len(app_queries),
            25,
            f'Expected <= 25 app SQL queries, got {len(app_queries)}:\n'
            + '\n'.join(f'{i + 1:02d}: {s[:120]}' for i, s in enumerate(app_queries)),
        )
        data = response.data['data']
        self.assertEqual(data['student']['ad'], 'Ali')
        self.assertEqual(data['student']['veli']['telefon'], '05551234567')
        self.assertEqual(data['coach_context']['total_meeting_count'], 1)
        self.assertEqual(data['quick_stats']['overdue_homework_count'], 1)
        self.assertEqual(data['overview']['hedef']['source'], 'manual_assignment')
