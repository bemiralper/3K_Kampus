"""MOD 2 denetim regresyon testleri — kütüphane/izin güvenlik, CSRF, CSV, bildirim."""
from datetime import date

from django.contrib.auth import get_user_model
from django.db import IntegrityError
from django.test import Client, TestCase

from apps.communication.domain.models import Conversation, Message, MessageDirection, MessageStatus, MessageTemplate
from apps.kutuphane.application.notification_service import AttendanceNotificationService
from apps.kutuphane.application.service import AttendanceService, OgrenciIzinService
from apps.kutuphane.coach_scope import is_kutuphane_infra_admin
from apps.kutuphane.domain.models import (
    AttendanceNotificationEventType,
    AttendanceNotificationLog,
    AttendanceSession,
    AttendanceStatus,
    ExemptionType,
    IzinTekrarModu,
    Library,
    OgrenciIzin,
    Seat,
)
from apps.kurum.domain.models import Kurum
from apps.ogrenci.domain.models import Ogrenci
from apps.roller.models import Permission, Role, UserRole
from apps.sube.domain.models import Sube
from shared.export.csv_export_service import CsvExportService
from shared.export.style_manager import ExportColumn, ReportMeta

User = get_user_model()


class DevamKutuphaneAuditRegressionTests(TestCase):
    def setUp(self):
        self.k1 = Kurum.objects.create(ad='Kurum Bir', kod='K1A')
        self.s1 = Sube.objects.create(kurum=self.k1, ad='Sube 1', kod='S1A', aktif_mi=True)
        self.k2 = Kurum.objects.create(ad='Kurum Iki', kod='K2A')
        self.s2 = Sube.objects.create(kurum=self.k2, ad='Sube 2', kod='S2A', aktif_mi=True)

        self.admin = User.objects.create_user(username='adm_k1', password='pw', is_superuser=True)
        self.o1 = Ogrenci.objects.create(kurum=self.k1, sube=self.s1, ad='Ogrenci', soyad='Bir', aktif_mi=True)
        self.o2 = Ogrenci.objects.create(kurum=self.k2, sube=self.s2, ad='Ogrenci', soyad='Iki', aktif_mi=True)
        self.lib1 = Library.objects.create(kurum_id=self.k1.id, sube_id=self.s1.id, ad='Salon 1', kod='SL1', kapasite=10)
        self.lib2 = Library.objects.create(kurum_id=self.k2.id, sube_id=self.s2.id, ad='Salon 2', kod='SL2', kapasite=10)
        self.seat2 = Seat.objects.create(library=self.lib2, masa_no='M1')

    def test_list_izinler_enforces_kurum_scope(self):
        OgrenciIzin.objects.create(
            ogrenci_id=self.o2.id,
            kurum_id=self.k2.id,
            izin_tipi=ExemptionType.FULL_DAY,
            tekrar_modu=IzinTekrarModu.RANGE,
            baslangic_tarihi=date(2026, 12, 1),
            bitis_tarihi=date(2026, 12, 31),
        )
        svc = OgrenciIzinService()
        self.assertEqual(svc.list_izinler(self.k1.id, ogrenci_id=self.o2.id), [])
        self.assertEqual(svc.list_izinler(self.k1.id, library_id=self.lib2.id), [])

    def test_izin_api_blocks_cross_tenant_idor(self):
        client = Client()
        client.force_login(self.admin)
        resp = client.get(
            f'/kutuphane/api/izinler/?ogrenci_id={self.o2.id}',
            HTTP_X_KURUM_ID=str(self.k1.id),
            HTTP_X_SUBE_ID=str(self.s1.id),
        )
        self.assertEqual(resp.status_code, 404)

    def test_finans_read_is_not_kutuphane_infra_admin(self):
        user = User.objects.create_user(username='fin_reader', password='pw')
        perm, _ = Permission.objects.get_or_create(code='finans.read', defaults={'name': 'Finans Okuma', 'module': 'finans'})
        role = Role.objects.create(code='fin_ro_test', name='Finans RO')
        role.permissions.add(perm)
        UserRole.objects.create(user=user, role=role)
        self.assertFalse(is_kutuphane_infra_admin(user))

    def test_record_attendance_blocks_cross_tenant_and_mass_assignment(self):
        sess = AttendanceSession.objects.create(
            library=self.lib1, periyot_kodu='MORNING', tarih=date(2026, 12, 10), acan_id=self.admin.id,
        )
        svc = AttendanceService()
        with self.assertRaises(ValueError):
            svc.record_attendance(sess.id, [{'ogrenci_id': self.o2.id, 'durum': AttendanceStatus.PRESENT}], self.admin.id)
        with self.assertRaises(ValueError):
            svc.record_attendance(
                sess.id,
                [{'ogrenci_id': self.o1.id, 'durum': AttendanceStatus.PRESENT, 'seat_id': str(self.seat2.id)}],
                self.admin.id,
            )

        res = svc.record_attendance(
            sess.id,
            [{'ogrenci_id': self.o1.id, 'durum': AttendanceStatus.PRESENT, 'izinli_mi': True, 'kaydeden_id': 999999}],
            self.admin.id,
        )
        rec = res['records'][0]
        self.assertFalse(rec.izinli_mi)
        self.assertEqual(rec.kaydeden_id, self.admin.id)

    def test_update_config_rejects_cross_tenant_template(self):
        tpl2 = MessageTemplate.objects.create(kurum_id=self.k2.id, name='T2', body='Test')
        svc = AttendanceNotificationService()
        with self.assertRaises(ValueError):
            svc.update_config(self.k1.id, absent_template_id=tpl2.id)

    def test_sent_veli_logs_ignores_failed_messages(self):
        sess = AttendanceSession.objects.create(
            library=self.lib1, periyot_kodu='MORNING', tarih=date(2026, 12, 11), acan_id=self.admin.id,
        )
        conv = Conversation.objects.create(kurum_id=self.k1.id, contact_phone='905550000001')
        msg = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, status=MessageStatus.FAILED, body='x',
        )
        AttendanceNotificationLog.objects.create(
            attendance_session=sess,
            ogrenci_id=self.o1.id,
            event_type=AttendanceNotificationEventType.ABSENT,
            veli_id=123,
            message=msg,
        )
        svc = AttendanceNotificationService()
        self.assertEqual(svc._sent_veli_logs(sess.id, self.o1.id, AttendanceNotificationEventType.ABSENT), {})

    def test_csv_export_escapes_header_and_letterhead_formulas(self):
        text = CsvExportService.build_csv_text(
            rows=[{'col': '=SUM(A1)'}],
            columns=[ExportColumn(key='col', label='=CMD()')],
            meta=ReportMeta(report_title='+1+1', kurum_ad='@evil'),
        )
        self.assertIn("'=SUM(A1)", text)
        self.assertIn("'=CMD()", text)
        self.assertIn("'+1+1", text)
        self.assertIn("Kurum: @evil", text)

    def test_yoklama_export_rejects_oversized_or_invalid_payload(self):
        client = Client()
        client.force_login(self.admin)
        resp = client.post(
            f'/kutuphane/api/salon/{self.lib1.id}/yoklama-export/',
            data='{"columns":"bad","rows":[]}',
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.k1.id),
            HTTP_X_SUBE_ID=str(self.s1.id),
        )
        self.assertEqual(resp.status_code, 400)
        resp2 = client.post(
            f'/kutuphane/api/salon/{self.lib1.id}/yoklama-export/',
            data='{"columns":[{"key":"a","label":"A"}],"rows":[{"a":"1"}],"format":"pdf"}',
            content_type='application/json',
            HTTP_X_KURUM_ID=str(self.k1.id),
            HTTP_X_SUBE_ID=str(self.s1.id),
        )
        self.assertEqual(resp2.status_code, 400)

    def test_not_at_desk_counts_as_present_in_katilim_orani(self):
        from apps.kutuphane.domain.models import AttendanceRecord
        from apps.kutuphane.views import _serialize_attendance_session

        sess = AttendanceSession.objects.create(
            library=self.lib1, periyot_kodu='MORNING', tarih=date(2026, 12, 12), acan_id=self.admin.id,
        )
        AttendanceRecord.objects.create(
            attendance_session=sess, ogrenci_id=self.o1.id, durum=AttendanceStatus.NOT_AT_DESK, kaydeden_id=self.admin.id,
        )
        o1b = Ogrenci.objects.create(kurum=self.k1, sube=self.s1, ad='Ogr', soyad='Iki', aktif_mi=True)
        AttendanceRecord.objects.create(
            attendance_session=sess, ogrenci_id=o1b.id, durum=AttendanceStatus.ABSENT, kaydeden_id=self.admin.id,
        )
        data = _serialize_attendance_session(sess)
        self.assertEqual(data['masada_degil_sayisi'], 1)
        self.assertEqual(data['katilim_orani'], 50)

    def test_bulk_and_replace_izinler_detect_conflicts(self):
        svc = OgrenciIzinService()
        with self.assertRaises(ValueError):
            svc.bulk_create_izinler([
                {
                    'ogrenci_id': self.o1.id, 'kurum_id': self.k1.id,
                    'izin_tipi': ExemptionType.FULL_DAY, 'tekrar_modu': IzinTekrarModu.RANGE,
                    'baslangic_tarihi': date(2026, 12, 1), 'bitis_tarihi': date(2026, 12, 5),
                },
                {
                    'ogrenci_id': self.o1.id, 'kurum_id': self.k1.id,
                    'izin_tipi': ExemptionType.PERIOD, 'periyot_kodu': 'MORNING', 'tekrar_modu': IzinTekrarModu.RANGE,
                    'baslangic_tarihi': date(2026, 12, 3), 'bitis_tarihi': date(2026, 12, 6),
                },
            ], self.admin.id)

        OgrenciIzin.objects.create(
            ogrenci_id=self.o1.id, kurum_id=self.k1.id,
            izin_tipi=ExemptionType.FULL_DAY, tekrar_modu=IzinTekrarModu.RANGE,
            baslangic_tarihi=date(2026, 12, 10), bitis_tarihi=date(2026, 12, 15),
        )
        with self.assertRaises(ValueError):
            svc.replace_student_izinler(
                self.o1.id, self.k1.id,
                [{
                    'izin_tipi': ExemptionType.PERIOD, 'periyot_kodu': 'MORNING', 'tekrar_modu': IzinTekrarModu.WEEKLY,
                    'gun': 4, 'baslangic_tarihi': date(2026, 12, 1), 'bitis_tarihi': date(2026, 12, 20),
                }],
                self.admin.id,
            )

    def test_pending_notify_map_ignores_failed_messages(self):
        from apps.kutuphane.domain.models import AttendanceRecord
        from apps.kutuphane.views import _attendance_notify_pending_map

        sess = AttendanceSession.objects.create(
            library=self.lib1, periyot_kodu='MORNING', tarih=date(2026, 12, 13), acan_id=self.admin.id,
        )
        AttendanceRecord.objects.create(
            attendance_session=sess, ogrenci_id=self.o1.id, durum=AttendanceStatus.ABSENT, kaydeden_id=self.admin.id,
        )
        conv = Conversation.objects.create(kurum_id=self.k1.id, contact_phone='905550000099')
        msg = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, status=MessageStatus.FAILED, body='x',
        )
        AttendanceNotificationLog.objects.create(
            attendance_session=sess, ogrenci_id=self.o1.id,
            event_type=AttendanceNotificationEventType.ABSENT, veli_id=99, message=msg,
        )
        pending = _attendance_notify_pending_map([sess.id])
        self.assertEqual(pending.get(sess.id), 1)

    def test_ogrenci_izin_date_range_check_constraint(self):
        with self.assertRaises(IntegrityError):
            OgrenciIzin.objects.create(
                ogrenci_id=self.o1.id, kurum_id=self.k1.id,
                izin_tipi=ExemptionType.FULL_DAY, tekrar_modu=IzinTekrarModu.RANGE,
                baslangic_tarihi=date(2026, 12, 20), bitis_tarihi=date(2026, 12, 10),
            )
