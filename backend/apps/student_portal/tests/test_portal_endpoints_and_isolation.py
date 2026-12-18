"""
Öğrenci Portalı — Kapsamlı Uçtan Uca Fonksiyon, İzolasyon ve Güvenlik Testleri:
1. Yaşayan Ana Ekran (`/api/student/home/`), Takvim (`/schedule/`), Dersler (`/courses/`), Kampüs (`/campus/`)
2. Aktif Çalışma Programı, Pomodoro `actual_duration` biriktirme, `EKSIKSIZ_GUN` rozeti ve `DailyFeedback`
3. Sınav Biniş Kartı (Boarding Pass), yayınlanmış/yayınlanmamış sınav görünürlüğü ve çapraz öğrenci izolasyonu
4. Öğrenci <-> Koç çift yönlü portal mesajlaşması ve koç kapsam kontrolü
5. `STUDENT_PORTAL_ENABLED=False` acil geri dönüş (rollback) bayrağı
"""
from datetime import date, datetime, time, timedelta
import json

from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from apps.coaching.assignment_manual.models import ManualAssignment
from apps.coaching.models import CoachProfile, CoachStudentAssignment
from apps.coaching.olcme_degerlendirme.models import (
    Exam,
    ExamParticipant,
    ExamRoom,
    ExamSection,
    ExamSession,
    ExamSessionModel,
    StudentAnswer,
    StudentSectionScore,
    StudentStoredScore,
)
from apps.coaching.olcme_degerlendirme.services.scoring_settings import resolve_puan_yili
from apps.takvim.domain.models import Event, EventType
from apps.coaching.study_program.models import (
    Badge,
    BadgeCode,
    DailyFeedback,
    ProgramBlock,
    ProgramDay,
    WeeklyProgram,
)
from apps.egitim_tanimlari.models import Alan
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci, OgrenciKayit
from apps.personel.domain.models import Personel
from apps.student_portal.auth import create_portal_account_for_student
from apps.sube.domain.models import Sube
from apps.website.models import Duyuru


class StudentPortalEndToEndAndIsolationTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='3K Merkez Kampüs', kod='3K-MERKEZ')
        self.sube_a = Sube.objects.create(kurum=self.kurum, ad='Kadıköy Şube', kod='KDK')
        self.sube_b = Sube.objects.create(kurum=self.kurum, ad='Beşiktaş Şube', kod='BSK')
        self.yil = EgitimYili.objects.create(
            baslangic_yil=2026,
            bitis_yil=2027,
            aktif_mi=True,
        )

        # Öğrenci A (Kadıköy)
        self.student_a = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Zeynep',
            soyad='Kaya',
            tc_kimlik_no='23456789012',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.student_a,
            egitim_yili=self.yil,
            kurum=self.kurum,
            sube=self.sube_a,
            okul_no='2026101',
            aktif_mi=True,
        )
        _, _pw_a = create_portal_account_for_student(self.student_a)
        self.user_a = self.student_a.portal_account.user
        self.user_a.set_password('GuvenliSifre2026!')
        self.user_a.save()
        ur_a = self.user_a.user_role
        ur_a.must_change_password = False
        ur_a.save(update_fields=['must_change_password'])

        # Öğrenci B (Beşiktaş — başka şube ve başka öğrenci)
        self.student_b = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube_b,
            ad='Kerem',
            soyad='Demir',
            tc_kimlik_no='34567890123',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=self.student_b,
            egitim_yili=self.yil,
            kurum=self.kurum,
            sube=self.sube_b,
            okul_no='2026202',
            aktif_mi=True,
        )
        _, _pw_b = create_portal_account_for_student(self.student_b)
        self.user_b = self.student_b.portal_account.user
        self.user_b.set_password('GuvenliSifre2026!')
        self.user_b.save()
        ur_b = self.user_b.user_role
        ur_b.must_change_password = False
        ur_b.save(update_fields=['must_change_password'])

        # Öğrenci A'nın Birincil Koçu
        self.coach_user = User.objects.create_user(
            username='koc_ahmet', password='KocPassword2026!', first_name='Ahmet', last_name='Hoca',
        )
        self.coach_personel = Personel.objects.create(
            user=self.coach_user,
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Ahmet',
            soyad='Hoca',
            aktif_mi=True,
        )
        self.coach_profile = CoachProfile.objects.create(
            teacher=self.coach_personel,
            is_active=True,
        )
        CoachStudentAssignment.objects.create(
            coach=self.coach_profile,
            student=self.student_a,
            start_date=date.today() - timedelta(days=30),
            is_primary=True,
        )

    def _logged_in_client(self, user: User) -> Client:
        c = Client()
        c.force_login(user)
        return c

    def test_living_home_boarding_pass_and_announcements(self):
        Duyuru.objects.create(
            kurum=self.kurum,
            baslik='Deneme Sınavı Saat Değişikliği',
            ozet='Cumartesi TYT provası 09:30 da başlayacaktır.',
            yayin_tarihi=date.today(),
            aktif=True,
        )
        upcoming_exam = Exam.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.yil,
            name='Türkiye Geneli TYT-4',
            exam_type='YKS_TYT',
            exam_date=date.today() + timedelta(days=2),
            status='DRAFT',
            is_active=True,
        )
        room = ExamRoom.objects.create(
            exam=upcoming_exam, name='A-204 Amfi', capacity=30,
        )
        ExamParticipant.objects.create(
            exam=upcoming_exam,
            student=self.student_a,
            room=room,
            seat_no=14,
            desk_no='B-14',
        )

        client = self._logged_in_client(self.user_a)
        res = client.get('/api/student/home/')
        self.assertEqual(res.status_code, 200)
        payload = res.json()['data']
        self.assertIsNotNone(payload['boarding_pass'])
        self.assertEqual(payload['boarding_pass']['room_name'], 'A-204 Amfi')
        self.assertEqual(payload['boarding_pass']['seat_no'], 14)
        self.assertEqual(payload['counters']['unread_announcements'], 1)

        # Duyuru okundu işaretleme
        read_res = client.post(
            '/api/student/announcements/read/',
            data='{}',
            content_type='application/json',
        )
        self.assertEqual(read_res.status_code, 200)
        self.assertEqual(read_res.json()['data']['unread_count'], 0)

    def test_study_block_focus_duration_badges_and_cross_student_isolation(self):
        today = timezone.localdate()
        monday = today - timedelta(days=today.weekday())
        prog_a = WeeklyProgram.objects.create(
            student=self.student_a,
            coach=self.coach_user,
            week_start=monday,
            week_end=monday + timedelta(days=6),
        )
        day_a = ProgramDay.objects.create(
            program=prog_a,
            weekday=today.weekday(),
            day_date=today,
        )
        blk_a = ProgramBlock.objects.create(
            day=day_a,
            order=1,
            block_type='SORU_COZUMU',
            title='Matematik',
            topic_name='Problemler',
            question_count=40,
            estimated_duration_minutes=45,
        )

        # Öğrenci B kendi oturumuyla Öğrenci A'nın çalışma bloğunu ASLA tamamlayamaz!
        client_b = self._logged_in_client(self.user_b)
        forbidden = client_b.post(
            f'/api/student/study-program/blocks/{blk_a.id}/complete/',
            data='{"is_completed": true, "focus_minutes_added": 30}',
            content_type='application/json',
        )
        self.assertEqual(forbidden.status_code, 404)
        blk_a.refresh_from_db()
        self.assertFalse(blk_a.is_completed)

        # Öğrenci A odak sayacıyla tamamlar -> actual_duration ve EKSIKSIZ_GUN rozeti oluşur
        client_a = self._logged_in_client(self.user_a)
        ok_res = client_a.post(
            f'/api/student/study-program/blocks/{blk_a.id}/complete/',
            data='{"is_completed": true, "focus_minutes_added": 35}',
            content_type='application/json',
        )
        self.assertEqual(ok_res.status_code, 200)
        blk_a.refresh_from_db()
        self.assertTrue(blk_a.is_completed)
        self.assertEqual(blk_a.actual_duration, 35)
        self.assertTrue(
            Badge.objects.filter(
                student=self.student_a, code=BadgeCode.EKSIKSIZ_GUN,
            ).exists()
        )

        # Gün sonu 30 saniye check-in -> DailyFeedback tablosuna düşer
        fb_res = client_a.post(
            f'/api/student/study-program/days/{day_a.id}/feedback/',
            data='{"difficulty": "ZOR", "time_sufficient": false, "unclear_topic": "Hız Problemleri"}',
            content_type='application/json',
        )
        self.assertEqual(fb_res.status_code, 200)
        fb = DailyFeedback.objects.get(day=day_a)
        self.assertTrue(fb.struggled)
        self.assertFalse(fb.time_enough)
        self.assertEqual(fb.unclear_topic, 'Hız Problemleri')

    def test_exam_visibility_and_cross_student_exam_isolation(self):
        # Yayınlanmış sınav (Öğrenci B'ye ait sonuç)
        exam_b = Exam.objects.create(
            kurum=self.kurum,
            sube=self.sube_b,
            egitim_yili=self.yil,
            name='Beşiktaş Özel TYT',
            exam_type='YKS_TYT',
            exam_date=date.today() - timedelta(days=3),
            status='COMPLETED',
            is_active=True,
        )
        sess_b = ExamSession.objects.create(exam=exam_b, status='COMPLETED')
        sec_b = ExamSection.objects.create(exam=exam_b, name='Matematik', question_count=40, order=1)
        ans_b = StudentAnswer.objects.create(
            session=sess_b,
            student=self.student_b,
            total_correct=32,
            total_wrong=4,
            total_empty=4,
            total_net=31.0,
            is_processed=True,
        )
        StudentSectionScore.objects.create(
            student_answer=ans_b,
            section=sec_b,
            correct=32,
            wrong=4,
            empty=4,
            net=31.0,
        )

        # Öğrenci A, Öğrenci B'nin sınav detayına veya Karne PDF'ine erişemez -> 404
        client_a = self._logged_in_client(self.user_a)
        self.assertEqual(client_a.get(f'/api/student/exams/{exam_b.id}/').status_code, 404)
        self.assertEqual(client_a.get(f'/api/student/exams/{exam_b.id}/karne-pdf/').status_code, 404)

        # Öğrenci B kendi sınavını görebilir
        client_b = self._logged_in_client(self.user_b)
        res_b = client_b.get('/api/student/exams/')
        self.assertEqual(res_b.status_code, 200)
        self.assertEqual(len(res_b.json()['data']['exams']), 1)

        # Henüz yayın tarihi gelmemiş sınav Öğrenci B'ye bile görünmez
        exam_b.result_publish_date = timezone.now() + timedelta(days=2)
        exam_b.save(update_fields=['result_publish_date'])
        res_hidden = client_b.get('/api/student/exams/')
        self.assertEqual(len(res_hidden.json()['data']['exams']), 0)
        self.assertEqual(client_b.get(f'/api/student/exams/{exam_b.id}/').status_code, 403)

    def test_two_way_student_coach_portal_messaging(self):
        client_a = self._logged_in_client(self.user_a)
        send_res = client_a.post(
            '/api/student/messages/',
            data='{"body": "Hocam türev fasikülünü bitirdim!"}',
            content_type='application/json',
        )
        self.assertEqual(send_res.status_code, 201)

        # Koç kendi oturumuyla mesajı okur ve yanıtlar
        coach_client = self._logged_in_client(self.coach_user)
        thread_res = coach_client.get(
            f'/api/student/coach-threads/{self.student_a.id}/',
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertEqual(thread_res.status_code, 200)
        self.assertEqual(len(thread_res.json()['data']['messages']), 1)

        reply_res = coach_client.post(
            f'/api/student/coach-threads/{self.student_a.id}/',
            data='{"body": "Harikasın Zeynep, yarın deneme analizi yapalım."}',
            content_type='application/json',
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertEqual(reply_res.status_code, 201)

        # Koç atanmamış başka şube öğrencisine (student_b) erişemez -> 403
        blocked_coach = coach_client.get(
            f'/api/student/coach-threads/{self.student_b.id}/',
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertIn(blocked_coach.status_code, (403, 404))

        # Öğrenci A koçun yanıtını görür
        inbox_a = client_a.get('/api/student/messages/')
        self.assertEqual(inbox_a.status_code, 200)
        self.assertEqual(len(inbox_a.json()['data']['messages']), 2)

    @override_settings(STUDENT_PORTAL_ENABLED=False)
    def test_feature_flag_instant_rollback(self):
        client_a = self._logged_in_client(self.user_a)
        res = client_a.get('/api/student/home/')
        self.assertEqual(res.status_code, 404)

    def test_custom_focus_presets_and_branding_fallback(self):
        from django.core.files.uploadedfile import SimpleUploadedFile

        tiny_png = (
            b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01'
            b'\x08\x06\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\nIDATx\x9cc\x00\x01'
            b'\x00\x00\x05\x00\x01\r\n-\xb4\x00\x00\x00\x00IEND\xaeB`\x82'
        )
        # 1. Yalnızca kurum logosu varken -> kurum logosuna düşer
        self.kurum.app_logo = SimpleUploadedFile('kurum.png', tiny_png, content_type='image/png')
        self.kurum.save()

        client_a = self._logged_in_client(self.user_a)
        me_kurum = client_a.get('/api/student/me/').json()['data']
        self.assertEqual(me_kurum['institution']['branding']['logo_source'], 'kurum')
        self.assertIn('kurum_branding', me_kurum['institution']['branding']['app_logo_url'])

        # 2. Şube logosu yüklendiğinde -> kesinlikle şube logosu öncelik alır
        self.sube_a.app_logo = SimpleUploadedFile('sube.png', tiny_png, content_type='image/png')
        self.sube_a.save()

        me_sube = client_a.get('/api/student/me/').json()['data']
        self.assertEqual(me_sube['institution']['branding']['logo_source'], 'sube')
        self.assertIn('sube_branding', me_sube['institution']['branding']['app_logo_url'])

        # 3. Öğrenci kendi odak sürelerini (focus_presets) oluşturabilir ve varsayılan seçebilir
        pref_res = client_a.patch(
            '/api/student/preferences/',
            data='{"focus_presets": [30, 60, 40], "focus_minutes": 40}',
            content_type='application/json',
        )
        self.assertEqual(pref_res.status_code, 200)
        prefs = pref_res.json()['data']
        self.assertEqual(prefs['focus_presets'], [30, 40, 60])
        self.assertEqual(prefs['focus_minutes'], 40)
        self.assertTrue(prefs['show_exam_countdown'])

        # 4. YKS geri sayım tercihi kapatılıp tekrar açılabilir
        hide_res = client_a.patch(
            '/api/student/preferences/',
            data='{"show_exam_countdown": false}',
            content_type='application/json',
        )
        self.assertEqual(hide_res.status_code, 200)
        self.assertFalse(hide_res.json()['data']['show_exam_countdown'])
        me_after_hide = client_a.get('/api/student/me/').json()['data']
        self.assertFalse(me_after_hide['preferences']['show_exam_countdown'])

        show_res = client_a.patch(
            '/api/student/preferences/',
            data='{"show_exam_countdown": true}',
            content_type='application/json',
        )
        self.assertEqual(show_res.status_code, 200)
        self.assertTrue(show_res.json()['data']['show_exam_countdown'])

    def test_coach_homework_tree_isolation_and_control_lock_invariants(self):
        from apps.coaching.assignment_manual.lock_utils import is_assignment_control_locked
        from apps.coaching.assignment_manual.models import (
            AssignmentLesson,
            AssignmentTask,
            ManualAssignment,
        )
        from apps.coaching.assignment_manual.serializers import ManualAssignmentDetailSerializer
        from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
        from apps.resources.models import BookType, ResourceBook, ResourceContent, ResourceTopic, ResourceUnit

        ders = Ders.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Matematik', kod='MAT-HW')
        seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube_a, ad='12. Sınıf', sira=12)
        btype = BookType.objects.create(kod='SORU-BANKASI', ad='Soru Bankası')
        book = ResourceBook.objects.create(
            ad='3D AYT Matematik Soru Bankası',
            kod='3D-AYT-MAT',
            kurum=self.kurum,
            sube=self.sube_a,
            book_type=btype,
            ders=ders,
            sinif_seviyesi=seviye,
        )
        unit = ResourceUnit.objects.create(book=book, ad='Türev', kod='U-TRV', sira=1)
        topic = ResourceTopic.objects.create(unit=unit, ad='Türev Alma Kuralları', kod='T-TRV1', sira=1)
        content = ResourceContent.objects.create(
            topic=topic,
            ad='Test 1 — Türev Kuralları',
            content_type='TEST_SET',
            question_count=16,
            page_start=44,
            page_end=47,
        )

        due_dt = timezone.now() + timedelta(days=2)
        hw = ManualAssignment.objects.create(
            coach=self.coach_user,
            student=self.student_a,
            title='Haftalık Türev Ödevi',
            description='Önce konu özetini gözden geçir.',
            status=ManualAssignment.Status.ASSIGNED,
            due_date=due_dt,
            coach_notes='SADECE_KOC_GOREBILIR_GIZLI_NOT',
        )
        lesson_blk = AssignmentLesson.objects.create(
            assignment=hw,
            lesson=ders,
            resource_book=book,
            topic_name='Türev Alma Kuralları',
            k3_mode=AssignmentLesson.K3Mode.HIZLAN,
            k3_target_minutes=20,
            order=1,
        )
        task_1 = AssignmentTask.objects.create(
            lesson_block=lesson_blk,
            content=content,
            task_type=AssignmentTask.TaskType.SOLVE_TEST,
            title='Test 1',
            question_count=16,
            page_count=4,
            order=1,
        )

        # 1. Çapraz öğrenci izolasyonu: Öğrenci B hiçbir uca erişemez (404)
        client_b = self._logged_in_client(self.user_b)
        self.assertEqual(client_b.get(f'/api/student/assignments/{hw.id}/').status_code, 404)
        self.assertEqual(
            client_b.patch(
                f'/api/student/assignments/tasks/{task_1.id}/',
                data='{"prepared": true}',
                content_type='application/json',
            ).status_code,
            404,
        )
        self.assertEqual(
            client_b.patch(
                f'/api/student/assignments/{hw.id}/note/',
                data='{"student_notes": "Sızma denemesi"}',
                content_type='application/json',
            ).status_code,
            404,
        )
        self.assertEqual(client_b.get(f'/api/student/assignments/{hw.id}/pdf/').status_code, 404)

        # 2. Öğrenci A zengin ağacı görür, ancak `coach_notes` ASLA sızmaz
        client_a = self._logged_in_client(self.user_a)
        detail_res = client_a.get(f'/api/student/assignments/{hw.id}/')
        self.assertEqual(detail_res.status_code, 200)
        raw_text = detail_res.content.decode('utf-8')
        self.assertNotIn('SADECE_KOC_GOREBILIR_GIZLI_NOT', raw_text)

        detail_data = detail_res.json()['data']
        self.assertEqual(len(detail_data['lessons']), 1)
        self.assertEqual(detail_data['lessons'][0]['k3_mode'], 'HIZLAN')
        self.assertEqual(detail_data['lessons'][0]['tasks'][0]['target_minutes'], 20)
        self.assertEqual(detail_data['lessons'][0]['tasks'][0]['page_start'], 44)
        self.assertEqual(detail_data['lessons'][0]['tasks'][0]['title'], 'Test 1 — Türev Kuralları')

        # 3. Öğrenci A testi "Çözdüm" işaretler, 22 dk odak süresi ve not ekler ->
        #    Koçun resmi `completion_status` ve `lock_utils` kilidi KESİNLİKLE değişmez!
        patch_task = client_a.patch(
            f'/api/student/assignments/tasks/{task_1.id}/',
            data='{"prepared": true, "focus_minutes_added": 22, "student_feedback": "3 sorum boş kaldı hocam"}',
            content_type='application/json',
        )
        self.assertEqual(patch_task.status_code, 200)

        patch_note = client_a.patch(
            f'/api/student/assignments/{hw.id}/note/',
            data='{"student_notes": "Kitabı yarın yanımda getireceğim."}',
            content_type='application/json',
        )
        self.assertEqual(patch_note.status_code, 200)

        task_1.refresh_from_db()
        hw.refresh_from_db()
        self.assertEqual(task_1.completion_status, AssignmentTask.CompletionStatus.PENDING)
        self.assertEqual(task_1.status, AssignmentTask.TaskStatus.NOT_STARTED)
        self.assertEqual(hw.status, ManualAssignment.Status.ASSIGNED)
        self.assertFalse(is_assignment_control_locked(hw))
        self.assertEqual(task_1.actual_duration_minutes, 22)
        self.assertEqual(task_1.student_feedback, '3 sorum boş kaldı hocam')
        self.assertEqual(hw.student_notes, 'Kitabı yarın yanımda getireceğim.')

        # 4. Koç Ödev Kontrol serializer'ı öğrenci hazırlığını salt-okunur olarak görür
        coach_serialized = ManualAssignmentDetailSerializer(hw).data
        self.assertEqual(coach_serialized['student_notes'], 'Kitabı yarın yanımda getireceğim.')
        self.assertTrue(coach_serialized['lessons'][0]['tasks'][0]['student_prepared'])
        self.assertEqual(coach_serialized['lessons'][0]['tasks'][0]['actual_duration_minutes'], 22)

    def test_achievements_catalog_xp_pinning_and_sube_masked_leaderboard(self):
        today = timezone.localdate()
        monday = today - timedelta(days=today.weekday())

        # Aynı şubede (Kadıköy - sube_a) rakip öğrenci: Ayşe Yılmaz (90 dk odak)
        peer_same_sube = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Ayşe',
            soyad='Yılmaz',
            tc_kimlik_no='45678901234',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=peer_same_sube,
            egitim_yili=self.yil,
            kurum=self.kurum,
            sube=self.sube_a,
            okul_no='2026109',
            aktif_mi=True,
        )
        _, _ = create_portal_account_for_student(peer_same_sube)

        prog_peer = WeeklyProgram.objects.create(
            student=peer_same_sube,
            coach=self.coach_user,
            week_start=monday,
            week_end=monday + timedelta(days=6),
        )
        day_peer = ProgramDay.objects.create(
            program=prog_peer, weekday=today.weekday(), day_date=today,
        )
        ProgramBlock.objects.create(
            day=day_peer,
            order=1,
            block_type='SORU_COZUMU',
            title='Fizik',
            is_completed=True,
            actual_duration=90,
        )

        # Başka şubede (Beşiktaş - sube_b) öğrenci B: 300 dk odak (Kadıköy ligine ASLA girmemeli!)
        prog_b = WeeklyProgram.objects.create(
            student=self.student_b,
            week_start=monday,
            week_end=monday + timedelta(days=6),
        )
        day_b = ProgramDay.objects.create(
            program=prog_b, weekday=today.weekday(), day_date=today,
        )
        ProgramBlock.objects.create(
            day=day_b,
            order=1,
            block_type='SORU_COZUMU',
            title='Kimya',
            is_completed=True,
            actual_duration=300,
        )

        # Öğrenci A (Zeynep Kaya - Kadıköy): 50 dk odak + eksiksiz gün
        prog_a = WeeklyProgram.objects.create(
            student=self.student_a,
            coach=self.coach_user,
            week_start=monday,
            week_end=monday + timedelta(days=6),
        )
        day_a = ProgramDay.objects.create(
            program=prog_a, weekday=today.weekday(), day_date=today,
        )
        blk_a = ProgramBlock.objects.create(
            day=day_a,
            order=1,
            block_type='SORU_COZUMU',
            title='Matematik',
            question_count=30,
        )

        client_a = self._logged_in_client(self.user_a)
        complete_res = client_a.post(
            f'/api/student/study-program/blocks/{blk_a.id}/complete/',
            data='{"is_completed": true, "focus_minutes_added": 50}',
            content_type='application/json',
        )
        self.assertEqual(complete_res.status_code, 200)

        ach_res = client_a.get('/api/student/achievements/')
        self.assertEqual(ach_res.status_code, 200)
        ach = ach_res.json()['data']

        # 1. Seviye / XP ve kilitli hedef ilerlemesi
        self.assertGreaterEqual(ach['level']['total_xp'], 150)
        self.assertIsNotNone(ach['closest_target'])
        derin_odak = next(b for b in ach['badges'] if b['code'] == 'DERIN_ODAK_120')
        self.assertFalse(derin_odak['is_unlocked'])
        self.assertEqual(derin_odak['current_value'], 50)
        self.assertEqual(derin_odak['remaining_value'], 70)

        # 2. Kilitli rozet iğnelenemez (400), açılmış rozet iğnelenebilir (200)
        locked_pin = client_a.patch(
            '/api/student/achievements/preferences/',
            data='{"pinned_badge_code": "SERI_14"}',
            content_type='application/json',
        )
        self.assertEqual(locked_pin.status_code, 400)

        ok_pin = client_a.patch(
            '/api/student/achievements/preferences/',
            data='{"pinned_badge_code": "EKSIKSIZ_GUN"}',
            content_type='application/json',
        )
        self.assertEqual(ok_pin.status_code, 200)
        self.assertEqual(ok_pin.json()['data']['pinned_badge']['code'], 'EKSIKSIZ_GUN')

        # 3. Şube Haftalık Odak Ligi: KVKK maskeleme + şube izolasyonu
        lb = ach['leaderboard']
        self.assertEqual(lb['my_rank'], 2)
        self.assertEqual(lb['my_weekly_focus_minutes'], 50)
        self.assertEqual(lb['minutes_to_overtake_next'], 41)
        names = [e['display_name'] for e in lb['entries']]
        self.assertIn('A*** Y.', names)
        self.assertNotIn('Ayşe Yılmaz', names)
        # Beşiktaş şubesindeki Kerem (300 dk) Kadıköy liginde yer almaz
        self.assertEqual(len(lb['entries']), 2)

        # 4. Koç Student360 başarı önizleme ucu yetki kontrolü
        coach_client = self._logged_in_client(self.coach_user)
        coach_ok = coach_client.get(
            f'/api/student/coach-achievements/{self.student_a.id}/',
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertEqual(coach_ok.status_code, 200)
        self.assertTrue(coach_ok.json()['data']['has_data'])

        coach_blocked = coach_client.get(
            f'/api/student/coach-achievements/{self.student_b.id}/',
            HTTP_X_SUBE_ID=str(self.sube_a.id),
        )
        self.assertIn(coach_blocked.status_code, (403, 404))

    def test_student_can_track_up_to_three_active_badge_goals(self):
        client = self._logged_in_client(self.user_a)
        achievements_url = '/api/student/achievements/'
        preferences_url = '/api/student/achievements/preferences/'
        bundle = client.get(achievements_url).json()['data']
        codes = [
            badge['code'] for badge in bundle['badges']
            if not badge['is_unlocked'] and badge.get('is_active_tier', True)
        ][:4]
        self.assertEqual(len(codes), 4)

        for code in codes[:3]:
            response = client.patch(
                preferences_url,
                data=json.dumps({'goal_change': {'action': 'add', 'code': code}}),
                content_type='application/json',
            )
            self.assertEqual(response.status_code, 200)

        overflow = client.patch(
            preferences_url,
            data=json.dumps({'goal_change': {'action': 'add', 'code': codes[3]}}),
            content_type='application/json',
        )
        self.assertEqual(overflow.status_code, 400)
        selected = client.get(achievements_url).json()['data']['selected_goals']
        self.assertEqual([badge['code'] for badge in selected], codes[:3])

        other_client = self._logged_in_client(self.user_b)
        self.assertEqual(other_client.get(achievements_url).json()['data']['selected_goals'], [])

        removed = client.patch(
            preferences_url,
            data=json.dumps({'goal_change': {'action': 'remove', 'code': codes[0]}}),
            content_type='application/json',
        )
        self.assertEqual(removed.status_code, 200)
        selected = removed.json()['data']['selected_goals']
        self.assertEqual([badge['code'] for badge in selected], codes[1:3])

    def test_area_league_shares_only_current_month_same_area_with_private_breakdown(self):
        say = Alan.objects.create(kurum=self.kurum, sube=self.sube_a, ad='Sayısal', kod='SAY')
        ea = Alan.objects.create(kurum=self.kurum, sube=self.sube_b, ad='Eşit Ağırlık', kod='EA')
        OgrenciKayit.objects.filter(ogrenci__in=[self.student_a, self.student_b]).update(alan=say)

        other_kurum = Kurum.objects.create(ad='Başka Kurum', kod='BASKA-LIG')
        other_sube = Sube.objects.create(kurum=other_kurum, ad='Merkez', kod='MERKEZ')
        other_alan = Alan.objects.create(kurum=other_kurum, sube=other_sube, ad='Sayısal', kod='SAY')
        outsider = Ogrenci.objects.create(
            kurum=other_kurum, sube=other_sube, ad='Dış', soyad='Öğrenci',
            tc_kimlik_no='56789012345', aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=outsider, kurum=other_kurum, sube=other_sube,
            egitim_yili=self.yil, alan=other_alan, aktif_mi=True,
        )
        create_portal_account_for_student(outsider)

        today = timezone.localdate()
        for kurum, day, scores in (
            (self.kurum, today.replace(day=1) - timedelta(days=1), [(self.student_a, 105)]),
            (self.kurum, today, [(self.student_a, 40), (self.student_b, 80)]),
            (other_kurum, today, [(outsider, 115)]),
        ):
            exam = Exam.objects.create(
                name='Alan ligi TYT', exam_type='YKS_TYT', status='COMPLETED',
                kurum=kurum, egitim_yili=self.yil, exam_date=day,
            )
            session = ExamSession.objects.create(exam=exam, status='COMPLETED')
            for student, net in scores:
                StudentAnswer.objects.create(
                    session=session, student=student, total_correct=net, total_empty=120 - net,
                    total_net=net, is_processed=True,
                )

        url = '/api/student/achievements/area-league/'
        client_a = self._logged_in_client(self.user_a)
        client_b = self._logged_in_client(self.user_b)
        response = client_a.get(url)
        self.assertEqual(response.status_code, 200)
        result = response.json()['data']
        self.assertEqual(result['track_label'], 'Sayısal')
        self.assertEqual(result['my_points'], {'exam': 20, 'growth': 15, 'homework': 0, 'plan': 0})
        self.assertEqual(result['my_rank'], 2)
        self.assertEqual(result['points_to_next_rank'], 51)
        self.assertEqual([entry['points'] for entry in result['entries']], [85, 35])
        self.assertEqual(len(result['nearby']), 2)
        self.assertEqual(set(result['entries'][0]), {'rank', 'label', 'points', 'is_me'})
        self.assertTrue(result['entries'][0]['label'].startswith('Öğrenci '))
        self.assertNotContains(response, self.student_b.soyad)

        hidden = client_b.patch(url, data='{"opt_in": false}', content_type='application/json')
        self.assertEqual(hidden.status_code, 200)
        hidden_data = hidden.json()['data']
        self.assertIsNone(hidden_data['my_rank'])
        self.assertEqual(hidden_data['my_points']['exam'], 70)
        self.assertEqual([entry['points'] for entry in client_a.get(url).json()['data']['entries']], [35])

        client_b.patch(url, data='{"opt_in": true}', content_type='application/json')
        OgrenciKayit.objects.filter(ogrenci=self.student_b).update(alan=ea)
        self.assertEqual(len(client_a.get(url).json()['data']['entries']), 1)
        self.assertEqual(client_b.get(url).json()['data']['track_label'], 'Eşit Ağırlık')

    def test_study_badges_use_closed_plans_and_valid_coach_reviews(self):
        from apps.coaching.assignment_manual.models import AssignmentLesson, AssignmentTask
        from apps.student_portal.models import StudentFocusSession

        now = timezone.now()
        today = timezone.localdate()
        for index, completed in enumerate((True, False, True, True)):
            due_date = now - timedelta(days=12 - index)
            assignment = ManualAssignment.objects.create(
                coach=self.coach_user, student=self.student_a,
                title=f'Ödev {index}', due_date=due_date,
                status=ManualAssignment.Status.COMPLETED if completed else ManualAssignment.Status.OVERDUE,
                completed_date=due_date if completed else None,
                completion_percent=100 if completed else 0,
            )
        lesson = AssignmentLesson.objects.create(
            assignment=assignment, k3_mode=AssignmentLesson.K3Mode.TEKRARLA,
        )
        AssignmentTask.objects.create(
            lesson_block=lesson, task_type=AssignmentTask.TaskType.SOLVE_TEST,
            title='Onaylı tekrar', completion_status=AssignmentTask.CompletionStatus.DONE,
            evaluated_at=now,
        )
        AssignmentTask.objects.create(
            lesson_block=lesson, task_type=AssignmentTask.TaskType.SOLVE_TEST,
            title='Kontrol bekleyen tekrar', completion_status=AssignmentTask.CompletionStatus.PENDING,
        )

        for week_offset, incomplete in ((14, True), (7, False), (0, False)):
            start = today - timedelta(days=week_offset)
            program = WeeklyProgram.objects.create(
                student=self.student_a, coach=self.coach_user,
                week_start=start, week_end=start + timedelta(days=6),
            )
            day = ProgramDay.objects.create(program=program, day_date=start, weekday=start.weekday())
            ProgramDay.objects.create(
                program=program, day_date=start + timedelta(days=1), weekday=(start.weekday() + 1) % 7,
            )
            for index in range(5):
                block = ProgramBlock.objects.create(
                    day=day, title=f'Plan görevi {index}', order=index,
                    question_count=20, is_completed=not incomplete or index != 4,
                )

        for minutes in (10, 15, 3):
            StudentFocusSession.objects.create(
                account=self.student_a.portal_account, student=self.student_a,
                kurum=self.kurum, sube=self.sube_a, egitim_yili=self.yil,
                context_type=StudentFocusSession.ContextType.STUDY_BLOCK, context_id=block.id,
                mode='pomodoro', target_minutes=minutes, verified_minutes=minutes,
                started_at=now - timedelta(minutes=minutes), finished_at=now,
                status=StudentFocusSession.Status.FINISHED,
            )

        response = self._logged_in_client(self.user_a).get('/api/student/achievements/')
        self.assertEqual(response.status_code, 200)
        badges = {badge['code']: badge for badge in response.json()['data']['badges']}
        self.assertEqual(badges['SIFIR_ROTAR_3']['current_value'], 2)
        self.assertEqual(badges['ODEV_5']['current_value'], 3)
        self.assertEqual(badges['ONAYLI_TEKRAR_3']['current_value'], 1)
        self.assertEqual(badges['PLANLI_HAFTA_4']['current_value'], 2)
        self.assertEqual(badges['KISISEL_SORU_HEDEFI_2']['current_value'], 1)
        self.assertEqual(badges['PLANLI_ODAK_3']['current_value'], 1)

    def test_tyt_series_uses_only_comparable_full_published_exams(self):
        today = timezone.localdate()
        results = [
            ('YKS_TYT', 'COMPLETED', 40, 120),
            ('YKS_TYT', 'COMPLETED', 42, 120),
            ('YKS_TYT', 'COMPLETED', 44, 120),
            ('YKS_TYT', 'COMPLETED', 53, 120),
            ('YKS_TYT', 'COMPLETED', 55, 120),
            ('YKS_TYT', 'COMPLETED', 57, 120),
            ('YKS_TYT', 'COMPLETED', 75, 80),
            ('TYT_11', 'COMPLETED', 95, 120),
            ('KURUM_ICI', 'COMPLETED', 100, 120),
            ('YKS_TYT', 'DRAFT', 120, 120),
        ]
        for offset, (exam_type, status, net, question_count) in enumerate(results):
            exam = Exam.objects.create(
                name=f'Deneme {offset}',
                exam_type=exam_type,
                status=status,
                kurum=self.kurum,
                sube=self.sube_a,
                egitim_yili=self.yil,
                exam_date=today - timedelta(days=len(results) - offset),
            )
            session = ExamSession.objects.create(exam=exam, status='COMPLETED')
            answer = StudentAnswer.objects.create(
                session=session, student=self.student_a, total_correct=net,
                total_empty=question_count - net, total_net=net, is_processed=True,
            )
            StudentStoredScore.objects.create(
                student_answer=answer,
                by_year={str(resolve_puan_yili(exam)): {'puan': 200 + net * 2}},
            )

        response = self._logged_in_client(self.user_a).get('/api/student/achievements/')
        self.assertEqual(response.status_code, 200)
        badges = {badge['code']: badge for badge in response.json()['data']['badges']}
        self.assertEqual(badges['TYT_KATILIM_12']['current_value'], 7)
        self.assertEqual(badges['TYT_NET_70']['current_value'], 57)
        self.assertEqual(badges['TYT_PUAN_350']['current_value'], 314)
        self.assertEqual(badges['TYT_ORTALAMA_55']['current_value'], 50.2)
        self.assertEqual(badges['TYT_ARTIS_10']['current_value'], 9)
        self.assertEqual(badges['TYT_GELISIM_15']['current_value'], 13)
        self.assertTrue(badges['TYT_GELISIM_15']['is_active_tier'])

    def test_sayisal_vs_esit_agirlik_track_badges_and_ayt_triathlon(self):
        alan_say = Alan.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Sayısal', kod='SAY',
        )
        alan_ea = Alan.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Eşit Ağırlık', kod='EA',
        )

        # 1. Öğrenci A -> SAYISAL kulvarı
        kayit_a = OgrenciKayit.objects.get(ogrenci=self.student_a, egitim_yili=self.yil)
        kayit_a.alan = alan_say
        kayit_a.save(update_fields=['alan'])

        # 2. Aynı şubede Eşit Ağırlık öğrencisi oluştur
        ea_student = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Emre',
            soyad='Arslan',
            tc_kimlik_no='67890123456',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=ea_student,
            egitim_yili=self.yil,
            kurum=self.kurum,
            sube=self.sube_a,
            alan=alan_ea,
            okul_no='2026155',
            aktif_mi=True,
        )
        _, _ = create_portal_account_for_student(ea_student)
        ea_user = ea_student.portal_account.user
        ea_user.set_password('GuvenliSifre2026!')
        ea_user.save()
        ea_ur = ea_user.user_role
        ea_ur.must_change_password = False
        ea_ur.save(update_fields=['must_change_password'])

        today = timezone.localtime(timezone.now()).date()
        ayt_exam = Exam.objects.create(
            name='Türkiye Geneli AYT-1',
            exam_type='YKS_AYT',
            status='COMPLETED',
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.yil,
            exam_date=today,
            is_active=True,
        )
        sec_mat = ExamSection.objects.create(exam=ayt_exam, name='Matematik', order=1, question_count=40)
        sec_fiz = ExamSection.objects.create(exam=ayt_exam, name='Fizik', order=2, question_count=14)
        sec_kim = ExamSection.objects.create(exam=ayt_exam, name='Kimya', order=3, question_count=13)
        sec_bio = ExamSection.objects.create(exam=ayt_exam, name='Biyoloji', order=4, question_count=13)
        sec_edb = ExamSection.objects.create(exam=ayt_exam, name='Edebiyat', order=5, question_count=24)
        sec_tr1 = ExamSection.objects.create(exam=ayt_exam, name='Tarih-1', order=6, question_count=10)
        sec_cg1 = ExamSection.objects.create(exam=ayt_exam, name='Coğrafya-1', order=7, question_count=6)

        ayt_session = ExamSession.objects.create(exam=ayt_exam, status='COMPLETED')

        # SAYISAL öğrenci: Mat 34, Fizik 12.5, Kimya 11.5, Biyoloji 11.25 -> SAY Toplam 69.25 net
        ans_say = StudentAnswer.objects.create(
            session=ayt_session,
            student=self.student_a,
            total_correct=70,
            total_wrong=3,
            total_empty=7,
            total_net=69.25,
            is_processed=True,
        )
        StudentSectionScore.objects.bulk_create([
            StudentSectionScore(student_answer=ans_say, section=sec_mat, correct=34, wrong=0, empty=6, net=34.0),
            StudentSectionScore(student_answer=ans_say, section=sec_fiz, correct=13, wrong=2, empty=0, net=12.5),
            StudentSectionScore(student_answer=ans_say, section=sec_kim, correct=12, wrong=2, empty=0, net=11.5),
            StudentSectionScore(student_answer=ans_say, section=sec_bio, correct=11, wrong=0, empty=2, net=11.25),
        ])

        # EA öğrenci: Mat 32, Edebiyat 22, Tarih-1 8, Coğrafya-1 5.5 -> Ed-Sos1 35.5, EA Toplam 67.5 net
        ans_ea = StudentAnswer.objects.create(
            session=ayt_session,
            student=ea_student,
            total_correct=68,
            total_wrong=2,
            total_empty=10,
            total_net=67.5,
            is_processed=True,
        )
        StudentSectionScore.objects.bulk_create([
            StudentSectionScore(student_answer=ans_ea, section=sec_mat, correct=32, wrong=0, empty=8, net=32.0),
            StudentSectionScore(student_answer=ans_ea, section=sec_edb, correct=22, wrong=0, empty=2, net=22.0),
            StudentSectionScore(student_answer=ans_ea, section=sec_tr1, correct=8, wrong=0, empty=2, net=8.0),
            StudentSectionScore(student_answer=ans_ea, section=sec_cg1, correct=6, wrong=2, empty=0, net=5.5),
        ])

        # SAY doğrulaması
        say_data = self._logged_in_client(self.user_a).get('/api/student/achievements/').json()['data']
        self.assertEqual(say_data['student_track']['code'], 'SAYISAL')
        say_map = {b['code']: b for b in say_data['badges']}
        self.assertTrue(say_map['AYT_SAY_62']['is_unlocked'])
        self.assertTrue(say_map['AYT_SAYISAL_KATILIM_1']['is_unlocked'])
        self.assertNotIn('AYT_ESIT_AGIRLIK_KATILIM_1', say_map)
        self.assertFalse(say_map['AYT_SAY_70']['is_unlocked'])
        self.assertTrue(say_map['AYT_SAY_70']['is_active_tier'])
        self.assertFalse(say_map['AYT_SAY_76']['is_active_tier'])
        self.assertTrue(say_map['AYT_FIZIK_12']['is_unlocked'])
        self.assertTrue(say_map['AYT_KIMYA_11']['is_unlocked'])
        self.assertTrue(say_map['AYT_BIYOLOJI_11']['is_unlocked'])
        self.assertTrue(say_map['FEN_TRIATLONU']['is_unlocked'])
        self.assertTrue(say_map['KESKIN_NISANCI_92']['is_unlocked'])
        # EA/SÖZ rozetleri SAY öğrencisine kesinlikle görünmez
        self.assertNotIn('AYT_EDEBIYAT_21', say_map)
        self.assertNotIn('TM_DENGE_USTASI', say_map)
        self.assertNotIn('SOZEL_TAM_SAHA', say_map)

        # EA doğrulaması
        ea_data = self._logged_in_client(ea_user).get('/api/student/achievements/').json()['data']
        self.assertEqual(ea_data['student_track']['code'], 'ESIT_AGIRLIK')
        ea_map = {b['code']: b for b in ea_data['badges']}
        self.assertTrue(ea_map['AYT_EA_62']['is_unlocked'])
        self.assertTrue(ea_map['AYT_EDEBIYAT_21']['is_unlocked'])
        self.assertTrue(ea_map['AYT_TAR1_COG1_13']['is_unlocked'])
        self.assertTrue(ea_map['TM_DENGE_USTASI']['is_unlocked'])
        # SAY fen rozetleri EA öğrencisine kesinlikle görünmez
        self.assertNotIn('AYT_FIZIK_12', ea_map)
        self.assertNotIn('FEN_TRIATLONU', ea_map)

    def test_tiered_marathon_chains_and_monthly_season_medal(self):
        today = timezone.localtime(timezone.now()).date()
        monday = today - timedelta(days=today.weekday())

        prog = WeeklyProgram.objects.create(
            student=self.student_a,
            coach=self.coach_user,
            week_start=monday,
            week_end=monday + timedelta(days=6),
        )
        day = ProgramDay.objects.create(program=prog, weekday=today.weekday(), day_date=today)
        # 1.900 dk odak (ODAK_500 ve ODAK_1500 açılır, ODAK_3000 aktif sıradaki kademe)
        # + 4.200 soru (Ayın Soru Maratonu: 4.000 biter)
        ProgramBlock.objects.create(
            day=day,
            order=1,
            block_type='SORU_COZUMU',
            title='Maraton Kampı',
            question_count=4200,
            actual_duration=1900,
            is_completed=True,
        )

        # 6 tam koç ödevi (6×3=18 >= 16) -> Ayın Disiplin Yıldızı biter!
        now_dt = timezone.now()
        for hw_idx in range(1, 7):
            ManualAssignment.objects.create(
                student=self.student_a,
                coach=self.coach_user,
                title=f'Kasım Kamp Ödevi {hw_idx}',
                status=ManualAssignment.Status.COMPLETED,
                assigned_date=now_dt - timedelta(days=3),
                due_date=now_dt + timedelta(days=1),
                completed_date=now_dt,
                completion_percent=95,
                is_active=True,
            )

        # Bu ay 6 deneme -> Ayın Deneme Hamlesi (6) biter -> 3/4 görevle Sezon Madalyası açılır!
        for idx in range(1, 7):
            ex = Exam.objects.create(
                name=f'Sezon TYT-{idx}',
                exam_type='YKS_TYT',
                status='COMPLETED',
                kurum=self.kurum,
                sube=self.sube_a,
                egitim_yili=self.yil,
                exam_date=today,
                is_active=True,
            )
            sess = ExamSession.objects.create(exam=ex, status='COMPLETED')
            StudentAnswer.objects.create(
                session=sess,
                student=self.student_a,
                total_correct=80,
                total_wrong=8,
                total_empty=32,
                total_net=78.0,
                is_processed=True,
            )

        res = self._logged_in_client(self.user_a).get('/api/student/achievements/')
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        self.assertEqual(data['level']['max_level'], 100)
        self.assertGreaterEqual(len(data['badges']), 120)

        badge_map = {b['code']: b for b in data['badges']}
        # Odak zincirinde 500 ve 1.500 açılmış, 3.000 sıradaki aktif kademe, 6.000..30.000 maraton kademesi
        self.assertTrue(badge_map['ODAK_500']['is_unlocked'])
        self.assertTrue(badge_map['ODAK_1500']['is_unlocked'])
        self.assertFalse(badge_map['ODAK_3000']['is_unlocked'])
        self.assertTrue(badge_map['ODAK_3000']['is_active_tier'])
        self.assertFalse(badge_map['ODAK_6000']['is_active_tier'])
        self.assertFalse(badge_map['ODAK_30000']['is_active_tier'])

        # Aylık Sezon Madalyası kazanılmış ve kalıcı olarak mühürlenmiş olmalı
        season = data['monthly_season']
        self.assertGreaterEqual(season['completed_quests_count'], 3)
        self.assertTrue(season['season_medal_unlocked'])
        self.assertEqual(len(season['earned_medals']), 1)
        self.student_a.portal_account.refresh_from_db()
        self.assertIn(
            season['month_key'],
            self.student_a.portal_account.preferences.get('monthly_season_medals', {}),
        )

    def test_multi_day_exam_uses_student_session_date_in_schedule_and_boarding_pass(self):
        """
        Çok oturumlu sınavlarda `Exam.exam_date` ilk oturum gününe (örn. Cuma / dün) çekilmiş olsa bile,
        öğrencinin atandığı `ExamParticipant.exam_session.session_date` (örn. Pazar / yarın) esas alınmalıdır.
        Ayrıca takvim modülündeki genel `kaynak_modul='olcme'` yansıma satırı yanlış günde sızmamalıdır.
        """
        now_local = timezone.localtime(timezone.now())
        today = now_local.date()
        yesterday = today - timedelta(days=1)
        tomorrow = today + timedelta(days=1)

        exam = Exam.objects.create(
            name='Yıldızlar Yarışıyor AYT Kulüp Denemesi',
            exam_type='YKS_AYT',
            status='SCHEDULED',
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.yil,
            exam_date=yesterday,  # İlk oturum dün (ör. Cuma)
            duration_minutes=180,
            is_active=True,
        )
        sess_weekday = ExamSessionModel.objects.create(
            exam=exam,
            name='1. Oturum / Cuma',
            session_date=yesterday,
            start_time=time(10, 15),
            end_time=time(13, 15),
            duration_minutes=180,
            schedule_preference=ExamSessionModel.SchedulePreference.HAFTA_ICI,
            order=1,
        )
        sess_weekend = ExamSessionModel.objects.create(
            exam=exam,
            name='2. Oturum / Pazar',
            session_date=tomorrow,
            start_time=time(10, 15),
            end_time=time(13, 15),
            duration_minutes=180,
            schedule_preference=ExamSessionModel.SchedulePreference.HAFTA_SONU,
            order=2,
        )
        self.assertNotEqual(sess_weekday.session_date, sess_weekend.session_date)

        room = ExamRoom.objects.create(
            exam=exam,
            name='3K Vizyon',
            capacity=100,
        )
        ExamParticipant.objects.create(
            exam=exam,
            student=self.student_a,
            exam_session=sess_weekend,
            room=room,
            seat_no=76,
            desk_no='VZ-76',
        )

        # Takvim entegrasyonunun ilk oturum gününe ürettiği genel `olcme` etkinliği sızmamalı
        ev_type = EventType.objects.create(kurum_id=self.kurum.id, ad='Deneme Sınavı')
        yesterday_start = timezone.make_aware(datetime.combine(yesterday, time(9, 0)))
        Event.objects.create(
            kurum_id=self.kurum.id,
            sube_id=self.sube_a.id,
            egitim_yili_id=self.yil.id,
            event_type=ev_type,
            baslik=f'[Deneme] {exam.name}',
            baslangic=yesterday_start,
            bitis=yesterday_start + timedelta(hours=3),
            kaynak_modul='olcme',
            kaynak_id=str(exam.id),
        )

        client_a = self._logged_in_client(self.user_a)

        # 1) Biniş Kartı (Boarding Pass): `exam.exam_date` dün olsa bile öğrencinin yarınki oturumu görünür!
        home_res = client_a.get('/api/student/home/')
        self.assertEqual(home_res.status_code, 200)
        bp = home_res.json()['data']['boarding_pass']
        self.assertIsNotNone(bp)
        self.assertEqual(bp['exam_id'], exam.id)
        self.assertEqual(bp['exam_date'], tomorrow.isoformat())
        self.assertEqual(bp['days_left'], 1)
        self.assertEqual(bp['session_name'], '2. Oturum / Pazar')
        self.assertEqual(bp['seat_no'], 76)

        # 2) Birleşik Takvim: dün (`yesterday`) sınav kaydı YOK, yarın (`tomorrow`) sınav kaydı VAR!
        sched_window = client_a.get(
            f'/api/student/schedule/?start={yesterday.isoformat()}&end={tomorrow.isoformat()}'
        ).json()['data']
        day_yesterday = next(d for d in sched_window['days'] if d['date'] == yesterday.isoformat())
        yesterday_titles = [it['title'] for it in day_yesterday['items']]
        self.assertNotIn(exam.name, yesterday_titles)
        self.assertNotIn(f'[Deneme] {exam.name}', yesterday_titles)

        day_tomorrow = next(d for d in sched_window['days'] if d['date'] == tomorrow.isoformat())
        exam_items = [it for it in day_tomorrow['items'] if it['kind'] == 'exam' and it['title'] == exam.name]
        self.assertEqual(len(exam_items), 1)
        self.assertEqual(exam_items[0]['start_time'], '10:15')
        self.assertEqual(exam_items[0]['end_time'], '13:15')
        self.assertIn('2. Oturum / Pazar', exam_items[0]['subtitle'])
        self.assertIn('Sıra #76', exam_items[0]['location'])

        # 3) Katılımcı listesinde olmayan aynı şubedeki başka bir öğrenci (`other_student`) bu sınava atanmadığı için takviminde görmemeli
        other_student = Ogrenci.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            ad='Katılımsız',
            soyad='Öğrenci',
            tc_kimlik_no='99988877766',
            aktif_mi=True,
        )
        OgrenciKayit.objects.create(
            ogrenci=other_student,
            egitim_yili=self.yil,
            kurum=self.kurum,
            sube=self.sube_a,
            okul_no='2026999',
            aktif_mi=True,
        )
        _, _ = create_portal_account_for_student(other_student)
        other_user = other_student.portal_account.user
        other_user.set_password('GuvenliSifre2026!')
        other_user.save()
        other_ur = other_user.user_role
        other_ur.must_change_password = False
        other_ur.save(update_fields=['must_change_password'])

        sched_other = self._logged_in_client(other_user).get(
            f'/api/student/schedule/?start={yesterday.isoformat()}&end={tomorrow.isoformat()}'
        ).json()['data']
        day_other = next(d for d in sched_other['days'] if d['date'] == tomorrow.isoformat())
        self.assertEqual([it for it in day_other['items'] if it['kind'] == 'exam'], [])

    def test_announcements_merge_comm_messages_strip_html_and_hide_finance(self):
        """
        1) CMS `Duyuru` içindeki `<p><strong>...</strong></p>` etiketleri ham HTML olarak sızmamalı.
        2) İletişim modülünden öğrenciye/velisine giden sınav, ödev ve kampanya mesajları akışta görünmeli;
           aynı kampanya hem öğrenci hem veli hattına gittiyse tekilleştirilmeli.
        3) Muhasebe/ödeme (`odeme`, `Tahsilat Makbuzu`) mesajları öğrenci portalına kesinlikle sızmamalı.
        """
        import json
        from apps.communication.domain.models import Conversation, Message as CommMessage, OutboundCampaign
        from apps.ogrenci.domain.models import OgrenciVeli

        Duyuru.objects.create(
            kurum=self.kurum,
            baslik='Veli Toplantısı Duyurusu',
            ozet='<p>Veli bilgilendirme toplantısı yakında.</p>',
            icerik='<p><strong>Önemli:</strong> Veli bilgilendirme toplantısı yakında.</p>',
            yayin_tarihi=timezone.localtime(timezone.now()).date(),
            aktif=True,
        )

        veli = OgrenciVeli.objects.create(
            ogrenci=self.student_a,
            ad='Rikap',
            soyad='Kaya',
            veli_turu='baba',
            telefon='+905051112233',
        )
        conv_student = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            contact_phone='+905321112233',
            contact_type='OGRENCI',
            ogrenci=self.student_a,
        )
        conv_veli = Conversation.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            contact_phone='+905051112233',
            contact_type='VELI',
            ogrenci=self.student_a,
            veli=veli,
        )

        camp = OutboundCampaign.objects.create(
            kurum=self.kurum,
            sube=self.sube_a,
            title='Sınav bilgisi — 345 TYT Türkiye Geneli Denemesi',
            status='COMPLETED',
        )
        # Aynı kampanya hem öğrenciye hem veliye gitmiş -> öğrenci kopyası kalmalı, tekilleşmeli
        CommMessage.objects.create(
            conversation=conv_student,
            campaign=camp,
            direction='OUTBOUND',
            status='READ',
            source_module='sinav',
            body='*Sınav Bilgilendirmesi*\n\nSevgili Öğrencimiz,\n📝 *Sınav:* 345 TYT',
        )
        CommMessage.objects.create(
            conversation=conv_veli,
            campaign=camp,
            direction='OUTBOUND',
            status='READ',
            source_module='sinav',
            body='Değerli Velimiz,\n📝 *Sınav:* 345 TYT',
        )
        # Ödev bildirimi yalnızca veli hattına gitmiş (öğrenci telefonu olmayan senaryo) -> görünmeli
        CommMessage.objects.create(
            conversation=conv_veli,
            direction='OUTBOUND',
            status='DELIVERED',
            source_module='odev',
            source_ref_id='hw-42:veli',
            body='📚 Değerli Velimiz,\n*Kasım 4. Hafta Ödevi* hazırlanmıştır.',
        )
        # Muhasebe / ödeme mesajı -> kesinlikle gizlenmeli!
        CommMessage.objects.create(
            conversation=conv_veli,
            direction='OUTBOUND',
            status='DELIVERED',
            source_module='odeme',
            body='Sayın Rikap Kaya, ödemenize ait Tahsilat Makbuzu ektedir.\n3K Kampüs/Muhasebe Birimi',
        )

        client_a = self._logged_in_client(self.user_a)
        res = client_a.get('/api/student/announcements/')
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        items = data['items']

        # Web duyurusu + tekilleştirilmiş sınav mesajı + ödev mesajı = 3 kayıt (ödeme mesajı yok!)
        self.assertEqual(len(items), 3)
        self.assertEqual(data['unread_count'], 3)

        all_contents = ' '.join(it['content'] for it in items)
        self.assertNotIn('<p>', all_contents)
        self.assertNotIn('</p>', all_contents)
        self.assertNotIn('Tahsilat Makbuzu', all_contents)

        sinav_items = [it for it in items if it['category'] == 'sinav']
        self.assertEqual(len(sinav_items), 1)
        self.assertIn('Sevgili Öğrencimiz', sinav_items[0]['content'])

        # Tek bir mesajı `item_key` ile okundu işaretleme
        single_res = client_a.post(
            '/api/student/announcements/read/',
            data=json.dumps({'ids': [sinav_items[0]['item_key']]}),
            content_type='application/json',
        )
        self.assertEqual(single_res.status_code, 200)
        self.assertEqual(single_res.json()['data']['unread_count'], 2)

        # Tümünü okundu işaretleme
        all_res = client_a.post(
            '/api/student/announcements/read/',
            data='{}',
            content_type='application/json',
        )
        self.assertEqual(all_res.json()['data']['unread_count'], 0)

    def test_exam_overview_separates_parent_and_child_sections_and_filters_out_of_track(self):
        """
        Sayısal öğrencide TYT ve AYT birlikte bulunduğunda:
        - `available_types` sınav sayılarını döndürmeli ve `recommended_type` son sınav türünü önermeli.
        - AYT içinde üst bölüm `Matematik (40)` (`grup:Matematik`) ile alt branş `Matematik (30)` (`ders:Matematik`)
          birbirinden ayrılmalı; alan dışı çözülmemiş `Türk Dili ve Edebiyatı` / `Felsefe (Seçmeli)` `alana_dahil=False` olmalı.
        """
        say_alan, _ = Alan.objects.get_or_create(
            kurum=self.kurum, sube=self.sube_a, kod='SAYISAL', defaults={'ad': 'Sayısal'},
        )
        kayit = OgrenciKayit.objects.get(ogrenci=self.student_a, egitim_yili=self.yil)
        kayit.alan = say_alan
        kayit.save(update_fields=['alan'])

        today = timezone.localtime(timezone.now()).date()
        tyt_exam = Exam.objects.create(
            name='345 TYT Deneme',
            exam_type='YKS_TYT',
            status='COMPLETED',
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.yil,
            exam_date=today - timedelta(days=5),
            is_active=True,
        )
        tyt_sess = ExamSession.objects.create(exam=tyt_exam, status='COMPLETED')
        StudentAnswer.objects.create(
            session=tyt_sess,
            student=self.student_a,
            total_correct=102,
            total_wrong=8,
            total_empty=10,
            total_net=100.0,
            is_processed=True,
        )

        ayt_exam = Exam.objects.create(
            name='Çap AYT Türkiye Geneli',
            exam_type='YKS_AYT',
            status='COMPLETED',
            kurum=self.kurum,
            sube=self.sube_a,
            egitim_yili=self.yil,
            exam_date=today - timedelta(days=1),
            is_active=True,
        )
        sec_mat_group = ExamSection.objects.create(
            exam=ayt_exam, name='Matematik', order=1,
            question_start=1, question_end=40, question_count=40, is_sub_section=False,
        )
        sec_mat_sub = ExamSection.objects.create(
            exam=ayt_exam, name='Matematik', order=2,
            question_start=1, question_end=30, question_count=30,
            is_sub_section=True, parent_section=sec_mat_group,
        )
        sec_geo_sub = ExamSection.objects.create(
            exam=ayt_exam, name='Geometri', order=3,
            question_start=31, question_end=40, question_count=10,
            is_sub_section=True, parent_section=sec_mat_group,
        )
        sec_edeb = ExamSection.objects.create(
            exam=ayt_exam, name='Türk Dili ve Edebiyatı', order=4,
            question_start=41, question_end=64, question_count=24, is_sub_section=False,
        )
        sec_fel_opt = ExamSection.objects.create(
            exam=ayt_exam, name='Felsefe (Seçmeli)', order=5,
            question_start=65, question_end=70, question_count=6, is_sub_section=False,
        )

        ayt_sess = ExamSession.objects.create(exam=ayt_exam, status='COMPLETED')
        ayt_ans = StudentAnswer.objects.create(
            session=ayt_sess,
            student=self.student_a,
            total_correct=38,
            total_wrong=4,
            total_empty=38,
            total_net=37.0,
            is_processed=True,
        )
        StudentSectionScore.objects.bulk_create([
            StudentSectionScore(student_answer=ayt_ans, section=sec_mat_group, correct=38, wrong=4, empty=0, net=37.0),
            StudentSectionScore(student_answer=ayt_ans, section=sec_mat_sub, correct=29, wrong=4, empty=0, net=28.0),
            StudentSectionScore(student_answer=ayt_ans, section=sec_geo_sub, correct=9, wrong=0, empty=1, net=9.0),
            StudentSectionScore(student_answer=ayt_ans, section=sec_edeb, correct=0, wrong=0, empty=24, net=0.0),
            StudentSectionScore(student_answer=ayt_ans, section=sec_fel_opt, correct=0, wrong=0, empty=6, net=0.0),
        ])

        client_a = self._logged_in_client(self.user_a)
        overview = client_a.get('/api/student/exams/').json()['data']
        self.assertEqual(overview['recommended_type'], 'YKS_AYT')
        type_map = {t['code']: t for t in overview['available_types']}
        self.assertEqual(type_map['YKS_TYT']['count'], 1)
        self.assertEqual(type_map['YKS_AYT']['count'], 1)

        # KPI rekor ve ortalama son sınav türü (`YKS_AYT` -> 37.0) bazında hesaplanmalı, TYT 100 ile karışmamalı
        self.assertEqual(overview['kpi']['kpi_type_label'], 'AYT')
        self.assertEqual(overview['kpi']['personal_best_net'], 37.0)

        ayt_item = next(e for e in overview['exams'] if e['exam_id'] == ayt_exam.id)
        by_key = {s['metric_key']: s for s in ayt_item['sections']}
        self.assertEqual(by_key['grup:Matematik']['net'], 37.0)
        self.assertEqual(by_key['ders:Matematik']['net'], 28.0)
        self.assertEqual(by_key['ders:Geometri']['net'], 9.0)
        self.assertFalse(by_key['ders:Türk Dili ve Edebiyatı']['alana_dahil'])
        self.assertFalse(by_key['ders:Felsefe (Seçmeli)']['alana_dahil'])

    def test_bootstrap_and_home_avoid_katsayi_n_plus_1_and_match_homework_summary(self):
        """
        Açılışta `/bootstrap/` ve `/home/` uçları çoklu sınav varken `OlcmeKatsayiSeti`
        N+1 fırtınası üretmemeli; hafif `get_student_assignments_summary` sonucu
        `list_student_assignments()['summary']` ile birebir aynı olmalıdır.
        """
        from django.db import connection
        from django.test import RequestFactory
        from django.test.utils import CaptureQueriesContext

        from apps.coaching.assignment_manual.models import AssignmentLesson, AssignmentTask
        from apps.student_portal.auth import resolve_student_scope
        from apps.student_portal.services.homework_service import (
            get_student_assignments_summary,
            list_student_assignments,
        )

        today = timezone.localtime(timezone.now()).date()
        year = resolve_puan_yili(None)
        for idx in range(5):
            ex = Exam.objects.create(
                name=f'TYT Seri {idx + 1}',
                exam_type='YKS_TYT',
                status='COMPLETED',
                kurum=self.kurum,
                sube=self.sube_a,
                egitim_yili=self.yil,
                exam_date=today - timedelta(days=20 - idx * 3),
                is_active=True,
            )
            sess = ExamSession.objects.create(exam=ex, status='COMPLETED')
            ans = StudentAnswer.objects.create(
                session=sess,
                student=self.student_a,
                total_correct=70 + idx,
                total_wrong=10,
                total_empty=40 - idx,
                total_net=67.5 + idx,
                is_processed=True,
            )
            StudentStoredScore.objects.create(
                student_answer=ans,
                by_year={
                    str(year): {
                        'puan': 320.0 + idx * 5,
                        'kurum_ici_sira': 5 - idx,
                        'toplam_ogrenci': 40,
                        'scoring_version': 3,
                    }
                },
            )

        now = timezone.now()
        hw_active = ManualAssignment.objects.create(
            student=self.student_a,
            title='Haftalık Matematik Ödevi',
            status=ManualAssignment.Status.ASSIGNED,
            due_date=now + timedelta(days=2),
            is_active=True,
        )
        lb1 = AssignmentLesson.objects.create(assignment=hw_active, topic_name='Türev')
        t1 = AssignmentTask.objects.create(
            lesson_block=lb1, title='Test 1', actual_duration_minutes=25,
        )
        AssignmentTask.objects.create(
            lesson_block=lb1,
            title='Test 2',
            completion_status=AssignmentTask.CompletionStatus.DONE,
            actual_duration_minutes=15,
        )
        hw_done = ManualAssignment.objects.create(
            student=self.student_a,
            title='Geçen Hafta Fizik',
            status=ManualAssignment.Status.COMPLETED,
            due_date=now - timedelta(days=3),
            completed_date=now - timedelta(days=3),
            completion_percent=100,
            is_active=True,
        )
        lb2 = AssignmentLesson.objects.create(assignment=hw_done, topic_name='Optik')
        AssignmentTask.objects.create(
            lesson_block=lb2,
            title='Test A',
            completion_status=AssignmentTask.CompletionStatus.DONE,
            actual_duration_minutes=30,
        )

        # Öğrencinin hazırladığı bir görevi işaretle ve summary birebirliğini doğrula
        acct = self.student_a.portal_account
        acct.preferences = {**(acct.preferences or {}), 'prepared_task_ids': [t1.id]}
        acct.save(update_fields=['preferences'])

        rf = RequestFactory()
        req = rf.get('/api/student/home/')
        req.user = self.user_a
        scope = resolve_student_scope(req)
        self.assertEqual(
            get_student_assignments_summary(scope),
            list_student_assignments(scope)['summary'],
        )

        client_a = self._logged_in_client(self.user_a)
        with CaptureQueriesContext(connection) as boot_q:
            boot_res = client_a.get('/api/student/bootstrap/')
        self.assertEqual(boot_res.status_code, 200)
        katsayi_boot = [q['sql'] for q in boot_q if 'olcmekatsayiseti' in q['sql'].lower()]
        self.assertEqual(katsayi_boot, [])

        with CaptureQueriesContext(connection) as home_q:
            home_res = client_a.get('/api/student/home/')
        self.assertEqual(home_res.status_code, 200)
        katsayi_home = [q['sql'] for q in home_q if 'olcmekatsayiseti' in q['sql'].lower()]
        self.assertEqual(katsayi_home, [])
        self.assertLess(len(home_q), 90)
        self.assertEqual(home_res.json()['data']['homework_summary'], list_student_assignments(scope)['summary'])

    def test_calibrated_catalog_branch_rest_day_anti_gaming_and_league_divisions(self):
        """
        Kalibre edilen Başarı Merkezi ve Rekabet sisteminin çekirdek sözleşmeleri:
        1) Şube bazlı haftalık tatil günü varsayılan 0 (Pazartesi) olup şube değiştirince
           seri koruması ve `campus_rhythm` yeni tatil gününe göre uyarlanır.
        2) ÖSYM tam net (120/120 TYT, 14/14 AYT Fizik, 80/80 AYT SAY) ve 100 deneme maratonu
           katalogda yer alır; 4 mevsimlik pasaport döner.
        3) Günlük 540 dk (9 saat) anti-gaming tavanı haftalık odak ligini korur.
        4) Alan Ligi klasman (`division`) ve KVKK uyumlu `weekly_stars` kartlarını döndürür.
        """
        from apps.sube.serialize import serialize_sube
        from apps.student_portal.services.study_service import _compute_global_streak

        # Öğrenciye Sayısal alanı tanımla (hem AYT SAY tam net zincirleri hem Alan Ligi için)
        alan_say, _ = Alan.objects.get_or_create(
            kurum=self.kurum, sube=self.sube_a, kod='SAY', defaults={'ad': 'Sayısal'},
        )
        OgrenciKayit.objects.filter(ogrenci=self.student_a, aktif_mi=True).update(alan=alan_say)

        # 1) Şube tatil günü varsayılanı Pazartesi (0) olmalı ve serileştirilmeli
        self.assertEqual(self.sube_a.haftalik_tatil_gunu, 0)
        self.assertEqual(serialize_sube(self.sube_a)['haftalik_tatil_gunu'], 0)

        # Pazartesi atlanan seri testi (Salı = referans gün, Pazar + Cumartesi %100, Pazartesi eksik blok)
        tuesday = date(2026, 12, 15)  # weekday() == 1 (Salı); 2026-12-14 == Pazartesi (0)
        w_start = date(2026, 12, 7)
        prog_prev = WeeklyProgram.objects.create(
            student=self.student_a, coach=self.coach_user,
            week_start=w_start, week_end=w_start + timedelta(days=6),
        )
        for d in (date(2026, 12, 12), date(2026, 12, 13)):
            pd = ProgramDay.objects.create(
                program=prog_prev, weekday=d.weekday(), day_date=d,
                total_block_count=1, completion_percent=100,
            )
            ProgramBlock.objects.create(day=pd, order=1, title='Etüt', is_completed=True)

        prog_curr = WeeklyProgram.objects.create(
            student=self.student_a, coach=self.coach_user,
            week_start=date(2026, 12, 14), week_end=date(2026, 12, 20),
        )
        # Pazartesi (tatil günü): tamamlanmamış blok
        pd_mon = ProgramDay.objects.create(
            program=prog_curr, weekday=0, day_date=date(2026, 12, 14),
            total_block_count=1, completion_percent=0,
        )
        ProgramBlock.objects.create(day=pd_mon, order=1, title='Opsiyonel Tekrar', is_completed=False)
        # Salı: %100 tamamlandı
        pd_tue = ProgramDay.objects.create(
            program=prog_curr, weekday=1, day_date=tuesday,
            total_block_count=1, completion_percent=100,
        )
        ProgramBlock.objects.create(day=pd_tue, order=1, title='Etüt', is_completed=True)

        # Tatil günü Pazartesi (0) + 0 freeze ile seri 3 olmalı
        self.assertEqual(
            _compute_global_streak(self.student_a.id, tuesday, rest_weekday=0, monthly_freeze_allowance=0),
            3,
        )
        # Tatil günü Pazar (6) yapılırsa Pazartesi korunmaz ve 0 freeze ile seri 1'e düşer
        self.assertEqual(
            _compute_global_streak(self.student_a.id, tuesday, rest_weekday=6, monthly_freeze_allowance=0),
            1,
        )
        # Ancak 1 aylık Seri Kalkanı (freeze) ile Pazar tatilli şubede de kopmadan 3 olarak korunur
        self.assertEqual(
            _compute_global_streak(self.student_a.id, tuesday, rest_weekday=6, monthly_freeze_allowance=1),
            3,
        )

        # 2) Anti-gaming günlük 540 dk (9 saat) tavanı + tam net sınav
        today = timezone.localtime(timezone.now()).date()
        this_monday = today - timedelta(days=today.weekday())
        prog_today, _ = WeeklyProgram.objects.get_or_create(
            student=self.student_a,
            week_start=this_monday,
            defaults={
                'coach': self.coach_user,
                'week_end': this_monday + timedelta(days=6),
            },
        )
        pd_today, _ = ProgramDay.objects.get_or_create(
            program=prog_today,
            weekday=today.weekday(),
            defaults={'day_date': today},
        )
        ProgramBlock.objects.create(
            day=pd_today, order=99, title='Aşırı Süre Testi',
            actual_duration=800, question_count=120, is_completed=True,
        )

        # 3) Şubeyi Çarşamba (2) tatilli yap ve API yanıtında campus_rhythm'in güncellendiğini gör
        self.sube_a.haftalik_tatil_gunu = 2
        self.sube_a.save(update_fields=['haftalik_tatil_gunu'])

        client_a = self._logged_in_client(self.user_a)
        ach_res = client_a.get('/api/student/achievements/')
        self.assertEqual(ach_res.status_code, 200)
        ach = ach_res.json()['data']
        self.assertEqual(ach['campus_rhythm']['rest_weekday'], 2)
        self.assertEqual(ach['campus_rhythm']['rest_weekday_label'], 'Çarşamba')
        self.assertEqual(ach['campus_rhythm']['daily_focus_cap_minutes'], 540)
        self.assertEqual(ach['exam_marathon']['target'], 100)
        self.assertEqual(len(ach['season_passport']), 4)
        self.assertGreaterEqual(len(ach['subject_tags']), 5)

        badge_codes = {b['code'] for b in ach['badges']}
        for expected_code in ('TYT_NET_120', 'AYT_FIZIK_14', 'AYT_SAY_80', 'DENEME_100', 'ODAK_120000', 'DERIN_ODAK_540'):
            self.assertIn(expected_code, badge_codes)

        # Haftalık odak liginde 800 dk tek gün -> 540 dk tavanına çekilmeli
        lb = ach['leaderboard']
        self.assertEqual(lb['daily_cap_minutes'], 540)
        self.assertEqual(lb['my_weekly_focus_minutes'], 540)

        # 4) Alan Ligi klasman & haftanın/ayın yıldızları (KVKK maskeli)
        ex = Exam.objects.create(
            name='Klasman TYT', exam_type='YKS_TYT', status='COMPLETED',
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.yil,
            exam_date=today, is_active=True,
        )
        sess = ExamSession.objects.create(exam=ex, status='COMPLETED')
        StudentAnswer.objects.create(
            session=sess, student=self.student_a,
            total_correct=100, total_wrong=4, total_empty=16, total_net=99.0, is_processed=True,
        )
        league_res = client_a.get('/api/student/achievements/area-league/')
        self.assertEqual(league_res.status_code, 200)
        league = league_res.json()['data']
        self.assertIn('division', league)
        self.assertIn(league['division']['code'], ('bronz', 'gumus', 'altin', 'elmas', 'sampiyonlar'))
        self.assertIn(league['division']['zone'], ('promotion', 'safe', 'demotion'))
        self.assertGreaterEqual(len(league['weekly_stars']), 1)
        self.assertEqual(league['weekly_stars'][0]['code'], 'overall_leader')

    def test_schedule_resolves_classroom_specific_active_schedule_version(self):
        """
        Aynı dönemde farklı sınıflar/gruplar için birden fazla aktif `ScheduleVersion`
        bulunduğunda (ör. Mezun Grup + daha sonra açılan 11. Sınıf), takvim yalnızca
        öğrencinin kendi sınıfında aktif dolu hücresi olan en güncel versiyonu seçmeli
        ve pasif (is_active=False) versiyonları dikkate almamalıdır.
        """
        from apps.academic.domain.program_grid_cell import CellStatus, ProgramGridCell
        from apps.academic.domain.schedule_template import ScheduleTemplate
        from apps.academic.domain.schedule_version import ScheduleVersion
        from apps.academic.domain.student_class_placement import StudentClassPlacement
        from apps.academic.domain.timeslot import SlotType, TimeSlot
        from apps.academic.domain.weekly_cycle import WeeklyCycle
        from apps.academic.domain.weekly_day import DayOfWeek, WeeklyDay
        from apps.egitim_tanimlari.models import Ders, SinifSeviyesi
        from apps.sinif.domain.models import Sinif
        from apps.term.domain.models import Term

        seviye = SinifSeviyesi.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Mezun', kod='MZN', aktif_mi=True,
        )
        sinif_mezun = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.yil,
            ad='M_SAY/LOCA 5', sinif_seviyesi=seviye, aktif_mi=True,
        )
        sinif_11 = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.yil,
            ad='11/LOCA 1', sinif_seviyesi=seviye, aktif_mi=True,
        )
        ders_mat = Ders.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Matematik-2', kod='MAT2', aktif_mi=True,
        )
        ders_fiz = Ders.objects.create(
            kurum=self.kurum, sube=self.sube_a, ad='Fizik-2', kod='FIZ2', aktif_mi=True,
        )
        today = timezone.localdate()
        term = Term.objects.create(
            kurum=self.kurum, sube=self.sube_a, egitim_yili=self.yil,
            name='2026-2027 Dönem', code='D26',
            start_date=today - timedelta(days=30),
            end_date=today + timedelta(days=180),
            is_active=True,
        )
        StudentClassPlacement.objects.create(
            academic_year=self.yil, term=term, student=self.student_a,
            classroom=sinif_mezun, is_active=True,
        )

        tpl = ScheduleTemplate.objects.create(kurum=self.kurum, sube=self.sube_a, name='Şablon')
        cycle = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube_a, schedule_template=tpl, name='Haftalık', is_active=True,
        )
        wd_tue = WeeklyDay.objects.create(
            weekly_cycle=cycle, day_of_week=DayOfWeek.TUESDAY, name='Salı', order=2, is_active=True,
        )
        slot_1 = TimeSlot.objects.create(
            schedule_template=tpl, name='1. Ders',
            start_time=time(9, 0), end_time=time(9, 40),
            order=1, slot_type=SlotType.LESSON, is_active=True,
        )

        # 1) Önce oluşturulan Mezun Grup aktif versiyonu (student_a'nın sınıfı burada!)
        ver_mezun = ScheduleVersion.objects.create(
            egitim_yili=self.yil, term=term, schedule_template=tpl, weekly_cycle=cycle,
            name='Mezun Grup', is_active=True,
        )
        ProgramGridCell.objects.create(
            schedule_template=tpl, weekly_cycle=cycle, schedule_version=ver_mezun,
            weekly_day=wd_tue, timeslot=slot_1, sinif=sinif_mezun,
            ders=ders_mat, ogretmen=self.coach_personel,
            status=CellStatus.FILLED, is_active=True,
        )

        # 2) Daha sonra oluşturulan başka grup (11. Sınıf) aktif versiyonu (kendi WeeklyCycle'ı ile)
        cycle_11 = WeeklyCycle.objects.create(
            kurum=self.kurum, sube=self.sube_a, schedule_template=tpl, name='11. Sınıf Takvimi', is_active=True,
        )
        wd_tue_11 = WeeklyDay.objects.create(
            weekly_cycle=cycle_11, day_of_week=DayOfWeek.TUESDAY, name='Salı', order=2, is_active=True,
        )
        ver_11 = ScheduleVersion.objects.create(
            egitim_yili=self.yil, term=term, schedule_template=tpl, weekly_cycle=cycle_11,
            name='11. Sınıf', is_active=True,
        )
        ProgramGridCell.objects.create(
            schedule_template=tpl, weekly_cycle=cycle_11, schedule_version=ver_11,
            weekly_day=wd_tue_11, timeslot=slot_1, sinif=sinif_11,
            ders=ders_fiz, ogretmen=self.coach_personel,
            status=CellStatus.FILLED, is_active=True,
        )

        # 3) Daha da sonra oluşturulan ancak PASİF arşiv versiyonu (sinif_mezun içerse de seçilmemeli)
        ver_inactive = ScheduleVersion.objects.create(
            egitim_yili=self.yil, term=term, schedule_template=tpl, weekly_cycle=cycle,
            name='Mezun Arşiv', is_active=False,
        )
        ProgramGridCell.objects.create(
            schedule_template=tpl, weekly_cycle=cycle, schedule_version=ver_inactive,
            weekly_day=wd_tue, timeslot=slot_1, sinif=sinif_mezun,
            ders=ders_fiz, ogretmen=self.coach_personel,
            status=CellStatus.FILLED, is_active=True,
        )

        # İçinde bir Salı günü bulunan hafta aralığıyla takvimi sorgula
        monday = today - timedelta(days=today.weekday())
        sunday = monday + timedelta(days=6)
        res = self._logged_in_client(self.user_a).get(
            f'/api/student/schedule/?start={monday.isoformat()}&end={sunday.isoformat()}'
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()['data']
        self.assertEqual(data['schedule_version_number'], ver_mezun.id)
        group_lessons = [
            item
            for day in data['days']
            for item in day['items']
            if item['kind'] == 'group_lesson'
        ]
        self.assertEqual(len(group_lessons), 1)
        self.assertEqual(group_lessons[0]['title'], 'Matematik-2')
        self.assertEqual(group_lessons[0]['start_time'], '09:00')

    def test_announcements_clean_titles_dedupe_cross_campaign_veli_and_extract_highlights(self):
        """
        1) Dahili kampanya hedef kitle filtreleri ('Tüm öğrenciler + veliler ... −6 çıkarıldı'),
           cümle içi küçük harfli kalın vurgular ('derslere alınmayacaktır.') ve anlamsız
           hash dosya adları ('bq2lpjgc1a2.pdf') başlık olarak sızmamalıdır.
        2) Farklı kampanyalarla yakın saatte hem öğrenciye hem veliye gönderilen aynı duyurunun
           veli kopyası ('Değerli Velilerimiz...') otomatik elenmelidir.
        3) Sınav ve ödev mesajlarından yapısal `highlights` bilgi çipleri çıkarılmalıdır.
        """
        from apps.communication.domain.models import Conversation, Message as CommMessage, OutboundCampaign
        from apps.ogrenci.domain.models import OgrenciVeli

        veli = OgrenciVeli.objects.create(
            ogrenci=self.student_a, ad='Ali', soyad='Kaya', veli_turu='baba', telefon='+905059998877',
        )
        conv_stu = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube_a, contact_phone='+905329998877',
            contact_type='OGRENCI', ogrenci=self.student_a,
        )
        conv_vel = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube_a, contact_phone='+905059998877',
            contact_type='VELI', ogrenci=self.student_a, veli=veli,
        )

        # 1) Aynı duyuru farklı kampanya ID'leriyle hem öğrenciye hem veliye gitmiş
        camp_stu = OutboundCampaign.objects.create(
            kurum=self.kurum, sube=self.sube_a,
            title='Öğrenciler · Sınıf: Mezun', status='COMPLETED',
        )
        camp_vel = OutboundCampaign.objects.create(
            kurum=self.kurum, sube=self.sube_a,
            title='Veliler · Sınıf: Mezun', status='COMPLETED',
        )
        CommMessage.objects.create(
            conversation=conv_stu, campaign=camp_stu, direction='OUTBOUND', status='READ',
            source_module='campaign',
            body='*DUYURU:*\nSevgili Öğrencilerimiz, Son dönemde ders ve kütüphane oturumlarına geç kalmaların artması nedeniyle yarından itibaren *derslere ve kütüphane oturumlarına alınmayacaktır.*',
        )
        CommMessage.objects.create(
            conversation=conv_vel, campaign=camp_vel, direction='OUTBOUND', status='READ',
            source_module='campaign',
            body='*DUYURU:*\nDeğerli Velilerimiz, Son dönemde ders ve kütüphane oturumlarına geç kalma durumlarının artması nedeniyle yarından itibaren öğrencilerimiz derslere ve kütüphane oturumlarına alınmayacaktır.\n*3K Kampüs*',
        )

        # 2) Dahili hedef kitle filtresi başlıklı kampanya
        camp_internal = OutboundCampaign.objects.create(
            kurum=self.kurum, sube=self.sube_a,
            title='Tüm öğrenciler + veliler + personeller −6 çıkarıldı', status='COMPLETED',
        )
        CommMessage.objects.create(
            conversation=conv_stu, campaign=camp_internal, direction='OUTBOUND', status='READ',
            source_module='campaign',
            body='*DUYURU:*\nDeğerli Öğrencilerimiz, Yoğun kar yağışı nedeniyle eğitim faaliyetlerine bir gün ara verilmiştir.\n*3K Kampüs*',
        )

        # 3) Sınav + Ödev mesajları (yapısal highlights ve temiz ödev başlığı)
        CommMessage.objects.create(
            conversation=conv_stu, direction='OUTBOUND', status='READ',
            source_module='sinav',
            body='*Sınav Bilgilendirmesi*\n\n📝 *Sınav:* Barış AYT Türkiye Geneli\n📅 *Tarih:* 13.12.2026\n🕐 *Başlama:* 10:15\n🕐 *Bitiş:* 13:15\n🏫 *Salon:* 3K Vizyon\n💺 *Sıra No:* 50',
        )
        CommMessage.objects.create(
            conversation=conv_stu, direction='OUTBOUND', status='READ',
            source_module='odev',
            body='📊 **Sevgili Öğrencimiz,**\n📝 **5. Hafta Ödev Kontrol Raporun** hazırlanmıştır.\n📅 Teslim Tarihi: 18.12.2026',
        )

        res = self._logged_in_client(self.user_a).get('/api/student/announcements/')
        self.assertEqual(res.status_code, 200)
        items = res.json()['data']['items']
        # 5 mesajdan veli kopyası elenerek 4 kayıt kalmalı
        self.assertEqual(len(items), 4)

        titles = [it['title'] for it in items]
        for bad in ('derslere ve kütüphane oturumlarına alınmayacaktır.', '3K Kampüs', 'Tüm öğrenciler + veliler + personeller −6 çıkarıldı'):
            self.assertNotIn(bad, titles)
        self.assertTrue(any('5. Hafta Ödev Kontrol Raporu' in t for t in titles))
        self.assertFalse(any('Sevgili Öğrencimiz' in t for t in titles))

        sinav_item = next(it for it in items if it['category'] == 'sinav')
        hl_texts = [h['text'] for h in sinav_item['highlights']]
        self.assertIn('13.12.2026', hl_texts)
        self.assertIn('10:15–13:15', hl_texts)
        self.assertIn('3K Vizyon', hl_texts)
        self.assertIn('Sıra #50', hl_texts)

    def test_webpush_rfc8291_rfc8292_crypto_endpoints_isolation_and_410_cleanup(self):
        """
        PWA Web Push uçtan uca doğrulaması:
        1) RFC 8291 (`aes128gcm`) şifrelemesi alıcı özel anahtarıyla birebir çözülür.
        2) RFC 8292 (VAPID ES256) JWT imzası genel anahtarla kriptografik olarak doğrulanır.
        3) Abone ol / durum / kategori tercihleri / test bildirimi / çıkışta silme ve
           öğrenciler arası izolasyon + HTTP 410 otomatik pasifleştirme çalışır.
        """
        import json
        import os
        import struct
        from io import BytesIO
        from unittest.mock import patch
        from urllib.error import HTTPError

        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM

        from apps.student_portal.models import StudentPushSubscription
        from apps.student_portal.services.push_service import (
            _b64url_decode,
            _b64url_encode,
            _hkdf_expand,
            _hkdf_extract,
            build_vapid_authorization,
            encrypt_webpush_payload,
            get_or_create_vapid_keys,
        )

        # 1) Alıcı (tarayıcı) P-256 anahtar çifti ve auth sırrı üret
        ua_priv = ec.generate_private_key(ec.SECP256R1())
        ua_pub_bytes = ua_priv.public_key().public_bytes(
            encoding=serialization.Encoding.X962,
            format=serialization.PublicFormat.UncompressedPoint,
        )
        auth_secret = os.urandom(16)
        p256dh_b64 = _b64url_encode(ua_pub_bytes)
        auth_b64 = _b64url_encode(auth_secret)

        # 2) RFC 8291 şifreleme -> bağımsız alıcı çözme doğrulaması
        plain_obj = {'title': '3K Kampüs', 'body': 'Deneme sonucun açıklandı!', 'url': '/ogrenci/sinavlar'}
        plain_bytes = json.dumps(plain_obj, ensure_ascii=False).encode('utf-8')
        encrypted = encrypt_webpush_payload(plain_bytes, p256dh_b64, auth_b64)

        salt = encrypted[:16]
        rs = struct.unpack('!I', encrypted[16:20])[0]
        idlen = encrypted[20]
        self.assertEqual(rs, 4096)
        self.assertEqual(idlen, 65)
        as_pub_bytes = encrypted[21:21 + idlen]
        ciphertext = encrypted[21 + idlen:]

        as_pub = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), as_pub_bytes)
        ecdh_secret = ua_priv.exchange(ec.ECDH(), as_pub)
        prk_key = _hkdf_extract(auth_secret, ecdh_secret)
        ikm = _hkdf_expand(prk_key, b'WebPush: info\x00' + ua_pub_bytes + as_pub_bytes, 32)
        prk = _hkdf_extract(salt, ikm)
        cek = _hkdf_expand(prk, b'Content-Encoding: aes128gcm\x00', 16)
        nonce = _hkdf_expand(prk, b'Content-Encoding: nonce\x00', 12)
        decrypted = AESGCM(cek).decrypt(nonce, ciphertext, None)
        self.assertTrue(decrypted.endswith(b'\x02'))
        self.assertEqual(json.loads(decrypted[:-1].decode('utf-8')), plain_obj)

        # 3) RFC 8292 VAPID ES256 JWT imza doğrulaması
        pub_b64, priv_key, subject = get_or_create_vapid_keys()
        endpoint = 'https://fcm.googleapis.com/fcm/send/test-token-3k-kampus'
        auth_header = build_vapid_authorization(endpoint, priv_key, pub_b64, subject)
        self.assertTrue(auth_header.startswith('vapid t='))
        jwt_part = auth_header.split('vapid t=', 1)[1].split(', k=', 1)[0]
        h_b64, p_b64, sig_b64 = jwt_part.split('.')
        raw_sig = _b64url_decode(sig_b64)
        self.assertEqual(len(raw_sig), 64)
        der_sig = encode_dss_signature(int.from_bytes(raw_sig[:32], 'big'), int.from_bytes(raw_sig[32:], 'big'))
        pub_obj = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), _b64url_decode(pub_b64))
        pub_obj.verify(der_sig, f'{h_b64}.{p_b64}'.encode('ascii'), ec.ECDSA(hashes.SHA256()))

        # 4) API akışı: status -> subscribe -> preferences -> isolation -> test push -> 410 cleanup
        client_a = self._logged_in_client(self.user_a)
        client_b = self._logged_in_client(self.user_b)

        st_res = client_a.get('/api/student/push/status/')
        self.assertEqual(st_res.status_code, 200)
        st = st_res.json()['data']
        self.assertEqual(st['vapid_public_key'], pub_b64)
        self.assertEqual(st['active_device_count'], 0)
        self.assertTrue(st['categories']['coach_chat'])

        sub_res = client_a.post(
            '/api/student/push/subscribe/',
            data=json.dumps({
                'endpoint': endpoint,
                'keys': {'p256dh': p256dh_b64, 'auth': auth_b64},
                'device_label': 'iPad (Uygulama)',
            }),
            content_type='application/json',
        )
        self.assertEqual(sub_res.status_code, 200)
        sub_data = sub_res.json()['data']
        self.assertEqual(sub_data['active_device_count'], 1)
        sub_id = sub_data['subscriptions'][0]['id']

        # Öğrenci B, Öğrenci A'nın aboneliğini silememeli
        client_b.post(
            '/api/student/push/unsubscribe/',
            data=json.dumps({'subscription_id': sub_id}),
            content_type='application/json',
        )
        self.assertTrue(StudentPushSubscription.objects.filter(pk=sub_id, is_active=True).exists())

        # Kategori tercihi güncelleme
        pref_res = client_a.patch(
            '/api/student/push/preferences/',
            data=json.dumps({'categories': {'coach_chat': False}}),
            content_type='application/json',
        )
        self.assertEqual(pref_res.status_code, 200)
        self.assertFalse(pref_res.json()['data']['categories']['coach_chat'])
        self.assertTrue(pref_res.json()['data']['categories']['exam'])

        # Başarılı Test Push
        class _FakeResp:
            status = 201
            def __enter__(self): return self
            def __exit__(self, *args): return False

        with patch('apps.student_portal.services.push_service.urlopen', return_value=_FakeResp()) as m_open:
            test_res = client_a.post('/api/student/push/test/', data='{}', content_type='application/json')
            self.assertEqual(test_res.status_code, 200)
            self.assertEqual(test_res.json()['data']['sent_count'], 1)
            self.assertEqual(m_open.call_count, 1)

        # HTTP 410 Gone gelince abonelik otomatik pasifleştirilmeli
        gone_err = HTTPError(endpoint, 410, 'Gone', hdrs=None, fp=BytesIO(b''))
        with patch('apps.student_portal.services.push_service.urlopen', side_effect=gone_err):
            gone_res = client_a.post('/api/student/push/test/', data='{}', content_type='application/json')
            self.assertEqual(gone_res.status_code, 200)
            self.assertEqual(gone_res.json()['data']['failed_count'], 1)
            self.assertFalse(StudentPushSubscription.objects.get(pk=sub_id).is_active)









