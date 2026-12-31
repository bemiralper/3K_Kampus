"""MOD 2 denetim regresyon testleri — akademik yoklama, otomasyon, analiz, PDF."""
from datetime import date, time, timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from apps.academic.application.attendance_automation import normalize_schedule
from apps.academic.domain.class_period_attendance import (
    ClassPeriodAttendanceSession,
    ClassPeriodCode,
)
from apps.academic.domain.lesson_attendance import StudentAttendanceStatus
from apps.academic.domain.student_class_placement import StudentClassPlacement
from apps.academic.services.class_period_attendance_service import (
    get_or_build_period_roster,
    save_period_attendance,
)
from apps.academic.services.lesson_session_service import LessonSessionError
from apps.coaching.services.attendance_analytics import _last_notification_map
from apps.coaching.services.attendance_calendar_pdf import _extended_counts
from apps.communication.domain.models import Conversation, Message, MessageDirection, MessageStatus
from apps.egitim_tanimlari.models import SinifSeviyesi
from apps.egitim_yili.domain.models import EgitimYili
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.sinif.domain.models import Sinif
from apps.sube.domain.models import Sube
from apps.term.domain.models import Term

User = get_user_model()


class DevamAcademicAuditRegressionTests(TestCase):
    def setUp(self):
        self.kurum = Kurum.objects.create(ad='Reg Kurum', kod='RG1')
        self.sube = Sube.objects.create(kurum=self.kurum, ad='Reg Sube', kod='RGS1', aktif_mi=True)
        self.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        self.term = Term.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey,
            name='Guz', code='RGZ', start_date=date(2026, 9, 1), end_date=date(2027, 6, 30), is_active=True,
        )
        self.seviye = SinifSeviyesi.objects.create(kurum=self.kurum, sube=self.sube, ad='11', kod='11', aktif_mi=True)
        self.sinif = Sinif.objects.create(
            kurum=self.kurum, sube=self.sube, egitim_yili=self.ey, sinif_seviyesi=self.seviye,
            ad='11-REG', kod='11R', aktif_mi=True,
        )
        self.admin = User.objects.create_user(username='reg_adm', password='pw', is_superuser=True)
        self.students = [
            Ogrenci.objects.create(kurum=self.kurum, sube=self.sube, ad=f'Ogr{i}', soyad='Reg', aktif_mi=True)
            for i in range(6)
        ]
        for s in self.students:
            StudentClassPlacement.objects.create(
                academic_year=self.ey, term=self.term, student=s, classroom=self.sinif, is_active=True,
            )
        self.session = ClassPeriodAttendanceSession.objects.create(
            sinif=self.sinif, term=self.term, egitim_yili=self.ey,
            session_date=date(2026, 12, 15), period=ClassPeriodCode.MORNING, is_active=True,
        )

    def test_period_roster_batches_izin_queries(self):
        with CaptureQueriesContext(connection) as ctx:
            roster = get_or_build_period_roster(self.session)
        izin_queries = sum(1 for q in ctx if 'kutuphane_ogrenci_izin' in q['sql'])
        self.assertEqual(len(roster), 6)
        self.assertEqual(izin_queries, 1)

    def test_save_period_attendance_rejects_invalid_inputs(self):
        s = self.students[0]
        with self.assertRaises(LessonSessionError):
            save_period_attendance(
                session_id=self.session.id,
                records=[{'student_id': s.id, 'status': StudentAttendanceStatus.LATE, 'late_time': '99:99'}],
                user=self.admin,
            )
        with self.assertRaises(LessonSessionError):
            save_period_attendance(
                session_id=self.session.id,
                records=[{'student_id': s.id, 'status': StudentAttendanceStatus.PRESENT, 'note': 'x' * 256}],
                user=self.admin,
            )
        with self.assertRaises(LessonSessionError):
            save_period_attendance(
                session_id=self.session.id,
                records=['not-a-dict'],
                user=self.admin,
            )

    def test_normalize_schedule_rejects_bool_as_int(self):
        bad_daily = {
            'manager': {'recipients': [1], 'daily': {'enabled': True, 'time': '18:00', 'days': [True]}},
        }
        with self.assertRaises(ValueError):
            normalize_schedule(bad_daily)
        bad_weekly = {
            'coach': {'weekly': {'enabled': True, 'time': '09:00', 'weekday': False}},
        }
        with self.assertRaises(ValueError):
            normalize_schedule(bad_weekly)
        bad_monthly = {
            'coach': {'monthly': {'enabled': True, 'time': '09:00', 'month_day': True}},
        }
        with self.assertRaises(ValueError):
            normalize_schedule(bad_monthly)

    def test_notify_send_rejects_string_recipient_types(self):
        client = Client()
        client.force_login(self.admin)
        resp = client.post(
            '/api/academic/class-attendance/notify/send/',
            data={'source_type': 'PERIOD', 'source_id': self.session.id, 'recipient_types': 'VELI'},
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp.status_code, 400)

    def test_analytics_last_notification_matches_real_modules(self):
        conv = Conversation.objects.create(
            kurum_id=self.kurum.id, ogrenci_id=self.students[0].id, contact_phone='905551112200',
        )
        Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, status=MessageStatus.SENT,
            source_module='yoklama_bildirim', body='Test',
        )
        conv2 = Conversation.objects.create(
            kurum_id=self.kurum.id, ogrenci_id=self.students[1].id, contact_phone='905551112201',
        )
        Message.objects.create(
            conversation=conv2, direction=MessageDirection.OUTBOUND, status=MessageStatus.SENT,
            source_module='akademik_yoklama', body='Test',
        )
        found = _last_notification_map(
            [self.students[0].id, self.students[1].id],
            kurum_id=self.kurum.id,
            since_date=date(2026, 12, 1),
        )
        self.assertIn(self.students[0].id, found)
        self.assertIn(self.students[1].id, found)

    def test_calendar_pdf_counts_do_not_double_count_partial_days(self):
        payload = {
            'days': [
                {'date': '2026-12-10', 'attended': True, 'absent': False, 'partial': True, 'late': False, 'exit': False, 'excused': False, 'state': 'partial'},
                {'date': '2026-12-11', 'attended': True, 'absent': False, 'partial': False, 'late': False, 'exit': False, 'excused': False, 'state': 'present'},
            ],
        }
        stats = _extended_counts(payload)
        self.assertEqual(stats['present'], 1)
        self.assertEqual(stats['partial'], 1)
        self.assertEqual(stats['rate'], 50.0)

    def test_thresholds_put_rejects_boolean(self):
        client = Client()
        client.force_login(self.admin)
        resp = client.put(
            '/api/coaching/attendance-thresholds/',
            data={'absence_attention': True},
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp.status_code, 400)

    def test_thresholds_put_rejects_sube_yoneticisi_and_allows_kurum_yoneticisi(self):
        from apps.personel.domain.models import Personel
        from apps.roller.models import Role, UserRole

        sube_user = User.objects.create_user(username='sube_mgr_t', password='pw')
        sube_role, _ = Role.objects.get_or_create(code='sube_yoneticisi', defaults={'name': 'Şube Yöneticisi'})
        UserRole.objects.create(user=sube_user, role=sube_role)
        Personel.objects.create(
            user=sube_user, kurum=self.kurum, sube=self.sube, ad='Sube', soyad='Mgr', aktif_mi=True,
        )

        kurum_user = User.objects.create_user(username='kurum_mgr_t', password='pw')
        kurum_role, _ = Role.objects.get_or_create(code='kurum_yoneticisi', defaults={'name': 'Kurum Yöneticisi'})
        UserRole.objects.create(user=kurum_user, role=kurum_role)
        Personel.objects.create(
            user=kurum_user, kurum=self.kurum, sube=self.sube, ad='Kurum', soyad='Mgr', aktif_mi=True,
        )

        client = Client()
        client.force_login(sube_user)
        resp_get = client.get(
            '/api/coaching/attendance-thresholds/',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp_get.status_code, 200, resp_get.content)
        self.assertFalse(resp_get.json()['data']['can_edit'])
        resp_put = client.put(
            '/api/coaching/attendance-thresholds/',
            data={'absence_attention': 2, 'absence_alarm': 5},
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp_put.status_code, 403, resp_put.content)
        self.assertIn('yalnızca kurum yöneticisi', resp_put.json().get('error', ''))

        client.force_login(kurum_user)
        resp_get_ok = client.get(
            '/api/coaching/attendance-thresholds/',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp_get_ok.status_code, 200, resp_get_ok.content)
        self.assertTrue(resp_get_ok.json()['data']['can_edit'])
        resp_ok = client.put(
            '/api/coaching/attendance-thresholds/',
            data={'absence_attention': 2, 'absence_alarm': 5},
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.kurum.id),
            HTTP_X_SUBE_ID=str(self.sube.id),
        )
        self.assertEqual(resp_ok.status_code, 200, resp_ok.content)

    def test_manual_notify_skips_excused_absent_records(self):
        from apps.academic.application.class_attendance_notify_service import ClassAttendanceNotificationService
        from apps.academic.domain.class_period_attendance import ClassAttendanceNotifySource, ClassPeriodAttendanceRecord
        from apps.kutuphane.domain.models import ExemptionType, IzinTekrarModu, OgrenciIzin

        s0, s1 = self.students[0], self.students[1]
        ClassPeriodAttendanceRecord.objects.create(
            session=self.session, student=s0, status=StudentAttendanceStatus.ABSENT, izinli_mi=True,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=self.session, student=s1, status=StudentAttendanceStatus.ABSENT, izinli_mi=False,
        )
        OgrenciIzin.objects.create(
            ogrenci_id=s1.id, kurum_id=self.kurum.id,
            izin_tipi=ExemptionType.FULL_DAY, tekrar_modu=IzinTekrarModu.RANGE,
            baslangic_tarihi=self.session.session_date, bitis_tarihi=self.session.session_date,
        )
        svc = ClassAttendanceNotificationService()
        _src, _lbl, _dt, _sid, rows = svc._load_source(
            ClassAttendanceNotifySource.PERIOD, self.session.id, kurum_id=self.kurum.id,
        )
        self.assertEqual(rows, [])

    def test_read_paths_do_not_create_ogrenci_veli(self):
        from apps.academic.application.class_attendance_notify_service import ClassAttendanceNotificationService
        from apps.academic.domain.class_period_attendance import ClassAttendanceNotifySource, ClassPeriodAttendanceRecord
        from apps.ogrenci.domain.models import OgrenciVeli

        s = self.students[0]
        s.veli_telefon = '05551234567'
        s.veli_ad_soyad = 'Legacy Veli'
        s.save(update_fields=['veli_telefon', 'veli_ad_soyad'])
        ClassPeriodAttendanceRecord.objects.create(
            session=self.session, student=s, status=StudentAttendanceStatus.ABSENT,
        )
        self.assertEqual(OgrenciVeli.objects.filter(ogrenci=s).count(), 0)
        get_or_build_period_roster(self.session)
        ClassAttendanceNotificationService().preview(
            self.kurum.id, source_type=ClassAttendanceNotifySource.PERIOD,
            source_id=self.session.id, recipient_types=['VELI'],
        )
        self.assertEqual(OgrenciVeli.objects.filter(ogrenci=s).count(), 0)

    def test_run_due_plan_retries_on_transient_errors(self):
        from apps.academic.application.class_attendance_notify_service import ClassNotifySendResult
        from apps.academic.application.period_notification_plan import run_due_plan
        from apps.academic.domain.class_period_attendance import PeriodAttendanceNotificationPlan

        now = timezone.now()
        plan = PeriodAttendanceNotificationPlan.objects.create(
            session=self.session, scheduled_for=now - timedelta(minutes=2),
            requested_by=self.admin, guardian_ids=[123],
        )
        with (
            patch('apps.academic.application.period_notification_plan.eligible_guardians', return_value={123}),
            patch(
                'apps.academic.application.class_attendance_notify_service.ClassAttendanceNotificationService.send',
                return_value=ClassNotifySendResult(sent=0, skipped=1, errors=['Geçici hata']),
            ),
        ):
            run_due_plan(self.session.id, now=now)
        plan.refresh_from_db()
        self.assertIsNone(plan.finished_at)
        self.assertEqual(plan.errors, ['Geçici hata'])

        with (
            patch('apps.academic.application.period_notification_plan.eligible_guardians', return_value={123}),
            patch(
                'apps.academic.application.class_attendance_notify_service.ClassAttendanceNotificationService.send',
                return_value=ClassNotifySendResult(sent=0, skipped=1, errors=['Kalıcı hata']),
            ),
        ):
            run_due_plan(self.session.id, now=now + timedelta(minutes=35))
        plan.refresh_from_db()
        self.assertIsNotNone(plan.finished_at)

    def test_calendar_notify_renders_pdf_outside_db_transaction(self):
        from apps.coaching.services.attendance_calendar_notify import send_attendance_calendar_notify
        from apps.ogrenci.domain.models import OgrenciVeli

        s = self.students[0]
        v = OgrenciVeli.objects.create(
            ogrenci=s, veli_turu='anne', ad='Test', soyad='Veli',
            telefon='05559998877', sms_bildirimleri=['duyuru', 'devamsizlik'], varsayilan=True,
        )
        orig_atomic = transaction.atomic
        depth = {'n': 0}
        depth_during_render = []

        class TrackedAtomic:
            def __init__(self, *args, **kwargs):
                self._cm = orig_atomic(*args, **kwargs)
            def __enter__(self):
                depth['n'] += 1
                return self._cm.__enter__()
            def __exit__(self, *exc):
                depth['n'] -= 1
                return self._cm.__exit__(*exc)

        def fake_render(*_args, **_kwargs):
            depth_during_render.append(depth['n'])
            return b'%PDF-1.4\nfake'

        with (
            patch('apps.coaching.services.attendance_calendar_notify.transaction.atomic', TrackedAtomic),
            patch('apps.coaching.services.attendance_calendar_notify.render_attendance_calendar_pdf', side_effect=fake_render),
            patch('apps.coaching.services.attendance_calendar_notify.dispatch_event', return_value=None),
        ):
            send_attendance_calendar_notify(
                s, start=date(2026, 12, 1), end=date(2026, 12, 15),
                kurum_id=self.kurum.id, veli_ids=[v.id],
            )
        self.assertEqual(depth_during_render, [0])

    def test_db_check_constraints_enforced(self):
        from apps.academic.domain.class_period_attendance import ClassPeriodAttendanceRecord
        from apps.coaching.models import AttendanceThresholdSetting

        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                ClassPeriodAttendanceRecord.objects.create(
                    session=self.session, student=self.students[0],
                    status=StudentAttendanceStatus.LATE, late_time=time(10, 0), exit_time=time(9, 0),
                )
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                AttendanceThresholdSetting.objects.create(
                    kurum=self.kurum, absence_attention=5, absence_alarm=2,
                )

    def test_coach_student_attendance_excludes_inactive_sessions(self):
        from apps.academic.domain.class_period_attendance import ClassPeriodAttendanceRecord
        from apps.coaching.services.coach_student_service import _student_attendance

        inactive_session = ClassPeriodAttendanceSession.objects.create(
            sinif=self.sinif, term=self.term, egitim_yili=self.ey,
            session_date=date(2026, 12, 16), period=ClassPeriodCode.AFTERNOON, is_active=False,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=self.session, student=self.students[0], status=StudentAttendanceStatus.LATE,
        )
        ClassPeriodAttendanceRecord.objects.create(
            session=inactive_session, student=self.students[0], status=StudentAttendanceStatus.ABSENT,
        )
        summary = _student_attendance(self.students[0].id)
        self.assertEqual(summary['late'], 1)
        self.assertEqual(summary['absent'], 0)

    def test_etut_merkezi_analytics_counts_not_at_desk_as_present(self):
        from apps.etut_merkezi.enums import AttendanceStatus as EtutAttStatus
        from apps.etut_merkezi.models import EtutAttendanceRecord, EtutAttendanceSession, EtutHall
        from apps.etut_merkezi.services import compute_analytics

        hall = EtutHall.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='EtutTest', kod='ET1', kapasite=10,
        )
        sess = EtutAttendanceSession.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, hall=hall,
            tarih=date(2026, 12, 15), periyot_kodu='MORNING', baslik='Sabah',
        )
        EtutAttendanceRecord.objects.create(
            session=sess, ogrenci_id=self.students[0].id, durum=EtutAttStatus.NOT_AT_DESK,
        )
        EtutAttendanceRecord.objects.create(
            session=sess, ogrenci_id=self.students[1].id, durum=EtutAttStatus.ABSENT,
        )
        ctx = {'kurum_id': self.kurum.id, 'sube_id': self.sube.id, 'user_id': self.admin.id, 'is_admin': True}
        data = compute_analytics(ctx, start_date=date(2026, 12, 1), end_date=date(2026, 12, 31))
        self.assertEqual(data['kpi']['katilim_orani'], 50)
        self.assertEqual(data['trend'][14]['katilim_orani'], 50)
        self.assertEqual(data['salon_karsilastirma'][0]['katilim_orani'], 50)

    def test_student_portal_counts_not_at_desk_as_present(self):
        from apps.kutuphane.domain.models import AttendanceRecord, AttendanceSession, AttendanceStatus, Library
        from apps.student_portal.services.schedule_service import build_campus_life_and_attendance

        lib = Library.objects.create(
            kurum_id=self.kurum.id, sube_id=self.sube.id, ad='PortalLib', kod='PL1', kapasite=10,
        )
        sess = AttendanceSession.objects.create(
            library=lib, periyot_kodu='MORNING', tarih=date(2026, 12, 15), acan_id=self.admin.id,
        )
        AttendanceRecord.objects.create(
            attendance_session=sess, ogrenci_id=self.students[0].id,
            durum=AttendanceStatus.NOT_AT_DESK, kaydeden_id=self.admin.id,
        )
        scope = {
            'ogrenci': self.students[0],
            'kurum_id': self.kurum.id,
            'egitim_yili_id': self.ey.id,
        }
        res = build_campus_life_and_attendance(scope)
        att = res['attendance']
        self.assertEqual(att['present_count'], 1)
        self.assertEqual(att['absent_count'], 0)
        self.assertEqual(att['rate_percent'], 100.0)
        self.assertEqual(att['history'][0]['status'], 'not_at_desk')
        self.assertEqual(att['history'][0]['status_label'], 'Masada Değil')
        self.assertEqual(att['history'][0]['tone'], 'warn')
